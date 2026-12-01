import {Injectable} from '@nestjs/common';

import {WriteFence} from '../../modules/identity-access/public/ports/identityAccess.writeFence.port';
import * as organizationDeletionResources from '../../modules/organization-lifecycle/application/services/organizationDeletionResources';

import type {IdentityOrganizationActivity} from '../../modules/identity-access/public/types/identityAccess.types';

/** identity-access's write fence port over organization-lifecycle's deletion fence. */
@Injectable()
export class IdentityAccessWriteFenceAdapter extends WriteFence {
    public assertOrganizationWritable(organizationId: string): Promise<void> {
        return organizationDeletionResources.assertOrganizationWritable(
            organizationId
        );
    }

    public withOrganizationActivity<T>(
        input: IdentityOrganizationActivity,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T> {
        return organizationDeletionResources.withOrganizationActivity(
            input,
            work
        );
    }
}
