import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {canCrossOrganizationBoundary} from '../crossOrg';
import {devTenantAdminStandsIn} from '../devMode';
import {
    canPerformComponentOperation,
    isComponentPermissionAllowed,
    requireComponentPermissionAsync
} from './componentPermission';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {
    ComponentName,
    CrudOperation
} from '../../../../../../types/api/permissions';

export {canCrossOrganizationBoundary};

export function hasTenantAdminAuthority(sender: Caller): boolean {
    return sender.hasFullTenantAuthority();
}

// The tenant admin shortcut for one action: a Deny naming it still wins. A
// component with no authz resource has no action a Deny can name.
export function hasTenantAdminAuthorityFor(
    sender: Caller,
    component: ComponentName | null,
    operation: CrudOperation
): boolean {
    if (component === null) return sender.hasFullTenantAuthority();
    return sender.hasFullTenantAuthorityFor(component, operation);
}

// The isAdmin flag clients show: admin means organization administration, so
// a Deny on organization:update clears it.
export function reportsTenantAdmin(sender: Caller): boolean {
    return hasTenantAdminAuthorityFor(sender, 'organizations', 'update');
}

// @Component.CheckPermissions form of hasTenantAdminAuthority — makes
// the transport-auth matrix classify tenant-admin RPCs explicitly.
export function canUseTenantAdmin(sender: Caller): boolean {
    return hasTenantAdminAuthority(sender);
}

export function canUsePlatformAdmin(sender: Caller): boolean {
    // DEV_MODE has no Zitadel, so PlatformAdminResolver can't populate the
    // flag — tenant admin stands in for platform admin in the single-tenant
    // local dev loop (debug observability, log levels, DB-write toggles).
    if (devTenantAdminStandsIn(sender)) return true;
    return sender.isPlatformAdmin();
}

// Per-device update gate shared by the certificate and credential components:
// a cross-org actor is unrestricted, otherwise every device id is checked.
export async function assertDeviceUpdateAccess(
    sender: Caller,
    shellyIDs: string[]
): Promise<void> {
    if (canCrossOrganizationBoundary(sender)) {
        const allowed = shellyIDs.every((itemId) =>
            sender.crossOrgAllows({
                component: 'devices',
                operation: 'update',
                itemId
            })
        );
        if (!allowed) throw RpcError.PermissionDenied(sender.isAuthenticated());
        return;
    }
    for (const id of shellyIDs) {
        await requireComponentPermissionAsync(sender, 'devices', 'update', id);
    }
}

// Settings, permissions, users and device secrets have no item to scope by.
export function canManageOrganizationSettings(sender: Caller): boolean {
    return (
        canPerformComponent(sender, 'organizations', 'update') &&
        sender.grantsTenantWide('organizations', 'update')
    );
}

// Audit-log read: organization manager, or a grant carrying the auditor
// persona's authz_audit:read action. A viewer sees the fleet, not who changed it.
export function canViewAuditLog(sender: Caller): boolean {
    return (
        canManageOrganizationSettings(sender) ||
        sender.allowsAction('authz_audit:read', 'authz_audit')
    );
}

export function canUseAuthenticatedRead(sender: Caller): boolean {
    return sender.isAuthenticated();
}

export function canUseAuthenticatedWrite(sender: Caller): boolean {
    return sender.isAuthenticated() && sender.canWrite();
}

export function canPerformComponent(
    sender: Caller,
    component: ComponentName,
    operation: CrudOperation,
    itemId?: string | number
): boolean {
    return isComponentPermissionAllowed(
        canPerformComponentOperation(sender, component, operation, itemId)
    );
}

export function canReadComponent(
    sender: Caller,
    component: ComponentName,
    itemId?: string | number
): boolean {
    return canPerformComponent(sender, component, 'read', itemId);
}

export function canManageComponent(
    sender: Caller,
    component: ComponentName,
    itemId?: string | number
): boolean {
    return canPerformComponent(sender, component, 'update', itemId);
}
