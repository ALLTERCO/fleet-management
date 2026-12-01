// The slot behind the DeviceGroupLookup for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The DeviceGroupLookup as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceGroupLookupSlot {}

const slot: {instance?: DeviceGroupLookupSlot} = {};

export function setDeviceGroupLookup(
    instance: DeviceGroupLookupSlot | undefined
): void {
    slot.instance = instance;
}

/** The DeviceGroupLookup; throws while unset (before Nest built it). */
export function readyDeviceGroupLookup(): DeviceGroupLookupSlot {
    if (!slot.instance) {
        throw new Error('devicegrouplookup_not_ready');
    }
    return slot.instance;
}
