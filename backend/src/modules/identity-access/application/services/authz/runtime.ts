// Lazy-init singleton holding resolver dependencies (Redis cache + Postgres DB).
// Heavy modules (db.ts, redis-cache.ts) load via dynamic import at init time so
// importing the runtime accessors does not pull in Postgres or ioredis at
// module-load — keeps callers (CommandSender) import-light.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {stripUrlUserinfo} from '../../../../../platform/config/utils/configRedact.util';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {readyAuthzRuntimeService} from '../ports/authzRuntimeService.slot';
import {
    invalidateTenantSessions,
    rebuildAllSessionShapes
} from './invalidation';
import {bumpOrganizationAccessVersion} from './organizationCacheVersions';
import {
    __setAuthzRuntimeForTests,
    type AuthzRuntime,
    setAuthzRuntime,
    tryGetAuthzRuntime
} from './runtimeHandle';

export type {AuthzRuntime};
export {__setAuthzRuntimeForTests, tryGetAuthzRuntime};

export interface AuthzRuntimeStatus {
    initialized: boolean;
    redis: boolean;
    l1Size: number;
}

/** What AuthzRuntimeService offers its takers. */
export interface AuthzRuntimeServiceContract
    extends Pick<
        AuthzRuntimeService,
        | 'initAuthzRuntime'
        | 'getAuthzRuntimeStatus'
        | 'invalidateAuthzTenant'
        | 'invalidateAuthzTenantStrict'
        | 'invalidateAuthzTenantHere'
        | 'invalidateAuthzTenantCache'
        | 'shutdownAuthzRuntime'
    > {}

@Injectable()
export class AuthzRuntimeService implements AuthzRuntimeServiceContract {
    private readonly logger = getLogger('authz-runtime');

    private readonly INIT_RETRY_INTERVAL_MS = envInt(
        'FM_AUTHZ_INIT_RETRY_MS',
        30_000,
        1000
    );

    private initRetryTimer: ReturnType<typeof setInterval> | null = null;

    // Idempotent. Self-heals on Redis recovery; rebuilds shapes on live sessions.
    async initAuthzRuntime(): Promise<void> {
        if (tryGetAuthzRuntime()) return;
        try {
            const [
                {loadAuthzConfig},
                {RedisAuthzCache},
                {InMemoryAuthzCache},
                {initSharedRedis, getSharedRedis},
                {tuning},
                {PostgresResolverDb},
                {L1AuthzCache}
            ] = await Promise.all([
                import('./config.js'),
                import('./redis-cache.js'),
                import('./memory-cache.js'),
                import('../../../../../platform/redis/RedisClients.js'),
                import('../../../../../platform/config/index.js'),
                import('./db.js'),
                import('./l1-cache.js')
            ]);
            const cfg = loadAuthzConfig();
            let cache: import('../../types/authz/cache').AuthzCache;
            if (tuning.redis.disabled) {
                // Boot-time selection — null-equivalent adapter; same
                // interface, Postgres source-of-truth lookups every time.
                cache = new InMemoryAuthzCache();
            } else {
                // Idempotent — the app boot boot also calls this.
                initSharedRedis({url: tuning.redis.url});
                const redisCache = new RedisAuthzCache(cfg, getSharedRedis());
                if (!(await redisCache.ping())) {
                    await redisCache.close();
                    throw new Error('redis ping failed');
                }
                cache = redisCache;
            }
            const db = new PostgresResolverDb();
            const l1 = new L1AuthzCache(cfg);
            await l1.wireInvalidation(cache);
            const unsubscribeWsInvalidation =
                await cache.subscribeInvalidations((tenantId) => {
                    // Mirror invalidateAuthzTenant's local-process side effects on
                    // every peer instance so the shared group cache + sender shapes
                    // drop on the same hop as L1/L2.
                    bumpOrganizationAccessVersion(tenantId);
                    try {
                        invalidateTenantSessions(tenantId);
                    } catch (err) {
                        this.logger.warn('ws authz invalidation failed', {err});
                    }
                });
            setAuthzRuntime({cache, db, l1, unsubscribeWsInvalidation});
            const {registerModule} = await import(
                '../../../../../platform/observability/Observability.js'
            );
            registerModule('authz', {
                stats: () => ({
                    initialized: true,
                    l1Size: l1.size()
                }),
                topology: {
                    role: 'service',
                    cluster: 'security',
                    upstreams: ['auth'],
                    downstreams: ['commander'],
                    label: 'Authz',
                    description: 'Authorization runtime + L1 cache',
                    route: '/monitoring/services'
                }
            });
            this.logger.info(
                'authz runtime initialised (redis=%s)',
                stripUrlUserinfo(cfg.redisUrl)
            );
            if (this.initRetryTimer) {
                clearInterval(this.initRetryTimer);
                this.initRetryTimer = null;
            }
            // Recover live sessions whose shape was null during the outage.
            try {
                const count = rebuildAllSessionShapes();
                if (count > 0) {
                    this.logger.info(
                        'authz runtime: triggered shape rebuild on %d live sessions',
                        count
                    );
                }
            } catch (err) {
                this.logger.warn('post-init shape rebuild failed', {err});
            }
        } catch (err) {
            this.logger.warn('authz runtime init failed', {err});
            if (!this.initRetryTimer) {
                this.initRetryTimer = setInterval(() => {
                    if (tryGetAuthzRuntime()) {
                        if (this.initRetryTimer)
                            clearInterval(this.initRetryTimer);
                        this.initRetryTimer = null;
                        return;
                    }
                    void this.initAuthzRuntime();
                }, this.INIT_RETRY_INTERVAL_MS);
            }
        }
    }

