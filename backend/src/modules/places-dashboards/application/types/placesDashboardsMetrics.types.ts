/** The counter names the places-dashboards module reports through the observability counters. */
export const PLACES_METRIC = {
    dashboardGrafanaWidgetParseErrors: 'dashboard_grafana_widget_parse_errors',
    dashboardLegacyWidgetParseErrors: 'dashboard_legacy_widget_parse_errors',
    geoCacheParseErrors: 'geo_cache_parse_errors',
    grafanaAlertWebhookErrors: 'grafana_alert_webhook_errors',
    grafanaAlertWebhookRateLimited: 'grafana_alert_webhook_rate_limited',
    grafanaAlertWebhookReceived: 'grafana_alert_webhook_received',
    grafanaAlertWebhookRejected: 'grafana_alert_webhook_rejected',
    grafanaAlertWebhookUnconfigured: 'grafana_alert_webhook_unconfigured',
    grafanaAlertWebhookUnknownOrg: 'grafana_alert_webhook_unknown_org',
    grafanaProxyRequests: 'grafana_proxy_requests'
} as const;
