import * as assert from 'assert';
import type { PlaybackHtmlData } from '../../packages/ui/src/previewHtml';
import { PreviewPlaybackController } from '../../packages/ui/src/vue/runtime/previewPlayback';
import type { PlaybackControlState } from '../../packages/ui/src/vue/runtime/playback';

class FakeAudioParam {
  value = 0;
  setValueAtTimeCalls = 0;
  cancelScheduledValues(): void {}
  setValueAtTime(value: number): void { this.value = value; this.setValueAtTimeCalls++; }
  linearRampToValueAtTime(value: number): void { this.value = value; }
}

class FakeGainNode {
  readonly gain = new FakeAudioParam();
  connect(): void {}
  disconnect(): void {}
}

class DeferredAudioContext {
  static readonly instances: DeferredAudioContext[] = [];
  state: AudioContextState = 'suspended';
  currentTime = 0;
  readonly destination = {} as AudioDestinationNode;
  readonly gain = new FakeGainNode();
  readonly resumeResolvers: Array<() => void> = [];
  oscillatorCount = 0;

  constructor() { DeferredAudioContext.instances.push(this); }
  createGain(): GainNode { return this.gain as unknown as GainNode; }
  createOscillator(): OscillatorNode {
    this.oscillatorCount++;
    throw new Error('the empty timeline must not create audio nodes');
  }
  resume(): Promise<void> {
    return new Promise(resolve => this.resumeResolvers.push(() => {
      this.state = 'running';
      resolve();
    }));
  }
  suspend(): Promise<void> { this.state = 'suspended'; return Promise.resolve(); }
  close(): Promise<void> { this.state = 'closed'; return Promise.resolve(); }
}

function playbackData(): PlaybackHtmlData {
  return {
    available: true,
    durationSeconds: 4,
    events: [],
    occurrences: [],
    practiceGuide: {} as PlaybackHtmlData['practiceGuide'],
    countInDurationSeconds: 0,
    countInClicks: [],
    labels: { playback: 'Playback' }
  };
}

async function withDeferredAudioContext(run: () => Promise<void>): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  DeferredAudioContext.instances.length = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: DeferredAudioContext as unknown as typeof AudioContext,
      setInterval,
      clearInterval
    }
  });
  try {
    await run();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

function schedulerOf(controller: PreviewPlaybackController): number | undefined {
  return (controller as unknown as { scheduler?: number }).scheduler;
}

describe('PreviewPlaybackController pending Play intent', () => {
  it('does not start after Stop resolves a pending AudioContext.resume and still allows a fresh Play', async () => {
    await withDeferredAudioContext(async () => {
      let state: PlaybackControlState | undefined;
      const controller = new PreviewPlaybackController(playbackData(), value => { state = value; });
      await controller.applyLeaseStateAndWait(1, null, []);

      const pendingPlay = controller.play();
      const context = DeferredAudioContext.instances[0];
      assert.ok(context);
      assert.strictEqual(context!.resumeResolvers.length, 1, 'Play waits for the deferred resume');
      controller.stop();
      assert.strictEqual(state?.playing, false);
      assert.strictEqual(state?.busy, false, 'Stop clears the canceled pending state immediately');

      context!.resumeResolvers[0]!();
      await pendingPlay;
      assert.strictEqual(state?.playing, false, 'the old continuation cannot restart transport');
      assert.strictEqual(schedulerOf(controller), undefined, 'the stale Play created no scheduler');
      assert.strictEqual(context!.oscillatorCount, 0, 'the stale Play scheduled no audio nodes');
      assert.strictEqual(context!.gain.gain.setValueAtTimeCalls, 0, 'the stale continuation did not reopen master gain');

      await controller.play();
      assert.strictEqual(state?.playing, true, 'an explicit fresh Play starts normally');
      assert.notStrictEqual(schedulerOf(controller), undefined);
      controller.stop();
      controller.dispose();
    });
  });

  it('does not revive an invalidated timeline or clear a newer pending Play after lease unlock', async () => {
    await withDeferredAudioContext(async () => {
      let state: PlaybackControlState | undefined;
      const controller = new PreviewPlaybackController(playbackData(), value => { state = value; });
      await controller.applyLeaseStateAndWait(1, null, []);

      const stalePlay = controller.play();
      const context = DeferredAudioContext.instances[0];
      assert.ok(context);
      assert.strictEqual(context!.resumeResolvers.length, 1);
      controller.update(playbackData());
      assert.strictEqual(await controller.applyLeaseStateAndWait(2, 'inspector', []), true);
      assert.strictEqual(await controller.applyLeaseStateAndWait(3, null, []), true);
      const gainWritesBeforeStaleResume = context!.gain.gain.setValueAtTimeCalls;
      assert.strictEqual(context!.gain.gain.value, 0, 'the lease lock keeps the master gain closed through unlock');

      const currentPlay = controller.play();
      assert.strictEqual(context!.resumeResolvers.length, 2, 'a fresh intent may wait independently');
      context!.resumeResolvers[0]!();
      await stalePlay;
      assert.strictEqual(state?.playing, false, 'the invalidated timeline stays stopped');
      assert.strictEqual(state?.busy, true, 'the stale completion does not clear the newer pending Play');
      assert.strictEqual(schedulerOf(controller), undefined);
      assert.strictEqual(context!.oscillatorCount, 0);
      assert.strictEqual(context!.gain.gain.setValueAtTimeCalls, gainWritesBeforeStaleResume);
      assert.strictEqual(context!.gain.gain.value, 0, 'the stale continuation does not reopen the audio gate');

      context!.resumeResolvers[1]!();
      await currentPlay;
      assert.strictEqual(state?.playing, true, 'a fresh Play after apply and unlock is explicit and works');
      assert.notStrictEqual(schedulerOf(controller), undefined);
      controller.stop();
      controller.dispose();
    });
  });
});
