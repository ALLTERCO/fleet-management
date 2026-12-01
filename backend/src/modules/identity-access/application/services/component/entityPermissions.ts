import {
    canCrossOrganizationBoundary,
    canPerformComponentOperationAsync,
    isComponentPermissionAllowed,
    requireComponentPermission,
    requireComponentPermissionAsync
} from '../../utils/authz/evaluator';

import type {Caller} from '../../../../../platform/rpc/Caller';

// Field reads mask to empty on denial, not throw.
export async function canReadDeviceFieldAsync(
    sender: Caller,
    shellyID: string
): Promise<boolean> {
    if (canCrossOrganizationBoundary(sender)) return true;
    return isComponentPermissionAllowed(
        await canPerformComponentOperationAsync(
            sender,
            'devices',
            'read',
            shellyID
        )
    );
}

// Per-device fallback: decorator can't gate on shellyID derived via lookup.
export function assertDeviceReadAccess(sender: Caller, shellyID: string): void {
    requireComponentPermission(sender, 'devices', 'read', shellyID);
}

export async function assertDeviceReadAccessAsync(
    sender: Caller,
    shellyID: string
): Promise<void> {
    await requireComponentPermissionAsync(sender, 'devices', 'read', shellyID);
}
