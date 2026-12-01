import {McpError} from '../types/aiAssistantMcp.error';
import {fieldErrorsOf} from './aiAssistantLiveRpcExecutor.util';

import type {RpcErrorEnvelope} from '../types/aiAssistantLiveRpcExecutor.types';

// Map RBAC denials to permission_denied/not_authenticated so agents do not retry them
const PERMISSION_DENIED_CODE = 1001;

const UNAUTHORIZED_CODE = -32000;

export function rpcErrorToMcpError(
    error: RpcErrorEnvelope,
    method: string
): Error {
    if (error.code === PERMISSION_DENIED_CODE) {
        return new McpError('permission_denied', error.message, {
            method,
            retryable: false
        });
    }
    if (error.code === UNAUTHORIZED_CODE) {
        return new McpError('not_authenticated', error.message, {
            method,
            retryable: false
        });
    }
    const fieldErrors = fieldErrorsOf(error);
    if (fieldErrors) {
        return new McpError('invalid_params', error.message, {
            method,
            retryable: false,
            details: {fieldErrors}
        });
    }
    const err = new Error(error.message) as Error & {code: number};
    err.code = error.code;
    return err;
}
