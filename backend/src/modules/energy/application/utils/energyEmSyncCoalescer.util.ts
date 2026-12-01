import type {
    EmSyncAtomicWriteBatch,
    EmSyncBlock,
    EmSyncCursor,
    EmSyncGap,
    EmSyncRows
} from '../types/energyEmSyncCoalescer.types';

const ROW_KEYS: ReadonlyArray<keyof EmSyncRows> = [
    'p_device',
    'p_tag',
    'p_domain',
    'p_phase',
    'p_channel',
    'p_ts',
    'p_val'
];

export function emptyRows(source: string): EmSyncRows {
    return {
        p_device: [],
        p_tag: [],
        p_domain: [],
        p_phase: [],
        p_channel: [],
        p_ts: [],
        p_val: [],
        p_source: source
    };
}

// Cut only between records: a record's rows share one ts and are never split
export function splitEmSyncBlock(
    block: EmSyncBlock,
    maxRows: number
): EmSyncBlock[] {
    const rowCount = block.rows.p_device.length;
    if (maxRows <= 0 || rowCount <= maxRows) return [block];

    const out: EmSyncBlock[] = [];
    let start = 0;
    while (start < rowCount) {
        let end = Math.min(start + maxRows, rowCount);
        const boundaryTs = block.rows.p_ts[end - 1];
        while (end < rowCount && block.rows.p_ts[end] === boundaryTs) end++;
        out.push(sliceBlock(block, start, end, end >= rowCount));
        start = end;
    }
    return out;
}

function sliceBlock(
    block: EmSyncBlock,
    start: number,
    end: number,
    isFinal: boolean
): EmSyncBlock {
    const rows = {
        p_device: block.rows.p_device.slice(start, end),
        p_tag: block.rows.p_tag.slice(start, end),
        p_domain: block.rows.p_domain.slice(start, end),
        p_phase: block.rows.p_phase.slice(start, end),
        p_channel: block.rows.p_channel.slice(start, end),
        p_ts: block.rows.p_ts.slice(start, end),
        p_val: block.rows.p_val.slice(start, end),
        ...(block.rows.p_period
            ? {p_period: block.rows.p_period.slice(start, end)}
            : {}),
        p_source: block.rows.p_source
    };
    const lastTs = rows.p_ts[rows.p_ts.length - 1] ?? block.cursor.created;
    if (isFinal) return {rows, cursor: block.cursor};
    return {rows, cursor: pieceCursor(block.cursor, lastTs)};
}

export function concatColumn<T>(columns: T[][]): T[] {
    return columns[0].concat(...columns.slice(1));
}

// An earlier piece claims only up to its last record, so it carries only the gaps inside
function pieceCursor(cursor: EmSyncCursor, created: number): EmSyncCursor {
    const piece: EmSyncCursor = {...cursor, created};
    if (cursor.gaps) {
        piece.gaps = cursor.gaps.filter((gap) => gap.to <= created);
    }
    return piece;
}

// One fence entry per device so a stale connection never takes a newer one's rows down
export function hasOtherLease(
    cursors: readonly EmSyncCursor[],
    next: EmSyncCursor
): boolean {
    return cursors.some(
        (cursor) =>
            cursor.device === next.device &&
            (cursor.fence?.leaseId !== next.fence?.leaseId ||
                cursor.organizationId !== next.organizationId)
    );
}

// One block per cursor, so a rejected batch is stored as per-channel gaps.
export function splitAtomicBatchByCursor(
    batch: EmSyncAtomicWriteBatch
): EmSyncBlock[] {
    return batch.cursors.map((cursor) => ({
        rows: channelRows(batch.rows, cursor),
        cursor
    }));
}

// One batch per (device, channel) in first-seen order, as if only that channel was read
export function splitAtomicBatchByKey(
    batch: EmSyncAtomicWriteBatch
): EmSyncAtomicWriteBatch[] {
    const parts = new Map<string, EmSyncAtomicWriteBatch>();
    batch.cursors.forEach((cursor, i) => {
        const key = `${cursor.device}:${cursor.channel}`;
        let part = parts.get(key);
        if (!part) {
            part = {
                rows: channelRows(batch.rows, cursor),
                cursors: [],
                orderingKeys: [key],
                sourceIds: []
            };
            parts.set(key, part);
        }
        part.cursors.push(cursor);
        part.sourceIds.push(batch.sourceIds[i]);
    });
    return [...parts.values()];
}

function channelRows(from: EmSyncRows, cursor: EmSyncCursor): EmSyncRows {
    const rows = emptyRows(from.p_source);
    for (let i = 0; i < from.p_ts.length; i++) {
        if (
            from.p_device[i] !== cursor.device ||
            from.p_channel[i] !== cursor.channel
        ) {
            continue;
        }
        for (const key of ROW_KEYS) {
            (rows[key] as unknown[]).push((from[key] as unknown[])[i]);
        }
        if (from.p_period) {
            rows.p_period ??= [];
            rows.p_period.push(from.p_period[i] ?? null);
        }
    }
    return rows;
}

export function cloneRows(rows: EmSyncRows): EmSyncRows {
    return {
        p_device: [...rows.p_device],
        p_tag: [...rows.p_tag],
        p_domain: [...rows.p_domain],
        p_phase: [...rows.p_phase],
        p_channel: [...rows.p_channel],
        p_ts: [...rows.p_ts],
        p_val: [...rows.p_val],
        ...(rows.p_period ? {p_period: [...rows.p_period]} : {}),
        p_source: rows.p_source
    };
}

export function appendRows(into: EmSyncRows, from: EmSyncRows): void {
    if (into.p_period || from.p_period) {
        into.p_period ??= Array<number | null>(into.p_ts.length).fill(null);
        for (let i = 0; i < from.p_ts.length; i++) {
            into.p_period.push(from.p_period?.[i] ?? null);
        }
    }
    for (const key of ROW_KEYS) {
        const target = into[key] as unknown[];
        for (const v of from[key] as unknown[]) target.push(v);
    }
}

export function isEmSyncBlock(value: unknown): value is EmSyncBlock {
    if (typeof value !== 'object' || value === null) return false;
    const b = value as Partial<EmSyncBlock>;
    const rows = b.rows;
    const cursor = b.cursor;
    if (!rows || !cursor) return false;
    const len = rows.p_device?.length;
    if (typeof len !== 'number') return false;
    for (const key of ROW_KEYS) {
        const arr = rows[key];
        if (!Array.isArray(arr) || arr.length !== len) return false;
    }
    return (
        typeof cursor.device === 'number' &&
        typeof cursor.channel === 'number' &&
        typeof cursor.created === 'number' &&
        (cursor.gaps === undefined || areValidGaps(cursor.gaps)) &&
        (cursor.origin === undefined || cursor.origin === 'push')
    );
}

function areValidGaps(gaps: unknown): boolean {
    return (
        Array.isArray(gaps) &&
        gaps.every(
            (gap: Partial<EmSyncGap> | null) =>
                Number.isSafeInteger(gap?.from) &&
                Number.isSafeInteger(gap?.to) &&
                (gap?.to as number) > (gap?.from as number)
        )
    );
}
