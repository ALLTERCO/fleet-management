import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {ILLUMINANCE_DESCRIBE} from '../../../../../types/api/illuminance';
import {
    IlluminanceGetConfigParamsSchemaDto,
    IlluminanceGetStatusParamsSchemaDto,
    IlluminanceSetConfigParamsSchemaDto
} from '../../../../../types/api/illuminance.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class IlluminanceComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('illuminance', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ILLUMINANCE_DESCRIBE;
    }

    @Component.Expose('SetConfig', {
        params: IlluminanceSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: IlluminanceSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Illuminance.SetConfig', () =>
            device.sendRPC('Illuminance.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {
        params: IlluminanceGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: IlluminanceGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Illuminance.GetConfig', () =>
            device.sendRPC('Illuminance.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {
        params: IlluminanceGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: IlluminanceGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Illuminance.GetStatus', () =>
            device.sendRPC('Illuminance.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
