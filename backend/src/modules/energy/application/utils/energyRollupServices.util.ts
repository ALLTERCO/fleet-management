import type {EmStatsBatch} from '../types/energyEmStatsQueue.types';
import type {EmSyncCursor} from '../types/energyEmSyncCoalescer.types';

function pick<T>(column: readonly T[], rows: readonly number[]): T[] {
    return rows.map((row) => column[row]);
}

function partOf(batch: EmStatsBatch, rows: readonly number[]): EmStatsBatch {
    return {
        p_device: pick(batch.p_device, rows),
        p_organization_id: batch.p_organization_id
            ? pick(batch.p_organization_id, rows)
            : undefined,
        p_tag: pick(batch.p_tag, rows),
        p_domain: pick(batch.p_domain, rows),
        p_phase: pick(batch.p_phase, rows),
        p_channel: pick(batch.p_channel, rows),
        p_ts: pick(batch.p_ts, rows),
        p_val: pick(batch.p_val, rows),
        ...(batch.p_period ? {p_period: pick(batch.p_period, rows)} : {}),
        ...(batch.p_source ? {p_source: batch.p_source} : {})
    };
}

// Whole devices per part in ascending order so a key never spans two writes
export function splitEmStatsBatch(
    batch: EmStatsBatch,
    maxRows: number
): EmStatsBatch[] {
    if (batch.p_ts.length <= maxRows) return [batch];
    const rowsByDevice = new Map<number, number[]>();
    batch.p_device.forEach((device, row) => {
        const rows = rowsByDevice.get(device);
        if (rows) rows.push(row);
        else rowsByDevice.set(device, [row]);
    });
    const devices = [...rowsByDevice.keys()].sort((a, b) => a - b);
    const parts: EmStatsBatch[] = [];
    let current: number[] = [];
    for (const device of devices) {
        const rows = rowsByDevice.get(device) ?? [];
        if (current.length > 0 && current.length + rows.length > maxRows) {
            parts.push(partOf(batch, current));
            current = [];
        }
        current.push(...rows);
    }
    if (current.length > 0) parts.push(partOf(batch, current));
    return parts;
}

// Bookmark moves only through stored records and device gaps, never a cursor's own claim
export function deviceGapColumns(cursors: readonly EmSyncCursor[]) {
    const gaps = cursors.flatMap((cursor) =>
        (cursor.gaps ?? []).map((gap) => ({...gap, cursor}))
    );
    return {
        p_gap_device: gaps.map((gap) => gap.cursor.device),
        p_gap_organization_id: gaps.map(
            (gap) => gap.cursor.organizationId ?? null
        ),
        p_gap_channel: gaps.map((gap) => gap.cursor.channel),
        p_gap_from: gaps.map((gap) => gap.from),
        p_gap_to: gaps.map((gap) => gap.to)
    };
}
