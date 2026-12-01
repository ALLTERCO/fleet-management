import {parseDeviceFrame} from '@platform/shared/utils/escapeUnsafeText';

import type {SanitizedStatusShape} from '../types/WaitingRoom/types';

export function parseInitFrame(rawData: Buffer): {
    value: unknown;
    sanitized: boolean;
} {
    const frame = parseDeviceFrame(rawData.toString('utf8'));
    return frame.ok
        ? {value: frame.value, sanitized: frame.sanitized}
        : {value: {}, sanitized: false};
}

export function recordValue(
    source: unknown,
    key: string
): Record<string, unknown> | undefined {
    if (!isRecord(source)) return undefined;
    const value = source[key];
    return isRecord(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function hasStatusFields(status: SanitizedStatusShape): boolean {
    return Object.keys(status).length > 0;
}
