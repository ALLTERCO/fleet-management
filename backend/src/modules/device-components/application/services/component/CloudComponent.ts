// Cloud.* — device-side Shelly Cloud connection.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {CLOUD_DESCRIBE} from '../../../../../types/api/cloud';
import {
    CloudGetConfigParamsSchemaDto,
    CloudGetStatusParamsSchemaDto,
    CloudSetConfigParamsSchemaDto
} from '../../../../../types/api/cloud.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class CloudComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('cloud', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CLOUD_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: CloudSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: CloudSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cloud.SetConfig', () =>
            device.sendRPC('Cloud.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: CloudGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: CloudGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cloud.GetConfig', () =>
            device.sendRPC('Cloud.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: CloudGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: CloudGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Cloud.GetStatus', () =>
            device.sendRPC('Cloud.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
