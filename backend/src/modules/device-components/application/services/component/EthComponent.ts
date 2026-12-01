// Eth.* — device-side wired Ethernet interface.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {ETH_DESCRIBE} from '../../../../../types/api/eth';
import {
    EthGetConfigParamsSchemaDto,
    EthGetStatusParamsSchemaDto,
    EthListClientsParamsSchemaDto,
    EthSetConfigParamsSchemaDto
} from '../../../../../types/api/eth.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class EthComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('eth', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ETH_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: EthSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: EthSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Eth.SetConfig', () =>
            device.sendRPC('Eth.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: EthGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: EthGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Eth.GetConfig', () =>
            device.sendRPC('Eth.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: EthGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: EthGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Eth.GetStatus', () =>
            device.sendRPC('Eth.GetStatus', {})
        );
    }

    @Component.Expose('ListClients', {params: EthListClientsParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listClients(v: EthListClientsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Eth.ListClients', () =>
            device.sendRPC('Eth.ListClients', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
