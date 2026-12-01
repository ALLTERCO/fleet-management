import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    RGBW_DESCRIBE,
    RGBW_SET_PARAMS_SCHEMA,
    type RgbwSetParams
} from '../../../../../types/api/rgbw';
import {
    RgbwDimParamsSchemaDto,
    RgbwDimStopParamsSchemaDto,
    RgbwGetConfigParamsSchemaDto,
    RgbwGetStatusParamsSchemaDto,
    RgbwSetConfigParamsSchemaDto,
    RgbwToggleParamsSchemaDto
} from '../../../../../types/api/rgbw.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';
import {stripShellyIdFromPayload} from '../../utils/deviceComponentsColorPayload.util';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class RgbwComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('rgbw', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return RGBW_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<RgbwSetParams & Record<string, unknown>>(
            params,
            RGBW_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.Set', () =>
            device.sendRPC('RGBW.Set', stripShellyIdFromPayload(v))
        );
    }

    @Component.Expose('Toggle', {params: RgbwToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: RgbwToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.Toggle', () =>
            device.sendRPC('RGBW.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: RgbwSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: RgbwSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.SetConfig', () =>
            device.sendRPC('RGBW.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: RgbwGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: RgbwGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.GetConfig', () =>
            device.sendRPC('RGBW.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: RgbwGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: RgbwGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.GetStatus', () =>
            device.sendRPC('RGBW.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('DimUp', {params: RgbwDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimUp(v: RgbwDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.DimUp', () =>
            device.sendRPC('RGBW.DimUp', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimDown', {params: RgbwDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimDown(v: RgbwDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.DimDown', () =>
            device.sendRPC('RGBW.DimDown', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimStop', {params: RgbwDimStopParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimStop(v: RgbwDimStopParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBW.DimStop', () =>
            device.sendRPC('RGBW.DimStop', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
