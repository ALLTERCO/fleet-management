// Orchestrator for the coarse-auth gates. Each gate lives in its own file so
// it is independently testable; this file wires them in the order:
// organization → platform-admin → pinned policy. Rights come from Fleet
// assignments only (rights-from-fleet-assignments-only); no role is read here.

import {
    effectiveOrganizationIdForAuthenticatedUser,
    isAllowedForPinnedOrganization
} from '../../../utils/authz/coarse/PinnedTenantPolicy';
import {isDefaultRootOrganizationOnly} from './OrganizationResolver';
import {hasPlatformAdminAuthority} from './PlatformAdminResolver';

import type {AuthContext} from '../../../types/authz/coarse/AuthContext';
import type {
    DeploymentTopology,
    IdentityDirectory
} from '../../../utils/identity';

export interface AuthContextResolutionSuccess {
    ok: true;
    context: AuthContext;
}

export interface AuthContextResolutionFailure {
    ok: false;
    reason: 'org_mismatch';
}

export type AuthContextResolution =
    | AuthContextResolutionSuccess
    | AuthContextResolutionFailure;

export async function resolveAuthContext(input: {
    userId: string;
    authOrgId: string;
    topology: DeploymentTopology;
    identityDirectory: IdentityDirectory;
}): Promise<AuthContextResolution> {
    if (
        isDefaultRootOrganizationOnly({
            organizationId: input.authOrgId,
            rootOrgId: input.topology.rootOrgId,
            clientOrgId: input.topology.clientOrgId,
            platformOrgId: input.topology.platformOrgId
        })
    ) {
        return {ok: false, reason: 'org_mismatch'};
    }
    const isPlatformAdmin = await hasPlatformAdminAuthority({
        userId: input.userId,
        organizationId: input.authOrgId,
        platformOrgId: input.topology.platformOrgId,
        identityDirectory: input.identityDirectory
    });
    if (
        !isAllowedForPinnedOrganization({
            isPlatformAdmin,
            organizationId: input.authOrgId,
            pinnedOrgId: input.topology.clientOrgId
        })
    ) {
        return {ok: false, reason: 'org_mismatch'};
    }
    const effectiveOrgId = effectiveOrganizationIdForAuthenticatedUser({
        isPlatformAdmin,
        organizationId: input.authOrgId,
        pinnedOrgId: input.topology.clientOrgId
    });
    // A valid, org-matched user with no assignment is still admitted with
    // empty rights; the app routes them to /no-permissions.
    return {
        ok: true,
        context: {
            userId: input.userId,
            authOrgId: input.authOrgId,
            effectiveOrgId,
            isPlatformAdmin,
            tenantPinned: input.topology.clientOrgId !== undefined
        }
    };
}

// Admission for Fleet-issued keys: a platform admin, or a person holding an
// assignment or group membership in the tenant. Lookups are lazy because keys
// run this on every request.
export async function hasFleetManagerAccess(input: {
    userId: string;
    tenantId: string;
    isPlatformAdmin: () => Promise<boolean>;
    hasFineGrainedAccess: (input: {
        userId: string;
        tenantId: string;
    }) => Promise<boolean>;
}): Promise<boolean> {
    // The database check first: it answers most keys without an identity-provider call.
    if (
        await input.hasFineGrainedAccess({
            userId: input.userId,
            tenantId: input.tenantId
        })
    ) {
        return true;
    }
    return input.isPlatformAdmin();
}
