// The slot behind AccountStanding for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The AccountStanding as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AccountStandingSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: AccountStandingSlot} = {};

export function setAccountStanding(
    instance: AccountStandingSlot | undefined
): void {
    slot.instance = instance;
}

/** AccountStanding; throws while unset (before Nest built it). */
export function readyAccountStanding(): AccountStandingSlot {
    if (!slot.instance) {
        throw new Error('accountStanding_not_ready');
    }
    return slot.instance;
}
