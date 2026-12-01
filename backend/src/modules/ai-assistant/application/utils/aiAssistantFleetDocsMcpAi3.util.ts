import {
    protocolEraOf,
    STREAMABLE_HTTP_PROTOCOL_VERSIONS
} from './aiAssistantFleetDocsMcp.util';
import {mcpErrorData} from './aiAssistantMcpErrorsAi.util';
import {statelessMetaVersion} from './aiAssistantMcpProtocolEra.util';
import {
    eraErrorCode,
    readStatelessMeta,
    unsupportedProtocolVersion
} from './aiAssistantMcpProtocolEraAi2.util';

import type {McpMessage} from '../types/aiAssistantFleetDocsMcp.types';
import type {
    ProtocolEra,
    RequestProtocol
} from '../types/aiAssistantMcpProtocolEra.types';

/** Version from _meta+header (stateless) or header (may be omitted pre-2025-06-18) */
export function readRequestProtocol(
    message: McpMessage,
    headerVersion: string | undefined
): RequestProtocol {
    const bodyVersion = statelessMetaVersion(message.params?._meta);
    const version = bodyVersion ?? headerVersion ?? '2025-03-26';
    const era = protocolEraOf(version);
    if (!era || !STREAMABLE_HTTP_PROTOCOL_VERSIONS.includes(version)) {
        throw unsupportedProtocolVersion(
            version,
            STREAMABLE_HTTP_PROTOCOL_VERSIONS
        );
    }
    if (era === 'session') return {version, era};
    return {
        version,
        era,
        meta: readStatelessMeta(message.params, headerVersion)
    };
}

/** Id is omitted when unreadable; the era picks the code where revisions disagree */
export function errorResponse(
    id: McpMessage['id'],
    error: unknown,
    era: ProtocolEra = 'session'
) {
    const message =
        error instanceof Error ? error.message : String(error ?? 'error');
    const data = mcpErrorData(error);
    return {
        jsonrpc: '2.0',
        ...(id === undefined || id === null ? {} : {id}),
        error: {
            code: eraErrorCode(era, error),
            message,
            ...(data ? {data} : {})
        }
    };
}
