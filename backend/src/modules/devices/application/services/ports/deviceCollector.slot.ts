// The slot behind the DeviceCollector for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The DeviceCollector as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceCollectorSlot {}

const slot: {instance?: DeviceCollectorSlot} = {};

export function setDeviceCollector(
    instance: DeviceCollectorSlot | undefined
): void {
    slot.instance = instance;
}

/** The DeviceCollector; throws while unset (before Nest built it). */
export function readyDeviceCollector(): DeviceCollectorSlot {
    if (!slot.instance) {
        throw new Error('devicecollector_not_ready');
    }
    return slot.instance;
}
