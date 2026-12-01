// Random session id, never the FM token; only its hash is stored; only a signed-in request renews it.

import {randomBytes} from 'node:crypto';

import {IdentityAccessDirectoryFacade} from '@modules/identity-access/public/facade/identityAccess.directory.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    nodeRedEditorSessions,
    sessionSignals
} from '@platform/redis/services/redisServices.service';
import {BoundedMap} from '@platform/shared/services/boundedMap';
import {getLogger} from '@platform/shared/services/logging/logger';

import {SessionNotifications} from '../../../../identity-access/application/services/user/sessionNotifications';
import {
    editorPrincipal,
    editorSessionKey,
    refused,
    requireOrganization,
    requireUserId
} from '../../utils/automationEditorSession.util';
import {EditorTunnels} from '../../utils/nodeRed/editorTunnels';
import {mayUseNodeRedEditor} from './editorAccess';
import {OrgLock} from './orgLock';

import type {
    NodeRedEditorSessionRecord,
    SessionSignal
} from '@platform/redis/ports';
import type {user_t} from '@platform/rpc/types';
import type {OpenedEditorSession} from '../../types/automationEditorSession.types';
import type {EditorSessionCheck} from '../../types/automationEditorSessionNodeRed.types';

// A user may keep a few editor tabs or browsers; older sessions are dropped.
const EDITOR_SESSIONS_PER_USER = 10;
// The permission recheck reads the policy store; once a minute is enough.
const ACCESS_RECHECK_MS = 60_000;
const ACCESS_RECHECK_MAX = 10_000;
const SESSION_ID_BYTES = 32;
// How late an open editor socket may notice that its session ended.
const SOCKET_SWEEP_MS = 30_000;

/** What the editor proxy and the app boot and shutdown use of the editor sessions. */
interface EditorSessionStore {
    openEditorSession(input: {
        user: user_t;
        presentedId?: string;
    }): Promise<OpenedEditorSession>;
    checkEditorSession(sessionId: string): Promise<EditorSessionCheck>;
    closeEditorSession(sessionId: string): Promise<void>;
    revokeEditorSessionsForUser(userId: string): Promise<void>;
    revokeEditorSessionHolder(sessionId: string): Promise<void>;
    closeEndedEditorTunnels(): Promise<number>;
    followUserSessionSignal(
        signal: Pick<SessionSignal, 'kind' | 'userId'>
    ): Promise<void>;
    startEditorSessionRevocation(): Promise<void>;
    stopEditorSocketSweep(): void;
}

/** The Node-RED editor sessions: open, check and end them, and revoke them on user signals. */
@Injectable()
export class EditorSession implements EditorSessionStore {
    // Account, role and credential changes; a socket opening or closing is not one.
    private static readonly REVOKING_SIGNALS: ReadonlySet<
        SessionSignal['kind']
    > = new Set(['force-disconnect', 'auth-changed', 'credential-revoked']);

    private readonly logger = getLogger('node-red-editor-session');
    private readonly recentAccess = new BoundedMap<string, user_t>({
        maxSize: ACCESS_RECHECK_MAX,
        ttlMs: ACCESS_RECHECK_MS
    });
    private revocationStarted = false;
    private socketSweep: ReturnType<typeof setInterval> | null = null;

    public constructor(
        private readonly editorTunnels: EditorTunnels,
        private readonly orgLock: OrgLock,
        private readonly sessionNotifications: SessionNotifications,
        private readonly identityAccessDirectory: IdentityAccessDirectoryFacade
    ) {}

    /** A still-valid session the same user presents is refreshed in place instead of opening a second. */
    public async openEditorSession(input: {
        user: user_t;
        presentedId?: string;
    }): Promise<OpenedEditorSession> {
        const previous = await EditorSession.reusableRecord(
            input.presentedId,
            input.user
        );
        const sessionId =
            previous && input.presentedId
                ? input.presentedId
                : randomBytes(SESSION_ID_BYTES).toString('hex');
        const record = EditorSession.sessionRecord({
            user: input.user,
            previous
        });
        const key = editorSessionKey(sessionId);
        await nodeRedEditorSessions.put({
            key,
            record,
            ttlMs: EditorSession.remainingTtl(record, Date.now()),
            perUserMax: EDITOR_SESSIONS_PER_USER
        });
        this.recentAccess.delete(key);
        return {sessionId, expiresAt: record.maxExpiresAt};
    }

    /** Validates without extending, then rechecks the user may still use the editor; a refused session is deleted. */
    public async checkEditorSession(
        sessionId: string
    ): Promise<EditorSessionCheck> {
        const key = editorSessionKey(sessionId);
        const record = await EditorSession.liveRecord(key);
        if (!record) return refused('expired');
        const access = await this.recheckedAccess(key, record);
        if (!access.ok) await nodeRedEditorSessions.delete(key);
        return access;
    }

    /** Ends one session and its open sockets, e.g. on logout from this browser. */
    public async closeEditorSession(sessionId: string): Promise<void> {
        const key = editorSessionKey(sessionId);
        this.recentAccess.delete(key);
        this.editorTunnels.closeEditorTunnelsForSession(sessionId);
        await nodeRedEditorSessions.delete(key);
    }

    /** Ends every session and open editor socket of the user. */
    public async revokeEditorSessionsForUser(userId: string): Promise<void> {
        this.editorTunnels.closeEditorTunnelsForUser(userId);
        await nodeRedEditorSessions.deleteForUser(userId);
    }

