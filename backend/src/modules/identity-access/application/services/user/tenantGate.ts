// Cross-tenant admin-op gate. Two strictness levels:
//
// assertTargetInTenant — for FM-side ops (PATs, assignments, sessions).
// Any presence is enough:
//   - self
//   - FM-side: assignment / group membership in this tenant
//   - Zitadel resourceOwner equals this tenant (human users)
//   - fleet_organization_id metadata equals this tenant (service users)
//
// assertTargetOwnedByTenant — for destructive Zitadel mutations
// (delete, deactivate, reactivate, profile/email edit, password reset).
// FM-presence is NOT enough: a user from org B granted a persona in org A
// must still only be mutated by an admin of org B (their home org). Only
// the home-org paths (resourceOwner or service-user metadata) count.

import {runtimeMetadata} from '../../../../../platform/config';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    GRAFANA_SERVICE_USERNAME,
    NODE_RED_SERVICE_USERNAME
} from '../../utils/authn/serviceUsernames';
import {identityDirectory} from '../../utils/identity';
import {canCrossOrganizationBoundary} from '../authz/crossOrg';
import {userHasPresenceInTenant} from './tokenStore';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {UserKind} from '../../types/identity/IdentityDirectory';

async function targetHomeOrgMatches(
    targetUserId: string,
    orgId: string
): Promise<boolean> {
    return identityDirectory.userBelongsToTenant({
        userId: targetUserId,
        tenantId: orgId
    });
}

export async function assertTargetInTenant(
    sender: Caller,
    targetUserId: string,
    orgId: string
): Promise<void> {
    if (sender.getUser()?.userId === targetUserId) return;
    if (await userHasPresenceInTenant(orgId, targetUserId)) return;
    if (await targetHomeOrgMatches(targetUserId, orgId)) return;
    throw RpcError.InvalidParams(
        `userId ${targetUserId} is not in this tenant — no FM presence, no Zitadel org match, no service-user tag`
    );
}

export async function assertTargetOwnedByTenant(
    sender: Caller,
    targetUserId: string,
    orgId: string
): Promise<void> {
    if (sender.getUser()?.userId === targetUserId) return;
    if (await targetHomeOrgMatches(targetUserId, orgId)) return;
    throw RpcError.InvalidParams(
        `userId ${targetUserId} is not owned by this tenant — only the user's home tenant can perform Zitadel mutations`
    );
}

const SYSTEM_SERVICE_USERNAMES: ReadonlySet<string> = new Set([
    NODE_RED_SERVICE_USERNAME,
    GRAFANA_SERVICE_USERNAME
]);

// Machine users with a system name or without the sender's tenant tag are Fleet's own.
function isSystemServiceUser(
    kind: {machine: boolean; userName: string; organizationId?: string},
    sender: Caller
): boolean {
    if (!kind.machine) return false;
    if (SYSTEM_SERVICE_USERNAMES.has(kind.userName)) return true;
    if (canCrossOrganizationBoundary(sender)) return false;
    return kind.organizationId !== sender.getOrganizationId();
}

// Refuses instance principals and system users; lookup errors refuse; self and platform admins pass.
export async function assertTargetNotInstancePrincipal(
    sender: Caller,
    targetUserId: string,
    resolvedKind?: UserKind | null
): Promise<void> {
    if (
        sender.getUser()?.userId === targetUserId ||
        canCrossOrganizationBoundary(sender)
    ) {
        return;
    }
    if (
        !isSaasDeploymentMode(runtimeMetadata.deploymentMode) &&
        (await identityDirectory.userHoldsInstanceAdministratorRole(
            targetUserId
        ))
    ) {
        throw RpcError.PermissionDenied(true);
    }
    const kind =
        resolvedKind === undefined
            ? await identityDirectory.getUserKind(targetUserId)
            : resolvedKind;
    // SaaS setup excludes instance principals from tenant-owned accounts.
    if (
        isSaasDeploymentMode(runtimeMetadata.deploymentMode) &&
        (!kind?.resourceOwner ||
            kind.resourceOwner !== sender.getOrganizationId())
    ) {
        throw RpcError.PermissionDenied(true);
    }
    if (kind && isSystemServiceUser(kind, sender)) {
        throw RpcError.PermissionDenied(true);
    }
}

// Keeps audit attribution honest: a scoped key goes only to self or a tenant service user.
export async function assertTargetIsSelfOrServiceUser(
    sender: Caller,
    targetUserId: string,
    resolvedKind?: UserKind | null
): Promise<void> {
    if (sender.getUser()?.userId === targetUserId) return;
    const kind =
        resolvedKind === undefined
            ? await identityDirectory.getUserKind(targetUserId)
            : resolvedKind;
    if (!kind?.machine || isSystemServiceUser(kind, sender)) {
        throw RpcError.PermissionDenied(true);
    }
}
