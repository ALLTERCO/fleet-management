import {LOCATION_DESCRIBE} from '@contracts/location';
import {
    LocationBackfillGeographyParamsDto,
    LocationBackfillGeoParamsDto,
    LocationChildrenParamsDto,
    LocationDeleteParamsDto,
    LocationDeleteSubtreeParamsDto,
    LocationDescendantsParamsDto,
    LocationGetParamsDto,
    LocationListCountriesParamsDto,
    LocationListKindsParamsDto,
    LocationListParamsDto,
    LocationListRegionsParamsDto,
    LocationPathParamsDto,
    LocationRemoveAssignmentParamsDto,
    LocationReverseGeocodeParamsDto,
    LocationSearchPlacesParamsDto,
    LocationSetAssignmentParamsDto,
    LocationSignalHeatmapParamsDto
} from '@contracts/location.params.dto';
import {LocationUploadTicketParamsSchemaDto} from '@contracts/upload.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {PlacesDashboardsLocationAssignmentReadsService} from '../../application/services/location/placesDashboardsLocationAssignmentReads.service';
import {PlacesDashboardsLocationAssignmentsService} from '../../application/services/location/placesDashboardsLocationAssignments.service';
import {PlacesDashboardsLocationCatalogService} from '../../application/services/location/placesDashboardsLocationCatalog.service';
import {PlacesDashboardsLocationGeographyService} from '../../application/services/location/placesDashboardsLocationGeography.service';
import {PlacesDashboardsLocationInsightsService} from '../../application/services/location/placesDashboardsLocationInsights.service';
import {PlacesDashboardsLocationRemovalService} from '../../application/services/location/placesDashboardsLocationRemoval.service';
import {PlacesDashboardsLocationWritesService} from '../../application/services/location/placesDashboardsLocationWrites.service';
import {LOCATION_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** location.* RPC methods: check the call, hand the work to the location services. */
@RpcController({
    name: LOCATION_RPC.namespace,
    viewerVisible: LOCATION_RPC.viewerVisible
})
export class PlacesDashboardsLocationRpc {
    public constructor(
        private readonly catalog: PlacesDashboardsLocationCatalogService,
        private readonly insights: PlacesDashboardsLocationInsightsService,
        private readonly writes: PlacesDashboardsLocationWritesService,
        private readonly removal: PlacesDashboardsLocationRemovalService,
        private readonly geography: PlacesDashboardsLocationGeographyService,
        private readonly assignments: PlacesDashboardsLocationAssignmentsService,
        private readonly assignmentReads: PlacesDashboardsLocationAssignmentReadsService
    ) {}

    @NoRecord()
    @RpcMethod(LOCATION_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return LOCATION_DESCRIBE;
    }

    @RpcMethod(LOCATION_RPC.method.FloorPlanCreateUploadTicket, {
        params: LocationUploadTicketParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocationsByLocationId)
    public async floorPlanCreateUploadTicket(
        p: LocationUploadTicketParamsSchemaDto,
        sender: Caller
    ) {
        return this.writes.floorPlanCreateUploadTicket(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Create)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createLocations)
    public async create(params: unknown, sender: Caller) {
        return this.writes.create(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Update)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocationsById)
    public async update(params: unknown, sender: Caller) {
        return this.writes.update(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Delete, {params: LocationDeleteParamsDto})
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.deleteLocationsById)
    public async delete(p: LocationDeleteParamsDto, sender: Caller) {
        return this.removal.delete(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.DeleteSubtree, {
        params: LocationDeleteSubtreeParamsDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.deleteLocationsById)
    public async deleteSubtree(
        p: LocationDeleteSubtreeParamsDto,
        sender: Caller
    ) {
        return this.removal.deleteSubtree(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Get, {params: LocationGetParamsDto})
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocationsById)
    public async get(p: LocationGetParamsDto, sender: Caller) {
        return this.catalog.get(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.List, {params: LocationListParamsDto})
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async list(p: LocationListParamsDto, sender: Caller) {
        return this.catalog.list(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Children, {
        params: LocationChildrenParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocationsById)
    public async children(p: LocationChildrenParamsDto, sender: Caller) {
        return this.catalog.children(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Descendants, {
        params: LocationDescendantsParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocationsById)
    public async descendants(p: LocationDescendantsParamsDto, sender: Caller) {
        return this.catalog.descendants(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.Path, {params: LocationPathParamsDto})
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocationsById)
    public async path(p: LocationPathParamsDto, sender: Caller) {
        return this.catalog.path(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.ListKinds, {
        params: LocationListKindsParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public async listKinds(_params: LocationListKindsParamsDto) {
        return this.catalog.listKinds(_params);
    }

    @RpcMethod(LOCATION_RPC.method.SearchPlaces, {
        params: LocationSearchPlacesParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async searchPlaces(p: LocationSearchPlacesParamsDto) {
        return this.geography.searchPlaces(p);
    }

    @RpcMethod(LOCATION_RPC.method.ReverseGeocode, {
        params: LocationReverseGeocodeParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async reverseGeocode(p: LocationReverseGeocodeParamsDto) {
        return this.geography.reverseGeocode(p);
    }

    @RpcMethod(LOCATION_RPC.method.ListCountries, {
        params: LocationListCountriesParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public async listCountries(_params: LocationListCountriesParamsDto) {
        return this.geography.listCountries(_params);
    }

    @RpcMethod(LOCATION_RPC.method.ListRegions, {
        params: LocationListRegionsParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public async listRegions(p: LocationListRegionsParamsDto) {
        return this.geography.listRegions(p);
    }

    @RpcMethod(LOCATION_RPC.method.BackfillGeo, {
        params: LocationBackfillGeoParamsDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocations)
    public async backfillGeo(p: LocationBackfillGeoParamsDto, sender: Caller) {
        return this.geography.backfillGeo(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.BackfillGeography, {
        params: LocationBackfillGeographyParamsDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createLocations)
    public async backfillGeography(
        p: LocationBackfillGeographyParamsDto,
        sender: Caller
    ) {
        return this.geography.backfillGeography(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.SignalHeatmap, {
        params: LocationSignalHeatmapParamsDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async signalHeatmap(
        p: LocationSignalHeatmapParamsDto,
        sender: Caller
    ) {
        return this.insights.signalHeatmap(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.EventReplay)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async eventReplay(params: unknown, sender: Caller) {
        return this.insights.eventReplay(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.SetAssignment, {
        params: LocationSetAssignmentParamsDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocationsByLocationId)
    public async setAssignment(
        p: LocationSetAssignmentParamsDto,
        sender: Caller
    ) {
        return this.assignments.setAssignment(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.SetAssignments)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocationsByLocationId)
    public async setAssignments(params: unknown, sender: Caller) {
        return this.assignments.setAssignments(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.ConfigureDeviceAssignment)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocationsByLocationId)
    public async configureDeviceAssignment(params: unknown, sender: Caller) {
        return this.assignments.configureDeviceAssignment(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.RemoveAssignment, {
        params: LocationRemoveAssignmentParamsDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateLocations)
    public async removeAssignment(
        p: LocationRemoveAssignmentParamsDto,
        sender: Caller
    ) {
        return this.assignments.removeAssignment(p, sender);
    }

    @RpcMethod(LOCATION_RPC.method.ListAssignments)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async listAssignments(params: unknown, sender: Caller) {
        return this.assignmentReads.listAssignments(params, sender);
    }

    @RpcMethod(LOCATION_RPC.method.ListDeviceAssignmentProfiles)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readLocations)
    public async listDeviceAssignmentProfiles(params: unknown, sender: Caller) {
        return this.assignmentReads.listDeviceAssignmentProfiles(
            params,
            sender
        );
    }
}
