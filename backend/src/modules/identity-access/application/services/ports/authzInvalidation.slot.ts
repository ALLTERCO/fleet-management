// The slot behind AuthzInvalidation for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AuthzInvalidation as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthzInvalidationSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AuthzInvalidationSlot} = {};

export function setAuthzInvalidation(
    instance: AuthzInvalidationSlot | undefined
): void {
    slot.instance = instance;
}

/** AuthzInvalidation; throws while unset (before Nest built it). */
export function readyAuthzInvalidation(): AuthzInvalidationSlot {
    if (!slot.instance) {
        throw new Error('authzInvalidation_not_ready');
    }
    return slot.instance;
}
