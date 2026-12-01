import {OrganizationWriteFence} from '../../modules/organization/public/ports/organization.writeFence.port';
import * as organizationDeletionResources from '../../modules/organization-lifecycle/application/services/organizationDeletionResources';

/** organization's write fence port over organization-lifecycle's deletion fence. */
export class OrganizationWriteFenceAdapter implements OrganizationWriteFence {
    public assertOrganizationWritable(organizationId: string): Promise<void> {
        return organizationDeletionResources.assertOrganizationWritable(
            organizationId
        );
    }
}
