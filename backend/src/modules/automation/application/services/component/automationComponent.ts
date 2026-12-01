// Validates, calls and returns only; the rules live in modules/nodeRed so the editor and API cannot disagree.

import {
    AUTOMATION_CREATE_PARAMS_SCHEMA,
    AUTOMATION_DESCRIBE,
    AUTOMATION_GRAPH_CREATE_PARAMS_SCHEMA,
    AUTOMATION_GRAPH_UPDATE_PARAMS_SCHEMA,
    AUTOMATION_UPDATE_PARAMS_SCHEMA,
    type AutomationCreateParams,
    type AutomationEngine,
    type AutomationGraphCreateParams,
    type AutomationGraphUpdateParams,
    type AutomationUpdateParams
} from '@contracts/automation';
import {
    AutomationDeleteParamsSchemaDto,
    AutomationGetActivityParamsSchemaDto,
    AutomationGetParamsSchemaDto,
    AutomationGetStatusParamsSchemaDto,
    AutomationGraphDeleteParamsSchemaDto,
    AutomationGraphGetParamsSchemaDto,
    AutomationGraphReadPageParamsSchemaDto,
    AutomationGraphValidateParamsSchemaDto,
    AutomationListEnginesParamsSchemaDto,
    AutomationListParamsSchemaDto,
    AutomationReportActivityParamsSchemaDto,
    AutomationSetEnabledParamsSchemaDto
} from '@contracts/automation.params.dto';
import {Injectable} from '@nestjs/common';
import Component from '@platform/rpc/component/Component';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {canManageThisNodeRed} from '../../../../identity-access/application/services/component/authzPermissions';
import {
    assertCurrentRevision,
    graphFromFlowObject,
    invalidGraphOffset,
    knownSubflowIds,
    newNodeId
} from '../../utils/automationComponent.util';
import {readFlowGraphPage} from '../../utils/automationFlowGraph.util';
import {describeFlowChange, findFlow} from '../../utils/automationFlows.util';
import {nodeConfigurationValidationCoverage} from '../../utils/automationNodeConfigurationRules.util';
import {NODE_RED_WRONG_ORGANIZATION} from '../../utils/automationOrgLock.util';
import {isNodeRedServiceSender} from '../../utils/nodeRed/serviceIdentity.utils';
import {ActivityStore} from '../nodeRed/activityStore';
import {nodeRedAvailable} from '../nodeRed/available';
import {
    createFlowGraph,
    deleteFlowGraph,
    putFlowGraph,
    ReferencedGlobalGraphRecord,
    readFlowGraph,
    restoreRedactedGraph,
    UnresolvedGraphRedaction,
    validateFlowGraph
} from '../nodeRed/flowGraph';
import {
    existingNodeIds,
    FlowRecipe,
    parseAction,
    parseTarget,
    parseTrigger,
    readRecipe
} from '../nodeRed/flowRecipe';
import {FlowScopeMembers} from '../nodeRed/flowScopeMembers';
import {Flows, withFlowEnabled} from '../nodeRed/flows';
import {
    createNodeRedFlow,
    deployNodeRedFlows,
    fetchNodeRedFlows,
    NodeRedFlowClient,
    NodeRedRequestError,
    updateNodeRedFlow
} from '../nodeRed/nodeRedFlowClient';
import {NodeRedStatusProbe} from '../nodeRed/nodeRedStatusProbe';
import {OrgLock} from '../nodeRed/orgLock';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {NodeRedFlow} from '../../../public/types/automation.nodeRed.types';
import type {InstalledNodeRed} from '../../types/automationFlowClient.types';
import type {AutomationRecipe} from '../../types/automationFlowRecipe.types';

// "No Node-RED here" and "no such automation" send an operator two different places. Say which.
function assertNodeRedPresent(): void {
    if (!nodeRedAvailable()) {
        throw new Error('Node-RED is not installed or not enabled');
    }
}

// Only engine today; a second one's options go in a sibling hash keyed by this value, not an opaque bag.
const NODE_RED: AutomationEngine = 'node_red';

