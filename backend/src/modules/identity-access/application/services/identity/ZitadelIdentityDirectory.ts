import {readyZitadelService} from '../ports/zitadel.slot';

import type {
    IdentityDirectory,
    TenantMembershipQuery
} from '../../types/identity/IdentityDirectory';

export class ZitadelIdentityDirectory implements IdentityDirectory {
    isManagementApiAvailable(): boolean {
        return readyZitadelService().isManagementApiAvailable();
    }

    async getDeploymentRoleScopeId(): Promise<string> {
        return readyZitadelService().getFleetProjectId();
    }

    async userBelongsToTenant(query: TenantMembershipQuery): Promise<boolean> {
        return readyZitadelService().userBelongsToTenant(
            query.userId,
            query.tenantId
        );
    }

    async userAccountActive(userId: string): Promise<boolean> {
        return readyZitadelService().userAccountActive(userId);
    }

    async hasInstanceAdministratorRole(query: {
        userId: string;
        roleKey: string;
    }): Promise<boolean> {
        return readyZitadelService().hasInstanceAdministratorRole(
            query.userId,
            query.roleKey
        );
    }

    async userHoldsInstanceAdministratorRole(userId: string): Promise<boolean> {
        return readyZitadelService().userHoldsInstanceAdministratorRole(userId);
    }

    async getUserAccountStanding(userId: string) {
        return readyZitadelService().getUserAccountStanding(userId);
    }

    async getUserKind(userId: string) {
        return readyZitadelService().getUserKind(userId);
    }

    async listOrganizationAdministrators(organizationId: string) {
        return readyZitadelService().listOrganizationAdministrators(
            organizationId
        );
    }

    async getIdentityPolicies() {
        return readyZitadelService().getIdentityPolicies();
    }

    async getServiceUserMetadata(userId: string) {
        const md = await readyZitadelService().getUserMetadata(userId);
        return {permissions: md.permissions};
    }
}

export const identityDirectory: IdentityDirectory =
    new ZitadelIdentityDirectory();
