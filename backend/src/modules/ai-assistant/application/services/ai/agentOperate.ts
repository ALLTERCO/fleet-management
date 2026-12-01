// One governed path for agent action policy; admission (auth, rate) is the transport's job

import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {type WriteSummary} from '../../types/aiAssistantAutomationWriteSummary.types.js';
import {McpError} from '../../types/aiAssistantMcp.error.js';
import {AI_ASSISTANT_METRIC} from '../../types/aiAssistantMetrics.types';
import {pagesByOffset} from '../../utils/ai/aiAssistantMcpPolicy.util.js';
import {quoteForPrompt} from '../../utils/ai/promptText.js';
import {capRemember} from '../../utils/aiAssistantAgentOperate.util';
import {
    approvalReason,
    longestRemember
} from '../../utils/aiAssistantAgentOperateAi.util';
import {
    assertNotCancelled,
    assertWritable
} from '../../utils/aiAssistantAgentOperateAi2.util';
import {graphOf} from '../../utils/aiAssistantAutomationProfile.util.js';
import {assessGraph} from '../../utils/aiAssistantAutomationProfileAi.util.js';
import {standingApprovalTarget} from '../../utils/aiAssistantMcpApprovalsAi.util.js';
import {
    automationApprovalBinding,
    UNCOUNTED_DEVICE_COMMAND
} from '../../utils/aiAssistantMcpGovernance.util.js';
import {
    allowsStandingApproval,
    humanApprovalClass,
    isCredentialMethod,
    requiresHumanApproval
} from '../../utils/aiAssistantMcpGovernanceAi.util.js';
import {allowsRoutineApproval} from '../../utils/aiAssistantMcpGovernanceAi2.util.js';
import {unwrapDeviceCall} from '../../utils/aiAssistantMcpPolicy.util.js';
import {untrustedMarker} from '../../utils/aiAssistantReadEnvelope.util.js';
import {decodeCursor} from '../../utils/aiAssistantReadEnvelopeAi.util.js';
import {assertParamsValid} from '../../utils/aiAssistantWriteSummaryAi2.util.js';
import {resolveExternalSubflows} from './automationProfile.js';
import {grantStandingApproval, McpApprovals} from './mcpApprovals.js';
import {
    acquireDeviceCommandSlot,
    McpGovernance,
    recordMcpMetric
} from './mcpGovernance.js';
import {McpPolicy} from './mcpPolicy.js';
import {McpRoutineMode} from './mcpRoutineMode.js';
import {executeDurableOperation} from './operationExecution.js';
import {buildReadEnvelope} from './readEnvelope.js';
import {
    signWriteConfirmation,
    verifyWriteConfirmation
} from './writeConfirmation.js';
import {buildWriteSummary} from './writeSummary.js';

import type {McpApprovalRoute} from '@modules/audit/public/types/audit.types';
import type {OperateCaller} from '../../types/ai/types.js';
import type {
    OperateContext,
    OperateElicit
} from '../../types/aiAssistantAgentOperate.types';
import type {StandingApprovalTarget} from '../../types/aiAssistantMcpApprovals.types';
import type {
    DeviceCommandClass,
    DeviceCommandSlot,
    HumanApprovalClass
} from '../../types/aiAssistantMcpGovernance.types';
import type {
    McpApprovalChannel,
    McpApprovalOutcome
} from '../../types/aiAssistantMcpMetrics.types';
import type {CatalogEntry} from '../../types/aiAssistantMcpPolicy.types';
import type {OperationStore} from '../../types/aiAssistantOperationStore.types';
import type {VerifiedWrite} from '../../types/aiAssistantWriteConfirmation.types';
import type {WriteTarget} from '../../types/aiAssistantWriteSummary.types';

export type {OperateCaller};

interface ReadRequest {
    method: string;
    params?: Record<string, unknown>;
    // Opaque cursor from a prior truncated read; resumes the method's offset.
    cursor?: string;
}

interface WriteRequest {
    method: string;
    params?: Record<string, unknown>;
    mode?: 'prepare' | 'execute';
    idempotencyKey?: string;
}

