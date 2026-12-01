// The live client WebSocket connections of this process: who is connected,
// by socket, connection id, tenant and user, and the bulk actions that follow
// an authz change. ConnectionContext holds one connection; this holds them all.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config/tuning';
import {getLogger} from '../../../shared/services/logging/logger';
import {runBoundedParallel} from '../../../shared/services/runBoundedParallel';
import {buildSender} from '../../utils/webSenderFromRequest.util';
import {scopeAuthChangedNotice} from '../../utils/ws/webUserIdentity.util';
import {type ConnectionContext} from './webConnectionContext.service';
import {ConnectionContextFactory} from './webConnectionContextFactory.service';
import {SessionResumeRegistry} from './webSessionResumeRegistry.service';

import type {WebSocket} from 'ws';
import type {user_t} from '../../../rpc/types';
import type {ConnectionIndex} from '../../types/webConnectionContext.types';

// Background re-check shape: bounded work per sweep.
const RECHECK_PER_SWEEP = 200;
const RECHECK_CONCURRENCY = 16;
const RECHECK_TIMEOUT_MS = 30_000;

@Injectable()
export class ClientConnections implements ConnectionIndex {
    private readonly logger = getLogger('connection-context');
    private readonly registry = new WeakMap<WebSocket, ConnectionContext>();
    private readonly byScope = new Map<string, Set<ConnectionContext>>();
    private readonly contextsById = new Map<string, ConnectionContext>();
    private readonly byUser = new Map<string, Set<ConnectionContext>>();
    private sweepTimer: ReturnType<typeof setInterval> | undefined;

    constructor(
        private readonly resumeRegistry: SessionResumeRegistry,
        private readonly contexts: ConnectionContextFactory
    ) {}

    /** Adds a new connection to every index and makes sure the sweep runs. */
    register(ctx: ConnectionContext): void {
        this.registry.set(ctx.socket, ctx);
        this.contextsById.set(ctx.connectionId, ctx);
        this.startSweeper();
    }

    /** Drops a closed connection from the socket and connection id indexes. */
    unregister(ctx: ConnectionContext): void {
        this.registry.delete(ctx.socket);
        this.contextsById.delete(ctx.connectionId);
    }

    byConnectionId(id: string): ConnectionContext | undefined {
        return this.contextsById.get(id);
    }

    listAll(): ConnectionContext[] {
        return Array.from(this.contextsById.values());
    }

    forSocket(socket: WebSocket): ConnectionContext | undefined {
        return this.registry.get(socket);
    }

    lookupUserIdBySocket(socket: object): user_t['userId'] | undefined {
        const ctx = this.registry.get(socket as WebSocket);
        return ctx?.sender.getUserId();
    }

    /** Logs in a socket: builds its context with the V2 shape loaded once. */
    async fromAuthenticatedSocket(
        socket: WebSocket,
        user: user_t,
        sourceIp?: string,
        token?: string
    ): Promise<ConnectionContext> {
        const sender = buildSender(user, {socket, sourceIp});
        // Build V2 effective shape once at login. Subsequent sync
        // Permission checks evaluate against this cached shape.
        await sender.loadV2EffectiveShape();
        const ctx = this.contexts.create({
            connections: this,
            socket,
            sender,
            sourceIp,
            token
        });
        ctx.setLastUser(user);
        return ctx;
    }

    indexScope(ctx: ConnectionContext, scopeId: string | undefined): void {
        if (!scopeId) return;
        let set = this.byScope.get(scopeId);
        if (!set) {
            set = new Set();
            this.byScope.set(scopeId, set);
        }
        set.add(ctx);
    }

    unindexScope(ctx: ConnectionContext, scopeId: string | undefined): void {
        if (!scopeId) return;
        const set = this.byScope.get(scopeId);
        set?.delete(ctx);
        if (set?.size === 0) this.byScope.delete(scopeId);
    }

    indexUser(ctx: ConnectionContext, userId: string | undefined): void {
        if (!userId) return;
        let set = this.byUser.get(userId);
        if (!set) {
            set = new Set();
            this.byUser.set(userId, set);
        }
        set.add(ctx);
    }

    unindexUser(ctx: ConnectionContext, userId: string | undefined): void {
        if (!userId) return;
        const set = this.byUser.get(userId);
        set?.delete(ctx);
        if (set?.size === 0) this.byUser.delete(userId);
    }

