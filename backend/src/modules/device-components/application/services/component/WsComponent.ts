// WS.* — device outbound WebSocket client (firmware namespace `WS`).
// Distinct from the fleet-manager's own WS ingress handlers.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {WS_DESCRIBE} from '../../../../../types/api/ws';
import {
    WsGetConfigParamsSchemaDto,
    WsGetStatusParamsSchemaDto,
    WsSetConfigParamsSchemaDto
} from '../../../../../types/api/ws.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class WsComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ws', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return WS_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: WsSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: WsSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('WS.SetConfig', () =>
            device.sendRPC('WS.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: WsGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: WsGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('WS.GetConfig', () =>
            device.sendRPC('WS.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: WsGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: WsGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('WS.GetStatus', () =>
            device.sendRPC('WS.GetStatus', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
