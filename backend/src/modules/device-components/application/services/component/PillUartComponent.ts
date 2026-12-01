// PillUart.* — preview firmware namespace of the Pill in uart mode. Thin
// passthrough only; the firmware contract is not yet documented, so nothing
// is interpreted here.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {PILLUART_DESCRIBE} from '../../../../../types/api/pilluart';
import {
    PilluartGetConfigParamsSchemaDto,
    PilluartGetStatusParamsSchemaDto,
    PilluartSetConfigParamsSchemaDto
} from '../../../../../types/api/pilluart.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class PillUartComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('pilluart', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PILLUART_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: PilluartSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: PilluartSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PillUart.SetConfig', () =>
            device.sendRPC('PillUart.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: PilluartGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: PilluartGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PillUart.GetConfig', () =>
            device.sendRPC('PillUart.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: PilluartGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: PilluartGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PillUart.GetStatus', () =>
            device.sendRPC('PillUart.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
