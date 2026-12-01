import {setTimeout as delay} from 'node:timers/promises';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {runAsDbWorkload} from '@platform/database/services/databaseDbWorkPriority.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {IntervalSampler} from '@platform/shared/services/intervalSampler';
import {getLogger} from '@platform/shared/services/logging/logger';
import {isSerializationFailure} from '@platform/shared/services/postgresErrorClass';

import {EmSyncStream} from '../services/device/emSyncStream';
import {METRIC} from '../types/energyMetrics.types';
import {nonnegativeNumber, rowCount} from '../utils/energyRollup.util';

import type {
    BacklogSplitRow,
    RollupBatchResult
} from '../types/energyRollup.types';

const BUFFER_AGE_READ_TIMEOUT_MS = 1_000;
// A device purge holds its tenant's owner key, so a lost lock is retried; one warning a minute carries the count.
const LOCK_CONFLICT_WARN_EVERY_MS = 60_000;

type RollupDbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows?: unknown[]} | null | undefined>;

type RollupSleep = (ms: number, signal: AbortSignal) => Promise<void>;

// Age of the oldest pushed EM record still waiting in the buffer, null when it is empty.
type BufferAge = () => Promise<number | null>;

class RollupResultError extends Error {
    readonly code: string;

    constructor(code: 'EM_ROLLUP_INVALID_RESULT' | 'EM_ROLLUP_INVALID_HEALTH') {
        super(code);
        this.name = 'RollupResultError';
        this.code = code;
    }
}

function processedCount(
    result: {rows?: unknown[]} | null | undefined
): RollupBatchResult {
    const row = result?.rows?.[0];
    const completed = rowCount(row, 'completed');
    const blocked = rowCount(row, 'blocked');
    if (
        result?.rows?.length !== 1 ||
        completed === undefined ||
        blocked === undefined
    ) {
        throw new RollupResultError('EM_ROLLUP_INVALID_RESULT');
    }
    return {completed, blocked};
}

// Completed keys by the source the projection saved them from.
function completedBySource(
    result: {rows?: unknown[]} | null | undefined
): Record<'em_sync' | 'live', number> {
    const row = result?.rows?.[0];
    const emSync = rowCount(row, 'completed_em_sync');
    const live = rowCount(row, 'completed_live');
    if (emSync === undefined || live === undefined) {
        throw new RollupResultError('EM_ROLLUP_INVALID_RESULT');
    }
    return {em_sync: emSync, live};
}

// One hour per channel per sweep call, so a worker outage is caught up in bounded transactions.
const SWEEP_BUCKETS_PER_CHANNEL = 4;

// Reasons fn_project_rollup_keys holds work with; each is reported, 0 when absent.
const ROLLUP_HOLD_REASONS = [
    'missing_input',
    'conflicting_input',
    'incomplete_history'
] as const;

function backlogSplitRow(row: unknown): BacklogSplitRow {
    const fields =
        row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
    const {state, reason} = fields;
    const buckets = nonnegativeNumber(fields.buckets);
    const oldestAgeSeconds = nonnegativeNumber(fields.oldest_age_seconds);
    const unblocked = state === 'ready' || state === 'scheduled';
    const knownState = unblocked || state === 'held' || state === 'abandoned';
    const reasonValid =
        unblocked || (typeof reason === 'string' && reason !== '');
    if (
        !knownState ||
        !reasonValid ||
        buckets === undefined ||
        !Number.isSafeInteger(buckets) ||
        oldestAgeSeconds === undefined
    ) {
        throw new RollupResultError('EM_ROLLUP_INVALID_HEALTH');
    }
    return {
        state,
        reason: typeof reason === 'string' ? reason : null,
        buckets,
        oldestAgeSeconds
    };
}

function publishBacklogSplit(
    rows: readonly BacklogSplitRow[],
    recorder: ObservabilityRecorder
): void {
    const ready = rows.find((row) => row.state === 'ready');
    recorder.setGauge(METRIC.emRollupReadyBuckets, ready?.buckets ?? 0);
    recorder.setGauge(
        METRIC.emRollupReadyOldestAgeSeconds,
        ready?.oldestAgeSeconds ?? 0
    );
    recorder.setGauge(
        METRIC.emRollupScheduledBuckets,
        rows.find((row) => row.state === 'scheduled')?.buckets ?? 0
    );
    const reasons = new Set<string>(ROLLUP_HOLD_REASONS);
    for (const row of rows) if (row.reason) reasons.add(row.reason);
    for (const reason of reasons) {
        const held = rows.find(
            (row) => row.state === 'held' && row.reason === reason
        );
        const abandoned = rows.find(
            (row) => row.state === 'abandoned' && row.reason === reason
        );
        recorder.setLabeledGauge(
            'em_rollup_held_buckets',
            {reason},
            held?.buckets ?? 0
        );
        recorder.setLabeledGauge(
            'em_rollup_held_oldest_bucket_age_seconds',
            {reason},
            held?.oldestAgeSeconds ?? 0
        );
        recorder.setLabeledGauge(
            'em_rollup_abandoned_buckets',
            {reason},
            abandoned?.buckets ?? 0
        );
    }
}

