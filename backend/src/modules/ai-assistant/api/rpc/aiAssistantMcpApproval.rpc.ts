import {
    MCP_APPROVAL_DESCRIBE,
    MCP_APPROVAL_LIST_PARAMS_SCHEMA,
    type McpApprovalListParams,
    type McpApprovalRevokeResult,
    type McpRoutineModeStatus
} from '@contracts/mcp_approval';
import {
    McpApprovalRevokeParamsSchemaDto,
    McpRoutineModeGetParamsSchemaDto,
    McpRoutineModeSetParamsSchemaDto
} from '@contracts/mcp_approval.params.dto';
import RpcError from '@platform/rpc/types/RpcError';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {AiAssistantMcpApprovalAccessService} from '../../application/services/ai/aiAssistantMcpApprovalAccess.service';
import {
    listStandingApprovals,
    revokeStandingApproval
} from '../../application/services/ai/mcpApprovals';
import {
    changeRoutineMode,
    routineModeMaxMinutes
} from '../../application/services/ai/mcpRoutineMode';
import {AiAssistantMcpApprovalError} from '../../application/types/aiAssistantMcpApproval.error';
import {personOf} from '../../application/utils/aiAssistantMcpApprovalAccess.util';
import {MCP_APPROVAL_RPC} from '../dto/aiAssistantRpc.dto';
import {AI_ASSISTANT_PERMISSION} from '../permissions/aiAssistantRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

const DEFAULT_LIMIT = 200;

/** mcp_approval.* RPC methods: the "stop asking" answers given to AI agents, visible and revocable. */
@RpcController({
    name: MCP_APPROVAL_RPC.namespace,
    config: MCP_APPROVAL_RPC.config
})
export class AiAssistantMcpApprovalRpc {
    public constructor(
        private readonly access: AiAssistantMcpApprovalAccessService
    ) {}

    @NoRecord()
    @RpcMethod(MCP_APPROVAL_RPC.method.Describe)
    @RequirePermission(AI_ASSISTANT_PERMISSION.open)
    public describe(): DescribeOutput {
        return MCP_APPROVAL_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(MCP_APPROVAL_RPC.method.List)
    @RequirePermission(AI_ASSISTANT_PERMISSION.canList)
    public async list(params: unknown, sender: Caller) {
        const p = validateOrThrow<McpApprovalListParams>(
            params ?? {},
            MCP_APPROVAL_LIST_PARAMS_SCHEMA
        );
        const all = await listStandingApprovals(
            AiAssistantMcpApprovalRpc.asRpcError(() =>
                this.access.listScopeFor(sender, p)
            )
        );
        const limit = p.limit ?? DEFAULT_LIMIT;
        const offset = p.offset ?? 0;
        return buildListResponse(
            all
                .slice(offset, offset + limit)
                .map((a) => this.access.toEntry(a)),
            all.length,
            limit,
            offset
        );
    }

    @RpcMethod(MCP_APPROVAL_RPC.method.Revoke, {
        params: McpApprovalRevokeParamsSchemaDto
    })
    @RequirePermission(AI_ASSISTANT_PERMISSION.ownApprovals)
    public async revoke(
        p: McpApprovalRevokeParamsSchemaDto,
        sender: Caller
    ): Promise<McpApprovalRevokeResult> {
        return {
            revoked: await revokeStandingApproval(
                p.id,
                AiAssistantMcpApprovalRpc.asRpcError(() =>
                    this.access.revokeScopeFor(sender)
                )
            )
        };
    }

    @NoRecord()
    @RpcMethod(MCP_APPROVAL_RPC.method.GetRoutineMode, {
        params: McpRoutineModeGetParamsSchemaDto
    })
    @RequirePermission(AI_ASSISTANT_PERMISSION.routineMode)
    public async getRoutineMode(
        p: McpRoutineModeGetParamsSchemaDto,
        sender: Caller
    ): Promise<McpRoutineModeStatus> {
        const person = personOf(sender);
        if (!person) throw RpcError.Unauthorized();
        const rights = await AiAssistantMcpApprovalRpc.asRpcErrorAsync(() =>
            this.access.routineRights(sender, person.organizationId, p.keyId)
        );
        if (!rights.isOwner && !rights.admin) {
            throw RpcError.PermissionDenied(sender.isAuthenticated());
        }
        return this.access.statusWithRights(
            person.organizationId,
            p.keyId,
            rights
        );
    }

    @RpcMethod(MCP_APPROVAL_RPC.method.SetRoutineMode, {
        params: McpRoutineModeSetParamsSchemaDto
    })
    @RequirePermission(AI_ASSISTANT_PERMISSION.routineMode)
    public async setRoutineMode(
        p: McpRoutineModeSetParamsSchemaDto,
        sender: Caller
    ): Promise<McpRoutineModeStatus> {
        const person = personOf(sender);
        if (!person) throw RpcError.Unauthorized();
        const rights = await AiAssistantMcpApprovalRpc.asRpcErrorAsync(() =>
            this.access.routineRights(sender, person.organizationId, p.keyId)
        );
        const allowed =
            p.action === 'enable'
                ? rights.isOwner
                : p.action === 'disable'
                  ? rights.isOwner || rights.admin
                  : rights.admin;
        if (!allowed) throw RpcError.PermissionDenied(sender.isAuthenticated());
        const key = {
            organizationId: person.organizationId,
            credentialId: p.keyId,
            setBy: sender.getUser()?.username ?? person.userId
        };
        if (p.action === 'enable') {
            const durationMin = p.durationMin ?? routineModeMaxMinutes();
            if (durationMin > routineModeMaxMinutes()) {
                throw RpcError.InvalidParams(
                    `durationMin is at most ${routineModeMaxMinutes()}`
                );
            }
            const changed = await changeRoutineMode(key, {
                action: 'enable',
                durationMin
            });
            // A tenant admin's block holds; the owner cannot lift it.
            if (!changed) throw RpcError.PermissionDenied(true);
        } else {
            await changeRoutineMode(key, {action: p.action});
        }
        return this.access.statusWithRights(
            person.organizationId,
            p.keyId,
            rights
        );
    }

    // The rules throw a typed refusal; the wire answer is built here, in the api layer.
    private static rpcErrorOf(error: unknown): unknown {
        if (!(error instanceof AiAssistantMcpApprovalError)) return error;
        return error.reason === 'unauthorized'
            ? RpcError.Unauthorized()
            : RpcError.NotFound('key', error.keyId);
    }

    private static asRpcError<T>(run: () => T): T {
        try {
            return run();
        } catch (error) {
            throw AiAssistantMcpApprovalRpc.rpcErrorOf(error);
        }
    }

    private static async asRpcErrorAsync<T>(run: () => Promise<T>): Promise<T> {
        try {
            return await run();
        } catch (error) {
            throw AiAssistantMcpApprovalRpc.rpcErrorOf(error);
        }
    }
}
