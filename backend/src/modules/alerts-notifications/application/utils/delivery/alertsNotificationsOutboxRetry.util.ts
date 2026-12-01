/**
 * Retry arithmetic of the delivery outbox: final-attempt boundary and
 * Retry-After run time with positive jitter.
 */

// graphile increments attempts at claim, so job.attempts is the current
// (1-based) attempt and it stops retrying at attempts >= max_attempts. The
// final attempt is exactly that boundary — no +1 (which would burn a retry).
export function isFinalAttempt(job: {
    attempts: number;
    max_attempts: number;
}): boolean {
    return job.attempts >= job.max_attempts;
}

export function computeRetryAfterRunAt(input: {
    nowMs: number;
    retryAfterSec: number;
    jitterMs: number;
    random?: () => number;
}): Date {
    const jitter = positiveJitterMs(
        input.jitterMs,
        input.random ?? Math.random
    );
    return new Date(input.nowMs + input.retryAfterSec * 1000 + jitter);
}

export function positiveJitterMs(
    jitterMs: number,
    random: () => number
): number {
    if (jitterMs <= 0) return 0;
    return Math.floor(Math.max(0, Math.min(1, random())) * jitterMs);
}
