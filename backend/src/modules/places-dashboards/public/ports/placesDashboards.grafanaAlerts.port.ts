// What the Grafana alert webhook hands to alerts-notifications; app fills the slot at boot
import type {GrafanaAlertEvent} from '../types/placesDashboards.grafanaAlerts.types';

/** The Grafana alert intake places-dashboards forwards to. */
export abstract class PlacesDashboardsGrafanaAlerts {
    /** Ingests one Grafana alert for the organization. */
    public abstract reportGrafanaAlert(
        organizationId: string,
        alert: GrafanaAlertEvent
    ): Promise<void>;
}
