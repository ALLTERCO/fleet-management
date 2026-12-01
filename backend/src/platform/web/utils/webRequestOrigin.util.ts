import type {IncomingMessage} from 'node:http';

/** Methods that cannot change state, so they need no proof of origin. */
export function isSafeMethod(method: string): boolean {
    return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

export type OriginRequest = Pick<IncomingMessage, 'headers' | 'socket'>;

export function firstValue(
    value: string | string[] | undefined
): string | undefined {
    const raw = Array.isArray(value) ? value[0] : value;
    return raw?.split(',').at(0)?.trim() || undefined;
}

export function normalizedOrigin(value: string): string {
    try {
        return new URL(value).origin;
    } catch {
        return value;
    }
}
