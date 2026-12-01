import {Injectable} from '@nestjs/common';

interface Bucket {
    tokens: number;
    lastRefill: number;
}

/** What TokenBucketLimiter offers its takers. */
export interface TokenBucketLimiterContract
    extends Pick<TokenBucketLimiter, 'consume' | 'refund' | 'sweep'> {}

@Injectable()
export class TokenBucketLimiter implements TokenBucketLimiterContract {
    private readonly buckets = new Map<string, Bucket>();

    constructor(
        private readonly capacity: number,
        private readonly refillPerSec: number,
        private readonly clockMs: () => number
    ) {}

    consume(key: string): boolean {
        const now = this.clockMs();
        let bucket = this.buckets.get(key);
        if (!bucket) {
            bucket = {tokens: this.capacity, lastRefill: now};
            this.buckets.set(key, bucket);
        } else {
            this.refill(bucket, now);
        }
        if (bucket.tokens < 1) return false;
        bucket.tokens -= 1;
        return true;
    }

    /** Restore one token (cap at capacity). Used to undo a consume()
     *  when a multi-bucket gate later rejects. Refill first so a long
     *  gap between consume() and refund() doesn't under-credit. */
    refund(key: string): void {
        const bucket = this.buckets.get(key);
        if (!bucket) return;
        this.refill(bucket, this.clockMs());
        bucket.tokens = Math.min(this.capacity, bucket.tokens + 1);
    }

    sweep(): void {
        const now = this.clockMs();
        for (const [key, bucket] of this.buckets) {
            this.refill(bucket, now);
            if (bucket.tokens >= this.capacity) {
                this.buckets.delete(key);
            }
        }
    }

    private refill(bucket: Bucket, now: number): void {
        const elapsedSec = (now - bucket.lastRefill) / 1000;
        bucket.tokens = Math.min(
            this.capacity,
            bucket.tokens + elapsedSec * this.refillPerSec
        );
        bucket.lastRefill = now;
    }
}

/** What TokenBucketLimiterFactory offers its takers. */
export interface TokenBucketLimiterFactoryContract
    extends Pick<TokenBucketLimiterFactory, 'create'> {}

/** Builds the token buckets the rate limiter keeps per pool and per HTTP route. */
@Injectable()
export class TokenBucketLimiterFactory
    implements TokenBucketLimiterFactoryContract
{
    create(
        capacity: number,
        refillPerSec: number,
        clockMs: () => number
    ): TokenBucketLimiter {
        return new TokenBucketLimiter(capacity, refillPerSec, clockMs);
    }
}
