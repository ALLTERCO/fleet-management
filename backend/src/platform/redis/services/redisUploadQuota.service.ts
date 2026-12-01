// Open upload sessions per user and declared bytes per org, in Redis so every
// backend process shares one count. One script per acquire (one round trip);
// the org and user keys share a hash tag so it also runs on a cluster.

import {tuning} from '../../config/tuning';

import type {Redis} from 'ioredis';
import type {
    UploadQuotaAcquireInput,
    UploadQuotaPort,
    UploadQuotaScope
} from '../ports';

const DENY_USER_SESSIONS = 1;
const DENY_ORG_BYTES = 2;

// KEYS: user zset, org zset (only when ARGV[7] is 1).
// Org members are "<sessionId>|<bytes>" so the byte total needs no second key.
const ACQUIRE_LUA = `
local now = tonumber(ARGV[1])
local expires = tonumber(ARGV[2])
local bytes = tonumber(ARGV[4])
local maxUser = tonumber(ARGV[5])
local maxOrgBytes = tonumber(ARGV[6])
local hasOrg = ARGV[7] == '1'
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if maxUser > 0 and redis.call('ZCARD', KEYS[1]) >= maxUser then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    return {${DENY_USER_SESSIONS}, tonumber(oldest[2])}
end
if hasOrg then
    redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
    if maxOrgBytes > 0 then
        local total = 0
        for _, member in ipairs(redis.call('ZRANGE', KEYS[2], 0, -1)) do
            local sep = string.find(member, '|', 1, true)
            total = total + tonumber(string.sub(member, sep + 1))
        end
        if total + bytes > maxOrgBytes then
            local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
            local retryAt = now
            if oldest[2] then retryAt = tonumber(oldest[2]) end
            return {${DENY_ORG_BYTES}, retryAt}
        end
    end
end
local ttl = expires - now
redis.call('ZADD', KEYS[1], expires, ARGV[3])
if redis.call('PTTL', KEYS[1]) < ttl then redis.call('PEXPIRE', KEYS[1], ttl) end
if hasOrg then
    redis.call('ZADD', KEYS[2], expires, ARGV[3] .. '|' .. ARGV[4])
    if redis.call('PTTL', KEYS[2]) < ttl then redis.call('PEXPIRE', KEYS[2], ttl) end
end
return {0, 0}
`;

// KEYS: user zset, optional org zset. ARGV: now, expires, user member, org member.
const EXTEND_LUA = `
local now = tonumber(ARGV[1])
local expires = tonumber(ARGV[2])
local ttl = expires - now
if redis.call('ZADD', KEYS[1], 'XX', 'CH', expires, ARGV[3]) > 0 then
    if redis.call('PTTL', KEYS[1]) < ttl then redis.call('PEXPIRE', KEYS[1], ttl) end
end
if KEYS[2] and redis.call('ZADD', KEYS[2], 'XX', 'CH', expires, ARGV[4]) > 0 then
    if redis.call('PTTL', KEYS[2]) < ttl then redis.call('PEXPIRE', KEYS[2], ttl) end
end
return 1
`;

function clusterSlotKey(scope: UploadQuotaScope): string {
    return scope.orgId ? `o:${scope.orgId}` : `u:${scope.userKey}`;
}

export function uploadQuotaKeys(scope: UploadQuotaScope): {
    user: string;
    org: string | null;
} {
    const base = `${tuning.redis.keyPrefix}:upload-open:{${clusterSlotKey(scope)}}`;
    return {
        user: `${base}:user:${scope.userKey}`,
        org: scope.orgId ? `${base}:org` : null
    };
}

export function createUploadQuotaStore(redis: Redis): UploadQuotaPort {
    return {
        async acquire(input: UploadQuotaAcquireInput) {
            const keys = uploadQuotaKeys(input);
            const reply = (await redis.eval(
                ACQUIRE_LUA,
                keys.org ? 2 : 1,
                ...(keys.org ? [keys.user, keys.org] : [keys.user]),
                input.nowMs,
                input.expiresAtMs,
                input.sessionId,
                input.bytes,
                input.maxUserSessions ?? 0,
                input.maxOrgBytes ?? 0,
                keys.org ? '1' : '0'
            )) as [number, number];
            const [denied, retryAtMs] = reply.map(Number);
            if (denied === 0) return {ok: true};
            return {
                ok: false,
                reason:
                    denied === DENY_USER_SESSIONS
                        ? 'user_sessions'
                        : 'org_bytes',
                retryAfterMs: Math.max(0, retryAtMs - input.nowMs)
            };
        },
        async extend(scope, sessionId, bytes, expiresAtMs) {
            const keys = uploadQuotaKeys(scope);
            await redis.eval(
                EXTEND_LUA,
                keys.org ? 2 : 1,
                ...(keys.org ? [keys.user, keys.org] : [keys.user]),
                Date.now(),
                expiresAtMs,
                sessionId,
                `${sessionId}|${bytes}`
            );
        },
        async release(scope, sessionId, bytes) {
            const keys = uploadQuotaKeys(scope);
            const pipeline = redis.multi().zrem(keys.user, sessionId);
            if (keys.org) pipeline.zrem(keys.org, `${sessionId}|${bytes}`);
            await pipeline.exec();
        }
    };
}