/** The governed read, write and confirm path an agent transport calls. */
interface FleetOperator {
    operateRead(
        ctx: OperateContext,
        req: ReadRequest
    ): Promise<ReturnType<typeof buildReadEnvelope>>;
    operateWrite(ctx: OperateContext, req: WriteRequest): Promise<unknown>;
    operateConfirm(
        ctx: OperateContext,
        confirmationToken: unknown
    ): Promise<unknown>;
}

@Injectable()
export class AgentOperate implements FleetOperator {
    private readonly logger = getLogger('mcpOperate');
    private warnedLegacySelfApproval = false;

    // Tokens are named: the docs-only stdio script runs under tsx, which emits no param types
    public constructor(
        @Inject(McpApprovals) private readonly approvals: McpApprovals,
        @Inject(McpRoutineMode) private readonly routineMode: McpRoutineMode,
        @Inject(McpGovernance) private readonly governance: McpGovernance,
        @Inject(McpPolicy) private readonly policy: McpPolicy
    ) {}

    // Run any read-only Fleet Manager method, bounded and redacted for an agent.
    public async operateRead(ctx: OperateContext, req: ReadRequest) {
        // A device.Call tunnel is rewritten to the method it names, so policy judges the real acti
        const unwrapped = unwrapDeviceCall(req);
        const method = this.policy.resolveFmMethod(
            {method: unwrapped.method},
            'read',
            ctx.level,
            ctx.role ?? null
        );
        const pageable = pagesByOffset(
            this.policy.catalogEntry(method).paramsSchema
        );
        const params = {...unwrapped.params};
        let offset = Math.max(0, Number(params.offset) || 0);
        if (req.cursor !== undefined) {
            if (!pageable) {
                throw new McpError(
                    'invalid_params',
                    `${method} does not page; drop the cursor`,
                    {tool: 'fm_read', method}
                );
            }
            offset = decodeCursor(req.cursor);
            params.offset = offset;
        }
        const slot = await this.deviceCommandSlot(ctx, method, 'read');
        const result = await AgentOperate.holdingSlot(slot, () =>
            ctx.execute(method, params)
        );
        await ctx.audit({tool: 'fm_read', method, success: true});
        return buildReadEnvelope(method, result, {offset, pageable});
    }

    // Server decides run vs preview; destructive, credential and automation writes ask a human
    public async operateWrite(ctx: OperateContext, req: WriteRequest) {
        assertWritable(ctx);
        if (
            req.idempotencyKey !== undefined &&
            (typeof req.idempotencyKey !== 'string' ||
                !req.idempotencyKey.trim() ||
                req.idempotencyKey.length > 4096)
        ) {
            throw new McpError(
                'invalid_params',
                'idempotencyKey must be a nonempty string of at most 4096 characters'
            );
        }
        const unwrapped = unwrapDeviceCall(req);
        const method = this.policy.assertWritePolicy(
            {method: unwrapped.method},
            ctx.level,
            ctx.role ?? null
        );
        const params = unwrapped.params;
        if (req.idempotencyKey !== undefined && isCredentialMethod(method)) {
            throw new McpError(
                'invalid_params',
                'Credential issuance requires synchronous execution so the one-time secret is returned directly'
            );
        }
        const entry = this.policy.catalogEntry(method);
        // An explicit preview always previews, even if approved: prepare means show, never do
        if (req.mode !== 'execute') {
            if (requiresHumanApproval({method, params}, entry.safety)) {
                await noteApproval('asked', 'token');
            }
            const preview = this.confirmationRequired({
                method,
                params,
                caller: ctx.caller,
                reason: 'preview requested',
                target: await resolveWriteTarget(ctx, params),
                idempotencyKey: req.idempotencyKey
            });
            await ctx.audit({
                tool: 'fm_write',
                method,
                success: true,
                phase: 'prepare'
            });
            return preview;
        }
        let approval: McpApprovalRoute = 'none';
        if (requiresHumanApproval({method, params}, entry.safety)) {
            const decided = await this.resolveApproval(ctx, {
                method,
                params,
                entry,
                idempotencyKey: req.idempotencyKey
            });
            if ('envelope' in decided) return decided.envelope;
            approval = decided.route;
        }
        assertParamsValid(method, params, entry.paramsSchema);
        return this.executeAndAudit(
            ctx,
            {
                tool: 'fm_write',
                method,
                params,
                idempotencyKey: req.idempotencyKey,
                approval
            },
            await this.deviceCommandSlot(ctx, method, 'write')
        );
    }

