import type {ServiceUserCredentialBinding} from '../../services/zitadel/zitadelHttp';

export interface TenantMembershipQuery {
    userId: string;
    tenantId: string;
}

export interface InstanceAdminRoleQuery {
    userId: string;
    roleKey: string;
}

export interface UserKind {
    resourceOwner?: string;
    serviceUserCredentialBinding?: ServiceUserCredentialBinding;
    machine: boolean;
    userName: string;
    // Tenant tag of a machine user; absent for humans and untagged machines.
    organizationId?: string;
}

export interface UserAccountStanding {
    active: boolean;
    kind: UserKind | null;
}

export interface OrganizationAdministrator {
    userId: string;
    preferredLoginName?: string;
    organizationId?: string;
    organizationName?: string;
    roles: string[];
    creationDate?: string;
}

export interface IdentityPolicies {
    login: Record<string, unknown> | null;
    passwordComplexity: Record<string, unknown> | null;
    passwordExpiry: Record<string, unknown> | null;
    lockout: Record<string, unknown> | null;
    security: Record<string, unknown> | null;
    branding: Record<string, unknown> | null;
    identityProviders: Array<Record<string, unknown>> | null;
}

export interface ServiceUserMetadata {
    permissions: string[];
}

export interface IdentityDirectory {
    isManagementApiAvailable(): boolean;
    getDeploymentRoleScopeId(): Promise<string>;
    userBelongsToTenant(query: TenantMembershipQuery): Promise<boolean>;
    userAccountActive(userId: string): Promise<boolean>;
    getUserAccountStanding(userId: string): Promise<UserAccountStanding>;
    hasInstanceAdministratorRole(
        query: InstanceAdminRoleQuery
    ): Promise<boolean>;
    // Fail closed: throws when the answer cannot be read.
    userHoldsInstanceAdministratorRole(userId: string): Promise<boolean>;
    // Null only when the user does not exist; throws on any other failure.
    getUserKind(userId: string): Promise<UserKind | null>;
    listOrganizationAdministrators(
        organizationId: string
    ): Promise<OrganizationAdministrator[]>;
    getIdentityPolicies(): Promise<IdentityPolicies>;
    getServiceUserMetadata(userId: string): Promise<ServiceUserMetadata>;
}
