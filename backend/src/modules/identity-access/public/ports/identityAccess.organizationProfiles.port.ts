// What identity-access asks the organization module about an organization's
// profile. The app fills it at start (src/app/wiring/identityAccess.wiring.ts).
import type {IdentityOrganizationProfile} from '../types/identityAccess.types';

/** Reads and ensures organization profiles for identity-access. */
export abstract class OrganizationProfiles {
    /** The organization's profile, or null when it has none. */
    public abstract readOrganizationProfile(
        organizationId: string
    ): Promise<IdentityOrganizationProfile | null>;
    /** Creates the organization's profile row when it is missing. */
    public abstract ensureOrganizationProfile(
        organizationId: string
    ): Promise<void>;
}
