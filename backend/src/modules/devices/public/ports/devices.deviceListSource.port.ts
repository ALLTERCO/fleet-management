// What devices' device list and get ask virtual-devices for when they list or
// read virtual devices. Not a Nest token: app wiring fills devices' internal
// slot with it before boot.
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../../../types/api/virtualdevice';
import type {
    DevicesBluetoothDevicePage,
    DevicesBluetoothEntity,
    DevicesBluetoothEntityId,
    DevicesBluetoothLookup,
    DevicesBluetoothSnapshotInput,
    DevicesBluetoothStatusProjectionInput,
    DevicesConnectedDeviceGetter,
    DevicesDeviceListRow,
    DevicesMergeableRow,
    DevicesSourceSnapshotGetter,
    DevicesVirtualDeviceListParams,
    DevicesVirtualDevicePage,
    DevicesVirtualDeviceReadModel,
    DevicesVirtualDeviceRowInput,
    DevicesVirtualReadModelInput,
    DevicesVirtualSourceAccessSender
} from '../types/devices.virtualDeviceList.types';
import type {
    DevicesVirtualEntityListInput,
    DevicesVirtualEntityOwnerDeps,
    DevicesVirtualEntityOwnerSummary,
    DevicesVirtualEntityReadDeps,
    DevicesVirtualEntityResolution,
    DevicesVirtualEntityResolveInput,
    DevicesVirtualRoleCommandContext,
    DevicesVirtualRoleCommandInput,
    DevicesVirtualRoleCommandResult
} from '../types/devices.virtualEntity.types';
import type {SourceSnapshot} from '../types/devices.virtualSource.types';

/** Virtual devices as the device list and get read them. */
export abstract class DevicesDeviceListSource {
    /** One page of an organization's virtual devices. */
    public abstract listVirtualDevices(
        organizationId: string,
        params: DevicesVirtualDeviceListParams
    ): Promise<DevicesVirtualDevicePage>;

    /** One virtual device of an organization, or null when there is none. */
    public abstract getVirtualDevice(
        organizationId: string,
        externalId: string
    ): Promise<VirtualDeviceDto | null>;

    /** Builds the read models of the devices; the getter reads source snapshots. */
    public abstract buildVirtualDeviceReadModels(
        input: DevicesVirtualReadModelInput,
        getSourceSnapshot: DevicesSourceSnapshotGetter
    ): Promise<Map<string, DevicesVirtualDeviceReadModel>>;

    /** Merges a read model into a device-list row, keeping the row's fields. */
    public abstract mergeReadModelIntoRow<Row extends DevicesMergeableRow>(
        row: Row,
        model: DevicesVirtualDeviceReadModel
    ): Row;

    /** The ids of the virtual devices the sender may read, with their sources. */
    public abstract filterReadableVirtualDeviceIds(
        organizationId: string,
        sender: DevicesVirtualSourceAccessSender,
        virtualExternalIds: readonly string[]
    ): Promise<Set<string>>;

    /** Rejects unless the sender may read every source of the virtual devices. */
    public abstract requireVirtualDeviceSourceReads(
        organizationId: string,
        sender: DevicesVirtualSourceAccessSender,
        virtualExternalIds: readonly string[]
    ): Promise<void>;

    /** Per host, the component keys that were extracted into virtual devices. */
    public abstract listExtractedSourceKeysByHost(
        organizationId: string | undefined,
        hostExternalIds: readonly string[]
    ): Promise<Map<string, Set<string>>>;

    /** One page of an organization's promoted Bluetooth devices. */
    public abstract listBluetoothDevices(
        organizationId: string,
        params: DevicesVirtualDeviceListParams
    ): Promise<DevicesBluetoothDevicePage>;

    /** The promoted Bluetooth devices with these external ids. */
    public abstract listBluetoothDevicesByExternalIds(
        organizationId: string,
        externalIds: readonly string[]
    ): Promise<BluetoothDeviceDto[]>;

    /** One promoted Bluetooth device, or null when there is none. */
    public abstract getBluetoothDevice(
        organizationId: string,
        externalId: string
    ): Promise<BluetoothDeviceDto | null>;

    /** Per gateway, the component keys that were promoted into Bluetooth devices. */
    public abstract listBluetoothSourceKeysByGateway(
        organizationId: string | undefined,
        gatewayExternalIds: readonly string[]
    ): Promise<Map<string, Set<string>>>;

    /** The list row of a virtual device. */
    public abstract virtualDeviceToListJSON(
        device: VirtualDeviceDto,
        details?: Set<string>
    ): DevicesDeviceListRow;

    /** The full row of a virtual device. */
    public abstract virtualDeviceToFullJSON(
        device: VirtualDeviceDto
    ): DevicesDeviceListRow;

