import {Injectable} from '@nestjs/common';

import {OperationCoverageData} from '../../utils/ai/operationCoverageData';
import {
    ABSOLUTE_MAX_BYTES,
    ABSOLUTE_MAX_ROWS,
    DEFAULT_LIMIT,
    DEFAULT_MAX_BYTES,
    DISPOSITIONS,
    discoverMountCounts,
    encodeCursor,
    evidence,
    filterKey,
    fromDecision,
    httpKey,
    joinPath,
    SURFACES,
    totals
} from '../../utils/aiAssistantOperationCoverage.util';
import {
    coverageUnavailable,
    decodeCursor,
    invalidListInput
} from '../../utils/aiAssistantOperationCoverageAi.util';
import {rpcDecision} from '../../utils/aiAssistantOperationCoverageAi2.util';
import {coverageSourceName} from '../../utils/aiAssistantOperationCoverageData.util';

import type {
    CatalogMethodRow,
    ListOperationCoverageInput,
    ListOperationCoverageOptions,
    OperationCoverageItem,
    OperationCoverageReport,
    OperationCoverageSnapshotInput,
    OperationCoverageSurface
} from '../../types/aiAssistantOperationCoverage.types';
import type {CoverageDisposition} from '../../types/aiAssistantOperationCoverageData.types';

const MIN_MAX_BYTES = 512;

const SOURCE_MOUNTS: Readonly<Record<string, string>> = {
    'apiDocs.ts': '/api/docs',
    'assetUploadRoutes.ts': '/api',
    'auditDownload.controller.ts': '/api',
    'automationHooks.ts': '/automation-hooks',
    'authSession.ts': '/api/auth/session',
    'backupImport.ts': '/media',
    'device-proxy.ts': '/api/device-proxy',
    'emailAssetsRoutes.ts': '/api/notifications',
    'floorPlanUploadRoutes.ts': '/api/uploads',
    'grafanaAlertWebhookRoutes.ts': '/api/grafana',
    'mcp.ts': '/mcp',
    'mediaRoutes.ts': '/media',
    'nodeRedProxy.ts': '/node-red',
    'oauthEmail.ts': '/api/oauth',
    'providerReceipts.ts': '/api/notifications',
    'tariffLivePush.ts': '/api',
    'zitadelActions.ts': '/api/zitadel/actions'
};

/** What OperationCoverage offers its takers. */
interface OperationCoverageContract
    extends Pick<OperationCoverage, 'buildOperationCoverage'> {}

@Injectable()
export class OperationCoverage implements OperationCoverageContract {
    public constructor(private readonly data: OperationCoverageData) {}

    public buildOperationCoverage(
        snapshot: OperationCoverageSnapshotInput
    ): OperationCoverageReport {
        const catalogById = new Map(
            snapshot.catalogMethods.map((row) => [
                row.fullMethod.toLowerCase(),
                row
            ])
        );
        const items: OperationCoverageItem[] = [];
        const unclassified: string[] = [];
        this.addRpcItems(
            snapshot,
            new Set(catalogById.keys()),
            items,
            unclassified
        );
        this.addCatalogOnlyItems(snapshot, items, unclassified);
        this.addHttpItems(snapshot, items, unclassified);
        this.addEventItems(snapshot, items, unclassified);
        this.addMountItems(snapshot, items, unclassified);
        this.resolveCatalogMethods(catalogById, items, unclassified);
        items.sort((a, b) => a.identity.localeCompare(b.identity));
        unclassified.sort();
        return {
            schemaVersion: 2,
            status: unclassified.length === 0 ? 'complete' : 'incomplete',
            items,
            unclassified,
            totals: totals(items)
        };
    }

    private addRpcItems(
        snapshot: OperationCoverageSnapshotInput,
        catalogIds: Set<string>,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        for (const row of snapshot.rpcInventory.methods) {
            const operation = `${row.namespace}.${row.method}`;
            const decision = rpcDecision(row, catalogIds);
            const identity = `rpc:${operation}:${row.env}`;
            if (!decision) {
                unclassified.push(identity);
                continue;
            }
            items.push(
                fromDecision(
                    {
                        identity,
                        surface: 'rpc',
                        operation,
                        evidence: evidence(row.sourceFile, row.sourceLine)
                    },
                    decision
                )
            );
        }
    }

