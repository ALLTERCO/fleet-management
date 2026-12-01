// The slot behind the DeviceListCache for the plain exported functions that call it; the devices module fills it when Nest builds the provider.
import type {DeviceListCache} from '../devicesListCache.service';

const slot: {instance?: DeviceListCache} = {};

export function setDeviceListCache(
    instance: DeviceListCache | undefined
): void {
    slot.instance = instance;
}

/** The DeviceListCache; throws while unset (before Nest built it). */
export function readyDeviceListCache(): DeviceListCache {
    if (!slot.instance) {
        throw new Error('devicelistcache_not_ready');
    }
    return slot.instance;
}
