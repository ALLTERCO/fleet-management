import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {DomainError} from '@platform/shared/errors/domainError';

import {type FirmwareDevice} from '../../public/types/firmware.types';
import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {
    getBuildIdSuffix,
    isBuildBlocked,
    isFirmwareTargetNewer
} from '../utils/firmwareVersion.utils';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {
    FirmwareBuildCheckInput,
    FirmwareVerificationInput,
    FirmwareVerificationResult
} from '../types/firmware.types';

type PollState = {
    previousBuildId?: string;
    targetBuildId?: string;
    sawDisconnect: boolean;
};

/** After Shelly.Update: waits for the new build and checks the device took it. */
@Injectable()
export class FirmwareUpdateVerificationService {
    public constructor(
        private readonly devices: DevicesFacade,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public async verify(
        input: FirmwareVerificationInput
    ): Promise<FirmwareVerificationResult> {
        const VERIFY_TIMEOUT = tuning.firmware.verifyTimeoutMs;
        const POLL_INTERVAL = tuning.firmware.verifyPollMs;
        const startTime = Date.now();
        const state: PollState = {
            previousBuildId: getBuildIdSuffix(
                input.previousFwId
            )?.toLowerCase(),
            targetBuildId: getBuildIdSuffix(
                input.targetBuildIdHint
            )?.toLowerCase(),
            sawDisconnect: false
        };

        while (Date.now() - startTime < VERIFY_TIMEOUT) {
            await new Promise((r) => setTimeout(r, POLL_INTERVAL));

            const device = this.devices.getDevice(input.shellyID);
            if (!device) continue;

            try {
                const verified = await this.checkBuild(device, input, state);
                if (verified) return verified;
            } catch {
                state.sawDisconnect = true;
            }
        }

        const elapsedSec = Math.round((Date.now() - startTime) / 1000);
        this.logger.warn(
            'Device %s: version unchanged after update (%s) after %ds',
            input.shellyID,
            input.previousVersion,
            elapsedSec
        );
        throw new DomainError('DeviceOperationFailed', {
            message: `UpdateVerificationTimeout: device ${input.shellyID} still reports ${input.previousVersion} after ${elapsedSec}s`
        });
    }

    public assertAcceptable(input: FirmwareBuildCheckInput): void {
        if (
            isBuildBlocked(input.finalFwId, tuning.firmware.vulnerableBuildIds)
        ) {
            throw new DomainError('OperationFailed', {
                message: `Device ${input.shellyID} now runs a blocked firmware build`,
                shellyID: input.shellyID,
                details: {reason: 'blocked_build_after_update'}
            });
        }
        if (
            !input.allowDowngrade &&
            isFirmwareTargetNewer(input.finalVersion, input.previousVersion) ===
                true
        ) {
            throw new DomainError('OperationFailed', {
                message: `Device ${input.shellyID} now runs an older firmware (${input.finalVersion}) than before (${input.previousVersion})`,
                shellyID: input.shellyID,
                details: {reason: 'downgrade_after_update'}
            });
        }
    }

    /** One poll: the result once the device reports a changed or target build. */
    private async checkBuild(
        device: FirmwareDevice,
        input: FirmwareVerificationInput,
        state: PollState
    ): Promise<FirmwareVerificationResult | undefined> {
        const info = await device.sendRPC('Shelly.GetDeviceInfo', {});
        const currentBuildId = getBuildIdSuffix(info?.fw_id)?.toLowerCase();
        const versionChanged =
            Boolean(info?.ver) &&
            Boolean(input.previousVersion) &&
            info?.ver !== input.previousVersion;
        const buildChanged =
            Boolean(currentBuildId) &&
            Boolean(state.previousBuildId) &&
            currentBuildId !== state.previousBuildId;
        const reachedTargetBuild =
            Boolean(state.targetBuildId) &&
            Boolean(currentBuildId) &&
            currentBuildId === state.targetBuildId &&
            (buildChanged || (!state.previousBuildId && state.sawDisconnect));

        if (!versionChanged && !buildChanged && !reachedTargetBuild) {
            return undefined;
        }
        this.logger.info(
            'Device %s verified: ver %s → %s, fw_id %s → %s',
            input.shellyID,
            input.previousVersion,
            info?.ver,
            input.previousFwId,
            info?.fw_id
        );
        return {
            finalVersion: typeof info?.ver === 'string' ? info.ver : undefined,
            finalFwId: typeof info?.fw_id === 'string' ? info.fw_id : undefined,
            resultMessage:
                reachedTargetBuild && !versionChanged && !buildChanged
                    ? `Applied firmware build ${currentBuildId}`
                    : undefined
        };
    }
}