    private addCatalogOnlyItems(
        snapshot: OperationCoverageSnapshotInput,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        const inventoryRpcIds = new Set(
            snapshot.rpcInventory.methods.map((row) =>
                `${row.namespace}.${row.method}`.toLowerCase()
            )
        );
        for (const row of snapshot.catalogMethods) {
            if (!inventoryRpcIds.has(row.fullMethod.toLowerCase())) {
                if (!this.data.reviewedCatalogOnlyMethods.has(row.fullMethod)) {
                    unclassified.push(`catalog-without-rpc:${row.fullMethod}`);
                    continue;
                }
                items.push({
                    identity: `rpc:${row.fullMethod}:catalog-only`,
                    surface: 'rpc',
                    disposition: 'mcp_catalog_method',
                    operation: row.fullMethod,
                    tool: 'get_api_method',
                    method: row.fullMethod,
                    evidence: 'docs/generated/api-catalog.json',
                    rationale:
                        'This described aggregate component is catalogued even though the RPC inventory scanner does not emit its component source.',
                    action: 'Use get_api_method, then call fm_read.'
                });
            }
        }
    }

    private addHttpItems(
        snapshot: OperationCoverageSnapshotInput,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        const observedHttpKeys = new Set<string>();
        const sourceOfName = new Map<string, string>();
        for (const row of snapshot.httpInventory.routes) {
            const key = httpKey(row);
            observedHttpKeys.add(key);
            const name = coverageSourceName(row.sourceFile);
            // Two files sharing a name would share decisions; refuse instead of guessing.
            const owner = sourceOfName.get(name) ?? row.sourceFile;
            sourceOfName.set(name, owner);
            const decision =
                owner === row.sourceFile
                    ? this.data.httpDecisions.get(key)
                    : undefined;
            const identity = `http:${row.method}:${row.sourceFile}:${row.path}`;
            if (!decision) {
                unclassified.push(identity);
                continue;
            }
            items.push(
                fromDecision(
                    {
                        identity,
                        surface: 'http',
                        operation: `${row.method} ${row.path}`,
                        effectivePath: joinPath(SOURCE_MOUNTS[name], row.path),
                        evidence: evidence(row.sourceFile, row.sourceLine)
                    },
                    decision
                )
            );
        }
        for (const key of this.data.httpDecisions.keys()) {
            if (!observedHttpKeys.has(key))
                unclassified.push(`stale-http:${key}`);
        }
    }

    private addEventItems(
        snapshot: OperationCoverageSnapshotInput,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        const observedEvents = new Set<string>();
        for (const row of snapshot.eventInventory.events) {
            observedEvents.add(row.eventName);
            const decision = this.data.eventDecisions.get(row.eventName);
            const identity = `event:${row.eventName}:${row.sourceFile}:${row.sourceLine}`;
            if (!decision) {
                unclassified.push(identity);
                continue;
            }
            items.push(
                fromDecision(
                    {
                        identity,
                        surface: 'event',
                        operation: row.eventName,
                        evidence: evidence(row.sourceFile, row.sourceLine)
                    },
                    decision
                )
            );
        }
        for (const name of this.data.eventDecisions.keys()) {
            if (!observedEvents.has(name))
                unclassified.push(`stale-event:${name}`);
        }
    }

    private addMountItems(
        snapshot: OperationCoverageSnapshotInput,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        for (const mount of this.data.reviewedMounts) {
            items.push(
                fromDecision(
                    {
                        identity: `integration:${mount.path}`,
                        surface: 'integration',
                        operation: `MOUNT ${mount.path}`,
                        effectivePath: mount.path,
                        evidence: 'backend/src/platform/web/index.ts'
                    },
                    mount
                )
            );
        }
        if (snapshot.webMountSource !== undefined) {
            const observed = discoverMountCounts(snapshot.webMountSource);
            const reviewed = new Map(
                this.data.reviewedMounts.map((mount) => [
                    mount.path,
                    mount.expectedCount
                ])
            );
            for (const [mount, count] of observed) {
                if (reviewed.get(mount) !== count) {
                    unclassified.push(`mount:${mount}:observed-${count}`);
                }
            }
            for (const [mount, count] of reviewed) {
                if (observed.get(mount) !== count) {
                    unclassified.push(
                        `stale-mount:${mount}:expected-${count}:observed-${observed.get(mount) ?? 0}`
                    );
                }
            }
        }
    }

    private resolveCatalogMethods(
        catalogById: Map<string, CatalogMethodRow>,
        items: OperationCoverageItem[],
        unclassified: string[]
    ): void {
        for (const item of items) {
            if (!item.method) continue;
            const catalogMethod = catalogById.get(item.method.toLowerCase());
            if (!catalogMethod) {
                unclassified.push(
                    `coverage-method-not-catalogued:${item.identity}:${item.method}`
                );
                continue;
            }
            if (item.disposition === 'mcp_catalog_method') {
                item.tool = catalogMethod.safety?.readOnlyHint
                    ? 'fm_read'
                    : 'fm_write';
                item.action = `Call ${item.method} through ${item.tool}.`;
            }
        }
    }
}

