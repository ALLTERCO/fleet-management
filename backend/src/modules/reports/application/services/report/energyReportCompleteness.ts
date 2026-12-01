import {ENERGY_TABLE_TAGS} from '../../../../../platform/config/energy';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    DAY_MS,
    HOUR_MS,
    MINUTE_MS
} from '../../../../../platform/shared/utils/timeUnits';
import {
    ENERGY_LIMITS,
    type EnergyIncompleteRange,
    type EnergySyncStatusResponse
} from '../../../../../types/api/energy';
import {EnergyReportReadFacade} from '../../../../energy/public/facade/energy.reportRead.facade';

import type {
    EmIncompleteRange,
    EnergyRepository,
    RollupBacklogInScope
} from '../../../../energy/public/types/energy.reportRead.types';
import type {BoundedIncompleteRanges} from '../../../public/types/reports.coverage.types';

export type {BoundedIncompleteRanges};

export interface RollupScope {
    internalIds: readonly number[];
    from: Date;
    to: Date;
}

export interface RollupWaiter {
    waitForRollup(
        internalIds: readonly number[],
        from: Date,
        to: Date
    ): Promise<RollupBacklogInScope>;
}

export function energyReportCompletenessNote(
    status: EnergySyncStatusResponse,
    incomplete: readonly EnergyIncompleteRange[] = []
): string | null {
    if (status.complete && incomplete.length === 0) return null;
    const note =
        'Partial data: ' +
        `${status.devicesCatchingUp} devices syncing history; ` +
        `${status.rollupPendingBuckets} report buckets processing`;
    return incomplete.reduce(
        (text, r) =>
            `${text}; incomplete history ${r.device} channel ${r.channel} ` +
            `${r.from} to ${r.to}`,
        note
    );
}

const UNIT_MS: Readonly<Record<string, number>> = {
    minute: MINUTE_MS,
    hour: HOUR_MS,
    day: DAY_MS,
    week: 7 * DAY_MS
};

// Months vary in length, so a month bucket ends on the next calendar month start.
export function bucketEndMs(startMs: number, interval: string): number {
    const [count, rawUnit] = interval.split(' ');
    const unit = rawUnit.replace(/s$/, '');
    const n = Number(count);
    if (unit === 'month') {
        const start = new Date(startMs);
        return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + n, 1);
    }
    const unitMs = UNIT_MS[unit];
    if (!unitMs || !Number.isInteger(n)) {
        throw new Error(`unsupported bucket interval: ${interval}`);
    }
    return startMs + n * unitMs;
}

/** Gap bounds by the row device they make partial. */
export function exportGapIndex(
    gaps: readonly {device: number; from: Date; to: Date}[]
): Map<number, Array<{fromMs: number; toMs: number}>> {
    const index = new Map<number, Array<{fromMs: number; toMs: number}>>();
    for (const gap of gaps) {
        const list = index.get(gap.device) ?? [];
        list.push({fromMs: gap.from.getTime(), toMs: gap.to.getTime()});
        index.set(gap.device, list);
    }
    return index;
}

/** The CSV cell: a known gap is false; data without gap tracking is unknown, never true. */
export function exportRowCompleteness(
    index: ReadonlyMap<number, ReadonlyArray<{fromMs: number; toMs: number}>>,
    tracking: {untracked: ReadonlySet<number>},
    row: {device: number | null; startMs: number; endMs: number}
): 'true' | 'false' | 'unknown' {
    if (!exportBucketComplete(index, row)) return 'false';
    const untracked =
        row.device === null
            ? tracking.untracked.size > 0
            : tracking.untracked.has(row.device);
    return untracked ? 'unknown' : 'true';
}

// An aggregate row (device null) sums every device, so any device's gap makes it partial.
export function exportBucketComplete(
    index: ReadonlyMap<number, ReadonlyArray<{fromMs: number; toMs: number}>>,
    row: {device: number | null; startMs: number; endMs: number}
): boolean {
    const lists =
        row.device === null
            ? [...index.values()]
            : [index.get(row.device) ?? []];
    return !lists.some((list) =>
        list.some((gap) => gap.fromMs < row.endMs && gap.toMs > row.startMs)
    );
}

