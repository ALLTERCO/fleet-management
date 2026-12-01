import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config/tuning';
import {organizationDeletionStreams} from '../../../redis/services/redisServices.service';
import {buildSender} from '../../utils/webSenderFromRequest.util';
import {userIdentityChanged} from '../../utils/ws/webUserIdentity.util';
import {ConnectionRecheck} from './webConnectionRecheck.service';
import {
    allowsClientSocket,
    isProviderSupport,
    tokenExpiryMs,
    userFromToken
} from './webSessionAuthHooks.service';

import type {WebSocket} from 'ws';
import type {Caller} from '../../../rpc/Caller';
import type {user_t} from '../../../rpc/types';
import type {
    ConnectionHandle,
    ConnectionIndex
} from '../../types/webConnectionContext.types';

// How long the captured WS sender identity is trusted before re-resolving
// against the (cached) userinfo store. Bounds blast radius of stale role.
const REFRESH_INTERVAL_MS = tuning.ws.userRefreshIntervalMs;

/** What ConnectionSenderRefresh offers the connection built on it. */
export interface ConnectionSenderRefreshContract
    extends Pick<
        ConnectionSenderRefresh,
        'ensureFreshSender' | 'rotateToken' | 'setLastUser' | 'sender' | 'user'
    > {}

/** The sender of one connection: re-resolved against the userinfo cache, swapped on change. */
@Injectable()
export abstract class ConnectionSenderRefresh
    extends ConnectionRecheck
    implements ConnectionSenderRefreshContract
{
    protected abstract readonly connections: ConnectionIndex;
    abstract readonly socket: WebSocket;
    // The context itself, as the index knows it.
    protected abstract readonly handle: ConnectionHandle;
    protected outboundSender!: Caller;
    protected sourceIp: string | undefined;
    protected lastUser: user_t | undefined;
    protected refreshInFlight: Promise<Caller | null> | null = null;

    /** Registers the sender's scope and user in the index. */
    protected indexSender(): void {
        this.connections.indexScope(
            this.handle,
            this.outboundSender.getOrganizationId()
        );
        this.connections.indexUser(
            this.handle,
            this.outboundSender.getUserId()
        );
    }

    protected unindexSender(sender: Caller): void {
        this.connections.unindexScope(this.handle, sender.getOrganizationId());
        this.connections.unindexUser(this.handle, sender.getUserId());
    }

    get sender(): Caller {
        return this.outboundSender;
    }

    get user(): user_t | undefined {
        return this.lastUser;
    }

    setLastUser(user: user_t): void {
        this.lastUser = user;
    }

    /**
     * Re-resolve the captured WS user against the userinfo cache when the
     * trust window has elapsed. Rebuilds the sender only on actual change;
     * returns the (possibly new) sender. Resolves to null if the token has
     * been invalidated and the caller should drop the connection.
     */
    async ensureFreshSender(): Promise<Caller | null> {
        const organizationId = this.outboundSender.getOrganizationId();
        if (
            organizationId &&
            (await organizationDeletionStreams.isFenced(organizationId))
        ) {
            this.connections.closeScope(organizationId);
            return null;
        }
        if (!this.token) return this.outboundSender;
        if (this.tokenInvalidated) return null;
        if (
            !isProviderSupport(this.outboundSender) &&
            !this.outboundSender.getCredentialId() &&
            Date.now() - this.lastRefreshedAt < REFRESH_INTERVAL_MS
        ) {
            return this.outboundSender;
        }
        if (this.refreshInFlight) {
            return await this.refreshInFlight;
        }
        this.refreshInFlight = (async () => {
            const fresh = await userFromToken(this.token, this.sourceIp);
            this.lastRefreshedAt = Date.now();
            // Treat a re-resolved MCP credential exactly like an invalidated
            // token: a socket must not outlive the rule that refused it at
            // the upgrade.
            if (!fresh || !allowsClientSocket(fresh.credentialAudience)) {
                this.lastUser = undefined;
                this.tokenInvalidated = true;
                return null;
            }
            if (this.lastUser && !userIdentityChanged(this.lastUser, fresh)) {
                return this.outboundSender;
            }
            return this.swapSender(fresh);
        })().finally(() => {
            this.refreshInFlight = null;
        });
        return await this.refreshInFlight;
    }

    // Build a fresh sender for `fresh`, swap it in, re-index on tenant change.
    private async swapSender(fresh: user_t): Promise<Caller> {
        const prevTenant = this.outboundSender.getOrganizationId();
        const nextTenant = fresh.organizationId;
        const prevUser = this.outboundSender.getUserId();
        const next = buildSender(fresh, {
            socket: this.socket,
            sourceIp: this.sourceIp
        });
        await next.loadV2EffectiveShape();
        this.outboundSender = next;
        this.lastUser = fresh;
        if (prevTenant !== nextTenant) {
            this.connections.unindexScope(this.handle, prevTenant);
            this.connections.indexScope(this.handle, nextTenant);
        }
        if (prevUser !== fresh.userId) {
            this.connections.unindexUser(this.handle, prevUser);
            this.connections.indexUser(this.handle, fresh.userId);
        }
        return next;
    }

    // Pins to same userId + tenant; shares #refreshInFlight with ensureFreshSender.
    async rotateToken(
        newToken: string,
        resolveUser: (
            token: string | undefined
        ) => Promise<user_t | undefined> = userFromToken
    ): Promise<boolean> {
        if (!newToken) return false;
        // Refuse rotation on an already-invalidated context. ensureFreshSender
        // sets #tokenInvalidated when Zitadel introspection returns null —
        // without this check, a concurrent rotateToken could attach a
        // foreign user's token to a socket whose original auth just lapsed.
        if (this.tokenInvalidated) return false;
        while (this.refreshInFlight) {
            await this.waitForRefreshInFlight();
        }
        if (this.tokenInvalidated) return false;
        const work = (async (): Promise<Caller | null> => {
            const fresh = await resolveUser(newToken);
            if (!fresh) return null;
            // Re-check after the resolver await — forceSenderDisconnect on
            // a peer signal could have flipped #tokenInvalidated while we
            // were resolving the new token. Don't clear it silently.
            if (this.tokenInvalidated) return null;
            if (this.lastUser) {
                const sameUser = fresh.userId === this.lastUser.userId;
                const sameTenant =
                    fresh.organizationId === this.lastUser.organizationId;
                if (!sameUser || !sameTenant) return null;
            }
            this.token = newToken;
            this.expiresAtMs = tokenExpiryMs(newToken);
            this.lastRefreshedAt = Date.now();
            this.scheduleRecheck(this.lastRefreshedAt);
            this.noteUnknownExpiry();
            return this.swapSender(fresh);
        })();
        this.refreshInFlight = work.finally(() => {
            this.refreshInFlight = null;
        });
        return (await work) !== null;
    }

    private async waitForRefreshInFlight(): Promise<void> {
        try {
            await this.refreshInFlight;
        } catch (error) {
            this.logger.debug(
                'sender refresh completed with error before token rotation: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}
