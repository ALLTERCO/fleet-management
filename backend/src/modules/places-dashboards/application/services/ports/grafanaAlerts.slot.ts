// The slot behind places-dashboards' grafana-alerts port; app wiring fills it before boot.
import type {PlacesDashboardsGrafanaAlerts} from '../../../public/ports/placesDashboards.grafanaAlerts.port';
import type {GrafanaAlertEvent} from '../../../public/types/placesDashboards.grafanaAlerts.types';

// One slot, filled by app wiring before boot.
const slot: {grafanaAlerts?: PlacesDashboardsGrafanaAlerts} = {};

export function setPlacesDashboardsGrafanaAlerts(
    grafanaAlerts: PlacesDashboardsGrafanaAlerts | undefined
): void {
    slot.grafanaAlerts = grafanaAlerts;
}

/** Ingests one Grafana alert; rejects while unset (the webhook logs it and still answers 204). */
export function reportGrafanaAlert(
    organizationId: string,
    alert: GrafanaAlertEvent
): Promise<void> {
    return slot.grafanaAlerts
        ? slot.grafanaAlerts.reportGrafanaAlert(organizationId, alert)
        : Promise.reject(
              new Error('Places-dashboards grafana alerts port is not wired')
          );
}
