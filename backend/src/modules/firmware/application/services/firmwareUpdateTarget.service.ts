import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {trustedFirmwareOrigins} from '@platform/config/firmware';
import {incrementCounter} from '@platform/observability/services/counters';
import {DomainError} from '@platform/shared/errors/domainError';

import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {FIRMWARE_METRIC} from '../types/firmwareMetrics.types';
import {
    classifyFirmwareUrl,
    parseFirmwareUrl
} from '../utils/firmwareUrl.utils';
import {
    assertBuildNotBlocked,
    checkFirmwareCompatibility,
    FIRMWARE_MODEL_MISMATCH_COUNTER,
    isFirmwareTargetNewer
} from '../utils/firmwareVersion.utils';
import {FirmwareCheckService} from './firmwareCheck.service';
import {FirmwareLibraryService} from './firmwareLibrary.service';

import type {FirmwareLibraryItemDto} from '@contracts/firmware.dto';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {FirmwareDevice} from '../../public/types/firmware.types';
import type {
    FirmwareTargetInput,
    FirmwareUpdateTarget,
    FirmwareUrlClass
} from '../types/firmware.types';

/** Before Shelly.Update: resolves what the device is sent and refuses bad targets. */
@Injectable()
export class FirmwareUpdateTargetService {
    private warnedUnconfiguredOrigin = false;

    public constructor(
        private readonly checks: FirmwareCheckService,
        private readonly library: FirmwareLibraryService,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public async resolve(
        input: FirmwareTargetInput
    ): Promise<FirmwareUpdateTarget> {
        const {device, shellyID, request, previousVersion} = input;
        if (request.type === 'url') {
            const validated = await this.validateUrlFirmwareTarget({
                device,
                shellyID,
                request,
                previousVersion
            });
            return {
                targetBuildId: validated.targetBuildId,
                targetVersion: validated.targetVersion,
                payload: {url: validated.dispatchUrl}
            };
        }
        // Only the device knows a channel's target, so ask it; the blocklist and downgrade rules then apply to every path.
        const channelTarget = await this.checks.resolveChannelTarget(
            device,
            request.value
        );
        assertBuildNotBlocked(
            channelTarget?.buildId,
            tuning.firmware.vulnerableBuildIds
        );
        this.assertNotDowngrade(
            previousVersion,
            channelTarget?.version,
            request.allowDowngrade === true,
            shellyID
        );
        return {payload: {stage: request.value}};
    }

    /** The device is sent the server-built URL, never the caller's string, because the checks ran for FM's own file. */
    public classifyUrl(url: URL): FirmwareUrlClass {
        const classified = classifyFirmwareUrl(url, trustedFirmwareOrigins());
        if (classified.kind === 'library' && classified.unconfigured) {
            if (!this.warnedUnconfiguredOrigin) {
                this.warnedUnconfiguredOrigin = true;
                this.logger.warn(
                    'No trusted firmware URL origin configured; set FM_PUBLIC_BASE_URL or FM_FIRMWARE_TRUSTED_URL_ORIGINS'
                );
            }
            incrementCounter(FIRMWARE_METRIC.urlOriginUnconfigured);
        }
        return classified;
    }

    /** Checks compatibility, checksum, downgrade and blocklist for a url update and returns the target version. */
    private async validateUrlFirmwareTarget(
        input: Omit<FirmwareTargetInput, 'request'> & {
            request: Extract<FirmwareTargetInput['request'], {type: 'url'}>;
        }
    ): Promise<{
        targetVersion?: string;
        targetBuildId?: string;
        dispatchUrl: string;
    }> {
        const {library} = this;
        const url = parseFirmwareUrl(input.request.value);
        assertBuildNotBlocked(
            input.request.targetBuildIdHint,
            tuning.firmware.vulnerableBuildIds
        );

        const classified = this.classifyUrl(url);
        if (classified.kind === 'external') {
            // The device fetches an external url itself and FM cannot inspect it, so there is no target version to check.
            return {
                targetVersion: undefined,
                targetBuildId: input.request.targetBuildIdHint,
                dispatchUrl: input.request.value
            };
        }

        const item = await library.resolveLibraryItemForUrl(url);
        if (!item) {
            throw DomainError.invalidParams(
                'Firmware URL does not map to a library item'
            );
        }

        this.warnOnModelMismatch(input.device, item, input.shellyID);
        assertBuildNotBlocked(item.fwId, tuning.firmware.vulnerableBuildIds);
        await library.assertLibraryChecksum(item);
        this.assertNotDowngrade(
            input.previousVersion,
            item.ver,
            input.request.allowDowngrade === true,
            input.shellyID
        );
        return {
            targetVersion: item.ver,
            targetBuildId: item.fwId ?? input.request.targetBuildIdHint,
            dispatchUrl: classified.dispatchUrl
        };
    }

    /** A model mismatch is warned and counted, not blocked: the caller holds devices:execute and the flash is their call. */
    private warnOnModelMismatch(
        device: FirmwareDevice,
        item: FirmwareLibraryItemDto,
        shellyID: string
    ): void {
        const reason = checkFirmwareCompatibility(
            {app: device.info?.app, model: device.info?.model},
            {app: item.app, model: item.model},
            shellyID
        );
        if (reason) {
            this.logger.warn('%s; proceeding (caller holds execute)', reason);
            incrementCounter(FIRMWARE_MODEL_MISMATCH_COUNTER);
        }
    }

    private assertNotDowngrade(
        previousVersion: string | undefined,
        targetVersion: string | undefined,
        allowDowngrade: boolean,
        shellyID: string
    ): void {
        if (allowDowngrade) return;
        const newer = isFirmwareTargetNewer(previousVersion, targetVersion);
        // An unparseable version on either side passes, so a legitimate update is not blocked.
        if (newer === false) {
            throw DomainError.invalidParams(
                `Firmware ${targetVersion} is not newer than device ${shellyID} (${previousVersion}); set allowDowngrade to override`
            );
        }
    }
}
