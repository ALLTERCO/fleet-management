export interface RollupBatchResult {
    completed: number;
    blocked: number;
}

export interface BacklogSplitRow {
    state: 'ready' | 'scheduled' | 'held' | 'abandoned';
    reason: string | null;
    buckets: number;
    oldestAgeSeconds: number;
}
