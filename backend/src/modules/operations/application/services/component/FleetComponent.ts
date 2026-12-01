/** fleet.* — live metric + capability reads across group / location / tag / fleet. */

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    type DashboardScope,
    FLEET_DESCRIBE,
    scopeId as readScopeId,
    scopeKind as readScopeKind
} from '../../../../../types/api/fleet';
import {FleetMetricsParamsDto} from '../../../../../types/api/fleet.params.dto';
import {DevicesRegistryFacade} from '../../../../devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '../../../../devices/public/facade/devices.reportRead.facade';
import {IdentityAccessScopeReadFacade} from '../../../../identity-access/public/facade/identityAccess.scopeRead.facade';
import {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {
    computeFleetCapabilities,
    computeFleetMetrics,
    type FleetMetricDeviceSource,
    type ProjectedFleetDevice
} from './fleetLiveMetrics';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../../../../types/api/virtualdevice';
import type {VirtualDeviceReadModel} from '../../../../virtual-devices/public/types/virtualDevices.readModel.types';

@Injectable()
export default class FleetComponent extends Component {
    static get describe(): DescribeOutput {
        return FLEET_DESCRIBE;
    }

    constructor(
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade,
        private readonly devicesRead: DevicesReportReadFacade,
        private readonly scopeRead: IdentityAccessScopeReadFacade
    ) {
        super('fleet', {viewer_visible: true});
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.Expose('GetMetrics', {params: FleetMetricsParamsDto})
    @Component.NoAudit
    @Component.CrudPermission('dashboards', 'read')
    async getMetrics(p: FleetMetricsParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        await this.scopeRead.requireScopeRead(sender, p.scope, orgId, {
            resolve: (...args) =>
                this.devicesRead.resolveScopeShellyIDs(...args),
            requireFullAccess: true
        });
        const devices = await this.#loadScopeDevices(orgId, p.scope, sender);
        return computeFleetMetrics(
            readScopeKind(p.scope),
            readScopeId(p.scope),
            devices,
            this.virtualDevicesReads
        );
    }

    @Component.Expose('GetCapabilities', {params: FleetMetricsParamsDto})
    @Component.NoAudit
    @Component.CrudPermission('dashboards', 'read')
    async getCapabilities(p: FleetMetricsParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        await this.scopeRead.requireScopeRead(sender, p.scope, orgId, {
            resolve: (...args) =>
                this.devicesRead.resolveScopeShellyIDs(...args),
            requireFullAccess: true
        });
        const devices = await this.#loadScopeDevices(orgId, p.scope, sender);
        return computeFleetCapabilities(
            readScopeKind(p.scope),
            readScopeId(p.scope),
            devices,
            devices.length
        );
    }

    async #loadScopeDevices(
        orgId: string,
        scope: DashboardScope | undefined,
        sender: Caller
    ) {
        try {
            const shellyIDs = await this.devicesRead.resolveScopeShellyIDs(
                orgId,
                readScopeKind(scope),
                readScopeId(scope)
            );
            const scopeIds = new Set(shellyIDs);
            const {virtualDevices, readModels} = await loadScopeVirtualDevices(
                orgId,
                sender,
                scopeIds,
                this.virtualDevicesReads,
                this.devicesRegistry
            );
            return composeFleetScopeDevices(
                shellyIDs,
                (externalId) => this.devicesRegistry.getDevice(externalId),
                virtualDevices,
                readModels
            );
        } catch (err) {
            throw RpcError.Domain('ValidationFailed', {
                message: `Failed to resolve scope: ${(err as Error).message}`
            });
        }
    }
}

async function loadScopeVirtualDevices(
    orgId: string,
    sender: Caller,
    scopeIds: ReadonlySet<string>,
    reads: VirtualDevicesReadsFacade,
    devicesRegistry: DevicesRegistryFacade
) {
    const virtualPage = await reads.listVirtualDevices(orgId, {
        limit: 0
    });
    const virtualCandidates = virtualPage.items.filter((device) =>
        scopeIds.has(device.externalId)
    );
    const readableVirtualIds = await reads.filterReadableVirtualDeviceIds(
        orgId,
        sender,
        virtualCandidates.map((device) => device.externalId)
    );
    const virtualDevices = virtualCandidates.filter((device) =>
        readableVirtualIds.has(device.externalId)
    );
    const bluetooth =
        virtualDevices.length === 0
            ? new Map<string, BluetoothDeviceDto>()
            : await loadBluetoothByExternalId(orgId, reads);
    const readModels = await reads.buildVirtualDeviceReadModels(
        {organizationId: orgId, devices: virtualDevices},
        {
            ...reads.defaultReadModelDeps(),
            getSourceSnapshot: reads.createDeviceCollectorSnapshotFetcher(
                devicesRegistry,
                (externalId) => bluetooth.get(externalId)
            )
        }
    );
    return {virtualDevices, readModels};
}

export function composeFleetScopeDevices(
    scopeExternalIds: readonly string[],
    getPhysicalDevice: (
        externalId: string
    ) => FleetMetricDeviceSource | undefined,
    virtualDevices: readonly VirtualDeviceDto[],
    readModels: ReadonlyMap<string, VirtualDeviceReadModel>
): FleetMetricDeviceSource[] {
    const boundPhysicalSources = new Set(
        [...readModels.values()].flatMap((model) =>
            Object.values(model.statusRoles).map(
                (role) => role.source.deviceExternalId
            )
        )
    );
    const physical = scopeExternalIds
        .filter((externalId) => !boundPhysicalSources.has(externalId))
        .map((externalId) => getPhysicalDevice(externalId))
        .filter((device): device is FleetMetricDeviceSource => Boolean(device));
    const projected = virtualDevices.map((device) =>
        projectVirtualFleetDevice(
            device.deviceListId,
            device.externalId,
            device.name,
            readModels.get(device.externalId)
        )
    );
    return [...physical, ...projected];
}

async function loadBluetoothByExternalId(
    organizationId: string,
    virtualDevicesReads: VirtualDevicesReadsFacade
): Promise<Map<string, BluetoothDeviceDto>> {
    const page = await virtualDevicesReads.listBluetoothDevices(
        organizationId,
        {limit: 0}
    );
    return new Map(page.items.map((device) => [device.externalId, device]));
}

export function projectVirtualFleetDevice(
    deviceListId: number,
    externalId: string,
    name: string,
    model: VirtualDeviceReadModel | undefined
): ProjectedFleetDevice {
    return {
        id: deviceListId,
        shellyID: externalId,
        info: {name},
        online: model?.presence === 'online',
        status: {},
        virtualMetricRoles: model?.metricRoles ?? [],
        entities: (model?.entityDetails ?? []).map((entity) => ({
            type: entity.type
        }))
    };
}