    // Re-runs write policy (no bypass) and claims the token single-use, then runs.
    public async operateConfirm(
        ctx: OperateContext,
        confirmationToken: unknown
    ) {
        const action = verifyWriteConfirmation(confirmationToken, ctx.caller);
        assertWritable(ctx);
        // Before the claim, so a withdrawn confirm leaves the token usable.
        assertNotCancelled(ctx);
        // Re-check the role on confirm: a token from one role must not run under a wider one
        this.policy.assertWritePolicy(
            {method: action.method},
            ctx.level,
            ctx.role ?? null
        );
        const entry = this.policy.catalogEntry(action.method);
        // Tier A needs a person; asked before slot and claim so a no keeps the token usable
        const tier = humanApprovalClass(action, entry);
        const asksToken = requiresHumanApproval(action, entry.safety);
        let approval: McpApprovalRoute = asksToken ? 'token_agent' : 'none';
        if (tier) {
            const decided = await this.askPersonAtConfirm(
                ctx,
                action,
                entry,
                tier
            );
            if ('envelope' in decided) return decided.envelope;
            approval = decided.route;
        }
        const slot = await this.claimWithSlot(ctx, action, confirmationToken);
        if (approval === 'token_agent') await noteApproval('approved', 'token');
        return this.executeAndAudit(
            ctx,
            {
                tool: 'fm_confirm_write',
                method: action.method,
                params: action.params,
                idempotencyKey: action.idempotencyKey,
                approval
            },
            slot
        );
    }

    // Sign-off routes in order: standing approval, routine mode, elicitation, confirm token
    private async resolveApproval(
        ctx: OperateContext,
        {
            method,
            params,
            entry,
            idempotencyKey
        }: {
            method: string;
            params: Record<string, unknown>;
            entry: CatalogEntry;
            idempotencyKey?: string;
        }
    ): Promise<ApprovalDecision> {
        // Validate before asking: never prompt a human about an action that could not run anyway.
        assertParamsValid(method, params, entry.paramsSchema);
        const profile = await graphProfile(ctx, method, params);
        const target =
            allowsStandingApproval(method) && profile.rememberable
                ? standingApprovalTarget(ctx.caller, method, params)
                : undefined;
        if (target && (await this.approvals.hasStandingApproval(target))) {
            await noteApproval('remembered', 'standing');
            await ctx.audit({
                tool: 'fm_write',
                method,
                success: true,
                phase: 'prepare',
                approval: 'standing'
            });
            return {route: 'standing'};
        }
        if (
            allowsRoutineApproval({method, params}, entry) &&
            (await this.routineMode.routineModeActive(ctx.caller))
        ) {
            await noteApproval('remembered', 'standing');
            await ctx.audit({
                tool: 'fm_write',
                method,
                success: true,
                phase: 'prepare',
                approval: 'auto_routine'
            });
            return {route: 'auto_routine'};
        }
        if (!ctx.elicit) {
            const preview = this.confirmationRequired({
                method,
                params,
                caller: ctx.caller,
                reason: approvalReason(method, params),
                target: await resolveWriteTarget(ctx, params),
                idempotencyKey
            });
            await noteApproval('asked', 'token');
            await ctx.audit({
                tool: 'fm_write',
                method,
                success: true,
                phase: 'prepare'
            });
            return {envelope: preview};
        }
        const summary = buildWriteSummary(
            method,
            params,
            entry.safety,
            await resolveWriteTarget(ctx, params)
        );
        const message = approvalMessage({
            method,
            params,
            summary,
            profile,
            remembering: target !== undefined
        });
        const remembering = target !== undefined && !message.cut;
        const answer = await askHuman(ctx.elicit, {
            message: message.text,
            method,
            destructive: !summary.reversible,
            allowRemember: remembering,
            longestRemember: longestRemember(method, summary)
        });
        // A withdrawn prompt reads as a refusal; record it as the cancel it was.
        assertNotCancelled(ctx);
        if (!answer.approved) {
            await noteApproval('refused', 'prompt');
            await this.routineMode.noteRoutineDecline(ctx.caller);
            await ctx.audit({
                tool: 'fm_write',
                method,
                success: false,
                errorMessage: 'declined by user',
                phase: 'prepare'
            });
            return {
                envelope: {
                    status: 'declined',
                    reason: 'declined by user',
                    method,
                    params
                }
            };
        }
        await noteApproval('approved', 'prompt');
        await this.routineMode.noteRoutineApproval(ctx.caller);
        await ctx.audit({
            tool: 'fm_write',
            method,
            success: true,
            phase: 'prepare',
            approval: 'prompt'
        });
        if (target && remembering && answer.remember !== 'none') {
            const scope = capRemember(
                answer.remember,
                longestRemember(method, summary)
            );
            if (await this.rememberApproval(target, scope)) {
                await ctx.audit({
                    tool: 'mcp_approval_grant',
                    method,
                    success: true,
                    phase: 'prepare',
                    approval: 'prompt',
                    grant: scope
                });
            }
        }
        return {route: 'prompt'};
    }