function validateListInput(
    input: ListOperationCoverageInput
): Required<Pick<ListOperationCoverageInput, 'query' | 'limit'>> &
    Omit<ListOperationCoverageInput, 'query' | 'limit'> {
    const unknownKey = Object.keys(input).some(
        (key) =>
            !['surface', 'disposition', 'query', 'limit', 'cursor'].includes(
                key
            )
    );
    const surface = input.surface as unknown;
    const disposition = input.disposition as unknown;
    const rawQuery = input.query as unknown;
    const rawLimit = input.limit as unknown;
    const cursor = input.cursor as unknown;
    if (
        unknownKey ||
        (surface !== undefined &&
            (typeof surface !== 'string' ||
                !SURFACES.includes(surface as OperationCoverageSurface))) ||
        (disposition !== undefined &&
            (typeof disposition !== 'string' ||
                !DISPOSITIONS.includes(disposition as CoverageDisposition))) ||
        (rawQuery !== undefined && typeof rawQuery !== 'string') ||
        (rawLimit !== undefined &&
            (typeof rawLimit !== 'number' ||
                !Number.isInteger(rawLimit) ||
                rawLimit < 1 ||
                rawLimit > ABSOLUTE_MAX_ROWS)) ||
        (cursor !== undefined &&
            (typeof cursor !== 'string' || cursor.length > 512))
    ) {
        return invalidListInput('Invalid operation coverage parameters');
    }
    const query =
        typeof rawQuery === 'string' ? rawQuery.trim().toLowerCase() : '';
    if (query.length > 120) {
        return invalidListInput('Invalid operation coverage parameters');
    }
    return {
        ...(surface !== undefined
            ? {surface: surface as OperationCoverageSurface}
            : {}),
        ...(disposition !== undefined
            ? {disposition: disposition as CoverageDisposition}
            : {}),
        ...(cursor !== undefined ? {cursor: cursor as string} : {}),
        query,
        limit: typeof rawLimit === 'number' ? rawLimit : DEFAULT_LIMIT
    };
}

function itemMatches(
    item: OperationCoverageItem,
    input: ReturnType<typeof validateListInput>
): boolean {
    if (input.surface && item.surface !== input.surface) return false;
    if (input.disposition && item.disposition !== input.disposition)
        return false;
    if (!input.query) return true;
    return `${item.identity} ${item.operation} ${item.method ?? ''} ${item.rationale} ${item.action}`
        .toLowerCase()
        .includes(input.query);
}

export function listOperationCoverage(
    report: OperationCoverageReport,
    rawInput: ListOperationCoverageInput = {},
    options: ListOperationCoverageOptions = {}
) {
    const input = validateListInput(rawInput);
    const configuredMaxRows = options.maxRows ?? ABSOLUTE_MAX_ROWS;
    if (!Number.isInteger(configuredMaxRows) || configuredMaxRows < 1) {
        return coverageUnavailable(
            'Operation coverage row limit is unavailable'
        );
    }
    const maxRows = Math.min(ABSOLUTE_MAX_ROWS, configuredMaxRows);
    const requestedRows = Math.min(input.limit, maxRows);
    const configuredMaxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if (
        !Number.isInteger(configuredMaxBytes) ||
        configuredMaxBytes < MIN_MAX_BYTES
    ) {
        return coverageUnavailable(
            'Operation coverage byte limit is unavailable'
        );
    }
    const maxBytes = Math.min(ABSOLUTE_MAX_BYTES, configuredMaxBytes);
    const filtered = report.items.filter((item) => itemMatches(item, input));
    const key = filterKey(input);
    const offset = decodeCursor(input.cursor, key);
    if (input.cursor !== undefined && offset >= filtered.length) {
        return invalidListInput('Invalid or stale operation coverage cursor');
    }
    const items: OperationCoverageItem[] = [];
    while (
        items.length < requestedRows &&
        offset + items.length < filtered.length
    ) {
        const candidate = filtered[offset + items.length];
        const next = [...items, candidate];
        const probe = {
            items: next,
            total: filtered.length,
            nextCursor: 'x'.repeat(96),
            summary: {
                status: report.status,
                unclassified: report.unclassified.length,
                returned: next.length
            }
        };
        if (Buffer.byteLength(JSON.stringify(probe), 'utf8') > maxBytes) break;
        items.push(candidate);
    }
    if (items.length === 0 && offset < filtered.length) {
        return coverageUnavailable(
            'Operation coverage response limit cannot fit one item'
        );
    }
    const nextOffset = offset + items.length;
    return {
        items,
        total: filtered.length,
        nextCursor:
            nextOffset < filtered.length ? encodeCursor(nextOffset, key) : null,
        summary: {
            status: report.status,
            unclassified: report.unclassified.length,
            returned: items.length
        }
    };
}
