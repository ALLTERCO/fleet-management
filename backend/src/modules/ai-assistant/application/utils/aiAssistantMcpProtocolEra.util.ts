import type {CacheHint} from '../types/aiAssistantMcpProtocolEraAi.types';

const META_PREFIX = 'io.modelcontextprotocol/';

export const META_VERSION = `${META_PREFIX}protocolVersion`;

export const META_CAPABILITIES = `${META_PREFIX}clientCapabilities`;

export const META_CLIENT_INFO = `${META_PREFIX}clientInfo`;

export const META_LOG_LEVEL = `${META_PREFIX}logLevel`;

export const META_SERVER_INFO = `${META_PREFIX}serverInfo`;

export const META_SUBSCRIPTION_ID = `${META_PREFIX}subscriptionId`;

export function isPlainObject(
    value: unknown
): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The revision a request names in its `_meta`, when it names one. */
export function statelessMetaVersion(meta: unknown): string | undefined {
    if (!isPlainObject(meta)) return undefined;
    const version = meta[META_VERSION];
    return typeof version === 'string' ? version : undefined;
}

const BASE64_SENTINEL = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/;

const PLAIN_HEADER_VALUE = /^[\x20-\x7e]*$/;

// Base64 sentinel form carries non-ASCII names over HTTP
export function decodeHeaderValue(value: string): string | undefined {
    const encoded = BASE64_SENTINEL.exec(value);
    if (encoded) return Buffer.from(encoded[1], 'base64').toString('utf8');
    return PLAIN_HEADER_VALUE.test(value) ? value : undefined;
}

// The body field Mcp-Name mirrors, for the methods that require it.
export const NAMED_METHODS: Readonly<
    Record<
        string,
        (params: {name?: unknown; uri?: unknown; taskId?: unknown}) => unknown
    >
> = {
    'tools/call': (params) => params.name,
    'prompts/get': (params) => params.name,
    'resources/read': (params) => params.uri,
    // The Tasks extension routes on the task id.
    'tasks/get': (params) => params.taskId,
    'tasks/update': (params) => params.taskId,
    'tasks/cancel': (params) => params.taskId
};

/** Whether the client said it can show a form, the only prompt Fleet sends. */
export function declaresFormElicitation(
    capabilities: Record<string, unknown>
): boolean {
    const elicitation = capabilities.elicitation;
    if (!isPlainObject(elicitation)) return false;
    // An empty object declares form mode, for compatibility with 2025-06-18.
    return 'form' in elicitation || !('url' in elicitation);
}

// Lists change only on deploy or new key, so cacheable; credential-dependent is private
const LIST_TTL_MS = 5 * 60_000;

const PRIVATE_LIST: CacheHint = {ttlMs: LIST_TTL_MS, cacheScope: 'private'};

const LIVE_READ: CacheHint = {ttlMs: 0, cacheScope: 'private'};

/** Caching hints for the results 2026-07-28 makes cacheable. */
export const CACHE_HINTS: Readonly<
    Record<string, (live: boolean) => CacheHint | undefined>
> = {
    'server/discover': () => PRIVATE_LIST,
    'tools/list': () => PRIVATE_LIST,
    'prompts/list': () => ({ttlMs: LIST_TTL_MS, cacheScope: 'public'}),
    'resources/list': () => PRIVATE_LIST,
    'resources/templates/list': () => PRIVATE_LIST,
    'resources/read': (live) => (live ? LIVE_READ : PRIVATE_LIST)
};