    // Failing to remember an approval must never cancel it; a full store just asks again
    private async rememberApproval(
        target: StandingApprovalTarget,
        scope: 'ttl' | 'forever'
    ): Promise<boolean> {
        try {
            const outcome = await grantStandingApproval(target, scope);
            if (!outcome.stored) {
                this.logger.warn(
                    'standing approval not stored for %s: %s',
                    target.method,
                    outcome.reason
                );
            }
            return outcome.stored;
        } catch (error) {
            this.logger.warn(
                'standing approval not stored for %s: %s',
                target.method,
                error instanceof Error ? error.message : String(error)
            );
            return false;
        }
    }

    // Asks a person via the client; without one, tier A is refused (approved in Fleet UI)
    private async askPersonAtConfirm(
        ctx: OperateContext,
        action: {method: string; params: Record<string, unknown>},
        entry: CatalogEntry,
        tier: HumanApprovalClass
    ): Promise<ApprovalDecision> {
        if (tuning.mcp.tokenSelfApproval === 'legacy') {
            if (!this.warnedLegacySelfApproval) {
                this.warnedLegacySelfApproval = true;
                this.logger.warn(
                    'FM_MCP_TOKEN_SELF_APPROVAL=legacy: an AI agent can approve its own sensitive, device, credential and automation writes. Remove this setting.'
                );
            }
            await countSelfApproval(tier);
            return {route: 'token_agent'};
        }
        if (!ctx.elicit) {
            throw new McpError(
                'human_approval_required',
                `${action.method} needs a person to approve it. Approve it in the Fleet UI, or use a client that can show a prompt.`,
                {
                    tool: 'fm_confirm_write',
                    method: action.method,
                    retryable: false
                }
            );
        }
        const summary = buildWriteSummary(
            action.method,
            action.params,
            entry.safety,
            await resolveWriteTarget(ctx, action.params)
        );
        const message = approvalMessage({
            method: action.method,
            params: action.params,
            summary,
            profile: {
                rememberable: false,
                unlistedTypes: [],
                unresolvedSubflows: [],
                graph: false
            },
            remembering: false
        });
        const answer = await askHuman(ctx.elicit, {
            message: message.text,
            method: action.method,
            destructive: !summary.reversible,
            allowRemember: false,
            longestRemember: 'ttl'
        });
        assertNotCancelled(ctx);
        if (!answer.approved) {
            await noteApproval('refused', 'prompt');
            await this.routineMode.noteRoutineDecline(ctx.caller);
            await ctx.audit({
                tool: 'fm_confirm_write',
                method: action.method,
                success: false,
                errorMessage: 'declined by user',
                phase: 'prepare'
            });
            return {
                envelope: {
                    status: 'declined',
                    reason: 'declined by user',
                    method: action.method,
                    params: action.params
                }
            };
        }
        await noteApproval('approved', 'prompt');
        await this.routineMode.noteRoutineApproval(ctx.caller);
        return {route: 'token_human'};
    }

