// Own alert event shape for the grafana-alerts port, matching what the alert engine takes

/** One Grafana alert, normalized for the alert engine. */
export interface GrafanaAlertEvent {
    status: 'firing' | 'resolved';
    fingerprint: string;
    alertName: string;
    summary: string;
    labels: Record<string, string>;
    annotations: Record<string, string>;
}
