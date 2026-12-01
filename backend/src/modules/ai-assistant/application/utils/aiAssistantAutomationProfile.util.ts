import type {Record_} from '../types/aiAssistantAutomationProfile.types';

// Subflows are read from the global graph; unread ones count as unresolved, so ask
export const MAX_SUBFLOW_DEPTH = 4;

export const MAX_SUBFLOW_PAGES = 5;

export const SUBFLOW_PREFIX = 'subflow:';

export function isRecord(value: unknown): value is Record_ {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function records(value: unknown): Record_[] {
    return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function nodeType(node: Record_): string {
    return typeof node.type === 'string' ? node.type.trim() : '';
}

/** The graph inside the params of a graph write, or undefined. */
export function graphOf(params: Record_): Record_ | undefined {
    return isRecord(params.graph) ? params.graph : undefined;
}

export function embeddedSubflows(graph: Record_): Map<string, Record_> {
    const found = new Map<string, Record_>();
    for (const subflow of records(graph.subflows)) {
        if (typeof subflow.id === 'string') found.set(subflow.id, subflow);
    }
    return found;
}

export function recordsOfGraph(graph: Record_): Record_[] {
    return [...records(graph.nodes), ...records(graph.configs)];
}

/** Ids of subflows the nodes use that the graph does not carry itself. */
export function externalSubflowIds(graph: Record_): string[] {
    const own = embeddedSubflows(graph);
    const wanted = new Set<string>();
    const scan = (list: Record_[]) => {
        for (const node of list) {
            const type = nodeType(node);
            if (!type.startsWith(SUBFLOW_PREFIX)) continue;
            const id = type.slice(SUBFLOW_PREFIX.length);
            if (!own.has(id)) wanted.add(id);
        }
    };
    scan(recordsOfGraph(graph));
    for (const subflow of own.values()) scan(recordsOfGraph(subflow));
    return [...wanted].sort();
}

export function sortById(list: Record_[]): Record_[] {
    return [...list].sort((a, b) =>
        String(a.id ?? '').localeCompare(String(b.id ?? ''))
    );
}

/** Node types per subflow id, from pages of the global graph. */
export function subflowTypesFromPages(
    items: readonly unknown[]
): Map<string, string[]> {
    const found = new Map<string, string[]>();
    for (const item of items) {
        if (!isRecord(item)) continue;
        const id = typeof item.subflowId === 'string' ? item.subflowId : '';
        if (!id) continue;
        if (item.kind === 'subflow') {
            found.set(id, found.get(id) ?? []);
        } else if (
            item.kind === 'subflow_node' ||
            item.kind === 'subflow_config'
        ) {
            const value = isRecord(item.value) ? item.value : {};
            found.set(id, [...(found.get(id) ?? []), nodeType(value)]);
        }
    }
    return found;
}

/** Only the subflows the graph reaches, directly or through other subflows. */
export function referencedSubflows(
    all: ReadonlyMap<string, readonly string[]>,
    startIds: readonly string[]
): Map<string, readonly string[]> {
    const kept = new Map<string, readonly string[]>();
    const queue = [...startIds];
    while (queue.length > 0 && kept.size < 64) {
        const id = queue.shift() as string;
        const types = all.get(id);
        if (!types || kept.has(id)) continue;
        kept.set(id, types);
        for (const type of types) {
            if (type.startsWith(SUBFLOW_PREFIX)) {
                queue.push(type.slice(SUBFLOW_PREFIX.length));
            }
        }
    }
    return kept;
}
