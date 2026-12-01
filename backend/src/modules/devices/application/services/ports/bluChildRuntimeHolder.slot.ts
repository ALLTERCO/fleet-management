// The slot behind the BluChildRuntimeHolder for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The BluChildRuntimeHolder as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface BluChildRuntimeHolderSlot {}

const slot: {instance?: BluChildRuntimeHolderSlot} = {};

export function setBluChildRuntimeHolder(
    instance: BluChildRuntimeHolderSlot | undefined
): void {
    slot.instance = instance;
}

/** The BluChildRuntimeHolder; throws while unset (before Nest built it). */
export function readyBluChildRuntimeHolder(): BluChildRuntimeHolderSlot {
    if (!slot.instance) {
        throw new Error('bluchildruntimeholder_not_ready');
    }
    return slot.instance;
}
