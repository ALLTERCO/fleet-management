import type {DbCaller} from '../../public/types/energy.statsRow.types';
import type {
    EmIncompleteRange,
    RollupBacklogInScope
} from '../types/energyRepository.types';
import type {EmIncompleteRangeRow} from '../types/energyRepositoryRepositories.types';

export function toIncompleteRange(
    row: EmIncompleteRangeRow
): EmIncompleteRange {
    return {
        device: row.device,
        channel: row.channel,
        kind: row.kind,
        tag: row.tag,
        from: new Date(row.range_from),
        to: new Date(row.range_to),
        expectedWh: row.expected_wh,
        storedWh: row.stored_wh
    };
}

// A row without its count means the old three-argument form answered, which has no limit.
export function totalCountOf(rows: readonly EmIncompleteRangeRow[]): number {
    if (rows.length === 0) return 0;
    const count = Number(rows[0].total_count);
    if (!Number.isInteger(count) || count < rows.length) {
        throw Object.assign(new Error('EM_INCOMPLETE_RANGES_NO_COUNT'), {
            code: 'EM_INCOMPLETE_RANGES_NO_COUNT'
        });
    }
    return count;
}

export function hasBlockedRollup(backlog: RollupBacklogInScope): boolean {
    return (
        Object.keys(backlog.held).length > 0 ||
        Object.keys(backlog.abandoned).length > 0
    );
}

// Work a reader must wait for or report; scheduled work is not pending.
export function rollupBacklogTotal(backlog: RollupBacklogInScope): number {
    const sum = (counts: Readonly<Record<string, number>>) =>
        Object.values(counts).reduce((total, count) => total + count, 0);
    return backlog.ready + sum(backlog.held) + sum(backlog.abandoned);
}

function invalidBacklog(): Error {
    return Object.assign(new Error('EM_ROLLUP_INVALID_PENDING'), {
        code: 'EM_ROLLUP_INVALID_PENDING'
    });
}

function backlogCount(value: unknown): number {
    const count =
        typeof value === 'number' ||
        (typeof value === 'string' && value.trim() !== '')
            ? Number(value)
            : Number.NaN;
    if (!Number.isSafeInteger(count) || count < 0) throw invalidBacklog();
    return count;
}

function backlogReason(value: unknown): string {
    if (typeof value !== 'string' || value === '') throw invalidBacklog();
    return value;
}

export function parseRollupBacklog(
    rows: unknown[] | undefined
): RollupBacklogInScope {
    if (!Array.isArray(rows)) throw invalidBacklog();
    let ready = 0;
    let scheduled = 0;
    const held: Record<string, number> = {};
    const abandoned: Record<string, number> = {};
    for (const row of rows) {
        if (!row || typeof row !== 'object') throw invalidBacklog();
        const {state, reason, buckets} = row as Record<string, unknown>;
        const count = backlogCount(buckets);
        if (state === 'ready') ready += count;
        else if (state === 'scheduled') scheduled += count;
        else if (state === 'held') held[backlogReason(reason)] = count;
        else if (state === 'abandoned')
            abandoned[backlogReason(reason)] = count;
        else throw invalidBacklog();
    }
    return {ready, scheduled, held, abandoned};
}

/** One read in its own short transaction, so the raised limits end with it. */
export function reportMemoryDbCaller(
    inTransaction: <T>(fn: (txId: number) => Promise<T>) => Promise<T>,
    call: (
        method: string,
        params: Record<string, unknown>,
        txId: number
    ) => Promise<{rows: unknown[]} | null | undefined>,
    workMemMb: number,
    statementTimeoutMs?: number
): DbCaller {
    return (method, params) =>
        inTransaction(async (txId) => {
            await call(
                'device_em.fn_set_report_work_mem',
                {p_mb: workMemMb},
                txId
            );
            if (statementTimeoutMs !== undefined) {
                await call(
                    'device_em.fn_set_report_statement_timeout',
                    {p_ms: statementTimeoutMs},
                    txId
                );
            }
            return call(method, params, txId);
        });
}
