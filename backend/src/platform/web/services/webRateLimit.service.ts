/** Per-user, per-method token-bucket rate limiter for RPC transports. */

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import RpcError from '../../rpc/types/RpcError';
import * as AuditLogger from '../../shared/services/auditPort';
import {BoundedMap} from '../../shared/services/boundedMap';
import {RateLimiterSlot} from './ports/rateLimit.slot';
import {HttpRouteLimiter} from './webHttpRouteLimiter.service';
import {
    type TokenBucketLimiter,
    TokenBucketLimiterFactory
} from './webTokenBucketLimiter.service';

import type {NextFunction, Request, Response} from 'express';
import type {RateLimitPool} from '../../rpc/types/rpcPorts';
import type {
    HttpRouteLimitOptions,
    RateLimiterPort
} from './ports/rateLimit.slot';

export {TokenBucketLimiterFactory};

interface InitResult {
    general: TokenBucketLimiter;
    expensive: TokenBucketLimiter;
    billing: TokenBucketLimiter;
    orgGeneral: TokenBucketLimiter;
    orgExpensive: TokenBucketLimiter;
    orgBilling: TokenBucketLimiter;
    expensiveMethods: ReadonlySet<string>;
}

const LOWER_METHOD_CACHE_MAX = 512;

@Injectable()
export class RateLimiter extends HttpRouteLimiter implements RateLimiterPort {
    public constructor(buckets: TokenBucketLimiterFactory) {
        super(buckets);
    }

    // The per-user pools, the per-org overlay (caps fleet-wide damage from one noisy tenant) and the legacy CSV.
    private limits: InitResult | null = null;
    // Method → pool registry filled when Commander registers a component with
    // @RateLimit methods. Overrides the CSV when present.
    private readonly declaredPool = new Map<string, RateLimitPool>();
    // Memoizes method → lowercase. RPC volume is high; the toLowerCase
    // allocation per call is wasted on the bounded set of registered methods.
    private readonly lowerMethodCache = new BoundedMap<string, string>({
        maxSize: LOWER_METHOD_CACHE_MAX
    });

    /** Called through rpc-core's transport-limits port for each @RateLimit method. */
    registerRateLimitPool(method: string, pool: RateLimitPool): void {
        this.declaredPool.set(method.toLowerCase(), pool);
    }

    private init(): InitResult {
        if (!this.limits) {
            const t = tuning.http;
            this.limits = {
                general: this.newLimiter(t.rateLimitGeneralRpm),
                expensive: this.newLimiter(t.rateLimitExpensiveRpm),
                billing: this.newLimiter(t.rateLimitBillingRpm),
                orgGeneral: this.newLimiter(t.rateLimitOrgGeneralRpm),
                orgExpensive: this.newLimiter(t.rateLimitOrgExpensiveRpm),
                orgBilling: this.newLimiter(t.rateLimitOrgBillingRpm),
                // Lowercase: dispatch is case-insensitive, so the CSV must match
                // a lowercased method name (else expensive methods fall to general).
                expensiveMethods: new Set(
                    t.rateLimitExpensiveMethods.map((m) => m.toLowerCase())
                )
            };
            this.ensureSweepTimer();
        }
        return this.limits;
    }

    // The per-user pools, then the HTTP route buckets (base class), on every sweep tick.
    protected override sweepPools(): void {
        const {expensiveMethods: _csv, ...pools} = this.limits ?? {};
        for (const limiter of Object.values(pools)) limiter.sweep();
        super.sweepPools();
    }

    private lowerMethodKey(method: string): string {
        const cached = this.lowerMethodCache.get(method);
        if (cached !== undefined) return cached;
        const lower = method.toLowerCase();
        this.lowerMethodCache.set(method, lower);
        return lower;
    }

    // Org bucket first so a noisy tenant can't drain users' per-user
    // allowance just to be rejected. User-bucket rejection refunds the org
    // token to keep accounting clean. Anon → '<anon>' sentinel; missing
    // orgId skips only the overlay.
    enforceRateLimit(
        userId: string,
        method: string,
        organizationId?: string | null
    ): void {
        const limits = this.init();
        const userKey = userId || '<anon>';
        // Lower-case for both classification and bucket key, so case variation
        // can't split one method into separate buckets (multiplying the cap).
        const methodKey = this.lowerMethodKey(method);
        const {userPool, orgPool} = this.poolsFor(limits, methodKey);
        const userBucketKey = `${userKey}:${methodKey}`;
        const orgBucketKey = organizationId
            ? `${organizationId}:${methodKey}`
            : null;

        if (orgBucketKey && !orgPool.consume(orgBucketKey)) {
            this.rejectOrganization(userKey, method, organizationId);
        }

        if (!userPool.consume(userBucketKey)) {
            // Refund the org-bucket token we just consumed so the noisy user
            // doesn't drain the whole tenant's allowance on the way out.
            if (orgBucketKey) orgPool.refund(orgBucketKey);
            this.rejectUser(userKey, method, organizationId);
        }
    }

