// What identity-access asks organization-lifecycle before it writes for an
// organization. The app fills it at start (src/app/wiring/identityAccess.wiring.ts).
import type {IdentityOrganizationActivity} from '../types/identityAccess.types';

/** The organization deletion fence: no writes to an organization being closed. */
export abstract class WriteFence {
    /** Rejects with 'organization_deletion_fenced' when the organization is closed. */
    public abstract assertOrganizationWritable(
        organizationId: string
    ): Promise<void>;
    /**
     * Runs work inside the owner's activity record, so deletion waits for it;
     * work gets a check that rejects once the organization is fenced.
     */
    public abstract withOrganizationActivity<T>(
        input: IdentityOrganizationActivity,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T>;
}
