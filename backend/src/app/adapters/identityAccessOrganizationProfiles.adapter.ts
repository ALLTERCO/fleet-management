import {Injectable} from '@nestjs/common';

import {OrganizationProfiles} from '../../modules/identity-access/public/ports/identityAccess.organizationProfiles.port';
import * as organizationModel from '../../modules/organization/application/services/organizationModel';

import type {IdentityOrganizationProfile} from '../../modules/identity-access/public/types/identityAccess.types';

/** identity-access's organization profiles port over the organization model. */
@Injectable()
export class IdentityAccessOrganizationProfilesAdapter extends OrganizationProfiles {
    public readOrganizationProfile(
        organizationId: string
    ): Promise<IdentityOrganizationProfile | null> {
        return organizationModel.readOrganizationProfile(organizationId);
    }

    public ensureOrganizationProfile(organizationId: string): Promise<void> {
        return organizationModel.ensureOrganizationProfile(organizationId);
    }
}
