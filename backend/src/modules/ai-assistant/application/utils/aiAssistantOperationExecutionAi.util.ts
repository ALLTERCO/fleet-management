import {McpError} from '../types/aiAssistantMcp.error';

import type {OperateCaller} from '../types/ai/types';

export function operationScope(caller: OperateCaller) {
    if (!caller.organizationId || !caller.credentialId || !caller.userId) {
        throw new McpError(
            'permission_denied',
            'Durable operations require a tenant-bound credential and stable user identity'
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