    // The pools one method draws from: the declared pool, else the legacy list, else general.
    private poolsFor(limits: InitResult, methodKey: string) {
        // @RateLimit declaration wins over the legacy CSV — registry is the SoT
        // once a method is decorated; CSV stays as the fallback for un-migrated
        // call sites.
        const declared = this.declaredPool.get(methodKey);
        const pool: RateLimitPool =
            declared ??
            (limits.expensiveMethods.has(methodKey) ? 'expensive' : 'general');
        if (pool === 'billing') {
            return {userPool: limits.billing, orgPool: limits.orgBilling};
        }
        if (pool === 'expensive') {
            return {userPool: limits.expensive, orgPool: limits.orgExpensive};
        }
        return {userPool: limits.general, orgPool: limits.orgGeneral};
    }

    private rejectOrganization(
        userKey: string,
        method: string,
        organizationId: string | null | undefined
    ): never {
        this.logger.warn(
            'rate limit: org=%s method=%s (user=%s)',
            organizationId,
            method,
            userKey
        );
        void AuditLogger.logRateLimitExceeded({
            username: userKey,
            method,
            scope: 'organization',
            organizationId
        });
        throw RpcError.Domain('RateLimitExceeded', {
            details: {method, scope: 'organization'}
        });
    }

    private rejectUser(
        userKey: string,
        method: string,
        organizationId: string | null | undefined
    ): never {
        this.logger.warn('rate limit: user=%s method=%s', userKey, method);
        void AuditLogger.logRateLimitExceeded({
            username: userKey,
            method,
            scope: 'user',
            organizationId
        });
        throw RpcError.Domain('RateLimitExceeded', {details: {method}});
    }

    /** Shutdown — clear the sweep timer so the process can exit cleanly. */
    stopRateLimitSweep(): void {
        if (this.sweepTimer) clearInterval(this.sweepTimer);
        this.sweepTimer = null;
    }

    /** Test helper — resets limiters, sweep timer, and the clock. */
    __resetRateLimitForTests(): void {
        if (this.sweepTimer) clearInterval(this.sweepTimer);
        this.sweepTimer = null;
        this.limits = null;
        this.httpRouteBuckets.clear();
        this.clockMs = Date.now;
    }

    /** Test helper — override the limiter clock; null restores the wall clock. */
    __setRateLimitClockForTests(fn: (() => number) | null): void {
        this.clockMs = fn ?? Date.now;
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
export function registerRateLimitPool(
    method: string,
    pool: RateLimitPool
): void {
    RateLimiterSlot.ready().registerRateLimitPool(method, pool);
}

export function enforceRateLimit(
    userId: string,
    method: string,
    organizationId?: string | null
): void {
    RateLimiterSlot.ready().enforceRateLimit(userId, method, organizationId);
}

export function stopRateLimitSweep(): void {
    RateLimiterSlot.ready().stopRateLimitSweep();
}

export function __resetRateLimitForTests(): void {
    RateLimiterSlot.ready().__resetRateLimitForTests();
}

export function __setRateLimitClockForTests(fn: (() => number) | null): void {
    RateLimiterSlot.ready().__setRateLimitClockForTests(fn);
}

export function tryScopedTokenAttempt(ip: string): boolean {
    return RateLimiterSlot.ready().tryScopedTokenAttempt(ip);
}

export function refundScopedTokenAttempt(ip: string): void {
    RateLimiterSlot.ready().refundScopedTokenAttempt(ip);
}

// The middleware is built on first request: some routes call this while their module loads, before Nest filled the slot.
export function httpRouteLimit(options: HttpRouteLimitOptions) {
    let middleware: ReturnType<RateLimiterPort['httpRouteLimit']> | undefined;
    return (req: Request, res: Response, next: NextFunction): void => {
        middleware ??= RateLimiterSlot.ready().httpRouteLimit(options);
        middleware(req, res, next);
    };
}
