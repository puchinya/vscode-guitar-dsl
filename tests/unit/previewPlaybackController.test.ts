import * as assert from 'assert';
import type { PlaybackHtmlData } from '../../packages/ui/src/previewHtml';
import { PreviewPlaybackController } from '../../packages/ui/src/vue/runtime/previewPlayback';
import type { PlaybackControlState } from '../../packages/ui/src/vue/runtime/playback';

class FakeAudioParam {
  value = 0;
  setValueAtTimeCalls = 0;
  readonly events: Array<{ kind: string; value?: number; time?: number }> = [];
  cancelScheduledValues(time = 0): void { this.events.push({ kind: 'cancel', time }); }
  setValueAtTime(value: number, time = 0): void { this.value = value; this.setValueAtTimeCalls++; this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time = 0): void { this.value = value; this.events.push({ kind: 'ramp', value, time }); }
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

class RecordingSource {
  onended: (() => void) | null = null;
  readonly startTimes: number[] = [];
  readonly stopTimes: number[] = [];
  buffer: AudioBuffer | null = null;
  start(when = 0): void { this.startTimes.push(when); }
  stop(when = 0): void { this.stopTimes.push(when); }
  connect(): void {}
  disconnect(): void {}
}

class RecordingOscillator extends RecordingSource {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
}

class RecordingAudioContext {
  static readonly instances: RecordingAudioContext[] = [];
  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  readonly destination = {} as AudioDestinationNode;
  readonly oscillators: RecordingOscillator[] = [];
  readonly sources: RecordingSource[] = [];
  readonly gains: FakeGainNode[] = [];

