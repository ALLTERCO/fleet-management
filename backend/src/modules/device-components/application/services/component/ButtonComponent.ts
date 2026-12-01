// Virtual Button.* — logical button aggregator (BLU-sourced or scripted).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {BUTTON_DESCRIBE} from '../../../../../types/api/button';
import {
    ButtonGetConfigParamsSchemaDto,
    ButtonGetStatusParamsSchemaDto,
    ButtonSetConfigParamsSchemaDto,
    ButtonTriggerParamsSchemaDto
} from '../../../../../types/api/button.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ButtonComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('button', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return BUTTON_DESCRIBE;
    }

    @Component.Expose('Trigger', {params: ButtonTriggerParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async trigger(v: ButtonTriggerParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Button.Trigger', () =>
            device.sendRPC('Button.Trigger', {id: v.id, event: v.event})
        );
    }

    @Component.Expose('SetConfig', {params: ButtonSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ButtonSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Button.SetConfig', () =>
            device.sendRPC('Button.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: ButtonGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ButtonGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Button.GetConfig', () =>
            device.sendRPC('Button.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: ButtonGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ButtonGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Button.GetStatus', () =>
            device.sendRPC('Button.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