    // Preview + signed token; validates params first so no token for a bad action.
    private confirmationRequired({
        method,
        params,
        caller,
        reason,
        target,
        idempotencyKey
    }: {
        method: string;
        params: Record<string, unknown>;
        caller: OperateCaller;
        reason: string;
        target?: WriteTarget;
        idempotencyKey?: string;
    }) {
        const entry = this.policy.catalogEntry(method);
        assertParamsValid(method, params, entry.paramsSchema);
        const summary = buildWriteSummary(method, params, entry.safety, target);
        const described = {
            summary: summary.title,
            ...(summary.details ? {details: summary.details} : {}),
            ...(summary.affected ? {affectedResources: summary.affected} : {})
        };
        return {
            status: 'confirmation_required' as const,
            reason,
            method,
            params,
            // A resolved target puts the device's own name into these sentences.
            ...(target ? untrustedMarker(described) : {}),
            ...described,
            reversible: summary.reversible,
            requiredPermission: entry.permission,
            destructive: entry.safety.destructiveHint,
            paramsSchema: entry.paramsSchema,
            confirmationToken: signWriteConfirmation({
                method,
                params,
                username: caller.username,
                organizationId: caller.organizationId,
                credentialId: caller.credentialId,
                idempotencyKey
            }),
            note: 'Call fm_confirm_write with this token to execute.'
        };
    }

    // Runs a write that passed policy and approval; the slot is given back once.
    private async executeAndAudit(
        ctx: OperateContext,
        write: GovernedWrite,
        slot: DeviceCommandSlot
    ) {
        const {tool, method, params} = write;
        if (write.idempotencyKey !== undefined) {
            return AgentOperate.executeDurably(
                ctx,
                {...write, idempotencyKey: write.idempotencyKey},
                slot
            );
        }
        const raw = await AgentOperate.holdingSlot(slot, async () => {
            assertNotCancelled(ctx);
            await AgentOperate.recordWriteAuditOrRefuse(
                ctx,
                tool,
                method,
                write.approval
            );
            return ctx.execute(method, params);
        });
        // Redact and cap write results like reads so secrets and bulk rows stay out of the model
        const envelope = buildReadEnvelope(method, raw);
        // "enqueued" not "recorded": accepted by the batched queue, not persisted.
        return {
            status: 'executed' as const,
            method,
            // One-sentence summary so the model need not infer it from raw JSON
            summary: buildWriteSummary(
                method,
                params,
                this.policy.catalogEntry(method).safety
            ).title,
            ...(envelope.untrusted ? {untrusted: envelope.untrusted} : {}),
            result: envelope.result,
            truncated: envelope.truncated,
            audit: {enqueued: true}
        };
    }

    // Take the device slot, then claim the token; release the slot if the claim fails
    private async claimWithSlot(
        ctx: OperateContext,
        action: VerifiedWrite,
        confirmationToken: unknown
    ): Promise<DeviceCommandSlot> {
        // Before the claim, so a refusal at the cap leaves the token usable.
        const slot = await this.deviceCommandSlot(ctx, action.method, 'write');
        await AgentOperate.holdingSlotOnFailure(slot, () =>
            this.governance.claimToken(String(confirmationToken), {
                issuedAtMs: action.issuedAtMs,
                expiresAtMs: action.expiresAtMs
            })
        );
        return slot;
    }

    // Only methods that reach a device count against the tenant's slots.
    private deviceCommandSlot(
        ctx: OperateContext,
        method: string,
        commandClass: DeviceCommandClass
    ): Promise<DeviceCommandSlot> {
        if (this.policy.catalogEntry(method).namespaceKind !== 'device') {
            return Promise.resolve(UNCOUNTED_DEVICE_COMMAND);
        }
        return acquireDeviceCommandSlot({
            organizationId: ctx.caller.organizationId,
            commandClass,
            method
        });
    }

    // Best-effort audit; refuse-on-throw is a backstop, enqueued means accepted not persisted
    private static async recordWriteAuditOrRefuse(
        ctx: OperateContext,
        tool: string,
        method: string,
        approval: McpApprovalRoute
    ) {
        try {
            await ctx.audit({
                tool,
                method,
                success: true,
                phase: 'execute',
                approval
            });
        } catch {
            throw new McpError(
                'audit_unavailable',
                `refusing to run ${method}: write audit could not be recorded`,
                {tool, method, retryable: true}
            );
        }
    }

