import { expect } from 'chai';
import Matcher from '../src/matcher.class';
import { createTestClient } from './helpers/redis';
import type { RedisClientType } from '../src/types/matcher';

describe('countAcceptedInBacklog', () => {
    let redis: RedisClientType;

    before(async () => {
        redis = createTestClient() as unknown as RedisClientType;
        await (redis as any).connect();
    });
    beforeEach(async () => {
        await redis.flushDb();
    });
    after(async () => {
        await redis.flushDb();
        await (redis as any).quit();
    });

    const build = (options: Record<string, unknown> = {}) =>
        new Matcher(redis as any, {
            redisPrefix: 'cap:',
            maxUserBacklogSize: 1,
            enableDefaultMatching: true,
            countAcceptedInBacklog: true,
            ...options,
        });
    const add = (m: Matcher, id: string) => m.addAssignment({ id, tags: ['t1'], priority: 1, createdAt: Date.now() });
    const holding = async (m: Matcher) => {
        await m.addUser({ id: 'u1', tags: ['t1'] });
        await add(m, 'a1');
        await m.matchUsersAssignments();
        await m.acceptAssignment('u1', 'a1');
        await add(m, 'a2');
    };
    const pending = (m: Matcher, userId = 'u1') => m.getCurrentAssignmentsForUser(userId);

    it('is off by default', async () => {
        const m = build({ countAcceptedInBacklog: undefined });
        await holding(m);
        await m.matchUsersAssignments();
        expect(await pending(m)).to.deep.equal(['a2']);
    });

    for (const [name, options, userId] of [
        ['bulk pass', {}, undefined],
        ['direct pass', {}, 'u1'],
        ['fair pass', { fairness: 'balanced' }, undefined],
    ] as const) {
        it(`${name}: offers nothing while work is accepted, then the next on completion`, async () => {
            const m = build(options);
            await holding(m);
            await m.matchUsersAssignments(userId);
            expect(await pending(m)).to.deep.equal([]);
            await m.completeAssignment('u1', 'a1');
            await m.matchUsersAssignments(userId);
            expect(await pending(m)).to.deep.equal(['a2']);
        });
    }

    it('gives the work to an idle peer', async () => {
        const m = build();
        await holding(m);
        await m.addUser({ id: 'u2', tags: ['t1'] });
        await m.matchUsersAssignments();
        expect(await pending(m)).to.deep.equal([]);
        expect(await pending(m, 'u2')).to.deep.equal(['a2']);
    });

    it('refuses an unforced manual assignment and allows a forced one', async () => {
        const m = build();
        await holding(m);
        let error: Error | undefined;
        await m.assignToUser('a2', 'u1').catch((e) => (error = e));
        expect(error?.message).to.match(/backlog is full \(1\/1\)/);
        await m.assignToUser('a2', 'u1', { force: true });
        expect(await pending(m)).to.deep.equal(['a2']);
    });

    it('enforces the limit inside the claim, for a pass that read headroom before the accept', async () => {
        const m = build();
        await holding(m);
        const overLimit = new Set<string>();
        const claimed = await (m as any).claimSelected({ id: 'u1', tags: ['t1'] }, [{ id: 'a2', tags: 't1' }], {
            backlogLimit: 1,
            overLimit,
        });
        expect([...claimed]).to.deep.equal([]);
        expect([...overLimit]).to.deep.equal(['a2']);
    });

    it('ignores an accepted id with no record behind it, without writing', async () => {
        const m = build();
        await m.addUser({ id: 'u1', tags: ['t1'] });
        await redis.zAdd('cap:user:u1:accepted', { score: Date.now(), value: 'ghost' });
        await add(m, 'a1');
        const [summary] = await m.getUserSummaries(['u1']);
        expect(summary.atCapacity).to.equal(false);
        await m.matchUsersAssignments();
        expect(await pending(m)).to.deep.equal(['a1']);
        expect(await redis.zCard('cap:user:u1:accepted')).to.equal(1);
    });

    it('agrees in explainMatch and the user queries', async () => {
        const m = build();
        await holding(m);
        const explanation = await m.explainMatch('a2');
        expect(explanation.candidates[0].reasons).to.deep.include({ kind: 'backlogFull', backlog: 1, limit: 1 });
        const [summary] = await m.getUserSummaries(['u1']);
        expect(summary).to.include({ backlog: 0, acceptedCount: 1, atCapacity: true });
        const page = await m.getUsersPaginated({ atCapacity: true });
        expect(page.users.map((u) => u.userId ?? (u as any).user.id)).to.deep.equal(['u1']);
    });

    it('counts each user separately in a batch of summaries', async () => {
        const m = build({ maxUserBacklogSize: 2 });
        for (const [userId, accepted] of [
            ['w0', 0],
            ['w1', 1],
            ['w2', 2],
        ] as const) {
            await m.addUser({ id: userId, tags: ['t1'] });
            for (let i = 0; i < accepted; i++) {
                const id = `${userId}-${i}`;
                await add(m, id);
                await m.assignToUser(id, userId);
                await m.acceptAssignment(userId, id);
            }
        }
        const summaries = await m.getUserSummaries(['w0', 'w1', 'w2']);
        expect(summaries.map((s) => [s.userId, s.atCapacity])).to.deep.equal([
            ['w0', false],
            ['w1', false],
            ['w2', true],
        ]);
    });

    it('frees the slot when accepted work fails or is removed', async () => {
        const m = build();
        await holding(m);
        await m.failAssignment('u1', 'a1');
        await m.removeAssignment('a1');
        await m.matchUsersAssignments();
        expect(await pending(m)).to.deep.equal(['a2']);
        await m.acceptAssignment('u1', 'a2');
        await add(m, 'a3');
        await m.removeAssignment('a2');
        await m.matchUsersAssignments();
        expect(await pending(m)).to.deep.equal(['a3']);
    });

    for (const fairness of ['first-come', 'balanced'] as const) {
        it(`never exceeds the limit while replicas match and workers accept (${fairness})`, async () => {
            const clients = [1, 2, 3].map(() => createTestClient() as any);
            await Promise.all(clients.map((c) => c.connect()));
            try {
                const limit = 2;
                const replicas = clients.map(
                    (c) =>
                        new Matcher(c, {
                            redisPrefix: 'cap:',
                            maxUserBacklogSize: limit,
                            enableDefaultMatching: true,
                            countAcceptedInBacklog: true,
                            fairness,
                        }),
                );
                const users = ['w0', 'w1', 'w2', 'w3'];
                const total = 60;
                for (const id of users) await replicas[0].addUser({ id, tags: ['t1'] });
                for (let i = 0; i < total; i++) await add(replicas[0], `s${i}`);

                let done = 0;
                let running = true;
                let worst = 0;
                const matching = replicas.map(async (m, r) => {
                    while (running) await m.matchUsersAssignments(r === 2 ? users[done % users.length] : undefined);
                });
                const watching = (async () => {
                    while (running) {
                        const multi = (redis as any).multi();
                        for (const id of users) multi.sCard(`cap:user:${id}:assignments`).zCard(`cap:user:${id}:accepted`);
                        const counts = (await multi.exec()) as number[];
                        users.forEach((_, i) => (worst = Math.max(worst, counts[i * 2] + counts[i * 2 + 1])));
                    }
                })();
                const deadline = Date.now() + 20000;
                await Promise.all(
                    users.map(async (id, w) => {
                        const m = replicas[w % replicas.length];
                        while (done < total && Date.now() < deadline) {
                            const offers = await m.getCurrentAssignmentsForUser(id);
                            for (const offer of offers) await m.acceptAssignment(id, offer);
                            for (const offer of offers) {
                                await m.completeAssignment(id, offer);
                                done++;
                            }
                        }
                    }),
                );
                running = false;
                await Promise.all([...matching, watching]);
                expect(done).to.equal(total);
                expect(worst).to.be.within(1, limit);
            } finally {
                await Promise.all(clients.map((c) => c.quit()));
            }
        }).timeout(30000);
    }
});
