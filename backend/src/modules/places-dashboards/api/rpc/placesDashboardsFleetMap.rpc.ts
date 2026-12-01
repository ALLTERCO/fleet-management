import {FleetMapParamsDto} from '@contracts/fleetMap.params.dto';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {FleetMapSnapshots} from '../../application/services/fleetMap/fleetMapSnapshots';
import {FLEET_MAP_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {
    FleetMapAlertSnapshot,
    FleetMapEnergySnapshot,
    FleetMapSignalSnapshot
} from '@contracts/fleetMap';
import type {Caller} from '@platform/rpc/Caller';

/** fleetMap.* RPC methods: check the call, hand the work to the snapshot service. Cached ~5s. */
@RpcController({
    name: FLEET_MAP_RPC.namespace,
    viewerVisible: FLEET_MAP_RPC.viewerVisible,
    config: FLEET_MAP_RPC.config
})
export class PlacesDashboardsFleetMapRpc {
    public constructor(private readonly snapshots: FleetMapSnapshots) {}

    @RpcMethod(FLEET_MAP_RPC.method.GetEnergySnapshot, {
        params: FleetMapParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async getEnergySnapshot(
        p: FleetMapParamsDto,
        sender: Caller
    ): Promise<FleetMapEnergySnapshot> {
        const orgId = requireOrganizationId(sender, p);
        return this.snapshots.energy(orgId, sender);
    }

    @RpcMethod(FLEET_MAP_RPC.method.GetSignalSnapshot, {
        params: FleetMapParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async getSignalSnapshot(
        p: FleetMapParamsDto,
        sender: Caller
    ): Promise<FleetMapSignalSnapshot> {
        const orgId = requireOrganizationId(sender, p);
        return this.snapshots.signal(orgId, sender);
    }

    @RpcMethod(FLEET_MAP_RPC.method.GetAlertSnapshot, {
        params: FleetMapParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async getAlertSnapshot(
        p: FleetMapParamsDto,
        sender: Caller
    ): Promise<FleetMapAlertSnapshot> {
        const orgId = requireOrganizationId(sender, p);
        return this.snapshots.alert(orgId, sender);
    }
}
