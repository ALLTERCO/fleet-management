// Shared auth helpers for the Notification handlers.
import RpcError from '../../../../../../platform/rpc/types/RpcError';

import type {Caller} from '../../../../../../platform/rpc/Caller';

export function requireAuthenticatedUser(sender: Caller): string {
    const userId = sender.getUserId();
    if (!userId) {
        throw RpcError.Unauthorized();
    }

    return userId;
}

export function auditActor(sender: Caller): string | null {
    return sender.getUser()?.username ?? null;
}
