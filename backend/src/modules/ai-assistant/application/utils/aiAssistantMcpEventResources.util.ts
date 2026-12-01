import {createHmac} from 'node:crypto';

export const MCP_EVENT_RESOURCE = {
    uri: 'fm://events',
    name: 'Fleet event history',
    description:
        'Retained job and observed device events visible to the current credential.',
    mimeType: 'application/json'
};

export const MCP_EVENT_TEMPLATE = {
    uriTemplate: 'fm://events{?deviceId,groupId,jobId,cursor}',
    name: 'Filtered Fleet event history',
    description:
        'Filter by device, group, or job and follow the returned cursor. Retention gaps are explicit.',
    mimeType: 'application/json'
};

/** Whether a URI names the event history rather than a document. */
export function isMcpEventUri(uri: string): boolean {
    return uri.startsWith(MCP_EVENT_RESOURCE.uri);
}

export const PAGE_SIZE = 50;

export const CURSOR_TTL_MS = 24 * 60 * 60 * 1000;

export const MAX_URI_LENGTH = 4096;

export const MAX_CONTENT_BYTES = 256 * 1024;

export function signature(encoded: string, secret: string): string {
    return createHmac('sha256', secret)
        .update(`mcp-event-feed-v1:${encoded}`)
        .digest('base64url');
}
