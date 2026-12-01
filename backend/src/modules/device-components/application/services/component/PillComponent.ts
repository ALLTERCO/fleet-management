import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {PILL_DESCRIBE} from '../../../../../types/api/pill';
import {
    PillGetConfigParamsSchemaDto,
    PillGetStatusParamsSchemaDto,
    PillSetConfigParamsSchemaDto
} from '../../../../../types/api/pill.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class PillComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('pill', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PILL_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: PillSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: PillSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Pill.SetConfig', () =>
            device.sendRPC('Pill.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: PillGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: PillGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Pill.GetConfig', () =>
            device.sendRPC('Pill.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: PillGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: PillGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Pill.GetStatus', () =>
            device.sendRPC('Pill.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
