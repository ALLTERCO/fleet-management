import {DeviceConnectionFenceFacade} from '@modules/device-connection/public/facade/deviceConnection.fence.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {
    EM_DEVICE_HISTORY_SECONDS,
    EM_SYNC_CURRENT_LAG_SECONDS,
    EM_SYNC_DOWNLOAD_STALE_SECONDS
} from '@platform/config/energy';
import {envInt} from '@platform/config/envReader';
import {
    callMethod,
    getQueryPoolPressure
} from '@platform/database/PostgresProvider';
import {
    incrementCounter,
    incrementLabeledCounter,
    setGauge,
    setLabeledGauge
} from '@platform/observability/Observability';
import {recordEmSyncPushDelay} from '@platform/observability/services/emSyncPushMetrics';
import {
    EmSyncPullPass,
    observeEmMeterCheck,
    observeEmSyncQueue
} from '@platform/observability/services/emSyncStepMetrics';
import {liveWriteP95} from '@platform/observability/services/liveWriteLatency';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    emSyncDownloads,
    reservation
} from '@platform/redis/services/redisServices.service';
import {fireAndForget} from '@platform/shared/services/fireAndForget';
import {StuckMonitor} from '@platform/shared/services/inFlightStuck';
import {
    IntervalSummary,
    type IntervalSummaryLine
} from '@platform/shared/services/intervalSummary';
import {getLogger} from '@platform/shared/services/logging/logger';
import {tenantOfScope} from '@platform/shared/services/logScope';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {StageTimer} from '@platform/shared/services/stageTimer';

import {METRIC} from '../types/energyMetrics.types';
import {
    hasStoredFields,
    measurementFields
} from '../utils/energyEmRecordRows.util';
import {joinEmSyncPages} from '../utils/energyEmSyncCoalescerDevice.util';
import {
    EM_SYNC_BRAKE_OFF,
    emSyncJitterSeconds,
    emSyncLiveCadenceMaxSeconds,
    keepPaceFloor,
    nextCatchupBrake,
    noHeldDevices,
    resolveDeviceOutcome
} from '../utils/energyEmSyncScheduler.util';
import {keepPaceFloorCapacity} from '../utils/energyEmSyncSchedulerCapacity.util';
import {
    armEmSync,
    nextSlotLimit
} from '../utils/energyEmSyncSchedulerDevice.util';
import {
    CATCHUP_FLOOR_S,
    EM_SYNC_DELETION_WINDOWS_S,
    emHoleKey,
    emSyncAcceptedLagSeconds,
    emSyncPassOutcome,
    isCatchupAllowed,
    isEmPullDue,
    isEmSyncCursorPlausible,
    isRecordBlockArray,
    METER_CLOCK_SKEW_MAX_S,
    METER_RECORDS_WARN_MS,
    movingAverage,
    nextHoleBackoff,
    passOn,
    pullClaimEnd,
    recordBlockEnd,
    recordComponentOf,
    recordCount,
    recordKeyCacheKey,
    seedMissingEmSyncCursors,
    yieldBeforePage
} from '../utils/energyShellyEmHandler.util';
import {
    day0,
    deviceGapsInPull,
    emSyncLagSnapshot,
    emSyncPassDecision,
    holdPage,
    readMeterRecordList,
    reservePlace,
    storeHeld,
    usableRecordBlocks
} from '../utils/energyShellyEmHandlerServices.util';
import {detectSyncProfile} from '../utils/energyShellyEmHandlerServices2.util';
import {pickDueEmSyncDevices} from '../workers/device/emSyncScheduler';
import {EmRecordRows, parseEmSyncPeriod} from './device/emRecordRows';
import {EmSyncPullAdmissionService} from './device/emSyncPullAdmission';
import {EmSyncPullWriter} from './device/emSyncPullWriter';
import {EmSyncStream, emSyncPullPauseReason} from './device/emSyncStream';

import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {EmSyncDownload, Reservation} from '@platform/redis/ports';
import type {ShellyMessageIncoming} from '@platform/rpc/types';
import type {
    EmDataBlock,
    MeasurementField
} from '../types/energyEmRecordRows.types';
import type {
    EmSyncBlock,
    EmSyncCursor,
    EmSyncGap
} from '../types/energyEmSyncCoalescer.types';
import type {EmSyncPage} from '../types/energyEmSyncPullAdmission.types';
import type {EmSyncRecordPush} from '../types/energyEmSyncRecordEntry.types';
import type {
    EmSyncBrakeReason,
    EmSyncCandidate,
    EmSyncChannelOutcome,
    EmSyncHeld,
    EmSyncLane,
    EmSyncSlotLimit
} from '../types/energyEmSyncScheduler.types';
import type {EmSyncPullPauseReason} from '../types/energyEmSyncStream.types';
import type {
    EmHandler,
    EmHandlerDependencies,
    EmRecordPush,
    EmSyncChannelLag,
    EmSyncFetchedBlock,
    EmSyncPassDeps,
    EmSyncPullHold,
    EmSyncPullYieldReason,
    EmSyncRpcBlock
} from '../types/energyShellyEmHandler.types';
import type {
    EmHoleBackoff,
    EmSyncPassResult,
    EmSyncPassState,
    PulledPage,
    SyncProfile
} from '../types/energyShellyEmHandlerServices.types';

const BOOT_SEED_CONCURRENCY = 8;
const BOOT_SEED_TASK_TIMEOUT_MS = 10_000;

// Shelly's request ts is inclusive, so resume after the last committed record, not at it
function nextUnconsumedRecordTs(data: EmDataBlock[]): number | undefined {
    let next: number | undefined;
    for (const block of data) {
        if (!Array.isArray(block.values) || block.values.length === 0) continue;
        const blockNext =
            block.ts + parseEmSyncPeriod(block.period) * block.values.length;
        if (next === undefined || blockNext > next) next = blockNext;
    }
    return next;
}

// Prefer next_record_ts, else first record after the committed batch, else keep cursor
export function nextEmSyncCursor(input: {
    nextTs: number | undefined;
    data: EmDataBlock[];
    lastSyncTs: number;
}): number {
    if (typeof input.nextTs === 'number' && input.nextTs > 0) {
        return input.nextTs;
    }
    return nextUnconsumedRecordTs(input.data) ?? input.lastSyncTs;
}

/** 40 concurrent syncs handle ~20k devices; 50k needs 60-80; 160k+ needs Redis and workers */
// All timing knobs in ms (JS native unit). Internal seconds derived where needed.
const SYNC_THRESHOLD_MS = envInt('FM_EMDATA_SYNC_THRESHOLD_MS', 9 * 60 * 1000);
const SYNC_THRESHOLD_S = Math.floor(SYNC_THRESHOLD_MS / 1000);
const LIVE_CADENCE_MAX_S = emSyncLiveCadenceMaxSeconds(SYNC_THRESHOLD_S);
const EM_SYNC_GRACE_PERIOD_MS = envInt(
    'FM_EMDATA_GRACE_PERIOD_MS',
    5 * 60 * 1000
);
const TICK_INTERVAL_MS = envInt('FM_EMDATA_TICK_INTERVAL_MS', 1000);
// Oldest due wait before the sync loop counts as falling behind; sets the starvation flag
const STARVATION_ALERT_S = envInt(
    'FM_EMDATA_STARVATION_ALERT_S',
    4 * SYNC_THRESHOLD_S
);
// Channel pass slower than this counts toward the slow-pass warning with stage breakdown
const EMSYNC_PASS_SLOW_MS = envInt('FM_EMDATA_PASS_SLOW_MS', 5000);
// Routine per-pass and per-run lines fold to one a minute to save main-thread time
const EMSYNC_LOG_SUMMARY_MS = 60_000;
// Pull only when push is stale (complete-up-to old), after reconnect, or for a new channel
const PULL_GRACE_S = Math.floor(
    envInt('FM_EMDATA_PULL_GRACE_MS', 120_000) / 1000
);
const EM_RECORD_KEY_CACHE_MAX = 20_000;
// Open holes read per channel, so a hole the meter keeps failing on never blocks the next one.
const HOLES_PER_CHANNEL = 3;
const HOLE_BACKOFF_MAX = 20_000;
const RECORD_COMPONENT_METHODS: Readonly<Record<string, string>> = {
    emdata: 'emdata.getdata',
    em1data: 'em1data.getdata'
};

// When the meter deletes the record at the bookmark; never-synced meters sit at the edge
export function emSyncDeleteAtS(input: {
    bookmark?: number;
    heldSeconds?: number;
    nowS: number;
}): number {
    if (input.bookmark === undefined) return input.nowS;
    return Math.max(
        input.nowS,
        input.bookmark + (input.heldSeconds ?? EM_DEVICE_HISTORY_SECONDS)
    );
}

// A device is due when its first channel is, each channel with its own held range.
export function emSyncDeviceDeleteAtS(input: {
    bookmarks: ReadonlyMap<number, number>;
    heldSeconds: ReadonlyMap<number, number>;
    nowS: number;
}): number {
    if (input.bookmarks.size === 0) return emSyncDeleteAtS({nowS: input.nowS});
    let first = Number.POSITIVE_INFINITY;
    for (const [channel, bookmark] of input.bookmarks) {
        const at = emSyncDeleteAtS({
            bookmark,
            heldSeconds: input.heldSeconds.get(channel),
            nowS: input.nowS
        });
        first = Math.min(first, at);
    }
    return first;
}

// Lowest bookmark the meter still sends; stuck channels hold nothing, days use stored data
export function emSyncStillComingS(input: {
    channels: readonly number[];
    bookmarks: ReadonlyMap<number, number>;
    movedAtS: ReadonlyMap<number, number>;
    heldSeconds: ReadonlyMap<number, number>;
    nowS: number;
}): number | undefined {
    let lowest: number | undefined;
    for (const channel of input.channels) {
        const bookmark = input.bookmarks.get(channel);
        if (
            bookmark === undefined ||
            bookmark >= input.nowS - EM_SYNC_CURRENT_LAG_SECONDS ||
            (input.movedAtS.get(channel) ?? -Infinity) <
                input.nowS - EM_SYNC_DOWNLOAD_STALE_SECONDS ||
            emSyncDeleteAtS({
                bookmark,
                heldSeconds: input.heldSeconds.get(channel),
                nowS: input.nowS
            }) <= input.nowS
        ) {
            continue;
        }
        if (lowest === undefined || bookmark < lowest) lowest = bookmark;
    }
    return lowest;
}

// Time before a synced channel's next unread record is deleted; new channels counted apart
export function emSyncDeletionRisk(input: {
    entries: Iterable<{
        syncProfile: {channels: readonly number[]};
        bookmarks: ReadonlyMap<number, number>;
        heldSeconds: ReadonlyMap<number, number>;
    }>;
    nowS: number;
}): {
    // Unset with no synced channel: JSON has no NaN, and 60 days looks healthy.
    oldestTimeLeftS: number | undefined;
    within: Record<keyof typeof EM_SYNC_DELETION_WINDOWS_S, number>;
    neverSynced: number;
} {
    let oldestTimeLeftS = Number.POSITIVE_INFINITY;
    const within = {'1h': 0, '1d': 0, '7d': 0};
    let neverSynced = 0;
    for (const entry of input.entries) {
        for (const channel of entry.syncProfile.channels) {
            const bookmark = entry.bookmarks.get(channel);
            if (bookmark === undefined) {
                neverSynced++;
                continue;
            }
            const leftS =
                emSyncDeleteAtS({
                    bookmark,
                    heldSeconds: entry.heldSeconds.get(channel),
                    nowS: input.nowS
                }) - input.nowS;
            oldestTimeLeftS = Math.min(oldestTimeLeftS, leftS);
            for (const window of ['1h', '1d', '7d'] as const) {
                if (leftS < EM_SYNC_DELETION_WINDOWS_S[window])
                    within[window]++;
            }
        }
    }
    return {
        oldestTimeLeftS: Number.isFinite(oldestTimeLeftS)
            ? oldestTimeLeftS
            : undefined,
        within,
        neverSynced
    };
}

