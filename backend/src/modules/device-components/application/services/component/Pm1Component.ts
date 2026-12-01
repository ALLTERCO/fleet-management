// PM1.* — single-phase power meter.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {PM1_DESCRIBE} from '../../../../../types/api/pm1';
import {
    Pm1GetConfigParamsSchemaDto,
    Pm1GetStatusParamsSchemaDto,
    Pm1ResetCountersParamsSchemaDto,
    Pm1SetConfigParamsSchemaDto
} from '../../../../../types/api/pm1.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class Pm1Component extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('pm1', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PM1_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: Pm1SetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: Pm1SetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PM1.SetConfig', () =>
            device.sendRPC('PM1.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: Pm1GetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: Pm1GetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PM1.GetConfig', () =>
            device.sendRPC('PM1.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: Pm1GetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: Pm1GetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PM1.GetStatus', () =>
            device.sendRPC('PM1.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('ResetCounters', {
        params: Pm1ResetCountersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetCounters(v: Pm1ResetCountersParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PM1.ResetCounters', () =>
            device.sendRPC('PM1.ResetCounters', {id: v.id, type: v.type})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
