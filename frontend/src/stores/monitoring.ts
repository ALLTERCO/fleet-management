import {defineStore} from 'pinia';
import {computed, ref} from 'vue';

import {formatRpcError, toastRpcError} from '@/helpers/domainErrors';
import {
    DB_AVG_CRITICAL_MS,
    DB_AVG_WARN_MS,
    DB_POOL_WAITING_CRITICAL,
    DB_POOL_WAITING_WARN,
    RPC_AVG_CRITICAL_MS,
    RPC_AVG_WARN_MS,
    RPC_ERR_RATE_CRITICAL_PCT,
    RPC_ERR_RATE_WARN_PCT
} from '@/helpers/monitoring-thresholds';
import {browserResources} from '@/tools/browserResources';
import {isDebugEnabled, setDebug} from '@/tools/debug';
import {
    counterFailurePercentagesBetween,
    counterRatesBetween,
    type FailurePercentages,
    fetchBackendMetrics,
    getCounterFailurePercentages,
    getCounterRates,
    getObsLevel,
    getPendingRpcCount,
    getRpcTimings,
    getWsMessagesPerSec,
    getWsTelemetry,
    isWsTelemetryEnabled,
    type ObsLevel,
    type RpcTimingEntry,
    setObsLevel,
    setWsTelemetry
} from '@/tools/observability';
import {sendRPC} from '@/tools/websocket';

import {createStaleGuard} from './staleGuard';
import {useToastStore} from './toast';

import type {SystemBrowserResourcesResponse} from '@api/system';

export type FlowStatus = 'healthy' | 'warning' | 'critical' | 'unknown';

export interface MetricSnapshot {
    ts: number;
    eventLoopLagMs: number;
    rssM: number;
    heapUsedM: number;
    heapTotalM: number;
    heapLimitM: number;
    heapTrend: string;
    wsClients: number;
    // Module gauges
    devicesTotal: number | null;
    initActive: number | null;
    initQueued: number | null;
    initOldestHeldMs: number | null;
    initOldestQueuedMs: number | null;
    initReclaimedTotal: number | null;
    buildSlowCount: number | null;
    buildSlowestMs: number | null;
    statusQueueSize: number | null;
    statusFlushing: boolean | null;
    dbPoolTotal: number | null;
    dbPoolIdle: number | null;
    dbPoolWaiting: number | null;
    dbRuntimeStatus: string;
    dbRuntimeStatusCode: number;
    dbRuntimeCheckedAt: string;
    dbRuntimeCheckAgeSec: number;
    dbRuntimeLastSuccessfulAt: string;
    dbRuntimeLastSuccessfulAgeSec: number;
    dbRuntimePostgresVersion: string;
    dbRuntimePostgresMajor: number;
    dbRuntimeTimescaleVersion: string;
    dbRuntimeExpectedTimescaleImage: string;
    dbRuntimeExpectedTimescaleVersion: string;
    dbRuntimeError: string;
    auditQueueLength: number | null;
    // Service gauges
    waitingRoomPending: number | null;
    emQueueSize: number | null;
    emActiveSyncs: number | null;
    emMaxConcurrent: number | null;
    emSlotLimit: number | null;
    emSyncOldestHeldMs: number | null;
    emSyncStuck: number | null;
    emSyncStreamDepth: number;
    emSyncStreamOldestAgeMs: number;
    emSyncStreamPending: number;
    emSyncRowsWrittenPerMin: number;
    emSyncLastWriteRows: number;
    emSyncLastWriteMs: number;
    emSyncLastWriteRowsPerSec: number;
    emSyncLastRpcFetchMs: number;
    emSyncLastRpcRecords: number;
    emSyncLastPassBlocks: number;
    emSyncLastPassMs: number;
    emSyncWorstChannelLagSec: number | null;
    emSyncLaggedChannels: number | null;
    emSyncWorstLagDeviceId: string;
    emSyncWorstLagChannel: number | null;
    pluginsLoaded: number | null;
    pluginWorkers: number | null;
    eventsListeners: number | null;
    // False when the events module sent no valid count (unknown, not zero).
    eventsReported: boolean;
    eventsTypes: number | null;
    eventsBroadcastRate: number;
    commanderComponents: number | null;
    mdnsRunning: number | null;
    firmwareRunning: number | null;
    registryCacheSize: number | null;
    // System metrics
    cpuUserPct: number;
    cpuSystemPct: number;
    osFreeMemM: number;
    osTotalMemM: number;
    osLoadAvg1: number;
    osLoadAvg5: number;
    osLoadAvg15: number;
    eventLoopP50: number;
    eventLoopP95: number;
    eventLoopP99: number;
    gcTotalPauseMs: number;
    gcPauseCount: number;
    gcMaxPauseMs: number;
    externalM: number;
    arrayBuffersM: number;
    activeHandles: number;
    // Bottleneck isolation gauges
    lastFlushMs: number | null;
    lastFlushBatchSize: number | null;
    statusCacheEntries: number | null;
    broadcastMaxMs: number | null;
    serializeMaxMs: number | null;
    wsMaxBufferedKB: number;
    // Live count; null = the backend did not send it (unknown, not healthy).
    wsCurrentStrugglingClients: number | null;
    // null = not recorded (server level below 2) or not sent.
    wsRetainedIncidents: number | null;
    wsRetainedOldestTs: number | null;
    wsRetainedNewestTs: number | null;
    wsWorstBufferedKB: number;
    // Tier 2+ (0 when unavailable)
    rpcSuccessRate: number;
    rpcErrorRate: number;
    rpcFailurePct: number | null;
    initFailurePct: number | null;
    // Request-only mean from the backend; null = no requests yet (unknown).
    rpcAvgMs: number | null;
    dbAvgMs: number;
    initFailureRate: number;
    statusMsgRate: number;
}

