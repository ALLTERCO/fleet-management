// The slot behind identity-access's write fence port; app wiring fills it before boot.
import type {WriteFence} from '../../../public/ports/identityAccess.writeFence.port';
import type {IdentityOrganizationActivity} from '../../../public/types/identityAccess.types';

// One slot, filled by app wiring before boot.
const slot: {fence?: WriteFence} = {};

export function setWriteFence(fence: WriteFence | undefined): void {
    slot.fence = fence;
}

/** Rejects when the organization is closed; also rejects while unset. */
export function assertOrganizationWritable(
    organizationId: string
): Promise<void> {
    return slot.fence
        ? slot.fence.assertOrganizationWritable(organizationId)
        : Promise.reject(new Error('organization_deletion_fenced'));
}

/** Runs work inside the owner's activity record; while unset, rejects and work is not run. */
export function withOrganizationActivity<T>(
    input: IdentityOrganizationActivity,
    work: (assertWritable: () => Promise<void>) => Promise<T>
): Promise<T> {
    return slot.fence
        ? slot.fence.withOrganizationActivity(input, work)
        : Promise.reject(new Error('organization_deletion_fenced'));
}
