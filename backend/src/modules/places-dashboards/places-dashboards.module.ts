import {DevicesModule} from '@modules/devices/devices.module';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {Module} from '@nestjs/common';
import {RegistryModule} from '@platform/rpc/rpc-core.module';

import {PlacesDashboardsFileTransferPermission} from './api/permissions/placesDashboardsFileTransfer.permission';
import {PlacesDashboardsAssetRpc} from './api/rpc/placesDashboardsAsset.rpc';
import {PlacesDashboardsDashboardRpc} from './api/rpc/placesDashboardsDashboard.rpc';
import {PlacesDashboardsFileTransferRpc} from './api/rpc/placesDashboardsFileTransfer.rpc';
import {PlacesDashboardsFleetMapRpc} from './api/rpc/placesDashboardsFleetMap.rpc';
import {PlacesDashboardsGrafanaRpc} from './api/rpc/placesDashboardsGrafana.rpc';
import {PlacesDashboardsLocationRpc} from './api/rpc/placesDashboardsLocation.rpc';
import {PlacesDashboardsMediaRpc} from './api/rpc/placesDashboardsMedia.rpc';
import {AssetLibrary} from './application/services/asset/assetLibrary';
import {AssetStorage} from './application/services/asset/assetStorage';
import {AssetTransfer} from './application/services/asset/assetTransfer';
import {AssetUpload} from './application/services/asset/assetUpload';
import {ImageMigration} from './application/services/asset/imageMigration';
import {PlacesDashboardsDashboardAccessService} from './application/services/dashboard/placesDashboardsDashboardAccess.service';
import {PlacesDashboardsDashboardActivityService} from './application/services/dashboard/placesDashboardsDashboardActivity.service';
import {PlacesDashboardsDashboardCatalogService} from './application/services/dashboard/placesDashboardsDashboardCatalog.service';
import {PlacesDashboardsDashboardItemsService} from './application/services/dashboard/placesDashboardsDashboardItems.service';
import {PlacesDashboardsDashboardPinsService} from './application/services/dashboard/placesDashboardsDashboardPins.service';
import {PlacesDashboardsDashboardSettingsService} from './application/services/dashboard/placesDashboardsDashboardSettings.service';
import {PlacesDashboardsDashboardTemplatesService} from './application/services/dashboard/placesDashboardsDashboardTemplates.service';
import {PlacesDashboardsDashboardTransferService} from './application/services/dashboard/placesDashboardsDashboardTransfer.service';
import {PlacesDashboardsDashboardWidgetsService} from './application/services/dashboard/placesDashboardsDashboardWidgets.service';
import {DashboardGrafanaCodec} from './application/services/dashboardGrafanaCodec';
import {DashboardItemLegacyMap} from './application/services/dashboardItemLegacyMap';
import {DashboardRegistry} from './application/services/dashboardRegistry';
import {Frontend} from './application/services/Frontend';
import {FleetMapSnapshots} from './application/services/fleetMap/fleetMapSnapshots';
import {FloorPlanUpload} from './application/services/floorPlanUpload';
import {GeoReference} from './application/services/geocoding/geocoding';
import {GeocodingCache} from './application/services/geocoding/geocodingCache';
import {Logger} from './application/services/geocoding/logger';
import {NominatimClient} from './application/services/geocoding/nominatimClient';
import {PlaceSearch} from './application/services/geocoding/placeSearch';
import {ReverseGeocoder} from './application/services/geocoding/reverseGeocoder';
import {GrafanaConfig} from './application/services/grafana/grafanaConfig';
import {GeoBackfill} from './application/services/location/geoBackfill';
import {GeographyAncestors} from './application/services/location/geographyAncestors';
import {PlacesDashboardsLocationAccessService} from './application/services/location/placesDashboardsLocationAccess.service';
import {PlacesDashboardsLocationAssignmentReadsService} from './application/services/location/placesDashboardsLocationAssignmentReads.service';
import {PlacesDashboardsLocationAssignmentsService} from './application/services/location/placesDashboardsLocationAssignments.service';
import {PlacesDashboardsLocationCatalogService} from './application/services/location/placesDashboardsLocationCatalog.service';
import {PlacesDashboardsLocationGeographyService} from './application/services/location/placesDashboardsLocationGeography.service';
import {PlacesDashboardsLocationInsightsService} from './application/services/location/placesDashboardsLocationInsights.service';
import {PlacesDashboardsLocationRemovalService} from './application/services/location/placesDashboardsLocationRemoval.service';
import {PlacesDashboardsLocationRowsService} from './application/services/location/placesDashboardsLocationRows.service';
import {PlacesDashboardsLocationSubjectsService} from './application/services/location/placesDashboardsLocationSubjects.service';
import {PlacesDashboardsLocationWritesService} from './application/services/location/placesDashboardsLocationWrites.service';
import {PlacesDashboardsMediaDeviceService} from './application/services/media/placesDashboardsMediaDevice.service';
import {PlacesDashboardsMediaImagesService} from './application/services/media/placesDashboardsMediaImages.service';
import {MediaAssetLibrary} from './application/services/mediaAssetLibrary';
import {PlacesDashboardsDeviceEventsService} from './application/services/placesDashboardsDeviceEvents.service';
import {FileTransfer} from './application/services/uploads/fileTransfer';
import {FileTransferReader} from './application/services/uploads/fileTransferReader';
import {ProfilePicturePath} from './application/services/uploads/profilePicturePath';
import {ProfilePictureUser} from './application/services/uploads/profilePictureUser';
import {UploadCleanup} from './application/services/uploads/uploadCleanup';
import {UploadQuota} from './application/services/uploads/uploadQuota';
import {PlacesDashboardsUploadStagingCleanupWorker} from './application/workers/uploads/placesDashboardsUploadStagingCleanup.worker';
import {PlacesDashboardsFacade} from './public/facade/placesDashboards.facade';
import {PlacesDashboardsFrontendFacade} from './public/facade/placesDashboards.frontend.facade';
import {PlacesDashboardsPathsFacade} from './public/facade/placesDashboards.paths.facade';