    private static async executeDurably(
        ctx: OperateContext,
        write: GovernedWrite & {idempotencyKey: string},
        slot: DeviceCommandSlot
    ) {
        const {tool, method, params, idempotencyKey} = write;
        const operations = ctx.operations;
        let started = false;
        try {
            assertNotCancelled(ctx);
            if (!operations)
                throw new McpError(
                    'operation_unavailable',
                    'Durable operation storage is unavailable'
                );
            return await executeDurableOperation({
                store: AgentOperate.storeReleasingSlot(operations, slot, () => {
                    started = true;
                }),
                caller: ctx.caller,
                method,
                params,
                idempotencyKey,
                beforeExecute: () =>
                    AgentOperate.recordWriteAuditOrRefuse(
                        ctx,
                        tool,
                        method,
                        write.approval
                    ),
                execute: (executionParams) =>
                    ctx.execute(method, executionParams ?? params)
            });
        } finally {
            if (!started) await slot.release();
        }
    }

    // A started operation always ends in finishExecution, after its background run.
    private static storeReleasingSlot(
        store: OperationStore,
        slot: DeviceCommandSlot,
        onStarted: () => void
    ): OperationStore {
        return {
            ...store,
            start: async (input) => {
                const running = await store.start(input);
                if (running) onStarted();
                return running;
            },
            finishExecution: (input) => {
                try {
                    store.finishExecution(input);
                } finally {
                    void slot.release();
                }
            }
        };
    }

    private static async holdingSlot<T>(
        slot: DeviceCommandSlot,
        run: () => Promise<T>
    ): Promise<T> {
        try {
            return await run();
        } finally {
            await slot.release();
        }
    }

    // Keeps the slot for the command that follows, unless this step fails.
    private static async holdingSlotOnFailure(
        slot: DeviceCommandSlot,
        run: () => Promise<void>
    ): Promise<void> {
        try {
            await run();
        } catch (error) {
            await slot.release();
            throw error;
        }
    }
}

/** Best-effort device detail for the preview, read as the user so RBAC applies */
async function resolveWriteTarget(
    ctx: OperateContext,
    params: Record<string, unknown>
): Promise<WriteTarget | undefined> {
    // A bulk action: name every device, so one prompt is still reviewable.
    if (Array.isArray(params.shellyIDs)) {
        const ids = (params.shellyIDs as unknown[]).map(String);
        const devices = await Promise.all(
            ids.map(async (externalId) => {
                try {
                    const d = (await ctx.execute('device.Get', {
                        shellyID: externalId
                    })) as {name?: string; displayName?: string} | undefined;
                    return {
                        externalId,
                        name: d?.displayName || d?.name
                    };
                } catch {
                    return {externalId};
                }
            })
        );
        return {devices};
    }
    const shellyID = params.shellyID ?? params.deviceExternalId;
    if (typeof shellyID !== 'string' || !shellyID) return undefined;
    try {
        const device = (await ctx.execute('device.Get', {shellyID})) as
            | {
                  name?: string;
                  displayName?: string;
                  presence?: string;
                  location?: {name?: string};
                  locationName?: string;
              }
            | undefined;
        if (!device) return undefined;
        const name = device.displayName || device.name;
        if (!name) return undefined;
        return {
            name,
            location: device.location?.name || device.locationName,
            online: device.presence
                ? device.presence.toLowerCase() === 'online'
                : undefined
        };
    } catch {
        // No permission, offline, gone — the write preview still has to render.
        return undefined;
    }
}

type ApprovalDecision =
    | {route: McpApprovalRoute}
    | {envelope: Record<string, unknown>};

// Can a stop-asking cover this graph write; reads only the subflows it uses
async function graphProfile(
    ctx: OperateContext,
    method: string,
    params: Record<string, unknown>
): Promise<{
    rememberable: boolean;
    unlistedTypes: string[];
    unresolvedSubflows: string[];
    graph: boolean;
}> {
    const none = {
        rememberable: true,
        unlistedTypes: [],
        unresolvedSubflows: [],
        graph: false
    };
    if (automationApprovalBinding(method) !== 'graph') return none;
    const graph = graphOf(params);
    if (!graph) {
        return {...none, rememberable: false, graph: true};
    }
    const resolved = await resolveExternalSubflows(
        graph,
        (readMethod, readParams) => ctx.execute(readMethod, readParams)
    );
    return {...assessGraph(graph, resolved), graph: true};
}

