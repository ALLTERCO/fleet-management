// Covers ONE method on ONE subject for ONE person; only the human prompt is skipped

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {FOREVER_MS} from '../../utils/aiAssistantMcpApprovalsAi.util';

import type {
    McpStandingApprovalRecord,
    McpStandingApprovalsPort
} from '@platform/redis/ports';
import type {
    StandingApproval,
    StandingApprovalScope,
    StandingApprovalTarget
} from '../../types/aiAssistantMcpApprovals.types';

type GrantOutcome =
    | {stored: true; expiresAtMs: number}
    | {stored: false; reason: 'limit_reached'};

// Loaded on first use so the docs-only stdio server never loads Redis and metrics
async function approvalStore(): Promise<McpStandingApprovalsPort> {
    return (
        await import(
            '../../../../../platform/redis/services/redisServices.service.js'
        )
    ).mcpStandingApprovals;
}

/** Answers whether a remembered yes covers one action. */
interface StandingApprovalCheck {
    hasStandingApproval(
        target: StandingApprovalTarget,
        nowMs?: number
    ): Promise<boolean>;
}

@Injectable()
export class McpApprovals implements StandingApprovalCheck {
    private readonly logger = getLogger('mcpApprovals');

    /** Is there a live yes for this exact action? An unreadable store is a no. */
    public async hasStandingApproval(
        target: StandingApprovalTarget,
        nowMs = Date.now()
    ): Promise<boolean> {
        try {
            return McpApprovals.holdsTarget(
                await (await approvalStore()).get(target.id),
                target,
                nowMs
            );
        } catch (error) {
            this.logger.warn(
                'standing approval store unreadable, asking the person: %s',
                error instanceof Error ? error.message : String(error)
            );
            return false;
        }
    }

    private static holdsTarget(
        record: McpStandingApprovalRecord | null,
        target: StandingApprovalTarget,
        nowMs: number
    ): boolean {
        return (
            record !== null &&
            record.organizationId === target.organizationId &&
            record.userId === target.userId &&
            record.expiresAtMs > nowMs
        );
    }
}

/** Remembers a yes. Throws when the store cannot be written. */
export async function grantStandingApproval(
    target: StandingApprovalTarget,
    scope: 'ttl' | 'forever' = 'ttl',
    nowMs = Date.now()
): Promise<GrantOutcome> {
    const expiresAtMs =
        scope === 'forever'
            ? nowMs + FOREVER_MS
            : nowMs + tuning.mcp.standingApprovalTtlMin * 60_000;
    const stored = await (await approvalStore()).grant(
        {
            id: target.id,
            organizationId: target.organizationId,
            userId: target.userId,
            username: target.username,
            method: target.method,
            subject: target.subject,
            scope,
            grantedAtMs: nowMs,
            expiresAtMs
        },
        tuning.mcp.maxStandingApprovals
    );
    return stored
        ? {stored: true, expiresAtMs}
        : {stored: false, reason: 'limit_reached'};
}

/** What is outstanding for one person, or for a whole organization. */
export async function listStandingApprovals(
    scope: StandingApprovalScope
): Promise<StandingApproval[]> {
    return (await approvalStore()).list(scope);
}

/** Takes one back, only within the given scope. */
export async function revokeStandingApproval(
    id: string,
    scope: StandingApprovalScope
): Promise<boolean> {
    return (await approvalStore()).revoke(id, scope);
}
