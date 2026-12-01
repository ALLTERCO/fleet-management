import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';

import {IdentityAccessPermissionsFacade} from '../../../identity-access/public/facade/identityAccess.permissions.facade';

import type {Caller} from '@platform/rpc/Caller';

/** Who may call the branding, job and organization RPC methods; the permission references ask it. */
@Injectable()
export class OrganizationPermission {
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly identityAccessPermissions: IdentityAccessPermissionsFacade
    ) {}

    /** May the sender read the organization's settings. */
    public canReadSettings(sender: Caller): boolean {
        return this.identityAccessPermissions.canReadOrganizationSettings(
            sender
        );
    }

    /** May the sender change the organization's settings. */
    public canManageSettings(sender: Caller): boolean {
        return this.identityAccess.canManageOrganizationSettings(sender);
    }

    /** May the sender see and control the organization's jobs. */
    public canViewJobs(sender: Caller): boolean {
        return this.identityAccess.canViewAuthz(sender);
    }
}
