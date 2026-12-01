// The slot behind the DeviceOrgIndex for the plain exported functions that read it; the devices module fills it when Nest builds the provider.
import type {DeviceOrgIndex} from '../devicesOrgIndex.service';

const slot: {instance?: DeviceOrgIndex} = {};

export function setDeviceOrgIndex(instance: DeviceOrgIndex | undefined): void {
    slot.instance = instance;
}

/** The device org index; throws while unset (before Nest built it). */
export function readyDeviceOrgIndex(): DeviceOrgIndex {
    if (!slot.instance) {
        throw new Error('device_org_index_not_ready');
    }
    return slot.instance;
}

/** The organization of a device; undefined for an unknown device and while the index is unset. */
export function getDeviceOrg(shellyId: string): string | undefined {
    return slot.instance?.get(shellyId);
}
