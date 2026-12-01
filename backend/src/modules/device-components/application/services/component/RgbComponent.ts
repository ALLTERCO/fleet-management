import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    RGB_DESCRIBE,
    RGB_SET_PARAMS_SCHEMA,
    type RgbSetParams
} from '../../../../../types/api/rgb';
import {
    RgbDimParamsSchemaDto,
    RgbDimStopParamsSchemaDto,
    RgbGetConfigParamsSchemaDto,
    RgbGetStatusParamsSchemaDto,
    RgbSetConfigParamsSchemaDto,
    RgbToggleParamsSchemaDto
} from '../../../../../types/api/rgb.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';
import {stripShellyIdFromPayload} from '../../utils/deviceComponentsColorPayload.util';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class RgbComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('rgb', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return RGB_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<RgbSetParams & Record<string, unknown>>(
            params,
            RGB_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.Set', () =>
            device.sendRPC('RGB.Set', stripShellyIdFromPayload(v))
        );
    }

    @Component.Expose('Toggle', {params: RgbToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: RgbToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.Toggle', () =>
            device.sendRPC('RGB.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: RgbSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: RgbSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.SetConfig', () =>
            device.sendRPC('RGB.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: RgbGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: RgbGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.GetConfig', () =>
            device.sendRPC('RGB.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: RgbGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: RgbGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.GetStatus', () =>
            device.sendRPC('RGB.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('DimUp', {params: RgbDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimUp(v: RgbDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.DimUp', () =>
            device.sendRPC('RGB.DimUp', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimDown', {params: RgbDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimDown(v: RgbDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.DimDown', () =>
            device.sendRPC('RGB.DimDown', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimStop', {params: RgbDimStopParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimStop(v: RgbDimStopParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGB.DimStop', () =>
            device.sendRPC('RGB.DimStop', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
