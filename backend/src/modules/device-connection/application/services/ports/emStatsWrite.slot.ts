// The slot behind device-connection's em_stats write port; app wiring fills it before boot.

import {notWired} from '../../utils/deviceConnectionEmStatsWriteSlot.util';

import type {DeviceConnectionEmStatsWrite} from '../../../public/ports/deviceConnection.emStatsWrite.port';
import type {
    EmLiveDebugValue,
    EmStatsAppendOptions,
    EmStatsWriteBatch
} from '../../../public/types/deviceConnection.emStatsWrite.types';

// One slot, filled by app wiring before boot.
const slot: {write?: DeviceConnectionEmStatsWrite} = {};

export function setDeviceConnectionEmStatsWrite(
    write: DeviceConnectionEmStatsWrite | undefined
): void {
    slot.write = write;
}

/** Appends the batch to em_stats; rejects while unset, so the flusher keeps the batch and retries. */
export function appendEmStats(
    batch: EmStatsWriteBatch,
    options: EmStatsAppendOptions
): Promise<void> {
    if (!slot.write) return Promise.reject(notWired());
    return slot.write.appendEmStats(batch, options);
}

/** Splits the batch for writing; the batch whole while unset. */
export function splitEmStatsBatch(
    batch: EmStatsWriteBatch,
    maxRows: number
): EmStatsWriteBatch[] {
    if (!slot.write) return [batch];
    return slot.write.splitEmStatsBatch(batch, maxRows);
}

/** Spills the batch to the overflow store; rejects while unset, so the flusher keeps the batch. */
export function spillEmStatsBatch(batch: EmStatsWriteBatch): Promise<void> {
    if (!slot.write) return Promise.reject(notWired());
    return slot.write.spillEmStatsBatch(batch);
}

/** Offers a value to the live debug capture; a no-op while unset. */
export function recordEmLiveDebugValue(value: EmLiveDebugValue): void {
    slot.write?.recordEmLiveDebugValue(value);
}
