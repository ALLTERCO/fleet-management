// One queued page write.
export interface EmSyncPageWrite {
    // Writes this page and the waiting ones it takes in one call; settles each, never rejects
    store(waiting: EmSyncPageWrite[]): Promise<void>;
}
