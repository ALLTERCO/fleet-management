import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    CURY_DESCRIBE,
    CURY_SET_MODE_PARAMS_SCHEMA,
    type CurySetModeParams
} from '../../../../../types/api/cury';
import {
    CuryBoostParamsSchemaDto,
    CuryGetConfigParamsSchemaDto,
    CuryGetStatusParamsSchemaDto,
    CuryGetVialInfoParamsSchemaDto,
    CurySetAwayModeParamsSchemaDto,
    CurySetConfigParamsSchemaDto,
    CurySetParamsSchemaDto,
    CuryStopBoostParamsSchemaDto
} from '../../../../../types/api/cury.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class CuryComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('cury', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CURY_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: CuryGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: CuryGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.GetConfig', () =>
            device.sendRPC('Cury.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: CurySetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: CurySetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.SetConfig', () =>
            device.sendRPC('Cury.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetStatus', {params: CuryGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: CuryGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.GetStatus', () =>
            device.sendRPC('Cury.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('SetMode')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setMode(params: unknown) {
        const v = validateOrThrow<CurySetModeParams>(
            params,
            CURY_SET_MODE_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.SetMode', () =>
            device.sendRPC('Cury.SetMode', {id: v.id, mode: v.mode ?? null})
        );
    }

    @Component.Expose('SetAwayMode', {params: CurySetAwayModeParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setAwayMode(v: CurySetAwayModeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.SetAwayMode', () =>
            device.sendRPC('Cury.SetAwayMode', {id: v.id, on: v.on})
        );
    }

    @Component.Expose('Set', {params: CurySetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(v: CurySetParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id, slot: v.slot};
        if (v.on !== undefined) payload.on = v.on;
        if (v.intensity !== undefined) payload.intensity = v.intensity;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.Set', () =>
            device.sendRPC('Cury.Set', payload)
        );
    }

    @Component.Expose('Boost', {params: CuryBoostParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async boost(v: CuryBoostParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.Boost', () =>
            device.sendRPC('Cury.Boost', {id: v.id, slot: v.slot})
        );
    }

    @Component.Expose('StopBoost', {params: CuryStopBoostParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async stopBoost(v: CuryStopBoostParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.StopBoost', () =>
            device.sendRPC('Cury.StopBoost', {id: v.id, slot: v.slot})
        );
    }

    @Component.Expose('GetVialInfo', {params: CuryGetVialInfoParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getVialInfo(v: CuryGetVialInfoParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.slot !== undefined) payload.slot = v.slot;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cury.GetVialInfo', () =>
            device.sendRPC('Cury.GetVialInfo', payload)
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
