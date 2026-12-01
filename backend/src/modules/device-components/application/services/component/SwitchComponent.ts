import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {SWITCH_DESCRIBE} from '../../../../../types/api/switch';
import {
    SwitchGetConfigParamsSchemaDto,
    SwitchGetStatusParamsSchemaDto,
    SwitchResetCountersParamsSchemaDto,
    SwitchSetConfigParamsSchemaDto,
    SwitchSetParamsSchemaDto,
    SwitchToggleParamsSchemaDto
} from '../../../../../types/api/switch.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class SwitchComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('switch', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SWITCH_DESCRIBE;
    }

    @Component.Expose('Set', {params: SwitchSetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async set(v: SwitchSetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const payload: Record<string, unknown> = {id: v.id, on: v.on};
        if (v.toggle_after !== undefined) payload.toggle_after = v.toggle_after;
        return this.deviceRpc.wrapDeviceRpc('Switch.Set', () =>
            device.sendRPC('Switch.Set', payload)
        );
    }

    @Component.Expose('Toggle', {params: SwitchToggleParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async toggle(v: SwitchToggleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Switch.Toggle', () =>
            device.sendRPC('Switch.Toggle', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: SwitchSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: SwitchSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Switch.SetConfig', () =>
            device.sendRPC('Switch.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('ResetCounters', {
        params: SwitchResetCountersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetCounters(v: SwitchResetCountersParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const payload: Record<string, unknown> = {id: v.id};
        if (v.types !== undefined) payload.types = v.types;
        return this.deviceRpc.wrapDeviceRpc('Switch.ResetCounters', () =>
            device.sendRPC('Switch.ResetCounters', payload)
        );
    }

    @Component.Expose('GetConfig', {params: SwitchGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: SwitchGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Switch.GetConfig', () =>
            device.sendRPC('Switch.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: SwitchGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: SwitchGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Switch.GetStatus', () =>
            device.sendRPC('Switch.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
