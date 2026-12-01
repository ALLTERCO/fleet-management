import {getMetrics, historyPoint} from './exporters/json';
import {
    getSlowBuildStats,
    getSlowBuilds,
    querySlowBuilds,
    recordBuildTiming,
    resetSlowBuilds
} from './services/buildTimings';
import {
    getSlowDeviceCommands,
    querySlowDeviceCommands,
    recordDeviceCommand,
    resetSlowDeviceCommands
} from './services/deviceCommandTimings';
import {resetEventLog} from './services/eventLog';
import {observabilityControl} from './services/ports/control.slot';
import {observabilityMetricStore} from './services/ports/metricStore.slot';
import {
    resetInitDurations,
    setSnapshotProducer,
    shutdownSamplers
} from './services/samplers';
import {resetSlowRpc} from './services/timings';
import {resetTopology, resetTopologyRings} from './services/topology';
import {
    getStrugglingClients,
    getWsClientHealthStats,
    queryStrugglingClients,
    recordBackpressure,
    resetWsClientHealth
} from './services/wsClientHealth';

export {
    getDebugReport,
    getMetrics
} from './exporters/json';
export {getPrometheusMetrics} from './exporters/prometheus';
export {timeAuthzRebuild} from './services/authzRebuildTimings';
export {
    recordBluReconcileCapacity,
    recordBluReconcileCapacityRejection,
    recordBluReconcileRequest,
    recordBluReconcileRun
} from './services/bluReconcileTimings';
export {
    getConnectionMemory,
    registerConnectionSource,
    unregisterConnectionSource
} from './services/connectionMemory';
export {
    getCounter,
    getGauge,
    getLabeledCounter,
    getLabeledGauge,
    incrementApplicationEvent,
    incrementCounter,
    incrementLabeledCounter,
    removeGauge,
    replaceLabeledGauges,
    setGauge,
    setLabeledGauge
} from './services/counters';
export {
    finishDbCall,
    isDbCallDetailOn,
    startDbCall,
    timeDbCall
} from './services/dbCallMetrics';
export {
    buildDbRuntimeErrorSnapshot,
    buildDbRuntimeSnapshot,
    compareTimescaleRuntime,
    dbRuntimeStatusCode,
    getDbRuntimeSnapshot,
    postgresMajorFromVersion,
    readExpectedTimescaleImage,
    resetDbRuntimeSnapshotForTests,
    setDbRuntimeSnapshot,
    timescaleVersionFromImage
} from './services/dbRuntime';
export {recordDeviceIngressElapsed} from './services/deviceIngressTimings';
export {
    getInitFailures,
    getRpcErrors,
    recordInitFailure,
    recordRpcError,
    recordWsMessage
} from './services/eventLog';
export {liveGauge} from './services/processMetrics';
export {
    getCoarseMetricHistory,
    getLevel,
    getMetricHistory,
    isDbWritesDisabled,
    recordInitDuration,
    setDbWritesDisabled,
    setLevel,
    setWsClientCount
} from './services/samplers';
export {
    getRpcMethodP95,
    getSlowRpcs,
    noteRpcCompletion,
    recordDbTiming,
    recordRpcTiming
} from './services/timings';
export {
    getCachedTopologySnapshot,
    getModuleHistory,
    getTopologyDiff,
    recordTopologyDiffSnapshot,
    registerEdgeCounter,
    registerHttpStats,
    registerModule,
    snapshotTopology
} from './services/topology';
export {startMcpSpan, startTracing, stopTracing} from './services/tracing';
export {downsampleHistory} from './utils/history';

export type {
    BuildTiming,
    SlowBuildEntry,
    SlowBuildStats
} from './services/buildTimings';
export type {DbRuntimeSnapshot, DbRuntimeStatus} from './services/dbRuntime';
export type {
    DeviceCommandOutcome,
    DeviceCommandTiming,
    SlowDeviceCommand
} from './services/deviceCommandTimings';
export type {
    RpcCompletion,
    SlowRpcEntry,
    SlowRpcQuery
} from './services/timings';
export type {
    ChangedEdge,
    ChangedNode,
    ModuleHistorySample,
    TopologyDiffResponse
} from './services/topology';
export type {McpSpan} from './services/tracing';
export type {
    StrugglingClient,
    WsClientHealthStats
} from './services/wsClientHealth';
export type {
    EdgeCounter,
    HttpStats,
    HttpStatsGetter,
    InitFailureEntry,
    ModuleClusterId,
    ModuleRegistration,
    ModuleRole,
    ModuleStatsGetter,
    ModuleStatus,
    ModuleTopology,
    ObsLevel,
    RpcErrorEntry,
    RpcMethodStats,
    ThresholdPair,
    TopologyCluster,
    TopologyEdge,
    TopologyNode,
    TopologySnapshot
} from './types/types';
export type {TimestampedSample} from './utils/util/timeWindowSeries';
export {
    getSlowBuildStats,
    getSlowBuilds,
    getSlowDeviceCommands,
    getStrugglingClients,
    getWsClientHealthStats,
    querySlowBuilds,
    querySlowDeviceCommands,
    queryStrugglingClients,
    recordBackpressure,
    recordBuildTiming,
    recordDeviceCommand,
    resetSlowBuilds,
    resetSlowDeviceCommands,
    resetWsClientHealth
};

setSnapshotProducer(() => historyPoint(getMetrics()));

export function isEnabled(): boolean {
    return observabilityControl().isEnabled();
}

export function enable(): void {
    observabilityControl().enable();
}

export function disable(): void {
    observabilityControl().disable(resetTimings);
}

export function getCounterResetEpoch(): number {
    return observabilityControl().getCounterResetEpoch();
}

export function resetTimings(): void {
    observabilityControl().markReset();
    const store = observabilityMetricStore();
    store.rpcTimings.clear();
    store.dbTimings.clear();
    store.counters.clear();
    store.applicationEvents.clear();
    store.labeledCounters.clear();
    store.gauges.clear();
    store.labeledGauges.clear();
    resetEventLog();
    resetInitDurations();
    resetSlowBuilds();
    resetSlowDeviceCommands();
    resetWsClientHealth();
    // Reset samples too, else rolling-window rate goes negative until flush.
    resetTopologyRings();
    resetSlowRpc();
}

export function shutdown(): void {
    shutdownSamplers();
    resetTopology();
    resetSlowRpc();
    resetEventLog();
}
