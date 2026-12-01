// Node-RED shapes the automation module shares with other modules.

import type {CachedFlows} from '../../application/types/automationFlowCache.types';
import type {
    NodeTargetScope,
    ScopeResolver
} from '../../application/types/automationFlowDeviceIds.types';
import type {FlowRecord} from '../../application/types/automationNodeDefinitions.types';

/** One automation: a named tab, not its wiring. */
export interface NodeRedFlow {
    id: string;
    label: string;
    /** Switched off, so not running. */
    disabled: boolean;
    /** Nodes inside. Tells a big automation from an empty one. */
    nodeCount: number;
    /** Calls Fleet Manager, so it drives real devices. */
    usesFleetManager: boolean;
    /** Devices its Fleet Manager nodes reach, as far as the resolver expands. */
    deviceIds: string[];
}

/** One record of a Node-RED flow set: a tab or a node inside one. */
export type NodeRedFlowRecord = FlowRecord;

/** The cached flow set and whether Node-RED could be read. */
export type NodeRedCachedFlows = CachedFlows;

/** The devices, groups, places and tags a Node-RED node targets. */
export type NodeRedTargetScope = NodeTargetScope;

/** Expands a node's target scope to the devices it reaches. */
export type NodeRedScopeResolver = ScopeResolver;
