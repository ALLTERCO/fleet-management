import {createHash} from 'node:crypto';

import type {EmSyncRecordPush} from '../types/energyEmSyncRecordEntry.types';
import type {WireRecord} from '../types/energyEmSyncRecordEntryDevice.types';

export const RECORD_FIELD = 'record';

export const KEYSET_FIELD = 'keyset';

// 96 bits of SHA-256: a collision among a fleet's few key lists is not a risk.
const KEYSET_ID_HEX = 24;

export function emSyncKeysetId(keys: readonly string[]): string {
    return createHash('sha256')
        .update(JSON.stringify(keys))
        .digest('hex')
        .slice(0, KEYSET_ID_HEX);
}

export function wireRecord(
    push: EmSyncRecordPush,
    record: {ts: number; period: number; values: number[]}
): WireRecord {
    return {
        d: push.device,
        o: push.organizationId,
        c: push.channel,
        ...(push.phases ? {ph: push.phases} : {}),
        ts: record.ts,
        p: record.period,
        v: record.values,
        ...(push.fence
            ? {x: [push.fence.id, push.fence.epoch, push.fence.leaseId]}
            : {})
    };
}

export function isEmSyncRecordEntry(fields: Record<string, string>): boolean {
    return typeof fields[RECORD_FIELD] === 'string';
}

export function emSyncRecordKeyset(
    fields: Record<string, string>
): string | null {
    const id = fields[KEYSET_FIELD];
    return typeof id === 'string' && id.length > 0 ? id : null;
}

// Invalid JSON parses to undefined, which no shape check accepts.
export function parseJson(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        return undefined;
    }
}

// A key list read back from the shared hash; null when it is not one.
export function parseEmSyncKeyset(raw: string | null): string[] | null {
    if (raw === null) return null;
    const value = parseJson(raw);
    return Array.isArray(value) && value.every((k) => typeof k === 'string')
        ? value
        : null;
}
