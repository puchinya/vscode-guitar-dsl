import assert from 'node:assert/strict';
import { LearningAudioHost, type LearningAudioMessage } from '../../packages/ui/src/learningAudioHost';
import type { ProgressionAudioLeaseCoordinator } from '../../packages/ui/src/progressionAudioLease';

describe('Learning audio transition gate', () => {
  it('rejects new playback until every transition is released and still accepts acknowledgements', async () => {
    const messages: LearningAudioMessage[] = [];
    let acknowledgements = 0;
    const lease = { acknowledge: () => { acknowledgements++; } } as unknown as ProgressionAudioLeaseCoordinator;
    const host = new LearningAudioHost(lease, async message => { messages.push(message); return true; });
    const first = host.beginTransition();
    const second = host.beginTransition();
    const request = { type:'audio.request' as const, id:'stroke-basics-starter', token:'test-token' };
    await host.handle(request);
    first(); first();
    await host.handle(request);
    await host.handle({type:'audio.ack',message:{command:'progressionAudioStopped',leaseId:'lease',requestId:'learning:test-token'}});
    assert.equal(acknowledgements, 1);
    assert.deepEqual(messages, [
      {type:'audio.error',token:'test-token'}, {type:'audio.error',token:'test-token'}
    ]);
    second();
    // An unknown example is ignored once the gate has reopened.
    await host.handle({...request,id:'missing'});
    assert.equal(messages.length, 2);
  });
});
