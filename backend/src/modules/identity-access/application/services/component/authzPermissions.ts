// Shared authz policies for organization-level administration.

import {runtimeMetadata} from '../../../../../platform/config';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import {
    canCrossOrganizationBoundary,
    canManageOrganizationSettings,
    canPerformComponent,
    canPerformComponentOperationAsync,
    canUsePlatformAdmin as canUsePlatformAdminAuthority,
    canViewAuditLog,
    isComponentPermissionAllowed
} from '../../utils/authz/evaluator';
import {statementGrantsAction} from '../authz/CommandSender';
import {
    accessAllowed as automationAccessAllowed,
    orgAllows as nodeRedOrgAllows
} from '../ports/automationRules.slot';

import type {Caller} from '../../../../../platform/rpc/Caller';

export {canManageOrganizationSettings, canViewAuditLog};

export function canReadIdentityInstanceSettings(sender: Caller): boolean {
    return isSaasDeploymentMode(runtimeMetadata.deploymentMode)
        ? false
        : canReadOrganizationSettings(sender);
}

export function canManageIdentityInstanceSettings(sender: Caller): boolean {
    return isSaasDeploymentMode(runtimeMetadata.deploymentMode)
        ? false
        : canManageOrganizationSettings(sender);
}

export function canManageAuthz(sender: Caller): boolean {
    return canManageOrganizationSettings(sender);
}

export function canViewAuthz(sender: Caller): boolean {
    return canManageOrganizationSettings(sender);
}

// Read access to the access matrix (personas, assignments, groups,
// administrator list). Excludes secrets-bearing reads which use canViewAuthz.
export function canReadPolicies(sender: Caller): boolean {
    return canReadOrganizationSettings(sender);
}

export function canViewSharedMediaAssets(sender: Caller): boolean {
    return sender.getUser() !== undefined;
}

export function canManageSharedMediaAssets(sender: Caller): boolean {
    return canManageOrganizationSettings(sender);
}

export function canUsePlatformAdmin(sender: Caller): boolean {
    return canUsePlatformAdminAuthority(sender);
}

export function canCrossOrganizationSupport(sender: Caller): boolean {
    return canCrossOrganizationBoundary(sender);
}

/**
 * Node-RED automations. The same test that opens the editor in a browser, so
 * one room keeps one lock: an automation runs unattended and switches real
 * circuits, and a flow can hold a webhook URL, a token or a site layout, which
 * is why reading is not loosened relative to writing.
 *
 * The rule itself lives in modules/nodeRed/access.ts, shared with the browser
 * proxy. This is the authz-owned adapter that turns a CommandSender into the
 * facts the rule needs, so no component reaches for a raw authority primitive
 * of its own.
 */
export function canManageAutomations(sender: Caller): boolean {
    return automationPrincipalAllowed(
        sender,
        tenantWideAutomationGrant(sender)
    );
}

const AUTOMATION_UPDATE_QUERY = {
    action: 'automation:update',
    resourceType: 'automation'
};

// Flows run as the org-wide service account, so only a tenant-wide grant opens the editor.
function tenantWideAutomationGrant(sender: Caller): boolean {
    return sender.grantsScopeAll(AUTOMATION_UPDATE_QUERY, {
        implicitHolder: 'none',
        credentialBoundary: 'applied',
        denyScope: 'any'
    });
}

function automationPrincipalAllowed(
    sender: Caller,
    policyAllows: boolean
): boolean {
    return automationAccessAllowed({
        authenticated: sender.getUser() !== undefined,
        hasCredentialBoundary: sender.getCredentialBoundary() !== undefined,
        credentialCoversTenant: sender.getCredentialBoundary()?.all === true,
        isAdmin:
            sender.hasFullTenantAuthority() ||
            canUsePlatformAdminAuthority(sender),
        denied: sender.deniesAction(AUTOMATION_UPDATE_QUERY, 'any'),
        permissions: sender.getPermissions(),
        policyAllows
    });
}

/** May manage automations here: the rule above plus the Node-RED org lock. */
export function canManageThisNodeRed(sender: Caller): boolean {
    return (
        nodeRedOrgAllows(sender.getOrganizationId()) &&
        canManageAutomations(sender)
    );
}

export async function canAuthorDeviceScopedAutomation(
    sender: Caller,
    deviceIds: readonly string[]
): Promise<boolean> {
    const query = AUTOMATION_UPDATE_QUERY;
    const context = {mfaPresent: false};
    const statements = sender.getEffectiveShape()?.statements ?? [];
    const explicitGrant = statements.some((statement) =>
        statementGrantsAction(statement, query, context)
    );
    // Device-scoped automations are rechecked per device, so a partial grant is enough.
    const authoringAllowed = sender.getCredentialBoundary()
        ? explicitGrant && !sender.deniesAction(query, 'any')
        : automationPrincipalAllowed(
              sender,
              sender.allowsAction('automation:update', 'automation')
          );
    if (
        sender.getUser() === undefined ||
        !authoringAllowed ||
        deviceIds.length === 0 ||
        !nodeRedOrgAllows(sender.getOrganizationId())
    ) {
        return false;
    }
    return await canExecuteEveryDevice(sender, deviceIds);
}

/** True when the list is non-empty and the sender may execute on every device in it. */
export async function canExecuteEveryDevice(
    sender: Caller,
    shellyIDs: readonly string[]
): Promise<boolean> {
    if (shellyIDs.length === 0) return false;
    const decisions = await Promise.all(
        shellyIDs.map((shellyID) =>
            canPerformComponentOperationAsync(
                sender,
                'devices',
                'execute',
                shellyID
            )
        )
    );
    return decisions.every(isComponentPermissionAllowed);
}

export function canReadOrganizationSettings(sender: Caller): boolean {
    return allowsOrganization(sender, 'read');
}

function allowsOrganization(
    sender: Caller,
    operation: 'read' | 'update'
): boolean {
    return canPerformComponent(sender, 'organizations', operation);
}
