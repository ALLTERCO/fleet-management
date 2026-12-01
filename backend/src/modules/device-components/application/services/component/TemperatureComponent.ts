// Temperature.* — temperature sensor component.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {TEMPERATURE_DESCRIBE} from '../../../../../types/api/temperature';
import {
    TemperatureGetConfigParamsSchemaDto,
    TemperatureGetStatusParamsSchemaDto,
    TemperatureSetConfigParamsSchemaDto
} from '../../../../../types/api/temperature.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class TemperatureComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('temperature', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return TEMPERATURE_DESCRIBE;
    }

    @Component.Expose('SetConfig', {
        params: TemperatureSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: TemperatureSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Temperature.SetConfig', () =>
            device.sendRPC('Temperature.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {
        params: TemperatureGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: TemperatureGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Temperature.GetConfig', () =>
            device.sendRPC('Temperature.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {
        params: TemperatureGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: TemperatureGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Temperature.GetStatus', () =>
            device.sendRPC('Temperature.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
