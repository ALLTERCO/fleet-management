// Runs the billing-day cost job each minute on one leader; version check stops double adds
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    callMethod,
    withQueryTransaction
} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CostDayJobService} from '../services/energy/costDayJobService';
import {reportTimezoneFor} from '../services/ports/reportSettings.slot';
import {METRIC} from '../types/energyMetrics.types';

import type {CostDayJobDeps} from '../types/energyCostDayJobService.types';

const LEADER_NAME = 'energy-cost-day-job';
// Blocks close every 15 minutes; a minute keeps today's row within one block of the edge.
const INTERVAL_MS = 60_000;

/** Background work with a start and a stop, as the app boot drives it. */
interface EnergyCostDayBackgroundWork {
    start(): void;
    stop(): void;
}

export function defaultCostDayJobDeps(): CostDayJobDeps {
    return {
        callDb: callMethod,
        transaction: (work) =>
            withQueryTransaction((tx) =>
                work((sql, params) => tx.query(sql, params))
            ),
        organizationZone: (organizationId) =>
            reportTimezoneFor(organizationId, undefined),
        horizonDays: tuning.energy.costDayHorizonDays
    };
}

/** Energy cost day scheduler: one leader-gated run every minute. */
@Injectable()
export class EnergyCostDayScheduler implements EnergyCostDayBackgroundWork {
    private readonly logger = getLogger('EnergyCostDayScheduler');
    private timer: NodeJS.Timeout | null = null;
    private running = false;
    private busy = false;

    constructor(
        private readonly costDayJob: CostDayJobService,
        private readonly leaderGate: LeaderGate,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(): void {
        if (this.running) {
            this.logger.warn('energy cost day scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.runOnce(defaultCostDayJobDeps(), Date.now());
        }, INTERVAL_MS);
        this.timer.unref?.();
        this.logger.info(
            'energy cost day scheduler started (interval=%dms)',
            INTERVAL_MS
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.logger.info('energy cost day scheduler stopped');
    }

    /** One leader-gated run, skipped while the previous one is still busy. */
    public async runOnce(deps: CostDayJobDeps, nowMs: number): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME) || this.busy) return;
        this.busy = true;
        try {
            await this.runEnergyCostDayTick(deps, nowMs);
        } finally {
            this.busy = false;
        }
    }

    /** One cost-day run with its counters and gauges; the caller does the leader and busy checks. */
    private async runEnergyCostDayTick(
        deps: CostDayJobDeps,
        nowMs: number
    ): Promise<void> {
        const startedAt = performance.now();
        try {
            const run = await this.costDayJob.runCostDayJob(nowMs, deps);
            if (!run.committed) {
                this.observabilityRecorder.incrementCounter(
                    METRIC.energyCostDayJobSkippedTotal
                );
            }
            this.observabilityRecorder.incrementCounter(
                METRIC.energyCostDayRowsWrittenTotal,
                run.rowsWritten
            );
            this.observabilityRecorder.incrementCounter(
                METRIC.energyCostDayDaysLoggedTotal,
                run.daysLogged
            );
            this.observabilityRecorder.incrementCounter(
                METRIC.energyCostDayOrgErrorsTotal,
                run.orgErrors
            );
            this.observabilityRecorder.setGauge(
                METRIC.energyCostDayLogRows,
                run.logRows
            );
            if (run.completeToMs !== null) {
                this.observabilityRecorder.setGauge(
                    METRIC.energyCostDayLagSeconds,
                    Math.max(0, (nowMs - run.completeToMs) / 1000)
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.energyCostDayJobErrorsTotal
            );
            this.logger.error('stored billing-day cost job failed', {err});
        } finally {
            this.observabilityRecorder.setGauge(
                METRIC.energyCostDayJobSeconds,
                (performance.now() - startedAt) / 1000
            );
        }
    }
}