const HISTORY_SIZE = 720;
// One merged point per 10 s of the server's hour; keeps the reply under 1 MB.
const HISTORY_POINTS = 360;

function ringPush<T>(arr: T[], entry: {item: T; max: number}) {
    if (arr.length >= entry.max) arr.shift();
    arr.push(entry.item);
}

function worstStatus(...statuses: FlowStatus[]): FlowStatus {
    if (statuses.includes('critical')) return 'critical';
    if (statuses.includes('warning')) return 'warning';
    if (statuses.includes('unknown')) return 'unknown';
    return 'healthy';
}

function computeAvgMs(timings: any): number {
    if (!timings) return 0;
    const entries = Object.values(timings) as any[];
    if (entries.length === 0) return 0;
    // A timing entry from an older or partial backend shape may lack avgMs;
    // treat it as 0 so one gap can't poison the whole average to NaN.
    return Math.round(
        entries.reduce(
            (s: number, e: any) =>
                s + (Number.isFinite(e?.avgMs) ? e.avgMs : 0),
            0
        ) / entries.length
    );
}

interface LabeledMetricEntry {
    labels: Record<string, string>;
    value: number;
}

function labeledMetricEntries(
    metrics: any,
    bucket: 'labeledCounters' | 'labeledGauges',
    name: string
): LabeledMetricEntry[] {
    const source = metrics?.[bucket] ?? {};
    const entries: LabeledMetricEntry[] = [];
    for (const [key, rawValue] of Object.entries(source)) {
        let parsed: {name?: unknown; labels?: unknown};
        try {
            parsed = JSON.parse(key);
        } catch {
            continue;
        }
        if (parsed.name !== name || !parsed.labels) continue;
        const value = Number(rawValue);
        if (!Number.isFinite(value)) continue;
        entries.push({
            labels: parsed.labels as Record<string, string>,
            value
        });
    }
    return entries;
}

function labeledGaugeValue(
    metrics: any,
    name: string,
    labels: Record<string, string>
): number {
    return (
        labeledMetricEntries(metrics, 'labeledGauges', name).find((entry) =>
            Object.entries(labels).every(
                ([key, value]) => entry.labels[key] === value
            )
        )?.value ?? 0
    );
}

