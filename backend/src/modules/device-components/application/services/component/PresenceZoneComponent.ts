// PresenceZone.* — per-zone presence sensor (distinct from Presence.*).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {PRESENCE_ZONE_DESCRIBE} from '../../../../../types/api/presencezone';
import {
    PresenceZoneGetConfigParamsSchemaDto,
    PresenceZoneGetStatusParamsSchemaDto,
    PresenceZoneSetConfigParamsSchemaDto
} from '../../../../../types/api/presencezone.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class PresenceZoneComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('presencezone', {
            set_config_methods: false,
            auto_apply_config: false,
            // PresenceZone.mdx → Webhook Events. Device catalog also lists
            // them; declared here so we own the schema as SoT.
            events: [
                {
                    event: 'presence',
                    attrs: [
                        {
                            name: 'value',
                            type: 'boolean',
                            desc: 'Zone is occupied'
                        }
                    ]
                },
                {
                    event: 'counter',
                    attrs: [
                        {
                            name: 'num_objects',
                            type: 'number',
                            desc: 'Objects in zone'
                        },
                        {
                            name: 'object',
                            type: 'array',
                            desc: 'Per-object [x,y] coordinates'
                        }
                    ]
                }
            ]
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PRESENCE_ZONE_DESCRIBE;
    }

    @Component.Expose('SetConfig', {
        params: PresenceZoneSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: PresenceZoneSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PresenceZone.SetConfig', () =>
            device.sendRPC('PresenceZone.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {
        params: PresenceZoneGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: PresenceZoneGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PresenceZone.GetConfig', () =>
            device.sendRPC('PresenceZone.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {
        params: PresenceZoneGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: PresenceZoneGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('PresenceZone.GetStatus', () =>
            device.sendRPC('PresenceZone.GetStatus', {id: v.id})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
