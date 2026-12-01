import type {ShellyDeviceExternal} from '../../../../platform/rpc/types';
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../../../types/api/virtualdevice';
import type {VirtualRoleProjection} from './devices.replacementVirtual.types';
import type {DevicesVirtualEntity} from './devices.virtualEntity.types';
import type {SourceSnapshot} from './devices.virtualSource.types';

// Plain data devices' device list reads about virtual devices. Devices owns
// the shapes; virtual-devices' rows fit them structurally.

/** One page of virtual devices; devices reads the items only. */
export interface DevicesVirtualDevicePage {
    items: VirtualDeviceDto[];
}

/** The paging devices asks the virtual device list for. */
export interface DevicesVirtualDeviceListParams {
    limit: number;
}

/** The caller whose reads a virtual device's sources are checked against. */
export interface DevicesVirtualSourceAccessSender {
    filterAccessibleDevices(ids: string[]): Promise<Set<string>>;
}

/** Reads one source device's presence and last status; null when unknown. */
export type DevicesSourceSnapshotGetter = (
    externalId: string
) => SourceSnapshot | null;

/** One role's current value and where it comes from. */
export interface DevicesVirtualRoleStatusEntry {
    available: boolean;
    value: unknown;
    source: {
        deviceExternalId: string;
        componentKey: string;
    };
}

/** One role's measured value with its unit and reading definition. */
export interface DevicesVirtualMetricRole {
    roleKey: string;
    available: boolean;
    value: unknown;
    unit: string | null;
    projection: VirtualRoleProjection;
}

export type {DevicesVirtualEntity};

export type DevicesVirtualRoleHealthStatus =
    | 'ok'
    | 'unavailable'
    | 'missing_source'
    | 'missing_component'
    | 'source_offline'
    | 'read_only';

/** Whether one role's source can be read and written right now. */
export interface DevicesVirtualRoleHealth {
    roleKey: string;
    required: boolean;
    sourceOnline: boolean;
    sourcePresent: boolean;
    componentPresent: boolean;
    writableAvailable: boolean;
    status: DevicesVirtualRoleHealthStatus;
    reason?: string;
}

export type DevicesVirtualDevicePresence = 'online' | 'degraded' | 'offline';

/** Overall health of one virtual device. */
export interface DevicesVirtualDeviceHealth {
    status: DevicesVirtualDevicePresence;
    reasons: string[];
}

/** What the sources of a virtual device say it currently is. */
export interface DevicesVirtualDeviceReadModel {
    externalId: string;
    statusRoles: Record<string, DevicesVirtualRoleStatusEntry>;
    metricRoles?: DevicesVirtualMetricRole[];
    entityIds: string[];
    entityDetails: DevicesVirtualEntity[];
    capabilities: Record<string, unknown>;
    methods: string[];
    roleHealth: Record<string, DevicesVirtualRoleHealth>;
    presence: DevicesVirtualDevicePresence;
    health: DevicesVirtualDeviceHealth;
}

/** The input of the read model build: the devices to build it for. */
export interface DevicesVirtualReadModelInput {
    organizationId: string;
    devices: readonly VirtualDeviceDto[];
}

/** The fields of a device-list row a read model is merged into. */
export interface DevicesMergeableRow {
    entities: string[];
    capabilities: unknown;
    methods?: string[];
    status: unknown;
    presence?: 'online' | 'offline' | 'pending';
}

/** One page of promoted Bluetooth devices; devices reads the items only. */
export interface DevicesBluetoothDevicePage {
    items: BluetoothDeviceDto[];
}

/** Looks up one connected device; devices hands its collector over as this. */
export type DevicesConnectedDeviceGetter = (
    externalId: string
) => DevicesConnectedDevice | undefined;

/** The part of a connected device the Bluetooth gateway snapshot reads. */
export interface DevicesConnectedDevice {
    toJSON(): {
        presence: SourceSnapshot['presence'];
        status?: Record<string, unknown> | null;
    };
}

/** Finds a promoted Bluetooth device in a cache by its external id. */
export type DevicesBluetoothLookup = (
    externalId: string
) => BluetoothDeviceDto | null | undefined;

/** The input of one virtual device's list row. */
export interface DevicesVirtualDeviceRowInput {
    device: VirtualDeviceDto;
    detailSet?: Set<string>;
    readModel?: DevicesVirtualDeviceReadModel;
    hostPresence: 'online' | 'offline' | 'pending' | null;
}

/** The input of a promoted Bluetooth device's component status projection. */
export interface DevicesBluetoothStatusProjectionInput {
    device: Pick<BluetoothDeviceDto, 'components'>;
    gateway: SourceSnapshot | null;
}

/** The input of a promoted Bluetooth device's source snapshot. */
export interface DevicesBluetoothSnapshotInput {
    device: BluetoothDeviceDto;
    gateway?: SourceSnapshot | null;
}

/** The parts of a promoted Bluetooth device's entity id. */
export interface DevicesBluetoothEntityId {
    externalId: string;
    componentKey: string;
    type: string;
}

/** One entity of a promoted Bluetooth device, as Entity.Get returns it. */
export interface DevicesBluetoothEntity {
    id: string;
    name: string;
    type: string;
    source: string;
    online: boolean;
    properties: Record<string, unknown>;
}

/** A device-list row as the list and get return it. */
export type DevicesDeviceListRow = ShellyDeviceExternal;
