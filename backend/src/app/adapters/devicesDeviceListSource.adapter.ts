import * as bluetoothRepository from '../../modules/virtual-devices/adapters/repositories/virtualDevice/bluetoothRepository';
import * as extractionRepository from '../../modules/virtual-devices/adapters/repositories/virtualDevice/extractionRepository';
import * as deviceListEntry from '../../modules/virtual-devices/application/services/virtualDevice/deviceListEntry';
import * as deviceListIntegration from '../../modules/virtual-devices/application/services/virtualDevice/deviceListIntegration';
import * as readModel from '../../modules/virtual-devices/application/services/virtualDevice/readModel';
import * as repository from '../../modules/virtual-devices/application/services/virtualDevice/repository';
import * as sourceAccessPolicy from '../../modules/virtual-devices/application/services/virtualDevice/sourceAccessPolicy';
import * as virtualEntityResolver from '../../modules/virtual-devices/application/services/virtualDevice/virtualEntityResolver';

import type {DevicesDeviceListSource} from '../../modules/devices/public/ports/devices.deviceListSource.port';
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
} from '../../modules/devices/public/types/devices.virtualDeviceList.types';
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
} from '../../modules/devices/public/types/devices.virtualEntity.types';
import type {SourceSnapshot} from '../../modules/devices/public/types/devices.virtualSource.types';
import type {VirtualDeviceCommandRouter} from '../../modules/virtual-devices/application/services/virtualDevice/commandRouter';
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../types/api/virtualdevice';

/** devices' device-list source port over virtual-devices' repository, read model, source access policy and extraction repository. */
export class DevicesDeviceListSourceAdapter implements DevicesDeviceListSource {
    public constructor(
        private readonly commandRouter: () => Promise<VirtualDeviceCommandRouter>
    ) {}

    public listVirtualDevices(
        organizationId: string,
        params: DevicesVirtualDeviceListParams
    ): Promise<DevicesVirtualDevicePage> {
        return repository.listVirtualDevices(organizationId, params);
    }

    public getVirtualDevice(
        organizationId: string,
        externalId: string
    ): Promise<VirtualDeviceDto | null> {
        return repository.getVirtualDevice(organizationId, externalId);
    }

    public buildVirtualDeviceReadModels(
        input: DevicesVirtualReadModelInput,
        getSourceSnapshot: DevicesSourceSnapshotGetter
    ): Promise<Map<string, DevicesVirtualDeviceReadModel>> {
        return readModel.buildVirtualDeviceReadModels(input, {
            ...readModel.defaultReadModelDeps,
            getSourceSnapshot
        });
    }

    public mergeReadModelIntoRow<Row extends DevicesMergeableRow>(
        row: Row,
        model: DevicesVirtualDeviceReadModel
    ): Row {
        return readModel.mergeReadModelIntoRow(row, model);
    }

    public filterReadableVirtualDeviceIds(
        organizationId: string,
        sender: DevicesVirtualSourceAccessSender,
        virtualExternalIds: readonly string[]
    ): Promise<Set<string>> {
        return sourceAccessPolicy.filterReadableVirtualDeviceIds(
            organizationId,
            sender,
            virtualExternalIds
        );
    }

