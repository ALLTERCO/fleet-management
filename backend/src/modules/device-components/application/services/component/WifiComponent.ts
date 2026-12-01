// Wifi.* — device-side WiFi (sta + sta1 backup + ap rescue + roaming).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {WIFI_DESCRIBE} from '../../../../../types/api/wifi';
import {
    WifiGetConfigParamsSchemaDto,
    WifiGetStatusParamsSchemaDto,
    WifiListApClientsParamsSchemaDto,
    WifiSavedNetworksDeleteParamsSchemaDto,
    WifiSavedNetworksListParamsSchemaDto,
    WifiScanParamsSchemaDto,
    WifiSetConfigParamsSchemaDto,
    WifiSpeedTestParamsSchemaDto
} from '../../../../../types/api/wifi.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class WifiComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('wifi', {
            set_config_methods: false,
            auto_apply_config: false,
            // WiFi.mdx → Notifications. Notification-only.
            events: [
                {
                    event: 'sta_connect_fail',
                    attrs: [
                        {
                            name: 'reason',
                            type: 'number',
                            desc: 'wifi_err_reason_t'
                        }
                    ]
                },
                {
                    event: 'sta_disconnected',
                    attrs: [
                        {
                            name: 'reason',
                            type: 'number',
                            desc: 'wifi_err_reason_t'
                        },
                        {
                            name: 'ssid',
                            type: 'string',
                            desc: 'Last SSID, nullable'
                        },
                        {
                            name: 'sta_ip',
                            type: 'string',
                            desc: 'Last IP, nullable'
                        }
                    ]
                },
                {event: 'sta_connecting'},
                {
                    event: 'sta_connected',
                    attrs: [
                        {name: 'channel', type: 'number', desc: 'AP channel'},
                        {name: 'rssi', type: 'number', desc: 'Signal in dBm'}
                    ]
                },
                {
                    event: 'sta_ip_acquired',
                    attrs: [
                        {name: 'sta_ip', type: 'string', desc: 'IP acquired'},
                        {name: 'ssid', type: 'string', desc: 'AP SSID'},
                        {name: 'channel', type: 'number', desc: 'AP channel'},
                        {name: 'rssi', type: 'number', desc: 'Signal in dBm'}
                    ]
                }
            ]
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return WIFI_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: WifiSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: WifiSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.SetConfig', () =>
            device.sendRPC('Wifi.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: WifiGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: WifiGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.GetConfig', () =>
            device.sendRPC('Wifi.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: WifiGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: WifiGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.GetStatus', () =>
            device.sendRPC('Wifi.GetStatus', {})
        );
    }

    @Component.Expose('Scan', {params: WifiScanParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async scan(v: WifiScanParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.Scan', () =>
            device.sendRPC('Wifi.Scan', {})
        );
    }

    @Component.Expose('ListAPClients', {
        params: WifiListApClientsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listAPClients(v: WifiListApClientsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.ListAPClients', () =>
            device.sendRPC('Wifi.ListAPClients', {})
        );
    }

    @Component.Expose('SavedNetworks.List', {
        params: WifiSavedNetworksListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async savedNetworksList(v: WifiSavedNetworksListParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.SavedNetworks.List', () =>
            device.sendRPC('Wifi.SavedNetworks.List', {})
        );
    }

    @Component.Expose('SavedNetworks.Delete', {
        params: WifiSavedNetworksDeleteParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async savedNetworksDelete(v: WifiSavedNetworksDeleteParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.SavedNetworks.Delete', () =>
            device.sendRPC('Wifi.SavedNetworks.Delete', {id: v.id})
        );
    }

    @Component.Expose('SpeedTest', {params: WifiSpeedTestParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async speedTest(v: WifiSpeedTestParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Wifi.SpeedTest', () =>
            device.sendRPC('Wifi.SpeedTest', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
