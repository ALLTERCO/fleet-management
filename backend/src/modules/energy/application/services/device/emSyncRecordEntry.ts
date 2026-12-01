// Value array stored as the device sent it; key list is a shared content reference

import {isDeviceFence} from '../../../../device-connection/application/services/deviceConnectionFence';
import {
    emSyncKeysetId,
    emSyncRecordKeyset,
    KEYSET_FIELD,
    parseJson,
    RECORD_FIELD,
    wireRecord
} from '../../utils/energyEmSyncRecordEntry.util';
import {parseEmSyncPeriod} from './emRecordRows';

import type {DeviceFence} from '@modules/device-connection/public/types/deviceConnection.types';
import type {
    EmSyncRecord,
    EmSyncRecordPush
} from '../../types/energyEmSyncRecordEntry.types';
import type {
    EmSyncRecordEntries,
    WireRecord
} from '../../types/energyEmSyncRecordEntryDevice.types';

export function encodeEmSyncRecordPush(
    push: EmSyncRecordPush
): EmSyncRecordEntries {
    const keyset = {
        id: emSyncKeysetId(push.keys),
        value: JSON.stringify(push.keys)
    };
    const entries = push.blocks.flatMap((block) => {
        const period = parseEmSyncPeriod(block.period);
        return block.values.map((values, j) => ({
            [RECORD_FIELD]: JSON.stringify(
                wireRecord(push, {ts: block.ts + j * period, period, values})
            ),
            [KEYSET_FIELD]: keyset.id
        }));
    });
    return {keyset, entries};
}

// null when the entry is not a valid record: it cannot be expanded.
export function decodeEmSyncRecordEntry(
    fields: Record<string, string>
): EmSyncRecord | null {
    const keyset = emSyncRecordKeyset(fields);
    const wire = parseWire(fields[RECORD_FIELD]);
    if (!keyset || !wire) return null;
    return {
        device: wire.d,
        ...(wire.o ? {organizationId: wire.o} : {}),
        channel: wire.c,
        ...(wire.ph ? {phases: wire.ph} : {}),
        keyset,
        ts: wire.ts,
        period: wire.p,
        values: wire.v,
        ...(wire.x ? {fence: fenceOf(wire.x)} : {})
    };
}

function parseWire(raw: string | undefined): WireRecord | null {
    if (typeof raw !== 'string') return null;
    const value = parseJson(raw);
    return isWireRecord(value) ? value : null;
}

function isWireRecord(value: unknown): value is WireRecord {
    if (typeof value !== 'object' || value === null) return false;
    const w = value as Partial<WireRecord>;
    return (
        Number.isSafeInteger(w.d) &&
        (w.d as number) > 0 &&
        Number.isSafeInteger(w.c) &&
        (w.c as number) >= 0 &&
        Number.isSafeInteger(w.ts) &&
        (w.ts as number) >= 0 &&
        Number.isSafeInteger(w.p) &&
        (w.p as number) > 0 &&
        Array.isArray(w.v) &&
        (w.ph === undefined ||
            (Array.isArray(w.ph) &&
                w.ph.every((p) => typeof p === 'string'))) &&
        (w.x === undefined ||
            (Array.isArray(w.x) &&
                w.x.length === 3 &&
                isDeviceFence(fenceOf(w.x))))
    );
}

function fenceOf(x: NonNullable<WireRecord['x']>): DeviceFence {
    return {id: x[0], epoch: x[1], leaseId: x[2]};
}
