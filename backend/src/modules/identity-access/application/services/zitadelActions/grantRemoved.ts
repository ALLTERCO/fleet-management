import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {ZITADEL_USER_EVENTS} from '../../utils/zitadelActions/eventNames';
import {extractUserId} from '../../utils/zitadelActions/extractUserId';
import * as AuditSink from '../ports/auditSink.slot';
import {clearUserinfoCache} from '../user/cache';
import {type EvictOptions, EvictUserSession} from '../user/evictUserSession';
import {activeKeys, ZitadelActionsConfig} from './config';
import {enqueueZitadelAction} from './inbox';
import {
    type RawRequestLike,
    type SignedWebhook,
    type WebhookOutcome,
    ZitadelWebhook
} from './webhook';

export type GrantRemovedOutcome = WebhookOutcome;

// Eviction makes the account check refuse their credentials now; drop live sockets too.
const ACCOUNT_STOP_EVENTS: ReadonlySet<string> = new Set([
    ZITADEL_USER_EVENTS.deactivated,
    ZITADEL_USER_EVENTS.locked
]);

/** The Zitadel event type of a callback body, when it names one. */
export function zitadelEventType(payload: unknown): string | null {
    if (!payload || typeof payload !== 'object') return null;
    const eventType = (payload as {event_type?: unknown}).event_type;
    return typeof eventType === 'string' && eventType ? eventType : null;
}

// No payload and the grant as aggregate: no user to evict; user.removed covers it.
const USERLESS_EVENTS: ReadonlySet<string> = new Set([
    ZITADEL_USER_EVENTS.grantCascadeRemoved
]);

function evictionFor(eventType: string | null): EvictOptions {
    return eventType && ACCOUNT_STOP_EVENTS.has(eventType)
        ? {disconnect: true, reason: eventType}
        : {};
}

function namesNoUser(signed: SignedWebhook): boolean {
    const eventType = zitadelEventType(signed.parsed);
    return (
        eventType !== null &&
        USERLESS_EVENTS.has(eventType) &&
        extractUserId(signed.parsed) === null
    );
}

/** The grant callback lane: the route queues a signed callback, the inbox worker processes it. */
export interface GrantRemovedCallbacks {
    handleGrantRemoved(req: RawRequestLike): Promise<GrantRemovedOutcome>;
    processGrantRemoved(
        userId: string,
        ip?: string,
        payload?: unknown
    ): Promise<void>;
}

/** Zitadel grant and account-stop callbacks: queue them, then drop the user's cached access. */
@Injectable()
export class GrantRemovedHandler implements GrantRemovedCallbacks {
    private readonly logger = getLogger('zitadel-actions');

    public constructor(
        private readonly webhook: ZitadelWebhook,
        private readonly config: ZitadelActionsConfig,
        private readonly evictUserSession: EvictUserSession,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    // user.grant.* and user.{deactivated,locked} → clear userinfo cache + V2 shape.
    public async handleGrantRemoved(
        req: RawRequestLike
    ): Promise<GrantRemovedOutcome> {
        const signingKeys = activeKeys(
            await this.config.zitadelGrantSigningKey(),
            await this.config.zitadelGrantSigningKeyPrevious()
        );
        const result = await this.webhook.verifySignedZitadelBody(
            req,
            'user.grant.removed',
            signingKeys
        );
        if ('outcome' in result) return result.outcome;
        if (namesNoUser(result.signed))
            return this.acknowledgeUserless(result.signed);
        const subject = this.webhook.requireWebhookUser(
            'user.grant.removed',
            result.signed
        );
        if ('outcome' in subject) return subject.outcome;
        const {eventKey, userId, parsed} = subject.verified;
        try {
            const queued = await enqueueZitadelAction({
                eventKey,
                action: 'user.grant.removed',
                userId,
                payload: parsed,
                sourceIp: req.ip
            });
            this.observabilityRecorder.incrementLabeledCounter(
                queued.inserted
                    ? 'zitadel_webhook_enqueued_total'
                    : 'zitadel_webhook_duplicate_total',
                {action: 'user.grant.removed'}
            );
            return {status: 200, body: {ok: true, queued: queued.inserted}};
        } catch (err) {
            this.logger.error(
                'Failed to persist grant callback for %s',
                userId,
                {err}
            );
            return {status: 503, body: {error: 'callback persistence failed'}};
        }
    }

    public async processGrantRemoved(
        userId: string,
        ip?: string,
        payload?: unknown
    ): Promise<void> {
        clearUserinfoCache();
        const eventType = zitadelEventType(payload);
        const counts = this.evictUserSession.evictUserSessionEverywhere(
            userId,
            'grantRemoved',
            evictionFor(eventType)
        );
        this.auditGrantRemoved(userId, counts, {ip, eventType});
    }

    private acknowledgeUserless(signed: SignedWebhook): GrantRemovedOutcome {
        const aggregate = (signed.parsed as {aggregateID?: unknown})
            .aggregateID;
        this.logger.info(
            '%s for grant %s names no user; nothing to evict',
            zitadelEventType(signed.parsed),
            typeof aggregate === 'string' ? aggregate : 'unknown'
        );
        return {status: 200, body: {ok: true, queued: false}};
    }

    private auditGrantRemoved(
        userId: string,
        counts: {usersEvicted: number; sessionsRefreshed: number},
        source: {ip: string | undefined; eventType: string | null}
    ): void {
        const {ip, eventType} = source;
        void AuditSink.log({
            eventType: 'authz_grant_revoked',
            username: userId,
            method: eventType ?? 'user.grant.removed',
            params: {userId, ...counts},
            success: true,
            ipAddress: ip
        });
        this.logger.info(
            'Zitadel grant change for %s — evicted %d user_t entr(ies), refreshed %d live session(s)',
            userId,
            counts.usersEvicted,
            counts.sessionsRefreshed
        );
    }
}
