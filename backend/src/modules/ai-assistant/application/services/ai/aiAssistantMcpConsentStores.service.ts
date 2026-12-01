// Redis-backed so a yes, revoke or used token holds on every instance

import {tuning} from '@platform/config/tuning';
import {evalOrganizationWrite} from '@platform/redis/RedisStream';
import {consentRecords} from '@platform/redis/services/ports/consentRecords.slot';
import {
    GRANT_LUA,
    REVOKE_LUA,
    ROUTINE_CLEAR_DECLINES_LUA,
    ROUTINE_DECLINE_LUA,
    ROUTINE_PUT_LUA,
    ROUTINE_REMOVE_LUA
} from '@platform/redis/services/redisConsentScripts.service';

import {
    APPROVAL_FIELDS,
    digest,
    ROUTINE_FIELDS,
    SESSION_FIELDS,
    WAIT_FIELDS
} from '../../utils/aiAssistantMcpConsentStores.util';

import type {
    McpElicitationSession,
    McpElicitationWait,
    McpRoutineModePort,
    McpRoutineModeRecord,
    McpStandingApprovalRecord,
    McpStandingApprovalScope,
    McpStandingApprovalsPort
} from '@platform/redis/ports';
import type {Redis} from 'ioredis';

export function prefix(): string {
    return `${tuning.redis.keyPrefix}:mcp`;
}

const approvalKey = (id: string) => `${prefix()}:approval:${id}`;
const approvalIndexKey = () => `${prefix()}:approvals`;
const approvalScopeKey = (scope: McpStandingApprovalScope) =>
    scope.userId === undefined
        ? `${prefix()}:approvals:org:${digest([scope.organizationId])}`
        : `${prefix()}:approvals:user:${digest([scope.organizationId, scope.userId])}`;
const routineKey = (organizationId: string, credentialId: string) =>
    `${prefix()}:routine:${digest([organizationId, credentialId])}`;
export const claimKey = (tokenDigest: string) =>
    `${prefix()}:confirm-claim:${tokenDigest}`;
export const sessionKey = (id: string) => `${prefix()}:elicit-session:${id}`;
export const sessionIndexKey = () => `${prefix()}:elicit-session-index`;
export const waitsKey = (sessionId: string) =>
    `${prefix()}:elicit-waits:${sessionId}`;
export const deliveryChannel = (instanceId: string) =>
    `${tuning.redis.pubsubChannelPrefix}:mcp-elicit:${instanceId}`;

export const parseApproval = (raw: string | null) =>
    consentRecords().parse<McpStandingApprovalRecord>(
        raw,
        APPROVAL_FIELDS,
        'approval'
    );
export const parseRoutine = (raw: string | null) =>
    consentRecords().parse<McpRoutineModeRecord>(
        raw,
        ROUTINE_FIELDS,
        'routine mode'
    );
export const parseSession = (raw: string | null) =>
    consentRecords().parse<McpElicitationSession>(
        raw,
        SESSION_FIELDS,
        'elicitation session'
    );
export const parseWait = (raw: string | null) =>
    consentRecords().parse<McpElicitationWait>(
        raw,
        WAIT_FIELDS,
        'elicitation wait'
    );

function inScope(
    record: McpStandingApprovalRecord,
    scope: McpStandingApprovalScope
): boolean {
    return (
        record.organizationId === scope.organizationId &&
        (scope.userId === undefined || record.userId === scope.userId)
    );
}

export function approvalKeys(record: McpStandingApprovalRecord): string[] {
    return [
        approvalKey(record.id),
        approvalIndexKey(),
        approvalScopeKey({organizationId: record.organizationId}),
        approvalScopeKey({
            organizationId: record.organizationId,
            userId: record.userId
        })
    ];
}

export function createMcpRoutineModeStore(redis: Redis): McpRoutineModePort {
    return {
        async get(organizationId, credentialId) {
            return parseRoutine(
                await redis.get(routineKey(organizationId, credentialId))
            );
        },
        async put(record, keepUntilMs, force) {
            const stored = await evalOrganizationWrite(
                redis,
                record.organizationId,
                ROUTINE_PUT_LUA,
                1,
                routineKey(record.organizationId, record.credentialId),
                JSON.stringify(record),
                keepUntilMs,
                force ? '1' : '0'
            );
            return Number(stored) === 1;
        },
        async remove(organizationId, credentialId, force) {
            await redis.eval(
                ROUTINE_REMOVE_LUA,
                1,
                routineKey(organizationId, credentialId),
                force ? '1' : '0'
            );
        },
        async noteDecline(organizationId, credentialId, maxDeclines) {
            const left = await evalOrganizationWrite(
                redis,
                organizationId,
                ROUTINE_DECLINE_LUA,
                1,
                routineKey(organizationId, credentialId),
                maxDeclines
            );
            return Number(left) === 1;
        },
        async clearDeclines(organizationId, credentialId) {
            await evalOrganizationWrite(
                redis,
                organizationId,
                ROUTINE_CLEAR_DECLINES_LUA,
                1,
                routineKey(organizationId, credentialId)
            );
        }
    };
}

async function listApprovals(
    redis: Redis,
    scope: McpStandingApprovalScope
): Promise<McpStandingApprovalRecord[]> {
    const now = Date.now();
    const index = approvalScopeKey(scope);
    await redis.zremrangebyscore(index, '-inf', now);
    const ids = await redis.zrange(index, 0, -1);
    if (ids.length === 0) return [];
    const raws = await redis.mget(ids.map(approvalKey));
    return raws
        .map(parseApproval)
        .filter(
            (record): record is McpStandingApprovalRecord =>
                record !== null &&
                record.expiresAtMs > now &&
                inScope(record, scope)
        )
        .sort((a, b) => a.grantedAtMs - b.grantedAtMs);
}

export function createMcpStandingApprovalsStore(
    redis: Redis
): McpStandingApprovalsPort {
    return {
        async grant(record, maxTotal) {
            const stored = await evalOrganizationWrite(
                redis,
                record.organizationId,
                GRANT_LUA,
                4,
                ...approvalKeys(record),
                JSON.stringify(record),
                record.expiresAtMs,
                record.id,
                Date.now(),
                maxTotal
            );
            return Number(stored) === 1;
        },
        async get(id) {
            return parseApproval(await redis.get(approvalKey(id)));
        },
        list: (scope) => listApprovals(redis, scope),
        async revoke(id, scope) {
            const raw = await redis.get(approvalKey(id));
            const record = parseApproval(raw);
            if (!record || !inScope(record, scope)) return false;
            const removed = await redis.eval(
                REVOKE_LUA,
                4,
                ...approvalKeys(record),
                raw as string,
                record.id
            );
            return Number(removed) === 1;
        }
    };
}
