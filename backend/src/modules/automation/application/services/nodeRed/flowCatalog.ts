// Built from the node package: a name-prefix test counted third-party `fm-*` nodes and missed renamed ones.

import * as fs from 'node:fs';
import * as path from 'node:path';

import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

// Every method lists fm-rpc (the raw fallback) plus usually a specific node, which is what a person would drag in.
const GENERIC_NODE_TYPE = 'fm-rpc';

interface CatalogShape {
    nodes?: {key?: string}[];
    methods?: {fullMethod?: string; nodeKeys?: string[]}[];
}

/** What FlowCatalog offers its takers. */
interface FlowCatalogContract
    extends Pick<
        FlowCatalog,
        | 'fleetManagerNodeTypes'
        | 'isFleetManagerNode'
        | 'isActingFleetManagerNode'
        | 'nodeTypeForMethod'
    > {}

@Injectable()
export class FlowCatalog implements FlowCatalogContract {
    // Four levels up from src/modules/nodeRed and dist/modules/nodeRed.
    private static readonly CATALOG_PATH = path.resolve(
        __dirname,
        '../../../../../../..',
        'docs/generated/node-red-catalog.json'
    );

    // Config holders and entry points act on no device; fm-target counts: it names the next node's devices.
    private static readonly NON_ACTING_NODE_TYPES: ReadonlySet<string> =
        new Set(['fm-server', 'fm-webhook-in']);

    private readonly logger = getLogger('node-red-catalog');

    private cached: CatalogShape | null = null;

    private nodeTypes: ReadonlySet<string> | null = null;

    private methodNodes: ReadonlyMap<string, string> | null = null;

    private catalog(): CatalogShape {
        if (this.cached) return this.cached;
        try {
            this.cached = JSON.parse(
                fs.readFileSync(FlowCatalog.CATALOG_PATH, 'utf8')
            ) as CatalogShape;
        } catch (error) {
            // No catalog: stay empty rather than guess, but say so; silence would hide every device link to a flow.
            this.logMissingCatalog(error);
            this.cached = {};
        }
        return this.cached;
    }

    private logMissingCatalog(error: unknown): void {
        this.logger.warn(
            'Node-RED catalog %s could not be read; flows will not show which devices they use',
            FlowCatalog.CATALOG_PATH,
            {err: error}
        );
    }

    fleetManagerNodeTypes(): ReadonlySet<string> {
        if (this.nodeTypes) return this.nodeTypes;
        this.nodeTypes = new Set(
            (this.catalog().nodes ?? [])
                .map((n) => String(n.key ?? ''))
                .filter(Boolean)
        );
        return this.nodeTypes;
    }

    isFleetManagerNode(type: unknown): boolean {
        return this.fleetManagerNodeTypes().has(String(type ?? ''));
    }

    /** One of ours that does something to the fleet. */
    isActingFleetManagerNode(type: unknown): boolean {
        const key = String(type ?? '');
        return (
            this.isFleetManagerNode(key) &&
            !FlowCatalog.NON_ACTING_NODE_TYPES.has(key)
        );
    }

    private methodNodeIndex(): ReadonlyMap<string, string> {
        if (this.methodNodes) return this.methodNodes;
        const index = new Map<string, string>();
        for (const method of this.catalog().methods ?? []) {
            const full = String(method.fullMethod ?? '');
            if (!full) continue;
            const keys = (method.nodeKeys ?? []).map(String);
            // Prefer the specific node; fall back to the raw RPC node.
            index.set(
                full.toLowerCase(),
                keys.find((key) => key !== GENERIC_NODE_TYPE) ??
                    GENERIC_NODE_TYPE
            );
        }
        this.methodNodes = index;
        return this.methodNodes;
    }

    /** Null stops a made-up method reaching a deploy; the catalog holds every real one, so never guess. */
    nodeTypeForMethod(method: string): string | null {
        return this.methodNodeIndex().get(method.trim().toLowerCase()) ?? null;
    }
}
