// IRDevice.* — keyed irdevice:N namespace of the pre-market IR Controller
// (app IRG4). Thin passthrough only; the validated id always wins over any
// firmware-defined extras so a caller cannot retarget the call.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {IRDEVICE_DESCRIBE} from '../../../../../types/api/irdevice';
import {
    IrdeviceDeleteCodeParamsSchemaDto,
    IrdeviceGetConfigParamsSchemaDto,
    IrdeviceGetStatusParamsSchemaDto,
    IrdeviceLearnCodeParamsSchemaDto,
    IrdeviceSetConfigParamsSchemaDto
} from '../../../../../types/api/irdevice.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class IrDeviceComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('irdevice', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return IRDEVICE_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: IrdeviceGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: IrdeviceGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRDevice.GetConfig', () =>
            device.sendRPC('IRDevice.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: IrdeviceGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: IrdeviceGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRDevice.GetStatus', () =>
            device.sendRPC('IRDevice.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: IrdeviceSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: IrdeviceSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRDevice.SetConfig', () =>
            device.sendRPC('IRDevice.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('LearnCode', {params: IrdeviceLearnCodeParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async rpcLearnCode(params: IrdeviceLearnCodeParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRDevice.LearnCode', () =>
            device.sendRPC('IRDevice.LearnCode', {
                ...(v.params ?? {}),
                id: v.id
            })
        );
    }

    @Component.Expose('DeleteCode', {params: IrdeviceDeleteCodeParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async rpcDeleteCode(params: IrdeviceDeleteCodeParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRDevice.DeleteCode', () =>
            device.sendRPC('IRDevice.DeleteCode', {
                ...(v.params ?? {}),
                id: v.id
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