// The tenant whose catch-up share a device uses; devices with no organization share ''.
export function emSyncTenantOf(shellyId: string): string {
    return tenantOfScope({deviceId: shellyId}) ?? '';
}

// Key order is the device's, per firmware; never guessed.
class EmRecordKeyCache {
    readonly #keys = new Map<string, string[]>();

    get(key: string): string[] | undefined {
        return this.#keys.get(key);
    }

    set(key: string, keys: string[]): void {
        this.#keys.delete(key);
        this.#keys.set(key, keys);
        if (this.#keys.size <= EM_RECORD_KEY_CACHE_MAX) return;
        const oldest = this.#keys.keys().next().value;
        if (oldest !== undefined) this.#keys.delete(oldest);
    }
}

// Rescan lag gauges only when the worst channel improves or entries leave the map
export class EmSyncLagGauges {
    readonly #lags: Map<string, EmSyncChannelLag>;
    #size = 0;
    #worst: EmSyncChannelLag = {deviceId: '', channel: -1, lagSeconds: 0};
    #lagged = 0;

    constructor(lags: Map<string, EmSyncChannelLag>) {
        this.#lags = lags;
    }

    set(
        key: string,
        lag: EmSyncChannelLag
    ): {worstLagSeconds: number; laggedChannels: number} {
        const previous = this.#lags.get(key);
        this.#lags.set(key, lag);
        if (
            this.#lags.size !== this.#size + (previous ? 0 : 1) ||
            (previous === this.#worst && lag.lagSeconds < previous.lagSeconds)
        ) {
            const {worst, laggedChannels} = emSyncLagSnapshot({
                entries: this.#lags.values(),
                caughtUpSlackSeconds: 0
            });
            this.#worst = worst;
            this.#lagged = laggedChannels;
        } else {
            this.#lagged +=
                Number(lag.lagSeconds > 0) -
                Number((previous?.lagSeconds ?? 0) > 0);
            if (
                previous === this.#worst ||
                lag.lagSeconds > this.#worst.lagSeconds
            ) {
                this.#worst = lag;
            }
        }
        this.#size = this.#lags.size;
        return {
            worstLagSeconds: this.#worst.lagSeconds,
            laggedChannels: this.#lagged
        };
    }
}

// Catch-up drains backlog in one pass, bounded by block count, wall time and pool back-off
const CATCHUP_MAX_ITERS = envInt('FM_EMDATA_CATCHUP_MAX_ITERS', 100);
const CATCHUP_MAX_MS = envInt('FM_EMDATA_CATCHUP_MAX_MS', 60_000);
const CATCHUP_CAUGHTUP_SLACK_S = SYNC_THRESHOLD_S;
const CATCHUP_POOL_USAGE_PAUSE =
    envInt('FM_EMDATA_CATCHUP_POOL_USAGE_PAUSE_PCT', 70) / 100;
const CATCHUP_INTER_BATCH_MS = envInt('FM_EMDATA_CATCHUP_INTER_BATCH_MS', 0);
// Arm cadence from pass outcome; data lag froze and pinned devices to the fast cadence
const CATCHUP_DEVICE_IDS: ReadonlySet<number> = new Set(
    tuning.energy.catchupDeviceIds
);
const CATCHUP_CLUSTER_KEY = 'fm:em-catchup-cluster';
const freeReservation: Reservation = {ok: true, release: async () => {}};

// shortcut: TTL on the shared count lets a never-idle cluster admit up to 2x the cap
async function reserveCatchupPass(): Promise<Reservation> {
    const cap = tuning.energy.emSyncCatchupClusterCap;
    if (cap <= 0) return freeReservation;
    // A pass ends by its deadline or its RPC reclaim, whichever is later.
    const holdS = Math.ceil(
        (CATCHUP_MAX_MS + tuning.rpc.emSyncReclaimMs) / 1000
    );
    const r = await reservation.reserve(CATCHUP_CLUSTER_KEY, cap, holdS);
    // A Redis outage must not stop history; the reservation counted the error.
    return r.ok || r.reason === 'at_capacity' ? r : freeReservation;
}

const catchupAllowed = (deviceId: number): boolean =>
    isCatchupAllowed({allowed: CATCHUP_DEVICE_IDS, deviceId});

// A failed write keeps the bookmark before all its pages so the next pass re-pulls them
export async function runEmSyncPass(
    deps: EmSyncPassDeps
): Promise<EmSyncPassResult> {
    const state: EmSyncPassState = {
        cursor: deps.startCursor,
        lastGood: undefined,
        iters: 0,
        held: [],
        failed: false,
        next: null,
        passedOn: 0
    };
    let deferred = false;
    try {
        deferred = await pullPages(deps, state);
    } finally {
        // An unused place is freed before the last write, not after it.
        state.next?.release();
        state.next = null;
        // Pages held when the pass ends early are stored, never dropped.
        await storeHeld(deps, state);
    }
    return {lastGood: state.lastGood, iters: state.iters, deferred};
}

// true: the pass ended waiting for a place, with nothing held.
async function pullPages(
    deps: EmSyncPassDeps,
    state: EmSyncPassState
): Promise<boolean> {
    while (
        state.iters < deps.maxIters &&
        deps.now() < deps.deadlineMs &&
        !deps.signal?.aborted
    ) {
        if (yieldBeforePage(deps, state)) return false;
        const place = await reservePlace(deps, state);
        if (state.failed) return false;
        if (place === null) return true;
        // The wait for room can be long; give way if things changed in it.
        if (yieldBeforePage(deps, state)) {
            place.release();
            return false;
        }
        state.iters++;
        const page = await pullPage(deps, state.cursor, place);
        if (page === null) return false;
        state.next = passOn(deps, state, page);
        if (!(await holdPage(deps, state, page))) return false;
        state.cursor = page.step.nextCursor;
        if (page.step.stop) return false;
        if (deps.endTs !== undefined && state.cursor >= deps.endTs) {
            return false;
        }
        if (deps.interBatchMs > 0) {
            await new Promise((r) => setTimeout(r, deps.interBatchMs));
        }
    }
    return false;
}

// Fetch one page into its place; null means unusable answer and the place is returned
async function pullPage(
    deps: EmSyncPassDeps,
    cursor: number,
    place: EmSyncPage
): Promise<PulledPage | null> {
    const startedAt = deps.now();
    deps.pass?.lap('wait');
    let block: EmSyncRpcBlock | null;
    try {
        block = await deps.fetchBlock(cursor);
    } catch (err) {
        place.release();
        throw err;
    } finally {
        // A timed-out request is device time too.
        deps.pass?.lap('device');
    }
    if (block === null) {
        place.release();
        deps.onInvalid?.();
        return null;
    }
    const nextDate = nextEmSyncCursor({
        nextTs: block.nextTs,
        data: block.data,
        lastSyncTs: cursor
    });
    incrementCounter(
        METRIC.emSyncPullHistorySeconds,
        Math.max(0, nextDate - cursor)
    );
    const records = block.data.reduce(
        (sum, b) => sum + (b.values?.length ?? 0),
        0
    );
    return {
        nextDate,
        block: {...block, requestedTs: cursor},
        place,
        step: emSyncPassDecision({
            buffered: true,
            nextDate,
            cursor,
            nextTs: block.nextTs,
            nowS: Math.floor(deps.now() / 1000),
            caughtUpSlackS: deps.caughtUpSlackS
        }),
        records,
        rows: records * block.keys.length,
        bytes: JSON.stringify(block.data).length,
        startedAt
    };
}

interface EmSyncQueueEntry {
    locked: boolean;
    id: number;
    syncProfile: SyncProfile;
    offlineSince?: number;
    lane: EmSyncLane;
    // when this device may run again
    nextEligibleTs: number;
    // first tick plan that found it due, splits its queue wait
    dueSeenAtMs?: number;
    // re-stamped on completion — orders ties in FIFO
    seq: number;
    // consecutive failed passes, drives the back-off
    failures: number;
    // freshness metric only — never schedules
    lastSyncedTs?: number;
    // channel -> bookmark, orders catch-up
    bookmarks: Map<number, number>;
    // channel -> meter's held range, from its record list
    heldSeconds: Map<number, number>;
    // channel -> when its bookmark last moved forward in this process
    bookmarkMovedAtS: Map<number, number>;
    // Last value told to the totals job; null = none, unset = not known yet.
    download?: EmSyncDownload | null;
    pageS?: number; // moving average of measured pull pages, feeds the floor
    recordsPerPage?: number;
    syncJitter: number;
    // Next visit pulls even a current channel: new connection or entry.
    forcePull: boolean;
    // Reused external ID with a new DB ID waits for the old pass to unlock: no pass spans two IDs
    pendingReplacement?: EmSyncQueueEntry;
}

type EmSyncCursorMap = Map<number, Map<number, number>>;

// deviceId -> (channel -> earliest open hole below complete-up-to).
type EmSyncHoleMap = Map<number, Map<number, EmSyncGap>>;

interface EmSyncCursorSources {
    committed: EmSyncCursorMap | null;
    holes: EmSyncHoleMap;
    // deviceId -> channels whose missing time the meter must list first.
    meterDue: Map<number, Set<number>>;
}

interface SyncChannelInput {
    deviceId: number;
    shellyId: string;
    shellyDev: LiveDevice;
    channel: number;
    method: string;
    fields: MeasurementField[];
    // Prefetched cursor comes from the per-cycle batch read; undefined means never synced
    prefetched: boolean;
    prefetchedCursor?: number;
    // First stored record after the cursor: the pull ends there.
    endTs?: number;
    // How far back the meter holds; orders waiting pages.
    heldSeconds?: number;
    // Seconds from the device being due to its sync starting.
    queueS: number;
    // performance.now() at the device's sync start, where the pass timer begins.
    startedAt: number;
}

interface SyncChannelResult {
    outcome: EmSyncChannelOutcome;
    cursor?: number;
}

type PushRefusal =
    | 'component'
    | 'not_queued'
    | 'other_device_id'
    | 'method'
    | 'channel'
    | 'data'
    | 'buffer';

// Floor passes that went past a brake, so an alarm can see the brake losing.
function countFloorOverrides(reason: EmSyncBrakeReason, passes: number): void {
    if (passes <= 0) return;
    incrementLabeledCounter('em_sync_floor_overrides_total', {reason}, passes);
}

function publishHeldGauges(held: EmSyncHeld): void {
    for (const lane of ['live', 'catchup'] as const) {
        for (const [reason, devices] of Object.entries(held[lane])) {
            setLabeledGauge('em_sync_held_devices', {lane, reason}, devices);
        }
    }
}

function recordPulledBlock(input: {
    records: number;
    gaps: readonly EmSyncGap[];
}): void {
    incrementCounter(METRIC.emSyncPullRecords, input.records);
    const gapSeconds = input.gaps.reduce(
        (sum, gap) => sum + (gap.to - gap.from),
        0
    );
    if (gapSeconds > 0) {
        incrementCounter(
            METRIC.emSyncDeviceGapMinutes,
            Math.ceil(gapSeconds / 60)
        );
    }
}

// A history pull that gave way: counted overall and per reason.
function countPullYield(reason: EmSyncPullYieldReason): void {
    incrementCounter(METRIC.emSyncCatchupYielded);
    incrementLabeledCounter('em_sync_pull_pauses_total', {
        reason
    });
}

// A device's outcome from its channel passes; a partial failure is counted.
function deviceOutcomeOf(
    channelResults: readonly SyncChannelResult[]
): EmSyncChannelOutcome {
    const outcome = resolveDeviceOutcome(channelResults.map((r) => r.outcome));
    if (
        outcome === 'advanced' &&
        channelResults.some((r) => r.outcome === 'failed')
    ) {
        incrementCounter(METRIC.emSyncPartialChannelFailure);
    }
    return outcome;
}

/** What ShellyEmHandler offers its takers. */
interface ShellyEmHandlerContract extends Pick<ShellyEmHandler, 'InitEm'> {}

@Injectable()
export class ShellyEmHandler implements ShellyEmHandlerContract {
    private readonly logger = getLogger('message-parser');