export class EnergyRollupWorker {
    private readonly logger = getLogger('energy-rollup-worker');
    readonly #callDb: RollupDbCaller;
    readonly #observeBacklog: boolean;
    readonly #pollMs: number;
    readonly #idlePollMaxMs: number;
    readonly #sleep: RollupSleep;
    readonly #random: () => number;
    readonly #bufferAgeMs: BufferAge;
    private readonly recorder: ObservabilityRecorder;
    #running = false;
    #loop?: Promise<void>;
    #abort?: AbortController;
    #lastHealthAt = Number.NEGATIVE_INFINITY;
    #lastSweepAt = Number.NEGATIVE_INFINITY;
    readonly #lockConflicts = new IntervalSampler(
        () => LOCK_CONFLICT_WARN_EVERY_MS
    );

    constructor(
        callDb: RollupDbCaller,
        options: {
            recorder: ObservabilityRecorder;
            observeBacklog?: boolean;
            pollMs?: number;
            idlePollMaxMs?: number;
            sleep?: RollupSleep;
            random?: () => number;
            bufferAgeMs?: BufferAge;
        }
    ) {
        this.#callDb = callDb;
        this.recorder = options.recorder;
        this.#observeBacklog = options.observeBacklog ?? true;
        this.#pollMs = options.pollMs ?? tuning.energy.rollupPollMs;
        this.#idlePollMaxMs = Math.max(
            this.#pollMs,
            options.idlePollMaxMs ?? tuning.energy.rollupIdlePollMaxMs
        );
        this.#sleep =
            options.sleep ?? ((ms, signal) => delay(ms, undefined, {signal}));
        this.#random = options.random ?? Math.random;
        this.#bufferAgeMs = options.bufferAgeMs ?? (async () => null);
    }

    // Minutes still in the push buffer are not late: their blocks stay open until the drain
    async #closeGraceMs(): Promise<number> {
        try {
            // Bounded: the shared Redis client has no command timeout, and a hung read must not stall closing.
            const age = await Promise.race([
                this.#bufferAgeMs(),
                delay(BUFFER_AGE_READ_TIMEOUT_MS, undefined, {ref: false}).then(
                    () => {
                        throw new Error('em-sync buffer age read timed out');
                    }
                )
            ]);
            // Capped, so a stuck stream head cannot hold buckets open for long.
            const extra = Math.min(
                Math.max(0, age ?? 0),
                tuning.energy.rollupCloseBufferMaxMs
            );
            return tuning.energy.rollupCloseGraceMs + extra;
        } catch (error) {
            // Closing early only costs rebuilds when the minutes arrive; it never loses one.
            this.logger.warn(
                'em-sync buffer age read failed; close uses the plain grace',
                {err: error}
            );
            return tuning.energy.rollupCloseGraceMs;
        }
    }

    start(): void {
        if (this.#loop) return;
        this.#running = true;
        this.#abort = new AbortController();
        this.#lastHealthAt = Number.NEGATIVE_INFINITY;
        this.#lastSweepAt = Number.NEGATIVE_INFINITY;
        this.#loop = this.#run(this.#abort.signal);
    }

    async stop(): Promise<void> {
        this.#running = false;
        this.#abort?.abort();
        await this.#loop;
        this.#loop = undefined;
    }

    async processOnce(): Promise<RollupBatchResult> {
        const started = performance.now();
        const result = await this.#callDb('device_em.fn_rollup_due_batch', {
            p_limit: tuning.energy.rollupBatchSize
        });
        const batch = processedCount(result);
        const bySource = completedBySource(result);
        const count = batch.completed;
        this.recorder.incrementCounter(
            METRIC.emRollupBlockedTotal,
            batch.blocked
        );
        for (const [sourceKind, keys] of Object.entries(bySource)) {
            if (keys === 0) continue;
            this.recorder.incrementLabeledCounter(
                'em_rollup_completed_keys_total',
                {source_kind: sourceKind},
                keys
            );
        }
        const elapsedSeconds = (performance.now() - started) / 1_000;
        this.recorder.setGauge(
            METRIC.emRollupBatchDurationSeconds,
            elapsedSeconds
        );
        this.recorder.setGauge(
            METRIC.emRollupLastSuccessTimestampSeconds,
            Math.floor(Date.now() / 1000)
        );
        if (count > 0) {
            this.recorder.incrementCounter(METRIC.emRollupBatchesTotal);
            this.recorder.setGauge(
                METRIC.emRollupLastProgressTimestampSeconds,
                Math.floor(Date.now() / 1000)
            );
        }
        this.recorder.setGauge(
            METRIC.emRollupBucketsPerSecond,
            elapsedSeconds > 0 ? count / elapsedSeconds : count
        );
        return batch;
    }

    // Closes blocks of silent channels (EM writes close their own); returns moved cursors
    async sweepClosedOnce(): Promise<number> {
        const result = await this.#callDb('device_em.fn_em_close_sweep_v7', {
            p_close_grace_ms: await this.#closeGraceMs(),
            // Bounded per call: a tenth of the rollup batch size in channels, each at most an hour of blocks.
            p_limit: Math.max(
                1,
                Math.floor(tuning.energy.rollupBatchSize / 10)
            ),
            p_max_buckets: SWEEP_BUCKETS_PER_CHANNEL
        });
        const channels = rowCount(result?.rows?.[0], 'channels');
        const blocks = rowCount(result?.rows?.[0], 'blocks');
        if (
            result?.rows?.length !== 1 ||
            channels === undefined ||
            blocks === undefined
        ) {
            throw new RollupResultError('EM_ROLLUP_INVALID_RESULT');
        }
        if (blocks > 0) {
            this.recorder.incrementLabeledCounter(
                'em_rollup_completed_keys_total',
                {source_kind: 'em_sync'},
                blocks
            );
        }
        return channels;
    }

    // How far the close cursors lag; a failed read is logged and leaves the queue health as it is.
    async observeCloseLag(): Promise<void> {
        try {
            const lag = (
                await this.#callDb('device_em.fn_em_close_lag_stats', {
                    p_close_grace_ms: await this.#closeGraceMs()
                })
            )?.rows?.[0];
            const behind = rowCount(lag, 'channels_behind');
            const oldestCursorAge = nonnegativeNumber(
                lag && typeof lag === 'object' && 'oldest_age_seconds' in lag
                    ? lag.oldest_age_seconds
                    : undefined
            );
            if (behind === undefined || oldestCursorAge === undefined) {
                throw new RollupResultError('EM_ROLLUP_INVALID_HEALTH');
            }
            this.recorder.setGauge(METRIC.emCloseChannelsBehind, behind);
            this.recorder.setGauge(
                METRIC.emCloseOldestCursorAgeSeconds,
                oldestCursorAge
            );
        } catch (error) {
            this.logger.warn('EM close lag read failed', {err: error});
        }
    }

    async observeHealth(): Promise<void> {
        try {
            const result = await this.#callDb(
                'device_em.fn_rollup_dirty_stats',
                {}
            );
            const row = result?.rows?.[0];
            const count = nonnegativeNumber(
                row && typeof row === 'object' && 'dirty_count' in row
                    ? row.dirty_count
                    : undefined
            );
            const age = nonnegativeNumber(
                row && typeof row === 'object' && 'oldest_age_seconds' in row
                    ? row.oldest_age_seconds
                    : undefined
            );
            if (
                result?.rows?.length !== 1 ||
                count === undefined ||
                !Number.isSafeInteger(count) ||
                age === undefined
            ) {
                throw new RollupResultError('EM_ROLLUP_INVALID_HEALTH');
            }
            const split = await this.#callDb(
                'device_em.fn_rollup_backlog_stats',
                {}
            );
            const splitRows = (split?.rows ?? []).map(backlogSplitRow);
            this.recorder.setGauge(METRIC.emRollupDirtyBuckets, count);
            this.recorder.setGauge(METRIC.emRollupOldestDirtyAgeSeconds, age);
            publishBacklogSplit(splitRows, this.recorder);
            this.recorder.setGauge(METRIC.emRollupHealthValid, 1);
            this.recorder.setGauge(
                METRIC.emRollupHealthLastSuccessTimestampSeconds,
                Math.floor(Date.now() / 1000)
            );
        } catch (error) {
            this.recorder.setGauge(METRIC.emRollupHealthValid, 0);
            this.recorder.incrementCounter(METRIC.emRollupHealthFailuresTotal);
            throw error;
        }
    }

    #reportFailure(what: string, error: unknown): void {
        this.recorder.incrementCounter(METRIC.emRollupFailuresTotal);
        if (!isSerializationFailure(error)) {
            this.logger.error(what, {err: error});
            return;
        }
        const count = this.#lockConflicts.sample();
        if (count === null) return;
        this.logger.warn(
            '%s: tenant key busy (40001), retrying (%d since the last warning): %s',
            what,
            count,
            error instanceof Error ? error.message : String(error)
        );
    }

    async #run(signal: AbortSignal): Promise<void> {
        let idleDelayMs = this.#pollMs;
        let retryDelayMs = this.#pollMs;
        while (this.#running) {
            let waitMs = 0;
            let idle = false;
            try {
                const batch = await this.processOnce();
                retryDelayMs = this.#pollMs;
                if (batch.completed === 0 && batch.blocked === 0) {
                    idle = true;
                    waitMs = idleDelayMs;
                    idleDelayMs = Math.min(
                        this.#idlePollMaxMs,
                        idleDelayMs * 2
                    );
                } else {
                    idleDelayMs = this.#pollMs;
                }
            } catch (error) {
                this.#reportFailure('rollup failed', error);
                idleDelayMs = this.#pollMs;
                waitMs = Math.max(
                    this.#pollMs,
                    retryDelayMs * (0.5 + this.#random() / 2)
                );
                retryDelayMs = Math.min(this.#idlePollMaxMs, retryDelayMs * 2);
            }
            const now = Date.now();
            // One worker per process sweeps; channels another process holds are skipped there.
            if (
                this.#running &&
                this.#observeBacklog &&
                now - this.#lastSweepAt >= tuning.energy.rollupHealthIntervalMs
            ) {
                this.#lastSweepAt = now;
                try {
                    // Cursors still moving means more is behind: skip idle wait so live and PM keys keep turn
                    if ((await this.sweepClosedOnce()) > 0) {
                        this.#lastSweepAt = Number.NEGATIVE_INFINITY;
                        if (idle) {
                            waitMs = 0;
                            idleDelayMs = this.#pollMs;
                        }
                    }
                } catch (error) {
                    this.#reportFailure('rollup close sweep failed', error);
                }
            }
            if (
                this.#running &&
                this.#observeBacklog &&
                now - this.#lastHealthAt >= tuning.energy.rollupHealthIntervalMs
            ) {
                this.#lastHealthAt = now;
                try {
                    await this.observeHealth();
                } catch (error) {
                    this.logger.error('rollup health read failed', {
                        err: error
                    });
                }
                await this.observeCloseLag();
            }
            if (this.#running && waitMs > 0) {
                try {
                    await this.#sleep(waitMs, signal);
                } catch (error) {
                    if (!signal.aborted) throw error;
                }
            }
        }
    }
}

