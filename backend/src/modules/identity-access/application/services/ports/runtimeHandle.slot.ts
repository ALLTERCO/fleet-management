// The slot behind AuthzRuntimeHandle for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AuthzRuntimeHandle as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthzRuntimeHandleSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AuthzRuntimeHandleSlot} = {};

export function setAuthzRuntimeHandle(
    instance: AuthzRuntimeHandleSlot | undefined
): void {
    slot.instance = instance;
}

/** AuthzRuntimeHandle; throws while unset (before Nest built it). */
export function readyAuthzRuntimeHandle(): AuthzRuntimeHandleSlot {
    if (!slot.instance) {
        throw new Error('runtimeHandle_not_ready');
    }
    return slot.instance;
}
