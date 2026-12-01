import * as os from 'node:os';
import * as v8 from 'node:v8';

import {tuning} from '../../config/tuning';
import {getSlowBuilds} from '../services/buildTimings';
import {getConnectionMemory} from '../services/connectionMemory';
import {getSlowDeviceCommands} from '../services/deviceCommandTimings';
import {
    getInitFailures,
    getRpcErrors,
    getWsMessageTypes
} from '../services/eventLog';
import {observabilityMetricStore} from '../services/ports/metricStore.slot';
import {activeCount} from '../services/processMetrics';
import {
    getCpuSystemPct,
    getCpuUserPct,
    getEventLoopHistogram,
    getGcStats,
    getHeapTrend,
    getInitDurations,
    getLagMs,
    getLevel,
    getWsClientCount,
    isDbWritesDisabled
} from '../services/samplers';
import {warnGetterFailed} from '../services/topology';
import {
    getStrugglingClients,
    getWsClientHealthStats
} from '../services/wsClientHealth';

import type {RpcMethodStats} from '../types/types';

// The V8 heap ceiling (set by --max-old-space-size) — constant for the process,
// so read it once. heapTotal is only what V8 has grown to so far; this is the cap.
const HEAP_LIMIT_M = Math.round(
    v8.getHeapStatistics().heap_size_limit / 1048576
);

function formatTimings(timings: Iterable<[string, RpcMethodStats]>) {
    const out: Record<
        string,
        {count: number; avgMs: number; maxMs: number; minMs: number}
    > = {};
    for (const [method, stats] of timings) {
        out[method] = {
            count: stats.count,
            avgMs: Math.round(stats.totalMs / stats.count),
            maxMs: Math.round(stats.maxMs),
            minMs:
                stats.minMs === Number.POSITIVE_INFINITY
                    ? 0
                    : Math.round(stats.minMs)
        };
    }
    return out;
}

export function getMetrics() {
    if (getLevel() === 0) return null;
    const store = observabilityMetricStore();

    const mem = process.memoryUsage();

    const moduleSnapshot: Record<
        string,
        Record<string, number | boolean | string>
    > = {};
    for (const [name, reg] of store.modules) {
        try {
            moduleSnapshot[name] = reg.stats();
        } catch (e) {
            warnGetterFailed(name, e);
        }
    }

    const elHistogram = getEventLoopHistogram();
    const elP50 = elHistogram
        ? Math.round(elHistogram.percentile(50) / 1e6)
        : 0;
    const elP95 = elHistogram
        ? Math.round(elHistogram.percentile(95) / 1e6)
        : 0;
    const elP99 = elHistogram
        ? Math.round(elHistogram.percentile(99) / 1e6)
        : 0;
    const elMean = elHistogram ? Math.round(elHistogram.mean / 1e6) : 0;
    const gc = getGcStats();

    const tier1 = {
        level: getLevel(),
        uptimeS: Math.round(process.uptime()),
        eventLoopLagMs: Math.round(getLagMs()),
        eventLoopHistogram: {p50: elP50, p95: elP95, p99: elP99, mean: elMean},
        memory: {
            rssM: Math.round(mem.rss / 1048576),
            heapUsedM: Math.round(mem.heapUsed / 1048576),
            heapTotalM: Math.round(mem.heapTotal / 1048576),
            heapLimitM: HEAP_LIMIT_M,
            externalM: Math.round((mem.external ?? 0) / 1048576),
            arrayBuffersM: Math.round((mem.arrayBuffers ?? 0) / 1048576),
            heapTrend: getHeapTrend()
        },
        cpu: {userPct: getCpuUserPct(), systemPct: getCpuSystemPct()},
        os: {
            freeMemM: Math.round(os.freemem() / 1048576),
            totalMemM: Math.round(os.totalmem() / 1048576),
            loadAvg: os.loadavg().map((v) => Math.round(v * 100) / 100)
        },
        gc: {
            totalPauseMs: Math.round(gc.totalPauseMs),
            pauseCount: gc.pauseCount,
            maxPauseMs: Math.round(gc.maxPauseMs)
        },
        activeHandles: activeCount('_getActiveHandles'),
        wsClients: getWsClientCount(),
        wsClientHealth: getWsClientHealthStats(),
        connectionMemory: getConnectionMemory(),
        modules: moduleSnapshot,
        dbWritesDisabled: isDbWritesDisabled(),
        redisDisabled: tuning.redis.disabled
    };

    if (getLevel() < 2) return tier1;

    const counterSnapshot: Record<string, number> = {
        rpc_success: 0,
        rpc_errors: 0,
        device_inits_succeeded: 0,
        device_inits_failed: 0,
        ...Object.fromEntries(store.counters)
    };
    return {
        ...tier1,
        counters: counterSnapshot,
        gauges: Object.fromEntries(store.gauges),
        labeledCounters: Object.fromEntries(
            Array.from(store.labeledCounters.entries()).map(([key, entry]) => [
                key,
                entry.value
            ])
        ),
        labeledGauges: Object.fromEntries(
            Array.from(store.labeledGauges.entries()).map(([key, entry]) => [
                key,
                entry.value
            ])
        ),
        rpcTimings: formatTimings(store.rpcTimings),
        rpcRequestAvgMs:
            store.rpcRequests.count > 0
                ? store.rpcRequests.totalMs / store.rpcRequests.count
                : null,
        dbTimings: formatTimings(store.dbTimings),
        rpcErrors: [...getRpcErrors()],
        initFailures: [...getInitFailures()],
        wsMessageBreakdown: Object.fromEntries(getWsMessageTypes()),
        initDurations: getInitDurations(),
        slowBuilds: getSlowBuilds(),
        slowDeviceCommands: getSlowDeviceCommands(),
        strugglingClients: getStrugglingClients()
    };
}