    private MAX_CONCURRENT_SYNCS = 40;

    private MIN_CONCURRENT_SYNCS = 40;

    private MAX_CONCURRENT_CHANNELS = 120;

    private emTuningInitialized = false;

    private readonly slowPassLog = new IntervalSummary(EMSYNC_LOG_SUMMARY_MS);

    private readonly pullFinishedLog = new IntervalSummary(
        EMSYNC_LOG_SUMMARY_MS
    );

    private readonly syncFinishedLog = new IntervalSummary(
        EMSYNC_LOG_SUMMARY_MS
    );

    private readonly defaultEmHandlerDependencies: EmHandlerDependencies = {
        callDbMethod: callMethod,
        findDevice: (shellyID) => this.devicesRegistry.getDevice(shellyID),
        // History brakes for other work, push writes included, not for its own.
        getPoolPressure: () => getQueryPoolPressure('em-history'),
        liveWriteP95: (source) => liveWriteP95(source),
        reserveCatchupPass,
        readBufferPressure: () => this.emSyncStream.readEmSyncBufferPressure(),
        reservePullPage: (deleteAtS, wait) =>
            this.pullAdmission
                .getEmSyncPullAdmission()
                .reservePage(deleteAtS, wait),
        pullAdmissionStats: () =>
            this.pullAdmission.getEmSyncPullAdmission().stats(),
        writePulledPage: (page, pass) =>
            this.pullWriter.writeEmSyncPullPage(page, {
                callDb: callMethod,
                maxRows: tuning.energy.emSyncDrainerMaxRows,
                pass
            }),
        historyDiskFull: () => this.pullWriter.emSyncPullDiskFull(),
        enqueueRecords: (push) => this.emSyncStream.enqueueEmSyncRecords(push),
        scheduleSyncTick: (tick, intervalMs) => {
            const timer = setInterval(tick, intervalMs);
            timer.unref?.();
        }
    };

    public constructor(
        private readonly emSyncStream: EmSyncStream,
        private readonly emRecordRows: EmRecordRows,
        private readonly pullAdmission: EmSyncPullAdmissionService,
        private readonly pullWriter: EmSyncPullWriter,
        private readonly connectionFence: DeviceConnectionFenceFacade,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly recorder: ObservabilityRecorder
    ) {}

    private readonly logSlowPass = (l: IntervalSummaryLine | null) =>
        l &&
        this.logger.warn('slow em-sync pass %s passes=%d', l.worst, l.count);

    private readonly logPullFinished = (l: IntervalSummaryLine | null) =>
        l &&
        this.logger.info(
            'em-sync pull finished %s passes=%d',
            l.worst,
            l.count
        );

    private readonly logSyncFinished = (l: IntervalSummaryLine | null) =>
        l &&
        this.logger.info(
            'EM Sync finished runs=%d slowest %s',
            l.count,
            l.worst
        );

