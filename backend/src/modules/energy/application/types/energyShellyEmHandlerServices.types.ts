import type {EmSyncPage} from './energyEmSyncPullAdmission.types';
import type {EmSyncHeldPage} from './energyShellyEmHandler.types';

export type SyncProfile = {
    method: string;
    channels: number[];
    phases?: string[];
};

export interface EmHoleBackoff {
    failures: number;
    retryAtMs: number;
}

export interface EmMeterHeldSpans {
    from: number[];
    to: number[];
}

export interface EmMeterRecordList extends EmMeterHeldSpans {
    // True only when paging ended on a page with no new block.
    complete: boolean;
}

export interface EmSyncPassDecision {
    // stop the catch-up pass after this block
    stop: boolean;
    // advance the in-memory bookmark for this block?
    bufferedOk: boolean;
    nextCursor: number; // cursor for the next iteration
}

export interface EmSyncPassResult {
    lastGood: number | undefined;
    iters: number;
    // The pass ended waiting for database room, not because it was done.
    deferred: boolean;
}

// A held page keeps its place, so its bytes count until its batch is stored.
export interface PulledPage extends EmSyncHeldPage {
    place: EmSyncPage;
    step: EmSyncPassDecision;
    records: number;
    // Rows at most: every key of every record.
    rows: number;
    // Length of the answer data, held on the place until stored.
    bytes: number;
    startedAt: number;
}

export interface EmSyncPassState {
    cursor: number;
    lastGood: number | undefined;
    iters: number;
    held: PulledPage[];
    failed: boolean;
    // Place passed on from a fetched page to the next fetch, and pages since the last wait
    next: EmSyncPage | null;
    passedOn: number;
}
