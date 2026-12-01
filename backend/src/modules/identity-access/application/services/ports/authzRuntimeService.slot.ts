// The slot behind AuthzRuntimeService for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AuthzRuntimeService as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthzRuntimeServiceSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AuthzRuntimeServiceSlot} = {};

export function setAuthzRuntimeService(
    instance: AuthzRuntimeServiceSlot | undefined
): void {
    slot.instance = instance;
}

/** AuthzRuntimeService; throws while unset (before Nest built it). */
export function readyAuthzRuntimeService(): AuthzRuntimeServiceSlot {
    if (!slot.instance) {
        throw new Error('authzRuntimeService_not_ready');
    }
    return slot.instance;
}
