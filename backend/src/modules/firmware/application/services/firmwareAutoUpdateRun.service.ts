import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';

import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {
    chunkAutoUpdateGroups,
    groupAutoUpdateCandidates,
    summarizeAutoUpdateRun
} from '../utils/firmwareAutoUpdateJobs.utils';
import {
    firmwareAutoUpdateOwnerKey,
    firmwareJobRequestHash
} from '../utils/firmwareJobRequest.utils';
import {FirmwareAutoUpdateService} from './firmwareAutoUpdate.service';
import {FirmwareAutoUpdateCandidateService} from './firmwareAutoUpdateCandidate.service';
import {FirmwareLockService} from './firmwareLock.service';
import {FirmwareSettingsService} from './firmwareSettings.service';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {FirmwareUpdateRequest} from '../types/firmware.types';
import type {
    FirmwareAutoUpdateJobGroup,
    FirmwareAutoUpdateJobRef,
    FirmwareAutoUpdateResult,
    FirmwareAutoUpdateRunSummary
} from '../types/firmwareAutoUpdate.types';

type GroupOutcome = {
    job?: FirmwareAutoUpdateJobRef;
    results: FirmwareAutoUpdateResult[];
};

/** The weekly auto-update run: queues jobs for the devices with an update. */
@Injectable()
export class FirmwareAutoUpdateRunService {
    private running = false;

    public constructor(
        private readonly jobs: OrganizationFirmwareJobsFacade,
        private readonly settings: FirmwareSettingsService,
        private readonly modes: FirmwareAutoUpdateService,
        private readonly locks: FirmwareLockService,
        private readonly candidates: FirmwareAutoUpdateCandidateService,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public async run(): Promise<FirmwareAutoUpdateRunSummary> {
        const {logger} = this;
        if (this.running) {
            logger.warn('Auto-update already in progress, skipping');
            return summarizeAutoUpdateRun([], []);
        }
        this.running = true;

        try {
            const autoUpdateModes = this.modes.modes();
            this.locks.prune();
            const autoUpdateEntries = Object.entries(autoUpdateModes).filter(
                ([, mode]) => mode !== 'off'
            );
            logger.info(
                'Checking firmware auto-update eligibility for %d device(s)',
                autoUpdateEntries.length
            );

            const collected = await this.candidates.collect(autoUpdateEntries);
            const groups = chunkAutoUpdateGroups(
                groupAutoUpdateCandidates(collected.candidates),
                tuning.firmware.autoUpdateMaxDevicesPerJob
            );
            const queued = await this.enqueueGroups(groups);
            const summary = summarizeAutoUpdateRun(
                [...collected.results, ...queued.results],
                queued.jobs
            );

            this.settings.read().lastAutoUpdateRun = Date.now();
            this.settings.save();

            logger.info(
                'Auto-update queued: checked=%d, queued=%d, skipped=%d, failed=%d',
                summary.checked,
                summary.queued,
                summary.skipped,
                summary.failed
            );

            return summary;
        } finally {
            this.running = false;
        }
    }

    private async enqueueGroup(
        group: FirmwareAutoUpdateJobGroup
    ): Promise<GroupOutcome> {
        const request: FirmwareUpdateRequest = {
            type: 'channel',
            value: group.channel
        };
        const requestHash = firmwareJobRequestHash(group.shellyIDs, request);
        const ownerKey = firmwareAutoUpdateOwnerKey(group, requestHash);

        this.locks.acquire(group.shellyIDs, ownerKey, 'firmware-auto-update');

        try {
            return await this.createGroupJob(
                group,
                request,
                requestHash,
                ownerKey
            );
        } catch (error) {
            return this.failGroup(group, ownerKey, error);
        }
    }

    private async createGroupJob(
        group: FirmwareAutoUpdateJobGroup,
        request: FirmwareUpdateRequest,
        requestHash: string,
        ownerKey: string
    ): Promise<GroupOutcome> {
        const {jobs} = this;
        const target = {
            deviceIds: group.shellyIDs,
            request,
            lockOwnerKey: ownerKey,
            autoUpdate: true
        };
        const created = await jobs.createFirmwareJob({
            tenantId: group.tenantId,
            mode: 'channel',
            target,
            createdBy: 'firmware-auto-update',
            requestHash,
            authority: jobs.firmwareAutoUpdateAuthority(
                group.tenantId,
                group.channel
            )
        });
        if (created.created) {
            await jobs.enqueueFirmwareTargets({
                tenantId: group.tenantId,
                jobId: created.jobId,
                deviceIds: group.shellyIDs,
                request
            });
        }
        const job = {
            jobId: created.jobId,
            tenantId: group.tenantId,
            channel: group.channel,
            shellyIDs: group.shellyIDs
        };
        return {
            job,
            results: group.shellyIDs.map((shellyID) => ({
                shellyID,
                status: 'queued' as const,
                channel: group.channel,
                jobId: created.jobId
            }))
        };
    }

    private failGroup(
        group: FirmwareAutoUpdateJobGroup,
        ownerKey: string,
        error: unknown
    ): GroupOutcome {
        const failureMessage = errorMessageOf(error) ?? String(error);
        this.locks.release(group.shellyIDs, ownerKey);
        this.logger.error(
            'Failed to enqueue firmware auto-update job for %d device(s): %s',
            group.shellyIDs.length,
            failureMessage
        );
        for (const shellyID of group.shellyIDs) {
            this.candidates.reportFailure(shellyID, failureMessage);
        }
        return {
            results: group.shellyIDs.map((shellyID) => ({
                shellyID,
                status: 'failed' as const,
                channel: group.channel,
                error: failureMessage
            }))
        };
    }

    private async enqueueGroups(
        groups: readonly FirmwareAutoUpdateJobGroup[]
    ): Promise<{
        jobs: FirmwareAutoUpdateJobRef[];
        results: FirmwareAutoUpdateResult[];
    }> {
        const jobs: FirmwareAutoUpdateJobRef[] = [];
        const results: FirmwareAutoUpdateResult[] = [];

        for (const group of groups) {
            const queued = await this.enqueueGroup(group);
            if (queued.job) jobs.push(queued.job);
            results.push(...queued.results);
        }

        return {jobs, results};
    }
}
