import {McpError} from '../types/aiAssistantMcp.error';
import {
    fieldPointers,
    isFieldError,
    rpcCodeOf
} from './aiAssistantMcpErrors.util';

import type {McpReason} from '../types/aiAssistantMcpErrors.types';
import type {
    InvalidParam,
    ToolErrorDetail
} from '../types/aiAssistantMcpErrorsAi.types';

// Shape put on the JSON-RPC error object so clients read fields, not prose.
export function mcpErrorData(error: unknown) {
    if (!(error instanceof McpError)) return undefined;
    return {
        ...error.details,
        reason: error.reason,
        ...(error.method ? {method: error.method} : {}),
        ...(error.tool ? {tool: error.tool} : {}),
        retryable: error.retryable
    };
}

// Protocol reasons use the JSON-RPC/MCP codes; other refusals are server error -32000
const JSON_RPC_CODES: Partial<Record<McpReason, number>> = {
    parse_error: -32700,
    invalid_request: -32600,
    invalid_params: -32602,
    unknown_tool: -32602,
    // Same code the reference SDK server uses for an unknown session.
    session_not_found: -32001,
    resource_not_found: -32002,
    invalid_request_state: -32602,
    // Defined by 2026-07-28 in the range it reserves for the specification.
    header_mismatch: -32020,
    missing_required_client_capability: -32021,
    unsupported_protocol_version: -32022
};

const SERVER_ERROR = -32000;

const INTERNAL_ERROR = -32603;

/** The JSON-RPC error code for a failure; anything unplanned is internal. */
export function jsonRpcErrorCode(error: unknown): number {
    if (!(error instanceof McpError)) return INTERNAL_ERROR;
    return JSON_RPC_CODES[error.reason] ?? SERVER_ERROR;
}

// Field errors ride on McpError details or on an RPC error's data.
function fieldErrorsOf(error: unknown): unknown {
    if (error instanceof McpError) return error.details?.fieldErrors;
    return (error as {data?: {fieldErrors?: unknown}} | null)?.data
        ?.fieldErrors;
}

function invalidParamsOf(error: unknown): InvalidParam[] | undefined {
    const fieldErrors = fieldErrorsOf(error);
    if (!Array.isArray(fieldErrors)) return undefined;
    const params = fieldErrors
        .filter(isFieldError)
        .flatMap(({field, code}) =>
            fieldPointers(field).map((pointer) => ({pointer, code}))
        );
    return params.length > 0 ? params : undefined;
}

/** The structured detail a tool execution error carries next to its text. */
export function toolErrorDetail(error: unknown): ToolErrorDetail {
    const rpcCode = rpcCodeOf(error);
    const invalidParams = invalidParamsOf(error);
    const shared = {
        ...(rpcCode !== undefined ? {rpcCode} : {}),
        ...(invalidParams ? {invalidParams} : {})
    };
    if (!(error instanceof McpError)) {
        return {
            reason: rpcCode !== undefined ? 'rpc_error' : 'tool_failed',
            retryable: false,
            ...shared
        };
    }
    return {
        reason: error.reason,
        retryable: error.retryable,
        ...(error.method ? {method: error.method} : {}),
        ...(error.tool ? {tool: error.tool} : {}),
        ...shared
    };
}
