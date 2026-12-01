import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {hashToken, USERINFO_CACHE_TTL_MS} from './cache';

import type {user_t} from '../../../../../platform/rpc/types';
import type {CachedUserinfo} from '../../types/user/identityAccessCachedUserinfo.types';

// ============================================================================
// USERINFO CACHE
// ============================================================================

// Positive introspection cache — TTL is min(introspectedUserTtlMs, claims.exp).
interface CachedUser {
    user: user_t;
    expiresAt: number;
    // Raw token expiry (ms), kept apart from the shorter cache expiry.
    tokenExpiresAtMs?: number;
}

// Definitive-rejection cache. BoundedMap caps memory between sweeps.
const REJECTED_TOKEN_TTL_MS = 60_000;

/** What the takers of UserCaches use. */
export interface UserCachesContract
    extends Pick<
        UserCaches,
        | 'userinfoCacheStore'
        | 'invalidateUserinfoCache'
        | 'clearUserinfoCache'
        | 'currentEvictionGeneration'
        | 'getCachedUser'
        | 'cacheUser'
        | 'getCachedTokenExpiryMs'
        | 'evictCachedUser'
        | 'evictCachedUserByCredentialId'
        | 'getCachedAccountState'
        | 'cacheAccountState'
        | 'evictCachedUserByUserId'
        | 'getInflightIntrospection'
        | 'registerInflightIntrospection'
        | 'isTokenRejected'
        | 'markTokenRejected'
        | 'unmarkTokenRejected'
        | 'claimFirstLogin'
        | 'sweepUserCaches'
    > {}

/** The in-memory token caches of one process: userinfo, introspected users, account states, single-flight, rejections and seen logins. */
@Injectable()
export class UserCaches implements UserCachesContract {
    private readonly logger = getLogger('user');

    // Cache userinfo by token hash (simple in-memory cache)
    private readonly userinfo = new Map<string, CachedUserinfo>();

    private readonly introspectedUsers = new Map<string, CachedUser>();

    // Bumped on every eviction. cacheUser rejects a write whose captured value is
    // stale, so a revoke that evicts mid-introspection can't be re-poisoned.
    private evictionGeneration = 0;

    // Identity-provider account state per userId. Its TTL is the revocation bound
    // when no Zitadel event reaches Fleet; an event evicts the entry at once.
    private readonly accountStates = new BoundedMap<string, boolean>({
        maxSize: tuning.zitadel.accountStateCacheMax,
        ttlMs: tuning.zitadel.accountStateTtlMs
    });

    // SingleFlight — coalesce concurrent introspections for the same token into
    // one Zitadel call. Without this, an SPA boot fires N parallel /rpc, each
    // races to introspect, and the burst trips Traefik's per-IP login limit.
    private readonly inflightIntrospections = new Map<
        string,
        Promise<user_t | undefined>
    >();

    private readonly rejectedTokens = new BoundedMap<string, number>({
        maxSize: tuning.zitadel.tokenRejectionCacheMax,
        ttlMs: REJECTED_TOKEN_TTL_MS
    });

    // Zitadel token introspection fires on every request and WS message, so
    // logLogin() would otherwise emit an audit row for every single call.
    // One "login" row per token per process, until the entry expires or is evicted.
    // TTL is configured via tuning.zitadel.seenLoginTokenTtlMs; match your Zitadel
    // access-token lifetime (+ small margin).
    private readonly seenLoginTokens = new BoundedMap<string, number>({
        maxSize: tuning.zitadel.seenLoginTokenCacheMax,
        ttlMs: tuning.zitadel.seenLoginTokenTtlMs
    });

    /** The userinfo cache map itself, for its one reader and writer. */
    userinfoCacheStore(): Map<string, CachedUserinfo> {
        return this.userinfo;
    }

    /**
     * Invalidate userinfo cache for a specific token.
     * Call this if you know permissions have changed.
     */
    invalidateUserinfoCache(accessToken: string): void {
        this.userinfo.delete(hashToken(accessToken));
    }

    /**
     * Clear entire userinfo cache.
     * Useful for admin operations that affect multiple users.
     */
    clearUserinfoCache(): void {
        this.userinfo.clear();
        this.logger.info('Userinfo cache cleared');
    }

    currentEvictionGeneration(): number {
        return this.evictionGeneration;
    }

    getCachedUser(token: string): user_t | null {
        const entry = this.introspectedUsers.get(hashToken(token));
        if (!entry) return null;
        if (Date.now() >= entry.expiresAt) {
            this.introspectedUsers.delete(hashToken(token));
            return null;
        }
        return entry.user;
    }

