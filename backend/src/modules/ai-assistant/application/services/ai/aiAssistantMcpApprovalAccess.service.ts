import {IdentityAccessCallersFacade} from '@modules/identity-access/public/facade/identityAccess.callers.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';

import {AiAssistantMcpApprovalError} from '../../types/aiAssistantMcpApproval.error';
import {personOf} from '../../utils/aiAssistantMcpApprovalAccess.util';
import {hasMcpAudience} from '../../utils/aiAssistantMcpGovernance.util';
import {routineModeStatus} from './mcpRoutineMode';

import type {
    McpApprovalEntry,
    McpApprovalListParams,
    McpRoutineModeStatus
} from '@contracts/mcp_approval';
import type {Caller} from '@platform/rpc/Caller';
import type {
    StandingApproval,
    StandingApprovalScope
} from '../../types/aiAssistantMcpApprovals.types';

/** What one person's approvals and routine mode rights are: who owns a key, who may list, revoke and switch. */
interface RoutineRights {
    isOwner: boolean;
    admin: boolean;
}

const OAUTH_KEY_ID = /^oauth-client:.+:([^:]+)$/u;

/** The rules of the "stop asking" answers given to AI agents. */
@Injectable()
export class AiAssistantMcpApprovalAccessService {
    public constructor(
        private readonly identity: IdentityAccessFacade,
        private readonly callers: IdentityAccessCallersFacade
    ) {}

    public canReachOwnApprovals(sender: Caller): boolean {
        return personOf(sender) !== undefined;
    }

    // An AI key must never set a routine mode, even via fm_write; only a person's session
    public canReachRoutineMode(sender: Caller): boolean {
        return (
            this.canReachOwnApprovals(sender) &&
            !hasMcpAudience([...sender.getCredentialAudience()]) &&
            this.callers.actorKindOf(sender) === 'human'
        );
    }

    public canList(
        sender: Caller,
        params: Partial<McpApprovalListParams> | undefined
    ): boolean {
        if (!this.canReachOwnApprovals(sender)) return false;
        return (
            params?.scope !== 'organization' ||
            this.identity.canManageOrganizationSettings(sender)
        );
    }

    // Own approvals for everyone; the whole organization for its managers.
    public revokeScopeFor(sender: Caller): StandingApprovalScope {
        const person = personOf(sender);
        if (!person) throw new AiAssistantMcpApprovalError('unauthorized');
        return this.identity.canManageOrganizationSettings(sender)
            ? {organizationId: person.organizationId}
            : person;
    }

    public listScopeFor(
        sender: Caller,
        params: McpApprovalListParams
    ): StandingApprovalScope {
        const person = personOf(sender);
        if (!person) throw new AiAssistantMcpApprovalError('unauthorized');
        return params.scope === 'organization'
            ? {organizationId: person.organizationId}
            : person;
    }

    public toEntry(approval: StandingApproval): McpApprovalEntry {
        return {
            id: approval.id,
            userId: approval.userId,
            username: approval.username,
            method: approval.method,
            subject: approval.subject,
            scope: approval.scope,
            grantedAt: new Date(approval.grantedAtMs).toISOString(),
            expiresAt: new Date(approval.expiresAtMs).toISOString()
        };
    }

    // A scoped key belongs to its acting user and its creator; an MCP sign-in to its user
    private async ownsKey(
        sender: Caller,
        organizationId: string,
        keyId: string
    ): Promise<boolean> {
        const userId = sender.getUserId();
        const oauth = OAUTH_KEY_ID.exec(keyId);
        if (oauth) return oauth[1] === userId;
        const row = await this.callers.getScopedPatByTenantAndId(
            organizationId,
            keyId
        );
        if (!row) throw new AiAssistantMcpApprovalError('key_not_found', keyId);
        return (
            row.userId === userId ||
            (sender.getUser()?.username !== undefined &&
                row.createdBy === sender.getUser()?.username)
        );
    }

    // One place for owner/admin rules: Get reports them, Set enforces them
    public async routineRights(
        sender: Caller,
        organizationId: string,
        keyId: string
    ): Promise<RoutineRights> {
        return {
            isOwner: await this.ownsKey(sender, organizationId, keyId),
            admin: this.identity.canManageOrganizationSettings(sender)
        };
    }

    public async statusWithRights(
        organizationId: string,
        keyId: string,
        rights: RoutineRights
    ): Promise<McpRoutineModeStatus> {
        const status = await routineModeStatus(organizationId, keyId);
        return {
            ...status,
            isOwner: rights.isOwner,
            canEnable: rights.isOwner && !status.blocked,
            canDisable: rights.isOwner || rights.admin,
            canBlock: rights.admin
        };
    }
}
