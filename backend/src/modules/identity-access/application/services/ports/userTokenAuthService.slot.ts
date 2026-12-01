// The slot behind UserTokenAuthService for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The UserTokenAuthService as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface UserTokenAuthServiceSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: UserTokenAuthServiceSlot} = {};

export function setUserTokenAuthService(
    instance: UserTokenAuthServiceSlot | undefined
): void {
    slot.instance = instance;
}

/** UserTokenAuthService; throws while unset (before Nest built it). */
export function readyUserTokenAuthService(): UserTokenAuthServiceSlot {
    if (!slot.instance) {
        throw new Error('userTokenAuthService_not_ready');
    }
    return slot.instance;
}
