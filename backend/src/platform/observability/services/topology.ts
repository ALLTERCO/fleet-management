import './observabilityTopologyRegistrations.service';
import {observabilityTopology} from './ports/topology.slot';

import type {ObservabilityTopology} from './observabilityTopology.service';

export {
    BYTES_PER_MB,
    HOST_FREE_MEM_CRIT_PCT,
    HOST_FREE_MEM_WARN_PCT,
    HOST_HEAP_CRIT_MB,
    HOST_HEAP_WARN_MB,
    hostResourceStatus,
    registerEdgeCounter,
    registerModule
} from './observabilityTopology.service';

export type {
    ChangedEdge,
    ChangedNode,
    EdgeMembershipChange,
    ModuleHistorySample,
    NodeMembershipChange,
    TopologyDiffResponse
} from './observabilityTopology.service';

type Api = ObservabilityTopology;

export function warnGetterFailed(
    ...args: Parameters<Api['warnGetterFailed']>
): void {
    observabilityTopology().warnGetterFailed(...args);
}

export function snapshotTopology(
    ...args: Parameters<Api['snapshotTopology']>
): ReturnType<Api['snapshotTopology']> {
    return observabilityTopology().snapshotTopology(...args);
}

export function getCachedTopologySnapshot(
    ...args: Parameters<Api['getCachedTopologySnapshot']>
): ReturnType<Api['getCachedTopologySnapshot']> {
    return observabilityTopology().getCachedTopologySnapshot(...args);
}

export function registerHttpStats(
    ...args: Parameters<Api['registerHttpStats']>
): void {
    observabilityTopology().registerHttpStats(...args);
}

export function readHttpStats(
    ...args: Parameters<Api['readHttpStats']>
): ReturnType<Api['readHttpStats']> {
    return observabilityTopology().readHttpStats(...args);
}

export function getModuleHistory(
    ...args: Parameters<Api['getModuleHistory']>
): ReturnType<Api['getModuleHistory']> {
    return observabilityTopology().getModuleHistory(...args);
}

export function recordTopologyDiffSnapshot(
    ...args: Parameters<Api['recordTopologyDiffSnapshot']>
): void {
    observabilityTopology().recordTopologyDiffSnapshot(...args);
}

export function getTopologyDiff(
    ...args: Parameters<Api['getTopologyDiff']>
): ReturnType<Api['getTopologyDiff']> {
    return observabilityTopology().getTopologyDiff(...args);
}

export function resetTopologyRings(
    ...args: Parameters<Api['resetTopologyRings']>
): void {
    observabilityTopology().resetTopologyRings(...args);
}

export function resetTopology(...args: Parameters<Api['resetTopology']>): void {
    observabilityTopology().resetTopology(...args);
}
