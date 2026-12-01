import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    CCT_DESCRIBE,
    CCT_SET_PARAMS_SCHEMA,
    type CctSetParams
} from '../../../../../types/api/cct';
import {
    CctDimParamsSchemaDto,
    CctDimStopParamsSchemaDto,
    CctGetConfigParamsSchemaDto,
    CctGetStatusParamsSchemaDto,
    CctSetConfigParamsSchemaDto,
    CctToggleParamsSchemaDto
} from '../../../../../types/api/cct.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

function setPayload(v: CctSetParams & Record<string, unknown>) {
    const {shellyID, ...rest} = v;
    void shellyID;
    return rest;
}

@Injectable()
export default class CctComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('cct', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CCT_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<CctSetParams & Record<string, unknown>>(
            params,
            CCT_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.Set', () =>
            device.sendRPC('CCT.Set', setPayload(v))
        );
    }

    @Component.Expose('Toggle', {params: CctToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: CctToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.Toggle', () =>
            device.sendRPC('CCT.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: CctSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: CctSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.SetConfig', () =>
            device.sendRPC('CCT.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: CctGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: CctGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.GetConfig', () =>
            device.sendRPC('CCT.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: CctGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: CctGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.GetStatus', () =>
            device.sendRPC('CCT.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('DimUp', {params: CctDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimUp(v: CctDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.DimUp', () =>
            device.sendRPC('CCT.DimUp', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimDown', {params: CctDimParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimDown(v: CctDimParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.DimDown', () =>
            device.sendRPC('CCT.DimDown', {id: v.id, fade_rate: v.fade_rate})
        );
    }

    @Component.Expose('DimStop', {params: CctDimStopParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async dimStop(v: CctDimStopParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('CCT.DimStop', () =>
            device.sendRPC('CCT.DimStop', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