export {
    ASSET_RPC,
    DASHBOARD_RPC,
    FILE_TRANSFER_RPC,
    FLEET_MAP_RPC,
    GRAFANA_RPC,
    LOCATION_RPC,
    MEDIA_RPC
} from './api/dto/placesDashboardsRpc.dto';
export {setPlacesDashboardsAlertStates} from './application/services/ports/alertStates.slot';
export {setPlacesDashboardsEmailAssets} from './application/services/ports/emailAssets.slot';
export {setPlacesDashboardsExportOwnership} from './application/services/ports/exportOwnership.slot';
export {setPlacesDashboardsGrafanaAlerts} from './application/services/ports/grafanaAlerts.slot';
export {setPlacesDashboardsLiveLoad} from './application/services/ports/liveLoad.slot';
export {setPlacesDashboardsOrganizationActivity} from './application/services/ports/organizationActivity.slot';
export {setPlacesDashboardsPvRefs} from './application/services/ports/pvRefs.slot';
export {PlacesDashboardsAlertStates} from './public/ports/placesDashboards.alertStates.port';
export {PlacesDashboardsEmailAssets} from './public/ports/placesDashboards.emailAssets.port';
export {PlacesDashboardsExportOwnership} from './public/ports/placesDashboards.exportOwnership.port';
export {PlacesDashboardsGrafanaAlerts} from './public/ports/placesDashboards.grafanaAlerts.port';
export {PlacesDashboardsLiveLoad} from './public/ports/placesDashboards.liveLoad.port';
export {PlacesDashboardsOrganizationActivity} from './public/ports/placesDashboards.organizationActivity.port';
export {PlacesDashboardsPvRefs} from './public/ports/placesDashboards.pvRefs.port';

@Module({
    imports: [DevicesModule, IdentityAccessModule, RegistryModule],
    providers: [
        DevicesRegistryFacade,
        PlacesDashboardsFacade,
        PlacesDashboardsPathsFacade,
        PlacesDashboardsFrontendFacade,
        DevicesEventsFacade,
        DevicesReportReadFacade,
        DevicesReadsFacade,
        PlacesDashboardsDeviceEventsService,
        PlacesDashboardsUploadStagingCleanupWorker,
        GeoReference,
        NominatimClient,
        GeocodingCache,
        ReverseGeocoder,
        PlaceSearch,
        GeoBackfill,
        GeographyAncestors,
        PlacesDashboardsLocationAccessService,
        PlacesDashboardsLocationAssignmentReadsService,
        PlacesDashboardsLocationAssignmentsService,
        PlacesDashboardsLocationCatalogService,
        PlacesDashboardsLocationGeographyService,
        PlacesDashboardsLocationInsightsService,
        PlacesDashboardsLocationRemovalService,
        PlacesDashboardsLocationRowsService,
        PlacesDashboardsLocationSubjectsService,
        PlacesDashboardsLocationWritesService,
        PlacesDashboardsLocationRpc,
        AssetStorage,
        AssetUpload,
        AssetTransfer,
        FloorPlanUpload,
        ImageMigration,
        AssetLibrary,
        PlacesDashboardsAssetRpc,
        FleetMapSnapshots,
        PlacesDashboardsFleetMapRpc,
        DashboardGrafanaCodec,
        DashboardItemLegacyMap,
        Frontend,
        Logger,
        DashboardRegistry,
        PlacesDashboardsDashboardAccessService,
        PlacesDashboardsDashboardActivityService,
        PlacesDashboardsDashboardCatalogService,
        PlacesDashboardsDashboardItemsService,
        PlacesDashboardsDashboardPinsService,
        PlacesDashboardsDashboardSettingsService,
        PlacesDashboardsDashboardTemplatesService,
        PlacesDashboardsDashboardTransferService,
        PlacesDashboardsDashboardWidgetsService,
        PlacesDashboardsDashboardRpc,
        MediaAssetLibrary,
        ProfilePicturePath,
        ProfilePictureUser,
        UploadCleanup,
        UploadQuota,
        FileTransfer,
        PlacesDashboardsMediaImagesService,
        PlacesDashboardsMediaDeviceService,
        PlacesDashboardsMediaRpc,
        FileTransferReader,
        PlacesDashboardsFileTransferPermission,
        PlacesDashboardsFileTransferRpc,
        GrafanaConfig,
        PlacesDashboardsGrafanaRpc
    ],
    exports: [
        PlacesDashboardsFacade,
        PlacesDashboardsPathsFacade,
        PlacesDashboardsFrontendFacade,
        DashboardRegistry,
        GeoReference,
        Frontend,
        MediaAssetLibrary,
        FileTransfer,
        ProfilePictureUser,
        AssetUpload,
        FloorPlanUpload
    ]
})
export class PlacesDashboardsModule {}
