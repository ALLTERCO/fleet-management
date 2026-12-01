// IRCode.* — IR code namespace of the pre-market IR Controller (app IRG4).
// Thin passthrough only; the preview firmware documents no param shapes, so
// the device-defined payload travels through unchanged.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {IRCODE_DESCRIBE} from '../../../../../types/api/ircode';
import {
    IrcodeEmitParamsSchemaDto,
    IrcodeGetConfigParamsSchemaDto,
    IrcodeGetStatusParamsSchemaDto,
    IrcodeSetConfigParamsSchemaDto
} from '../../../../../types/api/ircode.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class IrCodeComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ircode', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return IRCODE_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: IrcodeGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(params: IrcodeGetConfigParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRCode.GetConfig', () =>
            device.sendRPC('IRCode.GetConfig', v.params ?? {})
        );
    }

    @Component.Expose('GetStatus', {params: IrcodeGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(params: IrcodeGetStatusParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRCode.GetStatus', () =>
            device.sendRPC('IRCode.GetStatus', v.params ?? {})
        );
    }

    @Component.Expose('SetConfig', {params: IrcodeSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(params: IrcodeSetConfigParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRCode.SetConfig', () =>
            device.sendRPC('IRCode.SetConfig', v.params ?? {})
        );
    }

    @Component.Expose('Emit', {params: IrcodeEmitParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async rpcEmit(params: IrcodeEmitParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('IRCode.Emit', () =>
            device.sendRPC('IRCode.Emit', v.params ?? {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
