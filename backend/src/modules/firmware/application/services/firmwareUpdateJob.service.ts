import {AlertsNotificationsFacade} from '@modules/alerts-notifications/public/facade/alertsNotifications.facade';
import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import {OrganizationFacade} from '@modules/organization/public/facade/organization.facade';
import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {Inject, Injectable} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import {DomainError} from '@platform/shared/errors/domainError';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';
import {redactFirmwareFileUrlsDeep} from '@platform/shared/utils/secretFingerprint';

import {
    type FirmwareDevice,
    type FirmwareJobAuthority,
    type FirmwareQueuedUnit
} from '../../public/types/firmware.types';
import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {distinctShellyIDs} from '../utils/firmwareDeviceIds.utils';
import {
    firmwareJobOwnerKey,
    firmwareJobRequestHash,
    isExpectedUpdateStartError,
    normalizeFirmwareJobRequest,
    parseFirmwareUnitRequest
} from '../utils/firmwareJobRequest.utils';
import {parseFirmwareUrl} from '../utils/firmwareUrl.utils';
import {isFirmwareAlreadyApplied} from '../utils/firmwareVersion.utils';
import {FirmwareAutoUpdateService} from './firmwareAutoUpdate.service';
import {FirmwareLockService} from './firmwareLock.service';
import {FirmwareUpdateTargetService} from './firmwareUpdateTarget.service';
import {FirmwareUpdateVerificationService} from './firmwareUpdateVerification.service';

import type {
    FirmwareStartUpdateJobParamsDto,
    FirmwareStartUpdateJobResponseDto
} from '@contracts/firmware.dto';
import type {Caller} from '@platform/rpc/Caller';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {
    FirmwareUnitResult,
    FirmwareUpdateRequest
} from '../types/firmware.types';

