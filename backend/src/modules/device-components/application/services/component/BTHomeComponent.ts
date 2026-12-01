import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    BTHOME_DESCRIBE,
    BTHOME_LIST_GATEWAYS_PARAMS_SCHEMA,
    type BthomeListGatewaysParams
} from '../../../../../types/api/bthome';
import {
    BthomeControlCreateParamsSchemaDto,
    BthomeControlDeleteParamsSchemaDto,
    BthomeControlEnumerateParamsSchemaDto,
    BthomeControlGetConfigParamsSchemaDto,
    BthomeControlGetLearningStateParamsSchemaDto,
    BthomeControlGetStatusParamsSchemaDto,
    BthomeControlListParamsSchemaDto,
    BthomeControlSetConfigParamsSchemaDto,
    BthomeControlStartLearningParamsSchemaDto,
    BthomeControlStopLearningParamsSchemaDto,
    BthomeControlUpdateParamsSchemaDto,
    BthomeDeviceAddManualParamsSchemaDto,
    BthomeDeviceGetConfigParamsSchemaDto,
    BthomeDeviceGetKnownObjectsParamsSchemaDto,
    BthomeDeviceGetStatusParamsSchemaDto,
    BthomeDeviceRemoveParamsSchemaDto,
    BthomeDeviceRenameParamsSchemaDto,
    BthomeDeviceSetConfigParamsSchemaDto,
    BthomeDeviceSetKeyParamsSchemaDto,
    BthomeGetConfigParamsSchemaDto,
    BthomeGetStatusParamsSchemaDto,
    BthomeListDiscoveredParamsSchemaDto,
    BthomeObjectListInfosParamsSchemaDto,
    BthomeResetEncryptionCounterParamsSchemaDto,
    BthomeSensorAddParamsSchemaDto,
    BthomeSensorDeleteParamsSchemaDto,
    BthomeSensorGetConfigParamsSchemaDto,
    BthomeSensorGetStatusParamsSchemaDto,
    BthomeSensorPairParamsSchemaDto,
    BthomeSensorRenameParamsSchemaDto,
    BthomeSensorSetConfigParamsSchemaDto,
    BthomeSetConfigParamsSchemaDto,
    BthomeStartDiscoveryParamsSchemaDto
} from '../../../../../types/api/bthome.params.dto';
import {DevicesBluetoothFacade} from '../../../../devices/public/facade/devices.bluetooth.facade';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {BluetoothListedDevice} from '../../../../devices/public/types/devices.bluetooth.types';

// What proves a device can host BLU peripherals: the BLE radio, the bthome
// component that owns discovery, a BLU gateway, or a child already bound to
// it. Singletons stay bare in the status; the rest carry an instance suffix,
// and pinning one instance (blugw:0) hides the others.
const BLE_SINGLETON_KEYS = ['ble', 'bthome'];
const BLE_INSTANCE_PREFIXES = ['blugw:', 'bthomedevice:', 'blutrv:'];

function isBleCapable(device: BluetoothListedDevice): boolean {
    const status = device.status as Record<string, unknown> | undefined;
    if (!status) return false;
    return Object.keys(status).some(
        (key) =>
            BLE_SINGLETON_KEYS.includes(key) ||
            BLE_INSTANCE_PREFIXES.some((prefix) => key.startsWith(prefix))
    );
}

async function renameBTHomeEntity(
    bluetooth: DevicesBluetoothFacade,
    deviceRpc: DevicesDeviceRpcFacade,
    label: string,
    shellyMethod: string,
    params: {shellyID: string; id: number; name: string | null}
) {
    const {shellyID, id, name} = params;
    const device = bluetooth.getGatewayOrThrow(shellyID);
    return deviceRpc.wrapDeviceRpc(label, async () => {
        await device.sendRPC(shellyMethod, {
            id,
            config: {
                name: typeof name === 'string' ? name.trim() || null : null
            }
        });
        return {success: true as const};
    });
}

