// DevicePower.* — battery / external power state.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {DEVICEPOWER_DESCRIBE} from '../../../../../types/api/devicepower';
import {
    DevicepowerGetConfigParamsSchemaDto,
    DevicepowerGetStatusParamsSchemaDto,
    DevicepowerSetConfigParamsSchemaDto
} from '../../../../../types/api/devicepower.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class DevicePowerComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('devicepower', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DEVICEPOWER_DESCRIBE;
    }

    @Component.Expose('SetConfig', {
        params: DevicepowerSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: DevicepowerSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('DevicePower.SetConfig', () =>
            device.sendRPC('DevicePower.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {
        params: DevicepowerGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: DevicepowerGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('DevicePower.GetConfig', () =>
            device.sendRPC('DevicePower.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {
        params: DevicepowerGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: DevicepowerGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('DevicePower.GetStatus', () =>
            device.sendRPC('DevicePower.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
