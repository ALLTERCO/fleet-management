import {OTA_DESCRIBE} from '@contracts/ota';
import {
    OtaDataParamsDto,
    OtaShellyOnlyParamsDto,
    OtaStartParamsDto,
    OtaUpdateParamsDto,
    OtaWriteParamsDto
} from '@contracts/ota.dto';
import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import RpcError from '@platform/rpc/types/RpcError';
import {assertFirmwareMethodAllowed} from '@platform/rpc/utils/firmwareMethodGuard';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {OTA_RPC} from '../dto/firmwareRpc.dto';
import {FIRMWARE_PERMISSION} from '../permissions/firmwareRpc.permission';

import type {DescribeOutput} from '@platform/rpc/types/describe';

@RpcController({name: OTA_RPC.namespace})
export class FirmwareOtaRpc {
    public constructor(private readonly devices: DevicesFacade) {}

    @NoRecord()
    @RpcMethod(OTA_RPC.method.Describe)
    @RequirePermission(FIRMWARE_PERMISSION.open)
    public describe(): DescribeOutput {
        return OTA_DESCRIBE;
    }

    // The device fetches the url and the caller holds devices:execute, so the url is relayed as-is.
    @RpcMethod(OTA_RPC.method.Update, {params: OtaUpdateParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async update(params: OtaUpdateParamsDto): Promise<unknown> {
        return this.relay('OTA.Update', params.shellyID, {url: params.url});
    }

    @RpcMethod(OTA_RPC.method.Start, {params: OtaStartParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async start(params: OtaStartParamsDto): Promise<unknown> {
        return this.relay('OTA.Start', params.shellyID, {size: params.size});
    }

    @RpcMethod(OTA_RPC.method.Write, {params: OtaWriteParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async write(params: OtaWriteParamsDto): Promise<unknown> {
        return this.relay('OTA.Write', params.shellyID, {
            offset: params.offset,
            data: params.data
        });
    }

    @RpcMethod(OTA_RPC.method.Data, {params: OtaDataParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async data(params: OtaDataParamsDto): Promise<unknown> {
        return this.relay('OTA.Data', params.shellyID, {data: params.data});
    }

    @RpcMethod(OTA_RPC.method.Commit, {params: OtaShellyOnlyParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async commit(params: OtaShellyOnlyParamsDto): Promise<unknown> {
        return this.relay('OTA.Commit', params.shellyID, {});
    }

    @RpcMethod(OTA_RPC.method.Abort, {params: OtaShellyOnlyParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async abort(params: OtaShellyOnlyParamsDto): Promise<unknown> {
        return this.relay('OTA.Abort', params.shellyID, {});
    }

    @RpcMethod(OTA_RPC.method.Revert, {params: OtaShellyOnlyParamsDto})
    @RequirePermission(FIRMWARE_PERMISSION.deviceExecute)
    public async revert(params: OtaShellyOnlyParamsDto): Promise<unknown> {
        return this.relay('OTA.Revert', params.shellyID, {});
    }

    // A device failure reaches the caller as a device error that names the method.
    private async relay(
        method: string,
        shellyID: string,
        params: object
    ): Promise<unknown> {
        assertFirmwareMethodAllowed(method);
        const device = this.devices.getDevice(shellyID);
        if (!device) throw RpcError.DeviceNotFound();
        try {
            return await device.sendRPC(method, params);
        } catch (err: unknown) {
            throw RpcError.DeviceFailed(method, err);
        }
    }
}
