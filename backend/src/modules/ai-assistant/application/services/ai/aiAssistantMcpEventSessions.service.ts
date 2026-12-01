import {createHash, randomUUID} from 'node:crypto';

import {tuning} from '@platform/config';
import {evalOrganizationWrite} from '@platform/redis/RedisStream';

import type {
    McpStreamPrincipal,
    McpStreamSession,
    McpStreamSubscription
} from '@platform/redis/ports';
import type {Redis} from 'ioredis';

export type {
    McpReplay,
    McpStreamFrame,
    McpStreamPrincipal,
    McpStreamSession,
    McpStreamSubscription
} from '@platform/redis/ports';

export const MAX_SUBSCRIPTIONS = 32;
export const MAX_RETAINED_MESSAGES = 256;
export const MAX_FRAME_BYTES = 16 * 1024;
export const READER_LEASE_MS = 5_000;

interface SessionRecord extends McpStreamPrincipal {
    id: string;
    binding: string;
    expiresAtMs: number;
}

function principalBinding(principal: McpStreamPrincipal): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                principal.username,
                principal.userId ?? null,
                principal.organizationId,
                principal.credentialId
            ])
        )
        .digest('hex');
}

function sessionTtlMs(): number {
    return tuning.mcp.sessionTtlMin * 60_000;
}

function sessionKey(id: string): string {
    return `${tuning.redis.keyPrefix}:mcp:event-session:${id}`;
}

export function sessionIndexKey(): string {
    return `${tuning.redis.keyPrefix}:mcp:event-session-index`;
}

export function subscriptionsKey(id: string): string {
    return `${tuning.redis.keyPrefix}:mcp:event-subscriptions:${id}`;
}

export function streamKey(id: string): string {
    return `${tuning.redis.keyPrefix}:mcp:event-stream:${id}`;
}

export function readerLeaseKey(id: string): string {
    return `${tuning.redis.keyPrefix}:mcp:event-reader:${id}`;
}

function credentialIsCurrent(
    principal: McpStreamPrincipal,
    nowMs = Date.now()
): boolean {
    return (
        principal.credentialExpiresAtMs === undefined ||
        principal.credentialExpiresAtMs > nowMs
    );
}

function samePrincipal(
    stored: McpStreamPrincipal,
    current: McpStreamPrincipal
): boolean {
    return (
        stored.username === current.username &&
        stored.userId === current.userId &&
        stored.organizationId === current.organizationId &&
        stored.credentialId === current.credentialId
    );
}

export function parseRecord(raw: string): SessionRecord | undefined {
    try {
        const value = JSON.parse(raw) as Partial<SessionRecord>;
        if (
            typeof value.id !== 'string' ||
            typeof value.binding !== 'string' ||
            typeof value.username !== 'string' ||
            typeof value.credentialId !== 'string' ||
            typeof value.expiresAtMs !== 'number'
        ) {
            return undefined;
        }
        return value as SessionRecord;
    } catch {
        return undefined;
    }
}

export async function createMcpStreamSession(
    principal: McpStreamPrincipal,
    redis: Redis,
    id: string = randomUUID()
): Promise<string> {
    if (!credentialIsCurrent(principal)) {
        throw new Error('MCP credential has expired');
    }
    const expiresAtMs = Math.min(
        Date.now() + sessionTtlMs(),
        principal.credentialExpiresAtMs ?? Number.POSITIVE_INFINITY
    );
    const ttlMs = Math.max(1, expiresAtMs - Date.now());
    const record: SessionRecord = {
        ...principal,
        id,
        binding: principalBinding(principal),
        expiresAtMs
    };
    const created = (await evalOrganizationWrite(
        redis,
        principal.organizationId,
        `redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[4])
redis.call('ZADD', KEYS[2], ARGV[5], ARGV[6])
return 1`,
        2,
        sessionKey(id),
        sessionIndexKey(),
        String(Date.now()),
        String(tuning.mcp.maxSessions),
        JSON.stringify(record),
        String(ttlMs),
        String(expiresAtMs),
        id
    )) as number;
    if (created !== 1) throw new Error('MCP session limit reached');
    return id;
}

