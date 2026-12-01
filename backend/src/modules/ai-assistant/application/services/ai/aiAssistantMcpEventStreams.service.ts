import {tuning} from '@platform/config';
import {
    evalOrganizationWrite,
    type RedisCleanupCheckpoint,
    redisCleanupMutation,
    scanRedisKeys
} from '@platform/redis/RedisStream';

import {
    createMcpStreamSession,
    deleteMcpStreamSession,
    getMcpStreamSession,
    listMcpStreamSubscriptions,
    MAX_FRAME_BYTES,
    MAX_RETAINED_MESSAGES,
    MAX_SUBSCRIPTIONS,
    parseRecord,
    READER_LEASE_MS,
    readerLeaseKey,
    sessionIndexKey,
    streamKey,
    subscribeMcpStream,
    subscriptionsKey,
    unsubscribeMcpStream,
    updateMcpSubscriptionCursor
} from './aiAssistantMcpEventSessions.service';

import type {
    McpEventStreamsPort,
    McpReplay,
    McpStreamFrame,
    McpStreamPrincipal
} from '@platform/redis/ports';
import type {Redis} from 'ioredis';

export {
    createMcpStreamSession,
    deleteMcpStreamSession,
    getMcpStreamSession,
    listMcpStreamSubscriptions,
    subscribeMcpStream,
    unsubscribeMcpStream,
    updateMcpSubscriptionCursor
} from './aiAssistantMcpEventSessions.service';

export type {
    McpReplay,
    McpStreamFrame,
    McpStreamPrincipal,
    McpStreamSession,
    McpStreamSubscription
} from '@platform/redis/ports';

export async function appendMcpStreamFrame(
    id: string,
    principal: McpStreamPrincipal,
    payload: unknown,
    redis: Redis,
    readerOwner?: string
): Promise<string> {
    const store = redis;
    const session = await getMcpStreamSession(id, principal, store);
    if (!session) throw new Error('Unknown or unauthorized MCP session');
    const encoded = JSON.stringify(payload);
    if (Buffer.byteLength(encoded) > MAX_FRAME_BYTES) {
        throw new Error('MCP stream frame exceeds retained frame limit');
    }
    const eventId = (await evalOrganizationWrite(
        store,
        principal.organizationId,
        `
if ARGV[1] ~= '' and redis.call('GET',KEYS[2]) ~= ARGV[1] then return false end
return redis.call('XADD',KEYS[1],'MAXLEN','=',ARGV[2],'*','payload',ARGV[3])`,
        2,
        streamKey(id),
        readerLeaseKey(id),
        readerOwner ?? '',
        MAX_RETAINED_MESSAGES,
        encoded
    )) as string | null;
    if (!eventId) throw new Error('MCP event reader lease was lost');
    await store.pexpire(
        streamKey(id),
        Math.max(1, session.expiresAtMs - Date.now())
    );
    return eventId;
}

function streamIdBefore(left: string, right: string): boolean {
    const [leftMs, leftSeq] = left.split('-').map(Number);
    const [rightMs, rightSeq] = right.split('-').map(Number);
    return leftMs < rightMs || (leftMs === rightMs && leftSeq < rightSeq);
}

function frameFromEntry(entry: [string, string[]]): McpStreamFrame | undefined {
    const payloadAt = entry[1].indexOf('payload');
    if (payloadAt < 0 || payloadAt + 1 >= entry[1].length) return undefined;
    try {
        return {id: entry[0], payload: JSON.parse(entry[1][payloadAt + 1])};
    } catch {
        return undefined;
    }
}

export async function replayMcpStreamFrames(
    id: string,
    principal: McpStreamPrincipal,
    afterId: string | undefined,
    redis: Redis
): Promise<McpReplay> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store))) {
        throw new Error('Unknown or unauthorized MCP session');
    }
    const first = (await store.xrange(streamKey(id), '-', '+', 'COUNT', 1)) as [
        string,
        string[]
    ][];
    const gap = Boolean(
        afterId && first[0] && streamIdBefore(afterId, first[0][0])
    );
    const entries = (await store.xrange(
        streamKey(id),
        afterId ? `(${afterId}` : '-',
        '+',
        'COUNT',
        MAX_RETAINED_MESSAGES
    )) as [string, string[]][];
    return {
        frames: entries.map(frameFromEntry).filter(Boolean) as McpStreamFrame[],
        gap
    };
}

