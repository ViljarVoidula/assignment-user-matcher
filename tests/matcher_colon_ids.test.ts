import Matcher from '../src/matcher.class';
import { createTestClient } from './helpers/redis';
import { expect } from 'chai';

describe('Assignment ids that contain a colon', function () {
    let redis: any;
    let matcher: Matcher;
    const id = 'order:42:b';

    before(async () => {
        redis = createTestClient();
        await redis.connect();
    });
    beforeEach(async () => {
        await redis.flushDb();
        matcher = new Matcher(redis, { redisPrefix: 'colon_test:' });
        await matcher.addUser({ id: 'u', tags: ['js'] });
        await matcher.addAssignment({ id, tags: ['js'], priority: 1 });
        await matcher.matchUsersAssignments('u');
    });
    after(() => redis.quit());

    it('are listed whole', async () => {
        expect(await matcher.getCurrentAssignmentsForUser('u')).to.deep.equal([id]);
        expect((await matcher.getUserHeldWork('u')).pending).to.deep.equal([id]);
    });

    it('go back to the queue when released', async () => {
        expect(await matcher.releaseUserAssignments('u')).to.deep.equal([id]);
        expect((await matcher.getAssignment(id))?._status).to.equal('queued');
    });

    it('go back to the queue when their holder is removed', async () => {
        await matcher.removeUser('u');
        expect((await matcher.getAssignment(id))?._status).to.equal('queued');
    });
});
