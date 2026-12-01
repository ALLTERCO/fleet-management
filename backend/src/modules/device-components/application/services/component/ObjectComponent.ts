import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    OBJECT_DESCRIBE,
    OBJECT_SET_PARAMS_SCHEMA,
    type ObjectSetParams
} from '../../../../../types/api/object';
import {
    ObjectSetConfigParamsSchemaDto,
    ObjectShellyIdParamsSchemaDto
} from '../../../../../types/api/object.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ObjectComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('object', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return OBJECT_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: ObjectShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ObjectShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Object.GetConfig', () =>
            device.sendRPC('Object.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: ObjectShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ObjectShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Object.GetStatus', () =>
            device.sendRPC('Object.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: ObjectSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ObjectSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Object.SetConfig', () =>
            device.sendRPC('Object.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(params: unknown) {
        const v = validateOrThrow<ObjectSetParams>(
            params,
            OBJECT_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Object.Set', () =>
            device.sendRPC('Object.Set', {id: v.id, value: v.value})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
