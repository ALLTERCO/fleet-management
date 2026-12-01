import type {
    McpContext,
    McpMessage
} from '../types/aiAssistantFleetDocsMcp.types';
import type {FmToolContext} from '../types/aiAssistantFleetDocsMcpAi.types';
import type {ProtocolEra} from '../types/aiAssistantMcpProtocolEra.types';

const SERVER_NAME = 'fleet-manager-docs';

const SERVER_VERSION = '1.0.0';

export const SERVER_INFO = {name: SERVER_NAME, version: SERVER_VERSION};

export const MCP_PROTOCOL_VERSION = '2025-11-25';

/** Single table of per-version behaviour; 2024-11-05 used HTTP+SSE so it is stdio only */
const PROTOCOL_REVISIONS: readonly {
    version: string;
    era: ProtocolEra;
    streamableHttp: boolean;
}[] = [
    {version: '2026-07-28', era: 'stateless', streamableHttp: true},
    {version: '2025-11-25', era: 'session', streamableHttp: true},
    {version: '2025-06-18', era: 'session', streamableHttp: true},
    {version: '2025-03-26', era: 'session', streamableHttp: true},
    {version: '2024-11-05', era: 'session', streamableHttp: false}
];

export const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] =
    PROTOCOL_REVISIONS.map((revision) => revision.version);

/** Echo the client's asked version: hosts on an older SDK refuse a version they do not know */
export const SESSION_PROTOCOL_VERSIONS: readonly string[] =
    PROTOCOL_REVISIONS.filter((revision) => revision.era === 'session').map(
        (revision) => revision.version
    );

/** The revisions that define Streamable HTTP, newest first. */
export const STREAMABLE_HTTP_PROTOCOL_VERSIONS: readonly string[] =
    PROTOCOL_REVISIONS.filter((revision) => revision.streamableHttp).map(
        (revision) => revision.version
    );

/** The era a revision belongs to; undefined for one this server never speaks. */
export function protocolEraOf(version: string): ProtocolEra | undefined {
    return PROTOCOL_REVISIONS.find((revision) => revision.version === version)
        ?.era;
}

/** Prefix for Fleet's own `_meta` keys, as the spec's key format asks. */
export const FLEET_META_PREFIX = 'com.shelly.fleet/';

/** Where a tool execution error carries its structured detail. */
export const TOOL_ERROR_META = `${FLEET_META_PREFIX}error`;

export const MAX_READ_BYTES = 512 * 1024;

export const DEFAULT_RESOURCE_CHUNK_CHARS = 64 * 1024;

export const MAX_RESOURCE_CHUNK_CHARS = 128 * 1024;

export function mimeForPath(file: string): string {
    if (file.endsWith('.json')) return 'application/json';
    if (file.endsWith('.ts')) return 'text/typescript';
    return 'text/markdown';
}

export function snippet(text: string, pos: number): string {
    const start = Math.max(0, pos - 140);
    const end = Math.min(text.length, pos + 280);
    return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

export function countOccurrences(haystack: string, needle: string): number {
    let count = 0;
    let at = haystack.indexOf(needle);
    while (at !== -1) {
        count += 1;
        at = haystack.indexOf(needle, at + needle.length);
    }
    return count;
}

// Object results carry structuredContent so agents can validate against outputSchema
export function toolResult(value: unknown) {
    const structured =
        value !== null && typeof value === 'object' && !Array.isArray(value);
    return {
        // Compact, not indented: indent costs 1.55x bytes for nothing a model reads
        content: [{type: 'text', text: JSON.stringify(value)}],
        ...(structured ? {structuredContent: value} : {})
    };
}

export function response(id: McpMessage['id'], result: unknown) {
    return {jsonrpc: '2.0', id, result};
}

/** JSON-RPC "method not found". */
export function methodNotFound(id: McpMessage['id'], method: string) {
    return {
        jsonrpc: '2.0',
        id,
        error: {code: -32601, message: `Method not found: ${method}`}
    };
}

export function isRequestId(id: unknown): id is string | number {
    return (
        typeof id === 'string' ||
        (typeof id === 'number' && Number.isInteger(id))
    );
}

/** The message's id when it is a valid request id. */
export function requestIdOf(message: McpMessage): string | number | undefined {
    return isRequestId(message?.id) ? message.id : undefined;
}

// Names the result fields holding text Fleet did not write (readEnvelope.ts).
export const UNTRUSTED_SCHEMA = {
    type: 'object',
    properties: {
        fields: {type: 'array', items: {type: 'string'}},
        notice: {type: 'string'}
    },
    required: ['fields', 'notice']
} as const;

export const READ_OUTPUT_SCHEMA = {
    type: 'object',
    properties: {
        untrusted: UNTRUSTED_SCHEMA,
        method: {type: 'string'},
        result: {},
        truncated: {type: 'boolean'},
        nextCursor: {type: 'string'},
        rowLimit: {type: 'integer'},
        evidence: {type: 'array'}
    },
    required: ['method', 'result', 'truncated', 'evidence']
};

export const WRITE_OUTPUT_SCHEMA = {
    type: 'object',
    properties: {
        status: {
            type: 'string',
            enum: ['executed', 'confirmation_required', 'declined']
        },
        method: {type: 'string'},
        untrusted: UNTRUSTED_SCHEMA
    },
    required: ['status', 'method']
};

export const CONFIRM_OUTPUT_SCHEMA = {
    type: 'object',
    properties: {
        status: {type: 'string', enum: ['executed']},
        method: {type: 'string'},
        untrusted: UNTRUSTED_SCHEMA,
        result: {},
        audit: {
            type: 'object',
            properties: {enqueued: {type: 'boolean'}},
            required: ['enqueued']
        }
    },
    required: ['status', 'method', 'result', 'audit']
};

// Values enter as JSON string literals so they cannot pass for template instructions
export function quotedArguments(values: Record<string, string>) {
    return Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
            name,
            JSON.stringify(value)
        ])
    );
}

// What an fm tool runs with; only an authenticated call has it.
export function fmToolContext(what: string, ctx: McpContext): FmToolContext {
    if (!ctx.execute || !ctx.caller) {
        throw new Error(`${what} requires an authenticated call`);
    }
    return {
        execute: ctx.execute,
        caller: ctx.caller,
        audit: ctx.audit ?? (async () => null),
        level: ctx.level ?? 'read',
        role: ctx.role ?? null,
        elicit: ctx.elicit,
        operations: ctx.operations,
        signal: ctx.signal
    };
}

// Tasks exist only where durable operations do, for an authenticated caller.
export function offersTasks(ctx: McpContext): boolean {
    return Boolean(ctx.operations && ctx.execute && ctx.caller);
}