export function noIncompleteRanges(): BoundedIncompleteRanges {
    return {incompleteRanges: [], incompleteRangeCount: 0};
}

// The cap bounds every response; the count still says when more exist.
export function boundIncompleteRanges(
    ranges: readonly EnergyIncompleteRange[],
    count: number = ranges.length
): BoundedIncompleteRanges {
    return {
        incompleteRanges: ranges.slice(0, ENERGY_LIMITS.maxIncompleteRanges),
        incompleteRangeCount: count
    };
}

// The tags the counter check compares (fn_em_counter_fields, migration 20175).
const COUNTER_CHECK_TAGS = ['total_act_energy', 'total_act_ret_energy'];

/** True when the tag rule cannot drop a range, so the database count is exact. */
export function tagRuleKeepsAll(tags: readonly string[]): boolean {
    return (
        readsEmTag(tags) &&
        COUNTER_CHECK_TAGS.every((tag) => tags.includes(tag))
    );
}

/** True when a tag is stored with the EM meter's records. */
export function readsEmTag(tags: readonly string[]): boolean {
    return tags.some((tag) => ENERGY_TABLE_TAGS.has(tag));
}

type OpenRangeReader = Pick<EnergyRepository, 'queryEmIncompleteRanges'>;

/** One capped read for a caller that keeps every range: the list and the exact count. */
export function readOpenRangePage(
    repo: OpenRangeReader,
    read: {ids: readonly number[]; from: Date; to: Date}
) {
    return repo.queryEmIncompleteRanges(
        read.ids,
        read.from,
        read.to,
        ENERGY_LIMITS.maxIncompleteRanges
    );
}

// A page limit would run before the caller's own filters, so the whole set is read once.
export async function readOpenRangesToFilter(
    repo: OpenRangeReader,
    read: {ids: readonly number[]; from: Date; to: Date}
): Promise<EmIncompleteRange[]> {
    return (
        await repo.queryEmIncompleteRanges(read.ids, read.from, read.to, null)
    ).ranges;
}

// A missing record lacks every EM field of its minutes; a counter check names one tag.
export function rangeMatchesTags(
    range: Pick<EmIncompleteRange, 'kind' | 'tag'>,
    tags: readonly string[]
): boolean {
    return range.kind === 'missing_records'
        ? readsEmTag(tags)
        : tags.includes(range.tag);
}

/**
 * Public ranges for the devices and channels a report or quote covers. A
 * range on a point the caller does not read cannot make its result partial.
 */
export function publicIncompleteRanges(
    ranges: readonly EmIncompleteRange[],
    idMap: Readonly<Record<number, string>>,
    includePoint?: (device: string, channel: number) => boolean
): EnergyIncompleteRange[] {
    return ranges.flatMap((r) => {
        const device = idMap[r.device];
        if (device === undefined) return [];
        if (includePoint && !includePoint(device, r.channel)) return [];
        return [
            {
                device,
                channel: r.channel,
                kind: r.kind,
                tag: r.tag,
                from: r.from.toISOString(),
                to: r.to.toISOString(),
                expectedWh: r.expectedWh,
                storedWh: r.storedWh
            }
        ];
    });
}

// A range the check found incomplete does not fill by waiting, so a strict
// report names it at once.
export function requireNoIncompleteRanges(
    ranges: readonly EnergyIncompleteRange[]
): void {
    if (ranges.length === 0) return;
    throw RpcError.Domain('EnergyHistoryIncomplete', {
        details: {incompleteRanges: [...ranges]}
    });
}

// Held and abandoned work never finishes on its own, so a strict report says
// so at once instead of waiting for it.
export async function requireCompleteRollup(
    repo: RollupWaiter,
    scope: RollupScope,
    backlog: RollupBacklogInScope,
    energyRead: EnergyReportReadFacade
): Promise<void> {
    const settled =
        backlog.ready > 0 && !energyRead.hasBlockedRollup(backlog)
            ? await repo.waitForRollup(scope.internalIds, scope.from, scope.to)
            : backlog;
    if (!energyRead.hasBlockedRollup(settled)) return;
    throw RpcError.Domain('EnergyHistoryIncomplete', {
        details: {held: settled.held, abandoned: settled.abandoned}
    });
}
