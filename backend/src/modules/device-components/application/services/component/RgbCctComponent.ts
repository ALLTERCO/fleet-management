import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    RGBCCT_DESCRIBE,
    RGBCCT_SET_PARAMS_SCHEMA,
    type RgbcctSetParams
} from '../../../../../types/api/rgbcct';
import {
    RgbcctDimParamsSchemaDto,
    RgbcctDimStopParamsSchemaDto,
    RgbcctGetConfigParamsSchemaDto,
    RgbcctGetStatusParamsSchemaDto,
    RgbcctSetConfigParamsSchemaDto,
    RgbcctToggleParamsSchemaDto
} from '../../../../../types/api/rgbcct.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';
import {stripShellyIdFromPayload} from '../../utils/deviceComponentsColorPayload.util';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class RgbCctComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('rgbcct', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return RGBCCT_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<RgbcctSetParams & Record<string, unknown>>(
            params,
            RGBCCT_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.Set', () =>
            device.sendRPC('RGBCCT.Set', stripShellyIdFromPayload(v))
        );
    }

    @Component.Expose('Toggle', {params: RgbcctToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: RgbcctToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.Toggle', () =>
            device.sendRPC('RGBCCT.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: RgbcctSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: RgbcctSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.SetConfig', () =>
            device.sendRPC('RGBCCT.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: RgbcctGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: RgbcctGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.GetConfig', () =>
            device.sendRPC('RGBCCT.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: RgbcctGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: RgbcctGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.GetStatus', () =>
            device.sendRPC('RGBCCT.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('DimUp', {params: RgbcctDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimUp(v: RgbcctDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.DimUp', () =>
            device.sendRPC('RGBCCT.DimUp', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimDown', {params: RgbcctDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimDown(v: RgbcctDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.DimDown', () =>
            device.sendRPC('RGBCCT.DimDown', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimStop', {params: RgbcctDimStopParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimStop(v: RgbcctDimStopParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('RGBCCT.DimStop', () =>
            device.sendRPC('RGBCCT.DimStop', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
