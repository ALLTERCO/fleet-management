// Types other modules see from batchCoalescer (TARGET 6.4).

import type {DeviceFence} from './devices.fence.types';

export interface StatusBatch {
    p_ts: number[];
    p_id: number[];
    p_field: string[];
    p_field_group: string[];
    p_value: number[];
    p_prev_value: number[];
}

/** Lets the direct fallback and the drainer derive one receipt id per chunk of chunkRows rows. */
export interface StatusBatchReceipt {
    batchId: string;
    firstChunk: number;
    chunkRows: number;
}

export interface StatusSourceDevice {
    deviceListId: number;
    externalId: string;
    organizationId: string;
    // The connection that observed the rows; the drainer writes them later.
    fence?: DeviceFence;
}
