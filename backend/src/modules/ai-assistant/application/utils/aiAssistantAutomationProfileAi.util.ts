import {createHash} from 'node:crypto';

import {
    embeddedSubflows,
    graphOf,
    MAX_SUBFLOW_DEPTH,
    nodeType,
    records,
    recordsOfGraph,
    SUBFLOW_PREFIX,
    sortById
} from './aiAssistantAutomationProfile.util';

import type {
    GraphAssessment,
    Record_,
    ResolvedSubflows
} from '../types/aiAssistantAutomationProfile.types';

const SAFE_NODE_TYPES: ReadonlySet<string> = new Set([
    // Node-RED core nodes that only shape messages.
    'tab',
    'group',
    'comment',
    'junction',
    'inject',
    'debug',
    'change',
    'switch',
    'delay',
    'trigger',
    // Fleet configuration and event nodes (read-only calls, see above).
    'fm-server',
    'fm-target',
    'fm-device-event',
    'fm-trigger-threshold',
    'fm-trigger-status',
    'fm-trigger-button'
]);

// Fields that only place a node on the canvas.
const LAYOUT_FIELDS = new Set(['x', 'y', 'w', 'h']);

// Per-call values of a graph update that say nothing about the flow itself.
const REQUEST_FIELDS = new Set(['expectedRevision', 'complete']);

/** Checks every node type of the graph and of the subflows it uses. */
export function assessGraph(
    graph: Record_,
    resolved: ResolvedSubflows = new Map()
): GraphAssessment {
    const unlisted = new Set<string>();
    const unresolved = new Set<string>();
    const own = embeddedSubflows(graph);
    const visited = new Set<string>();

    const checkType = (type: string, depth: number) => {
        if (!type.startsWith(SUBFLOW_PREFIX)) {
            if (!SAFE_NODE_TYPES.has(type)) unlisted.add(type || '(no type)');
            return;
        }
        const id = type.slice(SUBFLOW_PREFIX.length);
        if (visited.has(id)) return;
        visited.add(id);
        if (depth >= MAX_SUBFLOW_DEPTH) {
            unresolved.add(id);
            return;
        }
        const embedded = own.get(id);
        if (embedded) {
            for (const node of recordsOfGraph(embedded)) {
                checkType(nodeType(node), depth + 1);
            }
            return;
        }
        const types = resolved.get(id);
        if (!types) {
            unresolved.add(id);
            return;
        }
        for (const inner of types) checkType(inner, depth + 1);
    };

    for (const node of recordsOfGraph(graph)) checkType(nodeType(node), 0);
    for (const subflow of own.values()) {
        for (const node of recordsOfGraph(subflow)) {
            checkType(nodeType(node), 1);
        }
    }
    return {
        rememberable: unlisted.size === 0 && unresolved.size === 0,
        unlistedTypes: [...unlisted].sort(),
        unresolvedSubflows: [...unresolved].sort()
    };
}

function withoutLayout(node: Record_): Record_ {
    return Object.fromEntries(
        Object.entries(node).filter(([key]) => !LAYOUT_FIELDS.has(key))
    );
}

function normalizedRecords(list: unknown): Record_[] {
    return sortById(records(list)).map(withoutLayout);
}

/** Digest of every node setting, ignoring position and order; a changed digest asks again */
export function boundGraphParams(params: Record_): Record_ {
    const graph = graphOf(params);
    if (!graph) return params;
    const stable = Object.fromEntries(
        Object.entries(params).filter(([key]) => !REQUEST_FIELDS.has(key))
    );
    return {
        ...stable,
        graph: {
            ...graph,
            nodes: normalizedRecords(graph.nodes),
            configs: normalizedRecords(graph.configs),
            subflows: sortById(records(graph.subflows)).map((subflow) => ({
                ...withoutLayout(subflow),
                nodes: normalizedRecords(subflow.nodes),
                configs: normalizedRecords(subflow.configs)
            }))
        }
    };
}

/** Short stable fingerprint, for tests and the audit trail. */
export function graphFingerprint(params: Record_): string {
    return createHash('sha256')
        .update(JSON.stringify(boundGraphParams(params)))
        .digest('hex')
        .slice(0, 16);
}
