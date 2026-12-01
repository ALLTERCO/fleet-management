import * as AlertStates from '../../modules/alerts-notifications/application/utils/alert/states';
import {PlacesDashboardsAlertStates} from '../../modules/places-dashboards/public/ports/placesDashboards.alertStates.port';

/** places-dashboards' alert-states port over alerts-notifications' state rules. */
export class PlacesDashboardsAlertStatesAdapter
    implements PlacesDashboardsAlertStates
{
    public alertNeedsAttention(state: string | undefined): boolean {
        return AlertStates.alertNeedsAttention(state);
    }
}
