import {Injectable} from '@nestjs/common';

import * as deviceLoad from '../../modules/devices/application/services/device/deviceLoad';
import {DevicesDeviceRpcFacade} from '../../modules/devices/public/facade/devices.deviceRpc.facade';
import {DeviceAdmin} from '../../modules/identity-access/public/ports/identityAccess.deviceAdmin.port';

import type {
    IdentityDevice,
    IdentityLoadSavedDevicesOptions
} from '../../modules/identity-access/public/types/identityAccess.types';

/** identity-access's device admin port over the devices module. */
@Injectable()
export class IdentityAccessDeviceAdminAdapter extends DeviceAdmin {
    public constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super();
    }

    public loadSavedDevices(
        options?: IdentityLoadSavedDevicesOptions
    ): Promise<number> {
        return deviceLoad.loadSavedDevices(options);
    }

    public getDeviceOrThrow(shellyID: unknown): IdentityDevice {
        return this.deviceRpc.getDeviceOrThrow(shellyID);
    }

    public wrapDeviceRpc<T>(label: string, fn: () => Promise<T>): Promise<T> {
        return this.deviceRpc.wrapDeviceRpc(label, fn);
    }
}
