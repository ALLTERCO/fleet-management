// What the fleet map asks energy about live load; not a Nest token, app fills the slot

import type {PlacesDashboardsLiveDevice} from '../types/placesDashboards.liveLoad.types';

/** The live-load sum places-dashboards forwards to. */
export abstract class PlacesDashboardsLiveLoad {
    /** Gross live active power (W) across the online metered devices. */
    public abstract sumLiveLoad(
        devices: readonly PlacesDashboardsLiveDevice[]
    ): number;
}
