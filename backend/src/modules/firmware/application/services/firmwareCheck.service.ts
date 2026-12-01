import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';

import {type FirmwareDevice} from '../../public/types/firmware.types';
import {distinctShellyIDs} from '../utils/firmwareDeviceIds.utils';
import {firmwareVersionOffer} from '../utils/firmwareVersion.utils';

import type {
    FirmwareCheckForUpdateBulkResponseDto,
    FirmwareCheckForUpdateResultDto
} from '@contracts/firmware.dto';
import type {Caller} from '@platform/rpc/Caller';

// Devices checked at once by CheckForUpdateBulk, as many as an auto-update candidate batch.
const FIRMWARE_CHECK_BULK_CONCURRENCY = 5;

/** Asks devices which firmware their update channels would install. */
@Injectable()
export class FirmwareCheckService {
    public constructor(
        private readonly devices: DevicesFacade,
        private readonly identityAccess: IdentityAccessFacade
    ) {}

    public async checkForUpdateBulk(
        sender: Caller,
        requestedIDs: readonly string[]
    ): Promise<FirmwareCheckForUpdateBulkResponseDto> {
        const requested = distinctShellyIDs(requestedIDs);
        const allowed = await Promise.all(
            requested.map((id) =>
                this.identityAccess.canPerformComponentOperationAsync(
                    sender,
                    'devices',
                    'execute',
                    id
                )
            )
        );
        const ids = requested.filter((_, i) =>
            this.identityAccess.isComponentPermissionAllowed(allowed[i])
        );

        const items: FirmwareCheckForUpdateResultDto[] = [];
        for (let i = 0; i < ids.length; i += FIRMWARE_CHECK_BULK_CONCURRENCY) {
            const batch = ids.slice(i, i + FIRMWARE_CHECK_BULK_CONCURRENCY);
            items.push(
                ...(await Promise.all(
                    batch.map((id) => this.checkOneForUpdate(id))
                ))
            );
        }
        return {items};
    }

    /** What the device says its channel update would install, or nothing. */
    public async resolveChannelTarget(
        device: FirmwareDevice,
        channel: 'stable' | 'beta'
    ): Promise<{buildId?: string; version?: string} | null> {
        const response = await device.sendRPC('Shelly.CheckForUpdate', {});
        const available =
            channel === 'stable' ? response?.stable : response?.beta;
        if (!available) return null;
        return {
            buildId:
                typeof available.build_id === 'string'
                    ? available.build_id
                    : undefined,
            version:
                typeof available.version === 'string'
                    ? available.version
                    : undefined
        };
    }

    private async checkOneForUpdate(
        shellyID: string
    ): Promise<FirmwareCheckForUpdateResultDto> {
        const device = this.devices.getDevice(shellyID);
        if (!device) return {shellyID, status: 'offline'};
        try {
            const resp = await device.sendRPC('Shelly.CheckForUpdate', {});
            return {
                shellyID,
                status: 'checked',
                stable: firmwareVersionOffer(resp?.stable),
                beta: firmwareVersionOffer(resp?.beta)
            };
        } catch (error) {
            return {
                shellyID,
                status: 'error',
                error: errorMessageOf(error) ?? String(error)
            };
        }
    }
}
