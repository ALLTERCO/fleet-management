// The slot behind AuthzResolverState for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AuthzResolverState as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthzResolverStateSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AuthzResolverStateSlot} = {};

export function setAuthzResolverState(
    instance: AuthzResolverStateSlot | undefined
): void {
    slot.instance = instance;
}

/** AuthzResolverState; throws while unset (before Nest built it). */
export function readyAuthzResolverState(): AuthzResolverStateSlot {
    if (!slot.instance) {
        throw new Error('authzResolverState_not_ready');
    }
    return slot.instance;
}
