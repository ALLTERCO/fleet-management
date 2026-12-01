import type {DeviceFence} from '@modules/device-connection/public/types/deviceConnection.types';
import type {EmStatsBatch} from './energyEmStatsQueue.types';

export interface EmSyncRows extends EmStatsBatch {
    p_source: string;
}

// A range inside a pull where the device answered with no usable record.
export interface EmSyncGap {
    from: number;
    to: number;
}

export interface EmSyncCursor {
    device: number;
    organizationId?: string;
    channel: number;
    created: number;
    // The connection that read the records; the drainer writes them later.
    fence?: DeviceFence;
    // Pull only: ranges between the requested ts and `created` with no record.
    gaps?: EmSyncGap[];
    // A pushed record claims no range, so it never moves the bookmark itself.
    origin?: 'push';
}

export interface EmSyncWriteBatch {
    rows: EmSyncRows;
    cursor: EmSyncCursor;
    sourceIds: string[];
}

export interface EmSyncAtomicWriteBatch {
    rows: EmSyncRows;
    cursors: EmSyncCursor[];
    orderingKeys: string[];
    sourceIds: string[];
}

export interface CoalesceResult {
    batches: EmSyncWriteBatch[];
    poisonIds: string[];
}

export interface EmSyncBlock {
    rows: EmSyncRows;
    cursor: EmSyncCursor;
}
