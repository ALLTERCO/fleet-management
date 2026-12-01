// virtual-devices' functions for other modules (TARGET 6.1): every method
// forwards to today's internal function with its default deps; nothing is
// kept here.
import {Injectable} from '@nestjs/common';

import * as BindingReadRepository from '../../adapters/repositories/virtualDevice/bindingReadRepository';
import * as BluetoothRepository from '../../adapters/repositories/virtualDevice/bluetoothRepository';
import {
    BluetoothStatusRouteCache,
    bluetoothGatewayRouteCacheKey
} from '../../application/services/virtualDevice/bluetoothStatusRouteCache';
import * as VirtualDeviceRepository from '../../application/services/virtualDevice/repository';
import * as VirtualEntityResolver from '../../application/services/virtualDevice/virtualEntityResolver';
import {VirtualProjectionRouteCache} from '../../application/services/virtualDevice/virtualProjectionRouteCache';
import * as EntityProjection from '../../application/utils/virtualDevice/entityProjection';

import type {ListResponse} from '../../../../platform/rpc/utils/listResponse';
import type {
    BluetoothDeviceDto,
    BluetoothDeviceListParams,
    VirtualDeviceDto,
    VirtualDeviceListParams
} from '../../../../types/api/virtualdevice';
import type {
    ActiveBindingReadDeps,
    ActiveVirtualDeviceBinding,
    ProjectionBindingLoader,
    ProjectionBindings,
    VirtualEntityBinding
} from '../types/virtualDevices.bindings.types';
import type {
    BluetoothGatewayRouteRequest,
    BluetoothStatusRouteCacheDeps,
    BluetoothStatusRoutes
} from '../types/virtualDevices.bluetooth.types';
import type {
    VirtualComponentIdentityInput,
    VirtualEntityProjectionBinding,
    VirtualEntityResolution
} from '../types/virtualDevices.projection.types';
import type {
    VirtualEntityListInput,
    VirtualEntityResolverDeps
} from '../types/virtualDevices.resolver.types';

/** What other modules take from virtual-devices. */
@Injectable()
export class VirtualDevicesFacade {
    public constructor(
        private readonly routeCache: BluetoothStatusRouteCache,
        private readonly projectionRouteCache: VirtualProjectionRouteCache
    ) {}

    /** One page of the organization's virtual devices. */
    public listVirtualDevices(
        organizationId: string,
        params: VirtualDeviceListParams
    ): Promise<ListResponse<VirtualDeviceDto>> {
        return VirtualDeviceRepository.listVirtualDevices(
            organizationId,
            params
        );
    }

    /** The organization's virtual device with this external id, or null. */
    public getVirtualDevice(
        organizationId: string,
        externalId: string
    ): Promise<VirtualDeviceDto | null> {
        return VirtualDeviceRepository.getVirtualDevice(
            organizationId,
            externalId
        );
    }

    /** One page of the organization's bluetooth devices. */
    public listBluetoothDevices(
        organizationId: string,
        params: BluetoothDeviceListParams
    ): Promise<ListResponse<BluetoothDeviceDto>> {
        return BluetoothRepository.listBluetoothDevices(organizationId, params);
    }

    /** The organization's bluetooth device with this external id, or null. */
    public getBluetoothDevice(
        organizationId: string,
        externalId: string
    ): Promise<BluetoothDeviceDto | null> {
        return BluetoothRepository.getBluetoothDevice(
            organizationId,
            externalId
        );
    }

    /** Every active virtual entity binding in the organization. */
    public listVirtualEntityBindings(
        organizationId: string,
        deps?: Pick<VirtualEntityResolverDeps, 'queryRows'>
    ): Promise<VirtualEntityBinding[]> {
        return VirtualEntityResolver.listVirtualEntityBindings(
            organizationId,
            deps
        );
    }

    /** Already loaded bindings resolved against live source snapshots. */
    public resolveVirtualEntityBindings(
        bindings: readonly VirtualEntityBinding[],
        deps: Pick<VirtualEntityResolverDeps, 'getSourceSnapshot'>
    ): Promise<VirtualEntityResolution[]> {
        return VirtualEntityResolver.resolveVirtualEntityBindings(
            bindings,
            deps
        );
    }

    /** The organization's virtual entities, optionally narrowed to devices. */
    public listVirtualEntities(
        input: VirtualEntityListInput,
        deps?: VirtualEntityResolverDeps
    ): Promise<VirtualEntityResolution[]> {
        return VirtualEntityResolver.listVirtualEntities(input, deps);
    }

    /** Stable component ids per entity type, keyed by role key. */
    public assignVirtualComponentIds(
        bindings: readonly VirtualComponentIdentityInput[]
    ): Map<string, number> {
        return EntityProjection.assignVirtualComponentIds(bindings);
    }

    /** The entity id of a virtual device role. */
    public virtualEntityId(externalId: string, roleKey: string): string {
        return EntityProjection.virtualEntityId(externalId, roleKey);
    }

    /** The entity type a virtual binding projects to. */
    public virtualEntityType(binding: VirtualEntityProjectionBinding): string {
        return EntityProjection.virtualEntityType(binding);
    }

    /** The cache key of one gateway's bluetooth status routes. */
    public bluetoothGatewayRouteCacheKey(
        organizationId: string,
        gatewayExternalId: string
    ): string {
        return bluetoothGatewayRouteCacheKey(organizationId, gatewayExternalId);
    }

    /** Bluetooth status routes per gateway, keyed by gateway cache key. */
    public getBluetoothStatusRoutesForGateways(
        requests: readonly BluetoothGatewayRouteRequest[],
        overrides?: Partial<BluetoothStatusRouteCacheDeps>
    ): Promise<ReadonlyMap<string, BluetoothStatusRoutes>> {
        return this.routeCache.getBluetoothStatusRoutesForGateways(
            requests,
            overrides
        );
    }

    /** The virtual projection bindings that read this source device. */
    public projectionBindingsForSource(
        organizationId: string,
        sourceExternalId: string,
        load: ProjectionBindingLoader
    ): Promise<ProjectionBindings> {
        return this.projectionRouteCache.projectionBindingsForSource(
            organizationId,
            sourceExternalId,
            load
        );
    }

    /** Active bindings of these virtual devices, grouped by device list id. */
    public loadActiveVirtualDeviceBindings(
        input: {
            organizationId: string;
            deviceListIds: readonly number[];
        },
        deps?: ActiveBindingReadDeps
    ): Promise<Map<number, ActiveVirtualDeviceBinding[]>> {
        return BindingReadRepository.loadActiveVirtualDeviceBindings(
            input,
            deps
        );
    }
}
