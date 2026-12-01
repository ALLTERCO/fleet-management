import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {EmDataBlock} from '../types/energyEmRecordRows.types';
import type {
    EmSyncBlock,
    EmSyncGap
} from '../types/energyEmSyncCoalescer.types';
import type {EmSyncPage} from '../types/energyEmSyncPullAdmission.types';
import type {EmSyncChannelOutcome} from '../types/energyEmSyncScheduler.types';
import type {
    EmSyncPassDeps,
    EmSyncPullYieldReason
} from '../types/energyShellyEmHandler.types';
import type {
    EmHoleBackoff,
    EmSyncPassState,
    PulledPage
} from '../types/energyShellyEmHandlerServices.types';

const EM_SYNC_FUTURE_TOLERANCE_S = 5 * 60;

// A device clock earlier than 2020-01-01 was never set.
export const EM_RECORD_TS_FLOOR_S = 1_577_836_800;

const HOLE_RETRY_BASE_MS = 60_000;

const HOLE_RETRY_MAX_MS = 6 * 60 * 60 * 1000;

// A meter error is no proof the time is gone: the hole is tried again later, doubling the wait.
export function nextHoleBackoff(
    previous: EmHoleBackoff | undefined,
    nowMs: number
): EmHoleBackoff {
    const failures = (previous?.failures ?? 0) + 1;
    const waitMs = Math.min(
        HOLE_RETRY_MAX_MS,
        HOLE_RETRY_BASE_MS * 2 ** (failures - 1)
    );
    return {failures, retryAtMs: nowMs + waitMs};
}

// GetRecords pages, at most, for one channel's list of held time.
export const METER_RECORDS_MAX_PAGES = 20;

// The meter's newest record must be this close to Fleet time before its list may mark anything gone.
export const METER_CLOCK_SKEW_MAX_S = 15 * 60;

export const METER_RECORDS_WARN_MS = 60 * 60 * 1000;

export function emHoleKey(
    device: number,
    channel: number,
    from: number
): string {
    return `${device}:${channel}:${from}`;
}

export const EM_SYNC_DELETION_WINDOWS_S = {
    '1h': 3600,
    '1d': 86_400,
    '7d': 604_800
} as const;

// A pass that reached the edge goes back to the live lane, so fresh gap fill never waits behind the backlog.
export function emSyncPassOutcome(input: {
    lastGood: number;
    cursor: number;
    nowS: number;
    caughtUpSlackS: number;
}): EmSyncChannelOutcome {
    return input.lastGood > input.cursor &&
        input.lastGood < input.nowS - input.caughtUpSlackS
        ? 'advanced'
        : 'at_edge';
}

export function isEmPullDue(input: {
    cursor: number;
    nowS: number;
    graceS: number;
    forced: boolean;
}): boolean {
    return input.forced || input.nowS - input.cursor > input.graceS;
}

export function recordBlockEnd(block: EmDataBlock): number | null {
    const period = Number(block.period);
    if (!Number.isInteger(period) || period <= 0) return null;
    if (!Array.isArray(block.values) || !Number.isSafeInteger(block.ts)) {
        return null;
    }
    return block.ts + period * block.values.length;
}

export function isRecordBlockArray(data: unknown): data is EmDataBlock[] {
    return (
        Array.isArray(data) &&
        data.every(
            (block) =>
                typeof block === 'object' &&
                block !== null &&
                typeof (block as EmDataBlock).ts === 'number' &&
                Array.isArray((block as EmDataBlock).values)
        )
    );
}

// Without a next_record_ts chunk pointer an answer covers the whole requested hole
export function pullClaimEnd(input: {
    nextDate: number;
    nextTs: number | undefined;
    endTs: number | undefined;
}): number {
    if (input.endTs === undefined) return input.nextDate;
    const chunked =
        typeof input.nextTs === 'number' &&
        input.nextTs > 0 &&
        input.nextTs < input.endTs;
    return chunked ? Math.min(input.nextDate, input.endTs) : input.endTs;
}

export function recordComponentOf(method: string, channel: number): string {
    return `${method.split('.')[0]}:${channel}`;
}

