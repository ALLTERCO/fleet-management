import type {
    EmSyncCandidate,
    EmSyncCatchupBrake,
    EmSyncChannelOutcome,
    EmSyncHeld,
    EmSyncHoldReason
} from '../types/energyEmSyncScheduler.types';
import type {
    EmSyncCapacityEstimate,
    EmSyncPageCost
} from '../types/energyEmSyncSchedulerDevice.types';

// Pure scheduling policy, no imports (avoids config cycle); lane armed from last outcome

// Healthy live-edge devices wait the gentle cadence plus a bounded spread
const EM_SYNC_JITTER_WINDOW_S = 60;

export function emSyncJitterSeconds(random = Math.random): number {
    return Math.floor(random() * EM_SYNC_JITTER_WINDOW_S);
}

export function emSyncLiveCadenceMaxSeconds(gentleS: number): number {
    // Random window is exclusive (0..59), so gentle + 60 is a safe integer upper bound
    return Math.max(0, gentleS) + EM_SYNC_JITTER_WINDOW_S;
}

// Exponent cap keeps the shift finite; the min() below would clamp anyway.
const MAX_BACKOFF_SHIFT = 30;

export function backoffDelayS(input: {
    failures: number;
    baseS: number;
    maxS: number;
}): number {
    const shift = Math.min(input.failures, MAX_BACKOFF_SHIFT);
    return Math.min(input.baseS * 2 ** shift, input.maxS);
}

/** Fold channel outcomes: history pull wins, then waiting; a broken sibling must not demote */
export function resolveDeviceOutcome(
    outcomes: ReadonlyArray<EmSyncChannelOutcome>
): EmSyncChannelOutcome {
    if (outcomes.length === 0) return 'failed';
    if (outcomes.includes('advanced')) return 'advanced';
    if (outcomes.includes('deferred')) return 'deferred';
    if (outcomes.includes('failed')) return 'failed';
    if (outcomes.includes('no_data')) return 'no_data';
    return 'at_edge';
}

const noneHeld = (): Record<EmSyncHoldReason, number> => ({
    slots_full: 0,
    channels_full: 0,
    reserved_for_catchup: 0,
    catchup_reserve_full: 0,
    tenant_cap: 0,
    brake_limit: 0,
    pool_waiting: 0,
    pool_hot: 0,
    buffer_paused: 0
});

export const noHeldDevices = (): EmSyncHeld => ({
    live: noneHeld(),
    catchup: noneHeld()
});

export const EM_SYNC_BRAKE_OFF: EmSyncCatchupBrake = {
    limit: Number.POSITIVE_INFINITY,
    cutAtS: Number.NEGATIVE_INFINITY,
    hot: false
};

// One halving per p95 window (WINDOW_MS in liveWriteLatency.ts), so samples from before a cut never cut again.
export const BRAKE_CUT_INTERVAL_S = 30;

// Recovery starts only under 80% of the target, so a p95 near it holds still.
export const BRAKE_CALM_FRACTION = 0.8;

/** AIMD on catch-up passes from live p95: above target halve, under 80% add one, else hold */
export function nextCatchupBrake(input: {
    brake: EmSyncCatchupBrake;
    maxPasses: number;
    activePasses: number;
    p95: ReadonlyArray<{ms: number | undefined; targetMs: number}>;
    nowS: number;
}): EmSyncCatchupBrake {
    const {brake} = input;
    const hot = input.p95.some((s) => s.ms !== undefined && s.ms > s.targetMs);
    if (hot) {
        if (input.nowS - brake.cutAtS < BRAKE_CUT_INTERVAL_S) {
            return {...brake, hot};
        }
        return {
            limit: Math.floor(Math.min(brake.limit, input.activePasses) / 2),
            cutAtS: input.nowS,
            hot
        };
    }
    const calm = input.p95.every(
        (s) => s.ms === undefined || s.ms < s.targetMs * BRAKE_CALM_FRACTION
    );
    if (!calm) return {...brake, hot};
    return {...brake, limit: Math.min(input.maxPasses, brake.limit + 1), hot};
}

