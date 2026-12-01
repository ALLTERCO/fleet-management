import type {AutomationGraphPageItem} from '@contracts/automation';
import type {NodeRedFlowGraph} from '../types/automationFlowGraph.types';
import type {
    NodeRedGraphIssue,
    NodeRedGraphPage,
    NodeRedGraphValidationContext
} from '../types/automationFlowGraphNodeRed.types';

export const REDACTED = '[redacted]';

function graphPageItems(graph: NodeRedFlowGraph): AutomationGraphPageItem[] {
    return [
        {kind: 'properties', value: {...graph.properties}},
        ...graph.nodes.map((value) => ({
            kind: 'node' as const,
            value: {...value}
        })),
        ...graph.configs.map((value) => ({
            kind: 'config' as const,
            value: {...value}
        })),
        ...graph.subflows.flatMap((subflow) => [
            {
                kind: 'subflow' as const,
                subflowId: subflow.id,
                value: {...subflow.properties}
            },
            ...subflow.nodes.map((value) => ({
                kind: 'subflow_node' as const,
                subflowId: subflow.id,
                value: {...value}
            })),
            ...subflow.configs.map((value) => ({
                kind: 'subflow_config' as const,
                subflowId: subflow.id,
                value: {...value}
            }))
        ])
    ];
}

export function readFlowGraphPage(
    graph: NodeRedFlowGraph,
    offset: number,
    limit: number
): NodeRedGraphPage {
    const entries = graphPageItems(graph);
    if (offset > 0 && offset >= entries.length) {
        throw new RangeError('graph page offset exceeds graph entry count');
    }
    const items = entries.slice(offset, offset + limit);
    return {
        items,
        offset,
        total: entries.length
    };
}

export function appendIssue(
    issues: NodeRedGraphIssue[],
    code: string,
    path: string,
    message: string
): void {
    issues.push({code, path, message});
}

export function nodeTypeAvailable(
    type: string,
    context: NodeRedGraphValidationContext
): boolean {
    if (type === 'group') return true;
    if (context.installedNodeTypes.has(type)) return true;
    if (!type.startsWith('subflow:')) return false;
    return context.knownSubflowIds?.has(type.slice('subflow:'.length)) === true;
}
