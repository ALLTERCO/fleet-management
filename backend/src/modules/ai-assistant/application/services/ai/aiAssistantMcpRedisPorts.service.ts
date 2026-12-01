// The Redis-backed MCP ports of this module: listed in the Redis module's registry when Nest builds it, installed with the other Redis adapters at boot.
import {Injectable} from '@nestjs/common';
import {getSharedRedis} from '@platform/redis/RedisClients';
import {getSharedPubSub} from '@platform/redis/RedisPubSub';
import {RedisModulePorts} from '@platform/redis/services/redisModulePorts.service';

import {
    createMcpConfirmationClaimsStore,
    createMcpElicitationsStore,
    createMcpRoutineModeStore,
    createMcpStandingApprovalsStore,
    purgeOrganizationMcpConsent
} from './aiAssistantMcpConsent.service';
import {
    createMcpEventStreamsStore,
    purgeOrganizationMcpEventStreams
} from './aiAssistantMcpEventStreams.service';

import type {
    McpConfirmationClaimsPort,
    McpElicitationsPort,
    McpEventStreamsPort,
    McpRoutineModePort,
    McpStandingApprovalsPort
} from '@platform/redis/ports';

/** What McpRedisPorts offers its takers. */
interface McpRedisPortsContract extends Pick<McpRedisPorts, 'redisPorts'> {}

@Injectable()
export class McpRedisPorts implements McpRedisPortsContract {
    private static readonly redisMcpEventStreams: McpEventStreamsPort = {
        createSession: (principal, id) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).createSession(
                principal,
                id
            ),
        getSession: (id, principal, touch) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).getSession(
                id,
                principal,
                touch
            ),
        deleteSession: (id, principal) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).deleteSession(
                id,
                principal
            ),
        subscribe: (id, principal, subscription) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).subscribe(
                id,
                principal,
                subscription
            ),
        unsubscribe: (id, principal, uri) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).unsubscribe(
                id,
                principal,
                uri
            ),
        listSubscriptions: (id, principal) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).listSubscriptions(
                id,
                principal
            ),
        updateCursor: (id, principal, uri, cursor, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).updateCursor(
                id,
                principal,
                uri,
                cursor,
                owner
            ),
        appendFrame: (id, principal, payload, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).appendFrame(
                id,
                principal,
                payload,
                owner
            ),
        replay: (id, principal, afterId) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).replay(
                id,
                principal,
                afterId
            ),
        acquireReader: (id, principal, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).acquireReader(
                id,
                principal,
                owner
            ),
        renewReader: (id, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).renewReader(
                id,
                owner
            ),
        ownsReader: (id, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).ownsReader(
                id,
                owner
            ),
        releaseReader: (id, owner) =>
            createMcpEventStreamsStore(getSharedRedis().cmd).releaseReader(
                id,
                owner
            ),
        available: () => true
    };

    private static readonly redisMcpRoutineMode: McpRoutineModePort = {
        get: (organizationId, credentialId) =>
            createMcpRoutineModeStore(getSharedRedis().cmd).get(
                organizationId,
                credentialId
            ),
        put: (record, keepUntilMs, force) =>
            createMcpRoutineModeStore(getSharedRedis().cmd).put(
                record,
                keepUntilMs,
                force
            ),
        remove: (organizationId, credentialId, force) =>
            createMcpRoutineModeStore(getSharedRedis().cmd).remove(
                organizationId,
                credentialId,
                force
            ),
        noteDecline: (organizationId, credentialId, maxDeclines) =>
            createMcpRoutineModeStore(getSharedRedis().cmd).noteDecline(
                organizationId,
                credentialId,
                maxDeclines
            ),
        clearDeclines: (organizationId, credentialId) =>
            createMcpRoutineModeStore(getSharedRedis().cmd).clearDeclines(
                organizationId,
                credentialId
            )
    };

    private static readonly redisMcpStandingApprovals: McpStandingApprovalsPort =
        {
            grant: (record, maxTotal) =>
                createMcpStandingApprovalsStore(getSharedRedis().cmd).grant(
                    record,
                    maxTotal
                ),
            get: (id) =>
                createMcpStandingApprovalsStore(getSharedRedis().cmd).get(id),
            list: (scope) =>
                createMcpStandingApprovalsStore(getSharedRedis().cmd).list(
                    scope
                ),
            revoke: (id, scope) =>
                createMcpStandingApprovalsStore(getSharedRedis().cmd).revoke(
                    id,
                    scope
                )
        };

    private static readonly redisMcpConfirmationClaims: McpConfirmationClaimsPort =
        {
            claim: (claim) =>
                createMcpConfirmationClaimsStore(getSharedRedis().cmd).claim(
                    claim
                )
        };

    private static readonly sharedMcpElicitations = (): McpElicitationsPort =>
        createMcpElicitationsStore({
            redis: getSharedRedis().cmd,
            pubsub: getSharedPubSub()
        });

    private static readonly redisMcpElicitations: McpElicitationsPort = {
        createSession: (session, limits) =>
            McpRedisPorts.sharedMcpElicitations().createSession(
                session,
                limits
            ),
        getSession: (id, ttlMs) =>
            McpRedisPorts.sharedMcpElicitations().getSession(id, ttlMs),
        deleteSession: (id, binding) =>
            McpRedisPorts.sharedMcpElicitations().deleteSession(id, binding),
        registerWait: (wait) =>
            McpRedisPorts.sharedMcpElicitations().registerWait(wait),
        takeWait: (wait) =>
            McpRedisPorts.sharedMcpElicitations().takeWait(wait),
        deliver: (delivery) =>
            McpRedisPorts.sharedMcpElicitations().deliver(delivery),
        onDelivery: (instanceId, handler) =>
            McpRedisPorts.sharedMcpElicitations().onDelivery(
                instanceId,
                handler
            )
    };

    /** The five Redis-backed ports, by the names the Redis port set uses. */
    readonly redisPorts = {
        mcpEventStreams: McpRedisPorts.redisMcpEventStreams,
        mcpStandingApprovals: McpRedisPorts.redisMcpStandingApprovals,
        mcpRoutineMode: McpRedisPorts.redisMcpRoutineMode,
        mcpConfirmationClaims: McpRedisPorts.redisMcpConfirmationClaims,
        mcpElicitations: McpRedisPorts.redisMcpElicitations
    };

    constructor(parts: RedisModulePorts) {
        parts.register(this.redisPorts);
        // Consent first, then the event streams, as the organization deletion always ran them.
        parts.addPurge(purgeOrganizationMcpConsent);
        parts.addPurge(purgeOrganizationMcpEventStreams);
    }
}
