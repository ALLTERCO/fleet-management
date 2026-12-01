// IR.* — pre-market IR Controller (app IRG4) top-level namespace. Thin
// passthrough only; the firmware contract is preview and undocumented, so
// nothing is interpreted here.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {IR_DESCRIBE} from '../../../../../types/api/ir';
import {
    IrAddDeviceParamsSchemaDto,
    IrDeleteDeviceParamsSchemaDto,
    IrGetConfigParamsSchemaDto,
    IrGetStatusParamsSchemaDto,
    IrSetConfigParamsSchemaDto
} from '../../../../../types/api/ir.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class IrComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ir', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return IR_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: IrGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: IrGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IR.GetConfig', () =>
            device.sendRPC('IR.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: IrGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: IrGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IR.GetStatus', () =>
            device.sendRPC('IR.GetStatus', {})
        );
    }

    @Component.Expose('SetConfig', {params: IrSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: IrSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IR.SetConfig', () =>
            device.sendRPC('IR.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('AddDevice', {params: IrAddDeviceParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async rpcAddDevice(params: IrAddDeviceParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IR.AddDevice', () =>
            device.sendRPC('IR.AddDevice', v.params ?? {})
        );
    }

    @Component.Expose('DeleteDevice', {params: IrDeleteDeviceParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async rpcDeleteDevice(params: IrDeleteDeviceParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IR.DeleteDevice', () =>
            device.sendRPC('IR.DeleteDevice', v.params ?? {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
