import {
    BASELINE_CHANNEL_ENERGY_TAGS,
    BASELINE_SENSOR_KINDS
} from '@contracts/_baselineTags';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    extractScalarNumber,
    queryRows,
    rawCall
} from '@platform/database/PostgresProvider';
import {incrementCounter} from '@platform/observability/Observability';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {hourInZone} from '@platform/shared/services/localTimeInZone';
import {getLogger} from '@platform/shared/services/logging/logger';
import {logTenantEvent} from '@platform/shared/services/logging/tenantLogEvent';
import {runInTenantScope} from '@platform/shared/services/logScope';

import {reportTimezoneFor} from '../services/ports/reportSettings.slot';
import {METRIC} from '../types/energyMetrics.types';
import {
    batches,
    insideRunWindow,
    isDue
} from '../utils/energyBaselineScheduler.util';

import type {
    BaselineTickDeps,
    DeviceBaselineStatus
} from '../types/energyBaselineScheduler.types';

const LEADER_NAME = 'hour-of-week-baseline-scheduler';

/** The baseline scheduler's lifecycle, as the app boot and tests drive it. */
interface BaselineSchedulerLifecycle {
    start(): void;
    stop(): void;
    isRunning(): boolean;
}

interface BatchStepDeps {
    recordResiduals: (
        organizationId: string,
        devices: readonly number[],
        timezone: string
    ) => Promise<number>;
    detectChangePoints: (
        organizationId: string,
        devices: readonly number[],
        timezone: string
    ) => Promise<number>;
    rebuild: (
        organizationId: string,
        devices: readonly number[],
        timezone: string
    ) => Promise<number>;
    rebuildTempBands: (
        organizationId: string,
        devices: readonly number[],
        timezone: string
    ) => Promise<number>;
}

interface BaselineTickResult {
    organizationsProcessed: number;
    organizationsSkipped: number;
    rowsWritten: number;
    failures: number;
    budgetExhausted: boolean;
}

export async function runBatchSteps(
    steps: BatchStepDeps,
    organizationId: string,
    devices: readonly number[],
    timezone: string
): Promise<number> {
    const residuals = await steps.recordResiduals(
        organizationId,
        devices,
        timezone
    );
    const changes = await steps.detectChangePoints(
        organizationId,
        devices,
        timezone
    );
    incrementCounter(METRIC.baselineResidualDaysWritten, residuals);
    if (changes > 0) {
        incrementCounter(METRIC.baselineChangePointsDetected, changes);
    }
    const normal = await steps.rebuild(organizationId, devices, timezone);
    const banded = await steps.rebuildTempBands(
        organizationId,
        devices,
        timezone
    );
    return normal + banded;
}

async function listDevices(
    organizationId: string,
    timezone: string,
    now: number
): Promise<number[]> {
    const rows = await queryRows<{id: number}>(
        `WITH bounds AS (
             SELECT date_trunc('day', $3::TIMESTAMPTZ AT TIME ZONE $2)
                        AT TIME ZONE $2 AS to_ts
         )
         SELECT d.id
           FROM bounds w,
                device.list d
           LEFT JOIN fm.hour_of_week_baseline baseline
             ON baseline.organization_id = d.organization_id
            AND baseline.device = d.id
          WHERE d.organization_id = $1
            AND (
                EXISTS (
                    SELECT 1
                      FROM device_em.energy_15min e
                     WHERE e.device = d.id
                       AND e.bucket >= w.to_ts - make_interval(days => $4)
                       AND e.bucket < w.to_ts
                       AND e.tag = ANY($5::VARCHAR(30)[])
                )
                OR EXISTS (
                    SELECT 1
                      FROM device_em.logical_energy_15min p
                     WHERE p.device = d.id
                       AND p.bucket >= w.to_ts - make_interval(days => $4)
                       AND p.bucket < w.to_ts
                       AND p.tag IN ('power', 'total_power')
                       AND p.commodity = 'electricity'
                       AND p.electrical_source IS NOT DISTINCT FROM 'ac_mains'
                       AND p.sample_count > 0
                )
                OR EXISTS (
                    SELECT 1
                      FROM device_sensor.numeric_15min n
                     WHERE n.device = d.id
                       AND n.bucket >= w.to_ts - make_interval(days => $4)
                       AND n.bucket < w.to_ts
                       AND n.source <> 'internal'
                       AND n.kind = ANY($6::VARCHAR(24)[])
                       AND n.sample_count > 0
                )
            )
          GROUP BY d.id
          ORDER BY MAX(baseline.computed_at) ASC NULLS FIRST, d.id`,
        [
            organizationId,
            timezone,
            new Date(now),
            tuning.baseline.windowDays,
            [...BASELINE_CHANNEL_ENERGY_TAGS],
            [...BASELINE_SENSOR_KINDS]
        ]
    );
    return rows.map((row) => Number(row.id)).filter(Number.isInteger);
}

