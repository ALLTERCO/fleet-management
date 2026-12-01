// The slot behind ExternalTokenUserResolver for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The ExternalTokenUserResolver as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface ExternalTokenUserResolverSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: ExternalTokenUserResolverSlot} = {};

export function setExternalTokenUserResolver(
    instance: ExternalTokenUserResolverSlot | undefined
): void {
    slot.instance = instance;
}

/** ExternalTokenUserResolver; throws while unset (before Nest built it). */
export function readyExternalTokenUserResolver(): ExternalTokenUserResolverSlot {
    if (!slot.instance) {
        throw new Error('externalTokenUserResolver_not_ready');
    }
    return slot.instance;
}
