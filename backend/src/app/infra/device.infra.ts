import {Injectable} from '@nestjs/common';

import {RetiredDevices} from '../../modules/device-connection/device-connection.module';
import {loadSavedDevices} from '../../modules/devices/application/services/device/deviceLoad';

/** The device collector's saved devices as a Nest provider. */
@Injectable()
export class DeviceInfra {
    public constructor(private readonly retiredDevices: RetiredDevices) {}

    public async load(): Promise<void> {
        await loadSavedDevices();
        // Seed the retired-device set so soft-deleted devices stay hidden on boot.
        await this.retiredDevices.seedRetiredDevices();
    }
}
