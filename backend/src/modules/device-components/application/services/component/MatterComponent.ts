import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {MATTER_DESCRIBE} from '../../../../../types/api/matter';
import {
    MatterFactoryResetParamsSchemaDto,
    MatterGetConfigParamsSchemaDto,
    MatterGetSetupCodeParamsSchemaDto,
    MatterGetStatusParamsSchemaDto,
    MatterSetConfigParamsSchemaDto
} from '../../../../../types/api/matter.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class MatterComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('matter', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MATTER_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: MatterSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: MatterSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Matter.SetConfig', () =>
            device.sendRPC('Matter.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetSetupCode', {
        params: MatterGetSetupCodeParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getSetupCode(v: MatterGetSetupCodeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Matter.GetSetupCode', () =>
            device.sendRPC('Matter.GetSetupCode', {})
        );
    }

    @Component.Expose('GetConfig', {params: MatterGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: MatterGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Matter.GetConfig', () =>
            device.sendRPC('Matter.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: MatterGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: MatterGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Matter.GetStatus', () =>
            device.sendRPC('Matter.GetStatus', {})
        );
    }

    @Component.Expose('FactoryReset', {
        params: MatterFactoryResetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async factoryReset(v: MatterFactoryResetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Matter.FactoryReset', () =>
            device.sendRPC('Matter.FactoryReset', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
