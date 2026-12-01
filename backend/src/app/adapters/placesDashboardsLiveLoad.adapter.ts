import {sumLiveLoad} from '../../modules/energy/application/utils/energy/liveLoad.utils';
import {PlacesDashboardsLiveLoad} from '../../modules/places-dashboards/public/ports/placesDashboards.liveLoad.port';

import type {PlacesDashboardsLiveDevice} from '../../modules/places-dashboards/public/types/placesDashboards.liveLoad.types';

/** places-dashboards' live-load port over energy's live load sum. */
export class PlacesDashboardsLiveLoadAdapter
    implements PlacesDashboardsLiveLoad
{
    public sumLiveLoad(devices: readonly PlacesDashboardsLiveDevice[]): number {
        return sumLiveLoad(devices);
    }
}