/** The process's rollup loops as app boot and shutdown use them. */
interface EnergyRollupWorkerPool {
    start(callDb: RollupDbCaller): void;
    stop(): Promise<void>;
}

/** Starts and stops the process's rollup loops. */
@Injectable()
export class EnergyRollupWorkers implements EnergyRollupWorkerPool {
    private readonly logger = getLogger('energy-rollup-worker');
    private active: EnergyRollupWorker[] = [];

    public constructor(
        private readonly emSyncStream: EmSyncStream,
        private readonly recorder: ObservabilityRecorder
    ) {}

    public start(callDb: RollupDbCaller): void {
        if (this.active.length > 0) return;
        this.active = this.createEnergyRollupWorkers(
            callDb,
            tuning.energy.rollupWorkers
        );
        this.logger.info('starting %d rollup worker(s)', this.active.length);
        for (const worker of this.active) worker.start();
    }

    public async stop(): Promise<void> {
        const stopping = this.active;
        this.active = [];
        await Promise.all(stopping.map((worker) => worker.stop()));
    }

    public createEnergyRollupWorkers(
        callDb: RollupDbCaller,
        count: number
    ): EnergyRollupWorker[] {
        const capped = asRollupWork(callDb);
        return Array.from(
            {length: Math.max(1, Math.min(2, Math.floor(count)))},
            (_, index) =>
                new EnergyRollupWorker(capped, {
                    recorder: this.recorder,
                    observeBacklog: index === 0,
                    bufferAgeMs: () =>
                        this.emSyncStream.getEmSyncStream().oldestAgeMs()
                })
        );
    }
}

// Rollup reads and writes are capped on the shared pool (FM_DB_ROLLUP_MAX_CONNECTIONS).
function asRollupWork(callDb: RollupDbCaller): RollupDbCaller {
    return (method, params) =>
        runAsDbWorkload('rollup', () => callDb(method, params));
}
