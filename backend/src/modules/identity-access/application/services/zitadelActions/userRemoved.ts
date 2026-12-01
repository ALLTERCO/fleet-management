import {Injectable} from '@nestjs/common';

import {
    type QueryTxClient,
    withQueryTransaction
} from '../../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    deleteProfilePicturesForErasure,
    flatPictureMayBeErased
} from '../ports/assetFiles.slot';
import * as AuditSink from '../ports/auditSink.slot';
import {EvictUserSession} from '../user/evictUserSession';
import {activeKeys, ZitadelActionsConfig} from './config';
import {enqueueZitadelAction} from './inbox';
import {
    type RawRequestLike,
    type WebhookOutcome,
    ZitadelWebhook
} from './webhook';

export type UserRemovedOutcome = WebhookOutcome;

function stringField(
    source: Record<string, unknown> | undefined,
    key: string
): string | null {
    const value = source?.[key];
    return typeof value === 'string' && value ? value : null;
}

// Every name form the payload gives: Fleet stores the email claim as the
// username, while Zitadel's login name can differ. The login name comes first.
export function extractNames(parsed: unknown): string[] {
    if (!parsed || typeof parsed !== 'object') return [];
    const user = (parsed as Record<string, unknown>).user;
    if (!user || typeof user !== 'object') return [];
    const record = user as Record<string, unknown>;
    const human = record.human as Record<string, unknown> | undefined;
    const names = [
        stringField(record, 'preferred_login_name'),
        stringField(record, 'username'),
        stringField(record, 'email'),
        stringField(human, 'email')
    ];
    return [...new Set(names.filter((n): n is string => n !== null))];
}

interface CascadeResult {
    assignmentsDeleted: number;
    membershipsDeleted: number;
    personalRowsDeleted: number;
    ownerRefsCleared: number;
    historyRowsAnonymized: number;
    auditRowsAnonymized: number;
}

type QueryRows = QueryTxClient['query'];

type ErasureNames = string | readonly string[] | null;

function nameList(names: ErasureNames): string[] {
    if (names === null) return [];
    return typeof names === 'string' ? [names] : [...names];
}

/** The user erasure lane: the route queues a signed callback, the inbox worker runs the erasure. */
export interface UserRemovedCallbacks {
    handleUserRemoved(req: RawRequestLike): Promise<UserRemovedOutcome>;
    eraseUserProfilePictures(
        userId: string,
        names: readonly string[],
        mayEraseFlat?: (username: string) => Promise<boolean>
    ): Promise<number>;
    processUserRemoved(
        userId: string,
        parsed: unknown,
        ip?: string
    ): Promise<void>;
    runCascade(
        userId: string,
        names: ErasureNames,
        queryRows?: QueryRows
    ): Promise<CascadeResult>;
}

/** Zitadel user-removed callbacks: queue them, then erase the user's Fleet data. */
@Injectable()
export class UserRemovedHandler implements UserRemovedCallbacks {
    private readonly logger = getLogger('zitadel-actions');

