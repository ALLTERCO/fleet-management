// The slot behind organization's write-fence port; app wiring fills it before boot.
import type {OrganizationWriteFence} from '../../../public/ports/organization.writeFence.port';

// One slot, filled by app wiring before boot.
const slot: {fence?: OrganizationWriteFence} = {};

export function setOrganizationWriteFence(
    fence: OrganizationWriteFence | undefined
): void {
    slot.fence = fence;
}

/** Resolves when the organization is writable; rejects while unset (dispatch is then refused). */
export function assertOrganizationWritable(
    organizationId: string
): Promise<void> {
    return slot.fence
        ? slot.fence.assertOrganizationWritable(organizationId)
        : Promise.reject(new Error('Organization write fence is not wired'));
}
