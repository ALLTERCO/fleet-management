import {observabilityMetricStore} from './ports/metricStore.slot';
import {observabilityTimings} from './ports/timings.slot';
import {mirrorLabeledCounter, mirrorLabeledGauge} from './processMetrics';

import type {RpcMethodStats} from '../types/types';
import type {ObservabilityTimings} from './observabilityTimings.service';

export type {
    RpcCompletion,
    SlowRpcEntry,
    SlowRpcQuery
} from './observabilityTimings.service';

type Api = ObservabilityTimings;

function emitPerMethod(...args: Parameters<Api['emitPerMethod']>): void {
    observabilityTimings().emitPerMethod(...args);
}

export function recordRpcTiming(
    ...args: Parameters<Api['recordRpcTiming']>
): void {
    observabilityTimings().recordRpcTiming(...args);
}

export function recordDbTiming(
    ...args: Parameters<Api['recordDbTiming']>
): void {
    observabilityTimings().recordDbTiming(...args);
}

export function noteRpcCompletion(
    ...args: Parameters<Api['noteRpcCompletion']>
): void {
    observabilityTimings().noteRpcCompletion(...args);
}

export function getSlowRpcs(
    ...args: Parameters<Api['getSlowRpcs']>
): ReturnType<Api['getSlowRpcs']> {
    return observabilityTimings().getSlowRpcs(...args);
}

export function getRpcMethodP95(
    ...args: Parameters<Api['getRpcMethodP95']>
): number {
    return observabilityTimings().getRpcMethodP95(...args);
}

export function resetSlowRpc(...args: Parameters<Api['resetSlowRpc']>): void {
    observabilityTimings().resetSlowRpc(...args);
}

function avgMs(s: RpcMethodStats): number {
    return s.count > 0 ? Math.round(s.totalMs / s.count) : 0;
}

mirrorLabeledCounter('fm_rpc_calls_total', 'Total RPC calls per method', (c) =>
    emitPerMethod(
        observabilityMetricStore().rpcTimings,
        'fm_rpc_calls_total',
        (method, s) => c.inc({method}, s.count)
    )
);
mirrorLabeledCounter(
    'fm_rpc_duration_seconds_total',
    'Total RPC duration per method in seconds',
    (c) =>
        emitPerMethod(
            observabilityMetricStore().rpcTimings,
            'fm_rpc_duration_seconds_total',
            (method, s) => c.inc({method}, s.totalMs / 1000)
        )
);
mirrorLabeledGauge(
    'fm_rpc_duration_max_seconds',
    'Maximum RPC duration per method in seconds',
    (g) =>
        emitPerMethod(
            observabilityMetricStore().rpcTimings,
            'fm_rpc_duration_max_seconds',
            (method, s) => g.set({method}, s.maxMs / 1000)
        )
);
mirrorLabeledGauge(
    'fm_rpc_duration_avg_seconds',
    'Average RPC duration per method in seconds',
    (g) =>
        emitPerMethod(
            observabilityMetricStore().rpcTimings,
            'fm_rpc_duration_avg_seconds',
            (method, s) => g.set({method}, avgMs(s) / 1000)
        )
);
mirrorLabeledGauge(
    'fm_rpc_duration_p95_seconds',
    'Rolling P95 RPC duration per method in seconds',
    (g) =>
        emitPerMethod(
            observabilityMetricStore().rpcTimings,
            'fm_rpc_duration_p95_seconds',
            (method) => g.set({method}, getRpcMethodP95(method) / 1000)
        )
);
mirrorLabeledCounter('fm_db_calls_total', 'Total DB calls per query', (c) =>
    emitPerMethod(
        observabilityMetricStore().dbTimings,
        'fm_db_calls_total',
        (method, s) => c.inc({method}, s.count)
    )
);
mirrorLabeledCounter(
    'fm_db_duration_seconds_total',
    'Total DB duration per query in seconds',
    (c) =>
        emitPerMethod(
            observabilityMetricStore().dbTimings,
            'fm_db_duration_seconds_total',
            (method, s) => c.inc({method}, s.totalMs / 1000)
        )
);
mirrorLabeledGauge(
    'fm_db_duration_max_seconds',
    'Maximum DB duration per query in seconds',
    (g) =>
        emitPerMethod(
            observabilityMetricStore().dbTimings,
            'fm_db_duration_max_seconds',
            (method, s) => g.set({method}, s.maxMs / 1000)
        )
);
mirrorLabeledGauge(
    'fm_db_duration_avg_seconds',
    'Average DB duration per query in seconds',
    (g) =>
        emitPerMethod(
            observabilityMetricStore().dbTimings,
            'fm_db_duration_avg_seconds',
            (method, s) => g.set({method}, avgMs(s) / 1000)
        )
);
