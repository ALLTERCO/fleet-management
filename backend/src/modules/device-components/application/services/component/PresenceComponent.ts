import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {PRESENCE_DESCRIBE} from '../../../../../types/api/presence';
import {
    PresenceAddZoneSchemaDto,
    PresenceDeleteZoneSchemaDto,
    PresenceGetConfigSchemaDto,
    PresenceGetStatusSchemaDto,
    PresenceLiveTrackSchemaDto,
    PresenceSetConfigSchemaDto,
    PresenceSetSensorSchemaDto,
    PresenceTiltCalibrateSchemaDto,
    PresenceZoneSetConfigSchemaDto
} from '../../../../../types/api/presence.params.dto';
import {DevicesFacade} from '../../../../devices/public/facade/devices.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class PresenceComponent extends Component {
    constructor(private readonly devices: DevicesFacade) {
        super('presence', {
            set_config_methods: false,
            auto_apply_config: false,
            // Presence.mdx → Notifications. Notification-only.
            events: [
                {
                    event: 'track',
                    attrs: [
                        {
                            name: 'object',
                            type: 'array',
                            desc: 'Objects: id, x, y, z, minz, maxz'
                        }
                    ]
                },
                {event: 'no_track'}
            ]
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PRESENCE_DESCRIBE;
    }

    private async callDevice<T>(
        shellyID: string,
        method: string,
        params: Record<string, unknown>
    ): Promise<T> {
        const device = this.devices.getDevice(shellyID);
        if (!device) throw RpcError.DeviceNotFound();
        try {
            return (await device.sendRPC(method, params)) as T;
        } catch (err: unknown) {
            throw RpcError.DeviceFailed(method, err, shellyID);
        }
    }

    @Component.Expose('LiveTrack', {params: PresenceLiveTrackSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async liveTrack(v: PresenceLiveTrackSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.LiveTrack', {});
    }

    @Component.Expose('SetConfig', {params: PresenceSetConfigSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async presenceSetConfig(v: PresenceSetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.SetConfig', {
            config: v.config
        });
    }

    @Component.Expose('SetSensor', {params: PresenceSetSensorSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setSensor(v: PresenceSetSensorSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.SetSensor', {
            enable: v.enable
        });
    }

    @Component.Expose('AddZone', {params: PresenceAddZoneSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addZone(v: PresenceAddZoneSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.AddZone', {
            config: v.config
        });
    }

    @Component.Expose('DeleteZone', {params: PresenceDeleteZoneSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteZone(v: PresenceDeleteZoneSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.DeleteZone', {id: v.id});
    }

    @Component.Expose('Zone.SetConfig', {
        params: PresenceZoneSetConfigSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async zoneSetConfig(v: PresenceZoneSetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'PresenceZone.SetConfig', {
            id: v.id,
            config: v.config
        });
    }

    @Component.Expose('TiltCalibrate', {params: PresenceTiltCalibrateSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async tiltCalibrate(v: PresenceTiltCalibrateSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.TiltCalibrate', {});
    }

    @Component.Expose('GetConfig', {params: PresenceGetConfigSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: PresenceGetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.GetConfig', {});
    }

    @Component.Expose('GetStatus', {params: PresenceGetStatusSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: PresenceGetStatusSchemaDto) {
        return this.callDevice(v.shellyID, 'Presence.GetStatus', {});
    }
}
