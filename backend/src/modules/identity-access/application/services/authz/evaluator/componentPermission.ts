import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {authzAction} from '../actionMap';
import {resourceTypeForComponent} from './AuthzEvaluator';
import {
    canPerform,
    canPerformAsync,
    requirePermission,
    requirePermissionAsync
} from './requirePermission';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {
    ComponentName,
    CrudOperation
} from '../../../../../../types/api/permissions';
import type {
    AuthzDecision,
    ResourceId
} from '../../../../public/types/identityAccess.types';
import type {AuthzRequest} from '../../../utils/authz/contracts';

export function authzRequestForComponent(
    component: ComponentName,
    operation: CrudOperation,
    itemId?: ResourceId
): AuthzRequest {
    return {
        action: authzAction(component, operation),
        resource: {
            type: resourceTypeForComponent(component),
            ...(itemId !== undefined ? {id: itemId} : {})
        }
    };
}

export function canPerformComponentOperation(
    sender: Caller | undefined,
    component: ComponentName,
    operation: CrudOperation,
    itemId?: ResourceId
): AuthzDecision {
    return canPerform(
        sender,
        authzRequestForComponent(component, operation, itemId)
    );
}

export function canPerformComponentOperationAsync(
    sender: Caller | undefined,
    component: ComponentName,
    operation: CrudOperation,
    itemId?: ResourceId
): Promise<AuthzDecision> {
    return canPerformAsync(
        sender,
        authzRequestForComponent(component, operation, itemId)
    );
}

export function requireComponentPermission(
    sender: Caller | undefined,
    component: ComponentName,
    operation: CrudOperation,
    itemId?: ResourceId
): AuthzDecision {
    return requirePermission(
        sender,
        authzRequestForComponent(component, operation, itemId)
    );
}

export async function requireComponentPermissionAsync(
    sender: Caller | undefined,
    component: ComponentName,
    operation: CrudOperation,
    itemId?: ResourceId
): Promise<AuthzDecision> {
    return requirePermissionAsync(
        sender,
        authzRequestForComponent(component, operation, itemId)
    );
}

export function isComponentPermissionAllowed(decision: AuthzDecision): boolean {
    return decision.allowed;
}

// A grant over the whole tenant. A credential boundary narrows it like any
// other grant, so a key bounded to the whole tenant keeps it.
export async function hasTenantWideComponentPermission(
    sender: Caller,
    component: ComponentName,
    operation: CrudOperation
): Promise<boolean> {
    return (await sender.reachForOperation(component, operation)) === null;
}

// For an object no scope selector names: only a tenant-wide grant reaches it.
export async function requireTenantWideComponentPermission(
    sender: Caller,
    component: ComponentName,
    operation: CrudOperation
): Promise<void> {
    if (await hasTenantWideComponentPermission(sender, component, operation)) {
        return;
    }
    throw RpcError.PermissionDenied(sender.isAuthenticated());
}
