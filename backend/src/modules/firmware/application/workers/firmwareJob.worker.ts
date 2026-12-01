import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {Inject, Injectable} from '@nestjs/common';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {errorTextOf} from '@platform/shared/utils/errors/errorFields';
import {formatError} from '@platform/shared/utils/formatError';

import {type FirmwareQueuedUnit} from '../../public/types/firmware.types';
import {FirmwareOtaProgressService} from '../services/firmwareOtaProgress.service';
import {
    type FirmwareBackgroundWork,
    type FirmwareJobWorkerSettings,
    type FirmwareUnitProcessor
} from '../types/firmware.interfaces';
import {
    FIRMWARE_JOB_LOGGER,
    FIRMWARE_JOB_WORKER_SETTINGS,
    FIRMWARE_UNIT_PROCESSOR
} from '../types/firmware.tokens';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';

const LEADER_NAME = 'firmware-job-worker';

@Injectable()
export class FirmwareJobWorker implements FirmwareBackgroundWork {
    private running = false;
    private pollHandle: NodeJS.Timeout | null = null;

    public constructor(
        private readonly jobs: OrganizationFirmwareJobsFacade,
        private readonly progress: FirmwareOtaProgressService,
        @Inject(FIRMWARE_UNIT_PROCESSOR)
        private readonly unitProcessor: FirmwareUnitProcessor,
        @Inject(FIRMWARE_JOB_WORKER_SETTINGS)
        private readonly settings: FirmwareJobWorkerSettings,
        @Inject(FIRMWARE_JOB_LOGGER) private readonly logger: Logger,
        private readonly leaderGate: LeaderGate
    ) {}

    public isRunning(): boolean {
        return this.running;
    }

    public async start(): Promise<void> {
        if (this.running) return;
        this.running = true;
        this.progress.subscribe();
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        try {
            await this.reclaimStaleInFlight();
        } catch (err) {
            this.logger.warn(
                'reclaim stale in_progress firmware rows failed: %s',
                formatError(err)
            );
        }
        const loop = async (): Promise<void> => {
            if (!this.running) return;
            try {
                await this.tick();
            } catch (err) {
                this.logger.error(
                    'firmware job tick failed: %s',
                    formatError(err)
                );
            }
            if (!this.running) return;
            this.pollHandle = setTimeout(loop, this.settings.pollIntervalMs);
        };
        void loop();
    }

    public stop(): void {
        this.running = false;
        this.progress.stop();
        if (this.pollHandle) {
            clearTimeout(this.pollHandle);
            this.pollHandle = null;
        }
    }

    public async tick(): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        const units = await this.jobs.listQueuedFirmwareUnits({
            limit: this.settings.concurrency
        });
        if (units.length === 0) return;
        // failFast surfaces setup errors that processUnit raises before its own try/catch.
        await runBoundedParallel({
            tasks: units,
            run: (unit: FirmwareQueuedUnit): Promise<void> =>
                this.processUnit(unit),
            concurrency: this.settings.concurrency,
            // One offline device must not pin the tick for the RPC default.
            perTaskTimeoutMs: this.settings.unitTimeoutMs,
            label: 'firmware-unit',
            failFast: true
        });
    }

    private async reclaimStaleInFlight(): Promise<void> {
        const count = await this.jobs.reclaimStaleFirmwareUnits({
            timeoutMs: this.settings.jobTimeoutMs
        });
        if (count > 0) {
            this.logger.warn(
                'Reclaimed %d in_progress firmware rows from a previous FM run',
                count
            );
        }
    }

    private async finalizeJob(unit: FirmwareQueuedUnit): Promise<void> {
        const {jobs} = this;
        const counts = await jobs.getFirmwareUnitCounts({
            tenantId: unit.tenant_id,
            jobId: unit.job_id
        });
        if (counts.pending > 0) return;
        const job = await jobs.finishJob({
            kind: 'firmware',
            tenantId: unit.tenant_id,
            jobId: unit.job_id,
            status: counts.failed > 0 ? 'failed' : 'done'
        });
        if (job) jobs.emitJobUpdated(job, unit.tenant_id);
    }

    private async processUnit(unit: FirmwareQueuedUnit): Promise<void> {
        if (!(await this.dispatchAllowed(unit))) {
            await this.finalizeFirmwareJobSafely(unit);
            return;
        }
        this.progress.track(unit);
        try {
            await this.runUnit(unit);
        } catch (err) {
            const error = errorTextOf(err);
            await this.progress.markUnitFailed(unit, error);
        } finally {
            this.progress.untrack(unit);
            await this.finalizeFirmwareJobSafely(unit);
        }
    }

    /** Marks the job running; false when the unit must not reach the device. */
    private async dispatchAllowed(unit: FirmwareQueuedUnit): Promise<boolean> {
        const {jobs} = this;
        await jobs.markJobRunning({
            kind: 'firmware',
            tenantId: unit.tenant_id,
            jobId: unit.job_id
        });
        const authorized = await jobs.jobAuthorityAllowsDispatch(
            unit.authority,
            unit.tenant_id,
            unit.device_id
        );
        if (!authorized) {
            await jobs.stopUnitBeforeDispatch({
                kind: 'firmware',
                id: unit.id,
                executionId: unit.execution_id,
                reason: 'job_authority_no_longer_allows_dispatch'
            });
            return false;
        }
        return await jobs.prepareUnitDispatch({
            kind: 'firmware',
            id: unit.id,
            executionId: unit.execution_id
        });
    }

    private async runUnit(unit: FirmwareQueuedUnit): Promise<void> {
        const {jobs} = this;
        const result = await this.unitProcessor(unit);
        if (this.progress.hasFailed(unit)) return;
        const settled = await jobs.markFirmwareUnitDone({
            id: unit.id,
            executionId: unit.execution_id,
            finalVersion: result.finalVersion,
            finalFwId: result.finalFwId,
            result: result.result
        });
        if (!settled) return;
        jobs.emitJobUnitUpdated(
            {
                jobId: unit.job_id,
                kind: 'firmware',
                unitId: String(unit.id),
                status: 'done',
                deviceId: unit.device_id,
                result: result.result
            },
            unit.tenant_id
        );
    }

    private async finalizeFirmwareJobSafely(
        unit: FirmwareQueuedUnit
    ): Promise<void> {
        try {
            await this.finalizeJob(unit);
        } catch (error) {
            this.logger.warn(
                'finalize firmware job %s failed: %s',
                unit.job_id,
                formatError(error)
            );
        }
    }
}
