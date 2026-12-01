// Forwarders are plain objects, so a flusher built at load reads the slot only on tick
import type {ShellyMessageIncoming} from '@platform/rpc/types';
import type {FlushableQueue} from '@platform/shared/services/queueFlusher';
import type {DeviceConnectionEnergyLiveQueues} from '../../../public/ports/deviceConnection.energyLiveQueues.port';
import type {EmStatsWriteBatch} from '../../../public/types/deviceConnection.emStatsWrite.types';
import type {
    EmCounterObservationInput,
    EmCounterReadingBatch,
    EmRecordPushInput,
    EnergyLiveDevice
} from '../../../public/types/deviceConnection.energyLiveQueues.types';

// One slot, filled by app wiring before boot.
const slot: {queues?: DeviceConnectionEnergyLiveQueues} = {};

export function setDeviceConnectionEnergyLiveQueues(
    queues: DeviceConnectionEnergyLiveQueues | undefined
): void {
    slot.queues = queues;
}

// The filled port; throws while unset, so a caller never runs on a missing queue.
function filled(): DeviceConnectionEnergyLiveQueues {
    if (!slot.queues) {
        throw new Error(
            'device-connection energy live queues port is not wired'
        );
    }
    return slot.queues;
}

/** Energy's em_stats queue; size() is 0 while unset, every other member throws. */
export const emStatsLiveQueue: FlushableQueue<EmStatsWriteBatch> = {
    size: () => slot.queues?.emStatsSize() ?? 0,
    drain: () => filled().emStatsDrain(),
    drainSettled: () => filled().emStatsDrainSettled(),
    prepend: (batch) => filled().emStatsPrepend(batch)
};

/** Energy's counter-reading queue; size() is 0 while unset, every other member throws. */
export const emCounterReadingLiveQueue: FlushableQueue<EmCounterReadingBatch> & {
    observe(input: EmCounterObservationInput): void;
} = {
    size: () => slot.queues?.counterReadingSize() ?? 0,
    drain: () => filled().counterReadingDrain(),
    drainSettled: () => filled().counterReadingDrainSettled(),
    prepend: (batch) => filled().counterReadingPrepend(batch),
    observe: (input) => filled().observe(input)
};

/** Seeds energy's em sync from the loaded devices; throws while unset. */
export function seedEmSyncFromDevices(
    devices: ReadonlyArray<EnergyLiveDevice>
): Promise<void> {
    return filled().seedFromDevices(devices);
}

/** Hands a pushed meter record to energy's em sync; throws while unset. */
export function acceptEmRecordPush(push: EmRecordPushInput): void {
    filled().acceptRecordPush(push);
}

/** Lets energy's em sync update its periods from a frame; throws while unset. */
export function evaluateEmSync(
    message: ShellyMessageIncoming,
    device: EnergyLiveDevice
): void {
    filled().evaluate(message, device);
}
