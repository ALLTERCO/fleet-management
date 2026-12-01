import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {BLUGW_DESCRIBE} from '../../../../../types/api/blugw';
import {
    BlugwGetConfigParamsSchemaDto,
    BlugwGetStatusParamsSchemaDto,
    BlugwSetConfigParamsSchemaDto
} from '../../../../../types/api/blugw.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class BluGwComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('blugw', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return BLUGW_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: BlugwSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setBluGwConfig(v: BlugwSetConfigParamsSchemaDto) {
        if (Object.keys(v.config).length === 0) {
            throw RpcError.InvalidParams(
                'config must be a non-empty plain object'
            );
        }
        if (
            'sys_led_enable' in v.config &&
            typeof v.config.sys_led_enable !== 'boolean'
        ) {
            throw RpcError.InvalidParams(
                'config.sys_led_enable must be boolean'
            );
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BluGw.SetConfig', () =>
            device.sendRPC('BluGw.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: BlugwGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: BlugwGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BluGw.GetConfig', () =>
            device.sendRPC('BluGw.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: BlugwGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: BlugwGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BluGw.GetStatus', () =>
            device.sendRPC('BluGw.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
