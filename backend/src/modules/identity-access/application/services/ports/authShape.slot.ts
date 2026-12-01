// The slot behind AuthShape for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AuthShape as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthShapeSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AuthShapeSlot} = {};

export function setAuthShape(instance: AuthShapeSlot | undefined): void {
    slot.instance = instance;
}

/** AuthShape; throws while unset (before Nest built it). */
export function readyAuthShape(): AuthShapeSlot {
    if (!slot.instance) {
        throw new Error('authShape_not_ready');
    }
    return slot.instance;
}
