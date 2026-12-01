// The slot behind the ComposerOwnership for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The ComposerOwnership as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface ComposerOwnershipSlot {}

const slot: {instance?: ComposerOwnershipSlot} = {};

export function setComposerOwnership(
    instance: ComposerOwnershipSlot | undefined
): void {
    slot.instance = instance;
}

/** The ComposerOwnership; throws while unset (before Nest built it). */
export function readyComposerOwnership(): ComposerOwnershipSlot {
    if (!slot.instance) {
        throw new Error('composerownership_not_ready');
    }
    return slot.instance;
}
