// The slot behind the user token caches for plain function files that cannot take them by constructor yet; the identity-access module fills it when Nest builds the caches.

/** The UserCaches as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface UserCachesSlot {}

// One slot, filled as the caches are built.
const slot: {caches?: UserCachesSlot} = {};

export function setUserCaches(caches: UserCachesSlot | undefined): void {
    slot.caches = caches;
}

/** The user token caches; throws while unset (before Nest built them). */
export function readyUserCaches(): UserCachesSlot {
    if (!slot.caches) {
        throw new Error('user_caches_not_ready');
    }
    return slot.caches;
}
