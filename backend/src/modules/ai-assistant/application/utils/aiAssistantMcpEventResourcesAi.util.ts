import {errorCodeOf} from '@platform/shared/utils/errors/errorFields';

import {McpError} from '../types/aiAssistantMcp.error';

export function denied(error: unknown): boolean {
    if (error instanceof McpError) {
        return [
            'permission_denied',
            'namespace_not_allowed',
            'sensitive_namespace',
            'method_not_found'
        ].includes(error.reason);
    }
    return [1001, 1002, -32000, -32900].includes(errorCodeOf(error) ?? 0);
}
