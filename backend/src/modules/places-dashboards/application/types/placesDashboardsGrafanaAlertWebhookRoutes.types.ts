import type {GrafanaAlert} from './placesDashboardsGrafanaAlertWebhook.types';

export interface GrafanaAlertPayload {
    receiver?: string;
    status?: string;
    alerts?: GrafanaAlert[];
}
