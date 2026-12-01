import type {RpcInventoryRow} from '../types/aiAssistantOperationCoverage.types';
import type {CoverageDecision} from '../types/aiAssistantOperationCoverageData.types';

export function rpcDecision(
    row: RpcInventoryRow,
    catalogIds: ReadonlySet<string>
): CoverageDecision | undefined {
    const operation = `${row.namespace}.${row.method}`;
    if (row.env !== 'production') {
        return {
            disposition: 'development_only',
            rationale:
                'The generated inventory marks this RPC as non-production.',
            action: 'Use it only in the declared development environment.'
        };
    }
    if (catalogIds.has(operation.toLowerCase())) {
        return {
            disposition: 'mcp_catalog_method',
            tool: 'fm_read/fm_write',
            method: operation,
            rationale:
                'The method is present in the generated MCP RPC catalog.',
            action: 'Use get_api_method, then call fm_read or fm_write.'
        };
    }
    if (row.kind === 'inherited-list-methods') {
        return {
            disposition: 'mcp_discovery',
            tool: 'list_methods',
            rationale:
                'The inherited RPC enumerator is replaced by bounded MCP catalog discovery.',
            action: 'Use list_methods and get_api_method.'
        };
    }
    if (
        row.kind === 'inherited-getconfig' ||
        row.kind === 'inherited-getstatus' ||
        row.kind === 'inherited-setconfig'
    ) {
        return {
            disposition: 'catalog_excluded_internal',
            rationale:
                'This inherited component fallback has no declared Describe contract.',
            action: 'Add a typed Describe method before exposing this operation through MCP.'
        };
    }
    return undefined;
}
