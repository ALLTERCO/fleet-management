// The slot behind the device membership cache for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The DeviceMembershipCache as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceMembershipCacheSlot {}

const slot: {cache?: DeviceMembershipCacheSlot} = {};

export function setDeviceMembershipCache(
    cache: DeviceMembershipCacheSlot | undefined
): void {
    slot.cache = cache;
}

/** The device membership cache; throws while unset (before Nest built it). */
export function readyDeviceMembershipCache(): DeviceMembershipCacheSlot {
    if (!slot.cache) {
        throw new Error('device_membership_cache_not_ready');
    }
    return slot.cache;
}