@Injectable()
export default class BTHomeComponent extends Component<any> {
    constructor(
        private readonly deviceRpc: DevicesDeviceRpcFacade,
        private readonly bluetooth: DevicesBluetoothFacade
    ) {
        super('bthome', {
            set_config_methods: false,
            auto_apply_config: false,
            // BTHome.md → discovery flow events. Notification-only.
            events: [
                {
                    event: 'device_discovered',
                    attrs: [
                        {
                            name: 'device',
                            type: 'object',
                            desc: 'Discovered BLU {addr, local_name, rssi, shelly_mfdata}'
                        }
                    ]
                },
                {
                    event: 'discovery_done',
                    attrs: [
                        {
                            name: 'device_count',
                            type: 'number',
                            desc: 'BLU devices found this scan'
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
        return BTHOME_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose('ListGateways')
    @Component.CrudPermission('devices', 'read')
    async listGateways(rawParams: unknown, sender: Caller) {
        validateOrThrow<BthomeListGatewaysParams>(
            rawParams ?? {},
            BTHOME_LIST_GATEWAYS_PARAMS_SCHEMA
        );
        const all = this.bluetooth.listDevices();
        const accessibleSet = await sender.filterAccessibleDevices(
            all.map((d) => d.shellyID)
        );
        const items = all
            .filter((d) => accessibleSet.has(d.shellyID) && isBleCapable(d))
            .map((d) => ({
                shellyID: d.shellyID,
                name: String(d.info?.name ?? d.shellyID)
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
        return {items};
    }

    @Component.Expose('StartDiscovery', {
        params: BthomeStartDiscoveryParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async startDiscovery(rawParams: BthomeStartDiscoveryParamsSchemaDto) {
        const {shellyID, duration = tuning.bthome.discoveryDurationSec} =
            rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.StartDiscovery',
            async () => {
                await device.sendRPC('BTHome.StartDeviceDiscovery', {duration});
                return {success: true as const, duration};
            }
        );
    }

    @Component.NoAudit
    @Component.Expose('ListDiscovered', {
        params: BthomeListDiscoveredParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listDiscovered(rawParams: BthomeListDiscoveredParamsSchemaDto) {
        const {shellyID} = rawParams;
        return {
            items: this.bluetooth
                .getGatewayOrThrow(shellyID)
                .listBTHomeDiscoveries()
        };
    }

    @Component.Expose('Device.AddManual', {
        params: BthomeDeviceAddManualParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async addDeviceManual(rawParams: BthomeDeviceAddManualParamsSchemaDto) {
        const {shellyID, mac, name, productName, modelId} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        const label = 'BTHome.Device.AddManual';
        try {
            await device.addBTHomeDeviceManual(mac, name, productName, modelId);
            return {success: true as const, alreadyPaired: false};
        } catch (err: any) {
            if (err?.code === -106) {
                return {success: true as const, alreadyPaired: true};
            }
            console.error(
                `${label} failed for shellyID=${shellyID} mac=${mac}:`,
                err
            );
            throw RpcError.DeviceFailed(label, err, shellyID);
        }
    }

    @Component.Expose('Device.Remove', {
        params: BthomeDeviceRemoveParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async removeDevice(rawParams: BthomeDeviceRemoveParamsSchemaDto) {
        const {shellyID, id} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        await device.removeBTHomeDevice(id);
        return {success: true as const};
    }

    @Component.Expose('Device.Rename', {
        params: BthomeDeviceRenameParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async renameDevice(params: BthomeDeviceRenameParamsSchemaDto) {
        return renameBTHomeEntity(
            this.bluetooth,
            this.deviceRpc,
            'BTHome.Device.Rename',
            'BTHomeDevice.SetConfig',
            params
        );
    }

    @Component.Expose('Device.GetKnownObjects', {
        params: BthomeDeviceGetKnownObjectsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getDeviceKnownObjects(
        rawParams: BthomeDeviceGetKnownObjectsParamsSchemaDto
    ) {
        const {shellyID, id} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.Device.GetKnownObjects',
            async () => {
                const response = await device.sendRPC(
                    'BTHomeDevice.GetKnownObjects',
                    {id}
                );
                const rawObjects = Array.isArray(response?.objects)
                    ? response.objects
                    : [];
                const addr =
                    device.config?.[`bthomedevice:${id}`]?.addr ??
                    device.config?.[`bthomedevice:${id}`]?.meta?.addr;
                const uniqueObjIds = Array.from(
                    new Set<number>(
                        rawObjects
                            .map((obj: any): number | null =>
                                typeof obj?.obj_id === 'number'
                                    ? obj.obj_id
                                    : null
                            )
                            .filter(
                                (objId: number | null): objId is number =>
                                    typeof objId === 'number'
                            )
                    )
                );
                let objectInfosById: Record<number, Record<string, any>> = {};

                if (uniqueObjIds.length > 0) {
                    try {
                        const infos =
                            await device.getBTHomeObjectInfos(uniqueObjIds);
                        objectInfosById = Object.fromEntries(
                            (infos?.objects ?? [])
                                .filter(
                                    (obj: any) =>
                                        typeof obj?.obj_id === 'number'
                                )
                                .map((obj: any) => [obj.obj_id, obj])
                        );
                    } catch {
                        // Best-effort enrichment; local registry remains the fallback.
                    }
                }

                const normalizedAddr =
                    typeof addr === 'string' ? addr : undefined;
                return {
                    ...response,
                    knownObjects: this.bluetooth.mapBTHomeKnownObjects(
                        device.config,
                        normalizedAddr,
                        rawObjects,
                        objectInfosById
                    ),
                    objects: this.bluetooth.mapBTHomeKnownSensorObjects(
                        device.config,
                        normalizedAddr,
                        rawObjects,
                        objectInfosById
                    )
                };
            }
        );
    }

    @Component.Expose('Device.SetKey', {
        params: BthomeDeviceSetKeyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setDeviceKey(rawParams: BthomeDeviceSetKeyParamsSchemaDto) {
        const {shellyID, id, key} = rawParams;
        const normalizedKey =
            typeof key === 'string' && key.length > 0 ? key : null;
        if (
            normalizedKey !== null &&
            !/^[0-9a-fA-F]{32}$/.test(normalizedKey)
        ) {
            throw RpcError.InvalidParams(
                'key must be a 32-character hexadecimal string (AES-128) or null to clear'
            );
        }
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.Device.SetKey',
            async () => {
                await device.sendRPC('BTHomeDevice.SetConfig', {
                    id,
                    config: {key: normalizedKey}
                });
                return {success: true as const};
            }
        );
    }

    @Component.Expose('Object.ListInfos', {
        params: BthomeObjectListInfosParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listObjectInfos(rawParams: BthomeObjectListInfosParamsSchemaDto) {
        const {shellyID, objIds} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.Object.ListInfos', () =>
            device.getBTHomeObjectInfos(objIds ?? [])
        );
    }

    @Component.Expose('Sensor.Pair', {params: BthomeSensorPairParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async pairSensor(rawParams: BthomeSensorPairParamsSchemaDto) {
        const {shellyID, mac, productName, modelId} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.Sensor.Pair', async () => {
            const result = await device.pairBTHomeDeviceFully(
                mac,
                productName,
                modelId
            );
            return {success: true as const, ...result};
        });
    }

    @Component.Expose('Sensor.Add', {params: BthomeSensorAddParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async addSensor(rawParams: BthomeSensorAddParamsSchemaDto) {
        const {shellyID, id, addr, obj_id, idx, name, meta} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        const label = 'BTHome.Sensor.Add';
        try {
            await device.addBTHomeSensor(id, addr, obj_id, idx, name, meta);
            return {success: true as const};
        } catch (err: any) {
            console.error(
                `${label} failed for shellyID=${shellyID} id=${id} obj_id=${obj_id} idx=${idx}:`,
                err
            );
            throw RpcError.DeviceFailed(label, err, shellyID);
        }
    }

    @Component.Expose('Sensor.Rename', {
        params: BthomeSensorRenameParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async renameSensor(params: BthomeSensorRenameParamsSchemaDto) {
        return renameBTHomeEntity(
            this.bluetooth,
            this.deviceRpc,
            'BTHome.Sensor.Rename',
            'BTHomeSensor.SetConfig',
            params
        );
    }

    @Component.Expose('Sensor.Delete', {
        params: BthomeSensorDeleteParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async deleteSensor(rawParams: BthomeSensorDeleteParamsSchemaDto) {
        const {shellyID, id} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.Sensor.Delete',
            async () => {
                await device.removeBTHomeSensor(id);
                return {success: true as const};
            }
        );
    }

    @Component.Expose('Control.StartLearning', {
        params: BthomeControlStartLearningParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async startControlLearning(
        rawParams: BthomeControlStartLearningParamsSchemaDto
    ) {
        const {shellyID, inputId} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.Control.StartLearning',
            async () => {
                await device.startBTHomeControlLearning(inputId);
                return {success: true as const};
            }
        );
    }

    @Component.Expose('Control.StopLearning', {
        params: BthomeControlStopLearningParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async stopControlLearning(
        rawParams: BthomeControlStopLearningParamsSchemaDto
    ) {
        const {shellyID} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        await device.stopBTHomeControlLearning();
        return {success: true as const};
    }

    @Component.Expose('Control.List', {
        params: BthomeControlListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listControls(rawParams: BthomeControlListParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.Control.List', async () => {
            const bindings = await device.getBTHomeControls();
            return {bindings};
        });
    }

    @Component.Expose('Control.GetLearningState', {
        params: BthomeControlGetLearningStateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getControlLearningState(
        rawParams: BthomeControlGetLearningStateParamsSchemaDto
    ) {
        const {shellyID} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return {state: device.getBTHomeLearningState()};
    }

    @Component.Expose('Control.Delete', {
        params: BthomeControlDeleteParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async deleteControl(rawParams: BthomeControlDeleteParamsSchemaDto) {
        const {shellyID, id} = rawParams;
        const device = this.bluetooth.getGatewayOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.Control.Delete', () =>
            device.sendRPC(
                'BTHomeControl.DeleteAll',
                typeof id === 'number' ? {id} : {}
            )
        );
    }

    // ── Top-level BTHome.* component-interface methods ─────────────

    @Component.Expose('GetConfig', {params: BthomeGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: BthomeGetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.GetConfig', () =>
            device.sendRPC('BTHome.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: BthomeGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: BthomeGetStatusParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.GetStatus', () =>
            device.sendRPC('BTHome.GetStatus', {})
        );
    }

    @Component.Expose('SetConfig', {params: BthomeSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: BthomeSetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHome.SetConfig', () =>
            device.sendRPC('BTHome.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('ResetEncryptionCounter', {
        params: BthomeResetEncryptionCounterParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetEncryptionCounter(
        v: BthomeResetEncryptionCounterParamsSchemaDto
    ) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'BTHome.ResetEncryptionCounter',
            () => device.sendRPC('BTHome.ResetEncryptionCounter', {})
        );
    }

    // ── BTHomeDevice per-component reads/writes ─────────────────────

    @Component.Expose('Device.GetConfig', {
        params: BthomeDeviceGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async deviceGetConfig(v: BthomeDeviceGetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeDevice.GetConfig', () =>
            device.sendRPC('BTHomeDevice.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('Device.GetStatus', {
        params: BthomeDeviceGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async deviceGetStatus(v: BthomeDeviceGetStatusParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeDevice.GetStatus', () =>
            device.sendRPC('BTHomeDevice.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('Device.SetConfig', {
        params: BthomeDeviceSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deviceSetConfig(v: BthomeDeviceSetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeDevice.SetConfig', () =>
            device.sendRPC('BTHomeDevice.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    // ── BTHomeSensor per-component reads/writes ─────────────────────

    @Component.Expose('Sensor.GetConfig', {
        params: BthomeSensorGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async sensorGetConfig(v: BthomeSensorGetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeSensor.GetConfig', () =>
            device.sendRPC('BTHomeSensor.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('Sensor.GetStatus', {
        params: BthomeSensorGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async sensorGetStatus(v: BthomeSensorGetStatusParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeSensor.GetStatus', () =>
            device.sendRPC('BTHomeSensor.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('Sensor.SetConfig', {
        params: BthomeSensorSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async sensorSetConfig(v: BthomeSensorSetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeSensor.SetConfig', () =>
            device.sendRPC('BTHomeSensor.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    // ── BTHomeControl per-component reads/writes ────────────────────

    @Component.Expose('Control.GetConfig', {
        params: BthomeControlGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async controlGetConfig(v: BthomeControlGetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.GetConfig', () =>
            device.sendRPC('BTHomeControl.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('Control.GetStatus', {
        params: BthomeControlGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async controlGetStatus(v: BthomeControlGetStatusParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.GetStatus', () =>
            device.sendRPC('BTHomeControl.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('Control.SetConfig', {
        params: BthomeControlSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async controlSetConfig(v: BthomeControlSetConfigParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.SetConfig', () =>
            device.sendRPC('BTHomeControl.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('Control.Create', {
        params: BthomeControlCreateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async controlCreate(v: BthomeControlCreateParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.Create', () =>
            device.sendRPC('BTHomeControl.Create', {
                output: v.output,
                inputs: v.inputs
            })
        );
    }

    @Component.Expose('Control.Update', {
        params: BthomeControlUpdateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async controlUpdate(v: BthomeControlUpdateParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.Update', () =>
            device.sendRPC('BTHomeControl.Update', {
                id: v.id,
                output: v.output,
                inputs: v.inputs
            })
        );
    }

    @Component.Expose('Control.Enumerate', {
        params: BthomeControlEnumerateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async controlEnumerate(v: BthomeControlEnumerateParamsSchemaDto) {
        const device = this.bluetooth.getGatewayOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('BTHomeControl.Enumerate', () =>
            device.sendRPC('BTHomeControl.Enumerate', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