/** Hour-of-week baseline rebuild on an interval; the app boot starts and stops it. */
@Injectable()
export class BaselineScheduler implements BaselineSchedulerLifecycle {
    private static readonly productionSteps: BatchStepDeps = {
        recordResiduals: async (organizationId, devices, timezone) =>
            extractScalarNumber(
                await rawCall('fm.fn_baseline_record_residuals', {
                    p_organization_id: organizationId,
                    p_devices: [...devices],
                    p_energy_tags: [...BASELINE_CHANNEL_ENERGY_TAGS],
                    p_sensor_kinds: [...BASELINE_SENSOR_KINDS],
                    p_include_power: true,
                    p_tz: timezone,
                    p_days: tuning.baseline.residualDays,
                    p_min_weeks: tuning.baseline.minWeeks,
                    p_now: new Date()
                })
            ),
        detectChangePoints: async (organizationId, devices, timezone) =>
            extractScalarNumber(
                await rawCall('fm.fn_baseline_detect_change_points', {
                    p_organization_id: organizationId,
                    p_devices: [...devices],
                    p_tz: timezone,
                    p_lookback_days: tuning.baseline.windowDays,
                    p_k: tuning.baseline.cusumK,
                    p_h: tuning.baseline.cusumH,
                    p_min_days: tuning.baseline.minResidualDays,
                    p_now: new Date()
                })
            ),
        rebuild: async (organizationId, devices, timezone) =>
            extractScalarNumber(
                await rawCall('fm.fn_rebuild_hour_of_week_baseline', {
                    p_organization_id: organizationId,
                    p_devices: [...devices],
                    p_energy_tags: [...BASELINE_CHANNEL_ENERGY_TAGS],
                    p_sensor_kinds: [...BASELINE_SENSOR_KINDS],
                    p_include_power: true,
                    p_tz: timezone,
                    p_window_days: tuning.baseline.windowDays,
                    p_weekend_dows: [...tuning.baseline.weekendDows],
                    p_graduate_weeks: tuning.baseline.graduateWeeks,
                    p_now: new Date()
                })
            ),
        rebuildTempBands: async (organizationId, devices, timezone) =>
            extractScalarNumber(
                await rawCall('fm.fn_rebuild_baseline_temp_bands', {
                    p_organization_id: organizationId,
                    p_devices: [...devices],
                    p_energy_tags: [...BASELINE_CHANNEL_ENERGY_TAGS],
                    p_sensor_kinds: [...BASELINE_SENSOR_KINDS],
                    p_include_power: true,
                    p_tz: timezone,
                    p_window_days: tuning.baseline.windowDays,
                    p_weekend_dows: [...tuning.baseline.weekendDows],
                    p_now: new Date()
                })
            )
    };

    private readonly logger = getLogger('BaselineScheduler');
    private timer: NodeJS.Timeout | null = null;
    private running = false;
    private tickInProgress = false;
    private registered = false;

