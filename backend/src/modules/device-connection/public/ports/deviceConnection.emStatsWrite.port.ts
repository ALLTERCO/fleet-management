// What device-connection asks energy for em_stats writes and debug capture; app adapts
import type {
    EmLiveDebugValue,
    EmStatsAppendOptions,
    EmStatsWriteBatch
} from '../types/deviceConnection.emStatsWrite.types';

/** What device-connection's live em_stats flusher and debug capture ask energy. */
export abstract class DeviceConnectionEmStatsWrite {
    /** Appends the batch to em_stats through the given database call. */
    public abstract appendEmStats(
        batch: EmStatsWriteBatch,
        options: EmStatsAppendOptions
    ): Promise<void>;

    /** Splits the batch into parts of at most maxRows rows, whole devices per part. */
    public abstract splitEmStatsBatch(
        batch: EmStatsWriteBatch,
        maxRows: number
    ): EmStatsWriteBatch[];

    /** Spills the batch to the durable overflow store. */
    public abstract spillEmStatsBatch(batch: EmStatsWriteBatch): Promise<void>;

    /** Offers a value to the live debug capture (kept only while a capture runs). */
    public abstract recordEmLiveDebugValue(value: EmLiveDebugValue): void;
}
