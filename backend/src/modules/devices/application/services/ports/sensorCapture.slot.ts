// The slot behind the SensorCapture for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The SensorCapture as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface SensorCaptureSlot {}

const slot: {instance?: SensorCaptureSlot} = {};

export function setSensorCapture(
    instance: SensorCaptureSlot | undefined
): void {
    slot.instance = instance;
}

/** The SensorCapture; throws while unset (before Nest built it). */
export function readySensorCapture(): SensorCaptureSlot {
    if (!slot.instance) {
        throw new Error('sensorcapture_not_ready');
    }
    return slot.instance;
}
