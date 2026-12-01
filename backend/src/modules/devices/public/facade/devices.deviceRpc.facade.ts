// devices' device-RPC helpers for other modules (TARGET 6.1): every method forwards
// to today's internal function; nothing is kept here.

import {Injectable} from '@nestjs/common';

import * as DeviceAdminRpc from '../../application/services/deviceAdminRpc';

/** The device lookup and error wrapping every device RPC component uses. */
@Injectable()
export class DevicesDeviceRpcFacade {
    /** The connected device; throws InvalidParams for a non-string id and DeviceNotFound for an unknown one. */
    public getDeviceOrThrow(shellyID: unknown) {
        return DeviceAdminRpc.getDeviceOrThrow(shellyID);
    }

    /** Runs fn; any failure is rethrown as DeviceFailed with the label. */
    public wrapDeviceRpc<T>(label: string, fn: () => Promise<T>): Promise<T> {
        return DeviceAdminRpc.wrapDeviceRpc(label, fn);
    }
}
