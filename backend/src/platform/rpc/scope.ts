import {canCrossOrganizations} from './services/Commander';
import RpcError from './types/RpcError';

import type {Caller} from './Caller';

export interface ScopeParams {
    organizationId?: string;
}

/** Resolve org for a scope-aware RPC. Trusted senders must pass it explicitly. */
export function requireOrganizationId(
    sender: Caller,
    params?: ScopeParams
): string {
    const requested = params?.organizationId;
    const senderOrg = sender.getOrganizationId();

    if (sender.isTrusted()) {
        if (!requested) throw RpcError.Domain('OrgScopeRequired');
        return requested;
    }

    if (!senderOrg) throw RpcError.Unauthorized();

    if (!requested || requested === senderOrg) return senderOrg;
    // Only super admins may cross organizations. Org admins stay in their own.
    if (canCrossOrganizations(sender)) return requested;
    throw RpcError.Unauthorized();
}
