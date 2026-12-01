// Remember only allow-listed node types; fm-* nodes call arbitrary methods so are excluded

import {
    externalSubflowIds,
    isRecord,
    MAX_SUBFLOW_PAGES,
    referencedSubflows,
    subflowTypesFromPages
} from '../../utils/aiAssistantAutomationProfile.util';

import type {
    Read,
    Record_,
    ResolvedSubflows
} from '../../types/aiAssistantAutomationProfile.types';

/** Reads only reached subflows; one missing or failing stays unresolved, never remembered */
export async function resolveExternalSubflows(
    graph: Record_,
    read: Read
): Promise<ResolvedSubflows> {
    const wanted = externalSubflowIds(graph);
    if (wanted.length === 0) return new Map();
    const items: unknown[] = [];
    let revision: string | undefined;
    try {
        for (let page = 0; page < MAX_SUBFLOW_PAGES; page++) {
            const result = await read('automation.Graph.ReadPage', {
                flowId: 'global',
                offset: items.length,
                limit: 200,
                ...(revision ? {expectedRevision: revision} : {})
            });
            if (!isRecord(result) || !Array.isArray(result.items)) break;
            revision =
                typeof result.revision === 'string'
                    ? result.revision
                    : revision;
            items.push(...result.items);
            if (
                result.items.length === 0 ||
                items.length >= Number(result.total)
            ) {
                break;
            }
        }
    } catch {
        return new Map();
    }
    return referencedSubflows(subflowTypesFromPages(items), wanted);
}
