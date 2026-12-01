import {createHash} from 'node:crypto';

import {coverageSourceName} from './aiAssistantOperationCoverageData.util';

import type {
    HttpInventoryRow,
    ListOperationCoverageInput,
    OperationCoverageItem,
    OperationCoverageSurface
} from '../types/aiAssistantOperationCoverage.types';
import type {
    CoverageDecision,
    CoverageDisposition
} from '../types/aiAssistantOperationCoverageData.types';

export const SURFACES: readonly OperationCoverageSurface[] = [
    'rpc',
    'http',
    'integration',
    'event'
];

export const DISPOSITIONS: readonly CoverageDisposition[] = [
    'mcp_catalog_method',
    'mcp_transport',
    'mcp_discovery',
    'mcp_polling_equivalent',
    'external_callback',
    'protocol_adapter',
    'browser_ui',
    'static_asset',
    'operational_endpoint',
    'identity_session',
    'catalog_excluded_internal',
    'development_only'
];

export const DEFAULT_LIMIT = 25;

export const ABSOLUTE_MAX_ROWS = 100;

export const DEFAULT_MAX_BYTES = 64 * 1024;

export const ABSOLUTE_MAX_BYTES = 256 * 1024;

export const OPERATION_COVERAGE_QUERY_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        surface: {type: 'string', enum: [...SURFACES]},
        disposition: {type: 'string', enum: [...DISPOSITIONS]},
        query: {type: 'string', maxLength: 120},
        limit: {
            type: 'integer',
            minimum: 1,
            maximum: ABSOLUTE_MAX_ROWS,
            default: DEFAULT_LIMIT
        },
        cursor: {type: 'string', maxLength: 512}
    }
} as const;

export const OPERATION_COVERAGE_RESPONSE_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['items', 'total', 'nextCursor', 'summary'],
    properties: {
        items: {
            type: 'array',
            maxItems: ABSOLUTE_MAX_ROWS,
            items: {
                type: 'object',
                additionalProperties: false,
                required: [
                    'identity',
                    'surface',
                    'disposition',
                    'operation',
                    'evidence',
                    'rationale',
                    'action'
                ],
                properties: {
                    identity: {type: 'string'},
                    surface: {type: 'string', enum: [...SURFACES]},
                    disposition: {
                        type: 'string',
                        enum: [...DISPOSITIONS]
                    },
                    operation: {type: 'string'},
                    effectivePath: {type: 'string'},
                    tool: {type: 'string'},
                    method: {type: 'string'},
                    evidence: {type: 'string'},
                    rationale: {type: 'string'},
                    action: {type: 'string'}
                }
            }
        },
        total: {type: 'integer', minimum: 0},
        nextCursor: {type: ['string', 'null']},
        summary: {
            type: 'object',
            additionalProperties: false,
            required: ['status', 'unclassified', 'returned'],
            properties: {
                status: {type: 'string', enum: ['complete', 'incomplete']},
                unclassified: {type: 'integer', minimum: 0},
                returned: {type: 'integer', minimum: 0}
            }
        }
    }
} as const;

export function joinPath(mount: string | undefined, child: string): string {
    if (!mount) return child;
    if (child === '/') return mount;
    return `${mount.replace(/\/$/, '')}/${child.replace(/^\//, '')}`;
}

export function evidence(sourceFile: string, sourceLine: number): string {
    return `${sourceFile}:${sourceLine}`;
}

export function fromDecision(
    base: Omit<OperationCoverageItem, keyof CoverageDecision>,
    decision: CoverageDecision
): OperationCoverageItem {
    return {
        ...base,
        disposition: decision.disposition,
        ...(decision.tool ? {tool: decision.tool} : {}),
        ...(decision.method ? {method: decision.method} : {}),
        rationale: decision.rationale,
        action: decision.action
    };
}

export function httpKey(row: HttpInventoryRow): string {
    return `${coverageSourceName(row.sourceFile)}|${row.method}|${row.path}`;
}

export function discoverMountCounts(source: string): Map<string, number> {
    const counts = new Map<string, number>();
    const pattern = /app\.use\(\s*['"]([^'"]+)['"]/g;
    for (const match of source.matchAll(pattern)) {
        const mount = match[1];
        if (!mount) continue;
        counts.set(mount, (counts.get(mount) ?? 0) + 1);
    }
    return counts;
}

export function totals(items: OperationCoverageItem[]) {
    const bySurface: Record<OperationCoverageSurface, number> = {
        rpc: 0,
        http: 0,
        integration: 0,
        event: 0
    };
    const byDisposition: Partial<Record<CoverageDisposition, number>> = {};
    for (const item of items) {
        bySurface[item.surface]++;
        byDisposition[item.disposition] =
            (byDisposition[item.disposition] ?? 0) + 1;
    }
    return {items: items.length, bySurface, byDisposition};
}

export function filterKey(input: ListOperationCoverageInput): string {
    return createHash('sha256')
        .update(
            JSON.stringify({
                surface: input.surface ?? null,
                disposition: input.disposition ?? null,
                query: input.query ?? ''
            })
        )
        .digest('base64url')
        .slice(0, 16);
}

export function encodeCursor(offset: number, key: string): string {
    return Buffer.from(JSON.stringify({offset, key})).toString('base64url');
}
