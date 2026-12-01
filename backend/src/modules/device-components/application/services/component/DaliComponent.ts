import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {DALI_DESCRIBE} from '../../../../../types/api/dali';
import {
    DaliGetConfigParamsSchemaDto,
    DaliGetStatusParamsSchemaDto,
    DaliGroupGetConfigParamsSchemaDto,
    DaliGroupGetStatusParamsSchemaDto,
    DaliGroupSetConfigParamsSchemaDto,
    DaliGroupSetParamsSchemaDto,
    DaliPingKnownDevicesParamsSchemaDto,
    DaliSetConfigParamsSchemaDto,
    DaliStartScanParamsSchemaDto
} from '../../../../../types/api/dali.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class DaliComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('dali', {
            set_config_methods: false,
            auto_apply_config: false,
            // DALI.mdx → Notifications. Notification-only.
            events: [
                {
                    event: 'scan_complete',
                    attrs: [
                        {
                            name: 'cg_count',
                            type: 'number',
                            desc: 'Control gears found on the bus'
                        }
                    ]
                },
                {event: 'ping_complete'}
            ]
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DALI_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: DaliGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(rawParams: DaliGetConfigParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('DALI.GetConfig', () =>
            device.sendRPC('DALI.GetConfig', {})
        );
    }

    @Component.Expose('SetConfig', {params: DaliSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(rawParams: DaliSetConfigParamsSchemaDto) {
        const {shellyID, config} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('DALI.SetConfig', () =>
            device.sendRPC('DALI.SetConfig', {config})
        );
    }

    @Component.Expose('GetStatus', {params: DaliGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(rawParams: DaliGetStatusParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('DALI.GetStatus', () =>
            device.sendRPC('DALI.GetStatus', {})
        );
    }

    @Component.Expose('StartScan', {params: DaliStartScanParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async startScan(rawParams: DaliStartScanParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('DALI.StartScan', () =>
            device.sendRPC('DALI.StartScan', {})
        );
    }

    @Component.Expose('PingKnownDevices', {
        params: DaliPingKnownDevicesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async pingKnownDevices(rawParams: DaliPingKnownDevicesParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('DALI.PingKnownDevices', () =>
            device.sendRPC('DALI.PingKnownDevices', {})
        );
    }

    @Component.Expose('Group.GetStatus', {
        params: DaliGroupGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async groupGetStatus(rawParams: DaliGroupGetStatusParamsSchemaDto) {
        const {shellyID, id} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Dali.Group.GetStatus', () =>
            device.sendRPC('Group.GetStatus', {id})
        );
    }

    @Component.Expose('Group.GetConfig', {
        params: DaliGroupGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async groupGetConfig(rawParams: DaliGroupGetConfigParamsSchemaDto) {
        const {shellyID, id} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Dali.Group.GetConfig', () =>
            device.sendRPC('Group.GetConfig', {id})
        );
    }

    @Component.Expose('Group.SetConfig', {
        params: DaliGroupSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async groupSetConfig(rawParams: DaliGroupSetConfigParamsSchemaDto) {
        const {shellyID, id, config} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('Dali.Group.SetConfig', () =>
            device.sendRPC('Group.SetConfig', {id, config})
        );
    }

    @Component.Expose('Group.Set', {params: DaliGroupSetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async groupSet(rawParams: DaliGroupSetParamsSchemaDto) {
        const {shellyID, id, on, brightness, transition} = rawParams;
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        const payload: Record<string, unknown> = {id};
        if (on !== undefined) payload.on = on;
        if (brightness !== undefined) payload.brightness = brightness;
        if (transition !== undefined) payload.transition = transition;
        return this.deviceRpc.wrapDeviceRpc('Dali.Group.Set', () =>
            device.sendRPC('Group.Set', payload)
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
