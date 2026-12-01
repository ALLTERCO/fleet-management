import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {COVER_DESCRIBE} from '../../../../../types/api/cover';
import {
    CoverGetConfigParamsSchemaDto,
    CoverGetStatusParamsSchemaDto,
    CoverGoToPositionParamsSchemaDto,
    CoverIdParamsSchemaDto,
    CoverOpenCloseParamsSchemaDto,
    CoverResetCountersParamsSchemaDto,
    CoverSetConfigParamsSchemaDto
} from '../../../../../types/api/cover.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class CoverComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('cover', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return COVER_DESCRIBE;
    }

    @Component.Expose('Open', {params: CoverOpenCloseParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async open(v: CoverOpenCloseParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.duration !== undefined) payload.duration = v.duration;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.Open', () =>
            device.sendRPC('Cover.Open', payload)
        );
    }

    @Component.Expose('Close', {params: CoverOpenCloseParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async close(v: CoverOpenCloseParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.duration !== undefined) payload.duration = v.duration;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.Close', () =>
            device.sendRPC('Cover.Close', payload)
        );
    }

    @Component.Expose('Stop', {params: CoverIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async stop(v: CoverIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.Stop', () =>
            device.sendRPC('Cover.Stop', {id: v.id})
        );
    }

    @Component.Expose('GoToPosition', {
        params: CoverGoToPositionParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async goToPosition(v: CoverGoToPositionParamsSchemaDto) {
        if (v.pos === undefined && v.slat_pos === undefined) {
            throw RpcError.InvalidParams('Expected pos and/or slat_pos');
        }
        const payload: Record<string, unknown> = {id: v.id};
        if (v.pos !== undefined) payload.pos = v.pos;
        if (v.slat_pos !== undefined) payload.slat_pos = v.slat_pos;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.GoToPosition', () =>
            device.sendRPC('Cover.GoToPosition', payload)
        );
    }

    @Component.Expose('Calibrate', {params: CoverIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async calibrate(v: CoverIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.Calibrate', () =>
            device.sendRPC('Cover.Calibrate', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: CoverSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: CoverSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.SetConfig', () =>
            device.sendRPC('Cover.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('ResetCounters', {
        params: CoverResetCountersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetCounters(v: CoverResetCountersParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.types !== undefined) payload.types = v.types;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.ResetCounters', () =>
            device.sendRPC('Cover.ResetCounters', payload)
        );
    }

    @Component.Expose('GetConfig', {params: CoverGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: CoverGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.GetConfig', () =>
            device.sendRPC('Cover.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: CoverGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: CoverGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cover.GetStatus', () =>
            device.sendRPC('Cover.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
