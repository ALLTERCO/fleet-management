// The slot behind the rate limiter for plain function files that cannot take it by constructor yet; the web module fills it when Nest builds the limiter.
import type {NextFunction, Request, Response} from 'express';
import type {RateLimitPool} from '../../../rpc/types/rpcPorts';

export interface HttpRouteLimitOptions {
    /** Bucket pool id (usually route path). Shared when name matches. */
    name: string;
    /** Per-client tokens/min; 1 per request. */
    capacityPerMin: number;
}

/** What callers may ask of the rate limiter; RateLimiter implements it. */
export interface RateLimiterPort {
    registerRateLimitPool(method: string, pool: RateLimitPool): void;
    enforceRateLimit(
        userId: string,
        method: string,
        orgId?: string | null
    ): void;
    stopRateLimitSweep(): void;
    __resetRateLimitForTests(): void;
    __setRateLimitClockForTests(fn: (() => number) | null): void;
    tryScopedTokenAttempt(ip: string): boolean;
    refundScopedTokenAttempt(ip: string): void;
    httpRouteLimit(
        options: HttpRouteLimitOptions
    ): (req: Request, res: Response, next: NextFunction) => void;
}

const slot: {limiter?: RateLimiterPort} = {};

/** Holds the one rate limiter; reads throw while it is unset (before Nest built it). */
export const RateLimiterSlot = {
    set(limiter: RateLimiterPort | undefined): void {
        slot.limiter = limiter;
    },
    ready(): RateLimiterPort {
        if (!slot.limiter) {
            throw new Error('rate_limiter_not_ready');
        }
        return slot.limiter;
    }
};
