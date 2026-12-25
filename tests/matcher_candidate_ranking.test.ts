import Matcher from '../src/matcher.class';
import { createTestClient } from './helpers/redis';
import { createKeyBuilders } from '../src/utils/keys';
import { expect } from 'chai';

/**
 * Discovery reads one page of a user's candidates without building the whole
 * ranking. These tests hold it to the definition of that ranking: the weighted
 * ZUNIONSTORE of the tag indexes minus the excluded ids, computed here
 * independently with plain Redis commands.
 */
describe('Candidate ranking matches the full union and diff', function () {
    this.timeout(30000);
    const prefix = 'rank_test:';
    const keys = createKeyBuilders({ prefix });
    let redis: any;

    const seeded = (seed: number) => () => {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
    };

    before(async () => {
        redis = createTestClient();
        await redis.connect();
    });
    beforeEach(() => redis.flushDb());
    after(() => redis.quit());

    const reference = async (positive: Array<[string, number]>, zero: string[], userId: string): Promise<string[]> => {
        await redis.zUnionStore(
            'ref:union',
            positive.map(([tag, weight]) => ({ key: keys.tagAssignments(tag), weight: -weight })),
        );
        await redis.zDiffStore('ref:final', [
            'ref:union',
            keys.userRejected(userId),
            keys.userVetoed(userId),
            keys.userOfferCooldown(userId),
            ...zero.map((tag) => keys.tagAssignments(tag)),
        ]);
        return redis.zRange('ref:final', 0, -1);
    };

    /** The ids each page read hands to scoring, in ranking order. */
    const discover = async (matcher: any, user: any, rejectFirst = 0): Promise<string[]> => {
        const asked: string[] = [];
        const original = matcher.matchScore;
        matcher.matchScore = async (_u: any, _t: string, priority: number, id: string) => {
            asked.push(id);
            return asked.length <= rejectFirst ? [0, 0] : [1, priority + 1e6];
        };
        try {
            await matcher.computeCandidatesForUser(user, false);
        } finally {
            matcher.matchScore = original;
        }
        return asked;
    };

    const priorities: Record<string, (r: () => number) => number> = {
        'distinct priorities': (r) => 1 + Math.floor(r() * 1e9),
        'many ties': (r) => 1 + Math.floor(r() * 4),
        'one priority': () => 5,
        'negative and fractional priorities': (r) => Math.round((r() - 0.5) * 800) / 8 || 1,
        'zero priority': () => 0,
    };

    for (const enableDefaultMatching of [true, false]) {
        for (const [name, priorityOf] of Object.entries(priorities)) {
            it(`${name}, default matching ${enableDefaultMatching ? 'on' : 'off'}`, async () => {
                const r = seeded(name.length * 7 + Number(enableDefaultMatching));
                const page = 20;
                const matcher: any = new Matcher(redis, {
                    redisPrefix: prefix,
                    enableDefaultMatching,
                    relevantBatchSize: page,
                });
                const tag = () => `t${Math.floor(r() * 12)}`;
                const ids = Array.from({ length: 1500 }, (_, i) => `a${i}`);
                await Promise.all(
                    ids.map((id) =>
                        matcher.addAssignment({ id, tags: [...new Set([tag(), tag()])], priority: priorityOf(r) }),
                    ),
                );
                const sample = (share: number) => ids.filter(() => r() < share);
                const users: any[] = [
                    { id: 'none', tags: ['t1', 't2'] },
                    { id: 'single', tags: ['t3'] },
                    { id: 'no-match', tags: ['zzz'] },
                    { id: 'wide', tags: ['t*'] },
                    { id: 'overlap', tags: ['t1', 't1*'] },
                    { id: 'weighted', tags: [], routingWeights: { t1: 3, t2: 50, t4: 0.5, t5: 0 } },
                    { id: 'weighted-default', tags: [], routingWeights: { t1: 3, default: 2, 't2*': 0 } },
                ];
                const excluded = [0, 0.05, 0.97];
                for (const base of users) {
                    for (const share of excluded) {
                        const user = { ...base, id: `${base.id}-${share}` };
                        const [rejected, vetoed, resting] = [sample(share), sample(share / 2), sample(share / 2)];
                        if (rejected.length) await redis.sAdd(keys.userRejected(user.id), rejected);
                        if (vetoed.length) await redis.sAdd(keys.userVetoed(user.id), vetoed);
                        if (resting.length) {
                            await redis.zAdd(
                                keys.userOfferCooldown(user.id),
                                resting.map((value) => ({ value, score: Date.now() + 60000 })),
                            );
                        }

                        const weights = user.routingWeights as Record<string, number> | undefined;
                        let positive: Array<[string, number]> = weights
                            ? Object.entries(weights).filter(([, w]) => w > 0)
                            : user.tags.map((t: string) => [t, 1]);
                        if (!weights && enableDefaultMatching) positive.push(['default', 1]);
                        const all: string[] = await redis.zRange(keys.allTags(), 0, -1);
                        const expand = (pattern: string) =>
                            pattern.endsWith('*') ? all.filter((t) => t.startsWith(pattern.slice(0, -1))) : [pattern];
                        positive = positive.flatMap(([t, w]) => expand(t).map((x): [string, number] => [x, w]));
                        // A custom matchScore would switch vetoes off; only the scoring call is stubbed.
                        const zero = Object.entries(weights ?? {})
                            .filter(([, w]) => w === 0)
                            .flatMap(([t]) => expand(t));

                        const expected = await reference(positive, zero, user.id);
                        const label = `${user.id}`;
                        const firstPage = await discover(matcher, user);
                        expect([...firstPage].sort(), label).to.deep.equal(expected.slice(0, page).sort());

                        // Rejecting everything pages on through the same ranking, up to 10 pages.
                        const scanned = await discover(matcher, user, Infinity);
                        const depth = Math.min(expected.length, page * 10);
                        expect(scanned.length, label).to.equal(depth);
                        for (let at = 0; at < depth; at += page) {
                            expect(scanned.slice(at, at + page).sort(), `${label} page at ${at}`).to.deep.equal(
                                expected.slice(at, Math.min(at + page, depth)).sort(),
                            );
                        }
                    }
                }
            });
        }
    }

    it('still ranks work that is missing from the default index', async () => {
        const plain: any = new Matcher(redis, { redisPrefix: prefix, enableDefaultMatching: false, relevantBatchSize: 5 });
        const matcher: any = new Matcher(redis, { redisPrefix: prefix, relevantBatchSize: 5 });
        for (let i = 0; i < 60; i++) await matcher.addAssignment({ id: `d${i}`, tags: ['other'], priority: 10 + i });
        await plain.addAssignment({ id: 'older', tags: ['js'], priority: 9000 });
        const user = { id: 'u', tags: ['js'] };
        const expected = await reference(
            [
                ['js', 1],
                ['default', 1],
            ],
            [],
            'u',
        );
        expect(expected[0]).to.equal('older');
        expect((await discover(matcher, user)).sort()).to.deep.equal(expected.slice(0, 5).sort());
    });

    it('ranks past a head of the queue the user may not be offered', async () => {
        // More excluded entries than the script filters one chunk at a time.
        for (const enableDefaultMatching of [true, false]) {
            await redis.flushDb();
            const matcher: any = new Matcher(redis, { redisPrefix: prefix, enableDefaultMatching, relevantBatchSize: 10 });
            const ids = Array.from({ length: 5000 }, (_, i) => `a${i}`);
            for (let i = 0; i < ids.length; i += 500) {
                await Promise.all(
                    ids.slice(i, i + 500).map((id, j) =>
                        matcher.addAssignment({
                            id,
                            tags: [`t${j % 10}`, `s${j % 7}`],
                            priority: 9000 - ((i + j) >> 2),
                        }),
                    ),
                );
            }
            await redis.sAdd(keys.userRejected('u'), ids.slice(0, 4500));
            for (const tags of [['t1'], ['t1', 't2'], ['t*']]) {
                const all = tags[0] === 't*' ? Array.from({ length: 10 }, (_, i) => `t${i}`) : tags;
                const positive = [...all, ...(enableDefaultMatching ? ['default'] : [])].map((t): [string, number] => [
                    t,
                    1,
                ]);
                const expected = await reference(positive, [], 'u');
                const got = await discover(matcher, { id: 'u', tags });
                expect(got.sort(), tags.join()).to.deep.equal(expected.slice(0, 10).sort());
            }
        }
    });

    const temps = async () => (await redis.keys(`${prefix}tmp:*`)) as string[];

    it('never exposes a partial or unfiltered ranking to a concurrent pass', async () => {
        // default on = the shortcut succeeds; a queue with work missing from
        // the default index = it starts and has to fall back.
        for (const mixed of [false, true]) {
            await redis.flushDb();
            const plain: any = new Matcher(redis, { redisPrefix: prefix, enableDefaultMatching: false });
            const matcher: any = new Matcher(redis, { redisPrefix: prefix, relevantBatchSize: 5 });
            for (let i = 0; i < 100; i++) {
                await matcher.addAssignment({ id: `d${i}`, tags: [i % 5 ? 'other' : 'js'], priority: 10 + i });
            }
            if (mixed) await plain.addAssignment({ id: 'older', tags: ['js'], priority: 1 });
            await redis.sAdd(keys.userRejected('u'), ['d95', 'd99']);
            const user = { id: 'u', tags: ['js'] };
            await discover(matcher, user, Infinity);
            const complete = await redis.zRange(keys.tempUserFinal('u'), 0, -1);
            expect(complete).to.have.length(mixed ? 99 : 98);
            await discover(matcher, user); // another pass, first page only
            expect(await redis.zRange(keys.tempUserFinal('u'), 0, -1)).to.deep.equal(complete);
            for (const key of await temps()) expect(await redis.ttl(key), key).to.be.greaterThan(0);
        }
    });

    it('does not step over work when others claim between pages', async () => {
        for (const enableDefaultMatching of [true, false]) {
            await redis.flushDb();
            const matcher: any = new Matcher(redis, { redisPrefix: prefix, enableDefaultMatching, relevantBatchSize: 10 });
            for (let i = 0; i < 60; i++) await matcher.addAssignment({ id: `d${i}`, tags: ['js'], priority: 1000 - i });
            const asked: string[] = [];
            matcher.matchScore = async (_u: any, _t: string, _p: number, id: string) => {
                asked.push(id);
                if (asked.length === 10) for (let i = 0; i < 8; i++) await matcher.removeAssignment(`d${i}`);
                return [0, 0];
            };
            await matcher.computeCandidatesForUser({ id: 'u', tags: ['js'] }, false);
            for (let i = 0; i < 60; i++)
                expect(
                    asked.filter((id) => id === `d${i}`),
                    `d${i}`,
                ).to.have.length(1);
        }
    });

    it('handles a wildcard over thousands of tags, wanted or vetoed', async () => {
        const matcher: any = new Matcher(redis, {
            redisPrefix: prefix,
            enableDefaultMatching: false,
            relevantBatchSize: 5,
        });
        const tags = Array.from({ length: 9000 }, (_, i) => `c:${i}`);
        await redis.zAdd(
            keys.allTags(),
            tags.map((value) => ({ value, score: 0 })),
        );
        for (const i of [0, 999, 1000, 4500, 8999]) {
            await matcher.addAssignment({ id: `w${i}`, tags: [`c:${i}`, 'js'], priority: 1 + i });
        }
        await matcher.addAssignment({ id: 'free', tags: ['js'], priority: 1 });
        expect(await discover(matcher, { id: 'u', tags: ['c:*'] })).to.deep.equal([
            'w8999',
            'w4500',
            'w1000',
            'w999',
            'w0',
        ]);
        const { selected } = await matcher.computeCandidatesForUser(
            { id: 'v', tags: [], routingWeights: { js: 5, 'c:*': 0 } },
            false,
        );
        expect(selected.map((s: any) => s.id)).to.deep.equal(['free']);
    });

    it('applies every veto when thousands of vetoed tags are in use', async () => {
        const matcher: any = new Matcher(redis, {
            redisPrefix: prefix,
            enableDefaultMatching: false,
            relevantBatchSize: 5,
        });
        for (let i = 0; i < 2500; i += 500) {
            await Promise.all(
                Array.from({ length: 500 }, (_, j) =>
                    matcher.addAssignment({ id: `v${i + j}`, tags: [`c:${i + j}`, 'js'], priority: 100 + i + j }),
                ),
            );
        }
        for (let i = 0; i < 8; i++) await matcher.addAssignment({ id: `free${i}`, tags: ['js'], priority: 1 + i });
        const { selected } = await matcher.computeCandidatesForUser(
            { id: 'v', tags: [], routingWeights: { js: 5, 'c:*': 0 } },
            false,
        );
        expect(selected.map((s: any) => s.id)).to.deep.equal(['free7', 'free6', 'free5', 'free4', 'free3']);
    });

    it('evaluates exactly the asked ids wherever they rank', async () => {
        const matcher: any = new Matcher(redis, { redisPrefix: prefix, relevantBatchSize: 5 });
        for (let i = 0; i < 80; i++) await matcher.addAssignment({ id: `d${i}`, tags: ['js'], priority: 100 + i });
        await redis.sAdd(keys.userRejected('u'), 'd1');
        const { selected } = await matcher.computeCandidatesForUser(
            { id: 'u', tags: ['js'] },
            false,
            undefined,
            undefined,
            ['d0', 'd1', 'd2', 'gone'],
        );
        expect(selected.map((s: any) => s.id)).to.deep.equal(['d2', 'd0']);
    });

    it('reads the learning model once per bulk pass', async () => {
        for (const enableFairTiebreaker of [false, true]) {
            const matcher: any = new Matcher(redis, { redisPrefix: prefix, enableLearning: true, enableFairTiebreaker });
            for (const id of ['a', 'b', 'c']) await matcher.addUser({ id, tags: ['js'] });
            await matcher.addAssignment({ id: `job-${enableFairTiebreaker}`, tags: ['js'], priority: 1 });
            const load = matcher.learning.loadModels.bind(matcher.learning);
            let reads = 0;
            matcher.learning.loadModels = () => (reads++, load());
            await matcher.matchUsersAssignments();
            expect(reads).to.equal(1);
        }
    });
});