    public requireVirtualDeviceSourceReads(
        organizationId: string,
        sender: DevicesVirtualSourceAccessSender,
        virtualExternalIds: readonly string[]
    ): Promise<void> {
        return sourceAccessPolicy.requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            virtualExternalIds
        );
    }

    public listExtractedSourceKeysByHost(
        organizationId: string | undefined,
        hostExternalIds: readonly string[]
    ): Promise<Map<string, Set<string>>> {
        return extractionRepository.listExtractedSourceKeysByHost(
            organizationId,
            hostExternalIds
        );
    }

    public listBluetoothDevices(
        organizationId: string,
        params: DevicesVirtualDeviceListParams
    ): Promise<DevicesBluetoothDevicePage> {
        return bluetoothRepository.listBluetoothDevices(organizationId, params);
    }

    public listBluetoothDevicesByExternalIds(
        organizationId: string,
        externalIds: readonly string[]
    ): Promise<BluetoothDeviceDto[]> {
        return bluetoothRepository.listBluetoothDevicesByExternalIds(
            organizationId,
            externalIds
        );
    }

    public getBluetoothDevice(
        organizationId: string,
        externalId: string
    ): Promise<BluetoothDeviceDto | null> {
        return bluetoothRepository.getBluetoothDevice(
            organizationId,
            externalId
        );
    }

    public listBluetoothSourceKeysByGateway(
        organizationId: string | undefined,
        gatewayExternalIds: readonly string[]
    ): Promise<Map<string, Set<string>>> {
        return bluetoothRepository.listBluetoothSourceKeysByGateway(
            organizationId,
            gatewayExternalIds
        );
    }

    public virtualDeviceToListJSON(
        device: VirtualDeviceDto,
        details?: Set<string>
    ): DevicesDeviceListRow {
        return deviceListEntry.virtualDeviceToListJSON(device, details);
    }

    public virtualDeviceToFullJSON(
        device: VirtualDeviceDto
    ): DevicesDeviceListRow {
        return deviceListEntry.virtualDeviceToFullJSON(device);
    }

    public bluetoothDeviceToListJSON(
        device: BluetoothDeviceDto,
        details?: Set<string>,
        gatewayPresence?: string | null,
        projectedStatus?: Record<string, unknown>
    ): DevicesDeviceListRow {
        return deviceListEntry.bluetoothDeviceToListJSON(
            device,
            details,
            gatewayPresence,
            projectedStatus
        );
    }

    public bluetoothDeviceToFullJSON(
        device: BluetoothDeviceDto,
        gatewayPresence?: string | null,
        projectedStatus?: Record<string, unknown>
    ): DevicesDeviceListRow {
        return deviceListEntry.bluetoothDeviceToFullJSON(
            device,
            gatewayPresence,
            projectedStatus
        );
    }

    public extractedSourceHostExternalId(
        device: VirtualDeviceDto
    ): string | null {
        return deviceListEntry.extractedSourceHostExternalId(device);
    }

    public applyExtractedSourceHealth(
        row: DevicesDeviceListRow,
        sourcePresence: string | null
    ): DevicesDeviceListRow {
        return deviceListEntry.applyExtractedSourceHealth(row, sourcePresence);
    }

    public bluetoothEntryPresence(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto
    ): 'online' | 'offline' {
        const gateway = this.bluetoothPrimaryGatewaySnapshot(getDevice, device);
        return deviceListEntry.bluetoothPresenceFromHealth(
            deviceListEntry.bluetoothTransportHealth(
                deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus(
                    device,
                    gateway
                ),
                gateway?.presence ?? null
            )
        );
    }

    public bluetoothEntryToListJSON(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto,
        detailSet?: Set<string>
    ): DevicesDeviceListRow {
        const gateway = this.bluetoothPrimaryGatewaySnapshot(getDevice, device);
        return deviceListEntry.bluetoothDeviceToListJSON(
            deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus(
                device,
                gateway
            ),
            detailSet,
            gateway?.presence ?? null,
            deviceListIntegration.projectBluetoothComponentStatus({
                device,
                gateway
            })
        );
    }

    public bluetoothPrimaryGatewaySnapshot(
        getDevice: DevicesConnectedDeviceGetter,
        device: BluetoothDeviceDto
    ): SourceSnapshot | null {
        const externalId = device.primaryTransport?.shellyDeviceExternalId;
        if (!externalId) return null;
        const gateway = getDevice(externalId);
        if (!gateway) return null;
        const json = gateway.toJSON();
        return {presence: json.presence, status: json.status ?? null};
    }

    public enrichBluetoothDeviceWithGatewayStatus(
        device: BluetoothDeviceDto,
        gateway?: SourceSnapshot | null
    ): BluetoothDeviceDto {
        return deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus(
            device,
            gateway
        );
    }

    public projectBluetoothComponentStatus(
        input: DevicesBluetoothStatusProjectionInput
    ): Record<string, unknown> {
        return deviceListIntegration.projectBluetoothComponentStatus(input);
    }

    public serializeVirtualDeviceEntry(
        input: DevicesVirtualDeviceRowInput
    ): DevicesDeviceListRow {
        return deviceListIntegration.serializeVirtualDeviceEntry(input);
    }

    public bluetoothDeviceSnapshot(
        input: DevicesBluetoothSnapshotInput
    ): SourceSnapshot {
        return deviceListIntegration.bluetoothDeviceSnapshot(input);
    }

    public parseBluetoothEntityId(id: string): DevicesBluetoothEntityId | null {
        return deviceListEntry.parseBluetoothEntityId(id);
    }

    public bluetoothEntityGetResponse(
        entityId: string,
        device: BluetoothDeviceDto,
        online: boolean
    ): DevicesBluetoothEntity | null {
        return deviceListEntry.bluetoothEntityGetResponse(
            entityId,
            device,
            online
        );
    }

    public bluetoothEntityListItems(
        device: BluetoothDeviceDto,
        gatewayPresence: string | null,
        online: boolean
    ): DevicesBluetoothEntity[] {
        return deviceListEntry.bluetoothEntityListItems(
            device,
            gatewayPresence,
            online
        );
    }

    public bluetoothEntityStatusFrom(
        entityId: string,
        projectedStatus: Record<string, unknown>
    ): Record<string, unknown> {
        return deviceListEntry.bluetoothEntityStatusFrom(
            entityId,
            projectedStatus
        );
    }

    public isVirtualEntityId(entityId: string): boolean {
        return virtualEntityResolver.isVirtualEntityId(entityId);
    }

    public resolveVirtualEntity(
        input: DevicesVirtualEntityResolveInput,
        deps: DevicesVirtualEntityReadDeps
    ): Promise<DevicesVirtualEntityResolution | null> {
        return virtualEntityResolver.resolveVirtualEntity(input, deps);
    }

    public listVirtualEntities(
        input: DevicesVirtualEntityListInput,
        deps: DevicesVirtualEntityReadDeps
    ): Promise<DevicesVirtualEntityResolution[]> {
        return virtualEntityResolver.listVirtualEntities(input, deps);
    }

    public listVirtualEntityOwners(
        input: {organizationId: string},
        deps: DevicesVirtualEntityOwnerDeps
    ): Promise<DevicesVirtualEntityOwnerSummary[]> {
        return virtualEntityResolver.listVirtualEntityOwners(input, deps);
    }

    public async invokeVirtualDeviceRoleCommand(
        organizationId: string,
        input: DevicesVirtualRoleCommandInput,
        context: DevicesVirtualRoleCommandContext
    ): Promise<DevicesVirtualRoleCommandResult> {
        const router = await this.commandRouter();
        return router.invokeVirtualDeviceRoleCommand(
            organizationId,
            input,
            context
        );
    }

    public createDeviceCollectorSnapshotFetcher(
        getDevice: DevicesConnectedDeviceGetter,
        bluetoothLookup?: DevicesBluetoothLookup
    ): DevicesSourceSnapshotGetter {
        return (externalId) => {
            const device = getDevice(externalId);
            if (device) {
                const json = device.toJSON();
                return {presence: json.presence, status: json.status ?? null};
            }
            const blu = bluetoothLookup?.(externalId);
            if (!blu) return null;
            return deviceListIntegration.bluetoothDeviceSnapshot({
                device: blu,
                gateway: this.bluetoothPrimaryGatewaySnapshot(getDevice, blu)
            });
        };
    }
}