    /** Ends every session of the user holding the presented one, e.g. when that browser's keepalive fails sign-in. */
    public async revokeEditorSessionHolder(sessionId: string): Promise<void> {
        const record = await nodeRedEditorSessions.get(
            editorSessionKey(sessionId)
        );
        await this.closeEditorSession(sessionId);
        if (record) await this.revokeEditorSessionsForUser(record.userId);
    }

    /** Closes the open sockets whose session idled out, ended or lost access. */
    public async closeEndedEditorTunnels(): Promise<number> {
        let closed = 0;
        for (const sessionId of this.editorTunnels.openEditorTunnelSessions()) {
            if (await this.sessionHasEnded(sessionId)) {
                closed +=
                    this.editorTunnels.closeEditorTunnelsForSession(sessionId);
            }
        }
        return closed;
    }

    /** Revokes on account, role and credential changes, local or from a peer. */
    public async followUserSessionSignal(
        signal: Pick<SessionSignal, 'kind' | 'userId'>
    ): Promise<void> {
        if (!signal.userId || !EditorSession.REVOKING_SIGNALS.has(signal.kind))
            return;
        await this.revokeEditorSessionsForUser(signal.userId);
    }

    /** Follows user signals from this instance and peers and closes sockets of ended sessions; call once at boot. */
    public async startEditorSessionRevocation(): Promise<void> {
        if (this.revocationStarted) return;
        this.revocationStarted = true;
        this.socketSweep = setInterval(
            () => this.sweepEditorTunnels(),
            SOCKET_SWEEP_MS
        );
        this.socketSweep.unref();
        const revokeOnSignal = (
            signal: Pick<SessionSignal, 'kind' | 'userId'>
        ): void => this.revokeOnSignal(signal);
        this.sessionNotifications.onLocalUserSessionSignal(revokeOnSignal);
        await sessionSignals.on(revokeOnSignal);
    }

    /** Stops the socket sweep; signal listeners end with the process. */
    public stopEditorSocketSweep(): void {
        if (this.socketSweep) clearInterval(this.socketSweep);
        this.socketSweep = null;
    }

    private async currentAccess(
        record: NodeRedEditorSessionRecord
    ): Promise<EditorSessionCheck> {
        const user = await this.identityAccessDirectory.attachEffectiveShape(
            record.principal
        );
        if (!(await mayUseNodeRedEditor(user)))
            return refused('permissionLost');
        return {ok: true, user};
    }

    private async recheckedAccess(
        key: string,
        record: NodeRedEditorSessionRecord
    ): Promise<EditorSessionCheck> {
        if (!this.orgLock.nodeRedOrgAllows(record.organizationId)) {
            return refused('wrongOrganization');
        }
        const cached = this.recentAccess.get(key);
        if (cached) return {ok: true, user: cached};
        const access = await this.currentAccess(record);
        if (access.ok) this.recentAccess.set(key, access.user);
        return access;
    }

    // Unknown is not "no": a store outage keeps the socket until the next sweep.
    private async sessionHasEnded(sessionId: string): Promise<boolean> {
        try {
            return !(await this.checkEditorSession(sessionId)).ok;
        } catch (error) {
            this.logger.warn('Node-RED editor socket check failed', {
                err: error
            });
            return false;
        }
    }

    private sweepEditorTunnels(): void {
        this.closeEndedEditorTunnels().catch((error) => {
            this.logger.error('closing ended Node-RED editor sockets failed', {
                err: error
            });
        });
    }

    private revokeOnSignal(
        signal: Pick<SessionSignal, 'kind' | 'userId'>
    ): void {
        this.followUserSessionSignal(signal).catch((error) => {
            this.logger.error(
                'revoking Node-RED editor sessions of %s failed',
                signal.userId,
                {err: error}
            );
        });
    }

    private static remainingTtl(
        record: NodeRedEditorSessionRecord,
        now: number
    ): number {
        return Math.min(tuning.nodeRed.sessionTtlMs, record.maxExpiresAt - now);
    }

    private static async reusableRecord(
        presentedId: string | undefined,
        user: user_t
    ): Promise<NodeRedEditorSessionRecord | null> {
        if (!presentedId) return null;
        const record = await nodeRedEditorSessions.get(
            editorSessionKey(presentedId)
        );
        if (!record || record.maxExpiresAt <= Date.now()) return null;
        const sameHolder =
            record.userId === user.userId &&
            record.organizationId === user.organizationId;
        return sameHolder ? record : null;
    }

    private static sessionRecord(input: {
        user: user_t;
        previous: NodeRedEditorSessionRecord | null;
    }): NodeRedEditorSessionRecord {
        const {user, previous} = input;
        const now = Date.now();
        return {
            userId: requireUserId(user),
            username: user.username,
            ...(user.displayName ? {displayName: user.displayName} : {}),
            organizationId: requireOrganization(user),
            createdAt: previous?.createdAt ?? now,
            maxExpiresAt:
                previous?.maxExpiresAt ?? now + tuning.nodeRed.sessionMaxAgeMs,
            principal: editorPrincipal(user)
        };
    }

    // Writes cap idle expiry at the hard end so a record stays inside its lifetime; reading never extends it.
    private static async liveRecord(
        key: string
    ): Promise<NodeRedEditorSessionRecord | null> {
        const record = await nodeRedEditorSessions.get(key);
        return record && record.maxExpiresAt > Date.now() ? record : null;
    }
}
