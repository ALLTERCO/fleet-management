// The slot behind the SensorCaptureStream for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The SensorCaptureStream as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface SensorCaptureStreamSlot {}

const slot: {instance?: SensorCaptureStreamSlot} = {};

export function setSensorCaptureStream(
    instance: SensorCaptureStreamSlot | undefined
): void {
    slot.instance = instance;
}

/** The SensorCaptureStream; throws while unset (before Nest built it). */
export function readySensorCaptureStream(): SensorCaptureStreamSlot {
    if (!slot.instance) {
        throw new Error('sensorcapturestream_not_ready');
    }
    return slot.instance;
}
