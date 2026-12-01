// The slot behind RequirePermission for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The RequirePermission as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface RequirePermissionSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: RequirePermissionSlot} = {};

export function setRequirePermission(
    instance: RequirePermissionSlot | undefined
): void {
    slot.instance = instance;
}

/** RequirePermission; throws while unset (before Nest built it). */
export function readyRequirePermission(): RequirePermissionSlot {
    if (!slot.instance) {
        throw new Error('requirePermission_not_ready');
    }
    return slot.instance;
}
