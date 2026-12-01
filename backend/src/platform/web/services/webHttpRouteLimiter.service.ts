// The HTTP-route side of the rate limiter: per-client token buckets by route name, the scoped-token gate and
// the sweep timer the pools share.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import * as AuditLogger from '../../shared/services/auditPort';
import {getLogger} from '../../shared/services/logging/logger';
import {clientIp, clientKey} from '../utils/webClientRateKey.util';
import {
    TokenBucketLimiter,
    TokenBucketLimiterFactory
} from './webTokenBucketLimiter.service';

import type {NextFunction, Request, Response} from 'express';
import type {HttpRouteLimitOptions} from './ports/rateLimit.slot';

// Per-IP gate capping the pre-auth scoped-token DB round-trip.
const SCOPED_TOKEN_BUCKET = 'rpc-scoped-token';

/** What HttpRouteLimiter offers the rate limiter built on it. */
export interface HttpRouteLimiterContract
    extends Pick<
        HttpRouteLimiter,
        'tryScopedTokenAttempt' | 'refundScopedTokenAttempt' | 'httpRouteLimit'
    > {}

@Injectable()
export class HttpRouteLimiter implements HttpRouteLimiterContract {
    protected readonly logger = getLogger('rateLimit');
    // Injectable clock. Production reads the real wall clock; tests freeze or step
    // it so token-bucket refill math is deterministic regardless of CPU load.
    protected clockMs: () => number = Date.now;
    protected sweepTimer: NodeJS.Timeout | null = null;
    // HTTP route rate limiter — per-(user or IP), per-named-bucket.
    protected readonly httpRouteBuckets = new Map<string, TokenBucketLimiter>();

    constructor(protected readonly buckets: TokenBucketLimiterFactory) {}

    protected newLimiter(perMin: number): TokenBucketLimiter {
        return this.buckets.create(perMin, perMin / 60, () => this.clockMs());
    }

    protected ensureSweepTimer(): void {
        if (this.sweepTimer) return;
        this.sweepTimer = setInterval(() => this.sweepPools(), 60_000);
        this.sweepTimer.unref();
    }

    // What a sweep tick cleans; a subclass adds its own pools.
    protected sweepPools(): void {
        for (const limiter of this.httpRouteBuckets.values()) {
            limiter.sweep();
        }
    }

    private limiterFor(options: HttpRouteLimitOptions): TokenBucketLimiter {
        this.ensureSweepTimer();
        const existing = this.httpRouteBuckets.get(options.name);
        if (existing) return existing;
        const limiter = this.newLimiter(options.capacityPerMin);
        this.httpRouteBuckets.set(options.name, limiter);
        return limiter;
    }

    private scopedTokenLimiter(): TokenBucketLimiter {
        return this.limiterFor({
            name: SCOPED_TOKEN_BUCKET,
            capacityPerMin: tuning.http.rateLimitScopedTokenPerMin
        });
    }

    tryScopedTokenAttempt(ip: string): boolean {
        if (this.scopedTokenLimiter().consume(`ip:${ip}`)) return true;
        this.logger.warn(
            'http rate limit: route=%s client=ip:%s',
            SCOPED_TOKEN_BUCKET,
            ip
        );
        void AuditLogger.logRateLimitExceeded({
            method: SCOPED_TOKEN_BUCKET,
            scope: 'http_route',
            ipAddress: ip
        });
        return false;
    }

    refundScopedTokenAttempt(ip: string): void {
        this.scopedTokenLimiter().refund(`ip:${ip}`);
    }

    /** Per-client HTTP route limiter middleware. 429 on exhaustion. */
    httpRouteLimit(options: HttpRouteLimitOptions) {
        const limiter = this.limiterFor(options);
        return (req: Request, res: Response, next: NextFunction): void => {
            const key = clientKey(req);
            if (!limiter.consume(key)) {
                this.logger.warn(
                    'http rate limit: route=%s client=%s',
                    options.name,
                    key
                );
                const ipAddress = clientIp(req);
                void AuditLogger.logRateLimitExceeded({
                    username: (req as any).user?.username,
                    method: options.name,
                    scope: 'http_route',
                    ipAddress,
                    organizationId: (req as any).user?.organizationId
                });
                res.status(429).json({
                    error: 'Too Many Requests',
                    route: options.name
                });
                return;
            }
            next();
        };
    }
}
