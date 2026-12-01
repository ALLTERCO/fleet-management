import {McpError} from '../types/aiAssistantMcp.error';

export function invalidListInput(message: string): never {
    throw new McpError('invalid_params', message, {
        tool: 'list_operation_coverage'
    });
}

export function coverageUnavailable(message: string): never {
    throw new McpError('operation_unavailable', message, {
        tool: 'list_operation_coverage'
    });
}

export function decodeCursor(cursor: string | undefined, key: string): number {
    if (cursor === undefined) return 0;
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) {
        return invalidListInput('Invalid or stale operation coverage cursor');
    }
    let value: unknown;
    try {
        const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
        if (Buffer.from(decoded).toString('base64url') !== cursor) {
            return invalidListInput(
                'Invalid or stale operation coverage cursor'
            );
        }
        value = JSON.parse(decoded);
    } catch {
        return invalidListInput('Invalid or stale operation coverage cursor');
    }
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some(
            (name) => name !== 'key' && name !== 'offset'
        ) ||
        (value as {key?: unknown}).key !== key ||
        typeof (value as {offset?: unknown}).offset !== 'number' ||
        !Number.isInteger((value as {offset: number}).offset) ||
        !Number.isSafeInteger((value as {offset: number}).offset) ||
        (value as {offset: number}).offset < 1
    ) {
        return invalidListInput('Invalid or stale operation coverage cursor');
    }
    return Number((value as {offset: number}).offset);
}
