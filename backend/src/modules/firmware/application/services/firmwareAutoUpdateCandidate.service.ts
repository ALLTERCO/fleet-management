import {AlertsNotificationsFacade} from '@modules/alerts-notifications/public/facade/alertsNotifications.facade';
import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';

import {type FirmwareDevice} from '../../public/types/firmware.types';
import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {isBuildBlocked} from '../utils/firmwareVersion.utils';
import {FirmwareCheckService} from './firmwareCheck.service';
import {FirmwareLockService} from './firmwareLock.service';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {AutoUpdateMode} from '../types/firmware.types';
import type {
    FirmwareAutoUpdateCandidate,
    FirmwareAutoUpdateResult
} from '../types/firmwareAutoUpdate.types';

type CandidateInput = {shellyID: string; channel: 'stable' | 'beta'};
type CandidateOutcome = {
    candidate?: FirmwareAutoUpdateCandidate;
    result?: FirmwareAutoUpdateResult;
};

const AUTO_UPDATE_BATCH_SIZE = 5;

/** Which auto-update devices can take an update now, asked of each device. */
@Injectable()
export class FirmwareAutoUpdateCandidateService {
    public constructor(
        private readonly devices: DevicesFacade,
        private readonly alerts: AlertsNotificationsFacade,
        private readonly locks: FirmwareLockService,
        private readonly checks: FirmwareCheckService,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public reportFailure(shellyID: string, errorMessage: string): void {
        const {devices, alerts} = this;
        const organizationId = devices.getDeviceOrg(shellyID);
        if (!organizationId) return;
        void alerts.ingestEvent({
            kind: 'firmware_operation_failed',
            organizationId,
            shellyID,
            errorMessage
        });
    }

    private async resolveCandidate(
        input: CandidateInput
    ): Promise<CandidateOutcome> {
        const {logger, locks, devices} = this;
        if (locks.isLocked(input.shellyID)) {
            logger.info(
                'Skipping auto-update for %s because a firmware update lock is active',
                input.shellyID
            );
            return {
                result: {
                    shellyID: input.shellyID,
                    status: 'skipped',
                    channel: input.channel,
                    error: 'Skipped due to active firmware update'
                }
            };
        }

        const tenantId = devices.getDeviceOrg(input.shellyID);
        if (!tenantId) {
            return {
                result: {
                    shellyID: input.shellyID,
                    status: 'failed',
                    channel: input.channel,
                    error: 'Device organization is unknown'
                }
            };
        }

        const device = devices.getDevice(input.shellyID);
        if (!device) {
            return {
                result: {
                    shellyID: input.shellyID,
                    status: 'offline',
                    channel: input.channel
                }
            };
        }

        return await this.checkTarget(input, tenantId, device);
    }

    private async checkTarget(
        input: CandidateInput,
        tenantId: string,
        device: FirmwareDevice
    ): Promise<CandidateOutcome> {
        try {
            const availableUpdate = await this.checks.resolveChannelTarget(
                device,
                input.channel
            );

            if (!availableUpdate) {
                return {
                    result: {
                        shellyID: input.shellyID,
                        status: 'no_update',
                        channel: input.channel
                    }
                };
            }

            const blocked = this.blockedTarget(input, availableUpdate.buildId);
            if (blocked) return blocked;

            return {
                candidate: {
                    shellyID: input.shellyID,
                    tenantId,
                    channel: input.channel
                }
            };
        } catch (error) {
            return this.failedCheck(input, error);
        }
    }

    private blockedTarget(
        input: CandidateInput,
        targetBuildId: string | undefined
    ): CandidateOutcome | undefined {
        const blocklist = tuning.firmware.vulnerableBuildIds;
        if (!isBuildBlocked(targetBuildId, blocklist)) return undefined;
        this.logger.warn(
            'Skipping auto-update for %s: target build %s is blocked',
            input.shellyID,
            targetBuildId
        );
        return {
            result: {
                shellyID: input.shellyID,
                status: 'skipped',
                channel: input.channel,
                error: 'Target firmware build is blocked'
            }
        };
    }

    private failedCheck(
        input: CandidateInput,
        error: unknown
    ): CandidateOutcome {
        const failureMessage = errorMessageOf(error) ?? String(error);
        this.logger.error(
            'Failed to check firmware update for device %s: %s',
            input.shellyID,
            failureMessage
        );
        this.reportFailure(input.shellyID, failureMessage);
        return {
            result: {
                shellyID: input.shellyID,
                status: 'failed',
                channel: input.channel,
                error: failureMessage
            }
        };
    }

    public async collect(
        entries: readonly [string, AutoUpdateMode][]
    ): Promise<{
        candidates: FirmwareAutoUpdateCandidate[];
        results: FirmwareAutoUpdateResult[];
    }> {
        const candidates: FirmwareAutoUpdateCandidate[] = [];
        const results: FirmwareAutoUpdateResult[] = [];

        for (let i = 0; i < entries.length; i += AUTO_UPDATE_BATCH_SIZE) {
            const batch = entries.slice(i, i + AUTO_UPDATE_BATCH_SIZE);
            const batchResults = await Promise.all(
                batch.map(([shellyID, channel]) =>
                    this.resolveCandidate({
                        shellyID,
                        channel: channel as 'stable' | 'beta'
                    })
                )
            );

            for (const item of batchResults) {
                if (item.candidate) candidates.push(item.candidate);
                if (item.result) results.push(item.result);
            }
        }

        return {candidates, results};
    }
}
