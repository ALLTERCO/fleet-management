// The slot behind the SnapshotStream for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The SnapshotStream as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface SnapshotStreamSlot {}

const slot: {instance?: SnapshotStreamSlot} = {};

export function setSnapshotStream(
    instance: SnapshotStreamSlot | undefined
): void {
    slot.instance = instance;
}

/** The SnapshotStream; throws while unset (before Nest built it). */
export function readySnapshotStream(): SnapshotStreamSlot {
    if (!slot.instance) {
        throw new Error('snapshotstream_not_ready');
    }
    return slot.instance;
}
