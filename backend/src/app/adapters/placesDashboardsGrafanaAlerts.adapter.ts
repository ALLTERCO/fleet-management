import {Injectable} from '@nestjs/common';

import {AlertEngine} from '../../modules/alerts-notifications/application/services/AlertEngine';

import type {PlacesDashboardsGrafanaAlerts} from '../../modules/places-dashboards/public/ports/placesDashboards.grafanaAlerts.port';
import type {GrafanaAlertEvent} from '../../modules/places-dashboards/public/types/placesDashboards.grafanaAlerts.types';

/** places-dashboards' grafana-alerts port over alerts-notifications' alert engine intake. */
@Injectable()
export class PlacesDashboardsGrafanaAlertsAdapter
    implements PlacesDashboardsGrafanaAlerts
{
    public constructor(private readonly engine: AlertEngine) {}

    public reportGrafanaAlert(
        organizationId: string,
        alert: GrafanaAlertEvent
    ): Promise<void> {
        return this.engine.reportGrafanaAlert(organizationId, alert);
    }
}
