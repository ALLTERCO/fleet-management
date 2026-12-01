import {Injectable} from '@nestjs/common';

import {RetiredDevices} from '../../modules/device-connection/device-connection.module';

import type {DevicesRetiredDevices} from '../../modules/devices/public/ports/devices.retiredDevices.port';

/** devices' retired devices port over device-connection's deleted-device set. */
@Injectable()
export class DevicesConnectionRetiredDevicesAdapter
    implements DevicesRetiredDevices
{
    public constructor(private readonly retiredDevices: RetiredDevices) {}

    public markDeleted(externalId: string, atMs?: number): void {
        this.retiredDevices.markDeleted(externalId, atMs);
    }

    public replaceDeleted(
        externalIds: readonly string[],
        asOfMs: number
    ): void {
        this.retiredDevices.replaceDeleted(externalIds, asOfMs);
    }

    public deletedCount(): number {
        return this.retiredDevices.deletedCount();
    }
}
