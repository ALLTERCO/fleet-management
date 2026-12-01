// The slot behind devices' retired devices port; app wiring fills it before boot.
import type {DevicesRetiredDevices} from '../../../public/ports/devices.retiredDevices.port';

// One slot, filled by app wiring before boot.
const slot: {retired?: DevicesRetiredDevices} = {};

export function setDevicesRetiredDevices(
    retired: DevicesRetiredDevices | undefined
): void {
    slot.retired = retired;
}

function wired(): DevicesRetiredDevices {
    if (!slot.retired) {
        throw new Error('Devices retired devices port is not wired');
    }
    return slot.retired;
}

export function markDeleted(externalId: string, atMs?: number): void {
    wired().markDeleted(externalId, atMs);
}

export function replaceDeleted(
    externalIds: readonly string[],
    asOfMs: number
): void {
    wired().replaceDeleted(externalIds, asOfMs);
}

export function deletedCount(): number {
    return wired().deletedCount();
}
