import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {ADDON_DESCRIBE} from '../../../../../types/api/addon';
import {
    AddonPeripheralGetConfigParamsSchemaDto,
    AddonPeripheralSetConfigParamsSchemaDto,
    AddonProOutputAddPeripheralParamsSchemaDto,
    AddonProOutputRemovePeripheralParamsSchemaDto,
    AddonSensorAddPeripheralParamsSchemaDto,
    AddonSensorRemovePeripheralParamsSchemaDto,
    AddonShellyOnlyParamsSchemaDto
} from '../../../../../types/api/addon.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class AddonComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('addon', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ADDON_DESCRIBE;
    }

    @Component.Expose('Sensor.GetPeripherals', {
        params: AddonShellyOnlyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getSensorPeripherals(rawParams: AddonShellyOnlyParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Addon.Sensor.GetPeripherals', () =>
            device.sendRPC('SensorAddon.GetPeripherals', {})
        );
    }

    @Component.Expose('Sensor.OneWireScan', {
        params: AddonShellyOnlyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async sensorOneWireScan(rawParams: AddonShellyOnlyParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Addon.Sensor.OneWireScan', () =>
            device.sendRPC('SensorAddon.OneWireScan', {})
        );
    }

    @Component.Expose('Sensor.AddPeripheral', {
        params: AddonSensorAddPeripheralParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addSensorPeripheral(
        rawParams: AddonSensorAddPeripheralParamsSchemaDto
    ) {
        const {shellyID, type, attrs} = rawParams;
        const payload: Record<string, unknown> = {type};
        if (attrs !== undefined) payload.attrs = attrs;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Addon.Sensor.AddPeripheral', () =>
            device.sendRPC('SensorAddon.AddPeripheral', payload)
        );
    }

    @Component.Expose('Sensor.RemovePeripheral', {
        params: AddonSensorRemovePeripheralParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async removeSensorPeripheral(
        rawParams: AddonSensorRemovePeripheralParamsSchemaDto
    ) {
        const {shellyID, component} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Addon.Sensor.RemovePeripheral',
            () => device.sendRPC('SensorAddon.RemovePeripheral', {component})
        );
    }

    @Component.Expose('ProOutput.GetPeripherals', {
        params: AddonShellyOnlyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getProOutputPeripherals(rawParams: AddonShellyOnlyParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Addon.ProOutput.GetPeripherals',
            () => device.sendRPC('ProOutputAddon.GetPeripherals', {})
        );
    }

    @Component.Expose('ProOutput.AddPeripheral', {
        params: AddonProOutputAddPeripheralParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addProOutputPeripheral(
        rawParams: AddonProOutputAddPeripheralParamsSchemaDto
    ) {
        const {shellyID, type} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Addon.ProOutput.AddPeripheral',
            () => device.sendRPC('ProOutputAddon.AddPeripheral', {type})
        );
    }

    @Component.Expose('ProOutput.RemovePeripheral', {
        params: AddonProOutputRemovePeripheralParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async removeProOutputPeripheral(
        rawParams: AddonProOutputRemovePeripheralParamsSchemaDto
    ) {
        const {shellyID, component} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Addon.ProOutput.RemovePeripheral',
            () => device.sendRPC('ProOutputAddon.RemovePeripheral', {component})
        );
    }

    @Component.Expose('Peripheral.GetConfig', {
        params: AddonPeripheralGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getPeripheralConfig(
        rawParams: AddonPeripheralGetConfigParamsSchemaDto
    ) {
        const {shellyID, component, id} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Addon.Peripheral.GetConfig', () =>
            device.sendRPC(`${component}.GetConfig`, {id})
        );
    }

    @Component.Expose('Peripheral.SetConfig', {
        params: AddonPeripheralSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setPeripheralConfig(
        rawParams: AddonPeripheralSetConfigParamsSchemaDto
    ) {
        const {shellyID, component, id, config} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Addon.Peripheral.SetConfig', () =>
            device.sendRPC(`${component}.SetConfig`, {id, config})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