// Every history field is read by a historyField() caller in the frontend
// (frontend/src/stores/monitoring.ts extractSnapshot); live-only values stay in
// Health.GetFull, since store.latest is the live snapshot once polling runs.

// Counters the Monitoring history turns into per-minute rates.
const HISTORY_COUNTERS: ReadonlySet<string> = new Set([
    'rpc_errors',
    'rpc_success',
    'device_inits_failed',
    'device_inits_succeeded',
    'events_broadcast'
]);

// Module stats the Monitoring history charts read.
const HISTORY_MODULE_STATS: Record<string, ReadonlySet<string>> = {
    devices: new Set(['total']),
    deviceInit: new Set(['active']),
    statusQueue: new Set(['queueSize', 'pending', 'lastFlushMs']),
    dbPool: new Set(['waiting']),
    waitingRoom: new Set(['pendingDevices']),
    emSync: new Set(['activeSyncs']),
    events: new Set(['listeners', 'broadcastMaxMs', 'serializeMaxMs']),
    registry: new Set(['fileCacheSize', 'dbCacheSize'])
};

function pick<T>(
    source: Record<string, T>,
    keep: ReadonlySet<string>
): Record<string, T> {
    return Object.fromEntries(
        Object.entries(source).filter(([name]) => keep.has(name))
    );
}

function historyModules<T>(
    modules: Record<string, Record<string, T>>
): Record<string, Record<string, T>> {
    const out: Record<string, Record<string, T>> = {};
    for (const [name, keep] of Object.entries(HISTORY_MODULE_STATS)) {
        if (modules[name]) out[name] = pick(modules[name], keep);
    }
    return out;
}

// The chart plots the plain mean of the per-method averages.
function meanAvgMs(timings: Record<string, {avgMs: number}>): number {
    const entries = Object.values(timings);
    if (entries.length === 0) return 0;
    return entries.reduce((sum, e) => sum + e.avgMs, 0) / entries.length;
}

// One history ring entry: only the series the Monitoring charts read.
export function historyPoint(metrics: ReturnType<typeof getMetrics>) {
    if (!metrics) return metrics;
    const point = {
        eventLoopLagMs: metrics.eventLoopLagMs,
        memory: {
            rssM: metrics.memory.rssM,
            heapUsedM: metrics.memory.heapUsedM
        },
        cpu: {userPct: metrics.cpu.userPct},
        activeHandles: metrics.activeHandles,
        wsClients: metrics.wsClients,
        wsClientHealth: metrics.wsClientHealth,
        modules: historyModules(metrics.modules)
    };
    if (!('counters' in metrics)) return point;
    return {
        ...point,
        counters: pick(metrics.counters, HISTORY_COUNTERS),
        rpcAvgMs: meanAvgMs(metrics.rpcTimings),
        rpcRequestAvgMs: metrics.rpcRequestAvgMs,
        dbAvgMs: meanAvgMs(metrics.dbTimings)
    };
}

export function getDebugReport() {
    const metrics = getMetrics();
    return {
        ...metrics,
        rpcErrors: [...getRpcErrors()],
        initFailures: [...getInitFailures()],
        wsMessageBreakdown: Object.fromEntries(getWsMessageTypes()),
        initDurations: getInitDurations(),
        slowBuilds: getSlowBuilds(),
        slowDeviceCommands: getSlowDeviceCommands(),
        timestamp: Date.now()
    };
}
