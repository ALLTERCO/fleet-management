import {McpError} from '../types/aiAssistantMcp.error';

import type {OperateCaller} from '../types/ai/types';
import type {OperationReconciliationReadEnvelope} from '../types/aiAssistantOperationReconciliation.types';

export function reconciliationScope(caller: OperateCaller) {
    if (!caller.organizationId || !caller.credentialId || !caller.userId) {
        throw new McpError(
            'permission_denied',
            'Operation reconciliation requires a tenant-bound credential and stable user identity'
        );
    }
    return {
        tenantId: caller.organizationId,
        principal: {
            userId: caller.userId,
            credentialId: caller.credentialId
        }
    };
}

export function readResult(
    envelope: OperationReconciliationReadEnvelope,
    expectedMethod: string
): unknown {
    if (envelope.method.toLowerCase() !== expectedMethod.toLowerCase()) {
        throw new McpError(
            'operation_unavailable',
            'Authoritative reconciliation evidence came from the wrong method'
        );
    }
    if (envelope.truncated) {
        throw new McpError(
            'operation_unavailable',
            'Authoritative reconciliation evidence was truncated'
        );
    }
    return envelope.result;
}
