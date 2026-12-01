import {Registry} from 'prom-client';

import {COUNTER_DEFS, HISTOGRAM_DEFS} from '../metricNames';

export const registry = new Registry();

// Dashboards scrape a fixed /metrics order; metrics register on import, so import order must not decide it.
export const REGISTRY_METRIC_ORDER: readonly string[] = [
    'fm_up',
    'fm_uptime_seconds',
    'fm_process_start_time_seconds',
    'fm_memory_rss_bytes',
    'fm_memory_heap_used_bytes',
    'fm_memory_heap_total_bytes',
    'fm_memory_external_bytes',
    'fm_memory_array_buffers_bytes',
    'fm_os_free_memory_bytes',
    'fm_os_total_memory_bytes',
    'fm_os_load_1m',
    'fm_os_load_5m',
    'fm_os_load_15m',
    'fm_os_cpus',
    'fm_container_cpu_limit_cores',
    'fm_container_memory_limit_bytes',
    'fm_container_memory_current_bytes',
    'fm_active_handles',
    'fm_active_requests',
    ...Object.values(COUNTER_DEFS).map((def) => def.prometheusName),
    'fm_ws_clients',
    'fm_obs_level',
    'fm_db_writes_disabled',
    'fm_redis_disabled',
    'fm_device_build_duration_seconds',
    'fm_ws_heap_per_connection_bytes',
    'fm_ws_buffered_bytes',
    'fm_ws_struggling_clients',
    'fm_rpc_calls_total',
    'fm_rpc_duration_seconds_total',
    'fm_rpc_duration_max_seconds',
    'fm_rpc_duration_avg_seconds',
    'fm_rpc_duration_p95_seconds',
    'fm_db_calls_total',
    'fm_db_duration_seconds_total',
    'fm_db_duration_max_seconds',
    'fm_db_duration_avg_seconds',
    'fm_authz_rebuild_query_seconds',
    'fm_blu_reconcile_requests_total',
    'fm_blu_reconcile_runs_total',
    'fm_blu_reconcile_duration_seconds',
    'fm_blu_reconcile_active',
    'fm_blu_reconcile_queued',
    'fm_blu_reconcile_capacity_rejections_total',
    'fm_db_call_phase_seconds',
    'fm_db_calls_in_flight',
    'fm_device_ingress_elapsed_seconds',
    'fm_mcp_tool_calls_total',
    'fm_mcp_tool_duration_seconds',
    'fm_mcp_denials_total',
    'fm_mcp_rate_budget_exceeded_total',
    'fm_mcp_approvals_total',
    'fm_device_gui_active_websockets',
    'fm_db_gate_in_use_seconds_total',
    'fm_db_gate_wait_with_room_seconds_total',
    'fm_db_gate_workload_held_seconds_total',
    'fm_db_gate_workload_grants_total',
    'fm_db_pool_connections_opened_total',
    'fm_db_pool_connections_closed_total',
    'fm_db_calls_holding_peak',
    'fm_alert_fire_batch_rows',
    'fm_alert_fire_batch_flush_seconds',
    'fm_alert_fire_batch_flushes_total',
    'fm_alert_fire_batch_split_retries_total',
    'fm_alert_fire_queue_wait_seconds',
    'fm_alert_fire_queue_depth',
    'fm_alert_fire_flushes_in_flight',
    ...Object.values(HISTOGRAM_DEFS).map((def) => def.prometheusName),
    'fm_em_sync_push_delay_seconds'
];

function metricRank(name: string): number {
    const index = REGISTRY_METRIC_ORDER.indexOf(name);
    return index === -1 ? REGISTRY_METRIC_ORDER.length : index;
}

function compareMetricNames(a: string, b: string): number {
    return metricRank(a) - metricRank(b) || a.localeCompare(b);
}

// Same text as registry.metrics(), in REGISTRY_METRIC_ORDER; unlisted metrics follow by name.
export async function renderRegistryMetrics(): Promise<string> {
    const names = registry
        .getMetricsAsArray()
        .map((metric) => metric.name)
        .sort(compareMetricNames);
    const blocks = await Promise.all(
        names.map((name) => registry.getSingleMetricAsString(name))
    );
    return `${blocks.join('\n\n')}\n`;
}
