// Runs the stored hourly, daily and monthly sensor rows job once a minute on
// one leader. A second leader's rebuild of the same day fails on the unique
// key and rolls back, so it never writes twice.

import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {runSensorTotalsJob} from '../services/sensor/sensorTotalsJob';

const LEADER_NAME = 'sensor-totals-job';
const INTERVAL_MS = 60_000;
// A catch-up run stops before the next tick, so a lost lease is noticed within a minute.
const RUN_BUDGET_MS = 50_000;
// A sensor device-day is at most 96 rows per series; energy's default batch size suits it too.
const BATCH_DEVICE_DAYS = 300;

/** Background work with a start and a stop, as the app boot drives it. */
export interface SensorTotalsBackgroundWork {
    start(): void;
    stop(): void;
}

/** Owns the sensor totals timer and its busy flag. */
@Injectable()
export class SensorTotalsScheduler implements SensorTotalsBackgroundWork {
    private readonly logger = getLogger('SensorTotalsScheduler');
    private timer: NodeJS.Timeout | null = null;
    private busy = false;

    public constructor(
        private readonly leaderGate: LeaderGate,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(): void {
        if (this.timer) return;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.runOnce(Date.now());
        }, INTERVAL_MS);
        this.timer.unref?.();
        this.logger.info(
            'sensor totals scheduler started (interval=%dms)',
            INTERVAL_MS
        );
    }

    public stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    private async runOnce(nowMs: number): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME) || this.busy) return;
        this.busy = true;
        const deadline = performance.now() + RUN_BUDGET_MS;
        try {
            const run = await runSensorTotalsJob(nowMs, {
                callDb: PostgresProvider.callMethod,
                batchDeviceDays: BATCH_DEVICE_DAYS,
                keepGoing: () =>
                    this.leaderGate.isLeader(LEADER_NAME) &&
                    performance.now() < deadline
            });
            if (run.completeToMs !== null) {
                this.observabilityRecorder.setGauge(
                    'sensor_totals_lag_seconds',
                    Math.max(0, (nowMs - run.completeToMs) / 1000)
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'sensor_totals_job_errors_total'
            );
            this.logger.error('sensor totals job failed', {err});
        } finally {
            this.busy = false;
        }
    }
}
