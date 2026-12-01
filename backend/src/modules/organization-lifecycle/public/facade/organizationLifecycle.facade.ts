// Other modules' entry to organization-lifecycle: every method forwards to the internal function.
import {Injectable} from '@nestjs/common';

import {
    assertOrganizationWritable,
    withOrganizationActivity
} from '../../application/services/organizationDeletionResources';

import type {OrganizationActivityKind} from '../types/organizationLifecycle.types';

/** What other modules take from organization-lifecycle. */
@Injectable()
export class OrganizationLifecycleFacade {
    /** Runs work as a registered activity of the organization. */
    public withOrganizationActivity<T>(
        input: {organizationId: string; kind: OrganizationActivityKind},
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T> {
        return withOrganizationActivity(input, work);
    }

    /** Throws when the organization stops accepting writes. */
    public assertOrganizationWritable(organizationId: string): Promise<void> {
        return assertOrganizationWritable(organizationId);
    }
}

/** Temporary bridge for callers that are not Nest-injected yet (door run). */
export const organizationLifecycle = new OrganizationLifecycleFacade();
