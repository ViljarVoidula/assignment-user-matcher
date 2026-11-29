import Matcher from '../src/matcher.class';
import { createTestClient } from './helpers/redis';
import { expect } from 'chai';
import sinon from 'sinon';

// Fair-path edge cases around the fairness window, candidate truncation,
// idle capacity and the backlog limit under concurrent passes.
describe('Fair matching: window guardrail, refill, swaps and backlog gate', function () {
    this.timeout(20000);
    let redisClient: any;
    const prefix = 'fair_window_suite:';

    before(async function () {
        redisClient = await createTestClient();
        await redisClient.connect();
    });

    beforeEach(async function () {
        await redisClient.flushDb();
    });

    after(async function () {
        await redisClient.flushDb();
        await redisClient.quit();
    });

    const make = (options: Record<string, unknown> = {}) =>
        new Matcher(redisClient, {
            redisPrefix: prefix,
            maxUserBacklogSize: 2,
            relevantBatchSize: 20,
            enableDefaultMatching: false,
            fairness: 'balanced',
            ...options,
        });

    async function seedWindow(userId: string, grants: number) {
        const now = Date.now();
        await redisClient.zAdd(
            `${prefix}user:${userId}:window-grants`,
            Array.from({ length: grants }, (_, i) => ({ score: now, value: `${now}:seed-${i}` })),
        );
    }

    it('a user under the cap with a full candidate list looks again before capped users get the work', async function () {
        const matcher = make({ maxUserBacklogSize: 20, relevantBatchSize: 5 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'taker', tags: ['routine'], routingWeights: { routine: 100000 } });
        await matcher.addUser({ id: 'flex', tags: ['routine', 'shared'], routingWeights: { routine: 100, shared: 100 } });
        await matcher.addUser({ id: 'spec', tags: ['shared'], routingWeights: { shared: 100 } });
        await seedWindow('spec', 100);
        // flex's first 5 candidates are routine jobs taker outbids; the shared
        // job sorts after them, outside flex's list.
        for (let i = 1; i <= 5; i++) {
            await matcher.addAssignment({ id: `r-${i}`, tags: ['routine'], priority: 10 });
        }
        await matcher.addAssignment({ id: 's-shared', tags: ['shared'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.include('s-shared');
        expect(await matcher.getCurrentAssignmentsForUser('spec')).to.deep.equal([]);
    });

    // The window round can fill a user's last slot under the cap. Refill and
    // swaps must treat them as capped from then on, not only users who were
    // at the cap before the pass started.
    it('a user who reaches the cap during the pass is not handed more while a peer under it can take the work', async function () {
        const matcher = make({ maxUserBacklogSize: 3, relevantBatchSize: 5 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'kadri', tags: ['id_card'], routingWeights: { id_card: 200 } });
        await matcher.addUser({
            id: 'anna',
            tags: ['id_card', 'passport'],
            routingWeights: { id_card: 100, passport: 200 },
        });
        await matcher.addUser({ id: 'mart', tags: ['passport'], routingWeights: { passport: 900 } });
        await matcher.addUser({ id: 'liis', tags: ['passport'], routingWeights: { passport: 900 } });
        for (let i = 1; i <= 8; i++)
            await matcher.addUser({ id: `clerk-${i}`, tags: ['other'], routingWeights: { other: 10 } });
        // kadri starts at 2 of an auto cap of 3: one slot left, not capped yet.
        await seedWindow('kadri', 2);
        // Five urgent passports fill anna's 5-entry list; mart and liis outbid her.
        for (let i = 1; i <= 5; i++)
            await matcher.addAssignment({ id: `passport-${i}`, tags: ['passport'], priority: 500 });
        await matcher.addAssignment({ id: 'id-1', tags: ['id_card'], priority: 100 });
        await matcher.addAssignment({ id: 'id-2', tags: ['id_card'], priority: 100 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('kadri')).to.deep.equal(['id-1']);
        expect(await matcher.getCurrentAssignmentsForUser('anna')).to.deep.equal(['id-2']);
    });

    it('a swap does not prefer a replacement who reached the cap during the pass', async function () {
        const matcher = make({ maxUserBacklogSize: 3 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'flex', tags: ['routine', 'special'], routingWeights: { routine: 200, special: 100 } });
        // capped-now starts one slot under an auto cap of 3 and fills it with
        // 'own-1' in the window round; free has room under the cap throughout.
        await matcher.addUser({ id: 'capped-now', tags: ['routine', 'own'], routingWeights: { routine: 150, own: 1000 } });
        await matcher.addUser({ id: 'free', tags: ['routine'], routingWeights: { routine: 50 } });
        for (let i = 1; i <= 6; i++)
            await matcher.addUser({ id: `idle-${i}`, tags: ['none'], routingWeights: { none: 1 } });
        await seedWindow('capped-now', 2);
        await seedWindow('flex', 2);
        await matcher.addAssignment({ id: 'own-1', tags: ['own'], priority: 10 });
        await matcher.addAssignment({ id: 'special-1', tags: ['special'], priority: 10 });
        await matcher.addAssignment({ id: 'routine-1', tags: ['routine'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.deep.equal(['special-1']);
        expect(await matcher.getCurrentAssignmentsForUser('free')).to.deep.equal(['routine-1']);
        expect(await matcher.getCurrentAssignmentsForUser('capped-now')).to.deep.equal(['own-1']);
    });

    it("presets swap so work only a full user can do still runs ('balanced')", async function () {
        const matcher = make({ maxUserBacklogSize: 1 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'flex', tags: ['routine', 'special'], routingWeights: { routine: 200, special: 100 } });
        await matcher.addUser({ id: 'rout', tags: ['routine'], routingWeights: { routine: 100 } });
        await matcher.addAssignment({ id: 'special-1', tags: ['special'], priority: 10 });
        await matcher.addAssignment({ id: 'routine-1', tags: ['routine'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.deep.equal(['special-1']);
        expect(await matcher.getCurrentAssignmentsForUser('rout')).to.deep.equal(['routine-1']);
    });

    it("'best-match' keeps best-score-first: no swap", async function () {
        const matcher = make({ maxUserBacklogSize: 1, fairness: 'best-match' });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'flex', tags: ['routine', 'special'], routingWeights: { routine: 200, special: 100 } });
        await matcher.addUser({ id: 'rout', tags: ['routine'], routingWeights: { routine: 100 } });
        await matcher.addAssignment({ id: 'special-1', tags: ['special'], priority: 10 });
        await matcher.addAssignment({ id: 'routine-1', tags: ['routine'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.deep.equal(['routine-1']);
        expect(await matcher.getCurrentAssignmentsForUser('rout')).to.deep.equal([]);
    });

    it('a swap prefers a replacement under the window cap', async function () {
        const matcher = make({ maxUserBacklogSize: 1 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'flex', tags: ['routine', 'special'], routingWeights: { routine: 200, special: 100 } });
        await matcher.addUser({ id: 'capped', tags: ['routine'], routingWeights: { routine: 150 } });
        await matcher.addUser({ id: 'free', tags: ['routine'], routingWeights: { routine: 50 } });
        for (let i = 1; i <= 3; i++)
            await matcher.addUser({ id: `idle-${i}`, tags: ['none'], routingWeights: { none: 1 } });
        await seedWindow('capped', 20);
        await matcher.addAssignment({ id: 'special-1', tags: ['special'], priority: 10 });
        await matcher.addAssignment({ id: 'routine-1', tags: ['routine'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.deep.equal(['special-1']);
        expect(await matcher.getCurrentAssignmentsForUser('free')).to.deep.equal(['routine-1']);
        expect(await matcher.getCurrentAssignmentsForUser('capped')).to.deep.equal([]);
    });

    for (const fairness of ['balanced', 'best-match', 'first-come'] as const) {
        it(`concurrent passes never push a user past the backlog limit (${fairness})`, async function () {
            const a = make({ maxUserBacklogSize: 1, fairness });
            const b = make({ maxUserBacklogSize: 1, fairness });
            await a.waitUntilReady();
            await b.waitUntilReady();
            await a.addUser({ id: 'spec', tags: ['x'], routingWeights: { x: 100 } });
            for (let i = 1; i <= 4; i++) await a.addUser({ id: `other-${i}`, tags: ['y'], routingWeights: { y: 1 } });

            for (let round = 0; round < 15; round++) {
                for (let i = 0; i < 3; i++) {
                    await a.addAssignment({ id: `job-${round}-${i}`, tags: ['x'], priority: 10 });
                }
                await Promise.all([a.matchUsersAssignments(), b.matchUsersAssignments(), a.matchUsersAssignments('spec')]);
                const held = await a.getCurrentAssignmentsForUser('spec');
                expect(held.length, `round ${round}`).to.be.at.most(1);
                for (const id of held) {
                    await a.acceptAssignment('spec', id);
                    await a.completeAssignment('spec', id);
                }
            }
        });
    }

    it('assignToUser re-checks the backlog limit inside the claim', async function () {
        const matcher = make({ maxUserBacklogSize: 1, fairness: 'first-come' });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'u', tags: ['x'], routingWeights: { x: 100 } });
        await matcher.addAssignment({ id: 'j1', tags: ['x'], priority: 10 });
        await matcher.addAssignment({ id: 'j2', tags: ['x'], priority: 10 });

        const results = await Promise.allSettled([matcher.assignToUser('j1', 'u'), matcher.assignToUser('j2', 'u')]);

        expect(results.filter((r) => r.status === 'fulfilled')).to.have.length(1);
        expect(await matcher.getCurrentAssignmentsForUser('u')).to.have.length(1);
        const failure = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
        expect(String(failure.reason)).to.match(/backlog is full/);

        await matcher.assignToUser('j2', 'u', { force: true });
        expect(await matcher.getCurrentAssignmentsForUser('u')).to.have.length(2);
    });

    it('a direct per-user pass honors an explicit window cap and records its grants', async function () {
        const matcher = make({ maxUserBacklogSize: 10, fairness: 'balanced', fairnessMaxPerWindow: 2 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'u', tags: ['x'], routingWeights: { x: 100 } });
        for (let i = 1; i <= 4; i++) await matcher.addAssignment({ id: `j${i}`, tags: ['x'], priority: 10 });

        await matcher.matchUsersAssignments('u');
        expect(await matcher.getCurrentAssignmentsForUser('u')).to.have.length(2);
        expect(await redisClient.zCard(`${prefix}user:u:window-grants`)).to.equal(2);

        await matcher.matchUsersAssignments('u');
        await matcher.matchUsersAssignments();
        expect(await matcher.getCurrentAssignmentsForUser('u')).to.have.length(2);
    });

    it('a direct per-user pass still delivers workflow handoffs at the explicit cap', async function () {
        const matcher = make({ maxUserBacklogSize: 10, enableWorkflows: true, fairnessMaxPerWindow: 1 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'u', tags: ['x'], routingWeights: { x: 100 } });
        await seedWindow('u', 1);
        await matcher.addAssignment({ id: 'j1', tags: ['x'], priority: 10 });
        await matcher.addAssignment({
            id: 'wf-1',
            tags: ['workflow-only'],
            priority: 10,
            _targetUserId: 'u',
            _workflowInstanceId: 'wf-instance-1',
        });

        await matcher.matchUsersAssignments('u');

        expect(await matcher.getCurrentAssignmentsForUser('u')).to.deep.equal(['wf-1']);
        await matcher.stopOrchestrator();
    });

    it('explainMatch and auditQueue report users at an explicit window cap', async function () {
        const matcher = make({ maxUserBacklogSize: 10, fairnessMaxPerWindow: 2 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'u', tags: ['x'], routingWeights: { x: 100 } });
        await seedWindow('u', 2);
        await matcher.addAssignment({ id: 'j1', tags: ['x'], priority: 10 });

        const explained = await matcher.explainMatch('j1');
        const u = explained.candidates.find((c) => c.userId === 'u')!;
        expect(u.eligible).to.equal(false);
        expect(u.reasons).to.deep.include({ kind: 'windowCap', grants: 2, limit: 2, auto: false });

        const report = await matcher.auditQueue();
        const entry = report.entries.find((e) => e.assignmentId === 'j1')!;
        expect(entry.eligibleUserCount).to.equal(0);
        expect(entry.blockers.windowCap).to.equal(1);
    });

    it('pass traces mark users at the preset guardrail with a windowCap reason', async function () {
        const matcher = make({ maxUserBacklogSize: 5, enableDecisionTraces: true });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'hoarder', tags: ['x'], routingWeights: { x: 200 } });
        await matcher.addUser({ id: 'idle', tags: ['x'], routingWeights: { x: 100 } });
        await seedWindow('hoarder', 40);
        await matcher.addAssignment({ id: 'j1', tags: ['x'], priority: 10 });

        await matcher.matchUsersAssignments();

        const [trace] = await matcher.getDecisionTraces({ assignmentId: 'j1' });
        expect(trace.candidates.find((c) => c.chosen)!.userId).to.equal('idle');
        const hoarder = trace.candidates.find((c) => c.userId === 'hoarder')!;
        expect(hoarder.reasons).to.deep.include({ kind: 'windowCap', grants: 40, limit: 40, auto: true });
    });
});

describe('Candidate order: best score first', function () {
    this.timeout(20000);
    let redisClient: any;

    before(async function () {
        redisClient = await createTestClient();
        await redisClient.connect();
    });

    beforeEach(async function () {
        await redisClient.flushDb();
    });

    after(async function () {
        await redisClient.flushDb();
        await redisClient.quit();
    });

    // The candidate set used to be read lowest score first, so a page held a
    // user's weakest, lowest-priority work and anything better past
    // relevantBatchSize entries was never offered.
    for (const fairness of ['first-come', 'best-match', 'balanced'] as const) {
        it(`an urgent job behind a page of low-priority work is offered first (${fairness})`, async function () {
            const matcher = new Matcher(redisClient, {
                redisPrefix: 'candidate_order_test:',
                maxUserBacklogSize: 1,
                relevantBatchSize: 10,
                fairness,
            });
            await matcher.waitUntilReady();
            await matcher.addUser({ id: 'u', tags: ['x'], routingWeights: { x: 100 } });
            for (let i = 1; i <= 30; i++) {
                await matcher.addAssignment({ id: `low-${String(i).padStart(2, '0')}`, tags: ['x'], priority: 1 });
            }
            await matcher.addAssignment({ id: 'urgent', tags: ['x'], priority: 100 });

            await matcher.matchUsersAssignments(fairness === 'first-come' ? 'u' : undefined);

            expect(await matcher.getCurrentAssignmentsForUser('u')).to.deep.equal(['urgent']);
        });
    }

    it("a user's strongest match comes before weaker ones at equal priority", async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'candidate_order_test:',
            maxUserBacklogSize: 1,
            relevantBatchSize: 10,
        });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'u', tags: ['a', 'b'], routingWeights: { a: 100, b: 10 } });
        for (let i = 1; i <= 15; i++) {
            await matcher.addAssignment({ id: `b-${String(i).padStart(2, '0')}`, tags: ['b'], priority: 10 });
        }
        await matcher.addAssignment({ id: 'a-1', tags: ['a'], priority: 10 });

        await matcher.matchUsersAssignments('u');

        expect(await matcher.getCurrentAssignmentsForUser('u')).to.deep.equal(['a-1']);
    });
});

describe('Fair matching: review edge cases', function () {
    this.timeout(20000);
    let redisClient: any;
    const prefix = 'fair_window_edges:';

    before(async function () {
        redisClient = await createTestClient();
        await redisClient.connect();
    });

    beforeEach(async function () {
        await redisClient.flushDb();
    });

    afterEach(function () {
        sinon.restore();
    });

    after(async function () {
        await redisClient.flushDb();
        await redisClient.quit();
    });

    const make = (options: Record<string, unknown> = {}) =>
        new Matcher(redisClient, {
            redisPrefix: prefix,
            maxUserBacklogSize: 2,
            relevantBatchSize: 20,
            enableDefaultMatching: false,
            fairness: 'balanced',
            ...options,
        });

    it('refill also asks a tags-only user (routingWeights: {})', async function () {
        const matcher = make({ maxUserBacklogSize: 20, relevantBatchSize: 5 });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'taker', tags: ['routine'], routingWeights: { routine: 100000 } });
        await matcher.addUser({ id: 'flex', tags: ['routine', 'shared'], routingWeights: {} });
        await matcher.addUser({ id: 'spec', tags: ['shared'], routingWeights: { shared: 100 } });
        const now = Date.now();
        await redisClient.zAdd(
            `${prefix}user:spec:window-grants`,
            Array.from({ length: 100 }, (_, i) => ({ score: now, value: `${now}:seed-${i}` })),
        );
        for (let i = 1; i <= 5; i++) {
            await matcher.addAssignment({ id: `r-${i}`, tags: ['routine'], priority: 10 });
        }
        await matcher.addAssignment({ id: 's-shared', tags: ['shared'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('flex')).to.include('s-shared');
        expect(await matcher.getCurrentAssignmentsForUser('spec')).to.deep.equal([]);
    });

    for (const fairness of ['balanced', 'first-come'] as const) {
        it(`workflow handoffs are delivered in full even past the backlog limit (${fairness})`, async function () {
            const matcher = make({ maxUserBacklogSize: 1, enableWorkflows: true, fairness });
            await matcher.waitUntilReady();
            await matcher.addUser({ id: 'target', tags: ['x'], routingWeights: { x: 100 } });
            await matcher.addUser({ id: 'other', tags: ['handoff'], routingWeights: { handoff: 100 } });
            for (let i = 1; i <= 3; i++) {
                await matcher.addAssignment({
                    id: `wf-${i}`,
                    tags: ['handoff'],
                    priority: 10,
                    _targetUserId: 'target',
                    _workflowInstanceId: `wf-instance-${i}`,
                });
            }

            await matcher.matchUsersAssignments(fairness === 'first-come' ? 'target' : undefined);

            expect([...(await matcher.getCurrentAssignmentsForUser('target'))].sort()).to.deep.equal([
                'wf-1',
                'wf-2',
                'wf-3',
            ]);
            expect(await matcher.getCurrentAssignmentsForUser('other')).to.deep.equal([]);
            await matcher.stopOrchestrator();
        });
    }

    it('a claim refused for a full backlog is re-planned for someone else in the same pass', async function () {
        const matcher = make({ maxUserBacklogSize: 1, fairness: 'best-match' });
        await matcher.waitUntilReady();
        await matcher.addUser({ id: 'best', tags: ['x'], routingWeights: { x: 200 } });
        await matcher.addUser({ id: 'next', tags: ['x'], routingWeights: { x: 100 } });
        // best already holds one job (another process just granted it), but
        // this pass reads a stale backlog of 0 for them.
        await matcher.addAssignment({ id: 'held', tags: ['x'], priority: 10 });
        await matcher.assignToUser('held', 'best');
        const realSCard = redisClient.sCard.bind(redisClient);
        sinon
            .stub(redisClient, 'sCard')
            .callsFake((key: string) => (key === `${prefix}user:best:assignments` ? Promise.resolve(0) : realSCard(key)));
        await matcher.addAssignment({ id: 'job', tags: ['x'], priority: 10 });

        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('best')).to.deep.equal(['held']);
        expect(await matcher.getCurrentAssignmentsForUser('next')).to.deep.equal(['job']);
    });
});
