// Purges devices that Device.Delete marked: their data table by table in short
// batches, the device row last. Each batch holds the tenant owner key for one
// short transaction, so writers and rollups run between batches. The run stops
// early while the database is busy, using the brake signals of the EM catch-up.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../platform/database/PostgresProvider';
import {liveWriteP95} from '../../../../platform/observability/services/liveWriteLatency';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {SYSTEM_ACTOR} from '../../../../types/api/auditActors';
import * as AuditLogger from '../../../audit/public/audit.bridge';
import {dropDeletedDevices} from '../services/device/deviceLoadReconcile';
import {deletedCount} from '../services/ports/retiredDevices.slot';

import type {DevicePurgeStep} from '../../../../platform/database/PostgresProvider';

const LEADER_NAME = 'device-purge-worker';
// GitLab's loose-foreign-key batch size for plain tables.
const ROWS_PER_BATCH = 1_000;
const RETRY_AFTER_MS = 60_000;
const BUSY_RETRY_MS = 200;
// shortcut: fixed stuck thresholds; make them FM_* settings if operators need other values.
const STUCK_ATTEMPTS = 5;
const STUCK_AGE_S = 3_600;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The same signals and targets the EM history catch-up yields to.
export function databaseBusy(): boolean {
    if (PostgresProvider.getQueryPoolPressure().waitingCount > 0) return true;
    const status = liveWriteP95('status');
    const em = liveWriteP95('em');
    return (
        (status !== undefined &&
            status > tuning.energy.emSyncCatchupStatusP95Ms) ||
        (em !== undefined && em > tuning.energy.emSyncCatchupEmP95Ms)
    );
}

// The audit log is the admin's read path for a deleted device's cleanup.
function auditPurge(
    externalId: string,
    organizationId: string | null,
    params: Record<string, unknown>
): void {
    void AuditLogger.log({
        eventType: 'device_delete',
        username: SYSTEM_ACTOR,
        shellyId: externalId,
        shellyIds: [externalId],
        // The row is gone or going: no live device link to attach.
        deviceIds: [],
        organizationId: organizationId ?? undefined,
        params
    });
}

export function purgeHealth(
    stats: PostgresProvider.DevicePurgeStats
): 'healthy' | 'warning' {
    return stats.stuck > 0 || stats.oldestAgeS > STUCK_AGE_S
        ? 'warning'
        : 'healthy';
}

/** Background work with a start and a stop, as the app boot drives it. */
export interface DevicePurgeBackgroundWork {
    start(): void;
    stop(): Promise<void>;
}

/** Owns the device purge timer, the run in flight and the last purge stats. */
@Injectable()
export class DevicePurgeWorker implements DevicePurgeBackgroundWork {
    private readonly logger = getLogger('DevicePurgeWorker');
    private timer: NodeJS.Timeout | null = null;
    private inFlight: Promise<void> | null = null;
    private registered = false;
    private lastStats: PostgresProvider.DevicePurgeStats = {
        pending: 0,
        oldestAgeS: 0,
        stuck: 0,
        oldestExternalId: null,
        oldestOrganizationId: null
    };
    // shortcut: per process, so a restart may report the same slow device once more.
    private readonly reportedSlow = new Set<string>();

