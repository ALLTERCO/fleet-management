// Mqtt.* — device-side MQTT client.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {MQTT_DESCRIBE} from '../../../../../types/api/mqtt';
import {
    MqttGetConfigParamsSchemaDto,
    MqttGetStatusParamsSchemaDto,
    MqttSetConfigParamsSchemaDto
} from '../../../../../types/api/mqtt.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class MqttComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('mqtt', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MQTT_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: MqttSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: MqttSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Mqtt.SetConfig', () =>
            device.sendRPC('Mqtt.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: MqttGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: MqttGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Mqtt.GetConfig', () =>
            device.sendRPC('Mqtt.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: MqttGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: MqttGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Mqtt.GetStatus', () =>
            device.sendRPC('Mqtt.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