async function acquireMcpStreamReader(
    id: string,
    principal: McpStreamPrincipal,
    owner: string,
    redis: Redis
): Promise<boolean> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store))) return false;
    // No NX: a resuming client replaces a stream the server has not seen drop
    return (
        (await evalOrganizationWrite(
            store,
            principal.organizationId,
            "return redis.call('SET',KEYS[1],ARGV[1],'PX',ARGV[2])",
            1,
            readerLeaseKey(id),
            owner,
            READER_LEASE_MS
        )) === 'OK'
    );
}

async function renewMcpStreamReader(
    id: string,
    owner: string,
    redis: Redis
): Promise<boolean> {
    const renewed = (await redis.eval(
        `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`,
        1,
        readerLeaseKey(id),
        owner,
        String(READER_LEASE_MS)
    )) as number;
    return renewed === 1;
}

async function ownsMcpStreamReader(
    id: string,
    owner: string,
    redis: Redis
): Promise<boolean> {
    return (await redis.get(readerLeaseKey(id))) === owner;
}

async function releaseMcpStreamReader(
    id: string,
    owner: string,
    redis: Redis
): Promise<void> {
    await redis.eval(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`,
        1,
        readerLeaseKey(id),
        owner
    );
}

export const MCP_EVENT_STREAM_LIMITS = {
    maxSubscriptions: MAX_SUBSCRIPTIONS,
    maxRetainedMessages: MAX_RETAINED_MESSAGES,
    maxFrameBytes: MAX_FRAME_BYTES
} as const;

export function createMcpEventStreamsStore(redis: Redis): McpEventStreamsPort {
    return {
        createSession: (principal, id) =>
            createMcpStreamSession(principal, redis, id),
        getSession: (id, principal, touch) =>
            getMcpStreamSession(id, principal, redis, touch),
        deleteSession: (id, principal) =>
            deleteMcpStreamSession(id, principal, redis),
        subscribe: (id, principal, subscription) =>
            subscribeMcpStream(id, principal, subscription, redis),
        unsubscribe: (id, principal, uri) =>
            unsubscribeMcpStream(id, principal, uri, redis),
        listSubscriptions: (id, principal) =>
            listMcpStreamSubscriptions(id, principal, redis),
        updateCursor: (id, principal, uri, cursor, readerOwner) =>
            updateMcpSubscriptionCursor(
                id,
                principal,
                uri,
                cursor,
                redis,
                readerOwner
            ),
        appendFrame: (id, principal, payload, readerOwner) =>
            appendMcpStreamFrame(id, principal, payload, redis, readerOwner),
        replay: (id, principal, afterId) =>
            replayMcpStreamFrames(id, principal, afterId, redis),
        acquireReader: (id, principal, owner) =>
            acquireMcpStreamReader(id, principal, owner, redis),
        renewReader: (id, owner) => renewMcpStreamReader(id, owner, redis),
        ownsReader: (id, owner) => ownsMcpStreamReader(id, owner, redis),
        releaseReader: (id, owner) => releaseMcpStreamReader(id, owner, redis),
        available: () => true
    };
}

export async function purgeOrganizationMcpEventStreams(
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint = {}
): Promise<void> {
    await scanRedisKeys(
        redis,
        `${tuning.redis.keyPrefix}:mcp:event-session:*`,
        async (key) => {
            const record = parseRecord((await redis.get(key)) ?? '');
            if (!record)
                throw new Error(
                    'organization_redis_legacy_ownership_ambiguous'
                );
            if (record.organizationId !== organizationId) return;
            await redisCleanupMutation(scope, () =>
                redis.eval(
                    "redis.call('DEL',KEYS[1],KEYS[2],KEYS[3],KEYS[4]); redis.call('ZREM',KEYS[5],ARGV[1]); return 1",
                    5,
                    key,
                    subscriptionsKey(record.id),
                    streamKey(record.id),
                    readerLeaseKey(record.id),
                    sessionIndexKey(),
                    record.id
                )
            );
        },
        scope
    );
}
