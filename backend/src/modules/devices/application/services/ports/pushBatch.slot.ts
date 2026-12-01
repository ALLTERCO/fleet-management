// The slot behind devices' push batch port; app wiring fills it before boot.
import type {DevicesPushBatch} from '../../../public/ports/devices.pushBatch.port';

// One slot, filled by app wiring before boot.
const slot: {batch?: DevicesPushBatch} = {};

export function setDevicesPushBatch(batch: DevicesPushBatch | undefined): void {
    slot.batch = batch;
}

function wired(): DevicesPushBatch {
    if (!slot.batch) {
        throw new Error('Devices push batch port is not wired');
    }
    return slot.batch;
}

export function emSyncPushBatch<
    G extends {entries: ReadonlyArray<unknown>}
>(options: {
    lingerMs: number;
    maxEntries: number;
    append: (groups: G[]) => Promise<boolean[]>;
}): (group: G) => Promise<boolean> {
    return wired().emSyncPushBatch(options);
}
