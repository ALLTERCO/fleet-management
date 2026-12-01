import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {SMOKE_DESCRIBE} from '../../../../../types/api/smoke';
import {
    SmokeGetConfigParamsSchemaDto,
    SmokeGetStatusParamsSchemaDto,
    SmokeMuteParamsSchemaDto,
    SmokeSetConfigParamsSchemaDto
} from '../../../../../types/api/smoke.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class SmokeComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('smoke', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SMOKE_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: SmokeSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: SmokeSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Smoke.SetConfig', () =>
            device.sendRPC('Smoke.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: SmokeGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: SmokeGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Smoke.GetConfig', () =>
            device.sendRPC('Smoke.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: SmokeGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: SmokeGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Smoke.GetStatus', () =>
            device.sendRPC('Smoke.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('Mute', {params: SmokeMuteParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async mute(v: SmokeMuteParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Smoke.Mute', () =>
            device.sendRPC('Smoke.Mute', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
