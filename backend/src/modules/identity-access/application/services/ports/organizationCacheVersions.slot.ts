// The slot behind OrganizationCacheVersions for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.

/** The OrganizationCacheVersions as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface OrganizationCacheVersionsSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: OrganizationCacheVersionsSlot} = {};

export function setOrganizationCacheVersions(
    instance: OrganizationCacheVersionsSlot | undefined
): void {
    slot.instance = instance;
}

/** OrganizationCacheVersions; throws while unset (before Nest built it). */
export function readyOrganizationCacheVersions(): OrganizationCacheVersionsSlot {
    if (!slot.instance) {
        throw new Error('organizationCacheVersions_not_ready');
    }
    return slot.instance;
}
