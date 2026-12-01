export interface EmSyncBufferPressure {
    bytes: number;
    depth: number;
    oldestAgeMs: number | null;
}

export type EmSyncPullPauseReason = 'bytes' | 'age';
