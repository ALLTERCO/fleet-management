// The places-dashboards classes the app boot resolves from the Nest context or takes in a boot step.

import {
    ASSET_RPC,
    DASHBOARD_RPC,
    FILE_TRANSFER_RPC,
    FLEET_MAP_RPC,
    GRAFANA_RPC,
    LOCATION_RPC,
    MEDIA_RPC
} from '../../modules/places-dashboards/places-dashboards.module';

export {GeoReference} from '../../modules/places-dashboards/application/services/geocoding/geocoding';
export {MediaAssetLibrary} from '../../modules/places-dashboards/application/services/mediaAssetLibrary';
export {UploadCleanup} from '../../modules/places-dashboards/application/services/uploads/uploadCleanup';
export {PlacesDashboardsUploadStagingCleanupWorker as UploadStagingCleanup} from '../../modules/places-dashboards/application/workers/uploads/placesDashboardsUploadStagingCleanup.worker';

/** The RPC namespaces places-dashboards registers at their own place in the boot order. */
export const PLACES_DASHBOARDS_RPC_NAMESPACES = {
    asset: ASSET_RPC.namespace,
    dashboard: DASHBOARD_RPC.namespace,
    fileTransfer: FILE_TRANSFER_RPC.namespace,
    fleetMap: FLEET_MAP_RPC.namespace,
    grafana: GRAFANA_RPC.namespace,
    location: LOCATION_RPC.namespace,
    media: MEDIA_RPC.namespace
} as const;