export async function getMcpStreamSession(
    id: string | undefined,
    principal: McpStreamPrincipal,
    redis: Redis,
    touch = true
): Promise<McpStreamSession | undefined> {
    if (!id || !credentialIsCurrent(principal)) return undefined;
    const store = redis;
    const stored = await store.get(sessionKey(id));
    const record = parseRecord(stored ?? '');
    if (!record || !samePrincipal(record, principal)) return undefined;
    if (touch) {
        const expiresAtMs = Math.min(
            Date.now() + sessionTtlMs(),
            record.credentialExpiresAtMs ?? Number.POSITIVE_INFINITY
        );
        const ttlMs = Math.max(1, expiresAtMs - Date.now());
        const touched = (await evalOrganizationWrite(
            store,
            principal.organizationId,
            `local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local record = cjson.decode(raw)
if record.binding ~= ARGV[1] then return 0 end
record.expiresAtMs = tonumber(ARGV[2])
redis.call('SET', KEYS[1], cjson.encode(record), 'PX', ARGV[3])
redis.call('PEXPIRE', KEYS[2], ARGV[3])
redis.call('PEXPIRE', KEYS[3], ARGV[3])
redis.call('ZADD', KEYS[4], ARGV[4], ARGV[5])
return 1`,
            4,
            sessionKey(id),
            subscriptionsKey(id),
            streamKey(id),
            sessionIndexKey(),
            record.binding,
            String(expiresAtMs),
            String(ttlMs),
            String(expiresAtMs),
            id
        )) as number;
        if (touched !== 1) return undefined;
        record.expiresAtMs = expiresAtMs;
    }
    return record;
}

export async function deleteMcpStreamSession(
    id: string,
    principal: McpStreamPrincipal,
    redis: Redis
): Promise<boolean> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store, false))) return false;
    const deleted =
        (await store.del(sessionKey(id), subscriptionsKey(id), streamKey(id))) >
        0;
    await store.zrem(sessionIndexKey(), id);
    return deleted;
}

export async function subscribeMcpStream(
    id: string,
    principal: McpStreamPrincipal,
    subscription: McpStreamSubscription,
    redis: Redis
): Promise<void> {
    const store = redis;
    const session = await getMcpStreamSession(id, principal, store);
    if (!session) throw new Error('Unknown or unauthorized MCP session');
    const key = subscriptionsKey(id);
    const result = (await evalOrganizationWrite(
        store,
        principal.organizationId,
        `if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 and redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`,
        1,
        key,
        subscription.uri,
        subscription.cursor ?? '',
        String(MAX_SUBSCRIPTIONS),
        String(Math.max(1, session.expiresAtMs - Date.now()))
    )) as number;
    if (result !== 1) throw new Error('MCP subscription limit reached');
}

export async function unsubscribeMcpStream(
    id: string,
    principal: McpStreamPrincipal,
    uri: string,
    redis: Redis
): Promise<boolean> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store))) return false;
    return (await store.hdel(subscriptionsKey(id), uri)) === 1;
}

export async function listMcpStreamSubscriptions(
    id: string,
    principal: McpStreamPrincipal,
    redis: Redis
): Promise<McpStreamSubscription[]> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store))) return [];
    const values = await store.hgetall(subscriptionsKey(id));
    return Object.entries(values).map(([uri, cursor]) => ({
        uri,
        ...(cursor ? {cursor} : {})
    }));
}

export async function updateMcpSubscriptionCursor(
    id: string,
    principal: McpStreamPrincipal,
    uri: string,
    cursor: string,
    redis: Redis,
    readerOwner?: string
): Promise<boolean> {
    const store = redis;
    if (!(await getMcpStreamSession(id, principal, store))) return false;
    const updated = (await evalOrganizationWrite(
        store,
        principal.organizationId,
        `${readerOwner ? "if redis.call('GET', KEYS[2]) ~= ARGV[3] then return -1 end" : ''}
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 1`,
        readerOwner ? 2 : 1,
        subscriptionsKey(id),
        ...(readerOwner ? [readerLeaseKey(id)] : []),
        uri,
        cursor,
        ...(readerOwner ? [readerOwner] : [])
    )) as number;
    return updated === 1;
}
