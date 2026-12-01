// EM1.* — monophase energy meter.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {EM1_DESCRIBE} from '../../../../../types/api/em1';
import {
    Em1CalibrateFromParamsSchemaDto,
    Em1GetConfigParamsSchemaDto,
    Em1GetCtTypesParamsSchemaDto,
    Em1GetStatusParamsSchemaDto,
    Em1RevertToFactoryCalibrationParamsSchemaDto,
    Em1SetConfigParamsSchemaDto
} from '../../../../../types/api/em1.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class Em1Component extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('em1', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return EM1_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: Em1SetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: Em1SetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM1.SetConfig', () =>
            device.sendRPC('EM1.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: Em1GetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: Em1GetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM1.GetConfig', () =>
            device.sendRPC('EM1.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: Em1GetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: Em1GetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM1.GetStatus', () =>
            device.sendRPC('EM1.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('GetCTTypes', {params: Em1GetCtTypesParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getCTTypes(v: Em1GetCtTypesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM1.GetCTTypes', () =>
            device.sendRPC('EM1.GetCTTypes', {id: v.id})
        );
    }

    @Component.Expose('CalibrateFrom', {
        params: Em1CalibrateFromParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async calibrateFrom(v: Em1CalibrateFromParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM1.CalibrateFrom', () =>
            device.sendRPC('EM1.CalibrateFrom', {
                id: v.id,
                other_id: v.other_id
            })
        );
    }

    @Component.Expose('RevertToFactoryCalibration', {
        params: Em1RevertToFactoryCalibrationParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async revertToFactoryCalibration(
        v: Em1RevertToFactoryCalibrationParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'EM1.RevertToFactoryCalibration',
            () => device.sendRPC('EM1.RevertToFactoryCalibration', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
