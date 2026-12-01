// The slot behind the RuntimeBootstrap for the plain exported functions that call it; the organization module fills it when Nest builds the provider.

/** The RuntimeBootstrap as the slot holds it; ../../types/organizationSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/organizationSlots.types.ts
export interface RuntimeBootstrapSlot {}

const slot: {instance?: RuntimeBootstrapSlot} = {};

export function setRuntimeBootstrap(
    instance: RuntimeBootstrapSlot | undefined
): void {
    slot.instance = instance;
}

/** The RuntimeBootstrap; throws while unset (before Nest built it). */
export function readyRuntimeBootstrap(): RuntimeBootstrapSlot {
    if (!slot.instance) {
        throw new Error('runtimebootstrap_not_ready');
    }
    return slot.instance;
}