    // Returns false if a concurrent eviction fenced the write off; the caller then
    // re-introspects rather than serving stale permissions.
    cacheUser(
        token: string,
        user: user_t,
        tokenExpEpochSec?: number,
        opts?: {maxTtlMs?: number; evictionGeneration?: number}
    ): boolean {
        if (
            opts?.evictionGeneration !== undefined &&
            opts.evictionGeneration !== this.evictionGeneration
        ) {
            return false;
        }
        const now = Date.now();
        const baseTtl = opts?.maxTtlMs ?? tuning.zitadel.introspectedUserTtlMs;
        const ttlExpiry = now + baseTtl;
        const tokenExpiry =
            typeof tokenExpEpochSec === 'number'
                ? tokenExpEpochSec * 1000
                : Number.POSITIVE_INFINITY;
        this.introspectedUsers.set(hashToken(token), {
            user,
            expiresAt: Math.min(ttlExpiry, tokenExpiry),
            ...(typeof tokenExpEpochSec === 'number' && {
                tokenExpiresAtMs: tokenExpiry
            })
        });
        return true;
    }

    // When the token itself ends; undefined when it carries no expiry or is not cached.
    getCachedTokenExpiryMs(token: string): number | undefined {
        return this.introspectedUsers.get(hashToken(token))?.tokenExpiresAtMs;
    }

    evictCachedUser(token: string): void {
        this.evictionGeneration++;
        this.introspectedUsers.delete(hashToken(token));
    }

    // Evict cached entries whose user_t.credentialId matches (revoke fan-out).
    evictCachedUserByCredentialId(credentialId: string): number {
        this.evictionGeneration++;
        let removed = 0;
        for (const [hash, entry] of this.introspectedUsers) {
            if (entry.user.credentialId === credentialId) {
                this.introspectedUsers.delete(hash);
                removed++;
            }
        }
        return removed;
    }

    getCachedAccountState(userId: string): boolean | undefined {
        return this.accountStates.get(userId);
    }

    // Same eviction fence as cacheUser: a state read before an eviction is stale.
    cacheAccountState(
        userId: string,
        state: {active: boolean; evictionGeneration: number}
    ): boolean {
        if (state.evictionGeneration !== this.evictionGeneration) return false;
        this.accountStates.set(userId, state.active);
        return true;
    }

    // Evict every cached user_t for this userId — used when a role grant /
    // revoke lands so the next request re-introspects instead of serving the
    // pre-revoke shape from cache. Matches on user_t.userId (Zitadel sub) so
    // password-flow users (no credentialId) are also covered. O(N) over the
    // BoundedMap; N is bounded by introspectedUsers' cap, so the linear scan
    // is acceptable at sub-millisecond latency for current caps.
    evictCachedUserByUserId(userId: string): number {
        this.evictionGeneration++;
        this.accountStates.delete(userId);
        let removed = 0;
        for (const [hash, entry] of this.introspectedUsers) {
            if (entry.user.userId === userId) {
                this.introspectedUsers.delete(hash);
                removed++;
            }
        }
        return removed;
    }

    getInflightIntrospection(
        token: string
    ): Promise<user_t | undefined> | undefined {
        return this.inflightIntrospections.get(hashToken(token));
    }

    registerInflightIntrospection(
        token: string,
        promise: Promise<user_t | undefined>
    ): void {
        const key = hashToken(token);
        this.inflightIntrospections.set(key, promise);
        // both handlers so a rejection here doesn't fire unhandledRejection.
        const cleanup = () => this.inflightIntrospections.delete(key);
        promise.then(cleanup, cleanup);
    }

    isTokenRejected(token: string): boolean {
        return this.rejectedTokens.has(hashToken(token));
    }

    markTokenRejected(token: string): void {
        this.rejectedTokens.set(hashToken(token), Date.now());
    }

    unmarkTokenRejected(token: string): void {
        this.rejectedTokens.delete(hashToken(token));
    }

    /** True the first time this token is seen; false on every subsequent call. */
    claimFirstLogin(token: string): boolean {
        const key = hashToken(token);
        if (this.seenLoginTokens.has(key)) return false;
        this.seenLoginTokens.set(key, Date.now());
        return true;
    }

    /** Sweeps the expiring token caches once; the UserCacheSweep worker runs it on a timer. BoundedMap caches purge lazily on read, so only the two plain maps need it. */
    sweepUserCaches(): void {
        const now = Date.now();
        let cleaned = 0;
        for (const [key, value] of this.userinfo.entries()) {
            if (now - value.fetchedAt > USERINFO_CACHE_TTL_MS) {
                this.userinfo.delete(key);
                cleaned++;
            }
        }
        if (cleaned > 0) {
            this.logger.debug(
                'Cleaned %d expired userinfo cache entries',
                cleaned
            );
        }
        for (const [k, v] of this.introspectedUsers) {
            if (now >= v.expiresAt) this.introspectedUsers.delete(k);
        }
    }
}
