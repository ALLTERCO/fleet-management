// The slot behind identity-access's organization profiles port; app wiring fills it before boot.
import type {OrganizationProfiles} from '../../../public/ports/identityAccess.organizationProfiles.port';
import type {IdentityOrganizationProfile} from '../../../public/types/identityAccess.types';

// One slot, filled by app wiring before boot.
const slot: {profiles?: OrganizationProfiles} = {};

export function setOrganizationProfiles(
    profiles: OrganizationProfiles | undefined
): void {
    slot.profiles = profiles;
}

/** The organization's profile; rejects while unset (no empty profile is invented). */
export function readOrganizationProfile(
    organizationId: string
): Promise<IdentityOrganizationProfile | null> {
    return slot.profiles
        ? slot.profiles.readOrganizationProfile(organizationId)
        : Promise.reject(new Error('organization_profiles_unset'));
}

/**
 * Ensures the organization's profile row; nothing while unset. Its one caller
 * does not wait, and today's function swallows its own errors.
 */
export function ensureOrganizationProfile(
    organizationId: string
): Promise<void> {
    return slot.profiles
        ? slot.profiles.ensureOrganizationProfile(organizationId)
        : Promise.resolve();
}