    public constructor(
        private readonly leaderGate: LeaderGate,
        private readonly devicesRead: DevicesReportReadFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public async runBaselineTick(
        deps: BaselineTickDeps
    ): Promise<BaselineTickResult> {
        const clock = deps.clock ?? (() => Date.now());
        const deadline = clock() + deps.maxTickDurationMs;
        const result: BaselineTickResult = {
            organizationsProcessed: 0,
            organizationsSkipped: 0,
            rowsWritten: 0,
            failures: 0,
            budgetExhausted: false
        };

        for (const organizationId of await deps.listOrganizations()) {
            if (clock() >= deadline) {
                result.budgetExhausted = true;
                break;
            }
            await runInTenantScope(organizationId, async () => {
                try {
                    const timezone = await deps.resolveTimezone(organizationId);
                    const localHour = Math.floor(
                        hourInZone(new Date(deps.now), timezone)
                    );
                    if (
                        !insideRunWindow(
                            localHour,
                            deps.runFromHour,
                            deps.runToHour
                        )
                    ) {
                        result.organizationsSkipped += 1;
                        return;
                    }
                    const devices = await deps.listDevices(
                        organizationId,
                        timezone,
                        deps.now
                    );
                    const statuses = await deps.lastComputedAt(
                        organizationId,
                        devices
                    );
                    const statusByDevice = new Map(
                        statuses.map((status) => [
                            status.device,
                            status.computedAtMs
                        ])
                    );
                    const dueDevices = devices.filter((device) =>
                        isDue(
                            statusByDevice.get(device) ?? null,
                            deps.now,
                            deps.minRecomputeIntervalMs
                        )
                    );
                    if (dueDevices.length === 0) {
                        result.organizationsSkipped += 1;
                        return;
                    }
                    for (const batch of batches(
                        dueDevices,
                        deps.deviceBatchSize
                    )) {
                        if (clock() >= deadline) {
                            result.budgetExhausted = true;
                            break;
                        }
                        result.rowsWritten += await deps.processBatch(
                            organizationId,
                            batch,
                            timezone
                        );
                    }
                    if (!result.budgetExhausted)
                        result.organizationsProcessed += 1;
                } catch (err) {
                    result.failures += 1;
                    this.observabilityRecorder.incrementCounter(
                        METRIC.baselineRebuildErrors
                    );
                    this.logger.error(
                        'baseline rebuild failed for org %s',
                        organizationId,
                        {err}
                    );
                    logTenantEvent(
                        this.logger,
                        'error',
                        organizationId,
                        'baseline_rebuild_failed',
                        err
                    );
                }
            });
        }
        return result;
    }

    // One tick without the overlap guard; the scheduler adds the guard.
    public async tickIfLeader(): Promise<void> {
        if (!tuning.baseline.enabled) return;
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        const startedAt = Date.now();
        try {
            const result = await this.runBaselineTick(
                BaselineScheduler.productionDeps(startedAt, this.devicesRead)
            );
            this.observabilityRecorder.setGauge(
                METRIC.baselineTickDurationSeconds,
                (Date.now() - startedAt) / 1_000
            );
            this.observabilityRecorder.incrementCounter(
                METRIC.baselineRowsWritten,
                result.rowsWritten
            );
            if (result.organizationsProcessed > 0 || result.failures > 0) {
                this.logger.info(
                    'baseline rebuild: %d org(s), %d row(s), %d failure(s), budget %s',
                    result.organizationsProcessed,
                    result.rowsWritten,
                    result.failures,
                    result.budgetExhausted ? 'exhausted' : 'ok'
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.baselineTickErrors
            );
            this.logger.error('baseline tick failed', {err});
        }
    }

    public start(): void {
        this.registerStats();
        if (this.running) {
            this.logger.warn('Baseline scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(
            () => void this.onInterval(),
            tuning.baseline.intervalMs
        );
        this.timer.unref?.();
        this.logger.info(
            'Baseline scheduler started (interval=%dms, window=%dd, local %d:00-%d:00)',
            tuning.baseline.intervalMs,
            tuning.baseline.windowDays,
            tuning.baseline.runFromHour,
            tuning.baseline.runToHour
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.logger.info('Baseline scheduler stopped');
    }

    public isRunning(): boolean {
        return this.running;
    }

    // A slow tick must not overlap the next one.
    private async onInterval(): Promise<void> {
        if (this.tickInProgress) return;
        this.tickInProgress = true;
        try {
            await this.tickIfLeader();
        } finally {
            this.tickInProgress = false;
        }
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        this.observabilityRecorder.registerModule('baselineScheduler', {
            stats: () => ({running: this.running ? 1 : 0}),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['dbPool'],
                label: 'Hour-of-Week Baseline Scheduler',
                description: 'Nightly median-per-hour-of-week rebuild',
                route: '/monitoring/services'
            }
        });
    }

    private static async listOrganizations(): Promise<string[]> {
        const rows = await queryRows<{organization_id: string}>(
            `SELECT DISTINCT organization_id
           FROM device.list
          WHERE organization_id IS NOT NULL
          ORDER BY organization_id`,
            []
        );
        return rows.map((row) => row.organization_id);
    }

    private static async lastComputedAt(
        organizationId: string,
        devices: readonly number[],
        devicesRead: DevicesReportReadFacade
    ): Promise<readonly DeviceBaselineStatus[]> {
        if (devices.length === 0) return [];
        const rows = await queryRows<{
            device: number;
            computed_at: Date | null;
        }>(
            `SELECT d.id AS device, MAX(b.computed_at) AS computed_at
           FROM device.list d
           LEFT JOIN fm.hour_of_week_baseline b
             ON b.organization_id = d.organization_id
            AND b.device = d.id
          WHERE d.organization_id = $1
            AND d.id = ANY($2::INTEGER[])
            AND ${devicesRead.notDeletedSql('d')}
          GROUP BY d.id
          ORDER BY d.id`,
            [organizationId, [...devices]]
        );
        return rows.map((row) => ({
            device: Number(row.device),
            computedAtMs: row.computed_at
                ? new Date(row.computed_at).getTime()
                : null
        }));
    }

    private static productionDeps(
        now: number,
        devicesRead: DevicesReportReadFacade
    ): BaselineTickDeps {
        return {
            now,
            listOrganizations: BaselineScheduler.listOrganizations,
            listDevices,
            resolveTimezone: (organizationId) =>
                reportTimezoneFor(organizationId, undefined),
            lastComputedAt: (organizationId, devices) =>
                BaselineScheduler.lastComputedAt(
                    organizationId,
                    devices,
                    devicesRead
                ),
            processBatch: (organizationId, devices, timezone) =>
                runBatchSteps(
                    BaselineScheduler.productionSteps,
                    organizationId,
                    devices,
                    timezone
                ),
            deviceBatchSize: tuning.baseline.deviceBatchSize,
            maxTickDurationMs: tuning.baseline.maxTickDurationMs,
            minRecomputeIntervalMs: tuning.baseline.minRecomputeIntervalMs,
            runFromHour: tuning.baseline.runFromHour,
            runToHour: tuning.baseline.runToHour
        };
    }
}