export function recordKeyCacheKey(
    device: LiveDevice,
    component: string
): string {
    const info = (device.info ?? {}) as {fw_id?: unknown; ver?: unknown};
    return `${device.shellyID}|${String(info.fw_id ?? info.ver ?? '')}|${component}`;
}

export function recordCount(blocks: readonly EmDataBlock[]): number {
    return blocks.reduce((sum, block) => sum + block.values.length, 0);
}

export function isEmSyncCursorPlausible(cursor: number, nowS: number): boolean {
    return (
        Number.isFinite(cursor) && cursor <= nowS + EM_SYNC_FUTURE_TOLERANCE_S
    );
}

export function emSyncAcceptedLagSeconds(input: {
    previousLagSeconds: number;
    cursor: number;
    nowS: number;
}): number {
    if (!isEmSyncCursorPlausible(input.cursor, input.nowS)) {
        return input.previousLagSeconds;
    }
    return Math.max(0, Math.floor(input.nowS) - input.cursor);
}

// Channels inside the 1-day deletion warning keep their catch-up under every brake.
export const CATCHUP_FLOOR_S = EM_SYNC_DELETION_WINDOWS_S['1d'];

// A new page weighs 1/5, so a meter's cost follows its last few pages.
const PAGE_COST_WEIGHT = 0.2;

export function movingAverage(prev: number | undefined, next: number): number {
    return prev === undefined ? next : prev + PAGE_COST_WEIGHT * (next - prev);
}

// Empty allowlist means every device; non-empty scopes catch-up to those devices
export function isCatchupAllowed(input: {
    allowed: ReadonlySet<number>;
    deviceId: number;
}): boolean {
    return input.allowed.size === 0 || input.allowed.has(input.deviceId);
}

export function seedMissingEmSyncCursors(input: {
    cursors: Map<number, number>;
    channels: readonly number[];
    seededAt: number;
}): number[] {
    const missing = input.channels.filter(
        (channel) => !input.cursors.has(channel)
    );
    for (const channel of missing) input.cursors.set(channel, input.seededAt);
    return missing;
}

// Time each stored energy record covers, sorted, one span per record.
export function energyRecordSpans(rows: EmSyncBlock['rows']): EmSyncGap[] {
    const spans = new Map<number, number>();
    rows.p_tag.forEach((tag, i) => {
        const period = rows.p_period?.[i];
        if (tag !== 'total_act_energy' || typeof period !== 'number') return;
        spans.set(rows.p_ts[i], rows.p_ts[i] + period);
    });
    return [...spans]
        .map(([from, to]) => ({from, to}))
        .sort((a, b) => a.from - b.from);
}

// Between pages yield to DB work, slow live writes and push buffer; first page always runs
function pullYieldReason(
    deps: EmSyncPassDeps,
    runOpen: boolean
): EmSyncPullYieldReason | null {
    if (!runOpen) {
        const p = deps.poolPressure();
        if (p.waitingCount > 0 || p.usage > deps.pausePct) return 'pool';
        if (deps.latencyHot?.()) return 'latency';
    }
    return deps.bufferPause?.() ?? null;
}

export const freePage: EmSyncPage = {
    hold() {},
    passOn: () => null,
    release() {}
};

// Page keeps its fetch room while the batch grows, so a pass jumps at most batchPages-1
export function passOn(
    deps: EmSyncPassDeps,
    state: EmSyncPassState,
    page: PulledPage
): EmSyncPage | null {
    if (!deps.passOn || state.passedOn >= (deps.batchPages ?? 1) - 1) {
        page.place.hold(page.bytes);
        return null;
    }
    const next = deps.passOn(page.place, page.bytes, page.step.nextCursor);
    if (next) state.passedOn++;
    return next;
}

// The first page always runs; later ones give way to waiting work.
export function yieldBeforePage(
    deps: EmSyncPassDeps,
    state: EmSyncPassState
): boolean {
    const reason =
        state.iters > 0 ? pullYieldReason(deps, state.held.length > 0) : null;
    if (reason) deps.onYield?.(reason);
    return reason !== null;
}
