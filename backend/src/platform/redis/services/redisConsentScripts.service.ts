// Lua scripts of the consent stores; each runs as one atomic Redis step.

// Indexes are scored by expiry, so pruning by score drops dead members and the
// key itself expires with its last member.
export const GRANT_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[4])
if not redis.call('ZSCORE', KEYS[2], ARGV[3]) and redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[5]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
for i = 2, 4 do
  redis.call('ZADD', KEYS[i], ARGV[2], ARGV[3])
  local last = redis.call('ZRANGE', KEYS[i], -1, -1, 'WITHSCORES')
  redis.call('PEXPIREAT', KEYS[i], last[2])
end
return 1
`.trim();

// A tenant admin's block survives an owner's attempt to switch the mode on.
export const ROUTINE_PUT_LUA = `
local current = redis.call('GET', KEYS[1])
if current and ARGV[3] ~= '1' and cjson.decode(current).blocked == true then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
return 1
`.trim();

// Only a forced remove (an admin unblock) deletes an admin block.
export const ROUTINE_REMOVE_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
if ARGV[1] ~= '1' and cjson.decode(current).blocked == true then return 0 end
redis.call('DEL', KEYS[1])
return 1
`.trim();

// Returns 1 while the mode stays on, 0 once it dropped, -1 when it was not on.
export const ROUTINE_DECLINE_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then return -1 end
local record = cjson.decode(current)
if record.blocked == true then return -1 end
record.declines = (tonumber(record.declines) or 0) + 1
if record.declines >= tonumber(ARGV[1]) then
  redis.call('DEL', KEYS[1])
  return 0
end
redis.call('SET', KEYS[1], cjson.encode(record), 'KEEPTTL')
return 1
`.trim();

export const ROUTINE_CLEAR_DECLINES_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
local record = cjson.decode(current)
if record.blocked == true or (tonumber(record.declines) or 0) == 0 then return 0 end
record.declines = 0
redis.call('SET', KEYS[1], cjson.encode(record), 'KEEPTTL')
return 1
`.trim();

// Compare-and-delete: a re-grant between the read and this call is kept.
export const REVOKE_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
for i = 2, 4 do redis.call('ZREM', KEYS[i], ARGV[2]) end
return 1
`.trim();

export const CREATE_SESSION_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[3])
if not redis.call('ZSCORE', KEYS[2], ARGV[5]) and redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[6], ARGV[5])
redis.call('PEXPIRE', KEYS[2], ARGV[2])
return 1
`.trim();

export const GET_SESSION_LUA = `
local value = redis.call('GET', KEYS[1])
if not value then return false end
redis.call('PEXPIRE', KEYS[1], ARGV[1])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[2])
redis.call('PEXPIRE', KEYS[2], ARGV[1])
return value
`.trim();

export const DELETE_SESSION_LUA = `
local value = redis.call('GET', KEYS[1])
if not value or cjson.decode(value).binding ~= ARGV[2] then return false end
redis.call('DEL', KEYS[1])
redis.call('ZREM', KEYS[2], ARGV[1])
local waits = redis.call('HVALS', KEYS[3])
redis.call('DEL', KEYS[3])
return waits
`.trim();

export const REGISTER_WAIT_LUA = `
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
if redis.call('PTTL', KEYS[1]) < tonumber(ARGV[3]) then
  redis.call('PEXPIRE', KEYS[1], ARGV[3])
end
return 1
`.trim();

// Only the owner may take a wait, and an expired one is dropped, not returned.
export const TAKE_WAIT_LUA = `
local value = redis.call('HGET', KEYS[1], ARGV[1])
if not value then return false end
local wait = cjson.decode(value)
if wait.binding ~= ARGV[2] then return false end
redis.call('HDEL', KEYS[1], ARGV[1])
if tonumber(wait.expiresAtMs) <= tonumber(ARGV[3]) then return false end
return value
`.trim();
