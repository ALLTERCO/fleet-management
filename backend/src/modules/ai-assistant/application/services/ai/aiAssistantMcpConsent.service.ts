// Claims, elicitation prompts and purge; routine mode and approvals are in the Stores file
import {
    evalOrganizationWrite,
    type RedisCleanupCheckpoint,
    redisCleanupMutation,
    scanRedisKeys
} from '@platform/redis/RedisStream';
import {consentRecords} from '@platform/redis/services/ports/consentRecords.slot';
import {
    CREATE_SESSION_LUA,
    DELETE_SESSION_LUA,
    GET_SESSION_LUA,
    REGISTER_WAIT_LUA,
    REVOKE_LUA,
    TAKE_WAIT_LUA
} from '@platform/redis/services/redisConsentScripts.service';

import {
    CLAIM_CLOCK_SKEW_MS,
    DELIVERY_FIELDS
} from '../../utils/aiAssistantMcpConsentStores.util';
import {
    approvalKeys,
    claimKey,
    deliveryChannel,
    parseApproval,
    parseRoutine,
    parseSession,
    parseWait,
    prefix,
    sessionIndexKey,
    sessionKey,
    waitsKey
} from './aiAssistantMcpConsentStores.service';

import type {
    McpConfirmationClaimsPort,
    McpElicitationDelivery,
    McpElicitationsPort,
    McpElicitationWait
} from '@platform/redis/ports';
import type {RedisPubSub} from '@platform/redis/RedisPubSub';
import type {Redis} from 'ioredis';

export {
    createMcpRoutineModeStore,
    createMcpStandingApprovalsStore
} from './aiAssistantMcpConsentStores.service';

// Tokens issued before the last Redis restart are refused, as their claim may be lost
async function redisStartedAtMs(redis: Redis): Promise<number> {
    const info = await redis.info('server');
    const match = /uptime_in_seconds:(\d+)/.exec(info);
    if (!match) throw new Error('Redis INFO did not report uptime_in_seconds');
    return Date.now() - Number(match[1]) * 1000;
}

export function createMcpConfirmationClaimsStore(
    redis: Redis
): McpConfirmationClaimsPort {
    return {
        async claim({tokenDigest, issuedAtMs, expiresAtMs}) {
            if (issuedAtMs < (await redisStartedAtMs(redis))) {
                return 'predates_store';
            }
            const set = await redis.set(
                claimKey(tokenDigest),
                '1',
                'PXAT',
                expiresAtMs + CLAIM_CLOCK_SKEW_MS,
                'NX'
            );
            return set === 'OK' ? 'claimed' : 'already_used';
        }
    };
}

function parseDelivery(payload: string): McpElicitationDelivery | null {
    return consentRecords().parse<McpElicitationDelivery>(
        payload,
        DELIVERY_FIELDS,
        'elicitation delivery'
    );
}

type SessionOps = Pick<McpElicitationsPort, 'createSession' | 'getSession'>;
type WaitOps = Pick<
    McpElicitationsPort,
    'deleteSession' | 'registerWait' | 'takeWait'
>;

function elicitationSessionOps(redis: Redis): SessionOps {
    return {
        async createSession(session, {ttlMs, maxSessions}) {
            const now = Date.now();
            const created = await evalOrganizationWrite(
                redis,
                session.organizationId,
                CREATE_SESSION_LUA,
                2,
                sessionKey(session.id),
                sessionIndexKey(),
                JSON.stringify(session),
                ttlMs,
                now,
                maxSessions,
                session.id,
                now + ttlMs
            );
            return Number(created) === 1;
        },
        async getSession(id, ttlMs) {
            const session = parseSession(await redis.get(sessionKey(id)));
            if (!session || session.organizationId === undefined) return null;
            const raw = (await evalOrganizationWrite(
                redis,
                session.organizationId,
                GET_SESSION_LUA,
                2,
                sessionKey(id),
                sessionIndexKey(),
                ttlMs,
                id,
                Date.now() + ttlMs
            )) as string | null;
            return parseSession(raw);
        }
    };
}