function assertValidGraph(
    graph: AutomationGraphCreateParams['graph'],
    flowId: string | undefined,
    installed: InstalledNodeRed,
    records: readonly Record<string, unknown>[]
): void {
    const issues = validateFlowGraph(graph, flowId, {
        installedNodeTypes: installed.types,
        nodeDefinitions: installed.definitions,
        knownSubflowIds: knownSubflowIds(records, flowId),
        knownConfigurationRecords:
            flowId === 'global' ? [] : readFlowGraph(records, 'global')?.configs
    });
    if (issues.length === 0) return;
    throw RpcError.InvalidParams(
        'Node-RED graph failed validation',
        issues.map((issue) => ({
            field: issue.path,
            error: issue.message,
            code: issue.code
        }))
    );
}

@Injectable()
export class AutomationComponent extends Component<any> {
    constructor(
        private readonly activityStore: ActivityStore,
        private readonly flowClient: NodeRedFlowClient,
        private readonly statusProbe: NodeRedStatusProbe,
        private readonly flowSet: Flows,
        private readonly flowRecipe: FlowRecipe,
        private readonly flowScopeMembers: FlowScopeMembers,
        private readonly orgLock: OrgLock
    ) {
        super('automation', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    // Groups, places, tags and the fleet expand to the caller organization's devices.
    private async summarizeFlowsWithMembers(
        sender: Caller
    ): Promise<NodeRedFlow[]> {
        const payload = await fetchNodeRedFlows();
        const resolve = await this.flowScopeMembers.scopeResolverFor({
            organizationId: sender.getOrganizationId(),
            scopes: this.flowSet.actingNodeScopes(payload.flows)
        });
        return this.flowSet.summarizeFlowSet(payload, resolve);
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canManageThisNodeRed(
        this: AutomationComponent,
        sender: Caller
    ): boolean {
        return canManageThisNodeRed(sender);
    }

    // Activity comes from the nodes themselves, never from a person.
    private static isThisNodeRedService(
        this: AutomationComponent,
        sender: Caller
    ): boolean {
        return (
            isNodeRedServiceSender(sender) &&
            this.orgLock.nodeRedOrgAllows(sender.getOrganizationId())
        );
    }

    // Same reason code as the editor proxy, so the UI can name the problem.
    override permissionDeniedError(sender: Caller): RpcError {
        const wrongOrganization =
            sender.isAuthenticated() &&
            !this.orgLock.nodeRedOrgAllows(sender.getOrganizationId());
        if (!wrongOrganization) {
            return super.permissionDeniedError(sender);
        }
        return RpcError.Domain('PermissionDenied', {
            message: 'This Node-RED belongs to another organization.',
            details: {reason: NODE_RED_WRONG_ORGANIZATION}
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return AUTOMATION_DESCRIBE;
    }

    @Component.Expose('List', {params: AutomationListParamsSchemaDto})
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async list(v: AutomationListParamsSchemaDto, sender: Caller) {
        if (!nodeRedAvailable()) {
            return {
                items: [],
                available: false,
                note: 'Node-RED is not installed or not enabled on this Fleet Manager.'
            };
        }
        // An unknown engine filter yields an empty list, never Node-RED's automations by mistake.
        if (v.engine !== undefined && v.engine !== NODE_RED) {
            return {items: [], available: true};
        }
        const flows = await this.summarizeFlowsWithMembers(sender);
        const items = (
            v.includeDisabled === false
                ? flows.filter((flow) => !flow.disabled)
                : flows
        ).map((flow) => ({...flow, engine: NODE_RED}));
        return {items, available: true};
    }

    // Polled by the nodes after each run; failures still reach the audit log.
    @Component.NoAudit
    @Component.Expose('ReportActivity', {
        params: AutomationReportActivityParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.isThisNodeRedService)
    reportActivity(v: AutomationReportActivityParamsSchemaDto) {
        this.activityStore.record(v);
        return {recorded: true};
    }

    @Component.Expose('GetActivity', {
        params: AutomationGetActivityParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    getActivity(v: AutomationGetActivityParamsSchemaDto) {
        return {items: this.activityStore.read(v.flowId)};
    }

    // Polled by the UI; the probe answer is cached, so no audit row per poll.
    @Component.NoAudit
    @Component.Expose('GetStatus', {params: AutomationGetStatusParamsSchemaDto})
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async rpcGetStatus(_params: AutomationGetStatusParamsSchemaDto) {
        return await this.statusProbe.readNodeRedStatus();
    }

    @Component.Expose('ListEngines', {
        params: AutomationListEnginesParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async listEngines(_params: AutomationListEnginesParamsSchemaDto) {
        // Takes nothing, and says so: a caller passing an engine filter is confusing this with List and is told.
        const available = nodeRedAvailable();
        return {
            items: [
                {
                    engine: NODE_RED,
                    label: 'Node-RED',
                    available,
                    canCreate: available,
                    canEdit: available,
                    ...(available
                        ? {}
                        : {
                              note: 'Node-RED is not installed or not enabled on this Fleet Manager.'
                          })
                }
            ]
        };
    }

    @Component.Expose('Get', {params: AutomationGetParamsSchemaDto})
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async get(v: AutomationGetParamsSchemaDto) {
        assertNodeRedPresent();
        const payload = await fetchNodeRedFlows();
        const flow = findFlow(this.flowSet.summarizeFlowSet(payload), v.flowId);
        if (!flow) throw new Error(`no automation with id ${v.flowId}`);
        const recipe = readRecipe(payload.flows ?? [], v.flowId);
        return {
            flowId: flow.id,
            engine: NODE_RED,
            label: flow.label,
            disabled: flow.disabled,
            nodeCount: flow.nodeCount,
            usesFleetManager: flow.usesFleetManager,
            // False means built by hand: only the editor can change it safely; SetEnabled and Delete still work.
            editable: recipe !== null,
            ...(recipe ? {recipe} : {})
        };
    }

    @Component.Expose('Graph.Get', {params: AutomationGraphGetParamsSchemaDto})
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async getGraph(v: AutomationGraphGetParamsSchemaDto) {
        assertNodeRedPresent();
        const payload = await fetchNodeRedFlows();
        const graph = readFlowGraph(payload.flows, v.flowId);
        if (!graph) throw DomainError.notFound('automation graph', v.flowId);
        return {flowId: v.flowId, revision: payload.rev, complete: true, graph};
    }

    @Component.Expose('Graph.ReadPage', {
        params: AutomationGraphReadPageParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async readGraphPage(v: AutomationGraphReadPageParamsSchemaDto) {
        assertNodeRedPresent();
        const offset = v.offset ?? 0;
        if (offset > 0 && !v.expectedRevision) {
            invalidGraphOffset(
                'expectedRevision is required after the first graph page'
            );
        }
        const payload = await fetchNodeRedFlows();
        if (v.expectedRevision) {
            assertCurrentRevision(payload.rev, v.expectedRevision);
        }
        const graph = readFlowGraph(payload.flows, v.flowId);
        if (!graph) throw DomainError.notFound('automation graph', v.flowId);
        try {
            return {
                flowId: v.flowId,
                revision: payload.rev,
                ...readFlowGraphPage(graph, offset, v.limit ?? 100)
            };
        } catch (error) {
            if (error instanceof RangeError) invalidGraphOffset(error.message);
            throw error;
        }
    }

    @Component.Expose('Graph.Validate', {
        params: AutomationGraphValidateParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async validateGraph(v: AutomationGraphValidateParamsSchemaDto) {
        assertNodeRedPresent();
        const [payload, installed] = await Promise.all([
            fetchNodeRedFlows(),
            this.flowClient.fetchInstalledNodeRed()
        ]);
        const issues = validateFlowGraph(v.graph, v.flowId, {
            installedNodeTypes: installed.types,
            nodeDefinitions: installed.definitions,
            knownSubflowIds: knownSubflowIds(payload.flows, v.flowId),
            knownConfigurationRecords:
                v.flowId === 'global'
                    ? []
                    : readFlowGraph(payload.flows, 'global')?.configs
        });
        return {
            valid: issues.length === 0,
            issues,
            coverage: nodeConfigurationValidationCoverage(
                installed.types,
                installed.definitions
            )
        };
    }

    @Component.Expose('Graph.Create')
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async createGraph(params: unknown) {
        const v = validateOrThrow<AutomationGraphCreateParams>(
            params,
            AUTOMATION_GRAPH_CREATE_PARAMS_SCHEMA
        );
        assertNodeRedPresent();
        const [payload, installed] = await Promise.all([
            fetchNodeRedFlows(),
            this.flowClient.fetchInstalledNodeRed()
        ]);
        assertValidGraph(v.graph, undefined, installed, payload.flows);
        let flowId = newNodeId();
        const ids = new Set(payload.flows.map((record) => String(record.id)));
        while (ids.has(flowId)) flowId = newNodeId();
        const next = createFlowGraph(payload.flows, flowId, v.graph);
        const revision = await AutomationComponent.deployGraph(
            payload.rev,
            next
        );
        return {
            flowId,
            revision,
            summary: `Created the Node-RED graph "${String(v.graph.properties.label)}".`
        };
    }

    @Component.Expose('Graph.Update')
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async updateGraph(params: unknown) {
        const v = validateOrThrow<AutomationGraphUpdateParams>(
            params,
            AUTOMATION_GRAPH_UPDATE_PARAMS_SCHEMA
        );
        assertNodeRedPresent();
        const [payload, installed] = await Promise.all([
            fetchNodeRedFlows(),
            this.flowClient.fetchInstalledNodeRed()
        ]);
        assertValidGraph(v.graph, v.flowId, installed, payload.flows);
        const current = readFlowGraph(payload.flows, v.flowId);
        if (!current) {
            throw RpcError.NotFound('automation graph', v.flowId);
        }
        assertCurrentRevision(payload.rev, v.expectedRevision);
        const next = AutomationComponent.replaceGraph(
            payload.flows,
            v.flowId,
            AutomationComponent.restoreStoredGraphValues(v.graph, current)
        );
        const revision = await AutomationComponent.deployGraph(
            payload.rev,
            next
        );
        return {
            flowId: v.flowId,
            revision,
            summary: `Updated the Node-RED graph ${v.flowId}.`
        };
    }

    @Component.Expose('Graph.Delete', {
        params: AutomationGraphDeleteParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async deleteGraph(v: AutomationGraphDeleteParamsSchemaDto) {
        assertNodeRedPresent();
        const payload = await fetchNodeRedFlows();
        if (!readFlowGraph(payload.flows, v.flowId)) {
            throw DomainError.notFound('automation graph', v.flowId);
        }
        assertCurrentRevision(payload.rev, v.expectedRevision);
        const next = deleteFlowGraph(payload.flows, v.flowId);
        const revision = await AutomationComponent.deployGraph(
            payload.rev,
            next
        );
        return {
            flowId: v.flowId,
            revision,
            summary: `Deleted the Node-RED graph ${v.flowId}.`
        };
    }

    @Component.Expose('Create')
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async create(params: unknown) {
        const v = validateOrThrow<AutomationCreateParams>(
            params,
            AUTOMATION_CREATE_PARAMS_SCHEMA
        );
        assertNodeRedPresent();
        if (v.engine !== undefined && v.engine !== NODE_RED) {
            throw new Error(
                `this Fleet Manager cannot run ${v.engine} automations`
            );
        }
        const recipe: AutomationRecipe = {
            name: v.name,
            when: parseTrigger(v.when),
            who: parseTarget(v.who),
            what: parseAction(v.what)
        };
        const [payload, installed] = await Promise.all([
            fetchNodeRedFlows(),
            this.flowClient.fetchInstalledNodeRed()
        ]);
        const flow = this.flowRecipe.buildRecipeFlow(recipe, {
            existing: payload.flows ?? [],
            newId: newNodeId
        });
        assertValidGraph(
            graphFromFlowObject(flow),
            undefined,
            installed,
            payload.flows
        );
        // Node-RED assigns the real id and rewrites every node's z to match.
        const flowId = await createNodeRedFlow(flow);
        return {
            flowId,
            summary: `Created the automation "${recipe.name}". It runs from now on.`
        };
    }

    @Component.Expose('Update')
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async update(params: unknown) {
        const v = validateOrThrow<AutomationUpdateParams>(
            params,
            AUTOMATION_UPDATE_PARAMS_SCHEMA
        );
        assertNodeRedPresent();
        const [payload, installed] = await Promise.all([
            fetchNodeRedFlows(),
            this.flowClient.fetchInstalledNodeRed()
        ]);
        const existing = payload.flows ?? [];
        const flow = findFlow(this.flowSet.summarizeFlowSet(payload), v.flowId);
        if (!flow) throw RpcError.NotFound('automation', v.flowId);
        const current = readRecipe(existing, v.flowId);
        // Refusing beats guessing: rewriting a hand-built flow into the recipe shape would silently delete nodes.
        if (!current) {
            throw new Error(
                `automation ${v.flowId} was not built from a recipe; change it in the Node-RED editor`
            );
        }
        // Anything omitted keeps what it had.
        const next: AutomationRecipe = {
            name: v.name ?? current.name,
            when: v.when ? parseTrigger(v.when) : current.when,
            who: v.who ? parseTarget(v.who) : current.who,
            what: v.what ? parseAction(v.what) : current.what
        };
        const updatedFlow = {
            ...this.flowRecipe.buildRecipeFlow(next, {
                existing,
                newId: newNodeId,
                flowId: v.flowId,
                // Keeping the node ids makes this an edit in the editor, not a delete plus an unrelated add.
                keep: existingNodeIds(existing, v.flowId)
            }),
            disabled: flow.disabled
        };
        assertValidGraph(
            graphFromFlowObject(updatedFlow),
            v.flowId,
            installed,
            existing
        );
        await updateNodeRedFlow(v.flowId, updatedFlow);
        return {
            flowId: v.flowId,
            summary: `Changed the automation "${next.name}".`
        };
    }

    @Component.Expose('SetEnabled', {
        params: AutomationSetEnabledParamsSchemaDto
    })
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async setEnabled(v: AutomationSetEnabledParamsSchemaDto) {
        const {payload, flow} = await this.#readFlow(v.flowId);
        // Only the tab's own `disabled` changes; rewriting per-node disables would undo choices made inside.
        await AutomationComponent.deployGraph(
            payload.rev,
            withFlowEnabled(payload.flows, v.flowId, v.enabled)
        );
        return {
            flowId: v.flowId,
            summary: describeFlowChange(
                v.enabled ? 'enable' : 'disable',
                flow,
                v.flowId
            )
        };
    }

    @Component.Expose('Delete', {params: AutomationDeleteParamsSchemaDto})
    @Component.CheckPermissions(AutomationComponent.canManageThisNodeRed)
    async delete(v: AutomationDeleteParamsSchemaDto) {
        const {payload, flow} = await this.#readFlow(v.flowId);
        await AutomationComponent.deployGraph(
            payload.rev,
            deleteFlowGraph(payload.flows, v.flowId)
        );
        return {
            flowId: v.flowId,
            summary: describeFlowChange('delete', flow, v.flowId)
        };
    }

    // Every change names the automation first: a typo is refused, not ignored, and the summary can name it.
    async #readFlow(flowId: string) {
        assertNodeRedPresent();
        const payload = await fetchNodeRedFlows();
        const flow = findFlow(this.flowSet.summarizeFlowSet(payload), flowId);
        if (!flow) throw new Error(`no automation with id ${flowId}`);
        return {payload, flow};
    }

    protected override getDefaultConfig() {
        return {};
    }

    private static restoreStoredGraphValues(
        proposed: AutomationGraphUpdateParams['graph'],
        current: AutomationGraphUpdateParams['graph']
    ): AutomationGraphUpdateParams['graph'] {
        try {
            return restoreRedactedGraph(proposed, current);
        } catch (error) {
            if (error instanceof UnresolvedGraphRedaction) {
                throw RpcError.InvalidParams(error.message, [
                    {
                        field: 'graph',
                        error: error.message,
                        code: 'unresolved_redaction'
                    }
                ]);
            }
            throw error;
        }
    }

    private static async deployGraph(
        revision: string,
        records: Parameters<typeof deployNodeRedFlows>[1]
    ): Promise<string> {
        try {
            return await deployNodeRedFlows(revision, records);
        } catch (error) {
            if (error instanceof NodeRedRequestError && error.status === 409) {
                throw new DomainError('ResourceConflict', {
                    message: 'Node-RED graph changed during deployment'
                });
            }
            throw error;
        }
    }

    private static replaceGraph(
        records: Parameters<typeof putFlowGraph>[0],
        flowId: string,
        graph: Parameters<typeof putFlowGraph>[2]
    ) {
        try {
            return putFlowGraph(records, flowId, graph);
        } catch (error) {
            if (error instanceof ReferencedGlobalGraphRecord) {
                throw RpcError.InvalidParams(error.message, [
                    {
                        field: 'graph',
                        error: error.message,
                        code: 'referenced_global_record'
                    }
                ]);
            }
            throw error;
        }
    }
}