    /** The list row of a promoted Bluetooth device. */
    public abstract bluetoothDeviceToListJSON(
        device: BluetoothDeviceDto,
        details?: Set<string>,
        gatewayPresence?: string | null,
        projectedStatus?: Record<string, unknown>
    ): DevicesDeviceListRow;

    /** The full row of a promoted Bluetooth device. */
    public abstract bluetoothDeviceToFullJSON(
        device: BluetoothDeviceDto,
        gatewayPresence?: string | null,
        projectedStatus?: Record<string, unknown>
    ): DevicesDeviceListRow;

    /** The host device id of an extracted virtual device, or null. */
    public abstract extractedSourceHostExternalId(
        device: VirtualDeviceDto
    ): string | null;

    /** Marks a row with the health of its extraction host. */
    public abstract applyExtractedSourceHealth(
        row: DevicesDeviceListRow,
        sourcePresence: string | null
    ): DevicesDeviceListRow;

    /** Whether a promoted Bluetooth device counts as online, as its row shows it. */
    public abstract bluetoothEntryPresence(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto
    ): 'online' | 'offline';

    /** The list row of a promoted Bluetooth device, with its gateway resolved. */
    public abstract bluetoothEntryToListJSON(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto,
        detailSet?: Set<string>
    ): DevicesDeviceListRow;

    /** Presence and status of the gateway a Bluetooth device reports through. */
    public abstract bluetoothPrimaryGatewaySnapshot(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto
    ): SourceSnapshot | null;

    /** The device with its last-seen freshened from the gateway status. */
    public abstract enrichBluetoothDeviceWithGatewayStatus(
        device: BluetoothDeviceDto,
        gateway?: SourceSnapshot | null
    ): BluetoothDeviceDto;

    /** The component status of a Bluetooth device, projected from its gateway. */
    public abstract projectBluetoothComponentStatus(
        input: DevicesBluetoothStatusProjectionInput
    ): Record<string, unknown>;

    /** The list row of a virtual device with read model and host health. */
    public abstract serializeVirtualDeviceEntry(
        input: DevicesVirtualDeviceRowInput
    ): DevicesDeviceListRow;

    /** Presence and status of a promoted Bluetooth device, through its gateway. */
    public abstract bluetoothDeviceSnapshot(
        input: DevicesBluetoothSnapshotInput
    ): SourceSnapshot;

    /** The parts of a Bluetooth entity id, or null when it is not one. */
    public abstract parseBluetoothEntityId(
        id: string
    ): DevicesBluetoothEntityId | null;

    /** The Entity.Get response of a Bluetooth device's entity, or null. */
    public abstract bluetoothEntityGetResponse(
        entityId: string,
        device: BluetoothDeviceDto,
        online: boolean
    ): DevicesBluetoothEntity | null;

    /** The entities of a promoted Bluetooth device, for the entity list. */
    public abstract bluetoothEntityListItems(
        device: BluetoothDeviceDto,
        gatewayPresence: string | null,
        online: boolean
    ): DevicesBluetoothEntity[];

    /** The status of one Bluetooth entity, taken from the device's projected status. */
    public abstract bluetoothEntityStatusFrom(
        entityId: string,
        projectedStatus: Record<string, unknown>
    ): Record<string, unknown>;

    /** Whether an entity id belongs to a virtual entity. */
    public abstract isVirtualEntityId(entityId: string): boolean;

    /** One virtual entity with its owner and live state, or null. */
    public abstract resolveVirtualEntity(
        input: DevicesVirtualEntityResolveInput,
        deps: DevicesVirtualEntityReadDeps
    ): Promise<DevicesVirtualEntityResolution | null>;

    /** The virtual entities of an organization, optionally of some owners. */
    public abstract listVirtualEntities(
        input: DevicesVirtualEntityListInput,
        deps: DevicesVirtualEntityReadDeps
    ): Promise<DevicesVirtualEntityResolution[]>;

    /** The virtual devices of an organization that own entities. */
    public abstract listVirtualEntityOwners(
        input: {organizationId: string},
        deps: DevicesVirtualEntityOwnerDeps
    ): Promise<DevicesVirtualEntityOwnerSummary[]>;

    /** Sends the command of a virtual entity action to its source device. */
    public abstract invokeVirtualDeviceRoleCommand(
        organizationId: string,
        input: DevicesVirtualRoleCommandInput,
        context: DevicesVirtualRoleCommandContext
    ): Promise<DevicesVirtualRoleCommandResult>;

    /** Reads source snapshots from connected devices, falling back to Bluetooth rows. */
    public abstract createDeviceCollectorSnapshotFetcher(
        getDevice: DevicesConnectedDeviceGetter,
        bluetoothLookup?: DevicesBluetoothLookup
    ): DevicesSourceSnapshotGetter;
}
