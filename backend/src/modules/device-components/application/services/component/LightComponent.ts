import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    LIGHT_DESCRIBE,
    LIGHT_SET_ALL_PARAMS_SCHEMA,
    LIGHT_SET_PARAMS_SCHEMA,
    type LightSetAllParams,
    type LightSetParams
} from '../../../../../types/api/light';
import {
    LightCalibrateParamsSchemaDto,
    LightDimParamsSchemaDto,
    LightDimStopParamsSchemaDto,
    LightGetConfigParamsSchemaDto,
    LightGetStatusParamsSchemaDto,
    LightResetCountersParamsSchemaDto,
    LightSetConfigParamsSchemaDto,
    LightToggleParamsSchemaDto
} from '../../../../../types/api/light.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

// Strip shellyID; pass everything else through (device validates ranges).
function setPayload(v: LightSetParams & Record<string, unknown>) {
    const {shellyID, ...rest} = v;
    void shellyID;
    return rest;
}

@Injectable()
export default class LightComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('light', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return LIGHT_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<LightSetParams & Record<string, unknown>>(
            params,
            LIGHT_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.Set', () =>
            device.sendRPC('Light.Set', setPayload(v))
        );
    }

    @Component.Expose('Toggle', {params: LightToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: LightToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.Toggle', () =>
            device.sendRPC('Light.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: LightSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: LightSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.SetConfig', () =>
            device.sendRPC('Light.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('Calibrate', {params: LightCalibrateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async calibrate(v: LightCalibrateParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.Calibrate', () =>
            device.sendRPC('Light.Calibrate', {id: v.id})
        );
    }

    @Component.Expose('GetConfig', {params: LightGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: LightGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.GetConfig', () =>
            device.sendRPC('Light.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: LightGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: LightGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.GetStatus', () =>
            device.sendRPC('Light.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('DimUp', {params: LightDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimUp(v: LightDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.DimUp', () =>
            device.sendRPC('Light.DimUp', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimDown', {params: LightDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimDown(v: LightDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.DimDown', () =>
            device.sendRPC('Light.DimDown', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimStop', {params: LightDimStopParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimStop(v: LightDimStopParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.DimStop', () =>
            device.sendRPC('Light.DimStop', {id: v.id})
        );
    }

    @Component.Expose('ResetCounters', {
        params: LightResetCountersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetCounters(v: LightResetCountersParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.ResetCounters', () =>
            device.sendRPC('Light.ResetCounters', {id: v.id, types: v.types})
        );
    }

    @Component.Expose('SetAll')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setAll(params: unknown) {
        const v = validateOrThrow<LightSetAllParams>(
            params,
            LIGHT_SET_ALL_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Light.SetAll', () =>
            device.sendRPC('Light.SetAll', {
                on: v.on,
                brightness: v.brightness,
                transition_duration: v.transition_duration,
                toggle_after: v.toggle_after,
                offset: v.offset
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
