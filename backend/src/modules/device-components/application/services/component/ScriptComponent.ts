// Device-side Script.* — mJS scripting (Gen2+).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {SCRIPT_DESCRIBE} from '../../../../../types/api/script';
import {
    ScriptCreateParamsSchemaDto,
    ScriptEvalParamsSchemaDto,
    ScriptGetCodeParamsSchemaDto,
    ScriptIdParamsSchemaDto,
    ScriptListParamsSchemaDto,
    ScriptPutCodeParamsSchemaDto,
    ScriptSetConfigParamsSchemaDto
} from '../../../../../types/api/script.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ScriptComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('script', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SCRIPT_DESCRIBE;
    }

    @Component.Expose('List', {params: ScriptListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async list(v: ScriptListParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.List', () =>
            device.sendRPC('Script.List', {})
        );
    }

    @Component.Expose('Create', {params: ScriptCreateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async create(v: ScriptCreateParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.Create', () =>
            device.sendRPC('Script.Create', {name: v.name})
        );
    }

    @Component.Expose('Delete', {params: ScriptIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async delete(v: ScriptIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.Delete', () =>
            device.sendRPC('Script.Delete', {id: v.id})
        );
    }

    @Component.Expose('GetConfig', {params: ScriptIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ScriptIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.GetConfig', () =>
            device.sendRPC('Script.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: ScriptSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ScriptSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.SetConfig', () =>
            device.sendRPC('Script.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetStatus', {params: ScriptIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ScriptIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.GetStatus', () =>
            device.sendRPC('Script.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('GetCode', {params: ScriptGetCodeParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getCode(v: ScriptGetCodeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.GetCode', () =>
            device.sendRPC('Script.GetCode', {
                id: v.id,
                offset: v.offset,
                len: v.len
            })
        );
    }

    @Component.Expose('PutCode', {params: ScriptPutCodeParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putCode(v: ScriptPutCodeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.PutCode', () =>
            device.sendRPC('Script.PutCode', {
                id: v.id,
                code: v.code,
                offset: v.offset,
                append: v.append
            })
        );
    }

    @Component.Expose('Start', {params: ScriptIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async start(v: ScriptIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.Start', () =>
            device.sendRPC('Script.Start', {id: v.id})
        );
    }

    @Component.Expose('Stop', {params: ScriptIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async stop(v: ScriptIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.Stop', () =>
            device.sendRPC('Script.Stop', {id: v.id})
        );
    }

    @Component.Expose('Eval', {params: ScriptEvalParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async eval(v: ScriptEvalParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Script.Eval', () =>
            device.sendRPC('Script.Eval', {id: v.id, code: v.code})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
