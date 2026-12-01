// Modbus.* — device-side Modbus TCP/RTU connector.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {MODBUS_DESCRIBE} from '../../../../../types/api/modbus';
import {
    ModbusGetConfigParamsSchemaDto,
    ModbusGetStatusParamsSchemaDto,
    ModbusSetConfigParamsSchemaDto
} from '../../../../../types/api/modbus.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ModbusComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('modbus', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MODBUS_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: ModbusSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ModbusSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Modbus.SetConfig', () =>
            device.sendRPC('Modbus.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: ModbusGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ModbusGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Modbus.GetConfig', () =>
            device.sendRPC('Modbus.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: ModbusGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ModbusGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Modbus.GetStatus', () =>
            device.sendRPC('Modbus.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
