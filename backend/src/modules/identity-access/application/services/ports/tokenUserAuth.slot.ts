// The slot behind TokenUserAuth for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The TokenUserAuth as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface TokenUserAuthSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: TokenUserAuthSlot} = {};

export function setTokenUserAuth(
    instance: TokenUserAuthSlot | undefined
): void {
    slot.instance = instance;
}

/** TokenUserAuth; throws while unset (before Nest built it). */
export function readyTokenUserAuth(): TokenUserAuthSlot {
    if (!slot.instance) {
        throw new Error('tokenUserAuth_not_ready');
    }
    return slot.instance;
}
