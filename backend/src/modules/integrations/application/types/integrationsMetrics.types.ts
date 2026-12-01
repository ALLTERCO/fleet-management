/** The counter names the integrations module reports through the observability counters. */
export const INTEGRATIONS_METRIC = {
    deviceGuiRevocationSubscribeErrors:
        'device_gui_revocation_subscribe_errors',
    deviceGuiWsOriginRefusedTotal: 'device_gui_ws_origin_refused_total',
    pluginCommandQueueFull: 'plugin_command_queue_full',
    pluginCommandTimeouts: 'plugin_command_timeouts',
    pluginInitFailuresTotal: 'plugin_init_failures_total',
    pluginWorkerCrashes: 'plugin_worker_crashes',
    pluginWorkerErrors: 'plugin_worker_errors',
    pluginWorkerLimitRejections: 'plugin_worker_limit_rejections'
} as const;
