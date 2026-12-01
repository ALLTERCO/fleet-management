// The slot behind devices' device removal caches port; app fills it while Nest builds the context.
import type {DevicesDeviceRemovalCaches} from '../../../public/ports/devices.deviceRemovalCaches.port';

// One slot, filled by app while Nest builds the context.
const slot: {caches?: DevicesDeviceRemovalCaches} = {};

export function setDevicesDeviceRemovalCaches(
    caches: DevicesDeviceRemovalCaches | undefined
): void {
    slot.caches = caches;
}

function wired(): DevicesDeviceRemovalCaches {
    if (!slot.caches) {
        throw new Error('Devices device removal caches port is not wired');
    }
    return slot.caches;
}

export function clearEnergyClassifierCacheForDevice(shellyID: string): void {
    wired().clearEnergyClassifierCacheForDevice(shellyID);
}

export function clearEnergyOverrideCacheForDevice(deviceId: number): void {
    wired().clearEnergyOverrideCacheForDevice(deviceId);
}

export function clearAnomalyBandCacheForDevice(subjectId: string): void {
    wired().clearAnomalyBandCacheForDevice(subjectId);
}

export function clearChangeEventCacheForDevice(subjectId: string): void {
    wired().clearChangeEventCacheForDevice(subjectId);
}
