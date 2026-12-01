import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {SERVICE_DESCRIBE} from '../../../../../types/api/service';
import {
    ServiceSetConfigParamsSchemaDto,
    ServiceShellyIdParamsSchemaDto
} from '../../../../../types/api/service.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ServiceComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('service', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SERVICE_DESCRIBE;
    }

    @Component.Expose('GetInfo', {params: ServiceShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetInfo(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.GetInfo', () =>
            device.sendRPC('Service.GetInfo', {id: v.id})
        );
    }

    @Component.Expose('GetConfig', {params: ServiceShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.GetConfig', () =>
            device.sendRPC('Service.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: ServiceShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.GetStatus', () =>
            device.sendRPC('Service.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('GetResources', {params: ServiceShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetResources(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.GetResources', () =>
            device.sendRPC('Service.GetResources', {id: v.id})
        );
    }

    @Component.Expose('ListConfigOptions', {
        params: ServiceShellyIdParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListConfigOptions(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.ListConfigOptions', () =>
            device.sendRPC('Service.ListConfigOptions', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: ServiceSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ServiceSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.SetConfig', () =>
            device.sendRPC('Service.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('ResetCounters', {params: ServiceShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcResetCounters(v: ServiceShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Service.ResetCounters', () =>
            device.sendRPC('Service.ResetCounters', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
