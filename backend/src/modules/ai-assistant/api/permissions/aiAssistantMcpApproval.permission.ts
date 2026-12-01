import {Injectable} from '@nestjs/common';

import {AiAssistantMcpApprovalAccessService} from '../../application/services/ai/aiAssistantMcpApprovalAccess.service';

import type {McpApprovalListParams} from '@contracts/mcp_approval';
import type {Caller} from '@platform/rpc/Caller';

/** Who may reach the standing approvals and the routine mode; the permission references ask it. */
@Injectable()
export class AiAssistantMcpApprovalPermission {
    public constructor(
        private readonly access: AiAssistantMcpApprovalAccessService
    ) {}

    public canReachOwnApprovals(sender: Caller): boolean {
        return this.access.canReachOwnApprovals(sender);
    }

    public canReachRoutineMode(sender: Caller): boolean {
        return this.access.canReachRoutineMode(sender);
    }

    public canList(
        sender: Caller,
        params: Partial<McpApprovalListParams> | undefined
    ): boolean {
        return this.access.canList(sender, params);
    }
}