/** Restart recovery: drainer must first exceed live arrival; only the surplus cuts backlog */
export function estimateEmSyncCapacity(input: {
    devices: number;
    channelsPerDevice: number;
    cadenceSeconds: number;
    drainEntriesPerSecond: number;
    backlogEntries: number;
}): EmSyncCapacityEstimate {
    const cadence = Math.max(1, input.cadenceSeconds);
    const liveEntriesPerSecond =
        (Math.max(0, input.devices) * Math.max(0, input.channelsPerDevice)) /
        cadence;
    const recoveryEntriesPerSecond =
        input.drainEntriesPerSecond - liveEntriesPerSecond;
    const sustainable = recoveryEntriesPerSecond > 0;
    return {
        liveEntriesPerSecond,
        recoveryEntriesPerSecond,
        recoverySeconds: sustainable
            ? Math.max(0, input.backlogEntries) / recoveryEntriesPerSecond
            : Number.POSITIVE_INFINITY,
        sustainable
    };
}

export const byWait = (a: EmSyncCandidate, b: EmSyncCandidate): number =>
    a.nextEligibleTs - b.nextEligibleTs || a.seq - b.seq;

export const byDeletion = (a: EmSyncCandidate, b: EmSyncCandidate): number =>
    a.deleteAtS - b.deleteAtS || byWait(a, b);

// A tenant at its cap goes behind other tenants' catch-up, using only unwanted slots
export function tenantCapFirst(
    queue: ReadonlyArray<EmSyncCandidate>,
    active: ReadonlyMap<string, number>,
    cap: number
): {queue: EmSyncCandidate[]; within: number} {
    const used = new Map(active);
    const within: EmSyncCandidate[] = [];
    const over: EmSyncCandidate[] = [];
    for (const c of queue) {
        const n = used.get(c.tenant) ?? 0;
        used.set(c.tenant, n + 1);
        (n < cap ? within : over).push(c);
    }
    return {queue: [...within, ...over], within: within.length};
}

// Catch-up slots still owed: live queue suspends, hot pool halves, keep-pace floor exempt
export function reservedNow(input: {
    reservedCatchupSlots: number;
    poolWaiting: boolean;
    poolHot: boolean;
}): number {
    if (input.poolWaiting) return 0;
    if (input.poolHot) return Math.floor(input.reservedCatchupSlots / 2);
    return input.reservedCatchupSlots;
}

// Measured in a load test, used until a meter's first page is measured.
const EM_SYNC_DEFAULT_PAGE_S = 2.1;

const EM_SYNC_DEFAULT_RECORDS_PER_PAGE = 13.8;

// A meter deletes one 1-minute record per minute at its edge.
const METER_RECORD_S = 60;

// Covers the tick a yielded pass waits before its next page.
const FLOOR_MARGIN = 2;

/** Passes needed to pull as fast as urgent meters delete; demand over reserve loses history */
export function keepPaceFloor(
    urgent: Iterable<EmSyncPageCost>,
    reserve: number
): {demand: number; passes: number; shortfall: number} {
    let perPass = 0;
    for (const m of urgent) {
        perPass +=
            (m.pageS ?? EM_SYNC_DEFAULT_PAGE_S) /
            (METER_RECORD_S *
                (m.recordsPerPage ?? EM_SYNC_DEFAULT_RECORDS_PER_PAGE));
    }
    const demand = Math.ceil(FLOOR_MARGIN * perPass);
    return {
        demand,
        passes: Math.min(demand, reserve),
        shortfall: Math.max(0, demand - reserve)
    };
}

// Catch-up devices at the head of the queue whose meter deletes before `beforeS`.
export function leadingUrgent(
    queue: ReadonlyArray<EmSyncCandidate>,
    beforeS: number | undefined
): number {
    if (beforeS === undefined) return 0;
    const n = queue.findIndex((c) => c.deleteAtS >= beforeS);
    return n === -1 ? queue.length : n;
}

// Take from the head while budgets allow, stopping at the first misfit to keep order
export function takeHead(input: {
    queue: ReadonlyArray<EmSyncCandidate>;
    offset: number;
    limit: number;
    channelBudget: number;
}): {taken: EmSyncCandidate[]; channelsUsed: number; blocked: boolean} {
    const taken: EmSyncCandidate[] = [];
    let channelsUsed = 0;
    for (let i = input.offset; i < input.queue.length; i++) {
        if (taken.length >= input.limit) break;
        const next = input.queue[i];
        if (channelsUsed + next.channels > input.channelBudget) {
            return {taken, channelsUsed, blocked: true};
        }
        taken.push(next);
        channelsUsed += next.channels;
    }
    return {taken, channelsUsed, blocked: false};
}
