import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {
    McpConfirmationClaimsPort,
    McpElicitationSession,
    McpElicitationsPort,
    McpElicitationWait,
    McpEventStreamsPort,
    McpRoutineModePort,
    McpRoutineModeRecord,
    McpStandingApprovalRecord,
    McpStandingApprovalScope,
    McpStandingApprovalsPort
} from '@platform/redis/ports';

/** What McpNullPorts offers its takers. */
interface McpNullPortsContract
    extends Pick<
        McpNullPorts,
        | 'nullMcpEventStreams'
        | 'nullMcpRoutineMode'
        | 'nullMcpStandingApprovals'
        | 'nullMcpConfirmationClaims'
        | 'nullMcpElicitations'
        | 'resetNullMcpConsentForTests'
    > {}

@Injectable()
export class McpNullPorts implements McpNullPortsContract {
    readonly nullMcpEventStreams: McpEventStreamsPort = {
        createSession: async () => {
            return this.mcpEventsUnavailable();
        },
        getSession: async () => {
            return this.mcpEventsUnavailable();
        },
        deleteSession: async () => {
            return this.mcpEventsUnavailable();
        },
        subscribe: async () => {
            return this.mcpEventsUnavailable();
        },
        unsubscribe: async () => {
            return this.mcpEventsUnavailable();
        },
        listSubscriptions: async () => {
            return this.mcpEventsUnavailable();
        },
        updateCursor: async () => {
            return this.mcpEventsUnavailable();
        },
        appendFrame: async () => {
            return this.mcpEventsUnavailable();
        },
        replay: async () => {
            return this.mcpEventsUnavailable();
        },
        acquireReader: async () => {
            return this.mcpEventsUnavailable();
        },
        renewReader: async () => {
            return this.mcpEventsUnavailable();
        },
        ownsReader: async () => {
            return this.mcpEventsUnavailable();
        },
        releaseReader: async () => {
            return this.mcpEventsUnavailable();
        },
        available: () => {
            return false;
        }
    };
    private mcpEventsUnavailable(): never {
        throw new Error('Durable MCP event streams require Redis');
    }
    // In-process state for no-Redis setups; a restart re-asks approvals and refuses old tokens
    private readonly nullApprovals = new Map<
        string,
        McpStandingApprovalRecord
    >();
    private readonly nullConfirmationClaims = new Map<string, number>();
    // The process start, not module load: this module may load after a token was issued.
    private nullConfirmationClaimsStartedAtMs = performance.timeOrigin;
    private readonly nullElicitationSessions = new Map<
        string,
        {session: McpElicitationSession; expiresAt: number}
    >();
    private readonly nullElicitationWaits = new Map<
        string,
        Map<string, McpElicitationWait>
    >();
    private readonly nullRoutineModes = new Map<string, McpRoutineModeRecord>();
    private readonly nullRoutineKey = (
        organizationId: string,
        credentialId: string
    ) => JSON.stringify([organizationId, credentialId]);
    readonly nullMcpRoutineMode: McpRoutineModePort = {
        get: async (organizationId, credentialId) => {
            const record = this.nullRoutineModes.get(
                this.nullRoutineKey(organizationId, credentialId)
            );
            return record ? {...record} : null;
        },
        put: async (record, keepUntilMs, force) => {
            const key = this.nullRoutineKey(
                record.organizationId,
                record.credentialId
            );
            const current = this.nullRoutineModes.get(key);
            if (current?.blocked && !force) return false;
            if (keepUntilMs <= Date.now()) return true;
            this.nullRoutineModes.set(key, {...record});
            return true;
        },
        remove: async (organizationId, credentialId, force) => {
            const key = this.nullRoutineKey(organizationId, credentialId);
            if (this.nullRoutineModes.get(key)?.blocked && !force) return;
            this.nullRoutineModes.delete(key);
        },
        noteDecline: async (organizationId, credentialId, maxDeclines) => {
            const key = this.nullRoutineKey(organizationId, credentialId);
            const current = this.nullRoutineModes.get(key);
            if (!current || current.blocked) return false;
            const declines = current.declines + 1;
            if (declines >= maxDeclines) {
                this.nullRoutineModes.delete(key);
                return false;
            }
            this.nullRoutineModes.set(key, {...current, declines});
            return true;
        },
        clearDeclines: async (organizationId, credentialId) => {
            const key = this.nullRoutineKey(organizationId, credentialId);
            const current = this.nullRoutineModes.get(key);
            if (current && !current.blocked) {
                this.nullRoutineModes.set(key, {...current, declines: 0});
            }
        }
    };
    readonly nullMcpStandingApprovals: McpStandingApprovalsPort = {
        grant: async (record, maxTotal) => {
            const live = this.liveNullApprovals();
            if (!this.nullApprovals.has(record.id) && live.length >= maxTotal) {
                return false;
            }
            this.nullApprovals.set(record.id, {...record});
            return true;
        },
        get: async (id) => {
            const record = this.nullApprovals.get(id);
            if (!record || record.expiresAtMs <= Date.now()) return null;
            return {...record};
        },
        list: async (scope) => {
            return this.liveNullApprovals()
                .filter((record) => this.approvalInScope(record, scope))
                .sort((a, b) => a.grantedAtMs - b.grantedAtMs)
                .map((record) => ({...record}));
        },
        revoke: async (id, scope) => {
            const record = this.nullApprovals.get(id);
            if (!record || !this.approvalInScope(record, scope)) return false;
            return this.nullApprovals.delete(id);
        }
    };
    readonly nullMcpConfirmationClaims: McpConfirmationClaimsPort = {
        claim: async ({tokenDigest, issuedAtMs, expiresAtMs}) => {
            // Tokens carry whole seconds, so the start is compared at that grain.
            if (
                issuedAtMs <
                Math.floor(this.nullConfirmationClaimsStartedAtMs / 1000) * 1000
            ) {
                return 'predates_store';
            }
            const now = Date.now();
            for (const [seen, expiresAt] of this.nullConfirmationClaims) {
                if (expiresAt < now) this.nullConfirmationClaims.delete(seen);
            }
            if (this.nullConfirmationClaims.has(tokenDigest))
                return 'already_used';
            this.nullConfirmationClaims.set(tokenDigest, expiresAtMs);
            return 'claimed';
        }
    };
    readonly nullMcpElicitations: McpElicitationsPort = {
        createSession: async (session, {ttlMs, maxSessions}) => {
            const now = Date.now();
            if (
                !this.nullElicitationSessions.has(session.id) &&
                this.liveNullElicitationSessions(now) >= maxSessions
            ) {
                return false;
            }
            this.nullElicitationSessions.set(session.id, {
                session: {...session},
                expiresAt: now + ttlMs
            });
            return true;
        },
        getSession: async (id, ttlMs) => {
            const entry = this.nullElicitationSessions.get(id);
            const now = Date.now();
            if (!entry || entry.expiresAt <= now) return null;
            entry.expiresAt = now + ttlMs;
            return {...entry.session};
        },
        deleteSession: async (id, binding) => {
            const entry = this.nullElicitationSessions.get(id);
            if (!entry || entry.session.binding !== binding) return null;
            this.nullElicitationSessions.delete(id);
            const waits = [
                ...(this.nullElicitationWaits.get(id)?.values() ?? [])
            ];
            this.nullElicitationWaits.delete(id);
            return waits;
        },
        registerWait: async (wait) => {
            const waits =
                this.nullElicitationWaits.get(wait.sessionId) ?? new Map();
            waits.set(wait.requestId, {...wait});
            this.nullElicitationWaits.set(wait.sessionId, waits);
        },
        takeWait: async ({sessionId, requestId, binding}) => {
            const waits = this.nullElicitationWaits.get(sessionId);
            const wait = waits?.get(requestId);
            if (!waits || !wait || wait.binding !== binding) return null;
            waits.delete(requestId);
            if (waits.size === 0) this.nullElicitationWaits.delete(sessionId);
            return wait.expiresAtMs > Date.now() ? wait : null;
        },
        // One process, one instance: an answer for another instance has no taker.
        deliver: async () => {
            return false;
        },
        onDelivery: async () => {}
    };
    private liveNullApprovals(now = Date.now()): McpStandingApprovalRecord[] {
        for (const [id, record] of this.nullApprovals) {
            if (record.expiresAtMs <= now) this.nullApprovals.delete(id);
        }
        return [...this.nullApprovals.values()];
    }
    private approvalInScope(
        record: McpStandingApprovalRecord,
        scope: McpStandingApprovalScope
    ): boolean {
        return (
            record.organizationId === scope.organizationId &&
            (scope.userId === undefined || record.userId === scope.userId)
        );
    }
    private liveNullElicitationSessions(now = Date.now()): number {
        for (const [id, entry] of this.nullElicitationSessions) {
            if (entry.expiresAt > now) continue;
            this.nullElicitationSessions.delete(id);
            this.nullElicitationWaits.delete(id);
        }
        return this.nullElicitationSessions.size;
    }
    /** Test seam: the in-process consent state as a fresh process would have it. */
    resetNullMcpConsentForTests(startedAtMs = Date.now()): void {
        this.nullApprovals.clear();
        this.nullRoutineModes.clear();
        this.nullConfirmationClaims.clear();
        this.nullConfirmationClaimsStartedAtMs = startedAtMs;
        this.nullElicitationSessions.clear();
        this.nullElicitationWaits.clear();
    }

    constructor(parts: NullPortParts) {
        parts.register({
            nullMcpEventStreams: this.nullMcpEventStreams,
            nullMcpRoutineMode: this.nullMcpRoutineMode,
            nullMcpStandingApprovals: this.nullMcpStandingApprovals,
            nullMcpConfirmationClaims: this.nullMcpConfirmationClaims,
            nullMcpElicitations: this.nullMcpElicitations,
            resetNullMcpConsentForTests:
                this.resetNullMcpConsentForTests.bind(this)
        });
    }
}