    public constructor(
        private readonly leaderGate: LeaderGate,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private recordStep(step: DevicePurgeStep): void {
        switch (step.outcome) {
            case 'batch':
                this.observabilityRecorder.incrementCounter(
                    'device_purge_batches'
                );
                return;
            case 'purged':
                this.observabilityRecorder.incrementCounter(
                    'device_purge_completed'
                );
                if (step.external_id) {
                    auditPurge(step.external_id, step.organization_id, {
                        stage: 'purged'
                    });
                }
                return;
            case 'busy':
                this.observabilityRecorder.incrementCounter(
                    'device_purge_lock_waits'
                );
                return;
            case 'failed':
                this.observabilityRecorder.incrementCounter(
                    'device_purge_failures'
                );
                this.logger.warn(
                    'device %d purge failed (%s), attempt %d, retried later',
                    step.device_id,
                    step.error_code,
                    step.attempts
                );
                if (step.attempts === STUCK_ATTEMPTS && step.external_id) {
                    auditPurge(step.external_id, step.organization_id, {
                        stage: 'stuck',
                        attempts: step.attempts,
                        errorCode: step.error_code
                    });
                }
                return;
            case 'skipped':
                return;
        }
    }

    // A busy database can hold every run back; the oldest wait still gets said once.
    public reportSlowPurge(stats: PostgresProvider.DevicePurgeStats): void {
        const id = stats.oldestExternalId;
        if (!id || stats.oldestAgeS <= STUCK_AGE_S || this.reportedSlow.has(id))
            return;
        this.reportedSlow.add(id);
        this.logger.warn(
            'deleted device %s has waited %d s for its purge',
            id,
            Math.round(stats.oldestAgeS)
        );
        auditPurge(id, stats.oldestOrganizationId, {
            stage: 'waiting',
            waitedSeconds: Math.round(stats.oldestAgeS)
        });
    }

    // Returns how many purge steps it ran. Lock races wait briefly and go on;
    // a failed device is pushed back and the run carries on with the next one.
    public async runPurge(now: () => number = Date.now): Promise<number> {
        const started = now();
        let steps = 0;
        while (now() - started < tuning.devicePurge.runBudgetMs) {
            if (databaseBusy()) {
                this.observabilityRecorder.incrementCounter(
                    'device_purge_runs_braked'
                );
                break;
            }
            const step = await PostgresProvider.devicePurgeStep({
                rows: ROWS_PER_BATCH,
                retryAfterMs: RETRY_AFTER_MS
            });
            if (!step || step.outcome === 'skipped') break;
            steps++;
            this.recordStep(step);
            if (step.outcome === 'busy') await sleep(BUSY_RETRY_MS);
        }
        return steps;
    }

    private async refreshStats(): Promise<void> {
        this.lastStats =
            await PostgresProvider.devicePurgeStats(STUCK_ATTEMPTS);
        this.observabilityRecorder.setGauge(
            'device_purge_pending',
            this.lastStats.pending
        );
        this.observabilityRecorder.setGauge(
            'device_purge_oldest_age_seconds',
            this.lastStats.oldestAgeS
        );
        this.observabilityRecorder.setGauge(
            'device_purge_stuck_devices',
            this.lastStats.stuck
        );
    }

    public async tick(): Promise<void> {
        try {
            const leader = this.leaderGate.isLeader(LEADER_NAME);
            if (leader) await this.runPurge();
            await this.refreshStats();
            if (leader) this.reportSlowPurge(this.lastStats);
            // Also with the load reconcile off, every process forgets deleted devices.
            if (this.lastStats.pending > 0 || deletedCount() > 0) {
                await dropDeletedDevices();
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'device_purge_failures'
            );
            this.logger.error('device purge run failed', {err});
        }
    }

    public start(): void {
        this.registerStats();
        if (this.timer) return;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            if (this.inFlight) return;
            this.inFlight = this.tick().finally(() => {
                this.inFlight = null;
            });
        }, tuning.devicePurge.intervalMs);
        this.timer.unref?.();
    }

    public async stop(): Promise<void> {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        await this.inFlight;
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        this.observabilityRecorder.registerModule('devicePurgeWorker', {
            stats: () => ({
                pending: this.lastStats.pending,
                oldestAgeSeconds: Math.round(this.lastStats.oldestAgeS),
                stuckDevices: this.lastStats.stuck,
                status: purgeHealth(this.lastStats)
            }),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['dbPool'],
                label: 'Device Purge Worker',
                description:
                    'Deletes the data of deleted devices in the background',
                route: '/monitoring/services'
            }
        });
    }
}
