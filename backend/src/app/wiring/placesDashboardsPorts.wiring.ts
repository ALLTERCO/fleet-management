// Fills places-dashboards' function ports with the upper modules' code; app
// calls it once before boot.
import {
    setPlacesDashboardsAlertStates,
    setPlacesDashboardsEmailAssets,
    setPlacesDashboardsExportOwnership,
    setPlacesDashboardsLiveLoad,
    setPlacesDashboardsOrganizationActivity,
    setPlacesDashboardsPvRefs
} from '../../modules/places-dashboards/places-dashboards.module';
import {PlacesDashboardsAlertStatesAdapter} from '../adapters/placesDashboardsAlertStates.adapter';
import {PlacesDashboardsEmailAssetsAdapter} from '../adapters/placesDashboardsEmailAssets.adapter';
import {PlacesDashboardsExportOwnershipAdapter} from '../adapters/placesDashboardsExportOwnership.adapter';
import {PlacesDashboardsLiveLoadAdapter} from '../adapters/placesDashboardsLiveLoad.adapter';
import {PlacesDashboardsOrganizationActivityAdapter} from '../adapters/placesDashboardsOrganizationActivity.adapter';
import {PlacesDashboardsPvRefsAdapter} from '../adapters/placesDashboardsPvRefs.adapter';

/** Fills places-dashboards' ports; call once, before boot. */
export function wirePlacesDashboardsPorts(): void {
    setPlacesDashboardsEmailAssets(new PlacesDashboardsEmailAssetsAdapter());
    setPlacesDashboardsOrganizationActivity(
        new PlacesDashboardsOrganizationActivityAdapter()
    );
    setPlacesDashboardsAlertStates(new PlacesDashboardsAlertStatesAdapter());
    setPlacesDashboardsLiveLoad(new PlacesDashboardsLiveLoadAdapter());
    setPlacesDashboardsPvRefs(new PlacesDashboardsPvRefsAdapter());
    setPlacesDashboardsExportOwnership(
        new PlacesDashboardsExportOwnershipAdapter()
    );
}
