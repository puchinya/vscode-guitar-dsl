import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { PlaybackHtmlData } from '../../packages/ui/src/previewHtml';
import { PreviewPlaybackController } from '../../packages/ui/src/vue/runtime/previewPlayback';
import type { PlaybackControlState } from '../../packages/ui/src/vue/runtime/playback';
import { setGuitarPhysWasmBytes } from '../../packages/ui/src/vue/runtime/guitarPhysWasm';

const GUITAR_PHYS_WASM_BYTES = fs.readFileSync(path.resolve(__dirname, '../../media/ui/guitar-phys.wasm'));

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
  createBuffer(channels: number, length: number): AudioBuffer {
    const channelData = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length));
    return {
      numberOfChannels: channelData.length,
      length,
      sampleRate: this.sampleRate,
      duration: length / this.sampleRate,
      getChannelData: (index: number) => channelData[index] ?? channelData[0]!
    } as unknown as AudioBuffer;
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
  setGuitarPhysWasmBytes(GUITAR_PHYS_WASM_BYTES);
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

describe('PreviewPlaybackController reload lock', () => {
  it('cancels a pending Play while resume and guitar initialization are outstanding', async () => {
    setGuitarPhysWasmBytes(GUITAR_PHYS_WASM_BYTES);
    await withDeferredAudioContext(async () => {
      const controller = new PreviewPlaybackController(playbackDataWith({ events: [event('rhythmBrush', 0, 1)] }), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      const pending = controller.play();
      const context = DeferredAudioContext.instances[0]!;
      assert.strictEqual(context.resumeResolvers.length, 1);
      assert.strictEqual(await controller.stopForReload('one'), true);
      assert.strictEqual(context.state, 'closed');
      context.resumeResolvers[0]!();
      await pending;
      assert.strictEqual(schedulerOf(controller), undefined);
      assert.strictEqual(context.oscillatorCount, 0);
      assert.strictEqual(context.gain.gain.setValueAtTimeCalls, 1, 'only the reload mute was applied');
      assert.strictEqual(await controller.applyLeaseStateAndWait(2, null, []), false);
      controller.dispose();
    });
  });

  it('confirms an empty surface and requires a fresh lease after release', async () => {
    const controller = new PreviewPlaybackController(playbackData(), () => {});
    assert.strictEqual(await controller.stopForReload('one'), true);
    assert.strictEqual(await controller.stopForReload('other'), false);
    assert.strictEqual(await controller.applyLeaseStateAndWait(1, null, []), false);
    controller.releaseReloadLock('other');
    assert.strictEqual(await controller.applyLeaseStateAndWait(2, null, []), false);
    controller.releaseReloadLock('one');
    assert.strictEqual(await controller.applyLeaseStateAndWait(3, null, []), true);
    controller.dispose();
  });

  it('waits for close, deduplicates requests, and permits explicit Play after release', async () => {
    await withRecordingAudioContext(async () => {
      const controller = new PreviewPlaybackController(playbackData(), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      let finishClose!: () => void;
      let closes = 0;
      context.close = () => {
        closes++;
        return new Promise(resolve => { finishClose = () => { context.state = 'closed'; resolve(); }; });
      };
      const first = controller.stopForReload('one');
      const second = controller.stopForReload('one');
      assert.strictEqual(closes, 1);
      assert.strictEqual(schedulerOf(controller), undefined);
      assert.strictEqual(context.gains[0]!.gain.value, 0);
      await controller.play();
      assert.strictEqual(schedulerOf(controller), undefined);
      finishClose();
      assert.strictEqual(await first, true);
      assert.strictEqual(await second, true);
      controller.releaseReloadLock('one');
      await controller.applyLeaseStateAndWait(2, null, []);
      await controller.play();
      assert.strictEqual(RecordingAudioContext.instances.length, 2);
      controller.dispose();
    });
  });

  it('fails closed when AudioContext.close rejects', async () => {
    await withRecordingAudioContext(async () => {
      const controller = new PreviewPlaybackController(playbackData(), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      RecordingAudioContext.instances[0]!.close = async () => { throw new Error('close failed'); };
      assert.strictEqual(await controller.stopForReload('one'), false);
      assert.strictEqual(await controller.applyLeaseStateAndWait(2, null, []), false);
      controller.dispose();
    });
  });
});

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
  it('schedules rhythm brush events through the guitar-phys WASM engine', async () => {
    await withRecordingAudioContext(async () => {
      const controller = new PreviewPlaybackController(playbackDataWith({
        durationSeconds: 1,
        events: [event('rhythmBrush', 0.01, 0.02)],
        occurrences: []
      }), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      assert.ok(context.sources.length >= 1, 'the brush renders stereo audio chunks via guitar-phys.wasm');
      assert.ok(Math.abs((context.sources[0]!.startTimes[0] ?? 0) - 0.025) < 0.0001);
      const left = context.sources[0]!.buffer!.getChannelData(0);
      const peak = left.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
      assert.ok(peak > 0.005, `expected audible guitar-phys brush output, got peak=${peak}`);
      controller.stop();
      controller.dispose();
    });
  });

  it('uses the selected occurrence count-in and skips it for a normal-mode seek or paused resume', async () => {
    await withRecordingAudioContext(async tick => {
      const states: PlaybackControlState[] = [];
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
      const controller = new PreviewPlaybackController(data, state => states.push(state));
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
      context.currentTime = 1.1;
      tick();
      assert.strictEqual(states.at(-1)?.countingIn, false, 'the shared control projection leaves count-in after its audio-clock deadline');
      assert.strictEqual(states.at(-1)?.playing, true, 'transport remains active when score playback starts');
      assert.ok(controller.currentPosition() > 2.5, 'score time advances from the selected non-zero position after count-in');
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

  it('restarts from an explicit seek after natural end and preserves count-in cancellation rules', async () => {
    await withRecordingAudioContext(async tick => {
      const states: PlaybackControlState[] = [];
      const controller = new PreviewPlaybackController(playbackDataWith({
        durationSeconds: 1,
        events: [event('pitched', 0.75, 0.05)],
        countInDurationSeconds: 1,
        countInClicks: [{ timeSeconds: 0, accent: false }, { timeSeconds: 0.5, accent: true }],
        occurrences: [{ occurrenceIndex: 0, measureIndex: 0, startBeat: { n: 0, d: 1 } as never,
          durationBeats: { n: 4, d: 1 } as never, startSeconds: 0, durationSeconds: 1, tempoBpm: 120,
          countInDurationSeconds: 0.5, countInClicks: [
            { timeSeconds: 0, accent: false }, { timeSeconds: 0.25, accent: true }
          ] }] as PlaybackHtmlData['occurrences']
      }), state => states.push(state));
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      context.currentTime = 1.1;
      tick();
      assert.strictEqual(states.at(-1)?.playing, false, 'the timeline has reached natural end');
      assert.strictEqual(states.at(-1)?.position, 1);

      controller.setCountInEnabled(true);
      controller.setPracticeMode(true);
      const clicksBeforeEndedRestart = context.oscillators.length;
      await controller.play();
      assert.strictEqual(states.at(-1)?.countingIn, false, 'Play directly from ended does not start count-in');
      assert.strictEqual(controller.currentPosition(), 0, 'a direct ended restart keeps the legacy restart-at-zero behavior');
      assert.strictEqual(context.oscillators.length, clicksBeforeEndedRestart, 'ended restart schedules no count-in clicks');
      context.currentTime = 2.2;
      tick();
      assert.strictEqual(states.at(-1)?.position, 1, 'the restarted transport reaches natural end again');
      controller.seekTo(0.5);
      assert.strictEqual(controller.currentPosition(), 0.5, 'an explicit seek moves the ended transport to the requested position');
      await controller.play();
      assert.strictEqual(controller.currentPosition(), 0.5, 'Play does not discard the seek and restart at zero');
      assert.strictEqual(states.at(-1)?.countingIn, true, 'the ended→seek transition is stopped and may count in in Practice');
      assert.strictEqual(states.at(-1)?.playing, true, 'transport controls expose counting-in as an active playback state');
      assert.deepStrictEqual(context.oscillators.map(node => node.frequency.value), [700, 1000],
        'the selected occurrence supplies the count-in click and accent');

      context.currentTime = 2.3;
      tick();
      assert.strictEqual(controller.currentPosition(), 0.5, 'score time remains fixed until the count-in finishes');
      assert.strictEqual(states.at(-1)?.countingIn, true);
      controller.pause();
      assert.strictEqual(states.at(-1)?.playing, false, 'Pause cancels an active count-in');
      const clickCount = context.oscillators.length;
      await controller.play();
      assert.strictEqual(context.oscillators.length, clickCount, 'resuming a paused transport does not restart count-in');
      assert.strictEqual(states.at(-1)?.countingIn, false);
      assert.strictEqual(controller.currentPosition(), 0.5, 'paused resume retains the selected seek position');
      controller.stop();
      controller.dispose();
    });
  });

  it('captures score time before replacing the loop range while playback is active', async () => {
    await withRecordingAudioContext(async tick => {
      const controller = new PreviewPlaybackController(playbackDataWith({ durationSeconds: 10 }), () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      await controller.play();
      const context = RecordingAudioContext.instances[0]!;
      context.currentTime = 6;
      tick();
      assert.ok(controller.currentPosition() > 5.8, 'the active audio clock is outside the new loop range');
      assert.strictEqual(controller.setPracticeLoopRange(3, 5), true);
      assert.strictEqual(controller.currentPosition(), 3,
        'a current position outside the new range is compared before the new range is applied');
      controller.stop();
      controller.dispose();
    });
  });

  it('cancels count-in when Seek, speed change, or Stop takes ownership of transport', async () => {
    await withRecordingAudioContext(async tick => {
      const states: PlaybackControlState[] = [];
      const controller = new PreviewPlaybackController(playbackDataWith({
        durationSeconds: 4,
        countInDurationSeconds: 2,
        countInClicks: [{ timeSeconds: 0, accent: false }, { timeSeconds: 1, accent: true }],
        occurrences: [{ occurrenceIndex: 0, measureIndex: 0, startBeat: { n: 0, d: 1 } as never,
          durationBeats: { n: 4, d: 1 } as never, startSeconds: 0, durationSeconds: 4, tempoBpm: 120,
          countInDurationSeconds: 2, countInClicks: [
            { timeSeconds: 0, accent: false }, { timeSeconds: 1, accent: true }
          ] }] as PlaybackHtmlData['occurrences']
      }), state => states.push(state));
      await controller.applyLeaseStateAndWait(1, null, []);
      controller.setCountInEnabled(true);
      controller.setPracticeMode(true);

      await controller.play();
      assert.strictEqual(states.at(-1)?.countingIn, true, 'a stopped Practice start enters count-in');
      controller.seekTo(1);
      assert.strictEqual(states.at(-1)?.countingIn, false, 'Seek cancels count-in and starts at its requested score time');
      assert.strictEqual(controller.currentPosition(), 1);

      controller.stop();
      await controller.play();
      assert.strictEqual(states.at(-1)?.countingIn, true);
      controller.setSpeed(1.25);
      assert.strictEqual(states.at(-1)?.countingIn, false, 'speed change cancels the scheduled click sequence');
      assert.strictEqual(controller.currentPosition(), 0);

      controller.stop();
      await controller.play();
      assert.strictEqual(states.at(-1)?.countingIn, true);
      const clickCount = RecordingAudioContext.instances[0]!.oscillators.length;
      const priorReprojectionRevision = states.at(-1)?.reprojectionRevision;
      controller.stopAndReprojectGuide();
      assert.strictEqual(states.at(-1)?.countingIn, false, 'Stop cancels count-in and clears transport');
      assert.strictEqual(states.at(-1)?.reprojectionRevision, (priorReprojectionRevision ?? 0) + 1,
        'Stop publishes an explicit Guide reprojection intent while clearing the playback cursor');
      tick();
      assert.strictEqual(RecordingAudioContext.instances[0]!.oscillators.length, clickCount,
        'a stopped count-in does not schedule another click');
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
      const chunkStarts = context.sources.map(node => node.startTimes[0] ?? -1);
      assert.ok(chunkStarts.length >= 3, `expected lookahead stereo chunks over multiple wraps: ${chunkStarts}`);
      assert.ok(Math.abs((chunkStarts[0] ?? 0) - 0.025) < 0.0001, 'the tie continuation starts immediately at loop A');
      const firstPeak = context.sources[0]!.buffer!.getChannelData(0).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
      assert.ok(firstPeak > 0.01, `expected audible guitar-phys output across loop wraps, got peak=${firstPeak}`);
      context.currentTime = 0.05;
      tick();
      assert.ok(Math.abs(controller.currentPosition() - 0.01) < 0.0001, 'score time wraps instead of advancing beyond B');
      controller.stop();
      assert.strictEqual(controller.currentPosition(), 0, 'Stop returns to loop A');
      controller.dispose();
    });
  });

  it('routes rhythm attacks and mutes to guitar-phys while scheduling metronome groups from timeline events', async () => {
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
      assert.ok(context.sources.length >= 2, 'rhythm attack renders stereo guitar-phys chunks');
      const chunk0Peak = context.sources[0]!.buffer!.getChannelData(0).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
      assert.ok(chunk0Peak > 0.01, `expected audible rhythm attack before mute, got peak=${chunk0Peak}`);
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