/** Firmware update jobs: queue them, then flash and verify each unit. */
@Injectable()
export class FirmwareUpdateJobService {
    public constructor(
        private readonly jobs: OrganizationFirmwareJobsFacade,
        private readonly organization: OrganizationFacade,
        private readonly devices: DevicesFacade,
        private readonly alerts: AlertsNotificationsFacade,
        private readonly locks: FirmwareLockService,
        private readonly autoUpdate: FirmwareAutoUpdateService,
        private readonly targets: FirmwareUpdateTargetService,
        private readonly verification: FirmwareUpdateVerificationService,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public async startUpdateJob(
        sender: Caller,
        params: FirmwareStartUpdateJobParamsDto
    ): Promise<FirmwareStartUpdateJobResponseDto> {
        const shellyIDs = distinctShellyIDs(params.shellyIDs);
        if (shellyIDs.length === 0) {
            throw DomainError.invalidParams('At least one device is required');
        }
        const request = normalizeFirmwareJobRequest(params);
        this.assertStartAllowed(sender, request);
        const requestHash = firmwareJobRequestHash(shellyIDs, request);
        const ownerKey = firmwareJobOwnerKey(sender, requestHash);
        const ownerLabel = sender.getUser()?.username ?? sender.getGroup();
        const tenantId = requireOrganizationId(sender);
        const authority = this.organization.snapshotJobAuthority(
            sender,
            tenantId,
            'execute'
        );
        const createdBy = sender.getUser()?.username ?? authority.userId;
        const target = {
            deviceIds: shellyIDs,
            // Dispatch reads the unit's own request; this copy is only shown.
            request: redactFirmwareFileUrlsDeep(request),
            lockOwnerKey: ownerKey
        };

        this.locks.acquire(shellyIDs, ownerKey, ownerLabel);
        try {
            return await this.createJob({
                tenantId,
                request,
                target,
                createdBy,
                idempotencyKey: params.idempotencyKey,
                requestHash,
                authority,
                shellyIDs
            });
        } catch (err) {
            this.locks.release(shellyIDs, ownerKey);
            throw err;
        }
    }

    public async processUnit(
        unit: FirmwareQueuedUnit
    ): Promise<FirmwareUnitResult> {
        const request = parseFirmwareUnitRequest(unit.request);
        if (
            unit.authority.kind === 'system' &&
            (request.type !== 'channel' ||
                this.autoUpdate.modeForDevice(unit.device_id) !== request.value)
        ) {
            throw new DomainError('ResourceConflict', {
                message: 'firmware auto-update policy no longer allows dispatch'
            });
        }
        const lockOwnerKey =
            typeof unit.target_summary.lockOwnerKey === 'string'
                ? unit.target_summary.lockOwnerKey
                : undefined;
        try {
            return await this.updateFirmwareDevice(unit.device_id, request);
        } catch (error) {
            const failureMessage = errorMessageOf(error) ?? String(error);
            const {devices, alerts} = this;
            const organizationId = devices.getDeviceOrg(unit.device_id);
            if (organizationId) {
                void alerts.ingestEvent({
                    kind: 'firmware_operation_failed',
                    organizationId,
                    shellyID: unit.device_id,
                    errorMessage: failureMessage
                });
            }
            throw error;
        } finally {
            if (lockOwnerKey) {
                this.locks.release([unit.device_id], lockOwnerKey);
            }
        }
    }

    public async updateFirmwareDevice(
        shellyID: string,
        request: FirmwareUpdateRequest
    ): Promise<FirmwareUnitResult> {
        const device = this.devices.getDevice(shellyID);
        if (!device) {
            throw new DomainError('DeviceOffline', {
                message: `Device ${shellyID} is offline`
            });
        }
        const previousVersion = device.info?.ver;
        const previousFwId = device.info?.fw_id;
        if (!previousVersion && !previousFwId) {
            throw new DomainError('DeviceOperationFailed', {
                message: 'Cannot determine current firmware identity'
            });
        }

        const {targetBuildId, targetVersion, payload} =
            await this.targets.resolve({
                device,
                shellyID,
                request,
                previousVersion
            });

        // A retry that finds the device already at the target must not dispatch the update again.
        const already = isFirmwareAlreadyApplied(
            {ver: device.info?.ver, fwId: device.info?.fw_id},
            {targetBuildId, targetVersion}
        );
        if (already) {
            return {
                finalVersion: device.info?.ver,
                finalFwId: device.info?.fw_id,
                result: {message: 'Device already at target firmware'}
            };
        }

        await this.dispatchUpdate(device, shellyID, payload);

        return await this.verifyUpdate(
            shellyID,
            request,
            previousVersion,
            previousFwId
        );
    }

    // No automatic OTA.Revert: the device rolls back from its own boot state, and a timeout does not prove the image bad.
    private async verifyUpdate(
        shellyID: string,
        request: FirmwareUpdateRequest,
        previousVersion: string | undefined,
        previousFwId: string | undefined
    ): Promise<FirmwareUnitResult> {
        const verification = await this.verification.verify({
            shellyID,
            previousVersion,
            previousFwId,
            targetBuildIdHint:
                request.type === 'url' ? request.targetBuildIdHint : undefined
        });
        this.verification.assertAcceptable({
            shellyID,
            previousVersion,
            finalVersion: verification.finalVersion,
            finalFwId: verification.finalFwId,
            allowDowngrade: request.allowDowngrade === true
        });
        return {
            finalVersion: verification.finalVersion,
            finalFwId: verification.finalFwId,
            result: {
                message: verification.resultMessage,
                finalVersion: verification.finalVersion,
                finalFwId: verification.finalFwId
            }
        };
    }

    /** Downgrades need tenant-wide rights; a url target fails now, not as a failed unit later. */
    private assertStartAllowed(
        sender: Caller,
        request: FirmwareUpdateRequest
    ): void {
        if (
            request.allowDowngrade &&
            !sender.grantsTenantWide('devices', 'update')
        ) {
            throw new DomainError('PermissionDenied', {
                message:
                    'allowDowngrade needs tenant-wide device update rights',
                details: {reason: 'downgrade_needs_tenant_wide_update'}
            });
        }
        if (request.type === 'url') {
            this.targets.classifyUrl(parseFirmwareUrl(request.value));
        }
    }

    private async createJob(input: {
        tenantId: string;
        request: FirmwareUpdateRequest;
        target: unknown;
        createdBy: string;
        idempotencyKey?: string;
        requestHash: string;
        authority: FirmwareJobAuthority;
        shellyIDs: string[];
    }): Promise<FirmwareStartUpdateJobResponseDto> {
        const {jobs} = this;
        const created = await jobs.createFirmwareJob({
            tenantId: input.tenantId,
            mode: input.request.type,
            target: input.target,
            createdBy: input.createdBy,
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
            authority: input.authority
        });
        if (created.created) {
            await jobs.enqueueFirmwareTargets({
                tenantId: input.tenantId,
                jobId: created.jobId,
                deviceIds: input.shellyIDs,
                request: input.request
            });
        }
        return {jobId: created.jobId};
    }

    private async dispatchUpdate(
        device: FirmwareDevice,
        shellyID: string,
        payload: {stage: 'stable' | 'beta'} | {url: string}
    ): Promise<void> {
        try {
            await device.sendRPC('Shelly.Update', payload);
        } catch (error) {
            if (!isExpectedUpdateStartError(error)) throw error;
            this.logger.info(
                'Device %s entered update/reboot during Shelly.Update: %s',
                shellyID,
                errorMessageOf(error) ?? String(error)
            );
        }
    }
}
