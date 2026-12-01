import type {CoverageDisposition} from './aiAssistantOperationCoverageData.types';

export type OperationCoverageSurface = 'rpc' | 'http' | 'integration' | 'event';

export interface RpcInventoryRow {
    namespace: string;
    method: string;
    kind: string;
    env: string;
    sourceFile: string;
    sourceLine: number;
}

export interface HttpInventoryRow {
    method: string;
    path: string;
    sourceFile: string;
    sourceLine: number;
    authModel?: string;
}

export interface EventInventoryRow {
    eventName: string;
    sourceFile: string;
    sourceLine: number;
}

export interface CatalogMethodRow {
    fullMethod: string;
    safety?: {readOnlyHint?: boolean};
}

export interface OperationCoverageSnapshotInput {
    rpcInventory: {methods: RpcInventoryRow[]};
    httpInventory: {routes: HttpInventoryRow[]};
    eventInventory: {events: EventInventoryRow[]};
    catalogMethods: CatalogMethodRow[];
    webMountSource?: string;
}

export interface OperationCoverageItem {
    identity: string;
    surface: OperationCoverageSurface;
    disposition: CoverageDisposition;
    operation: string;
    effectivePath?: string;
    tool?: string;
    method?: string;
    evidence: string;
    rationale: string;
    action: string;
}

export interface OperationCoverageReport {
    schemaVersion: 2;
    status: 'complete' | 'incomplete';
    items: OperationCoverageItem[];
    unclassified: string[];
    totals: {
        items: number;
        bySurface: Record<OperationCoverageSurface, number>;
        byDisposition: Partial<Record<CoverageDisposition, number>>;
    };
}

export interface ListOperationCoverageInput {
    surface?: OperationCoverageSurface;
    disposition?: CoverageDisposition;
    query?: string;
    limit?: number;
    cursor?: string;
}

export interface ListOperationCoverageOptions {
    maxBytes?: number;
    maxRows?: number;
}
