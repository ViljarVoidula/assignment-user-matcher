-- claim-queued.lua
-- Claim queued assignments for one worker, atomically with everything that
-- makes the claim true: the pending record, its response deadline, its owner
-- and (when learning is on) the decision context.
--
-- The HDEL on the queued hash is the claim gate — only one caller ever gets 1
-- back for an id. Done as its own round trip, the assignment was then in no
-- store at all until the pending write landed: a concurrent read (cancel, GET,
-- explain) answered "not found" for live work, and a crash in that gap lost the
-- assignment outright. Here the gate and the move are one step.
--
-- KEYS[1] = queued assignments hash
-- KEYS[2] = pending assignments hash
-- KEYS[3] = pending expiry zset (score = response deadline)
-- KEYS[4] = assignment owner hash (assignmentId -> userId)
-- KEYS[5] = learning stats hash
-- KEYS[6] = the worker's backlog set (members 'assignment:<id>')
-- KEYS[7] = the worker's accepted index; passed only when accepted work counts
--           against the backlog limit
-- KEYS[8] = accepted assignments hash, passed with KEYS[7]: an indexed id with
--           no record behind it holds no slot
--
-- ARGV[1] = the worker's user id
-- ARGV[2] = decision TTL in ms
-- ARGV[3] = backlog limit ('' = no limit)
-- then eight fields per assignment:
--   id, pending JSON, deadline (epoch ms), decision key ('' = no decision),
--   decision JSON, decision pointer key, decision id,
--   '1' when the id is exempt from the backlog limit (workflow handoffs)
--
-- The backlog limit is checked here, not by the caller: callers read the
-- backlog earlier, and two passes that both read it as having room would
-- otherwise both fill it. Won ids join the backlog set in the same step.
--
-- Returns one integer per assignment, in order: 1 won, 0 lost (another
-- caller already took it), -1 not claimed because the backlog is full (the
-- assignment is still queued).

local won = {}
local decisions = 0
local limit = tonumber(ARGV[3])
local held = redis.call('SCARD', KEYS[6])
if KEYS[7] and limit ~= nil and held < limit then
    for _, acceptedId in ipairs(redis.call('ZRANGE', KEYS[7], 0, -1)) do
        if held >= limit then break end
        held = held + redis.call('HEXISTS', KEYS[8], acceptedId)
    end
end
for i = 4, #ARGV, 8 do
    local id = ARGV[i]
    local member = 'assignment:' .. id
    local limited = limit ~= nil and ARGV[i + 7] ~= '1'
    if limited and held >= limit and redis.call('SISMEMBER', KEYS[6], member) == 0 then
        won[#won + 1] = -1
    elseif redis.call('HDEL', KEYS[1], id) == 1 then
        redis.call('HSET', KEYS[2], id, ARGV[i + 1])
        redis.call('ZADD', KEYS[3], ARGV[i + 2], id)
        redis.call('HSET', KEYS[4], id, ARGV[1])
        if ARGV[i + 3] ~= '' then
            redis.call('SET', ARGV[i + 3], ARGV[i + 4], 'PX', ARGV[2])
            redis.call('SET', ARGV[i + 5], ARGV[i + 6], 'PX', ARGV[2])
            decisions = decisions + 1
        end
        held = held + redis.call('SADD', KEYS[6], member)
        won[#won + 1] = 1
    else
        won[#won + 1] = 0
    end
end
if decisions > 0 then
    redis.call('HINCRBY', KEYS[5], 'decisions', decisions)
end
return won