function numericReading(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function extractSnapshot(
    metrics: any,
    rates: Record<string, number>,
    ts = Date.now(),
    percentages: FailurePercentages = {
        rpcFailurePct: null,
        initFailurePct: null
    }
): MetricSnapshot {
    const modules = metrics?.modules ?? {};
    const di = modules.deviceInit ?? {};
    const sq = modules.statusQueue ?? {};
    const pool = modules.dbPool ?? {};
    const dbRuntime = modules.dbRuntime ?? {};
    const audit = modules.audit ?? {};
    const devices = modules.devices ?? {};
    const waitingRoom = modules.waitingRoom ?? {};
    const emSync = modules.emSync ?? {};
    const plugins = modules.plugins ?? {};
    const pluginWorkersM = modules.pluginWorkers ?? {};
    const events = modules.events ?? {};
    const commander = modules.commander ?? {};
    const mdnsM = modules.mdns ?? {};
    const firmware = modules.firmwareScheduler ?? {};
    const registry = modules.registry ?? {};
    const gauges = metrics?.gauges ?? {};
    // Request-only mean; absent below level 2, which reads as unknown.
    const rpcAvgMs = Number.isFinite(metrics?.rpcRequestAvgMs)
        ? Math.round(metrics.rpcRequestAvgMs)
        : null;
    const dbAvgMs = Number.isFinite(metrics?.dbAvgMs)
        ? Math.round(metrics.dbAvgMs)
        : computeAvgMs(metrics?.dbTimings);

    return {
        ts,
        eventLoopLagMs: metrics?.eventLoopLagMs ?? 0,
        rssM: metrics?.memory?.rssM ?? 0,
        heapUsedM: metrics?.memory?.heapUsedM ?? 0,
        heapTotalM: metrics?.memory?.heapTotalM ?? 0,
        heapLimitM: metrics?.memory?.heapLimitM ?? 0,
        heapTrend: metrics?.memory?.heapTrend ?? 'stable',
        externalM: metrics?.memory?.externalM ?? 0,
        arrayBuffersM: metrics?.memory?.arrayBuffersM ?? 0,
        wsClients: metrics?.wsClients ?? 0,
        cpuUserPct: metrics?.cpu?.userPct ?? 0,
        cpuSystemPct: metrics?.cpu?.systemPct ?? 0,
        osFreeMemM: metrics?.os?.freeMemM ?? 0,
        osTotalMemM: metrics?.os?.totalMemM ?? 0,
        osLoadAvg1: metrics?.os?.loadAvg?.[0] ?? 0,
        osLoadAvg5: metrics?.os?.loadAvg?.[1] ?? 0,
        osLoadAvg15: metrics?.os?.loadAvg?.[2] ?? 0,
        eventLoopP50: metrics?.eventLoopHistogram?.p50 ?? 0,
        eventLoopP95: metrics?.eventLoopHistogram?.p95 ?? 0,
        eventLoopP99: metrics?.eventLoopHistogram?.p99 ?? 0,
        gcTotalPauseMs: metrics?.gc?.totalPauseMs ?? 0,
        gcPauseCount: metrics?.gc?.pauseCount ?? 0,
        gcMaxPauseMs: metrics?.gc?.maxPauseMs ?? 0,
        activeHandles: metrics?.activeHandles ?? 0,
        devicesTotal: numericReading(devices.total),
        initActive: numericReading(di.active),
        initQueued: numericReading(di.queued),
        initOldestHeldMs: numericReading(di.oldestHeldMs),
        initOldestQueuedMs: numericReading(di.oldestQueuedMs),
        initReclaimedTotal: numericReading(di.reclaimedTotal),
        buildSlowCount: numericReading(di.slowBuilds),
        buildSlowestMs: numericReading(di.slowestBuildMs),
        statusQueueSize: numericReading(sq.queueSize ?? sq.pending),
        statusFlushing: typeof sq.flushing === 'boolean' ? sq.flushing : null,
        dbPoolTotal: numericReading(pool.total),
        dbPoolIdle: numericReading(pool.idle),
        dbPoolWaiting: numericReading(pool.waiting),
        dbRuntimeStatus: dbRuntime.status ?? 'unknown',
        dbRuntimeStatusCode: dbRuntime.statusCode ?? 0,
        dbRuntimeCheckedAt: dbRuntime.checkedAt ?? '',
        dbRuntimeCheckAgeSec: dbRuntime.checkAgeSeconds ?? -1,
        dbRuntimeLastSuccessfulAt: dbRuntime.lastSuccessfulAt ?? '',
        dbRuntimeLastSuccessfulAgeSec: dbRuntime.lastSuccessfulAgeSeconds ?? -1,
        dbRuntimePostgresVersion: dbRuntime.postgresVersion ?? '',
        dbRuntimePostgresMajor: dbRuntime.postgresMajor ?? -1,
        dbRuntimeTimescaleVersion: dbRuntime.timescaleVersion ?? '',
        dbRuntimeExpectedTimescaleImage: dbRuntime.expectedTimescaleImage ?? '',
        dbRuntimeExpectedTimescaleVersion:
            dbRuntime.expectedTimescaleVersion ?? '',
        dbRuntimeError: dbRuntime.error ?? '',
        auditQueueLength: numericReading(audit.queueLength),
        waitingRoomPending: numericReading(waitingRoom.pendingDevices),
        emQueueSize: numericReading(emSync.queueSize),
        emActiveSyncs: numericReading(emSync.activeSyncs),
        emMaxConcurrent: numericReading(emSync.maxConcurrent),
        emSlotLimit: numericReading(emSync.slotLimit),
        emSyncOldestHeldMs: numericReading(emSync.oldestHeldMs),
        emSyncStuck: numericReading(emSync.stuck),
        emSyncStreamDepth: labeledGaugeValue(metrics, 'stream_length', {
            stream: 'em-sync-buffer'
        }),
        emSyncStreamOldestAgeMs: labeledGaugeValue(
            metrics,
            'stream_oldest_age_ms',
            {stream: 'em-sync-buffer'}
        ),
        emSyncStreamPending: labeledGaugeValue(
            metrics,
            'stream_pending_entries',
            {stream: 'em-sync-buffer'}
        ),
        emSyncRowsWrittenPerMin: rates.em_sync_buffer_rows_written ?? 0,
        emSyncLastWriteRows: gauges.em_sync_last_write_rows ?? 0,
        emSyncLastWriteMs: gauges.em_sync_last_write_ms ?? 0,
        emSyncLastWriteRowsPerSec: gauges.em_sync_last_write_rows_per_sec ?? 0,
        emSyncLastRpcFetchMs: gauges.em_sync_last_rpc_fetch_ms ?? 0,
        emSyncLastRpcRecords: gauges.em_sync_last_rpc_records ?? 0,
        emSyncLastPassBlocks: gauges.em_sync_last_pass_blocks ?? 0,
        emSyncLastPassMs: gauges.em_sync_last_pass_ms ?? 0,
        emSyncWorstChannelLagSec: numericReading(
            emSync.worstChannelLagSeconds ??
                gauges.em_sync_worst_channel_lag_seconds
        ),
        emSyncLaggedChannels: numericReading(
            emSync.laggedChannels ?? gauges.em_sync_lagged_channels
        ),
        emSyncWorstLagDeviceId: emSync.worstLagDeviceId ?? '',
        emSyncWorstLagChannel: numericReading(emSync.worstLagChannel),
        pluginsLoaded: numericReading(plugins.loadedPlugins),
        pluginWorkers: numericReading(pluginWorkersM.activeWorkers),
        eventsListeners: numericReading(events.listeners),
        eventsReported:
            typeof events.listeners === 'number' &&
            Number.isFinite(events.listeners) &&
            events.listeners >= 0,
        eventsTypes: numericReading(events.eventTypes),
        eventsBroadcastRate: rates.events_broadcast ?? 0,
        commanderComponents: numericReading(commander.registered),
        mdnsRunning: numericReading(mdnsM.running),
        firmwareRunning: numericReading(firmware.running),
        registryCacheSize:
            registry.fileCacheSize == null || registry.dbCacheSize == null
                ? null
                : numericReading(registry.fileCacheSize + registry.dbCacheSize),
        lastFlushMs: numericReading(sq.lastFlushMs),
        lastFlushBatchSize: numericReading(sq.lastFlushBatchSize),
        statusCacheEntries: numericReading(sq.statusCacheEntries),
        broadcastMaxMs: numericReading(events.broadcastMaxMs),
        serializeMaxMs: numericReading(events.serializeMaxMs),
        wsMaxBufferedKB: metrics?.gauges?.ws_max_buffered_kb ?? 0,
        wsCurrentStrugglingClients:
            metrics?.wsClientHealth?.currentStrugglingClients ?? null,
        wsRetainedIncidents: metrics?.wsClientHealth?.retainedIncidents ?? null,
        wsRetainedOldestTs: metrics?.wsClientHealth?.retainedOldestTs ?? null,
        wsRetainedNewestTs: metrics?.wsClientHealth?.retainedNewestTs ?? null,
        wsWorstBufferedKB: Math.round(
            (metrics?.wsClientHealth?.worstBufferedBytes ?? 0) / 1024
        ),
        rpcSuccessRate: rates.rpc_success ?? 0,
        rpcErrorRate: rates.rpc_errors ?? 0,
        ...percentages,
        rpcAvgMs,
        dbAvgMs,
        initFailureRate: rates.device_inits_failed ?? 0,
        statusMsgRate: rates.status_messages ?? 0
    };
}

export const useMonitoringStore = defineStore('monitoring', () => {
    const toast = useToastStore();
    const browserLevel = ref<ObsLevel>(getObsLevel());
    // The server process's level; null until the server first answers.
    const serverLevel = ref<ObsLevel | null>(null);
    // Pages gate on this; the browser tier is only a placeholder until the server answers.
    const obsLevel = computed<ObsLevel>({
        get: () => serverLevel.value ?? browserLevel.value,
        set: (l) => {
            serverLevel.value = l;
        }
    });
    // One sequence for Set, Get and poll: a read started before a Set never overwrites it.
    const levelGuard = createStaleGuard();
    const latestMetrics = ref<any>(null);
    const metricsStale = ref(true);
    const lastMetricsAt = ref<number | null>(null);
    let lifecycle = 0;
    let pollRequest = 0;
    let historyRequest = 0;
    let serverLevelRequest = 0;
    const history = ref<MetricSnapshot[]>([]);
    const counterRates = ref<Record<string, number>>({});
    const rpcTimings = ref<readonly RpcTimingEntry[]>([]);
    const browserResourceSnapshot = ref(browserResources.snapshot());
    const sharedBrowserResources = ref<SystemBrowserResourcesResponse | null>(
        null
    );
    const browserSharingError = ref('');
    // Guards shared browser reports: clearing invalidates an in-flight read.
    const browserReportGuard = createStaleGuard();
    let browserReportViewers = 0;
    let browserReportInFlight = false;
    const wsMessagesPerSec = ref(0);
    const pendingRpcCount = ref(0);
    const polling = ref(false);
    let pollingRequested = false;
    const logLevels = ref<Record<string, string>>({});
    // Guards logLevels: a setLogLevel bump invalidates an in-flight list fetch.
    const logLevelGuard = createStaleGuard();
    const frontendDebug = ref(isDebugEnabled());
    const dbWritesDisabled = ref(false);
    const wsTelemetryEnabled = ref(isWsTelemetryEnabled());
    const wsTelemetryData = ref({
        patchBufferMaxDepth: 0,
        droppedFrameCount: 0,
        rafFrameTimeMaxMs: 0,
        shellyConnectReceived: 0,
        shellyDisconnectReceived: 0,
        shellyConnectLatencyMs: {count: 0, last: 0, max: 0, p50: 0, p95: 0},
        shellyDisconnectLatencyMs: {count: 0, last: 0, max: 0, p50: 0, p95: 0}
    });
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let _historyGen = 0;
    const _historyFieldCache = new Map<string, {gen: number; data: number[]}>();

    // ── Health derivation ─────────────────────────────────────────────
    const latest = computed(() =>
        history.value.length > 0
            ? history.value[history.value.length - 1]
            : null
    );

    const deviceIngestStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if (
            (snap.initFailurePct ?? 0) > 10 ||
            (snap.initActive !== null && snap.initActive > 100)
        )
            return 'critical';
        if (
            (snap.initFailurePct ?? 0) > 2 ||
            (snap.initActive !== null && snap.initActive > 50)
        )
            return 'warning';
        if (snap.initActive === null) return 'unknown';
        return 'healthy';
    });

    const statusPipelineStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if (
            snap.statusFlushing &&
            snap.statusQueueSize !== null &&
            snap.statusQueueSize > 100
        )
            return 'critical';
        if (snap.statusQueueSize !== null && snap.statusQueueSize > 50)
            return 'warning';
        if (snap.statusQueueSize === null || snap.statusFlushing === null)
            return 'unknown';
        return 'healthy';
    });

    const rpcCommandsStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if (
            (snap.rpcFailurePct ?? 0) > RPC_ERR_RATE_CRITICAL_PCT ||
            (snap.rpcAvgMs ?? 0) > RPC_AVG_CRITICAL_MS
        )
            return 'critical';
        if (
            (snap.rpcFailurePct ?? 0) > RPC_ERR_RATE_WARN_PCT ||
            (snap.rpcAvgMs ?? 0) > RPC_AVG_WARN_MS
        )
            return 'warning';
        if (snap.rpcAvgMs === null) return 'unknown';
        return 'healthy';
    });

    const databaseStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if ([3, 4].includes(snap.dbRuntimeStatusCode)) return 'critical';
        if (snap.dbRuntimeStatusCode === 2 || snap.dbRuntimeCheckAgeSec > 900)
            return 'warning';
        if (
            (snap.dbPoolWaiting !== null &&
                snap.dbPoolWaiting > DB_POOL_WAITING_CRITICAL) ||
            snap.dbAvgMs > DB_AVG_CRITICAL_MS
        )
            return 'critical';
        if (
            (snap.dbPoolWaiting !== null &&
                snap.dbPoolWaiting > DB_POOL_WAITING_WARN) ||
            snap.dbAvgMs > DB_AVG_WARN_MS
        )
            return 'warning';
        if (snap.dbPoolWaiting === null) return 'unknown';
        return 'healthy';
    });

    const emSyncStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if (
            snap.emSyncStreamDepth > 200000 ||
            snap.emSyncStreamOldestAgeMs > 30 * 60 * 1000 ||
            snap.emSyncStreamPending > 10000 ||
            snap.emSyncLastWriteMs > 5000 ||
            snap.emSyncLastRpcFetchMs > 10000 ||
            (snap.emSyncWorstChannelLagSec !== null &&
                snap.emSyncWorstChannelLagSec > 6 * 3600)
        )
            return 'critical';
        if (
            snap.emActiveSyncs !== null &&
            snap.emSlotLimit !== null &&
            snap.emSlotLimit > 0 &&
            snap.emActiveSyncs >= snap.emSlotLimit &&
            snap.emQueueSize !== null &&
            snap.emQueueSize > 200
        )
            return 'critical';
        if (
            snap.emSyncStreamDepth > 50000 ||
            snap.emSyncStreamOldestAgeMs > 5 * 60 * 1000 ||
            snap.emSyncStreamPending > 1000 ||
            snap.emSyncLastWriteMs > 1500 ||
            snap.emSyncLastRpcFetchMs > 3000 ||
            (snap.emSyncWorstChannelLagSec !== null &&
                snap.emSyncWorstChannelLagSec > 3600)
        )
            return 'warning';
        if (
            snap.emActiveSyncs !== null &&
            snap.emSlotLimit !== null &&
            snap.emSlotLimit > 0 &&
            snap.emActiveSyncs / snap.emSlotLimit > 0.75
        )
            return 'warning';
        if (
            snap.emActiveSyncs === null ||
            snap.emQueueSize === null ||
            snap.emSlotLimit === null ||
            snap.emSlotLimit <= 0
        )
            return 'unknown';
        return 'healthy';
    });

    const waitingRoomStatus = computed<FlowStatus>(() => {
        if (metricsStale.value || !latest.value || obsLevel.value === 0)
            return 'unknown';
        const snap = latest.value;
        if (snap.waitingRoomPending !== null && snap.waitingRoomPending > 100)
            return 'critical';
        if (snap.waitingRoomPending !== null && snap.waitingRoomPending > 20)
            return 'warning';
        if (snap.waitingRoomPending === null) return 'unknown';
        return 'healthy';
    });

    // The callback count is not a health signal, so events health is unknown.
    const eventsStatus: FlowStatus = 'unknown';

    const overallStatus = computed<FlowStatus>(() => {
        return worstStatus(
            deviceIngestStatus.value,
            statusPipelineStatus.value,
            rpcCommandsStatus.value,
            databaseStatus.value,
            emSyncStatus.value,
            // eventsStatus is always unknown, so it is left out.
            waitingRoomStatus.value
        );
    });

    // ── Actions ───────────────────────────────────────────────────────
    function clearBrowserReports() {
        browserReportGuard.bump();
        sharedBrowserResources.value = null;
        browserSharingError.value = '';
    }

    // The server decides whether collection is on; the response says so.
    async function fetchBrowserReports() {
        if (browserReportViewers === 0 || browserReportInFlight) return;
        const token = browserReportGuard.current();
        browserReportInFlight = true;
        try {
            const data = await sendRPC<SystemBrowserResourcesResponse>(
                'FLEET_MANAGER',
                'System.GetBrowserResources',
                {}
            );
            if (browserReportGuard.isStale(token)) return;
            if (!Array.isArray(data?.reports))
                throw new Error('Invalid browser report response');
            sharedBrowserResources.value = data;
            browserSharingError.value = '';
        } catch (error) {
            if (browserReportGuard.isStale(token)) return;
            sharedBrowserResources.value = null;
            browserSharingError.value = formatRpcError(
                error,
                'Could not load browser reports'
            );
        } finally {
            browserReportInFlight = false;
        }
    }

    // Only a mounted view polls shared reports; the last one clears them.
    function watchBrowserReports(): () => void {
        browserReportViewers++;
        void fetchBrowserReports();
        let released = false;
        return () => {
            if (released) return;
            released = true;
            browserReportViewers--;
            if (browserReportViewers === 0) clearBrowserReports();
        };
    }

    // Metrics are null at server level 0; the top-level obsLevel is always sent.
    async function fetchServerLevel() {
        const request = ++serverLevelRequest;
        const token = levelGuard.current();
        try {
            const data = await sendRPC<{obsLevel?: ObsLevel}>(
                'FLEET_MANAGER',
                'System.Health.GetFull',
                {}
            );
            if (levelGuard.isStale(token) || request !== serverLevelRequest)
                return;
            if (typeof data?.obsLevel === 'number')
                serverLevel.value = data.obsLevel;
        } catch {
            // The level stays unknown or last known; the next poll reads it again.
        }
    }

    async function fetchAndRecord() {
        browserResourceSnapshot.value = browserResources.snapshot();
        const token = levelGuard.current();
        const generation = lifecycle;
        const request = ++pollRequest;
        serverLevelRequest++;
        const isCurrent = () =>
            generation === lifecycle &&
            request === pollRequest &&
            !levelGuard.isStale(token);
        void fetchBrowserReports();
        const metrics = await fetchBackendMetrics(isCurrent);
        if (!isCurrent() || metrics === undefined) return;
        if (typeof metrics?.level === 'number')
            serverLevel.value = metrics.level;
        else void fetchServerLevel();
        if (!metrics) {
            metricsStale.value = true;
            return;
        }
        metricsStale.value = false;
        lastMetricsAt.value = Date.now();
        latestMetrics.value = metrics;
        dbWritesDisabled.value = metrics.dbWritesDisabled ?? false;
        counterRates.value = {...getCounterRates()};
        rpcTimings.value = [...getRpcTimings()];
        wsMessagesPerSec.value = getWsMessagesPerSec();
        pendingRpcCount.value = getPendingRpcCount();

        const snapshot = extractSnapshot(
            metrics,
            counterRates.value,
            Date.now(),
            getCounterFailurePercentages()
        );
        ringPush(history.value, {item: snapshot, max: HISTORY_SIZE});
        _historyGen++;
        _historyFieldCache.clear();

        // Snapshot WS telemetry without consuming its reporting window.
        if (wsTelemetryEnabled.value) {
            wsTelemetryData.value = getWsTelemetry();
        }
    }

    async function loadHistory() {
        const generation = lifecycle;
        const request = ++historyRequest;
        const initialPoints = new Set(history.value);
        const isCurrent = () =>
            generation === lifecycle && request === historyRequest;
        try {
            const data = await sendRPC<{
                history?: Array<{ts: number; metrics: unknown}>;
            }>('FLEET_MANAGER', 'System.Health.GetHistory', {
                // Peak points; more than the widest chart can draw is waste.
                points: HISTORY_POINTS
            });
            if (!isCurrent()) return;
            if (Array.isArray(data?.history)) {
                // Reconstruct per-minute counter rates from consecutive history
                // points via the same shared helper the live path uses, so the
                // rate-backed fields show real historical values instead of a
                // fabricated flat zero. The first point has no predecessor.
                let prevCounters: Record<string, number> | null = null;
                let prevTs = 0;
                const snapshots = data.history.map((entry) => {
                    const counters =
                        ((entry.metrics as any)?.counters as Record<
                            string,
                            number
                        >) ?? {};
                    const rates = prevCounters
                        ? counterRatesBetween(
                              prevCounters,
                              counters,
                              (entry.ts - prevTs) / 60000
                          )
                        : {};
                    const percentages = counterFailurePercentagesBetween(
                        prevCounters ?? {},
                        counters
                    );
                    prevCounters = counters;
                    prevTs = entry.ts;
                    return extractSnapshot(
                        entry.metrics,
                        rates,
                        entry.ts,
                        percentages
                    );
                });
                const merged = new Map(
                    snapshots.map((point) => [point.ts, point])
                );
                const newestHistoryTs = snapshots.at(-1)?.ts ?? -Infinity;
                for (const point of history.value) {
                    if (!initialPoints.has(point) || point.ts > newestHistoryTs)
                        merged.set(point.ts, point);
                }
                history.value = [...merged.values()]
                    .sort((a, b) => a.ts - b.ts)
                    .slice(-HISTORY_SIZE);
                _historyGen++;
                _historyFieldCache.clear();
            }
        } catch (err) {
            if (!isCurrent()) return;
            // Fail loud: a rejected RPC or a malformed history payload (an array
            // whose entries fail to parse) is a real fault — not the benign "no
            // history yet" case, which returns a non-array and never reaches
            // here. Surface it and re-throw so the failure is visible instead of
            // masquerading as empty history.
            console.error('Failed to load monitoring history', err);
            toastRpcError(toast, err, 'Failed to load monitoring history');
            throw err;
        }
    }

    function startPolling() {
        pollingRequested = true;
        if (polling.value) return;
        polling.value = true;
        // loadHistory surfaces its own error; swallow here only to keep polling
        // live metrics when historical backfill fails.
        const generation = lifecycle;
        let pending = false;
        const poll = async () => {
            if (pending || generation !== lifecycle) return;
            pending = true;
            try {
                await fetchAndRecord();
            } finally {
                pending = false;
            }
        };
        loadHistory()
            .catch(() => {})
            .then(() => {
                if (generation === lifecycle) return poll();
            });
        const POLL_INTERVAL_HIGH = 2000;
        const POLL_INTERVAL_DEFAULT = 5000;
        const interval =
            obsLevel.value >= 3 ? POLL_INTERVAL_HIGH : POLL_INTERVAL_DEFAULT;
        pollTimer = setInterval(() => {
            if (
                lastMetricsAt.value !== null &&
                Date.now() - lastMetricsAt.value >= interval * 2
            )
                metricsStale.value = true;
            void poll();
        }, interval);
    }

    function stopPolling() {
        pollingRequested = false;
        lifecycle++;
        levelGuard.bump();
        metricsStale.value = true;
        clearBrowserReports();
        polling.value = false;
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = undefined;
        }
    }

    // Shows only what the server returned; the browser tier follows only a confirmed Set.
    async function changeLevel(l: ObsLevel) {
        const token = levelGuard.bump();
        try {
            const data = await sendRPC<{level: ObsLevel}>(
                'FLEET_MANAGER',
                'System.Observability.Set',
                {level: l}
            );
            if (levelGuard.isStale(token)) return;
            serverLevel.value = data.level;
            setObsLevel(data.level);
            browserLevel.value = getObsLevel();
            browserResourceSnapshot.value = browserResources.snapshot();
            restartPollingForLevel(data.level);
        } catch (err) {
            toastRpcError(toast, err, 'Failed to set observability level');
        }
    }

    async function sampleBrowserMemory() {
        const pending = browserResources.sampleMemory();
        browserResourceSnapshot.value = browserResources.snapshot();
        await pending;
        browserResourceSnapshot.value = browserResources.snapshot();
    }

    function restartPollingForLevel(l: ObsLevel) {
        if (!pollingRequested) return;
        stopPolling();
        pollingRequested = true;
        if (l > 0) startPolling();
    }

    function historyField(field: keyof MetricSnapshot): number[] {
        const key = field as string;
        const cached = _historyFieldCache.get(key);
        if (cached && cached.gen === _historyGen) return cached.data;
        const data = history.value.map((s) => {
            const v = s[field];
            return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN;
        });
        _historyFieldCache.set(key, {gen: _historyGen, data});
        return data;
    }

    // ── Log level management ─────────────────────────────────────────
    async function fetchLogLevels() {
        const token = logLevelGuard.bump();
        try {
            const data = await sendRPC<{levels?: Record<string, string>}>(
                'FLEET_MANAGER',
                'System.Log.ListLevels',
                {}
            );
            if (logLevelGuard.isStale(token)) return;
            logLevels.value = data.levels ?? {};
        } catch {
            // Endpoint may not be available
        }
    }

    async function setLogLevel(category: string, level: string) {
        await sendRPC('FLEET_MANAGER', 'System.Log.SetLevel', {
            category,
            level
        });
        logLevels.value[category] = level;
        logLevelGuard.bump();
    }

    async function setAllLogLevels(level: string) {
        const categories = Object.keys(logLevels.value);
        await Promise.all(categories.map((cat) => setLogLevel(cat, level)));
    }

    function toggleFrontendDebug(value: boolean) {
        setDebug(value);
        frontendDebug.value = value;
    }

    function toggleWsTelemetry(value: boolean) {
        setWsTelemetry(value);
        wsTelemetryEnabled.value = value;
        if (!value) {
            wsTelemetryData.value = {
                patchBufferMaxDepth: 0,
                droppedFrameCount: 0,
                rafFrameTimeMaxMs: 0,
                shellyConnectReceived: 0,
                shellyDisconnectReceived: 0,
                shellyConnectLatencyMs: {
                    count: 0,
                    last: 0,
                    max: 0,
                    p50: 0,
                    p95: 0
                },
                shellyDisconnectLatencyMs: {
                    count: 0,
                    last: 0,
                    max: 0,
                    p50: 0,
                    p95: 0
                }
            };
        }
    }

    return {
        obsLevel,
        serverLevel,
        browserLevel,
        fetchServerLevel,
        latestMetrics,
        metricsStale,
        lastMetricsAt,
        history,
        counterRates,
        rpcTimings,
        browserResourceSnapshot,
        sharedBrowserResources,
        browserSharingError,
        watchBrowserReports,
        sampleBrowserMemory,
        wsMessagesPerSec,
        pendingRpcCount,
        polling,
        logLevels,
        frontendDebug,
        dbWritesDisabled,
        wsTelemetryEnabled,
        wsTelemetryData,
        latest,
        deviceIngestStatus,
        statusPipelineStatus,
        rpcCommandsStatus,
        databaseStatus,
        emSyncStatus,
        waitingRoomStatus,
        eventsStatus,
        overallStatus,
        fetchAndRecord,
        loadHistory,
        startPolling,
        stopPolling,
        changeLevel,
        historyField,
        fetchLogLevels,
        setLogLevel,
        setAllLogLevels,
        toggleFrontendDebug,
        toggleWsTelemetry
    };
});
