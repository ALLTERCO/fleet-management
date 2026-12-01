// Device-side KNX integration (Pro line). 4 wrappers: global SetConfig +
// per-component KNX bindings (KNXSwitch/Light/Cover/Input).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {KNX_DESCRIBE} from '../../../../../types/api/knx';
import {
    KnxComponentKeyParamsSchemaDto,
    KnxGetConfigParamsSchemaDto,
    KnxGetStatusParamsSchemaDto,
    KnxListComponentsParamsSchemaDto,
    KnxSetComponentConfigParamsSchemaDto,
    KnxSetConfigParamsSchemaDto
} from '../../../../../types/api/knx.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class KnxComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('knx', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return KNX_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: KnxSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: KnxSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.SetConfig', () =>
            device.sendRPC('KNX.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: KnxGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: KnxGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.GetConfig', () =>
            device.sendRPC('KNX.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: KnxGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: KnxGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.GetStatus', () =>
            device.sendRPC('KNX.GetStatus', {})
        );
    }

    @Component.Expose('GetComponentConfig', {
        params: KnxComponentKeyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getComponentConfig(v: KnxComponentKeyParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.GetComponentConfig', () =>
            device.sendRPC('KNX.GetComponentConfig', {key: v.key})
        );
    }

    @Component.Expose('SetComponentConfig', {
        params: KnxSetComponentConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setComponentConfig(v: KnxSetComponentConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.SetComponentConfig', () =>
            device.sendRPC('KNX.SetComponentConfig', {
                key: v.key,
                config: v.config
            })
        );
    }

    @Component.Expose('ListComponents', {
        params: KnxListComponentsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listComponents(v: KnxListComponentsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KNX.ListComponents', () =>
            device.sendRPC('KNX.ListComponents', {offset: v.offset})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
