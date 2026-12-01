// KVS.* — device-side persistent key-value store.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    KVS_DESCRIBE,
    KVS_SET_PARAMS_SCHEMA,
    type KvsSetParams
} from '../../../../../types/api/kvs';
import {
    KvsDeleteParamsSchemaDto,
    KvsGetManyParamsSchemaDto,
    KvsGetParamsSchemaDto,
    KvsListParamsSchemaDto
} from '../../../../../types/api/kvs.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class KvsComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('kvs', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return KVS_DESCRIBE;
    }

    @Component.Expose('Get', {params: KvsGetParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGet(v: KvsGetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KVS.Get', () =>
            device.sendRPC('KVS.Get', {key: v.key})
        );
    }

    @Component.Expose('GetMany', {params: KvsGetManyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getMany(v: KvsGetManyParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KVS.GetMany', () =>
            device.sendRPC('KVS.GetMany', {match: v.match, offset: v.offset})
        );
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSet(params: unknown) {
        const v = validateOrThrow<KvsSetParams>(params, KVS_SET_PARAMS_SCHEMA);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KVS.Set', () =>
            device.sendRPC('KVS.Set', {
                key: v.key,
                value: v.value,
                etag: v.etag
            })
        );
    }

    @Component.Expose('Delete', {params: KvsDeleteParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcDelete(v: KvsDeleteParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KVS.Delete', () =>
            device.sendRPC('KVS.Delete', {key: v.key, etag: v.etag})
        );
    }

    @Component.Expose('List', {params: KvsListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async list(v: KvsListParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('KVS.List', () =>
            device.sendRPC('KVS.List', {match: v.match, offset: v.offset})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
