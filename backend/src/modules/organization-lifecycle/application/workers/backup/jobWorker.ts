import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {OrganizationJobsFacade} from '@modules/organization/public/facade/organization.jobs.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {errorTextOf} from '@platform/shared/utils/errors/errorFields';

import type {BackupQueuedUnit} from '@modules/organization/public/types/organization.types';
import type {BackupUnitResult} from '../../types/organizationLifecycleBackup.types';

const LEADER_NAME = 'backup-job-worker';

type BackupUnitProcessor = (
    unit: BackupQueuedUnit
) => Promise<BackupUnitResult>;

/** What JobWorker offers its takers. */
interface JobWorkerContract
    extends Pick<
        JobWorker,
        'registerBackupUnitProcessor' | 'start' | 'stop' | 'tickForTests'
    > {}

@Injectable()
export class JobWorker implements JobWorkerContract {
    // Slow device must not pin the tick.
    private static readonly UNIT_TIMEOUT_MS = envInt(
        'FM_BACKUP_UNIT_TIMEOUT_MS',
        120_000,
        1_000
    );

    private readonly logger = getLogger('backup-job-worker');

    private running = false;

    private pollHandle: NodeJS.Timeout | null = null;

    private processor: BackupUnitProcessor | null = null;

    public constructor(
        private readonly leaderGate: LeaderGate,
        private readonly jobs: OrganizationJobsFacade,
        private readonly firmwareJobs: OrganizationFirmwareJobsFacade
    ) {}

    registerBackupUnitProcessor(next: BackupUnitProcessor): void {
        this.processor = next;
    }

    private async reclaimStaleInFlight(): Promise<void> {
        const count = await this.jobs.reclaimStaleBackupUnits({
            timeoutMs: JobWorker.jobTimeoutMs()
        });
        if (count > 0) {
            this.logger.warn(
                'Reclaimed %d in_progress backup rows from a previous FM run',
                count
            );
        }
    }

    private async processUnit(unit: BackupQueuedUnit): Promise<void> {
        if (!this.processor) {
            throw new Error('backup job processor is not registered');
        }
        await this.firmwareJobs.markJobRunning({
            kind: 'backup',
            tenantId: unit.tenant_id,
            jobId: unit.job_id
        });
        const authorized = await this.firmwareJobs.jobAuthorityAllowsDispatch(
            unit.authority,
            unit.tenant_id,
            unit.device_id
        );
        if (!authorized) {
            await this.firmwareJobs.stopUnitBeforeDispatch({
                kind: 'backup',
                id: unit.id,
                executionId: unit.execution_id,
                reason: 'job_authority_no_longer_allows_dispatch'
            });
            await this.finalizeBackupJobSafely(unit);
            return;
        }
        const dispatchable = await this.firmwareJobs.prepareUnitDispatch({
            kind: 'backup',
            id: unit.id,
            executionId: unit.execution_id
        });
        if (!dispatchable) {
            await this.finalizeBackupJobSafely(unit);
            return;
        }
        try {
            const result = await this.processor(unit);
            const settled = await this.jobs.markBackupUnitDone({
                id: unit.id,
                executionId: unit.execution_id,
                backupId: result.backupId,
                result: result.result
            });
            if (!settled) return;
            this.firmwareJobs.emitJobUnitUpdated(
                {
                    jobId: unit.job_id,
                    kind: 'backup',
                    unitId: String(unit.id),
                    status: 'done',
                    deviceId: unit.device_id,
                    result: result.result
                },
                unit.tenant_id
            );
        } catch (err) {
            const error = errorTextOf(err);
            const settled = await this.jobs.markBackupUnitFailed({
                id: unit.id,
                executionId: unit.execution_id,
                lastError: error
            });
            if (!settled) return;
            this.firmwareJobs.emitJobUnitUpdated(
                {
                    jobId: unit.job_id,
                    kind: 'backup',
                    unitId: String(unit.id),
                    status: 'failed',
                    deviceId: unit.device_id,
                    error
                },
                unit.tenant_id
            );
        } finally {
            await this.finalizeBackupJobSafely(unit);
        }
    }

    private async finalizeBackupJobSafely(
        unit: BackupQueuedUnit
    ): Promise<void> {
        try {
            await JobWorker.finalizeJob(unit, this.jobs, this.firmwareJobs);
        } catch (error) {
            this.logger.warn('finalize backup job %s failed', unit.job_id, {
                err: error
            });
        }
    }

    private async tick(): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        const units = await this.jobs.listQueuedBackupUnits({
            limit: JobWorker.concurrency()
        });
        if (units.length === 0) return;
        // failFast surfaces setup errors instead of silently swallowing them.
        await runBoundedParallel({
            tasks: units,
            run: (unit) => this.processUnit(unit),
            concurrency: JobWorker.concurrency(),
            perTaskTimeoutMs: JobWorker.UNIT_TIMEOUT_MS,
            label: 'backup-unit',
            failFast: true
        });
    }

    async start(): Promise<void> {
        if (this.running) return;
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        try {
            await this.reclaimStaleInFlight();
        } catch (err) {
            this.logger.warn('reclaim stale in_progress backup rows failed', {
                err
            });
        }
        const loop = async () => {
            if (!this.running) return;
            try {
                await this.tick();
            } catch (err) {
                this.logger.error('backup job tick failed', {err});
            }
            if (!this.running) return;
            this.pollHandle = setTimeout(loop, JobWorker.pollIntervalMs());
        };
        void loop();
    }

    stop(): void {
        this.running = false;
        if (this.pollHandle) {
            clearTimeout(this.pollHandle);
            this.pollHandle = null;
        }
    }

    async tickForTests(): Promise<void> {
        await this.tick();
    }

    private static pollIntervalMs(): number {
        return envInt('FM_BACKUP_JOB_POLL_INTERVAL_MS', 1_000, 100);
    }

    private static concurrency(): number {
        return envInt('FM_BACKUP_JOB_CONCURRENCY', 3, 1);
    }

    private static jobTimeoutMs(): number {
        return envInt('FM_BACKUP_JOB_TIMEOUT_MS', 300_000, 1_000);
    }

    private static async finalizeJob(
        unit: BackupQueuedUnit,
        jobs: OrganizationJobsFacade,
        firmwareJobs: OrganizationFirmwareJobsFacade
    ): Promise<void> {
        const counts = await jobs.getBackupUnitCounts({
            tenantId: unit.tenant_id,
            jobId: unit.job_id
        });
        if (counts.pending > 0) return;
        const job = await firmwareJobs.finishJob({
            kind: 'backup',
            tenantId: unit.tenant_id,
            jobId: unit.job_id,
            status: counts.failed > 0 ? 'failed' : 'done'
        });
        if (job) firmwareJobs.emitJobUpdated(job, unit.tenant_id);
    }
}
