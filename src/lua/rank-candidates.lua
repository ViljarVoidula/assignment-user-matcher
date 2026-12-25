-- Rank one user's candidates: the weighted union of their tag indexes minus
-- everything they may not be offered, best first (scores are negated, so
-- ascending order is best score first, ties in id order).
--
-- The order is exactly what
--   ZUNIONSTORE candidates <tags> WEIGHTS <-w...>
--   ZDIFFSTORE final candidates <excludes>
-- gives. Nearly every pass reads one page of it, so that page is picked
-- without writing the rest: ZDIFFSTORE copies the whole eligible queue. Those
-- two commands still run when the set is small, when the caller needs all of
-- it (limit 0), or when exclusions remove so much that filtering here would
-- be slower.
--
-- KEYS: 1 candidates (temp)   2 final (temp)
--         Another pass for the same user may be reading `final`, so only the
--         complete, filtered ranking is ever written to it.
--       3 rejected (set)      4 vetoed (set)     5 offer cooldown (zset)
--       6 scratch (temp, never outlives the call)
--       7..6+P positive tag indexes, then zero-weight (veto) tag indexes
-- ARGV: 1 now  2 limit (0 = write the full ranking to `final`)
--       3 '1' = continue from the union an earlier call left, if still there
--       4 P
--       5 position (1..P) of an index expected to contain every other
--         candidate, 0 = none
--       6.. P negated weights
-- Returns the first `limit` candidates as a flat [id, score, ...] list.

local candidates, final, scratch = KEYS[1], KEYS[2], KEYS[6]
local FIRST_TAG = 6 -- positive index i is KEYS[FIRST_TAG + i]
-- Keys per command: Lua cannot unpack much more than 8000 arguments, and one
-- wildcard can expand to any number of tags.
local BATCH = 1000
local limit = tonumber(ARGV[2])
local continue = ARGV[3] == '1'
local positives = tonumber(ARGV[4])
local base = tonumber(ARGV[5])
local CHUNK = math.max(50, math.min(500, limit))
-- Entries worth filtering one chunk at a time before ZDIFFSTORE is cheaper.
local MAX_FILTERED = math.max(2000, limit * 4)

-- Elapsed rests are dropped first, so the zset needs no score check below.
redis.call('ZREMRANGEBYSCORE', KEYS[5], '-inf', ARGV[1])