  constructor() { RecordingAudioContext.instances.push(this); }
  createGain(): GainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node as unknown as GainNode;
  }
  createOscillator(): OscillatorNode {
    const node = new RecordingOscillator();
    this.oscillators.push(node);
    return node as unknown as OscillatorNode;
  }
  createBufferSource(): AudioBufferSourceNode {
    const node = new RecordingSource();
    this.sources.push(node);
    return node as unknown as AudioBufferSourceNode;
  }
  createBuffer(_channels: number, length: number): AudioBuffer {
    return { getChannelData: () => new Float32Array(length), sampleRate: this.sampleRate } as unknown as AudioBuffer;
  }
  resume(): Promise<void> { this.state = 'running'; return Promise.resolve(); }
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

async function withRecordingAudioContext(run: (tick: () => void) => Promise<void>): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  RecordingAudioContext.instances.length = 0;
  const intervals = new Map<number, () => void>();
  let nextInterval = 1;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: RecordingAudioContext as unknown as typeof AudioContext,
      setInterval(callback: () => void) { const id = nextInterval++; intervals.set(id, callback); return id; },
      clearInterval(id: number) { intervals.delete(id); }
    }
  });
  try {
    const tick = () => { for (const callback of intervals.values()) callback(); };
    await run(tick);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

function event(kind: string, timeSeconds: number, durationSeconds: number, extra: Record<string, unknown> = {}): PlaybackHtmlData['events'][number] {
  const value: unknown = { kind, timeSeconds, durationSeconds, midiNotes: [60],
    source: kind === 'pitched' ? 'melody' : 'inline', ...extra };
  return value as PlaybackHtmlData['events'][number];
}

function playbackDataWith(overrides: Partial<PlaybackHtmlData>): PlaybackHtmlData {
  return { ...playbackData(), ...overrides };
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

describe('PreviewPlaybackController restores legacy transport timing', () => {
  it('schedules rhythm brush events through the existing timeline', async () => {
    await withRecordingAudioContext(async () => {
      const controller = new PreviewPlaybackController(playbackDataWith({
        durationSeconds: 1,
        events: [event('rhythmBrush', 0.01, 0.02)],
        occurrences: []
      }), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      assert.strictEqual(context.sources.length, 1, 'the brush creates one noise-buffer source');
      assert.ok(Math.abs((context.sources[0]!.startTimes[0] ?? 0) - 0.035) < 0.0001);
      assert.ok(Math.abs((context.sources[0]!.stopTimes[0] ?? 0) - 0.057) < 0.0001,
        'the short brush source keeps its original bounded release');
      controller.stop();
      controller.dispose();
    });
  });

  it('uses the selected occurrence count-in and skips it for a normal-mode seek or paused resume', async () => {
    await withRecordingAudioContext(async tick => {
      const data = playbackDataWith({
        durationSeconds: 4,
        countInDurationSeconds: 4,
        countInClicks: [{ timeSeconds: 0, accent: true }],
        occurrences: [
          { occurrenceIndex: 0, measureIndex: 0, startBeat: { n: 0, d: 1 } as never, durationBeats: { n: 4, d: 1 } as never,
            startSeconds: 0, durationSeconds: 2, tempoBpm: 120, countInDurationSeconds: 2, countInClicks: [{ timeSeconds: 0, accent: true }] },
          { occurrenceIndex: 1, measureIndex: 1, startBeat: { n: 4, d: 1 } as never, durationBeats: { n: 4, d: 1 } as never,
            startSeconds: 2, durationSeconds: 2, tempoBpm: 80, countInDurationSeconds: 1, countInClicks: [
              { timeSeconds: 0, accent: false }, { timeSeconds: 0.5, accent: true }
            ] }
        ] as PlaybackHtmlData['occurrences']
      });
      const controller = new PreviewPlaybackController(data, () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      controller.setCountInEnabled(true);
      controller.setPracticeMode(true);
      controller.seekTo(2.5);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      assert.deepStrictEqual(context.oscillators.map(node => node.frequency.value), [700, 1000],
        'count-in clicks and accents come from the selected occurrence');
      assert.deepStrictEqual(context.oscillators.map(node => Number(node.startTimes[0]?.toFixed(3))), [0.025, 0.525]);
      assert.strictEqual(controller.currentPosition(), 2.5, 'the selected score position remains fixed during count-in');
      controller.stop();
      controller.setPracticeMode(false);
      controller.seekTo(2.5);
      const before = context.oscillators.length;
      await controller.play();
      assert.strictEqual(context.oscillators.length, before, 'normal-mode playback after a seek has no count-in');
      controller.pause();
      const pausedCount = context.oscillators.length;
      await controller.play();
      assert.strictEqual(context.oscillators.length, pausedCount, 'resuming a paused transport does not restart count-in');
      tick();
      controller.stop();
      controller.dispose();
    });
  });

  it('looks ahead across multiple loop wraps, reattacks tie continuations, and keeps the loop position modulo its range', async () => {
    await withRecordingAudioContext(async tick => {
      const data = playbackDataWith({
        durationSeconds: 1,
        events: [event('pitched', 0.01, 0.005)],
        rhythmTieRestartEvents: [event('rhythmAttack', 0, 0.015)],
        occurrences: []
      });
      const controller = new PreviewPlaybackController(data, () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      assert.strictEqual(controller.setPracticeLoopRange(0, 0.02), true);
      controller.setSpeed(2);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      const starts = context.oscillators.map(node => node.startTimes[0] ?? -1);
      assert.ok(starts.filter(time => time >= 0.025).length >= 8, `expected repeated events over multiple wraps: ${starts}`);
      assert.ok(starts.some(time => Math.abs(time - 0.025) < 0.0001), 'the tie continuation is reattacked when playback starts at loop A');
      context.currentTime = 0.05;
      tick();
      assert.ok(Math.abs(controller.currentPosition() - 0.01) < 0.0001, 'score time wraps instead of advancing beyond B');
      controller.stop();
      assert.strictEqual(controller.currentPosition(), 0, 'Stop returns to loop A');
      controller.dispose();
    });
  });

  it('preserves release tails, fades rhythm mutes at their scheduled time, and schedules metronome groups from timeline events', async () => {
    await withRecordingAudioContext(async tick => {
      const data = playbackDataWith({
        durationSeconds: 2,
        events: [event('rhythmAttack', 0, 0.1, { releaseTailSeconds: 0.06 }),
          event('metronome', 0.025, 0.03, { accent: true }), event('rhythmMute', 0.05, 0),
          event('metronome', 0.5, 0.03, { accent: false })],
        occurrences: []
      });
      const controller = new PreviewPlaybackController(data, () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      controller.setMetronomeEnabled(true);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      const rhythm = context.oscillators[0]!;
      assert.ok(Math.abs((rhythm.stopTimes[0] ?? 0) - 0.187) < 0.0001,
        'the scheduled rhythm voice includes the legacy release tail');
      assert.ok(Math.abs((rhythm.stopTimes.at(-1) ?? 0) - 0.083) < 0.0001,
        'rhythm mute fades the already scheduled voice at the event time');
      assert.ok(context.gains[1]!.gain.events.some(item => item.kind === 'ramp' && item.value === 0 && Math.abs((item.time ?? 0) - 0.083) < 0.0001));
      const metronome = context.oscillators.filter(node => node.frequency.value === 1000 || node.frequency.value === 700);
      assert.strictEqual(metronome.length, 1, 'only the timeline group event inside the first look-ahead window is scheduled');
      context.currentTime = 0.43;
      tick();
      const groupTicks = context.oscillators.filter(node => node.frequency.value === 1000 || node.frequency.value === 700);
      assert.deepStrictEqual(groupTicks.map(node => node.frequency.value), [1000, 700], 'later grouped tick uses its timeline accent');
      controller.stop();
      controller.dispose();
    });
  });
});
