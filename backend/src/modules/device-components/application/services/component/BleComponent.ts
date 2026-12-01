// BLE.* — device-side Bluetooth Low Energy radio + cloud relay.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {BLE_DESCRIBE} from '../../../../../types/api/ble';
import {
    BleCloudrelayListInfosParamsSchemaDto,
    BleCloudrelayListParamsSchemaDto,
    BleDeletePairedDeviceParamsSchemaDto,
    BleGetConfigParamsSchemaDto,
    BleGetStatusParamsSchemaDto,
    BleListPairedDevicesParamsSchemaDto,
    BleSetConfigParamsSchemaDto,
    BleStartPairingParamsSchemaDto,
    BleStopPairingParamsSchemaDto
} from '../../../../../types/api/ble.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class BleComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ble', {
            set_config_methods: false,
            auto_apply_config: false,
            // BLE.mdx → Events (since fw 2.0.0). Notification-only.
            events: [
                {
                    event: 'paired_device_added',
                    attrs: [
                        {
                            name: 'info',
                            type: 'object',
                            desc: 'Bonded device {addr, ctime, atime}'
                        }
                    ]
                },
                {
                    event: 'paired_device_removed',
                    attrs: [
                        {
                            name: 'info',
                            type: 'object',
                            desc: 'Removed bond {addr, ctime, atime}'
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
        return BLE_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: BleSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: BleSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.SetConfig', () =>
            device.sendRPC('BLE.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: BleGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: BleGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.GetConfig', () =>
            device.sendRPC('BLE.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: BleGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: BleGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.GetStatus', () =>
            device.sendRPC('BLE.GetStatus', {})
        );
    }

    @Component.Expose('StartPairing', {params: BleStartPairingParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async startPairing(v: BleStartPairingParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.StartPairing', () =>
            device.sendRPC('BLE.StartPairing', {timeout: v.timeout})
        );
    }

    @Component.Expose('StopPairing', {params: BleStopPairingParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async stopPairing(v: BleStopPairingParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.StopPairing', () =>
            device.sendRPC('BLE.StopPairing', {})
        );
    }

    @Component.Expose('ListPairedDevices', {
        params: BleListPairedDevicesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listPairedDevices(v: BleListPairedDevicesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.ListPairedDevices', () =>
            device.sendRPC('BLE.ListPairedDevices', {})
        );
    }

    @Component.Expose('DeletePairedDevice', {
        params: BleDeletePairedDeviceParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deletePairedDevice(v: BleDeletePairedDeviceParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.DeletePairedDevice', () =>
            device.sendRPC('BLE.DeletePairedDevice', {addr: v.addr})
        );
    }

    @Component.Expose('CloudRelay.List', {
        params: BleCloudrelayListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async cloudRelayList(v: BleCloudrelayListParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.CloudRelay.List', () =>
            device.sendRPC('BLE.CloudRelay.List', {})
        );
    }

    @Component.Expose('CloudRelay.ListInfos', {
        params: BleCloudrelayListInfosParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async cloudRelayListInfos(v: BleCloudrelayListInfosParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BLE.CloudRelay.ListInfos', () =>
            device.sendRPC('BLE.CloudRelay.ListInfos', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
