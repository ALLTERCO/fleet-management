// The slot behind the swallowed-error boundary for plain function files that cannot take it by constructor yet; the shared module fills it when Nest builds it.

/** The FireAndForget as the slot holds it; ../../types/sharedSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/sharedSlots.types.ts
export interface FireAndForgetSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: FireAndForgetSlot} = {};

export function setFireAndForget(
    instance: FireAndForgetSlot | undefined
): void {
    slot.instance = instance;
}

/** The swallowed-error boundary; throws while unset (before Nest built it). */
export function readyFireAndForget(): FireAndForgetSlot {
    if (!slot.instance) {
        throw new Error('fire_and_forget_not_ready');
    }
    return slot.instance;
}
