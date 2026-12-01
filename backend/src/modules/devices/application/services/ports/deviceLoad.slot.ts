// The slot behind the DeviceLoad for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The DeviceLoad as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceLoadSlot {}

const slot: {instance?: DeviceLoadSlot} = {};

export function setDeviceLoad(instance: DeviceLoadSlot | undefined): void {
    slot.instance = instance;
}

/** The DeviceLoad; throws while unset (before Nest built it). */
export function readyDeviceLoad(): DeviceLoadSlot {
    if (!slot.instance) {
        throw new Error('deviceload_not_ready');
    }
    return slot.instance;
}
