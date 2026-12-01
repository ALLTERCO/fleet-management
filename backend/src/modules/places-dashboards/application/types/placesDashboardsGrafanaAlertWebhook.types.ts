export interface GrafanaAlert {
    status?: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
    startsAt?: string;
    endsAt?: string;
    fingerprint?: string;
    valueString?: string;
}

export interface RateLimiter {
    consume(now: number, key?: string): boolean;
}
