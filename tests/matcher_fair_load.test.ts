import Matcher from '../src/matcher.class';
import { createTestClient } from './helpers/redis';
import { expect } from 'chai';
import sinon from 'sinon';

describe('Fair Tiebreaker load balancing (fairnessLoadPenalty / fairnessTieBand)', function () {
    this.timeout(10000);
    let redisClient: any;

    before(async function () {
        redisClient = await createTestClient();
        await redisClient.connect();
    });

    after(async function () {
        await redisClient.quit();
    });

    it('fairnessLoadPenalty spreads contested work instead of saturating the top scorer', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_load_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
            // strong scores 300 (100 base + 200 weight), weak scores 200.
            // Each win costs 150, so after one win strong's next candidate
            // scores 150 < weak's 200 and the work alternates.
            fairnessLoadPenalty: 150,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'strong', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'weak', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }

        await matcher.matchUsersAssignments();

        const strongAssignments = await matcher.getCurrentAssignmentsForUser('strong');
        const weakAssignments = await matcher.getCurrentAssignmentsForUser('weak');
        expect(strongAssignments.length, 'strong gets half, not everything').to.equal(2);
        expect(weakAssignments.length, 'weak gets the other half').to.equal(2);
    });

    it('without the penalty the top scorer still takes everything (default unchanged)', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_load_off_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'strong', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'weak', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }

        await matcher.matchUsersAssignments();

        expect((await matcher.getCurrentAssignmentsForUser('strong')).length).to.equal(4);
        expect((await matcher.getCurrentAssignmentsForUser('weak')).length).to.equal(0);
    });

    it('fairnessLoadPenalty counts pre-existing backlog, not just wins from this tick', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_load_pre_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
            // strong scores 300 on the contested job but already carries two
            // assignments: 300 - 2 * 60 = 180 < weak's 200.
            fairnessLoadPenalty: 60,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({
            id: 'strong',
            tags: ['plumbing', 'solo'],
            routingWeights: { plumbing: 200, solo: 50 },
        });
        await matcher.addUser({ id: 'weak', tags: ['plumbing'], routingWeights: { plumbing: 100 } });

        // Two warmup jobs only strong can take, to build up their backlog.
        await matcher.addAssignment({ id: 'warmup-1', tags: ['solo'], priority: 100 });
        await matcher.addAssignment({ id: 'warmup-2', tags: ['solo'], priority: 100 });
        await matcher.matchUsersAssignments();
        expect((await matcher.getCurrentAssignmentsForUser('strong')).length).to.equal(2);

        await matcher.addAssignment({ id: 'contested', tags: ['plumbing'], priority: 100 });
        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('weak')).to.include('contested');
        expect(await matcher.getCurrentAssignmentsForUser('strong')).to.not.include('contested');
    });

    it('fairnessTieBand routes near-tied scores to the less-loaded user', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_band_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
            // Scores 205 vs 201 land in the same 10-wide band, so the tie
            // goes to whoever carries less work.
            fairnessTieBand: 10,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({
            id: 'busy',
            tags: ['support', 'solo'],
            routingWeights: { support: 105, solo: 50 },
        });
        await matcher.addUser({ id: 'idle', tags: ['support'], routingWeights: { support: 101 } });

        await matcher.addAssignment({ id: 'warmup', tags: ['solo'], priority: 100 });
        await matcher.matchUsersAssignments();
        expect(await matcher.getCurrentAssignmentsForUser('busy')).to.include('warmup');

        await matcher.addAssignment({ id: 'contested', tags: ['support'], priority: 100 });
        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('idle')).to.include('contested');
        expect(await matcher.getCurrentAssignmentsForUser('busy')).to.not.include('contested');
    });

    it('scores outside the band still win on score regardless of load', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_band_out_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
            // 205 vs 201 fall in different 3-wide bands (68 vs 67), so the
            // higher score wins even though that user is busier.
            fairnessTieBand: 3,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({
            id: 'busy',
            tags: ['support', 'solo'],
            routingWeights: { support: 105, solo: 50 },
        });
        await matcher.addUser({ id: 'idle', tags: ['support'], routingWeights: { support: 101 } });

        await matcher.addAssignment({ id: 'warmup', tags: ['solo'], priority: 100 });
        await matcher.matchUsersAssignments();

        await matcher.addAssignment({ id: 'contested', tags: ['support'], priority: 100 });
        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('busy')).to.include('contested');
        expect(await matcher.getCurrentAssignmentsForUser('idle')).to.not.include('contested');
    });

    it("fairness: 'spread-work' spreads contested work with zero manual tuning", async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_preset_spread_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            fairness: 'spread-work',
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'strong', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'weak', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }

        await matcher.matchUsersAssignments();

        expect((await matcher.getCurrentAssignmentsForUser('strong')).length).to.equal(2);
        expect((await matcher.getCurrentAssignmentsForUser('weak')).length).to.equal(2);
    });

    it("fairness: 'balanced' gives near-ties to the less-loaded user but lets clear skill gaps win", async function () {
        // Near-tie: 205 vs 201 is within the auto-derived ~5% band, so the
        // idle user wins even though the busy one scores slightly higher.
        const nearTie = new Matcher(redisClient, {
            redisPrefix: 'fair_preset_bal_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            fairness: 'balanced',
        });
        await nearTie.redisClient.flushDb();

        await nearTie.addUser({
            id: 'busy',
            tags: ['support', 'solo'],
            routingWeights: { support: 105, solo: 50 },
        });
        await nearTie.addUser({ id: 'idle', tags: ['support'], routingWeights: { support: 101 } });
        await nearTie.addAssignment({ id: 'warmup', tags: ['solo'], priority: 100 });
        await nearTie.matchUsersAssignments();
        await nearTie.addAssignment({ id: 'contested', tags: ['support'], priority: 100 });
        await nearTie.matchUsersAssignments();

        expect(await nearTie.getCurrentAssignmentsForUser('idle')).to.include('contested');

        // Clear gap: 250 vs 201 is far outside the band, so the busy
        // specialist still wins on skill.
        const clearGap = new Matcher(redisClient, {
            redisPrefix: 'fair_preset_gap_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            fairness: 'balanced',
        });
        await clearGap.redisClient.flushDb();

        await clearGap.addUser({
            id: 'busy',
            tags: ['support', 'solo'],
            routingWeights: { support: 150, solo: 50 },
        });
        await clearGap.addUser({ id: 'idle', tags: ['support'], routingWeights: { support: 101 } });
        await clearGap.addAssignment({ id: 'warmup', tags: ['solo'], priority: 100 });
        await clearGap.matchUsersAssignments();
        await clearGap.addAssignment({ id: 'contested', tags: ['support'], priority: 100 });
        await clearGap.matchUsersAssignments();

        expect(await clearGap.getCurrentAssignmentsForUser('busy')).to.include('contested');
    });

    it("fairness: 'best-match' and 'first-come' map to the expected tiebreaker behavior", async function () {
        const bestMatch = new Matcher(redisClient, { redisPrefix: 'fair_preset_bm_test:', fairness: 'best-match' });
        expect(bestMatch.isFairTiebreakerEnabled()).to.equal(true);

        const firstCome = new Matcher(redisClient, { redisPrefix: 'fair_preset_fc_test:', fairness: 'first-come' });
        expect(firstCome.isFairTiebreakerEnabled()).to.equal(false);

        firstCome.setFairness('spread-work');
        expect(firstCome.isFairTiebreakerEnabled()).to.equal(true);
        expect(firstCome.getFairness()).to.equal('spread-work');
        firstCome.setFairness('first-come');
        expect(firstCome.isFairTiebreakerEnabled()).to.equal(false);
        expect(firstCome.getFairness()).to.equal('first-come');
    });

    it('fairnessMaxPerWindow caps how much work one user can receive, spilling the rest to others', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_window_test:',
            maxUserBacklogSize: 10,
            relevantBatchSize: 20,
            fairness: 'best-match',
            fairnessMaxPerWindow: 2,
            fairnessWindowMs: 60_000,
        });
        await matcher.redisClient.flushDb();

        // strong outscores weak on every job, but may only receive 2 per window.
        await matcher.addUser({ id: 'strong', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'weak', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }

        await matcher.matchUsersAssignments();

        expect((await matcher.getCurrentAssignmentsForUser('strong')).length).to.equal(2);
        expect((await matcher.getCurrentAssignmentsForUser('weak')).length).to.equal(2);
    });

    it('fairnessMaxPerWindow accumulates across matching passes and releases as the window rolls', async function () {
        // Window grants are Date.now()-scored zset entries: fake Date rolls
        // the window instantly instead of sleeping it out.
        const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
        try {
            const matcher = new Matcher(redisClient, {
                redisPrefix: 'fair_window_roll_test:',
                maxUserBacklogSize: 10,
                relevantBatchSize: 20,
                fairness: 'best-match',
                fairnessMaxPerWindow: 2,
                fairnessWindowMs: 400,
            });
            await matcher.redisClient.flushDb();

            await matcher.addUser({ id: 'solo', tags: ['plumbing'], routingWeights: { plumbing: 100 } });

            await matcher.addAssignment({ id: 'job-1', tags: ['plumbing'], priority: 100 });
            await matcher.addAssignment({ id: 'job-2', tags: ['plumbing'], priority: 100 });
            await matcher.matchUsersAssignments();
            expect((await matcher.getCurrentAssignmentsForUser('solo')).length).to.equal(2);

            // Window exhausted: a third job must stay queued even across passes.
            await matcher.addAssignment({ id: 'job-3', tags: ['plumbing'], priority: 100 });
            await matcher.matchUsersAssignments();
            expect((await matcher.getCurrentAssignmentsForUser('solo')).length).to.equal(2);

            // Once the window rolls past the first grants, capacity frees up.
            clock.tick(450);
            await matcher.matchUsersAssignments();
            expect(await matcher.getCurrentAssignmentsForUser('solo')).to.include('job-3');
        } finally {
            clock.restore();
        }
    });

    it('workflow-targeted assignments bypass fairnessMaxPerWindow (direct handoffs must not stall)', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_window_wf_test:',
            maxUserBacklogSize: 10,
            relevantBatchSize: 20,
            enableWorkflows: true,
            fairness: 'best-match',
            fairnessMaxPerWindow: 1,
            fairnessWindowMs: 60_000,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'user1', tags: ['support'], routingWeights: { support: 100 } });

        // Exhaust the window with a normal grant.
        await matcher.addAssignment({ id: 'normal-job', tags: ['support'], priority: 100 });
        await matcher.matchUsersAssignments();
        expect(await matcher.getCurrentAssignmentsForUser('user1')).to.include('normal-job');

        await matcher.addAssignment({
            id: 'wf-assignment',
            tags: ['workflow-only'],
            priority: 100,
            _targetUserId: 'user1',
            _workflowInstanceId: 'wf-instance-1',
        });
        await matcher.matchUsersAssignments();

        expect(await matcher.getCurrentAssignmentsForUser('user1')).to.include('wf-assignment');
        await matcher.stopOrchestrator();
    });

    it('presets default a team-relative window guardrail: a hoarder at 2x the team average stops receiving', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_auto_cap_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            fairness: 'balanced',
            // No fairnessMaxPerWindow: the preset must supply the guardrail.
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'hoarder', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'idle', tags: ['plumbing'], routingWeights: { plumbing: 100 } });

        // Seed the hoarder's rolling window with 40 recent grants (idle has 0):
        // team average is 20, so the auto cap (2x average = 40) is exhausted
        // for the hoarder while idle has full headroom.
        const now = Date.now();
        await matcher.redisClient.zAdd(
            'fair_auto_cap_test:user:hoarder:window-grants',
            Array.from({ length: 40 }, (_, i) => ({ score: now, value: `${now}:${i}` })),
        );

        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }
        await matcher.matchUsersAssignments();

        // 300 vs 200 is far outside balanced's tie band, so without the
        // guardrail the hoarder would win everything.
        expect((await matcher.getCurrentAssignmentsForUser('idle')).length).to.equal(4);
        expect((await matcher.getCurrentAssignmentsForUser('hoarder')).length).to.equal(0);
    });

    // The preset guardrail averages over the whole team, so a small pool of
    // specialists doing work nobody else can take hits it while the rest of
    // the team sits at zero grants. Capping them then strands work nobody
    // under the cap could have taken: the guardrail must only redirect
    // contested work, never keep uncontested work from an idle worker.
    for (const fairness of ['balanced', 'spread-work'] as const) {
        for (const gate of ['skillThresholds', 'tags'] as const) {
            it(`${fairness} guardrail never strands work only capped users can take (${gate})`, async function () {
                const matcher = new Matcher(redisClient, {
                    redisPrefix: 'fair_auto_cap_uncontested_test:',
                    maxUserBacklogSize: 2,
                    relevantBatchSize: 20,
                    enableDefaultMatching: false,
                    fairness,
                });
                await matcher.redisClient.flushDb();

                for (const id of ['kadri', 'mart']) {
                    await matcher.addUser({
                        id,
                        tags: ['e_residency', 'lang:et'],
                        routingWeights: { e_residency: 95, 'lang:et': 90 },
                    });
                }
                for (let i = 1; i <= 8; i++) {
                    await matcher.addUser({
                        id: `clerk-${i}`,
                        tags: ['id_card', 'lang:et'],
                        routingWeights:
                            gate === 'skillThresholds' ? { id_card: 90, 'lang:et': 80, e_residency: 30 } : { id_card: 90 },
                    });
                }
                for (let i = 1; i <= 5; i++) {
                    await matcher.addAssignment({
                        id: `e-res-${i}`,
                        tags: ['e_residency', 'lang:et'],
                        priority: 100,
                        ...(gate === 'skillThresholds' ? { skillThresholds: { e_residency: 85 } } : {}),
                    });
                }

                // First pass: each specialist fills their backlog of 2, then clears it.
                await matcher.matchUsersAssignments();
                for (const uid of ['kadri', 'mart']) {
                    const held = await matcher.getCurrentAssignmentsForUser(uid);
                    expect(held.length, `${uid} first pass`).to.equal(2);
                    for (const aid of held) {
                        await matcher.acceptAssignment(uid, aid);
                        await matcher.completeAssignment(uid, aid);
                    }
                }

                // Team average is 4/10 grants, so the cap is the floor of 2 and
                // both specialists are at it. Nobody else can take e-res-5.
                await matcher.matchUsersAssignments();
                const kadri = await matcher.getCurrentAssignmentsForUser('kadri');
                const mart = await matcher.getCurrentAssignmentsForUser('mart');
                expect([...kadri, ...mart]).to.deep.equal(['e-res-5']);
            });
        }
    }

    it('guardrail still spills contested work to an uncapped peer before a capped one gets any', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_auto_cap_spill_test:',
            maxUserBacklogSize: 2,
            relevantBatchSize: 20,
            fairness: 'balanced',
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'hoarder', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'idle', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        const now = Date.now();
        await matcher.redisClient.zAdd(
            'fair_auto_cap_spill_test:user:hoarder:window-grants',
            Array.from({ length: 40 }, (_, i) => ({ score: now, value: `${now}:${i}` })),
        );
        for (let i = 1; i <= 3; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }
        await matcher.matchUsersAssignments();

        // idle is under the cap and takes what its backlog allows; only the
        // job nobody under the cap can hold goes to the capped hoarder.
        expect((await matcher.getCurrentAssignmentsForUser('idle')).length).to.equal(2);
        expect((await matcher.getCurrentAssignmentsForUser('hoarder')).length).to.equal(1);
    });

    it('an explicit fairnessMaxPerWindow stays a hard limit under a preset', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_explicit_preset_test:',
            maxUserBacklogSize: 2,
            relevantBatchSize: 20,
            fairness: 'balanced',
            fairnessMaxPerWindow: 2,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'solo', tags: ['plumbing'], routingWeights: { plumbing: 100 } });
        const now = Date.now();
        await matcher.redisClient.zAdd(
            'fair_explicit_preset_test:user:solo:window-grants',
            [0, 1].map((i) => ({ score: now, value: `${now}:${i}` })),
        );
        await matcher.addAssignment({ id: 'job-1', tags: ['plumbing'], priority: 100 });
        await matcher.matchUsersAssignments();

        // Only solo can take job-1, yet the explicit cap holds it back.
        expect(await matcher.getCurrentAssignmentsForUser('solo')).to.deep.equal([]);
    });

    it('guardrail fallback respects user.maxBacklogSize and records its grants in the window', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_auto_cap_fallback_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableDefaultMatching: false,
            fairness: 'spread-work',
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'spec', tags: ['x'], routingWeights: { x: 100 }, maxBacklogSize: 1 });
        for (let i = 1; i <= 9; i++) {
            await matcher.addUser({ id: `other-${i}`, tags: ['y'], routingWeights: { y: 100 } });
        }
        const windowKey = 'fair_auto_cap_fallback_test:user:spec:window-grants';
        const now = Date.now();
        await matcher.redisClient.zAdd(
            windowKey,
            Array.from({ length: 30 }, (_, i) => ({ score: now, value: `${now}:${i}` })),
        );
        for (let i = 1; i <= 3; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['x'], priority: 100 });
        }
        await matcher.matchUsersAssignments();

        expect((await matcher.getCurrentAssignmentsForUser('spec')).length).to.equal(1);
        expect(await matcher.redisClient.zCard(windowKey)).to.equal(31);
    });

    it('workflow-targeted handoffs still reach a user at the preset guardrail, once', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_auto_cap_wf_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            enableDefaultMatching: false,
            enableWorkflows: true,
            fairness: 'balanced',
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'spec', tags: ['x'], routingWeights: { x: 100 } });
        for (let i = 1; i <= 9; i++) {
            await matcher.addUser({ id: `other-${i}`, tags: ['y'], routingWeights: { y: 100 } });
        }
        const now = Date.now();
        await matcher.redisClient.zAdd(
            'fair_auto_cap_wf_test:user:spec:window-grants',
            Array.from({ length: 30 }, (_, i) => ({ score: now, value: `${now}:${i}` })),
        );
        await matcher.addAssignment({
            id: 'wf-assignment',
            tags: ['workflow-only'],
            priority: 100,
            _targetUserId: 'spec',
            _workflowInstanceId: 'wf-instance-1',
        });
        await matcher.addAssignment({ id: 'job-1', tags: ['x'], priority: 100 });
        await matcher.matchUsersAssignments();

        const held = await matcher.getCurrentAssignmentsForUser('spec');
        expect([...held].sort()).to.deep.equal(['job-1', 'wf-assignment']);
        expect(await matcher.redisClient.sCard('fair_auto_cap_wf_test:user:spec:assignments')).to.equal(2);
        await matcher.stopOrchestrator();
    });

    it('fairnessMaxPerWindow: Infinity opts out of the preset guardrail', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_auto_opt_out_test:',
            maxUserBacklogSize: 5,
            relevantBatchSize: 20,
            fairness: 'balanced',
            fairnessMaxPerWindow: Infinity,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'hoarder', tags: ['plumbing'], routingWeights: { plumbing: 200 } });
        await matcher.addUser({ id: 'idle', tags: ['plumbing'], routingWeights: { plumbing: 100 } });

        const now = Date.now();
        await matcher.redisClient.zAdd(
            'fair_auto_opt_out_test:user:hoarder:window-grants',
            Array.from({ length: 40 }, (_, i) => ({ score: now, value: `${now}:${i}` })),
        );

        for (let i = 1; i <= 4; i++) {
            await matcher.addAssignment({ id: `job-${i}`, tags: ['plumbing'], priority: 100 });
        }
        await matcher.matchUsersAssignments();

        // With the guardrail disabled the seeded window is ignored and the
        // higher scorer wins everything again.
        expect((await matcher.getCurrentAssignmentsForUser('hoarder')).length).to.equal(4);
    });

    it('load-aware arbitration still respects maxUserBacklogSize', async function () {
        const matcher = new Matcher(redisClient, {
            redisPrefix: 'fair_load_cap_test:',
            maxUserBacklogSize: 2,
            relevantBatchSize: 20,
            enableFairTiebreaker: true,
            fairnessLoadPenalty: 10,
        });
        await matcher.redisClient.flushDb();

        await matcher.addUser({ id: 'a', tags: ['support'], routingWeights: { support: 100 } });
        await matcher.addUser({ id: 'b', tags: ['support'], routingWeights: { support: 90 } });
        for (let i = 1; i <= 6; i++) {
            await matcher.addAssignment({ id: `t${i}`, tags: ['support'], priority: 100 });
        }

        await matcher.matchUsersAssignments();

        expect((await matcher.getCurrentAssignmentsForUser('a')).length).to.equal(2);
        expect((await matcher.getCurrentAssignmentsForUser('b')).length).to.equal(2);
    });
});