    // Tenant-wide authz mutation (persona / assignment / user-group
    // change). Drops decision caches, marks senders stale, and pings the
    // browser so it re-fetches its permission shape immediately. Without
    // the push, the frontend UI gates stay stale until reconnect.
    invalidateScope(scopeId: string): number {
        this.resumeRegistry.discardParkedForScope(scopeId);
        const set = this.byScope.get(scopeId);
        if (!set) return 0;
        // Same payload for every connection in the tenant — build once.
        const notify = scopeAuthChangedNotice(scopeId);
        for (const ctx of set) ctx.refreshOnNextRequest(notify);
        return set.size;
    }

    // Run `action` on every live context for `userId`; returns how many matched.
    private forEachContextOfUser(
        userId: string,
        action: (ctx: ConnectionContext) => void
    ): number {
        const contexts = this.byUser.get(userId);
        if (!contexts) return 0;
        const matched = [...contexts];
        for (const ctx of matched) action(ctx);
        return matched.length;
    }

    // Invalidate one user's V2 shape across all live tenants.
    invalidateUser(userId: string): number {
        this.resumeRegistry.discardParkedForUser(userId);
        return this.forEachContextOfUser(userId, (ctx) =>
            ctx.sender.clearAuthzDecisionCaches()
        );
    }

    // Force a sender rebuild for matching live sessions on the NEXT request
    // — bypasses REFRESH_INTERVAL_MS. Used by role-grant/revoke/deactivate
    // so the new roles take effect immediately, not after the refresh
    // window. Also pushes a NotifyAuthChanged event so the frontend can
    // re-fetch its permissions (otherwise UI gates that depend on
    // authStore.isPlatformAdmin etc. stay stale until reconnect).
    forceSenderRefresh(userId: string): number {
        this.resumeRegistry.discardParkedForUser(userId);
        // Identical payload across every matched connection — build once.
        const notify = JSON.stringify({
            method: 'NotifyAuthChanged',
            params: {userId}
        });
        return this.forEachContextOfUser(userId, (ctx) =>
            ctx.refreshOnNextRequest(notify)
        );
    }

    // Hard variant for delete: drop the connections matching userId after
    // sending NotifyAuthChanged. forceSenderRefresh alone leaves idle
    // sockets open until the next inbound RPC triggers ensureFreshSender,
    // which is unacceptable for a deleted/disabled user.
    forceSenderDisconnect(userId: string, reason: string): number {
        this.resumeRegistry.discardParkedForUser(userId);
        const notify = JSON.stringify({
            method: 'NotifyAuthChanged',
            params: {userId, reason}
        });
        return this.forEachContextOfUser(userId, (ctx) =>
            ctx.disconnectForAuthChange(notify, reason)
        );
    }

    closeScope(scopeId: string): number {
        this.resumeRegistry.discardParkedForScope(scopeId);
        const contexts = [...(this.byScope.get(scopeId) ?? [])];
        for (const context of contexts) context.closeForScope();
        return contexts.length;
    }

    // Precautionary — Redis recovery. Keeps existing shape until swap.
    rebuildAllShapes(): number {
        let count = 0;
        for (const set of this.byScope.values()) {
            for (const ctx of set) {
                ctx.sender.refreshShapeInBackground();
                count++;
            }
        }
        return count;
    }

    // One interval for the whole process, never one timer per socket.
    private startSweeper(): void {
        if (this.sweepTimer) return;
        this.sweepTimer = setInterval(() => {
            void this.sweepOnce().catch((error) =>
                this.logger.error('session sweep failed', {err: error})
            );
        }, tuning.ws.sessionSweepMs);
        this.sweepTimer.unref?.();
    }

    stopSweeper(): void {
        if (this.sweepTimer) {
            clearInterval(this.sweepTimer);
        }
        this.sweepTimer = undefined;
    }

    /**
     * Closes sockets whose token ended, and re-checks stale or long-idle ones
     * a bounded number at a time. Returns how many were re-checked.
     */
    async sweepOnce(now = Date.now()): Promise<number> {
        const due: ConnectionContext[] = [];
        for (const ctx of this.contextsById.values()) {
            if (ctx.expireIfEnded(now)) continue;
            if (due.length < RECHECK_PER_SWEEP && ctx.recheckDue(now)) {
                due.push(ctx);
            }
        }
        if (due.length === 0) return 0;
        await runBoundedParallel({
            tasks: due,
            run: (ctx) => ctx.recheck(now),
            concurrency: RECHECK_CONCURRENCY,
            perTaskTimeoutMs: RECHECK_TIMEOUT_MS,
            label: 'ws-session-recheck'
        });
        return due.length;
    }
}
