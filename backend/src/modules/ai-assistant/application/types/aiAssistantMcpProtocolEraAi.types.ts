export interface CacheHint {
    ttlMs: number;
    cacheScope: 'public' | 'private';
}
