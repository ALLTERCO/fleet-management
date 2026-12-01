// Runs the totals job each minute on one leader; the version check blocks double writes
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {emSyncDownloads} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {isSerializationFailure} from '@platform/shared/services/postgresErrorClass';

import {reportJobDbCaller} from '../../adapters/repositories/energyRepository';
import {EnergyTotalsJobService} from '../services/energy/energyTotalsJobService';
import {METRIC} from '../types/energyMetrics.types';

import type {EnergyTotalsJobDeps} from '../types/energyTotalsJobService.types';

const LEADER_NAME = 'energy-totals-job';
const INTERVAL_MS = 60_000;
// A catch-up run stops before the next tick, so a lost lease is noticed within a minute.
const RUN_BUDGET_MS = 50_000;

/** Background work with a start and a stop, as the app boot drives it. */
interface EnergyTotalsBackgroundWork {
    start(): void;
    stop(): void;
}

/** Energy totals scheduler: one leader-gated run every minute. */
@Injectable()
export class EnergyTotalsScheduler implements EnergyTotalsBackgroundWork {
    private readonly logger = getLogger('EnergyTotalsScheduler');
    private timer: NodeJS.Timeout | null = null;
    private running = false;
    private busy = false;

    constructor(
        private readonly job: EnergyTotalsJobService,
        private readonly leaderGate: LeaderGate,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public defaultEnergyTotalsJobDeps(): EnergyTotalsJobDeps {
        const deadline = performance.now() + RUN_BUDGET_MS;
        return {
            // A rebuild reads raw power for whole device-days, so it runs under the export statement limit, not the 30 s interactive one.
            callDb: async (method, params) =>
                (await (await reportJobDbCaller())(method, params)) ??
                undefined,
            query: queryRows,
            horizonDays: tuning.energy.totalsHorizonDays,
            batchDeviceDays: tuning.energy.totalsBatchDeviceDays,
            readDownloads: () => emSyncDownloads.readAll(),
            keepGoing: () =>
                this.leaderGate.isLeader(LEADER_NAME) &&
                performance.now() < deadline
        };
    }

    public start(): void {
        if (this.running) {
            this.logger.warn('energy totals scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.runOnce(this.defaultEnergyTotalsJobDeps(), Date.now());
        }, INTERVAL_MS);
        this.timer.unref?.();
        this.logger.info(
            'energy totals scheduler started (interval=%dms)',
            INTERVAL_MS
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.logger.info('energy totals scheduler stopped');
    }

    /** One leader-gated run without a timer. */
    public async runOnce(
        deps: EnergyTotalsJobDeps,
        nowMs: number
    ): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME) || this.busy) return;
        this.busy = true;
        try {
            await this.runEnergyTotalsTick(deps, nowMs);
        } finally {
            this.busy = false;
        }
    }

    /** One totals run with its counters and gauges; the caller does the leader and busy checks. */
    private async runEnergyTotalsTick(
        deps: EnergyTotalsJobDeps,
        nowMs: number
    ): Promise<void> {
        const startedAt = performance.now();
        try {
            const run = await this.job.runEnergyTotalsJob(nowMs, deps);
            this.observabilityRecorder.incrementCounter(
                METRIC.energyTotalsRowsWrittenTotal,
                run.rowsWritten
            );
            this.observabilityRecorder.setGauge(
                METRIC.energyTotalsLogRows,
                run.logRows
            );
            if (run.completeToMs !== null) {
                this.observabilityRecorder.setGauge(
                    METRIC.energyTotalsLagSeconds,
                    Math.max(0, (nowMs - run.completeToMs) / 1000)
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.energyTotalsJobErrorsTotal
            );
            // A lost lock (a device purge holds the tenant key) is retried on the next tick.
            const log = isSerializationFailure(err)
                ? this.logger.warn
                : this.logger.error;
            log.call(this.logger, 'energy totals job failed: %s', err);
        } finally {
            this.observabilityRecorder.setGauge(
                METRIC.energyTotalsJobSeconds,
                (performance.now() - startedAt) / 1000
            );
        }
    }
}
