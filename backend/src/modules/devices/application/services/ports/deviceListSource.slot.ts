// The slot behind devices' device-list source port; app wiring fills it before boot.
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../../../../types/api/virtualdevice';
import type {DevicesDeviceListSource} from '../../../public/ports/devices.deviceListSource.port';
import type {
    DevicesBluetoothDevicePage,
    DevicesBluetoothLookup,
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
} from '../../../public/types/devices.virtualDeviceList.types';
import type {SourceSnapshot} from '../../../public/types/devices.virtualSource.types';

// One slot, filled by app wiring before boot.
const slot: {source?: DevicesDeviceListSource} = {};

export function setDevicesDeviceListSource(
    source: DevicesDeviceListSource | undefined
): void {
    slot.source = source;
}

function notWired(): Error {
    return new Error('Devices device list source port is not wired');
}

/** The filled port; throws when it is not wired. For the forwarders of the Bluetooth entity members. */
export function wiredDeviceListSource(): DevicesDeviceListSource {
    if (!slot.source) throw notWired();
    return slot.source;
}

export function listVirtualDevices(
    organizationId: string,
    params: DevicesVirtualDeviceListParams
): Promise<DevicesVirtualDevicePage> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.listVirtualDevices(organizationId, params);
}

export function getVirtualDevice(
    organizationId: string,
    externalId: string
): Promise<VirtualDeviceDto | null> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.getVirtualDevice(organizationId, externalId);
}

export function buildVirtualDeviceReadModels(
    input: DevicesVirtualReadModelInput,
    getSourceSnapshot: DevicesSourceSnapshotGetter
): Promise<Map<string, DevicesVirtualDeviceReadModel>> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.buildVirtualDeviceReadModels(input, getSourceSnapshot);
}

export function mergeReadModelIntoRow<Row extends DevicesMergeableRow>(
    row: Row,
    model: DevicesVirtualDeviceReadModel
): Row {
    if (!slot.source) throw notWired();
    return slot.source.mergeReadModelIntoRow(row, model);
}

export function filterReadableVirtualDeviceIds(
    organizationId: string,
    sender: DevicesVirtualSourceAccessSender,
    virtualExternalIds: readonly string[]
): Promise<Set<string>> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.filterReadableVirtualDeviceIds(
        organizationId,
        sender,
        virtualExternalIds
    );
}

export function requireVirtualDeviceSourceReads(
    organizationId: string,
    sender: DevicesVirtualSourceAccessSender,
    virtualExternalIds: readonly string[]
): Promise<void> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.requireVirtualDeviceSourceReads(
        organizationId,
        sender,
        virtualExternalIds
    );
}

export function listExtractedSourceKeysByHost(
    organizationId: string | undefined,
    hostExternalIds: readonly string[]
): Promise<Map<string, Set<string>>> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.listExtractedSourceKeysByHost(
        organizationId,
        hostExternalIds
    );
}

export function listBluetoothDevices(
    organizationId: string,
    params: DevicesVirtualDeviceListParams
): Promise<DevicesBluetoothDevicePage> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.listBluetoothDevices(organizationId, params);
}

export function listBluetoothDevicesByExternalIds(
    organizationId: string,
    externalIds: readonly string[]
): Promise<BluetoothDeviceDto[]> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.listBluetoothDevicesByExternalIds(
        organizationId,
        externalIds
    );
}

export function getBluetoothDevice(
    organizationId: string,
    externalId: string
): Promise<BluetoothDeviceDto | null> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.getBluetoothDevice(organizationId, externalId);
}

export function listBluetoothSourceKeysByGateway(
    organizationId: string | undefined,
    gatewayExternalIds: readonly string[]
): Promise<Map<string, Set<string>>> {
    if (!slot.source) return Promise.reject(notWired());
    return slot.source.listBluetoothSourceKeysByGateway(
        organizationId,
        gatewayExternalIds
    );
}

export function virtualDeviceToListJSON(
    device: VirtualDeviceDto,
    details?: Set<string>
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.virtualDeviceToListJSON(device, details);
}

export function virtualDeviceToFullJSON(
    device: VirtualDeviceDto
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.virtualDeviceToFullJSON(device);
}

export function bluetoothDeviceToListJSON(
    device: BluetoothDeviceDto,
    details?: Set<string>,
    gatewayPresence?: string | null,
    projectedStatus?: Record<string, unknown>
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.bluetoothDeviceToListJSON(
        device,
        details,
        gatewayPresence,
        projectedStatus
    );
}

export function bluetoothDeviceToFullJSON(
    device: BluetoothDeviceDto,
    gatewayPresence?: string | null,
    projectedStatus?: Record<string, unknown>
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.bluetoothDeviceToFullJSON(
        device,
        gatewayPresence,
        projectedStatus
    );
}

export function extractedSourceHostExternalId(
    device: VirtualDeviceDto
): string | null {
    if (!slot.source) throw notWired();
    return slot.source.extractedSourceHostExternalId(device);
}

export function applyExtractedSourceHealth(
    row: DevicesDeviceListRow,
    sourcePresence: string | null
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.applyExtractedSourceHealth(row, sourcePresence);
}

export function bluetoothEntryPresence(
    getDevice: DevicesConnectedDeviceGetter,
    device: BluetoothDeviceDto
): 'online' | 'offline' {
    if (!slot.source) throw notWired();
    return slot.source.bluetoothEntryPresence(getDevice, device);
}

export function bluetoothEntryToListJSON(
    getDevice: DevicesConnectedDeviceGetter,
    device: BluetoothDeviceDto,
    detailSet?: Set<string>
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.bluetoothEntryToListJSON(getDevice, device, detailSet);
}

export function bluetoothPrimaryGatewaySnapshot(
    getDevice: DevicesConnectedDeviceGetter,
    device: BluetoothDeviceDto
): SourceSnapshot | null {
    if (!slot.source) throw notWired();
    return slot.source.bluetoothPrimaryGatewaySnapshot(getDevice, device);
}

export function enrichBluetoothDeviceWithGatewayStatus(
    device: BluetoothDeviceDto,
    gateway?: SourceSnapshot | null
): BluetoothDeviceDto {
    if (!slot.source) throw notWired();
    return slot.source.enrichBluetoothDeviceWithGatewayStatus(device, gateway);
}

export function projectBluetoothComponentStatus(
    input: DevicesBluetoothStatusProjectionInput
): Record<string, unknown> {
    if (!slot.source) throw notWired();
    return slot.source.projectBluetoothComponentStatus(input);
}

export function serializeVirtualDeviceEntry(
    input: DevicesVirtualDeviceRowInput
): DevicesDeviceListRow {
    if (!slot.source) throw notWired();
    return slot.source.serializeVirtualDeviceEntry(input);
}

export function createDeviceCollectorSnapshotFetcher(
    getDevice: DevicesConnectedDeviceGetter,
    bluetoothLookup?: DevicesBluetoothLookup
): DevicesSourceSnapshotGetter {
    if (!slot.source) throw notWired();
    return slot.source.createDeviceCollectorSnapshotFetcher(
        getDevice,
        bluetoothLookup
    );
}
