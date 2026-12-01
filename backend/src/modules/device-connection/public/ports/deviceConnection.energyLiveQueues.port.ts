// What the message handler asks energy's live queues and em sync; app supplies adapter
import type {ShellyMessageIncoming} from '@platform/rpc/types';
import type {EmStatsWriteBatch} from '../types/deviceConnection.emStatsWrite.types';
import type {
    EmCounterObservationInput,
    EmCounterReadingBatch,
    EmRecordPushInput,
    EnergyLiveDevice
} from '../types/deviceConnection.energyLiveQueues.types';

/** What device-connection's message handler and flushers ask energy's live queues and em sync. */
export abstract class DeviceConnectionEnergyLiveQueues {
    /** Rows held in the em_stats queue. */
    public abstract emStatsSize(): number;

    /** Takes every row held in the em_stats queue. */
    public abstract emStatsDrain(): EmStatsWriteBatch;

    /** Takes the em_stats rows that cannot change any more (a timed tick) */
    public abstract emStatsDrainSettled(): EmStatsWriteBatch;

    /** Puts a failed em_stats batch back ahead of the held rows. */
    public abstract emStatsPrepend(batch: EmStatsWriteBatch): void;

    /** Rows held in the counter-reading queue. */
    public abstract counterReadingSize(): number;

    /** Takes every row held in the counter-reading queue. */
    public abstract counterReadingDrain(): EmCounterReadingBatch;

    /** Takes the counter readings that cannot change any more (a timed tick) */
    public abstract counterReadingDrainSettled(): EmCounterReadingBatch;

    /** Puts a failed counter-reading batch back ahead of the held rows. */
    public abstract counterReadingPrepend(batch: EmCounterReadingBatch): void;

    /** Offers a NotifyStatus frame to the counter-reading queue. */
    public abstract observe(input: EmCounterObservationInput): void;

    /** Seeds the em sync queue from the devices already loaded. */
    public abstract seedFromDevices(
        devices: ReadonlyArray<EnergyLiveDevice>
    ): Promise<void>;

    /** Hands a pushed meter record to em sync. */
    public abstract acceptRecordPush(push: EmRecordPushInput): void;

    /** Lets em sync update its periods from a frame. */
    public abstract evaluate(
        message: ShellyMessageIncoming,
        device: EnergyLiveDevice
    ): void;
}
