import {
    canCrossOrganizationBoundary,
    canPerformComponentOperation,
    isComponentPermissionAllowed
} from '../../utils/authz/evaluator';

import type {Caller} from '../../../../../platform/rpc/Caller';

export function canReadWaitingRoom(sender: Caller): boolean {
    return allows(sender, 'read');
}

export function canAcceptPending(sender: Caller): boolean {
    return allows(sender, 'create') || allows(sender, 'update');
}

export function canRejectPending(sender: Caller): boolean {
    return allows(sender, 'delete') || allows(sender, 'update');
}

export function canQuarantinePending(sender: Caller): boolean {
    return canCrossOrganizationBoundary(sender);
}

type WaitingRoomOperation = 'create' | 'read' | 'update' | 'delete';

function allows(sender: Caller, operation: WaitingRoomOperation): boolean {
    return isComponentPermissionAllowed(
        canPerformComponentOperation(sender, 'waiting_room', operation)
    );
}