// Counts each question once, when it is put to the human.
async function askHuman(
    elicit: OperateElicit,
    request: Parameters<OperateElicit>[0]
): ReturnType<OperateElicit> {
    if (!elicit.answersRetry) {
        await noteApproval('asked', 'prompt');
        return elicit(request);
    }
    try {
        return await elicit(request);
    } catch (error) {
        // The answer did not fit this prompt, so the question went out again.
        await noteApproval('asked', 'prompt');
        throw error;
    }
}

function noteApproval(
    outcome: McpApprovalOutcome,
    channel: McpApprovalChannel
): Promise<void> {
    return recordMcpMetric((metrics) =>
        metrics.recordMcpApproval(outcome, channel)
    );
}

// Prompt length cap: a longer one gets its middle cut so the key ends are kept
const MAX_MESSAGE_CHARS = 2000;

interface PromptText {
    text: string;
    // True when any part of what will run is not shown. No "stop asking" then.
    cut: boolean;
}

// Cut only the middle of the details; opening and closing lines stay, and no remembering
function approvalMessage(prompt: {
    method: string;
    params: Record<string, unknown>;
    summary: WriteSummary;
    profile: Awaited<ReturnType<typeof graphProfile>>;
    remembering: boolean;
}): PromptText {
    const {method, summary, profile, remembering} = prompt;
    const head = [
        summary.reversible
            ? summary.title
            : `${summary.title} This cannot be undone.`
    ];
    const body = [...(summary.details ?? [])];
    const notice =
        profile.graph && !profile.rememberable
            ? [whyNotRemembered(profile)]
            : [];
    const rememberLine = remembering ? [rememberNote(method, profile)] : [];
    let cut = summary.incomplete === true;
    let kept = body;
    const fixed = [...head, ...notice, ...rememberLine].join('\n').length;
    const room = MAX_MESSAGE_CHARS - fixed - 160;
    while (kept.length > 0 && kept.join('\n').length + kept.length > room) {
        kept = kept.slice(0, -1);
        cut = true;
    }
    const lines = [...head, ...kept];
    if (kept.length < body.length) {
        lines.push(
            `${body.length - kept.length} more lines not shown. Open the Fleet UI to review them.`
        );
    }
    if (cut) {
        lines.push(
            remembering
                ? 'Part of this action is not shown above, so there is no "stop asking" choice.'
                : 'Part of this action is not shown above.'
        );
    }
    lines.push(...notice);
    if (!cut) lines.push(...rememberLine);
    return {text: lines.join('\n'), cut};
}

// What "stop asking" would cover, said plainly.
function rememberNote(
    method: string,
    profile: Awaited<ReturnType<typeof graphProfile>>
): string {
    if (profile.graph) {
        return 'If you stop asking, only this same automation (same nodes and settings, canvas position ignored) runs again without asking. Any other automation asks again.';
    }
    if (automationApprovalBinding(method) !== undefined) {
        return 'If you stop asking, later calls for this same automation go ahead without asking.';
    }
    return 'If you stop asking, this exact action goes ahead without asking next time.';
}

function whyNotRemembered(
    profile: Awaited<ReturnType<typeof graphProfile>>
): string {
    const parts = [
        ...(profile.unlistedTypes.length
            ? [
                  `uses node types that are not on the safe list: ${profile.unlistedTypes
                      .slice(0, 8)
                      .map((type) => quoteForPrompt(type))
                      .join(', ')}`
              ]
            : []),
        ...(profile.unresolvedSubflows.length
            ? [
                  `uses subflows that could not be read: ${profile.unresolvedSubflows
                      .slice(0, 8)
                      .map((id) => quoteForPrompt(id))
                      .join(', ')}`
              ]
            : [])
    ];
    return `This automation will be asked about every time: it ${parts.join(' and ') || 'cannot be checked'}.`;
}

// Loaded on first use so the docs-only stdio server never loads the observability runtime
async function countSelfApproval(methodClass: HumanApprovalClass) {
    const {incrementLabeledCounter} = await import(
        '../../../../../platform/observability/services/counters.js'
    );
    incrementLabeledCounter(AI_ASSISTANT_METRIC.mcpTokenSelfApprovalTotal, {
        method_class: methodClass
    });
}

interface GovernedWrite {
    tool: string;
    method: string;
    params: Record<string, unknown>;
    idempotencyKey?: string;
    approval: McpApprovalRoute;
}