function elicitationWaitOps(redis: Redis): WaitOps {
    return {
        async deleteSession(id, binding) {
            const raws = (await redis.eval(
                DELETE_SESSION_LUA,
                3,
                sessionKey(id),
                sessionIndexKey(),
                waitsKey(id),
                id,
                binding
            )) as string[] | null;
            if (raws === null) return null;
            return raws
                .map(parseWait)
                .filter((wait): wait is McpElicitationWait => wait !== null);
        },
        async registerWait(wait) {
            await evalOrganizationWrite(
                redis,
                wait.organizationId,
                REGISTER_WAIT_LUA,
                1,
                waitsKey(wait.sessionId),
                wait.requestId,
                JSON.stringify(wait),
                Math.max(1, wait.expiresAtMs - Date.now())
            );
        },
        async takeWait({sessionId, requestId, binding}) {
            const raw = (await redis.eval(
                TAKE_WAIT_LUA,
                1,
                waitsKey(sessionId),
                requestId,
                binding,
                Date.now()
            )) as string | null;
            return parseWait(raw);
        }
    };
}

export function createMcpElicitationsStore(clients: {
    redis: Redis;
    pubsub: RedisPubSub;
}): McpElicitationsPort {
    const {redis, pubsub} = clients;
    return {
        ...elicitationSessionOps(redis),
        ...elicitationWaitOps(redis),
        async deliver(delivery) {
            // PUBLISH counts receivers: zero means the waiting instance is gone.
            const receivers = await redis.publish(
                deliveryChannel(delivery.instanceId),
                JSON.stringify(delivery)
            );
            return receivers > 0;
        },
        async onDelivery(instanceId, handler) {
            await pubsub.subscribe(
                deliveryChannel(instanceId),
                (_channel, payload) => {
                    const delivery = parseDelivery(payload);
                    if (delivery?.instanceId === instanceId) handler(delivery);
                }
            );
        }
    };
}

async function purgeApprovals(
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint
): Promise<void> {
    await scanRedisKeys(
        redis,
        `${prefix()}:approval:*`,
        async (key) => {
            const raw = await redis.get(key);
            const record = parseApproval(raw);
            if (!record)
                throw new Error(
                    'organization_redis_legacy_ownership_ambiguous'
                );
            if (record.organizationId === organizationId)
                await redisCleanupMutation(scope, () =>
                    redis.eval(
                        REVOKE_LUA,
                        4,
                        ...approvalKeys(record),
                        raw!,
                        record.id
                    )
                );
        },
        scope
    );
}

async function purgeRoutines(
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint
): Promise<void> {
    await scanRedisKeys(
        redis,
        `${prefix()}:routine:*`,
        async (key) => {
            const raw = await redis.get(key);
            const record = parseRoutine(raw);
            if (!record)
                throw new Error(
                    'organization_redis_legacy_ownership_ambiguous'
                );
            if (record.organizationId === organizationId)
                await redisCleanupMutation(scope, () =>
                    redis.eval(
                        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
                        1,
                        key,
                        raw!
                    )
                );
        },
        scope
    );
}

async function purgeElicitations(
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint
): Promise<void> {
    await scanRedisKeys(
        redis,
        `${prefix()}:elicit-session:*`,
        async (key) => {
            const session = parseSession(await redis.get(key));
            if (!session || session.organizationId === undefined)
                throw new Error(
                    'organization_redis_legacy_ownership_ambiguous'
                );
            if (session.organizationId === organizationId)
                await redisCleanupMutation(scope, () =>
                    redis.eval(
                        "redis.call('DEL',KEYS[1],KEYS[2]); redis.call('ZREM',KEYS[3],ARGV[1]); return 1",
                        3,
                        key,
                        waitsKey(session.id),
                        sessionIndexKey(),
                        session.id
                    )
                );
        },
        scope
    );
}

export async function purgeOrganizationMcpConsent(
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint = {}
): Promise<void> {
    await purgeApprovals(redis, organizationId, scope);
    await purgeRoutines(redis, organizationId, scope);
    await purgeElicitations(redis, organizationId, scope);
}
