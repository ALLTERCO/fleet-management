// Flow readers for the device relationship graph: forward to the flow cache, catalog, scope members or flow helper.
import {Injectable} from '@nestjs/common';

import {FlowCache} from '../../application/services/nodeRed/flowCache';
import {FlowCatalog} from '../../application/services/nodeRed/flowCatalog';
import {FlowScopeMembers} from '../../application/services/nodeRed/flowScopeMembers';
import {isFlowTab} from '../../application/utils/automationFlowCatalog.util';
import {
    idsFromCsv,
    nodeTargetScope
} from '../../application/utils/nodeRed/flowDeviceIds.utils';

import type {
    NodeRedCachedFlows,
    NodeRedFlowRecord,
    NodeRedScopeResolver,
    NodeRedTargetScope
} from '../types/automation.nodeRed.types';

/** Node-RED flows as the relationship graph reads them. */
@Injectable()
export class AutomationNodeRedRelationshipsFacade {
    public constructor(
        private readonly flowCache: FlowCache,
        private readonly flowCatalog: FlowCatalog,
        private readonly flowScopeMembers: FlowScopeMembers
    ) {}

    /** Forwards to FlowCache.readCachedFlows. */
    public readCachedFlows(): Promise<NodeRedCachedFlows> {
        return this.flowCache.readCachedFlows();
    }

    /** Forwards to FlowCatalog.isActingFleetManagerNode. */
    public isActingFleetManagerNode(type: unknown): boolean {
        return this.flowCatalog.isActingFleetManagerNode(type);
    }

    /** Forwards to FlowScopeMembers.scopeResolverFor. */
    public scopeResolverFor(input: {
        organizationId: string | undefined;
        scopes: readonly NodeRedTargetScope[];
    }): Promise<NodeRedScopeResolver> {
        return this.flowScopeMembers.scopeResolverFor(input);
    }

    /** Forwards to flowCatalog.isFlowTab: a tab is one automation. */
    public isFlowTab(record: NodeRedFlowRecord): boolean {
        return isFlowTab(record);
    }

    /** Forwards to flowDeviceIds.nodeTargetScope. */
    public nodeTargetScope(record: NodeRedFlowRecord): NodeRedTargetScope {
        return nodeTargetScope(record);
    }

    /** Forwards to flowDeviceIds.idsFromCsv. */
    public idsFromCsv(value: unknown): string[] {
        return idsFromCsv(value);
    }
}