local excludes = {}
for i = 3, #KEYS do
    if (i <= 5 or i > FIRST_TAG + positives) and redis.call('EXISTS', KEYS[i]) == 1 then
        excludes[#excludes + 1] = { key = KEYS[i], isSet = i <= 4 }
    end
end

-- Weighted union of the positive indexes into `dest`, optionally without one.
local function union(dest, skip)
    local keys, weights = {}, {}
    for i = 1, positives do
        if i ~= skip then
            keys[#keys + 1] = KEYS[FIRST_TAG + i]
            weights[#weights + 1] = ARGV[5 + i]
        end
    end
    local size = 0
    for from = 1, #keys, BATCH do
        local to = math.min(from + BATCH - 1, #keys)
        local names, factors = {}, {}
        if from > 1 then names[1], factors[1] = dest, '1' end
        for i = from, to do
            names[#names + 1] = keys[i]
            factors[#factors + 1] = weights[i]
        end
        local args = { dest, #names }
        for _, name in ipairs(names) do args[#args + 1] = name end
        args[#args + 1] = 'WEIGHTS'
        for _, factor in ipairs(factors) do args[#args + 1] = factor end
        size = redis.call('ZUNIONSTORE', unpack(args))
    end
    return size
end

-- Append the allowed entries of a flat [id, score, ...] reply to `out`.
local function keepAllowed(reply, out, extraExclude)
    local ids = {}
    for i = 1, #reply, 2 do ids[#ids + 1] = reply[i] end
    if #ids == 0 then return end
    local drop = {}
    local function mark(key, isSet)
        local found = redis.call(isSet and 'SMISMEMBER' or 'ZMSCORE', key, unpack(ids))
        for i = 1, #ids do
            if (isSet and found[i] == 1) or (not isSet and found[i]) then drop[i] = true end
        end
    end
    for _, exclude in ipairs(excludes) do mark(exclude.key, exclude.isSet) end
    if extraExclude then mark(extraExclude, false) end
    for i = 1, #ids do
        if not drop[i] then out[#out + 1] = { ids[i], reply[i * 2] } end
    end
end

-- First `limit` allowed entries of the ascending `candidates` set, or nil
-- when too much is filtered out for this to be worth it.
local function topOfCandidates()
    if #excludes > 50 then return nil end
    local out, offset = {}, 0
    while #out < limit do
        if offset > MAX_FILTERED then return nil end
        local reply = redis.call('ZRANGE', candidates, offset, offset + CHUNK - 1, 'WITHSCORES')
        keepAllowed(reply, out)
        if #reply < CHUNK * 2 then break end
        offset = offset + CHUNK
    end
    return out
end

-- First `limit` allowed entries of one tag index, highest score first, ties in
-- ascending id order. The index lists ties the other way round when read from
-- the top, so the score the read stops at is read again in id order.
local function topOfIndex(key, extraExclude)
    if #excludes > 50 then return nil end
    local out, offset, lowest = {}, 0, nil
    while #out < limit do
        if offset > MAX_FILTERED then return nil end
        local reply = redis.call('ZREVRANGE', key, offset, offset + CHUNK - 1, 'WITHSCORES')
        keepAllowed(reply, out, extraExclude)
        if #reply < CHUNK * 2 then return out end
        lowest = reply[#reply]
        offset = offset + CHUNK
    end
    while #out > 0 and out[#out][2] == lowest do out[#out] = nil end
    offset = 0
    while #out < limit do
        if offset > MAX_FILTERED then return nil end
        local reply = redis.call('ZRANGEBYSCORE', key, lowest, lowest, 'WITHSCORES', 'LIMIT', offset, CHUNK)
        keepAllowed(reply, out, extraExclude)
        if #reply < CHUNK * 2 then break end
        offset = offset + CHUNK
    end
    return out
end

local function store(entries, weight)
    for from = 1, #entries, CHUNK do
        local args = { scratch }
        for i = from, math.min(from + CHUNK - 1, #entries) do
            local score = entries[i][2]
            args[#args + 1] = weight and string.format('%.17g', tonumber(score) * weight) or score
            args[#args + 1] = entries[i][1]
        end
        redis.call('ZADD', unpack(args))
    end
end

-- One index holds every candidate (`default`, or a user's only tag): only the
-- entries that also carry another tag need their scores added up, and the rest
-- are already in order. Returns the page, or false when that does not
-- hold or would not pay off.
local function rankFromBase()
    local baseKey = KEYS[FIRST_TAG + base]
    local others = 0
    for i = 1, positives do
        if i ~= base then others = others + redis.call('ZCARD', KEYS[FIRST_TAG + i]) end
    end
    local size = redis.call('ZCARD', baseKey)
    if size <= limit * 2 or others * 2 > size then return false end

    local top, shared = {}, nil
    if others > 0 then
        local tagged = union(scratch, base)
        local both =
            redis.call('ZINTERSTORE', candidates, 2, scratch, baseKey, 'WEIGHTS', '1', ARGV[5 + base])
        if both ~= tagged then return false end
        top = topOfCandidates()
        shared = candidates
    end
    local rest = top and topOfIndex(baseKey, shared)
    if not rest then return false end
    redis.call('DEL', scratch)
    store(top)
    store(rest, tonumber(ARGV[5 + base]))
    -- Not the union a later call could continue from.
    redis.call('DEL', candidates)
    return redis.call('ZRANGE', scratch, 0, limit - 1, 'WITHSCORES')
end

if limit > 0 and base > 0 then
    local page = rankFromBase()
    redis.call('DEL', scratch)
    if page then return page end
end

if not (continue and redis.call('EXISTS', candidates) == 1) then
    local size = union(candidates)
    redis.call('EXPIRE', candidates, 5)
    if limit > 0 and size > limit * 2 then
        local top = topOfCandidates()
        if top then
            local page = {}
            for i = 1, math.min(limit, #top) do
                page[#page + 1] = top[i][1]
                page[#page + 1] = top[i][2]
            end
            return page
        end
    end
end

local source, from = candidates, 1
repeat
    local args = { final, 1, source }
    for i = from, math.min(from + BATCH - 1, #excludes) do args[#args + 1] = excludes[i].key end
    args[2] = #args - 2
    redis.call('ZDIFFSTORE', unpack(args))
    source, from = final, from + BATCH
until from > #excludes
redis.call('EXPIRE', final, 5)
if limit == 0 then return {} end
return redis.call('ZRANGE', final, 0, limit - 1, 'WITHSCORES')
