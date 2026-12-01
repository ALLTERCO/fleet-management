import type {
    ParkingOccupancySource,
    ParkingSafetySource
} from '../../../../../types/api/operations';
import type {DevicesReadsFacade} from '../../../../devices/public/facade/devices.reads.facade';
import type {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import type {VirtualDeviceReadModel} from '../../../../virtual-devices/public/types/virtualDevices.readModel.types';
import type {ParkingSourceSnapshot} from '../../utils/operations/parkingOccupancyVerdict';

type ParkingPolicySource = ParkingOccupancySource | ParkingSafetySource;

interface ParkingRoleReading {
    value: unknown;
    sourceDeviceId: string;
    reportedAt: number | null;
}

export interface ParkingRoleSourceDeps {
    resolveLocationDeviceIds(
        organizationId: string,
        locationId: number
    ): Promise<readonly string[]>;
    loadRoleReadings(
        organizationId: string,
        customDeviceIds: readonly string[]
    ): Promise<ReadonlyMap<string, ReadonlyMap<string, ParkingRoleReading>>>;
}

export interface ParkingRoleSourceResolution {
    snapshots: ParkingSourceSnapshot[];
    resolvedSourceIds: ReadonlySet<string>;
}

const defaultDeps = (
    virtualDevicesReads: VirtualDevicesReadsFacade,
    devicesReads: DevicesReadsFacade
): ParkingRoleSourceDeps => ({
    resolveLocationDeviceIds: (organizationId, locationId) =>
        devicesReads.resolveScopeShellyIDs(
            organizationId,
            'location',
            locationId
        ),
    loadRoleReadings: (organizationId, customDeviceIds) =>
        loadRoleReadings(
            organizationId,
            customDeviceIds,
            virtualDevicesReads,
            devicesReads
        )
});

export async function resolveParkingRoleSources(
    organizationId: string,
    locationId: number,
    sources: readonly ParkingPolicySource[],
    virtualDevicesReads: VirtualDevicesReadsFacade,
    devicesReads: DevicesReadsFacade,
    deps: ParkingRoleSourceDeps = defaultDeps(virtualDevicesReads, devicesReads)
): Promise<ParkingRoleSourceResolution> {
    if (sources.length === 0) {
        return {snapshots: [], resolvedSourceIds: new Set()};
    }
    const locationDeviceIds = await deps.resolveLocationDeviceIds(
        organizationId,
        locationId
    );
    const locationDevices = new Set(locationDeviceIds);
    const customDeviceIds = customDevicesInLocation(sources, locationDevices);
    if (customDeviceIds.length === 0) {
        return {snapshots: [], resolvedSourceIds: new Set()};
    }
    const readings = await deps.loadRoleReadings(
        organizationId,
        customDeviceIds
    );
    const snapshots: ParkingSourceSnapshot[] = [];
    const resolvedSourceIds = new Set<string>();

    for (const source of sources) {
        if (!locationDevices.has(source.customDeviceId)) continue;
        const reading = readings
            .get(source.customDeviceId)
            ?.get(source.roleKey);
        if (!reading || !locationDevices.has(reading.sourceDeviceId)) continue;
        resolvedSourceIds.add(source.id);
        snapshots.push({
            source: {
                customDeviceId: source.customDeviceId,
                roleKey: source.roleKey
            },
            value: reading.value,
            reportedAt: reading.reportedAt
        });
    }
    return {snapshots, resolvedSourceIds};
}

function customDevicesInLocation(
    sources: readonly ParkingPolicySource[],
    locationDevices: ReadonlySet<string>
): string[] {
    return [
        ...new Set(
            sources
                .map((source) => source.customDeviceId)
                .filter((deviceId) => locationDevices.has(deviceId))
        )
    ];
}

async function loadRoleReadings(
    organizationId: string,
    customDeviceIds: readonly string[],
    reads: VirtualDevicesReadsFacade,
    devicesReads: DevicesReadsFacade
): Promise<ReadonlyMap<string, ReadonlyMap<string, ParkingRoleReading>>> {
    const requested = new Set(customDeviceIds);
    const virtualPage = await reads.listVirtualDevices(organizationId, {
        limit: 0
    });
    const devices = virtualPage.items.filter((device) =>
        requested.has(device.externalId)
    );
    if (devices.length === 0) return new Map();

    const bluetoothPage = await reads.listBluetoothDevices(organizationId, {
        limit: 0
    });
    const bluetooth = new Map(
        bluetoothPage.items.map((device) => [device.externalId, device])
    );
    const models = await reads.buildVirtualDeviceReadModels(
        {organizationId, devices},
        {
            ...reads.defaultReadModelDeps(),
            getSourceSnapshot: reads.createDeviceCollectorSnapshotFetcher(
                devicesReads,
                (externalId) => bluetooth.get(externalId)
            )
        }
    );
    const readings = new Map<string, Map<string, ParkingRoleReading>>();
    for (const device of devices) {
        const model = models.get(device.externalId);
        if (!model) continue;
        readings.set(
            device.externalId,
            modelRoleReadings(model, bluetooth, devicesReads)
        );
    }
    return readings;
}

function modelRoleReadings(
    model: VirtualDeviceReadModel,
    bluetooth: ReadonlyMap<
        string,
        {primaryTransport?: {lastSeenAt?: string | null} | null}
    >,
    devicesReads: DevicesReadsFacade
): Map<string, ParkingRoleReading> {
    const roles = new Map<string, ParkingRoleReading>();
    for (const metric of model.metricRoles ?? []) {
        const source = model.statusRoles[metric.roleKey]?.source;
        if (!source) continue;
        roles.set(metric.roleKey, {
            value: metric.value,
            sourceDeviceId: source.deviceExternalId,
            reportedAt: sourceObservedAt(
                source.deviceExternalId,
                bluetooth,
                devicesReads
            )
        });
    }
    return roles;
}

function sourceObservedAt(
    sourceDeviceId: string,
    bluetooth: ReadonlyMap<
        string,
        {primaryTransport?: {lastSeenAt?: string | null} | null}
    >,
    devicesReads: DevicesReadsFacade
): number | null {
    const physical = devicesReads.getDevice(sourceDeviceId);
    if (physical && Number.isFinite(physical.lastReportTs)) {
        return physical.lastReportTs;
    }
    const value = bluetooth.get(sourceDeviceId)?.primaryTransport?.lastSeenAt;
    if (!value) return null;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
}
