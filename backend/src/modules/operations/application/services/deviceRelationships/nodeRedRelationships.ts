import {Injectable} from '@nestjs/common';

import {AutomationFacade} from '../../../../automation/public/facade/automation.facade';
import {AutomationNodeRedRelationshipsFacade} from '../../../../automation/public/facade/automation.nodeRedRelationships.facade';
import {
    nodeRedFlowMeta,
    nodeRedNodeMeta
} from '../../utils/deviceRelationships/relationshipRedaction';

import type {DeviceRelationshipInclude} from '../../../../../types/api/device';
import type {NodeRedScopeResolver} from '../../../../automation/public/types/automation.nodeRed.types';
import type {
    RelationshipAutomationFlowFact,
    RelationshipAutomationNodeFact
} from '../../utils/deviceRelationships/types';

interface NodeRedRelationshipInput {
    organizationId: string | undefined;
    centerExternalId: string;
    includes: ReadonlySet<DeviceRelationshipInclude>;
    /** Same test as automation.List: may manage automations on this Node-RED. */
    canReadAutomations: boolean;
}

interface NodeRedFlowGraph {
    flows: RelationshipAutomationFlowFact[];
    nodes: RelationshipAutomationNodeFact[];
}

type FlowRecord = Record<string, unknown>;

/** What NodeRedRelationships offers its takers. */
export interface NodeRedRelationshipsContract
    extends Pick<NodeRedRelationships, 'loadNodeRedRelationshipFacts'> {}

@Injectable()
export class NodeRedRelationships implements NodeRedRelationshipsContract {
    public constructor(
        private readonly automation: AutomationFacade,
        private readonly nodeRedFlows: AutomationNodeRedRelationshipsFacade
    ) {}

    public async loadNodeRedRelationshipFacts(
        input: NodeRedRelationshipInput
    ): Promise<NodeRedFlowGraph> {
        if (
            !input.includes.has('automations') ||
            !input.canReadAutomations ||
            !this.automation.nodeRedAvailable()
        ) {
            return emptyNodeRedGraph();
        }
        const records = await this.readNodeRedFlowRecords();
        const resolve = await this.nodeRedFlows.scopeResolverFor({
            organizationId: input.organizationId,
            scopes: records
                .filter((record) => this.isAutomationNodeRecord(record))
                .map((record) => this.nodeRedFlows.nodeTargetScope(record))
        });
        return this.nodeRedGraphForDevice({
            records,
            centerExternalId: input.centerExternalId,
            resolve,
            nodeRedFlows: this.nodeRedFlows
        });
    }

    // Node-RED keeps flows in its own volume; its admin API is the only reader
    // that sees what is actually deployed. The cache logs a failed read.
    private async readNodeRedFlowRecords(): Promise<FlowRecord[]> {
        return (await this.nodeRedFlows.readCachedFlows()).records;
    }

    private nodeRedGraphForDevice(input: DeviceGraphInput): NodeRedFlowGraph {
        const nodes = this.nodeFactsForDevice(input);
        const flowIds = new Set(nodes.map((node) => node.flowId));
        return {
            flows: this.flowFacts(input.records).filter((flow) =>
                flowIds.has(flow.id)
            ),
            nodes
        };
    }

    private flowFacts(
        records: readonly FlowRecord[]
    ): RelationshipAutomationFlowFact[] {
        return records
            .filter((record) => this.isTabRecord(record))
            .map((record) => ({
                id: stringValue(record.id) ?? 'unknown-flow',
                label:
                    stringValue(record.label, record.name) ?? 'Node-RED flow',
                disabled: booleanValue(record.disabled) ?? false,
                targetExternalIds: [],
                meta: nodeRedFlowMeta()
            }));
    }

    private nodeFactsForDevice(
        input: DeviceGraphInput
    ): RelationshipAutomationNodeFact[] {
        const tabLabels = this.flowLabelIndex(input.records);
        return input.records
            .filter((record) => this.isAutomationNodeRecord(record))
            .map((record) =>
                nodeFact({
                    record,
                    nodeRedFlows: input.nodeRedFlows,
                    tabLabels,
                    targets: nodeTargetsSeenFromCenter({input, record})
                })
            )
            .filter((fact) =>
                fact.targetExternalIds.includes(input.centerExternalId)
            );
    }

    private flowLabelIndex(
        records: readonly FlowRecord[]
    ): Map<string, string> {
        const labels = new Map<string, string>();
        for (const record of records.filter((record) =>
            this.isTabRecord(record)
        )) {
            const id = stringValue(record.id);
            if (!id) continue;
            labels.set(id, stringValue(record.label, record.name) ?? id);
        }
        return labels;
    }

    private isTabRecord(record: FlowRecord): boolean {
        return this.nodeRedFlows.isFlowTab(record);
    }

    private isAutomationNodeRecord(record: FlowRecord): boolean {
        return this.nodeRedFlows.isActingFleetManagerNode(
            stringValue(record.type)
        );
    }
}

function emptyNodeRedGraph(): NodeRedFlowGraph {
    return {flows: [], nodes: []};
}

interface DeviceGraphInput {
    records: readonly FlowRecord[];
    centerExternalId: string;
    resolve: NodeRedScopeResolver;
    nodeRedFlows: AutomationNodeRedRelationshipsFacade;
}

// Named devices stay as edges. Group, place, tag and fleet members add only
// the center: a fleet-wide node must not pull every device into the graph.
function nodeTargetsSeenFromCenter(args: {
    input: DeviceGraphInput;
    record: FlowRecord;
}): string[] {
    const scope = args.input.nodeRedFlows.nodeTargetScope(args.record);
    const center = args.input.centerExternalId;
    const reachesCenter = args.input.resolve(scope).includes(center);
    const named = scope.deviceIds;
    return reachesCenter && !named.includes(center)
        ? [...named, center]
        : named;
}

function nodeFact(args: {
    record: FlowRecord;
    nodeRedFlows: AutomationNodeRedRelationshipsFacade;
    tabLabels: ReadonlyMap<string, string>;
    targets: string[];
}): RelationshipAutomationNodeFact {
    const {record, tabLabels} = args;
    const nodeKind = stringValue(record.type) ?? 'node';
    const flowId = stringValue(record.z) ?? 'unknown-flow';
    return {
        id: stringValue(record.id) ?? `${flowId}:${nodeKind}`,
        flowId,
        label: stringValue(record.name) ?? readableNodeKind(nodeKind),
        nodeKind,
        operation: nodeOperation(record),
        targetExternalIds: args.targets,
        eventNames: nodeEventNames(record, args.nodeRedFlows),
        meta: nodeRedNodeMeta({flowLabel: tabLabels.get(flowId) ?? flowId})
    };
}

function nodeOperation(record: FlowRecord): string | undefined {
    return stringValue(record.operation);
}

function nodeEventNames(
    record: FlowRecord,
    nodeRedFlows: AutomationNodeRedRelationshipsFacade
): string[] {
    return nodeRedFlows.idsFromCsv(record.events);
}

function readableNodeKind(kind: string): string {
    return kind.replace(/^fm-/, 'FM ').replaceAll('-', ' ');
}

function stringValue(...values: unknown[]): string | undefined {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

function booleanValue(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
}
