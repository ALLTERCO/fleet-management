import {McpError} from '../types/aiAssistantMcp.error';

export function decodeCursor(cursor: string): number {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8').trim();
    // Number('') is 0, so an empty-decoding cursor is rejected or it loops on page one forever
    if (!decoded) {
        throw new McpError('invalid_params', 'malformed read cursor', {
            tool: 'fm_read'
        });
    }
    const n = Number(decoded);
    if (!Number.isInteger(n) || n < 0) {
        throw new McpError('invalid_params', 'malformed read cursor', {
            tool: 'fm_read'
        });
    }
    return n;
}
