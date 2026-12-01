import {McpError} from '../types/aiAssistantMcp.error';
import {jsonRpcErrorCode} from './aiAssistantMcpErrorsAi.util';
import {
    decodeHeaderValue,
    isPlainObject,
    META_CAPABILITIES,
    META_CLIENT_INFO,
    META_LOG_LEVEL,
    META_VERSION,
    NAMED_METHODS,
    statelessMetaVersion
} from './aiAssistantMcpProtocolEra.util';

import type {
    ProtocolEra,
    StatelessMeta
} from '../types/aiAssistantMcpProtocolEra.types';

const LOG_LEVELS = new Set([
    'debug',
    'info',
    'notice',
    'warning',
    'error',
    'critical',
    'alert',
    'emergency'
]);

export function unsupportedProtocolVersion(
    requested: string,
    supported: readonly string[]
): McpError {
    return new McpError(
        'unsupported_protocol_version',
        'Unsupported protocol version',
        {details: {supported: [...supported], requested}}
    );
}

function missingMeta(field: string): McpError {
    return new McpError('invalid_params', `The request _meta needs ${field}`, {
        retryable: false
    });
}

/** Missing required field is -32602; header disagreeing with body is HeaderMismatch */
export function readStatelessMeta(
    params: {_meta?: unknown} | undefined,
    headerVersion: string | undefined
): StatelessMeta {
    const meta = params?._meta;
    const version = statelessMetaVersion(meta);
    if (!isPlainObject(meta) || version === undefined) {
        throw missingMeta(META_VERSION);
    }
    const capabilities = meta[META_CAPABILITIES];
    if (!isPlainObject(capabilities)) throw missingMeta(META_CAPABILITIES);
    const logLevel = meta[META_LOG_LEVEL];
    if (
        logLevel !== undefined &&
        (typeof logLevel !== 'string' || !LOG_LEVELS.has(logLevel))
    ) {
        throw new McpError('invalid_params', 'logLevel must be a syslog level');
    }
    if (headerVersion !== version) {
        throw headerMismatch('MCP-Protocol-Version');
    }
    return {
        clientCapabilities: capabilities,
        ...(meta[META_CLIENT_INFO] !== undefined
            ? {clientInfo: meta[META_CLIENT_INFO]}
            : {}),
        ...(logLevel !== undefined ? {logLevel} : {})
    };
}

function headerMismatch(header: string): McpError {
    return new McpError(
        'header_mismatch',
        `The ${header} header is missing or does not match the body`,
        {retryable: false}
    );
}

/** Header must mirror the body: gateways may route on the header, so refuse disagreement */
export function assertMirroredHeaders(
    message: {
        method?: string;
        params?: {name?: unknown; uri?: unknown; taskId?: unknown};
    },
    headers: {method: string | undefined; name: string | undefined}
): void {
    const method = message.method ?? '';
    if (
        headers.method === undefined ||
        decodeHeaderValue(headers.method) !== method
    ) {
        throw headerMismatch('Mcp-Method');
    }
    const named = NAMED_METHODS[method];
    if (!named) return;
    const expected = named(message.params ?? {});
    if (
        headers.name === undefined ||
        typeof expected !== 'string' ||
        decodeHeaderValue(headers.name) !== expected
    ) {
        throw headerMismatch('Mcp-Name');
    }
}

/** The JSON-RPC code an error carries in the era the request speaks. */
export function eraErrorCode(era: ProtocolEra, error: unknown): number {
    // 2026-07-28 moved resource-not-found from -32002 to Invalid Params.
    if (
        era === 'stateless' &&
        error instanceof McpError &&
        error.reason === 'resource_not_found'
    ) {
        return -32602;
    }
    return jsonRpcErrorCode(error);
}