    async getAuthzRuntimeStatus(): Promise<AuthzRuntimeStatus> {
        const rt = tryGetAuthzRuntime();
        if (!rt) return {initialized: false, redis: false, l1Size: 0};
        return {
            initialized: true,
            redis: await rt.cache.ping(),
            l1Size: rt.l1.size()
        };
    }

    async invalidateAuthzTenant(tenantId: string): Promise<void> {
        // Advance the access version so filteredDeviceCache + #orgDeviceIds drop
        // on the same hop as a persona/assignment/role mutation.
        bumpOrganizationAccessVersion(tenantId);
        await this.invalidateAuthzTenantCache(tenantId);
    }

    // For a caller that must fail when the change does not reach other processes.
    async invalidateAuthzTenantStrict(tenantId: string): Promise<void> {
        bumpOrganizationAccessVersion(tenantId);
        const rt = tryGetAuthzRuntime();
        if (!rt) throw new Error('authz runtime missing');
        await this.invalidateRuntimeTenant(rt, tenantId);
    }

    // Drops this process's own rights state and moves the shared version, without
    // telling peers: for a signal every process receives on its own.
    async invalidateAuthzTenantHere(tenantId: string): Promise<void> {
        const rt = tryGetAuthzRuntime();
        if (!rt) throw new Error('authz runtime missing');
        await rt.cache.bumpVersion(tenantId);
        bumpOrganizationAccessVersion(tenantId);
        rt.l1.invalidateTenant(tenantId);
        invalidateTenantSessions(tenantId);
    }

    // The invalidator the AuthzInvalidation provider is handed when it is built.
    async invalidateAuthzTenantCache(tenantId: string): Promise<void> {
        const rt = tryGetAuthzRuntime();
        if (!rt) {
            this.logger.error(
                'authz runtime missing — invalidation skipped for tenant=%s; permission changes will not propagate until init succeeds',
                tenantId
            );
            return;
        }
        try {
            await this.invalidateRuntimeTenant(rt, tenantId);
        } catch (err) {
            this.logger.warn('authz invalidation failed tenant=%s', tenantId, {
                err
            });
        }
    }

    private async invalidateRuntimeTenant(
        rt: AuthzRuntime,
        tenantId: string
    ): Promise<void> {
        rt.l1.invalidateTenant(tenantId);
        await rt.cache.invalidate(tenantId);
    }

    async shutdownAuthzRuntime(): Promise<void> {
        if (this.initRetryTimer) {
            clearInterval(this.initRetryTimer);
            this.initRetryTimer = null;
        }
        const rt = tryGetAuthzRuntime();
        if (!rt) return;
        try {
            rt.l1.close();
            rt.unsubscribeWsInvalidation();
            await rt.cache.close();
        } catch (err) {
            this.logger.warn('authz runtime shutdown error', {err});
        }
        setAuthzRuntime(null);
    }
}

export async function initAuthzRuntime(): Promise<void> {
    await readyAuthzRuntimeService().initAuthzRuntime();
}

export async function getAuthzRuntimeStatus(): Promise<AuthzRuntimeStatus> {
    return readyAuthzRuntimeService().getAuthzRuntimeStatus();
}

export async function invalidateAuthzTenant(tenantId: string): Promise<void> {
    await readyAuthzRuntimeService().invalidateAuthzTenant(tenantId);
}

// For a caller that must fail when the change does not reach other processes.
export async function invalidateAuthzTenantStrict(
    tenantId: string
): Promise<void> {
    await readyAuthzRuntimeService().invalidateAuthzTenantStrict(tenantId);
}

// Drops this process's own rights state and moves the shared version, without
// telling peers: for a signal every process receives on its own.
export async function invalidateAuthzTenantHere(
    tenantId: string
): Promise<void> {
    await readyAuthzRuntimeService().invalidateAuthzTenantHere(tenantId);
}

// The invalidator the AuthzInvalidation provider is handed when it is built.
export async function invalidateAuthzTenantCache(
    tenantId: string
): Promise<void> {
    await readyAuthzRuntimeService().invalidateAuthzTenantCache(tenantId);
}

export async function shutdownAuthzRuntime(): Promise<void> {
    await readyAuthzRuntimeService().shutdownAuthzRuntime();
}