    InitEm(overrides: Partial<EmHandlerDependencies> = {}): EmHandler {
        const dependencies = {
            ...this.defaultEmHandlerDependencies,
            ...overrides
        };
        const syncQueue = new Map<string, EmSyncQueueEntry>();
        // Each connection is a new device object; a first sight is a (re)connect.
        const seenConnections = new WeakSet<LiveDevice>();
        const recordKeys = new EmRecordKeyCache();
        const recordKeyFetches = new Map<string, Promise<string[] | null>>();
        const identityRefreshes = new Map<string, number>();
        let identityRefreshSeq = 0;

        // Monotonic dispatch counter breaks same-second ties so rotation stays starvation-free
        let dispatchSeq = 0;

        // Track in-flight syncs so a stuck one is visible (monitor only, no reclaim)
        let activeSyncs = 0;
        const activeCatchupByTenant = new Map<string, number>();
        const activeCatchupSyncs = (): number => {
            let n = 0;
            for (const count of activeCatchupByTenant.values()) n += count;
            return n;
        };
        let activeChannels = 0;
        const STUCK_WARN_INTERVAL_MS = 30_000;
        const syncMonitor = new StuckMonitor(
            'em_sync',
            STUCK_WARN_INTERVAL_MS,
            {
                now: () => Date.now(),
                setGauge: (name, value) => this.recorder.setGauge(name, value),
                warn: (message) => this.logger.warn(message),
                thresholdMs: () => tuning.rpc.emSyncStuckMs,
                gauges: {
                    oldestHeldMs: 'em_sync_oldest_held_ms',
                    stuck: 'em_sync_stuck'
                }
            }
        );
        const channelLags = new Map<string, EmSyncChannelLag>();
        const lagGauges = new EmSyncLagGauges(channelLags);

        // Release lag and download entries when a device leaves the queue to bound the maps
        function pruneEmSyncDevice(deviceId: number): void {
            fireAndForget('em-sync-download', () =>
                emSyncDownloads.drop(deviceId)
            );
            const prefix = `${deviceId}:`;
            for (const key of channelLags.keys()) {
                if (key.startsWith(prefix)) channelLags.delete(key);
            }
        }

        function recordEmSyncChannelCursor(input: {
            deviceId: number;
            channel: number;
            cursor: number;
        }): void {
            const deviceId = String(input.deviceId);
            const key = `${deviceId}:${input.channel}`;
            const previousLagSeconds = channelLags.get(key)?.lagSeconds ?? 0;
            const {worstLagSeconds, laggedChannels} = lagGauges.set(key, {
                deviceId,
                channel: input.channel,
                lagSeconds: emSyncAcceptedLagSeconds({
                    previousLagSeconds,
                    cursor: input.cursor,
                    nowS: Math.floor(Date.now() / 1000)
                })
            });
            setGauge(METRIC.emSyncWorstChannelLagSeconds, worstLagSeconds);
            setGauge(METRIC.emSyncLaggedChannels, laggedChannels);
        }

        // Longest wait of due devices without a slot; lag gauges only see dispatched devices
        let oldestUnpickedWaitS = 0;
        // Falling-behind flag set past STARVATION_ALERT_S; edge-logged so it warns once
        let starvationSuspected = false;

        this.recorder.registerModule('emSync', {
            stats: () => {
                const {worst, laggedChannels, channelsBeyondCaughtUpSlack} =
                    emSyncLagSnapshot({
                        entries: channelLags.values(),
                        caughtUpSlackSeconds: CATCHUP_CAUGHTUP_SLACK_S
                    });
                return {
                    queueSize: syncQueue.size,
                    activeSyncs,
                    activeCatchupSyncs: activeCatchupSyncs(),
                    activeChannels,
                    maxConcurrent: this.MAX_CONCURRENT_SYNCS,
                    maxConcurrentChannels: this.MAX_CONCURRENT_CHANNELS,
                    reservedCatchupSlots,
                    slotLimit: slotLimit?.limit ?? this.MIN_CONCURRENT_SYNCS,
                    oldestUnpickedWaitSeconds: oldestUnpickedWaitS,
                    starvationSuspected,
                    starvationAlertThresholdSeconds: STARVATION_ALERT_S,
                    oldestHeldMs: syncMonitor.oldestHeldMs(),
                    stuck: syncMonitor.stuckCount(),
                    worstChannelLagSeconds: worst.lagSeconds,
                    laggedChannels,
                    caughtUpSlackSeconds: CATCHUP_CAUGHTUP_SLACK_S,
                    liveCadenceMaxSeconds: LIVE_CADENCE_MAX_S,
                    channelsBeyondCaughtUpSlack,
                    // Why history pulls wait now; empty while they run.
                    pullPause: pullPause ?? '',
                    catchupLimit: Math.min(
                        catchupBrake.limit,
                        this.MAX_CONCURRENT_SYNCS
                    ),
                    worstLagDeviceId: worst.deviceId,
                    worstLagChannel: worst.channel
                };
            },
            topology: {
                role: 'transform',
                cluster: 'pipeline',
                upstreams: ['registry', 'statusQueue'],
                downstreams: ['dbPool'],
                label: 'EM Sync',
                description: 'Energy meter syncing',
                route: '/monitoring/services'
            }
        });

        // One batched read of per-channel cursors by device; null makes callers read per device
        const prefetchCursors = async (
            deviceIds: number[]
        ): Promise<EmSyncCursorMap | null> => {
            if (deviceIds.length === 0) return new Map();
            try {
                const {rows} = await dependencies.callDbMethod(
                    'device_em.fn_last_sync_batch',
                    {p_devices: deviceIds}
                );
                const map: EmSyncCursorMap = new Map();
                for (const r of rows as Array<{
                    device: number;
                    channel: number;
                    created: string | number;
                }>) {
                    const dev = Number(r.device);
                    let chMap = map.get(dev);
                    if (!chMap) {
                        chMap = new Map();
                        map.set(dev, chMap);
                    }
                    chMap.set(Number(r.channel), Number(r.created));
                }
                return map;
            } catch (err) {
                this.logger.warn(
                    'EM cursor prefetch failed; falling back to per-device reads',
                    {err}
                );
                return null;
            }
        };

        // Holes whose last pull failed, and when each may be asked for again.
        const holeBackoff = new Map<string, EmHoleBackoff>();
        const holeWaiting = (device: number, channel: number, from: number) =>
            (holeBackoff.get(emHoleKey(device, channel, from))?.retryAtMs ??
                0) > Date.now();
        const noteHolePull = (
            device: number,
            channel: number,
            hole: EmSyncGap,
            outcome: EmSyncChannelOutcome
        ): void => {
            const key = emHoleKey(device, channel, hole.from);
            if (outcome === 'failed') {
                const previous = holeBackoff.get(key);
                // Re-inserted last, so the size cap drops the oldest failure first.
                holeBackoff.delete(key);
                holeBackoff.set(key, nextHoleBackoff(previous, Date.now()));
                if (holeBackoff.size > HOLE_BACKOFF_MAX) {
                    const oldest = holeBackoff.keys().next().value;
                    if (oldest !== undefined) holeBackoff.delete(oldest);
                }
            } else if (outcome !== 'deferred') {
                holeBackoff.delete(key);
            }
        };

        // Holes the completeness scan stored below a bookmark; a failed read retries next visit
        const prefetchHoles = async (
            deviceIds: number[]
        ): Promise<EmSyncHoleMap> => {
            const holes: EmSyncHoleMap = new Map();
            if (deviceIds.length === 0) return holes;
            try {
                const {rows} = await dependencies.callDbMethod(
                    'device_em.fn_em_sync_open_holes_v2',
                    {p_devices: deviceIds, p_per_channel: HOLES_PER_CHANNEL}
                );
                for (const r of (rows ?? []) as Array<
                    Record<string, unknown>
                >) {
                    const device = Number(r.device);
                    const channel = Number(r.channel);
                    const from = Number(r.hole_from);
                    const to = Number(r.hole_to);
                    if (
                        ![device, channel, from, to].every(Number.isSafeInteger)
                    ) {
                        continue;
                    }
                    // Oldest first; a hole still waiting after a failure gives way to the next.
                    if (holeWaiting(device, channel, from)) continue;
                    let channels = holes.get(device);
                    if (!channels) {
                        channels = new Map();
                        holes.set(device, channels);
                    }
                    if (!channels.has(channel))
                        channels.set(channel, {from, to});
                }
            } catch (err) {
                this.logger.warn('EM hole prefetch failed', {err});
            }
            return holes;
        };

        // Channels the completeness check wants the meter's list of held time for. A failed read asks again next tick.
        const prefetchMeterDue = async (
            deviceIds: number[]
        ): Promise<Map<number, Set<number>>> => {
            const due = new Map<number, Set<number>>();
            if (deviceIds.length === 0) return due;
            try {
                const {rows} = await dependencies.callDbMethod(
                    'device_em.fn_em_meter_check_due',
                    {p_devices: deviceIds}
                );
                for (const r of (rows ?? []) as Array<
                    Record<string, unknown>
                >) {
                    const device = Number(r.device);
                    const channel = Number(r.channel);
                    if (
                        !Number.isSafeInteger(device) ||
                        !Number.isSafeInteger(channel)
                    ) {
                        continue;
                    }
                    let channels = due.get(device);
                    if (!channels) {
                        channels = new Set();
                        due.set(device, channels);
                    }
                    channels.add(channel);
                }
            } catch (err) {
                this.logger.warn('EM meter check prefetch failed', {err});
            }
            return due;
        };

        // Marks time the meter does not hold any more; meter errors prove nothing and retry with backoff
        const meterWarnedAt = new Map<number, number>();
        const warnMeterAnswer = (deviceId: number, message: string): void => {
            const now = Date.now();
            if (
                now - (meterWarnedAt.get(deviceId) ?? 0) <
                METER_RECORDS_WARN_MS
            )
                return;
            meterWarnedAt.delete(deviceId);
            meterWarnedAt.set(deviceId, now);
            if (meterWarnedAt.size > HOLE_BACKOFF_MAX) {
                const oldest = meterWarnedAt.keys().next().value;
                if (oldest !== undefined) meterWarnedAt.delete(oldest);
            }
            this.logger.warn(
                'EM meter records not used device=%d: %s',
                deviceId,
                message
            );
        };

        // Only a complete list from a right-clock meter marks time gone; errors retry with backoff
        const checkMeterHolds = async (input: {
            device: LiveDevice;
            deviceId: number;
            channel: number;
            method: string;
        }): Promise<number | undefined> => {
            const key = `${input.deviceId}:${input.channel}:records`;
            if ((holeBackoff.get(key)?.retryAtMs ?? 0) > Date.now())
                return undefined;
            const recordsMethod = input.method.replace(
                /getdata$/,
                'getrecords'
            );
            try {
                let firstAnswer: unknown;
                const list = await readMeterRecordList(async (ts) => {
                    const answer = await input.device.sendRPC(recordsMethod, {
                        id: input.channel,
                        ts
                    });
                    firstAnswer ??= answer;
                    return answer;
                });
                if (!list) {
                    warnMeterAnswer(
                        input.deviceId,
                        `channel=${input.channel} unplaceable blocks ${JSON.stringify(
                            (
                                firstAnswer as
                                    | {data_blocks?: unknown[]}
                                    | undefined
                            )?.data_blocks?.slice(0, 5) ?? null
                        )}`
                    );
                    throw new Error('EMData.GetRecords answer not usable');
                }
                const nowS = Math.floor(Date.now() / 1000);
                const newest = list.to.length > 0 ? Math.max(...list.to) : null;
                const clockOk =
                    newest !== null &&
                    Math.abs(nowS - newest) <= METER_CLOCK_SKEW_MAX_S;
                if (!list.complete || !clockOk) {
                    warnMeterAnswer(
                        input.deviceId,
                        `channel=${input.channel} complete=${list.complete} newest=${newest} now=${nowS}`
                    );
                }
                await dependencies.callDbMethod('device_em.fn_em_meter_holds', {
                    p_device: input.deviceId,
                    p_channel: input.channel,
                    p_from: list.from,
                    p_to: list.to,
                    p_complete: list.complete && clockOk
                });
                holeBackoff.delete(key);
                return clockOk && list.from.length > 0
                    ? nowS - Math.min(...list.from)
                    : undefined;
            } catch (err) {
                holeBackoff.set(
                    key,
                    nextHoleBackoff(holeBackoff.get(key), Date.now())
                );
                this.logger.warn(
                    'EM meter records check failed device=%d channel=%d',
                    input.deviceId,
                    input.channel,
                    {err}
                );
                return undefined;
            }
        };

        // Read by the tick; a running pull checks it between pages.
        let pullPause: EmSyncPullHold | null = null;
        let catchupBrake = EM_SYNC_BRAKE_OFF;
        let floorPasses = 0;
        // Starts at the floor on the first tick; tuning is read lazily.
        let slotLimit: EmSyncSlotLimit | null = null;
        let slotsFullHeld = 0;
        let reservedCatchupSlots = 1;

        // A failed probe leaves pulls running, as before the buffer had a budget.
        const readPullPause =
            async (): Promise<EmSyncPullPauseReason | null> => {
                try {
                    const pressure = await dependencies.readBufferPressure();
                    this.recorder.setGauge(
                        METRIC.emSyncBufferDepth,
                        pressure.depth
                    );
                    this.recorder.setGauge(
                        METRIC.emSyncBufferBytes,
                        pressure.bytes
                    );
                    return emSyncPullPauseReason(pressure);
                } catch (err) {
                    this.recorder.incrementCounter(
                        METRIC.emSyncBufferPressureProbeErrors
                    );
                    this.logger.debug('EM sync buffer pressure probe failed', {
                        err
                    });
                    return null;
                }
            };

        const publishPullPause = (reason: EmSyncPullHold | null): void => {
            this.recorder.setGauge(
                METRIC.emSyncCatchupBufferPaused,
                reason ? 1 : 0
            );
            for (const r of ['bytes', 'age', 'disk_full'] as const) {
                this.recorder.setLabeledGauge(
                    'em_sync_pull_paused',
                    {reason: r},
                    reason === r ? 1 : 0
                );
            }
        };

        let tickBusy = false;
        dependencies.scheduleSyncTick(
            () => fireAndForget('em-sync-tick', () => runSyncTick()),
            TICK_INTERVAL_MS
        );

        const runSyncTick = async (): Promise<void> => {
            // Re-entrancy guard so a slow awaited prefetch cannot let the next interval dispatch again
            if (tickBusy) return;
            syncMonitor.report();
            this.logSlowPass(this.slowPassLog.flushDue());
            this.logPullFinished(this.pullFinishedLog.flushDue());
            this.logSyncFinished(this.syncFinishedLog.flushDue());
            if (syncQueue.size === 0) {
                // No device left: the last tick's held counts must not stay up.
                publishHeldGauges(noHeldDevices());
                return;
            }
            initEmTuning();
            tickBusy = true;
            try {
                const now = Math.floor(Date.now() / 1000);
                const configuredChannels = [...syncQueue.values()].reduce(
                    (sum, entry) =>
                        sum + Math.max(1, entry.syncProfile.channels.length),
                    0
                );
                this.recorder.setGauge(
                    METRIC.emSyncRequiredLiveEntriesPerSecond,
                    configuredChannels / Math.max(1, SYNC_THRESHOLD_S)
                );

                // Load gates once per tick: DB pressure, slow writes and push buffer hold catch-up back
                const pressure = dependencies.getPoolPressure();
                const admission = dependencies.pullAdmissionStats();
                const slots = updateSlotLimit(
                    now,
                    updateCatchupBrake(now),
                    pressure.waitingCount > 0,
                    admission.pagesWaiting > 0 || admission.writesWaiting > 0
                );
                floorPasses = updateKeepPaceFloor(now, admission.places);
                const bufferPause = await readPullPause();
                // A full disk stops PostgreSQL for live writes too, so not even the floor pulls.
                const diskFull = dependencies.historyDiskFull();
                if (diskFull) floorPasses = 0;
                pullPause = diskFull ? 'disk_full' : bufferPause;
                publishPullPause(pullPause);

                const planAtMs = Date.now();
                const plan = pickDueEmSyncDevices({
                    candidates: unlockedCandidates(now, planAtMs),
                    nowS: now,
                    availableSlots: slots - activeSyncs,
                    hardSlots: this.MAX_CONCURRENT_SYNCS - activeSyncs,
                    liveSlots:
                        slots -
                        reservedCatchupSlots -
                        (activeSyncs - activeCatchupSyncs()),
                    availableChannels:
                        this.MAX_CONCURRENT_CHANNELS - activeChannels,
                    activeCatchupSlots: activeCatchupSyncs(),
                    reservedCatchupSlots,
                    poolWaiting: pressure.waitingCount > 0,
                    poolHot: pressure.usage > CATCHUP_POOL_USAGE_PAUSE,
                    catchupPaused: pullPause !== null,
                    activeCatchupByTenant,
                    catchupLimit: catchupBrake.limit,
                    floorBeforeS: now + CATCHUP_FLOOR_S,
                    floorPasses
                });
                if (plan.brake)
                    countFloorOverrides(plan.brake, plan.floorOverrides);
                publishPlanGauges(plan, now);
                slotsFullHeld =
                    plan.held.live.slots_full + plan.held.catchup.slots_full;
                if (plan.dispatch.length === 0) return;

                // Read every picked device's cursors in one batched query.
                const internalIds = plan.dispatch
                    .map((d) => syncQueue.get(d.id)?.id)
                    .filter((v): v is number => v !== undefined);
                const [cursorMap, holes, meterDue] = await Promise.all([
                    prefetchCursors(internalIds),
                    prefetchHoles(internalIds),
                    prefetchMeterDue(internalIds)
                ]);
                const cursorSources: EmSyncCursorSources = {
                    committed: cursorMap,
                    holes,
                    meterDue
                };
                for (const dispatch of plan.dispatch) {
                    lockAndSync(dispatch, cursorSources, planAtMs);
                }
            } finally {
                tickBusy = false;
            }
        };

        const updateCatchupBrake = (
            nowS: number
        ): ReadonlyArray<{ms: number | undefined; targetMs: number}> => {
            const p95 = [
                {
                    source: 'status' as const,
                    targetMs: tuning.energy.emSyncCatchupStatusP95Ms
                },
                {
                    source: 'em' as const,
                    targetMs: tuning.energy.emSyncCatchupEmP95Ms
                }
            ].map((s) => ({...s, ms: dependencies.liveWriteP95(s.source)}));
            catchupBrake = nextCatchupBrake({
                brake: catchupBrake,
                maxPasses: this.MAX_CONCURRENT_SYNCS,
                activePasses: activeCatchupSyncs(),
                p95,
                nowS
            });
            this.recorder.setGauge(
                METRIC.emSyncCatchupLimit,
                Math.min(catchupBrake.limit, this.MAX_CONCURRENT_SYNCS)
            );
            for (const s of p95) {
                if (s.ms === undefined) continue;
                this.recorder.setLabeledGauge(
                    'em_sync_live_write_p95_seconds',
                    {source: s.source},
                    s.ms / 1000
                );
            }
            return p95;
        };

        // Each process sizes its own slots from its own writes and pool; the cluster cap bounds catch-up across them.
        const updateSlotLimit = (
            nowS: number,
            p95: ReadonlyArray<{ms: number | undefined; targetMs: number}>,
            poolWaiting: boolean,
            admissionWaiting: boolean
        ): number => {
            const before = slotLimit ?? {
                limit: this.MIN_CONCURRENT_SYNCS,
                cutAtS: Number.NEGATIVE_INFINITY
            };
            slotLimit = nextSlotLimit({
                slots: before,
                min: this.MIN_CONCURRENT_SYNCS,
                max: this.MAX_CONCURRENT_SYNCS,
                activePasses: activeSyncs,
                slotsFullHeld,
                poolWaiting,
                admissionWaiting,
                p95,
                nowS
            });
            if (slotLimit.limit !== before.limit) {
                this.recorder.incrementLabeledCounter(
                    'em_sync_slot_limit_changes_total',
                    {direction: slotLimit.limit > before.limit ? 'up' : 'down'}
                );
            }
            if (slotLimit.held) {
                this.recorder.incrementLabeledCounter(
                    'em_sync_slot_limit_holds_total',
                    {reason: slotLimit.held}
                );
            }
            // Slot count rather than percentage, so neither scheduler nor tests do ratio arithmetic
            reservedCatchupSlots = Math.min(
                Math.max(
                    1,
                    Math.floor(
                        (tuning.energy.emSyncCatchupSharePct / 100) *
                            slotLimit.limit
                    )
                ),
                Math.max(1, slotLimit.limit - 1)
            );
            this.recorder.setGauge(METRIC.emSyncSlotLimit, slotLimit.limit);
            return slotLimit.limit;
        };

        const nearDeletion = (
            entry: EmSyncQueueEntry | undefined,
            nowS: number
        ): boolean =>
            entry !== undefined &&
            emSyncDeviceDeleteAtS({
                bookmarks: entry.bookmarks,
                heldSeconds: entry.heldSeconds,
                nowS
            }) <
                nowS + CATCHUP_FLOOR_S;

        // Counts every meter near deletion, running included; demand past capacity is never silent
        const updateKeepPaceFloor = (
            nowS: number,
            pagePlaces: number
        ): number => {
            const urgent = [...syncQueue.values()].filter((e) =>
                nearDeletion(e, nowS)
            );
            const capacity = keepPaceFloorCapacity({
                max: this.MAX_CONCURRENT_SYNCS,
                slotLimit: slotLimit?.limit ?? this.MIN_CONCURRENT_SYNCS,
                reservedCatchupSlots,
                pagePlaces,
                catchupSharePct: tuning.energy.emSyncCatchupSharePct
            });
            const floor = keepPaceFloor(urgent, capacity);
            this.recorder.setGauge(
                METRIC.emSyncFloorDemandPasses,
                floor.demand
            );
            this.recorder.setGauge(METRIC.emSyncFloorCapacityPasses, capacity);
            if (floor.shortfall > 0) {
                this.recorder.incrementCounter(
                    METRIC.emSyncFloorShortfallPasses,
                    floor.shortfall
                );
            }
            return floor.passes;
        };

        const notePageCost = (
            shellyId: string,
            deviceId: number,
            seconds: number,
            records: number
        ): void => {
            const entry = syncQueue.get(shellyId);
            if (entry?.id !== deviceId) return;
            entry.pageS = movingAverage(entry.pageS, seconds);
            entry.recordsPerPage = movingAverage(entry.recordsPerPage, records);
        };

        // Near deletion a catch-up pass runs without a cluster place while under its reserve
        let passesWithoutPlace = 0;
        const claimCatchupPass = async (
            id: string
        ): Promise<Reservation | null> => {
            const place = await dependencies.reserveCatchupPass();
            if (place.ok) return place;
            if (
                passesWithoutPlace >=
                    Math.min(floorPasses, reservedCatchupSlots) ||
                !nearDeletion(syncQueue.get(id), Math.floor(Date.now() / 1000))
            ) {
                this.recorder.incrementCounter(METRIC.emSyncCatchupClusterFull);
                return null;
            }
            countFloorOverrides('cluster', 1);
            passesWithoutPlace++;
            return {
                ok: true,
                release: async () => {
                    passesWithoutPlace--;
                }
            };
        };

        // Tuning is not available at module load time.
        const initEmTuning = (): void => {
            if (this.emTuningInitialized) return;
            this.MAX_CONCURRENT_SYNCS = tuning.rpc.maxConcurrentEmSyncs;
            this.MIN_CONCURRENT_SYNCS = tuning.rpc.minConcurrentEmSyncs;
            this.MAX_CONCURRENT_CHANNELS =
                tuning.rpc.maxConcurrentEmSyncChannels;
            this.emTuningInitialized = true;
        };

        const unlockedCandidates = (
            nowS: number,
            planAtMs: number
        ): EmSyncCandidate[] => {
            const out: EmSyncCandidate[] = [];
            for (const [id, entry] of syncQueue) {
                if (entry.locked) continue;
                if (entry.nextEligibleTs <= nowS)
                    entry.dueSeenAtMs ??= planAtMs;
                out.push({
                    id,
                    lane: entry.lane,
                    nextEligibleTs: entry.nextEligibleTs,
                    seq: entry.seq,
                    channels: Math.max(1, entry.syncProfile.channels.length),
                    deleteAtS: emSyncDeviceDeleteAtS({
                        bookmarks: entry.bookmarks,
                        heldSeconds: entry.heldSeconds,
                        nowS
                    }),
                    tenant: emSyncTenantOf(id)
                });
            }
            return out;
        };

        const publishPlanGauges = (
            plan: {
                dueLive: number;
                dueCatchup: number;
                oldestUnpickedWaitS: number;
                channelBlocked: boolean;
                held: EmSyncHeld;
            },
            nowS: number
        ): void => {
            oldestUnpickedWaitS = plan.oldestUnpickedWaitS;
            publishHeldGauges(plan.held);
            for (const lane of ['live', 'catchup'] as const) {
                for (const [reason, devices] of Object.entries(
                    plan.held[lane]
                )) {
                    if (devices === 0) continue;
                    this.recorder.incrementLabeledCounter(
                        'em_sync_held_total',
                        {lane, reason},
                        devices
                    );
                }
            }
            // Every entry, locked ones too: a channel mid-pass can still lose records.
            const risk = emSyncDeletionRisk({
                entries: syncQueue.values(),
                nowS
            });
            if (risk.oldestTimeLeftS !== undefined) {
                this.recorder.setGauge(
                    METRIC.emSyncOldestTimeLeftSeconds,
                    risk.oldestTimeLeftS
                );
            }
            for (const [within, channels] of Object.entries(risk.within)) {
                this.recorder.setLabeledGauge(
                    'em_sync_channels_deleting_within',
                    {within},
                    channels
                );
            }
            this.recorder.setGauge(
                METRIC.emSyncChannelsNeverSynced,
                risk.neverSynced
            );
            this.recorder.setGauge(METRIC.emSyncDueLive, plan.dueLive);
            this.recorder.setGauge(METRIC.emSyncDueCatchup, plan.dueCatchup);
            this.recorder.setGauge(
                METRIC.emSyncActiveCatchup,
                activeCatchupSyncs()
            );
            this.recorder.setGauge(METRIC.emSyncActiveChannels, activeChannels);
            this.recorder.setGauge(
                METRIC.emSyncOldestUnpickedWaitSeconds,
                plan.oldestUnpickedWaitS
            );
            if (plan.channelBlocked) {
                this.recorder.incrementCounter(METRIC.emSyncChannelCapBlocked);
            }
            updateStarvationSignal(plan.oldestUnpickedWaitS);
        };

        // 0/1 gauge plus a warn per transition, read via /metrics or emSync health
        const updateStarvationSignal = (oldestWaitS: number): void => {
            const suspected = oldestWaitS > STARVATION_ALERT_S;
            this.recorder.setGauge(
                METRIC.emSyncStarvationSuspected,
                suspected ? 1 : 0
            );
            if (suspected === starvationSuspected) return;
            starvationSuspected = suspected;
            if (suspected) {
                this.recorder.incrementCounter(METRIC.emSyncStarvationAlerts);
                this.logger.warn(
                    'EM sync falling behind: oldest un-dispatched device has waited %ds (> %ds). The sync loop cannot keep the fleet current — check drainer throughput and em-sync concurrency.',
                    oldestWaitS,
                    STARVATION_ALERT_S
                );
            } else {
                this.logger.info(
                    'EM sync recovered: oldest un-dispatched wait back to %ds (< %ds).',
                    oldestWaitS,
                    STARVATION_ALERT_S
                );
            }
        };

        // Arm here: sync() returns early, and an unarmed entry blocks the head of its lane
        const armAfterPass = (
            id: string,
            deviceId: number,
            outcome: EmSyncChannelOutcome
        ): void => {
            const entry = syncQueue.get(id);
            // Evicted or replaced mid-pass: new identity keeps its fresh state, not the old outcome
            if (!entry || entry.id !== deviceId) return;
            const armed = armEmSync({
                outcome,
                prevLane: entry.lane,
                prevFailures: entry.failures,
                nowS: Math.floor(Date.now() / 1000),
                jitterS: entry.syncJitter,
                gentleS: SYNC_THRESHOLD_S,
                failBaseS: tuning.energy.emSyncFailBackoffBaseS,
                failMaxS: tuning.energy.emSyncFailBackoffMaxS
            });
            entry.lane = armed.lane;
            entry.nextEligibleTs = armed.nextEligibleTs;
            entry.failures = armed.failures;
            // A deferred pass ran nothing, so its queue wait goes on.
            if (outcome !== 'deferred') entry.dueSeenAtMs = undefined;
            entry.seq = ++dispatchSeq;
        };

        // Splits the wait from due to pass start: ticks, gate hold, prefetch, cluster place
        const observeQueueSplit = (
            id: string,
            planAtMs: number,
            lockedAtMs: number
        ): void => {
            const entry = syncQueue.get(id);
            if (!entry) return;
            const seenAtMs = entry.dueSeenAtMs ?? planAtMs;
            observeEmSyncQueue(
                dependencies.findDevice(id)?.source ?? 'offline',
                {
                    tick:
                        Math.max(0, seenAtMs - entry.nextEligibleTs * 1000) /
                        1000,
                    held: (planAtMs - seenAtMs) / 1000,
                    lock: (lockedAtMs - planAtMs) / 1000,
                    place: (Date.now() - lockedAtMs) / 1000
                }
            );
        };

        const lockAndSync = async (
            dispatch: {id: string; lane: EmSyncLane},
            cursorSources: EmSyncCursorSources,
            planAtMs: number
        ) => {
            const {id, lane} = dispatch;
            // Charge the lane and channel count recorded at dispatch; lane may change mid-pass
            const channels = Math.max(
                1,
                syncQueue.get(id)?.syncProfile.channels.length ?? 1
            );
            const tenant = emSyncTenantOf(id);
            activeSyncs++;
            activeChannels += channels;
            if (lane === 'catchup') {
                activeCatchupByTenant.set(
                    tenant,
                    (activeCatchupByTenant.get(tenant) ?? 0) + 1
                );
            }
            syncMonitor.begin(id);
            let outcome: EmSyncChannelOutcome = 'failed';
            let lockedDeviceId: number | undefined;
            let place: Reservation | null = null;
            try {
                lockedDeviceId = await lock(id);
                if (lockedDeviceId !== undefined) {
                    const lockedAtMs = Date.now();
                    place =
                        lane === 'catchup'
                            ? await claimCatchupPass(id)
                            : freeReservation;
                    observeQueueSplit(id, planAtMs, lockedAtMs);
                    if (place) {
                        outcome = await sync(id, lockedDeviceId, cursorSources);
                    } else {
                        // The cluster is full: queue again at once, nothing fetched.
                        unlock(id, lockedDeviceId);
                        outcome = 'deferred';
                    }
                }
            } catch (e) {
                this.logger.warn(`EM sync error for ${id}: ${e}`);
                this.recorder.incrementCounter(METRIC.emSyncsFailed);
                // Ensure unlock on unexpected errors
                try {
                    if (lockedDeviceId !== undefined) {
                        unlock(id, lockedDeviceId);
                    }
                } catch (_) {
                    /* already unlocked or removed */
                }
            } finally {
                activeSyncs--;
                activeChannels -= channels;
                if (lane === 'catchup') {
                    const left = (activeCatchupByTenant.get(tenant) ?? 1) - 1;
                    if (left > 0) activeCatchupByTenant.set(tenant, left);
                    else activeCatchupByTenant.delete(tenant);
                }
                if (lockedDeviceId !== undefined) {
                    armAfterPass(id, lockedDeviceId, outcome);
                }
                syncMonitor.end(id);
                if (place?.ok) await place.release();
            }
        };

        const lock = async (id: string): Promise<number | undefined> => {
            const sd = syncQueue.get(id);
            if (sd && sd.locked === true) {
                return undefined;
            }
            if (!sd?.id) {
                throw new Error('InternalIdIsRequired');
            }
            sd.locked = true;
            syncQueue.set(id, sd);
            return sd.id;
        };
        const unlock = (id: string, deviceId: number): void => {
            const sd = syncQueue.get(id);
            if (!sd?.id) {
                throw new Error('InternalIdIsRequired');
            }
            if (sd.id !== deviceId) return;
            sd.locked = false;
            const replacement = sd.pendingReplacement;
            if (!replacement) {
                syncQueue.set(id, sd);
                return;
            }
            pruneEmSyncDevice(sd.id);
            syncQueue.set(id, replacement);
        };
        const addForSync = async (
            device: LiveDevice,
            syncProfile: SyncProfile
        ) => {
            const shellyId = device.shellyID;
            const existing = syncQueue.get(shellyId);
            if (existing?.id === device.id) return;
            const refreshSeq = ++identityRefreshSeq;
            identityRefreshes.set(shellyId, refreshSeq);

            const buildEntry = async (): Promise<EmSyncQueueEntry> => {
                // Load last sync timestamp; a DB error must surface, not re-sync from epoch every tick
                let lastSyncedTs: number | undefined;
                try {
                    const {rows} = await dependencies.callDbMethod(
                        'device_em.fn_last_sync',
                        {p_device: device.id, p_channel: -1}
                    );
                    if (rows.length > 0) {
                        const cursor = Number(rows[0].created);
                        // Ignore the cursor, never the device; returning re-ran both DB probes on every message
                        if (
                            isEmSyncCursorPlausible(cursor, Date.now() / 1000)
                        ) {
                            lastSyncedTs = cursor;
                        } else {
                            this.logger.warn(
                                'Ignoring future EM sync cursor device=%s cursor=%d',
                                shellyId,
                                cursor
                            );
                            this.recorder.incrementCounter(
                                METRIC.emSyncFutureCursorsRejected
                            );
                        }
                    }
                } catch (err) {
                    this.logger.warn(
                        'fn_last_sync probe failed device=%s; treating as first sync',
                        shellyId,
                        {err}
                    );
                }
                const nowS = Math.floor(Date.now() / 1000);
                return {
                    locked: false,
                    id: device.id,
                    syncProfile,
                    // Only place lag is read; seeded with the pass's caught-up slack, later lanes use outcomes
                    lane:
                        lastSyncedTs === undefined ||
                        nowS - lastSyncedTs > CATCHUP_CAUGHTUP_SLACK_S
                            ? 'catchup'
                            : 'live',
                    nextEligibleTs: nowS,
                    seq: ++dispatchSeq,
                    failures: 0,
                    lastSyncedTs,
                    // shortcut: every channel at the newest bookmark until the first pass reads each one.
                    bookmarks: new Map(
                        lastSyncedTs === undefined
                            ? []
                            : syncProfile.channels.map((ch) => [
                                  ch,
                                  lastSyncedTs
                              ])
                    ),
                    heldSeconds: new Map(),
                    bookmarkMovedAtS: new Map(),
                    syncJitter: emSyncJitterSeconds(),
                    forcePull: true
                };
            };

            const replacement = await buildEntry();
            // Do not let a slower, older add overwrite a newer identity request made during the probe
            if (identityRefreshes.get(shellyId) !== refreshSeq) return;
            identityRefreshes.delete(shellyId);
            const current = syncQueue.get(shellyId);
            if (current?.id === device.id) return;
            if (current?.locked) {
                current.pendingReplacement = replacement;
                return;
            }
            if (current) pruneEmSyncDevice(current.id);
            syncQueue.set(shellyId, replacement);
        };
        // false means not stored: the caller stops the pass so the bookmark stays behind the gap
        const storePulledBlocks = async (input: {
            fields: MeasurementField[];
            device: number;
            channel: number;
            pages: ReadonlyArray<{
                block: EmSyncFetchedBlock;
                claimedUntil: number;
            }>;
            pass: EmSyncPullPass;
        }): Promise<boolean> => {
            if (this.recorder.isDbWritesDisabled()) {
                this.recorder.incrementCounter(METRIC.emSyncWritesSkipped);
                return false;
            }
            const pages = input.pages.map((page) =>
                pulledPageRows({...input, ...page})
            );
            input.pass.lap('parse');
            const write = joinEmSyncPages(pages.map((page) => page.block));
            const stored = await dependencies.writePulledPage(
                write,
                input.pass
            );
            if (stored) {
                for (const page of pages) {
                    recordPulledBlock({
                        records: page.records,
                        gaps: page.block.cursor.gaps ?? []
                    });
                }
                input.pass.rows += write.rows.p_ts.length;
            }
            return stored;
        };

        // One pulled page as rows and the claim of its cursor.
        const pulledPageRows = (input: {
            fields: MeasurementField[];
            device: number;
            channel: number;
            block: EmSyncFetchedBlock;
            claimedUntil: number;
        }): {block: EmSyncBlock; records: number} => {
            const {usable, rejected} = usableRecordBlocks({
                data: input.block.data,
                nowS: Math.floor(Date.now() / 1000)
            });
            if (rejected > 0) {
                this.recorder.incrementCounter(
                    METRIC.emSyncRecordBadClock,
                    rejected
                );
            }
            const rows = this.emRecordRows.buildEmStatsBatch({
                fields: input.fields,
                payload: {keys: input.block.keys, data: usable},
                device: input.device,
                channel: input.channel
            });
            const gaps = deviceGapsInPull({
                requestedTs: input.block.requestedTs,
                claimedUntil: input.claimedUntil,
                rows
            });
            const cursor: EmSyncCursor = {
                device: input.device,
                organizationId: input.block.organizationId,
                channel: input.channel,
                created: input.claimedUntil
            };
            if (input.block.fence) cursor.fence = input.block.fence;
            if (gaps.length > 0) cursor.gaps = gaps;
            return {block: {rows, cursor}, records: recordCount(usable)};
        };

        // Record key list read from the device once per firmware, shared by concurrent pushes
        const resolveRecordKeys = async (input: {
            device: LiveDevice;
            method: string;
            channel: number;
            ts: number;
        }): Promise<string[] | null> => {
            const cacheKey = recordKeyCacheKey(
                input.device,
                recordComponentOf(input.method, input.channel)
            );
            const known = recordKeys.get(cacheKey);
            if (known) return known;
            let pending = recordKeyFetches.get(cacheKey);
            if (!pending) {
                pending = fetchRecordKeys(input).finally(() =>
                    recordKeyFetches.delete(cacheKey)
                );
                recordKeyFetches.set(cacheKey, pending);
            }
            const keys = await pending;
            if (keys) recordKeys.set(cacheKey, keys);
            return keys;
        };

        const fetchRecordKeys = async (input: {
            device: LiveDevice;
            method: string;
            channel: number;
            ts: number;
        }): Promise<string[] | null> => {
            try {
                const answer = (await input.device.sendRPC(input.method, {
                    id: input.channel,
                    ts: input.ts,
                    end_ts: input.ts
                })) as {keys?: unknown} | null;
                const keys = answer?.keys;
                return Array.isArray(keys) &&
                    keys.every((k) => typeof k === 'string')
                    ? keys
                    : null;
            } catch (err) {
                this.logger.warn(
                    'EM record keys unavailable device=%s method=%s channel=%d',
                    input.device.shellyID,
                    input.method,
                    input.channel,
                    {err}
                );
                return null;
            }
        };

        // The queued sync profile entry a pushed component belongs to, or why not.
        const pushTarget = (
            device: LiveDevice,
            component: string
        ):
            | {entry: EmSyncQueueEntry; method: string; channel: number}
            | {refused: PushRefusal} => {
            const [type, id] = component.split(':');
            const method = RECORD_COMPONENT_METHODS[type];
            const channel = Number.parseInt(id ?? '', 10);
            const entry = syncQueue.get(device.shellyID);
            if (!method || Number.isNaN(channel)) return {refused: 'component'};
            if (!entry) return {refused: 'not_queued'};
            if (entry.id !== device.id) return {refused: 'other_device_id'};
            if (entry.syncProfile.method !== method) return {refused: 'method'};
            if (!entry.syncProfile.channels.includes(channel)) {
                return {refused: 'channel'};
            }
            return {entry, method, channel};
        };

        const refusePush = (reason: PushRefusal): void => {
            this.recorder.incrementLabeledCounter(
                'em_sync_push_refused_total',
                {
                    reason
                }
            );
        };

        const storeRecordPush = async (push: EmRecordPush): Promise<void> => {
            // Other components may name an event "data" too.
            if (
                typeof push.component !== 'string' ||
                !RECORD_COMPONENT_METHODS[push.component.split(':')[0]]
            ) {
                return;
            }
            this.recorder.incrementCounter(METRIC.emSyncPushReceived);
            const target = pushTarget(push.device, push.component);
            const data = (push.event as {data?: unknown} | null)?.data;
            if ('refused' in target) return refusePush(target.refused);
            if (!isRecordBlockArray(data)) return refusePush('data');
            const nowS = Math.floor(Date.now() / 1000);
            const {usable, rejected} = usableRecordBlocks({data, nowS});
            if (rejected > 0) {
                this.recorder.incrementCounter(
                    METRIC.emSyncRecordBadClock,
                    rejected
                );
            }
            if (usable.length === 0) return;
            for (const block of usable) {
                recordEmSyncPushDelay(
                    nowS - (recordBlockEnd(block) ?? nowS),
                    push.device.info?.app
                );
            }
            await bufferRecordPush({push, target, usable});
        };

        const bufferRecordPush = async (input: {
            push: EmRecordPush;
            target: {entry: EmSyncQueueEntry; method: string; channel: number};
            usable: EmDataBlock[];
        }): Promise<void> => {
            const {push, target, usable} = input;
            const organizationId = tenantOfScope({
                deviceId: push.device.shellyID
            });
            const keys = await resolveRecordKeys({
                device: push.device,
                method: target.method,
                channel: target.channel,
                ts: usable[0].ts
            });
            if (!keys) {
                this.recorder.incrementCounter(
                    METRIC.emSyncPushKeysUnavailable
                );
                return;
            }
            if (this.recorder.isDbWritesDisabled()) {
                this.recorder.incrementCounter(METRIC.emSyncWritesSkipped);
                return;
            }
            const phases = target.entry.syncProfile.phases;
            if (!hasStoredFields({keys, phases})) return;
            const records: EmSyncRecordPush = {
                device: push.device.id,
                organizationId,
                channel: target.channel,
                ...(phases ? {phases} : {}),
                keys,
                blocks: usable
            };
            const queued = await dependencies.enqueueRecords(records);
            // A push the buffer refused is filled by the next pull.
            if (!queued) return refusePush('buffer');
            this.recorder.incrementCounter(
                METRIC.emSyncPushRecords,
                recordCount(usable)
            );
        };

        // An unseen device object is a new connection: pull soon to fill what it missed
        const noteConnection = (device: LiveDevice): void => {
            if (seenConnections.has(device)) return;
            seenConnections.add(device);
            const entry = syncQueue.get(device.shellyID);
            if (entry?.id !== device.id) return;
            entry.forcePull = true;
            entry.nextEligibleTs = Math.min(
                entry.nextEligibleTs,
                Math.floor(Date.now() / 1000)
            );
        };

        // Next stored record per channel after its bookmark, so a gap-fill asks only for the hole
        const readNextStored = async (
            deviceId: number
        ): Promise<Map<number, number>> => {
            const next = new Map<number, number>();
            try {
                const {rows} = await dependencies.callDbMethod(
                    'device_em.fn_em_sync_positions',
                    {p_devices: [deviceId]}
                );
                for (const r of (rows ?? []) as Array<{
                    channel?: unknown;
                    next_stored?: unknown;
                }>) {
                    const stored = Number(r.next_stored);
                    if (r.channel === undefined || r.next_stored == null)
                        continue;
                    if (Number.isSafeInteger(stored)) {
                        next.set(Number(r.channel), stored);
                    }
                }
            } catch (err) {
                this.logger.warn(
                    'EM next stored record read failed device=%d',
                    deviceId,
                    {err}
                );
            }
            return next;
        };

        // Classify every return explicitly: a failed write is 'failed', never 'no_data'
        const syncOneChannel = async (
            input: SyncChannelInput
        ): Promise<SyncChannelResult> => {
            const {deviceId, shellyId, shellyDev, channel, method, fields} =
                input;
            const organizationId = tenantOfScope({deviceId: shellyId});
            const timer = new StageTimer();
            const pass = new EmSyncPullPass(
                shellyDev.source ?? 'offline',
                input.startedAt
            );
            pass.observe('queue', input.queueS);
            // Reclaim the concurrency slot even if the device stops answering.
            const reclaim = new AbortController();
            const reclaimTimer = setTimeout(
                () => reclaim.abort(),
                tuning.rpc.emSyncReclaimMs
            );
            try {
                // Use the batched prefetch; if it failed, read fn_last_sync per channel as before
                let cursor: number;
                if (input.prefetched) {
                    if (input.prefetchedCursor === undefined) {
                        this.recorder.incrementLabeledCounter(
                            'em_syncs_skipped_no_data',
                            {reason: 'prefetch_no_cursor'}
                        );
                        return {outcome: 'no_data'};
                    }
                    cursor = input.prefetchedCursor;
                } else {
                    const lastSyncResult = await dependencies.callDbMethod(
                        'device_em.fn_last_sync',
                        {p_device: deviceId, p_channel: channel}
                    );
                    timer.mark('last_sync');
                    if (!lastSyncResult?.rows?.[0]?.created) {
                        this.logger.warn(
                            `EM Sync: no last_sync row for device=${deviceId} channel=${channel}, skipping`
                        );
                        this.recorder.incrementLabeledCounter(
                            'em_syncs_skipped_no_data',
                            {reason: 'no_last_sync_row'}
                        );
                        return {outcome: 'no_data'};
                    }
                    cursor = Number.parseInt(
                        lastSyncResult.rows[0].created,
                        10
                    );
                }
                recordEmSyncChannelCursor({deviceId, channel, cursor});
                pass.lap('prepare');
                // Drain the backlog this pass, lower-priority than live work.
                const {endTs} = input;
                const deadlineMs = Date.now() + CATCHUP_MAX_MS;
                const {lastGood, iters, deferred} = await runEmSyncPass({
                    startCursor: cursor,
                    endTs,
                    maxIters: catchupAllowed(deviceId) ? CATCHUP_MAX_ITERS : 1,
                    deadlineMs,
                    now: () => Date.now(),
                    pausePct: CATCHUP_POOL_USAGE_PAUSE,
                    caughtUpSlackS: CATCHUP_CAUGHTUP_SLACK_S,
                    interBatchMs: CATCHUP_INTER_BATCH_MS,
                    signal: reclaim.signal,
                    pass,
                    // A page waits for room at most until the pass deadline, so a pass never looks stuck
                    reservePage: (bookmark) =>
                        dependencies.reservePullPage(
                            emSyncDeleteAtS({
                                bookmark,
                                heldSeconds: input.heldSeconds,
                                nowS: Math.floor(Date.now() / 1000)
                            }),
                            {signal: reclaim.signal, deadlineMs}
                        ),
                    passOn: (place, bytes, bookmark) => {
                        const nowS = Math.floor(Date.now() / 1000);
                        return place.passOn(bytes, {
                            deleteAtS: emSyncDeleteAtS({
                                bookmark,
                                heldSeconds: input.heldSeconds,
                                nowS
                            }),
                            urgentBeforeS: nowS + CATCHUP_FLOOR_S
                        });
                    },
                    batchPages: tuning.energy.emSyncPullBatchPages,
                    batchMaxRows: tuning.energy.emSyncDrainerMaxRows,
                    poolPressure: dependencies.getPoolPressure,
                    latencyHot: () => catchupBrake.hot,
                    onPageMeasured: (seconds, records) =>
                        notePageCost(shellyId, deviceId, seconds, records),
                    bufferPause: () => pullPause,
                    onYield: countPullYield,
                    onInvalid: () => {
                        this.logger.warn(
                            `EM Sync: invalid RPC response for device=${deviceId} channel=${channel}`
                        );
                        this.recorder.incrementLabeledCounter(
                            'em_syncs_skipped_no_data',
                            {reason: 'invalid_rpc_response'}
                        );
                    },
                    onAcceptedCursor: (acceptedCursor) =>
                        recordEmSyncChannelCursor({
                            deviceId,
                            channel,
                            cursor: acceptedCursor
                        }),
                    fetchBlock: async (c) => {
                        const rpcStarted = Date.now();
                        const rpcResult = await shellyDev.sendRPC(
                            method,
                            endTs !== undefined && c < endTs
                                ? {id: channel, ts: c, end_ts: endTs - 1}
                                : {id: channel, ts: c},
                            false,
                            reclaim.signal
                        );
                        this.recorder.setGauge(
                            METRIC.emSyncLastRpcFetchMs,
                            Date.now() - rpcStarted
                        );
                        if (
                            !rpcResult ||
                            typeof rpcResult !== 'object' ||
                            !Array.isArray(rpcResult.keys)
                        ) {
                            return null;
                        }
                        this.recorder.incrementCounter(
                            METRIC.emSyncBlocksFetched
                        );
                        const {
                            keys,
                            data,
                            next_record_ts: nextTs
                        } = rpcResult as {
                            keys: string[];
                            data: EmDataBlock[];
                            next_record_ts: number;
                        };
                        const sampleRows = data.reduce(
                            (sum, block) => sum + (block.values?.length ?? 0),
                            0
                        );
                        this.recorder.setGauge(
                            METRIC.emSyncLastRpcRecords,
                            sampleRows
                        );
                        recordKeys.set(
                            recordKeyCacheKey(
                                shellyDev,
                                recordComponentOf(method, channel)
                            ),
                            keys
                        );
                        return {
                            keys,
                            data,
                            nextTs,
                            organizationId,
                            fence: this.connectionFence.deviceFenceById(
                                deviceId
                            )
                        };
                    },
                    // Unstored pages stop the pass so the bookmark never passes an undelivered page
                    storeBlocks: async (pages) => {
                        const queued = syncQueue.get(shellyId);
                        const collected = dependencies.findDevice(shellyId);
                        if (
                            queued?.id !== deviceId ||
                            queued.pendingReplacement !== undefined ||
                            collected?.id !== deviceId
                        ) {
                            this.recorder.incrementCounter(
                                METRIC.emSyncIdentityChangeAborts
                            );
                            this.logger.info(
                                'EM Sync: discarded stale response after identity change shellyId=%s oldDevice=%d queuedDevice=%s collectedDevice=%s',
                                shellyId,
                                deviceId,
                                queued?.id,
                                collected?.id
                            );
                            return false;
                        }
                        return storePulledBlocks({
                            fields,
                            device: deviceId,
                            channel,
                            pages: pages.map(({nextDate, block}) => ({
                                block,
                                claimedUntil: pullClaimEnd({
                                    nextDate,
                                    nextTs: block.nextTs,
                                    endTs
                                })
                            })),
                            pass
                        });
                    }
                });

                timer.mark('drain');
                this.recorder.incrementCounter(
                    METRIC.emSyncCatchupBatches,
                    iters
                );
                this.recorder.setGauge(METRIC.emSyncLastPassBlocks, iters);
                this.recorder.setGauge('em_sync_last_pass_ms', timer.totalMs());
                const passMs = timer.totalMs();
                if (passMs >= EMSYNC_PASS_SLOW_MS) {
                    this.logSlowPass(
                        this.slowPassLog.add(
                            passMs,
                            () =>
                                `device=${deviceId} channel=${channel} blocks=${iters} total=${passMs}ms ${timer.format()}`
                        )
                    );
                }
                // The rest of the pass after its last page: a yield, the pause, the bookkeeping.
                pass.lap('wait');
                this.logPullFinished(
                    this.pullFinishedLog.add(
                        passMs,
                        () =>
                            `device=${deviceId} shelly=${shellyId} channel=${channel} link=${pass.link} pages=${iters} rows=${pass.rows} from=${cursor} to=${lastGood} ${pass.format()}`
                    )
                );
                if (lastGood === undefined) {
                    if (deferred) {
                        // No database room before the deadline: channel still behind, nothing fetched
                        this.recorder.incrementCounter('em_sync_pull_deferred');
                        return {outcome: 'deferred'};
                    }
                    // Blocks pulled but none landed: a failed write or bad response, not caught up
                    if (iters > 0) {
                        this.recorder.incrementCounter(
                            METRIC.emSyncsChannelFailed
                        );
                        return {outcome: 'failed'};
                    }
                    return {outcome: 'at_edge'};
                }
                return {
                    outcome: emSyncPassOutcome({
                        lastGood,
                        cursor,
                        nowS: Math.floor(Date.now() / 1000),
                        caughtUpSlackS: CATCHUP_CAUGHTUP_SLACK_S
                    }),
                    cursor: lastGood
                };
            } catch (err) {
                // Per-channel failure isolation — siblings still complete.
                this.recorder.incrementCounter(METRIC.emSyncsChannelFailed);
                pass.lap('wait');
                this.logger.warn(
                    `EM Sync: channel failed device=${deviceId} channel=${channel} link=${pass.link} ${pass.format()}: ${err}`
                );
                return {outcome: 'failed'};
            } finally {
                clearTimeout(reclaimTimer);
            }
        };

        // Seed a 90-day bookmark for channels without one so late-added channels are not hidden
        const seedZeroDay = async (
            deviceId: number,
            channels: number[]
        ): Promise<number> => {
            const ts = day0();
            await Promise.all(
                channels.map(async (ch) => {
                    this.logger.info(
                        `Pushing zero day! for id: ${deviceId}, channel: ${ch}, ts: ${ts}`
                    );
                    if (this.recorder.isDbWritesDisabled()) {
                        this.recorder.incrementCounter(
                            METRIC.emSyncWritesSkipped
                        );
                        return;
                    }
                    return await dependencies.callDbMethod(
                        'device_em.fn_synced',
                        {
                            p_device: deviceId,
                            p_created: ts,
                            p_channel: ch
                        }
                    );
                })
            );
            return ts;
        };

        // Per-channel cursors; p_channel=-1 is MAX(created) and hid lagging sibling channels
        const resolveChannelCursors = async (input: {
            deviceId: number;
            channels: number[];
            cursorSources: EmSyncCursorSources;
        }): Promise<Map<number, number>> => {
            const {deviceId, channels, cursorSources} = input;
            let committed: Map<number, number>;
            if (cursorSources.committed) {
                committed = cursorSources.committed.get(deviceId) ?? new Map();
            } else {
                const entries = await Promise.all(
                    channels.map(async (ch) => {
                        const {rows} = await dependencies.callDbMethod(
                            'device_em.fn_last_sync',
                            {p_device: deviceId, p_channel: ch}
                        );
                        const created = rows?.[0]?.created;
                        return created === undefined
                            ? null
                            : ([ch, Number(created)] as const);
                    })
                );
                committed = new Map(
                    entries.filter((e): e is [number, number] => e !== null)
                );
            }
            return committed;
        };

        // Tell the totals job which days this meter will still send; only a forward move renews the entry.
        const publishDownload = (
            entry: EmSyncQueueEntry,
            organizationId: string | undefined
        ): void => {
            const nowMs = Date.now();
            const toS = emSyncStillComingS({
                channels: entry.syncProfile.channels,
                bookmarks: entry.bookmarks,
                movedAtS: entry.bookmarkMovedAtS,
                heldSeconds: entry.heldSeconds,
                nowS: Math.floor(nowMs / 1000)
            });
            const prev = entry.download;
            if (toS === undefined) {
                if (prev === null) return;
                entry.download = null;
                fireAndForget('em-sync-download', () =>
                    emSyncDownloads.drop(entry.id)
                );
                return;
            }
            if (prev?.toS === toS) return;
            const download = {
                organizationId,
                toS,
                movedAtMs: prev && toS < prev.toS ? prev.movedAtMs : nowMs
            };
            entry.download = download;
            fireAndForget('em-sync-download', () =>
                emSyncDownloads.set(entry.id, download)
            );
        };

        const sync = async (
            shellyId: string,
            expectedDeviceId: number,
            cursorSources: EmSyncCursorSources
        ): Promise<EmSyncChannelOutcome> => {
            const organizationId = tenantOfScope({deviceId: shellyId});
            const device = syncQueue.get(shellyId);
            const id = device?.id;
            if (!id || id !== expectedDeviceId) {
                return 'failed';
            }
            // The scheduler's own wait measure, cluster place included; the due time is whole seconds, so this is too.
            const queueS = Math.max(
                0,
                Date.now() / 1000 - device.nextEligibleTs
            );
            const startedAt = performance.now();

            // Check online FIRST — before any DB calls
            const shellyDev = dependencies.findDevice(shellyId) as
                | LiveDevice
                | undefined;
            if (!shellyDev) {
                // Device fully deleted — remove immediately (no unlock needed, entry is gone)
                syncQueue.delete(shellyId);
                pruneEmSyncDevice(id);
                this.logger.info(
                    `EM Sync: removed deleted device ${id} from sync queue`
                );
                return 'failed';
            }
            if (shellyDev.id !== id) {
                // Recreated device admitted but queue still probing: keep its data off the old identity
                unlock(shellyId, id);
                return 'failed';
            }
            if (!shellyDev.online) {
                // Device offline — apply grace period
                if (!device.offlineSince) {
                    device.offlineSince = Date.now();
                }
                if (
                    Date.now() - device.offlineSince >
                    EM_SYNC_GRACE_PERIOD_MS
                ) {
                    syncQueue.delete(shellyId);
                    pruneEmSyncDevice(id);
                    this.logger.info(
                        `EM Sync: removed device ${id} after ${EM_SYNC_GRACE_PERIOD_MS / 1000}s offline`
                    );
                } else {
                    this.recorder.incrementCounter('em_syncs_skipped_offline');
                    unlock(shellyId, id);
                }
                // An offline device is at its live edge, so use the gentle beat, not a 2s retry
                return 'no_data';
            }

            // Device is online — reset offline timer
            device.offlineSince = undefined;

            try {
                const params = device.syncProfile;
                const channels = params.channels || [];
                const chCursors = await resolveChannelCursors({
                    deviceId: id,
                    channels,
                    cursorSources
                });

                // Seed only channels missing a bookmark; whole-device seeding skips channels that have one
                const unseeded = channels.filter((ch) => !chCursors.has(ch));
                if (unseeded.length > 0) {
                    const seededAt = await seedZeroDay(id, unseeded);
                    seedMissingEmSyncCursors({
                        cursors: chCursors,
                        channels: unseeded,
                        seededAt
                    });
                    device.lastSyncedTs = seededAt;
                }

                // Gate per channel: a device-level MAX(cursor) gate left lagging siblings unpulled
                const nowS = Math.floor(Date.now() / 1000);
                const holes = cursorSources.holes.get(id) ?? new Map();
                // Only an online meter is asked; an offline one waits for the reconnect.
                const meterAt = performance.now();
                let meterAsked = false;
                for (const channel of cursorSources.meterDue.get(id) ?? []) {
                    if (!channels.includes(channel)) continue;
                    meterAsked = true;
                    const held = await checkMeterHolds({
                        device: shellyDev,
                        deviceId: id,
                        channel,
                        method: params.method
                    });
                    if (held !== undefined)
                        device.heldSeconds.set(channel, held);
                }
                const meterMs = performance.now() - meterAt;
                if (meterAsked) {
                    observeEmMeterCheck(
                        shellyDev.source ?? 'offline',
                        meterMs / 1000
                    );
                }
                device.bookmarks = new Map(chCursors);
                const dueChannels = channels.filter((ch) => {
                    const cursor = chCursors.get(ch);
                    if (holes.has(ch)) return true;
                    return (
                        cursor !== undefined &&
                        isEmPullDue({
                            cursor,
                            nowS,
                            graceS: PULL_GRACE_S,
                            forced: device.forcePull
                        })
                    );
                });
                device.forcePull = false;
                if (dueChannels.length === 0) {
                    const newest = Math.max(...chCursors.values());
                    device.lastSyncedTs = newest;
                    this.logger.info(
                        `Device: ${id} last record(${newest}) is not in the past`
                    );
                    return 'at_edge';
                }

                const fields = measurementFields(params?.phases);
                const nextStored = await readNextStored(id);
                // Channels run in parallel; one channel's error does not sink the others
                const channelResults = await Promise.all(
                    dueChannels.map((channel) =>
                        syncOneChannel({
                            deviceId: id,
                            shellyId,
                            shellyDev,
                            channel,
                            method: params.method,
                            fields,
                            prefetched: true,
                            prefetchedCursor:
                                holes.get(channel)?.from ??
                                chCursors.get(channel),
                            endTs:
                                holes.get(channel)?.to ??
                                nextStored.get(channel),
                            heldSeconds: device.heldSeconds.get(channel),
                            queueS,
                            // The meter check is its own step, so no channel pass counts it.
                            startedAt: startedAt + meterMs
                        })
                    )
                );
                dueChannels.forEach((channel, i) => {
                    const hole = holes.get(channel);
                    const moved = channelResults[i].cursor;
                    if (hole)
                        noteHolePull(
                            id,
                            channel,
                            hole,
                            channelResults[i].outcome
                        );
                    else if (moved !== undefined) {
                        if (
                            moved > (device.bookmarks.get(channel) ?? -Infinity)
                        ) {
                            device.bookmarkMovedAtS.set(channel, nowS);
                        }
                        device.bookmarks.set(channel, moved);
                    }
                });
                const outcome = deviceOutcomeOf(channelResults);
                // Freshness metric only — nothing schedules on it.
                const cursors = channelResults
                    .map((r) => r.cursor)
                    .filter((c): c is number => c !== undefined);
                if (cursors.length > 0) {
                    device.lastSyncedTs = Math.max(...cursors);
                }
                return outcome;
            } catch (e) {
                this.logger.warn('%s', e);
                this.logger.warn(`Sync error for device: ${id}`);
                return 'failed';
            } finally {
                publishDownload(device, organizationId);
                const runMs = Math.round(performance.now() - startedAt);
                this.logSyncFinished(
                    this.syncFinishedLog.add(
                        runMs,
                        () => `device=${id} ms=${runMs}`
                    )
                );
                this.recorder.incrementCounter(METRIC.emSyncsCompleted);
                unlock(shellyId, id);
            }
        };
        // Arrow members: the log lines below use the handler's logger.
        const o: EmHandler = {
            evaluate: (_m: ShellyMessageIncoming, device: LiveDevice): void => {
                noteConnection(device);
                (async () => {
                    const profile = detectSyncProfile(device);
                    if (!profile) return;
                    await addForSync(device, profile);
                })().catch((e) =>
                    this.logger.warn(
                        'EM evaluate error for %s',
                        device.shellyID,
                        {
                            err: e
                        }
                    )
                );
            },
            // Seed known EM devices into the sync queue at boot; no wait for a NotifyStatus
            seedFromDevices: async (
                devices: ReadonlyArray<LiveDevice>
            ): Promise<void> => {
                // Serial awaits made boot pay 2 DB round-trips per EM device.
                const targets = devices
                    .map((device) => ({
                        device,
                        profile: detectSyncProfile(device)
                    }))
                    .filter((t) => t.profile !== null);
                await runBoundedParallel({
                    tasks: targets,
                    run: (t) => addForSync(t.device, t.profile!),
                    concurrency: BOOT_SEED_CONCURRENCY,
                    perTaskTimeoutMs: BOOT_SEED_TASK_TIMEOUT_MS,
                    label: 'em-boot-seed'
                });
                this.recorder.incrementCounter(
                    METRIC.emSyncsSeededAtBoot,
                    targets.length
                );
                this.logger.info(
                    `EM Sync: seeded ${targets.length} device(s) at boot`
                );
            },
            acceptRecordPush(push: EmRecordPush): void {
                fireAndForget('em-record-push', () => storeRecordPush(push));
            }
        };
        return o;
    }
}