    public constructor(
        private readonly webhook: ZitadelWebhook,
        private readonly config: ZitadelActionsConfig,
        private readonly evictUserSession: EvictUserSession,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public async handleUserRemoved(
        req: RawRequestLike
    ): Promise<UserRemovedOutcome> {
        const signingKeys = activeKeys(
            await this.config.zitadelGdprSigningKey(),
            await this.config.zitadelGdprSigningKeyPrevious()
        );
        const result = await this.webhook.verifyZitadelWebhook(
            req,
            'user.removed',
            signingKeys
        );
        if ('outcome' in result) return result.outcome;
        const {eventKey, userId, parsed} = result.verified;

        try {
            const queued = await enqueueZitadelAction({
                eventKey,
                action: 'user.removed',
                userId,
                payload: parsed,
                sourceIp: req.ip
            });
            this.observabilityRecorder.incrementLabeledCounter(
                queued.inserted
                    ? 'zitadel_webhook_enqueued_total'
                    : 'zitadel_webhook_duplicate_total',
                {action: 'user.removed'}
            );
            return {status: 200, body: {ok: true, queued: queued.inserted}};
        } catch (err) {
            this.logger.error('Failed to persist user removal for %s', userId, {
                err
            });
            return {status: 503, body: {error: 'callback persistence failed'}};
        }
    }

    // The picture is keyed by user id, so it needs no Fleet rows and can run before the cascade.
    public async eraseUserProfilePictures(
        userId: string,
        names: readonly string[],
        mayEraseFlat: (
            username: string
        ) => Promise<boolean> = flatPictureMayBeErased
    ): Promise<number> {
        return deleteProfilePicturesForErasure(userId, names, mayEraseFlat);
    }

    public async processUserRemoved(
        userId: string,
        parsed: unknown,
        ip?: string
    ): Promise<void> {
        const names = extractNames(parsed);
        const username = names[0] ?? null;
        try {
            await this.eraseUserProfilePictures(userId, names);
            const cascade = await this.runCascade(userId, names);
            // V-6: drop cached identity + force live WS sessions to re-auth +
            // notify peers. Without this a deleted user's still-valid token
            // keeps working until the introspection cache naturally TTLs.
            this.evictUserSession.evictUserSessionEverywhere(
                userId,
                'user.removed',
                {disconnect: true, reason: 'user-deleted'}
            );
            this.logger.warn(
                'GDPR erasure for %s — assignments:%d memberships:%d personal:%d audit:%d',
                userId,
                cascade.assignmentsDeleted,
                cascade.membershipsDeleted,
                cascade.personalRowsDeleted,
                cascade.auditRowsAnonymized
            );
        } catch (err) {
            this.logger.error('GDPR cascade failed for %s', userId, {err});
            void AuditSink.log({
                eventType: 'webhook_failure',
                actorUserId: userId,
                username: username ?? userId,
                method: 'user.removed',
                params: {userId},
                success: false,
                errorMessage: String(err),
                ipAddress: ip
            });
            throw err;
        }
    }

    // A caller-supplied queryRows must run inside an open transaction (fence lock).
    public async runCascade(
        userId: string,
        names: ErasureNames,
        queryRows?: QueryRows
    ): Promise<CascadeResult> {
        const list = nameList(names);
        if (queryRows) return eraseUser(userId, list, queryRows);
        return withQueryTransaction((tx) =>
            eraseUser(userId, list, (sql, params) => tx.query(sql, params))
        );
    }
}

async function eraseUser(
    userId: string,
    names: string[],
    execute: QueryRows
): Promise<CascadeResult> {
    // Own statement, so the erasure's snapshot sees inserts that held the lock.
    // The fence keeps one name digest per actor: the login name.
    await execute(AUDIT_ACTOR_FENCE_SQL, [userId, names[0] ?? null]);
    const rows = await execute<{
        assignments_deleted: number;
        memberships_deleted: number;
        personal_rows_deleted: number;
        owner_refs_cleared: number;
        history_rows_anonymized: number;
        audit_rows_anonymized: number;
    }>(USER_ERASURE_SQL, [userId, names]);
    const row = rows[0];
    if (!row) throw new Error('user erasure returned no result');
    const result = {
        assignmentsDeleted: Number(row.assignments_deleted),
        membershipsDeleted: Number(row.memberships_deleted),
        personalRowsDeleted: Number(row.personal_rows_deleted),
        ownerRefsCleared: Number(row.owner_refs_cleared),
        historyRowsAnonymized: Number(row.history_rows_anonymized),
        auditRowsAnonymized: Number(row.audit_rows_anonymized)
    };
    await execute(
        `SELECT logging.fn_audit_log_add(
            p_event_type => 'user_gdpr_erasure',
            p_username => 'zitadel-action',
            p_method => 'user.removed',
            p_params => $1::JSONB,
            p_success => TRUE)`,
        [JSON.stringify(result)]
    );
    return result;
}

const AUDIT_ACTOR_FENCE_SQL =
    'SELECT logging.fn_audit_actor_fence($1::VARCHAR, $2::VARCHAR)';

// $1 = user id, $2 = every name form of the user (text[]). A name alone never
// identifies a person across tenants, so name-only matches are limited to the
// organizations the user held in Fleet; they are read from Fleet rows before
// the same statement deletes them.
const USER_ERASURE_SQL = `
WITH
user_orgs AS (
    SELECT tenant_id::TEXT AS org_id
      FROM organization.assignments
     WHERE subject_type = 'user' AND subject_id = $1
    UNION
    SELECT organization_id::TEXT
      FROM logging.audit_log
     WHERE actor_user_id = $1 AND organization_id IS NOT NULL
),
user_names AS (
    SELECT unnest($2::TEXT[]) AS name
    UNION
    SELECT username
      FROM logging.audit_log
     WHERE actor_user_id = $1
       AND username IS NOT NULL AND username <> '<deleted-user>'
),
deleted_assignments AS (
    DELETE FROM organization.assignments
     WHERE subject_type = 'user' AND subject_id = $1
     RETURNING 1
),
deleted_memberships AS (
    DELETE FROM organization.user_group_memberships WHERE user_id = $1 RETURNING 1
),
-- Goes with the assignments in one statement, so the person never counts as an admin again in between.
deleted_admin_removal_claims AS (
    DELETE FROM organization.tenant_admin_removal WHERE user_id = $1 RETURNING 1
),
deleted_scoped_pats AS (
    DELETE FROM organization.fm_scoped_pats WHERE user_id = $1 RETURNING 1
),
deleted_service_tokens AS (
    DELETE FROM organization.service_user_token_meta WHERE user_id = $1 RETURNING 1
),
deleted_pat_schedules AS (
    DELETE FROM organization.pat_revoke_schedule WHERE user_id = $1 RETURNING 1
),
deleted_scoped_tokens AS (
    DELETE FROM organization.scoped_token
     WHERE issued_by = $1
        OR (issued_by IN (SELECT name FROM user_names)
            AND organization_id IN (SELECT org_id FROM user_orgs))
     RETURNING 1
),
deleted_notification_tokens AS (
    DELETE FROM notifications.tokens WHERE user_id = $1 RETURNING 1
),
deleted_inbox AS (
    DELETE FROM notifications.inbox_items WHERE user_id = $1 RETURNING 1
),
deleted_digest AS (
    DELETE FROM notifications.notification_digest_items WHERE user_id = $1 RETURNING 1
),
deleted_preferences AS (
    DELETE FROM notifications.user_notification_preferences WHERE user_id = $1 RETURNING 1
),
deleted_push_tokens AS (
    DELETE FROM notifications.push_tokens WHERE user_id = $1 RETURNING 1
),
deleted_destinations AS (
    DELETE FROM notifications.destination_group_members
     WHERE member_type = 'user' AND member_id = $1 RETURNING 1
),
deleted_dashboard_pins AS (
    DELETE FROM ui.dashboard_pin WHERE user_id = $1 RETURNING 1
),
deleted_dashboard_order AS (
    DELETE FROM ui.dashboard_order_user WHERE user_id = $1 RETURNING 1
),
deleted_export_tickets AS (
    DELETE FROM logging.audit_export_tickets
     WHERE user_id = $1
       AND filename NOT IN (
           SELECT filename FROM logging.audit_exports WHERE owner_id = $1
       )
     RETURNING 1
),
deleted_exports AS (
    DELETE FROM logging.audit_exports WHERE owner_id = $1 RETURNING 1
),
cleared_dashboard_owners AS (
    UPDATE ui.dashboard SET owner_user_id = NULL WHERE owner_user_id = $1 RETURNING 1
),
cleared_alert_owners AS (
    UPDATE notifications.alert_rules SET owner_user_id = NULL WHERE owner_user_id = $1 RETURNING 1
),
cleared_template_authors AS (
    UPDATE notifications.alert_rule_templates SET author_user_id = NULL WHERE author_user_id = $1 RETURNING 1
),
cleared_alert_actions AS (
    UPDATE notifications.alert_instances
       SET acknowledged_by_user_id = CASE WHEN acknowledged_by_user_id = $1
               THEN NULL ELSE acknowledged_by_user_id END,
           acknowledged_by_display_name = CASE WHEN acknowledged_by_user_id = $1
               THEN NULL ELSE acknowledged_by_display_name END,
           resolved_by_user_id = CASE WHEN resolved_by_user_id = $1
               THEN NULL ELSE resolved_by_user_id END,
           resolved_by_display_name = CASE WHEN resolved_by_user_id = $1
               THEN NULL ELSE resolved_by_display_name END,
           silenced_by_user_id = CASE WHEN silenced_by_user_id = $1
               THEN NULL ELSE silenced_by_user_id END,
           silenced_by_display_name = CASE WHEN silenced_by_user_id = $1
               THEN NULL ELSE silenced_by_display_name END
     WHERE acknowledged_by_user_id = $1
        OR resolved_by_user_id = $1
        OR silenced_by_user_id = $1
     RETURNING 1
),
cleared_dashboard_history AS (
    UPDATE ui.dashboard_activity_log SET actor_user_id = NULL WHERE actor_user_id = $1 RETURNING 1
),
anonymized_alert_transitions AS (
    UPDATE notifications.alert_transitions
       SET actor_user_id = '<deleted-user>', actor_display_name = NULL
     WHERE actor_user_id = $1 RETURNING 1
),
anonymized_alert_annotations AS (
    UPDATE notifications.alert_annotations
       SET author_user_id = '<deleted-user>', author_display_name = NULL
     WHERE author_user_id = $1 RETURNING 1
),
anonymized_authz_audit AS (
    UPDATE organization.authz_audit SET actor_id = '<deleted-user>'
     WHERE actor_id = $1
        OR (actor_id IN (SELECT name FROM user_names)
            AND tenant_id IN (SELECT org_id FROM user_orgs))
     RETURNING 1
),
anonymized_assignment_creators AS (
    UPDATE organization.assignments SET created_by = '<deleted-user>'
     WHERE NOT (subject_type = 'user' AND subject_id = $1)
       AND (created_by = $1
            OR (created_by IN (SELECT name FROM user_names)
                AND tenant_id IN (SELECT org_id FROM user_orgs)))
     RETURNING 1
),
anonymized_membership_creators AS (
    UPDATE organization.user_group_memberships SET added_by = '<deleted-user>'
     WHERE user_id <> $1
       AND (added_by = $1
            OR (added_by IN (SELECT name FROM user_names)
                AND group_id IN (
                    SELECT id FROM organization.user_groups
                     WHERE tenant_id IN (SELECT org_id FROM user_orgs))))
     RETURNING 1
),
anonymized_pat_creators AS (
    UPDATE organization.fm_scoped_pats SET created_by = '<deleted-user>'
     WHERE user_id <> $1
       AND (created_by = $1
            OR (created_by IN (SELECT name FROM user_names)
                AND tenant_id IN (SELECT org_id FROM user_orgs)))
     RETURNING 1
),
anonymized_audit AS (
    UPDATE logging.audit_log
       SET username = '<deleted-user>', actor_user_id = NULL,
           ip_address = NULL, params = '{}'::JSONB, error_message = NULL
     WHERE actor_user_id = $1
        OR (actor_user_id IS NULL
            AND username IN (SELECT name FROM user_names)
            AND organization_id IN (SELECT org_id FROM user_orgs))
     RETURNING 1
)
SELECT
    (SELECT count(*) FROM deleted_assignments)::INT AS assignments_deleted,
    (SELECT count(*) FROM deleted_memberships)::INT AS memberships_deleted,
    ((SELECT count(*) FROM deleted_scoped_pats)
      + (SELECT count(*) FROM deleted_admin_removal_claims)
      + (SELECT count(*) FROM deleted_service_tokens)
      + (SELECT count(*) FROM deleted_pat_schedules)
      + (SELECT count(*) FROM deleted_scoped_tokens)
      + (SELECT count(*) FROM deleted_notification_tokens)
      + (SELECT count(*) FROM deleted_inbox)
      + (SELECT count(*) FROM deleted_digest)
      + (SELECT count(*) FROM deleted_preferences)
      + (SELECT count(*) FROM deleted_push_tokens)
      + (SELECT count(*) FROM deleted_destinations)
      + (SELECT count(*) FROM deleted_dashboard_pins)
      + (SELECT count(*) FROM deleted_dashboard_order)
      + (SELECT count(*) FROM deleted_export_tickets)
      + (SELECT count(*) FROM deleted_exports))::INT AS personal_rows_deleted,
    ((SELECT count(*) FROM cleared_dashboard_owners)
      + (SELECT count(*) FROM cleared_alert_owners)
      + (SELECT count(*) FROM cleared_template_authors)
      + (SELECT count(*) FROM cleared_alert_actions))::INT AS owner_refs_cleared,
    ((SELECT count(*) FROM cleared_dashboard_history)
      + (SELECT count(*) FROM anonymized_alert_transitions)
      + (SELECT count(*) FROM anonymized_alert_annotations)
      + (SELECT count(*) FROM anonymized_authz_audit)
      + (SELECT count(*) FROM anonymized_assignment_creators)
      + (SELECT count(*) FROM anonymized_membership_creators)
      + (SELECT count(*) FROM anonymized_pat_creators))::INT AS history_rows_anonymized,
    (SELECT count(*) FROM anonymized_audit)::INT AS audit_rows_anonymized`;
