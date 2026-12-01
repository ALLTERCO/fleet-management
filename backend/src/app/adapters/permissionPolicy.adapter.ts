import {Injectable} from '@nestjs/common';

import {IdentityAccessFacade} from '../../modules/identity-access/public/facade/identityAccess.facade';
import {requireOrganizationId} from '../../platform/rpc/scope';

import type {Caller} from '../../platform/rpc/Caller';
import type {
    CrudPermissionRequest,
    PermissionPolicy,
    TenantAdminRequest
} from '../../platform/rpc/types/rpcPorts';

/** rpc-core's permission port over identity-access's facade. */
@Injectable()
export class PermissionPolicyAdapter implements PermissionPolicy {
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    public async canPerformCrudOperation(
        request: CrudPermissionRequest
    ): Promise<boolean> {
        const decision =
            await this.identityAccess.canPerformComponentOperationAsync(
                request.sender,
                request.component,
                request.operation,
                request.itemId
            );
        return this.identityAccess.isComponentPermissionAllowed(decision);
    }

    public canUsePlatformAdmin(sender: Caller): boolean {
        return this.identityAccess.canUsePlatformAdmin(sender);
    }

    public canCrossOrganizations(sender: Caller): boolean {
        return this.identityAccess.canCrossOrganizationBoundary(sender);
    }

    public hasTenantAdminAuthorityFor(
        sender: Caller,
        request: TenantAdminRequest
    ): boolean {
        return this.identityAccess.hasTenantAdminAuthorityFor(
            sender,
            request.component,
            request.operation
        );
    }

    public requireOrganizationId(
        sender: Caller,
        params?: {organizationId?: string}
    ): string {
        return requireOrganizationId(sender, params);
    }
}
