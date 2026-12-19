import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPreviewModel, buildProgressionAuditionPlaybackData } from '@guitardsl/ui/previewHtml';
import {
  ProgressionAudioLeaseCoordinator,
  type ProgressionAudioAcknowledgement
} from '@guitardsl/ui/progressionAudioLease';
import { PreviewPlaybackController } from '@guitardsl/ui/vue/runtime/previewPlayback';
import { loadGuitarPhysWasmModule, setGuitarPhysWasmBytes } from '@guitardsl/ui/vue/runtime/guitarPhysWasm';
import { WebAuditionController } from '../../src/audio/webAuditionController';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, '../../../media/ui/guitar-phys.wasm');

class FakeAudioParam {
  value = 0;
  cancelScheduledValues(): void {}
  setValueAtTime(value: number): void { this.value = value; }
  linearRampToValueAtTime(value: number): void { this.value = value; }
}

class FakeGainNode {
  readonly gain = new FakeAudioParam();
  connected = false;
  disconnectCalls = 0;
  connect(): void { this.connected = true; }
  disconnect(): void { this.disconnectCalls++; this.connected = false; }
}

class FakeBufferSourceNode {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  connected = false;
  disconnectCalls = 0;
  failDisconnect = false;
  gainNode?: FakeGainNode;
  connect(dest: unknown): void { this.gainNode = dest as FakeGainNode; this.connected = true; }
  disconnect(): void {
    this.disconnectCalls++;
    if (this.failDisconnect) throw new Error('Simulated source disconnect failure');
    this.connected = false;
  }
  start(): void {}
  stop(): void {}
}

class FakeOscillatorNode {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
  onended: (() => void) | null = null;
  connect(): void {}
  disconnect(): void {}
  start(): void {}
  stop(): void {}
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static configureNext?: (ctx: FakeAudioContext) => void;

  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = 48000;
  readonly destination = {} as AudioDestinationNode;
  readonly sources: FakeBufferSourceNode[] = [];
  failSuspend = false;
  failClose = false;
  throwOnSourceNumber = 0;
  failDisconnectForCreatedSources = false;

  constructor() {
    FakeAudioContext.instances.push(this);
    FakeAudioContext.configureNext?.(this);
  }

  createGain(): GainNode {
    return new FakeGainNode() as unknown as GainNode;
  }

  createOscillator(): OscillatorNode {
    return new FakeOscillatorNode() as unknown as OscillatorNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    const nextNumber = this.sources.length + 1;
    if (this.throwOnSourceNumber > 0 && nextNumber >= this.throwOnSourceNumber) {
      throw new Error(`Simulated mid-start failure on source #${nextNumber}`);
    }
    const node = new FakeBufferSourceNode();
    node.failDisconnect = this.failDisconnectForCreatedSources;
    this.sources.push(node);
    return node as unknown as AudioBufferSourceNode;
  }

  createBuffer(channels: number, length: number, sampleRate = this.sampleRate): AudioBuffer {
    const bufs = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length));
    return {
      numberOfChannels: bufs.length,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (index: number) => bufs[index] ?? bufs[0]!
    } as unknown as AudioBuffer;
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    if (this.failSuspend) return Promise.reject(new Error('Simulated suspend failure'));
    this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    if (this.failClose) return Promise.reject(new Error('Simulated close failure'));
    this.state = 'closed';
    return Promise.resolve();
  }
}

function withFakeBrowserGlobals<T>(fn: () => Promise<T>): Promise<T> {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const fakeWindow = {
    AudioContext: FakeAudioContext,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 16),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id)
  };
  (globalThis as { window?: unknown }).window = fakeWindow;
  return fn().finally(() => {
    (globalThis as { window?: unknown }).window = prevWindow;
  });
}

test('WebAuditionController keeps lease locked and Preview non-playable across mid-start cleanup failure and stop retries', async () => {
  setGuitarPhysWasmBytes(fs.readFileSync(WASM_PATH));
  await loadGuitarPhysWasmModule();

  await withFakeBrowserGlobals(async () => {
    FakeAudioContext.instances = [];
    FakeAudioContext.configureNext = undefined;

    const dsl = 'bpm: 120\ntime: 4/4\n| C | 4.d 4.d 4.d 4.d |\n';
    const previewModel = buildPreviewModel(dsl, { locale: 'en' });
    const audition = buildProgressionAuditionPlaybackData(dsl, { startMeasure: 0, bars: 1, mode: 'bars', locale: 'en' });
    assert.equal(audition.ok, true);
    if (!audition.ok) return;

    let previewSnapshot: { locked: boolean; transport: string } = { locked: true, transport: 'stopped' };
    const previewController = new PreviewPlaybackController(previewModel.playback, next => {
      previewSnapshot = next;
    });
    await previewController.applyLeaseStateAndWait(1, null, []);

    let leaseRevision = 1;
    let leaseCoordinator!: ProgressionAudioLeaseCoordinator;
    const acks: ProgressionAudioAcknowledgement[] = [];
    const unlockLeaseIds: string[] = [];
    const startPortResults: boolean[] = [];

    const webAudition = new WebAuditionController({
      getActiveLeaseId: () => leaseCoordinator.activeLeaseId,
      acknowledge: message => {
        acks.push(message);
        leaseCoordinator.acknowledge(message);
      },
      isImmediateStopForced: () => false,
      getAudioContextConstructor: () => FakeAudioContext as unknown as new () => AudioContext,
      loadWasmModule: () => loadGuitarPhysWasmModule(),
      onPlaying: () => {},
      onStopped: () => {},
      onUnavailable: () => {}
    });

    // Wire the ACTUAL WebAuditionController start/stop port directly to ProgressionAudioLeaseCoordinator,
    // matching web/src/workspaceRuntime.ts.
    leaseCoordinator = new ProgressionAudioLeaseCoordinator({
      hasPreview: () => true,
      lockPreview: async leaseId => {
        leaseRevision += 1;
        const ok = await previewController.applyLeaseStateAndWait(leaseRevision, leaseId, []);
        if (ok) leaseCoordinator.acknowledgePreviewStopped(leaseId);
        return ok;
      },
      unlockPreview: leaseId => {
        unlockLeaseIds.push(leaseId);
        leaseRevision += 1;
        void previewController.applyLeaseStateAndWait(leaseRevision, null, []);
      },
      startInspector: async message => {
        const result = await webAudition.start(message);
        startPortResults.push(result);
        return result;
      },
      stopInspector: (leaseId, requestId) => {
        void webAudition.stop(leaseId, requestId);
        return Promise.resolve(true);
      },
      reportStartError: () => {}
    }, 80, () => 'lease-web-mid-1');

    // Inject mid-start failure: 1st chunk created with failDisconnect=true; 2nd chunk throws; close & suspend fail.
    FakeAudioContext.configureNext = ctx => {
      ctx.failDisconnectForCreatedSources = true;
      ctx.throwOnSourceNumber = 2;
      ctx.failClose = true;
      ctx.failSuspend = true;
    };

    const requestId = 'req-web-mid-1';
    await webAudition.prepareFromGesture(requestId);
    // Clear fault injector for any subsequent AudioContext (e.g., Preview's own AudioContext).
    FakeAudioContext.configureNext = undefined;
    const auditionCtx = webAudition.currentAudioContext as unknown as FakeAudioContext;
    assert.ok(auditionCtx);

    const startGranted = await leaseCoordinator.start({
      requestId,
      generation: 1,
      sessionUri: 'local:test',
      sessionVersion: 1,
      sessionGeneration: 1,
      candidateId: 'cand-1',
      side: 'A',
      mode: 'bars',
      speed: 100
    }, audition.data, () => true, 'Playback unavailable');

    // 1. Mid-start threw after creating chunk #1 and cleanup failed -> start port returned `true` (NOT false),
    //    so ProgressionAudioLeaseCoordinator did NOT release the lease on startInspector=false.
    assert.equal(startGranted, false);
    assert.deepEqual(startPortResults, [true],
      'Web start port must not return false when partial-start cleanup failed to confirm silence');
    assert.equal(auditionCtx.sources.length, 1, '1st audible chunk was created before mid-start throw');
    assert.equal(auditionCtx.sources[0]!.connected, true, '1st chunk is still connected');
    assert.equal(leaseCoordinator.activeLeaseId, 'lease-web-mid-1', 'lease ID must remain held');
    assert.equal(leaseCoordinator.activeRequestId, requestId, 'request ID must remain held');
    assert.equal(unlockLeaseIds.length, 0, 'Preview unlock count must be 0');
    assert.equal(acks.length, 0, 'ACK count must be 0 while audio node silence is unconfirmed');

    // Preview MUST remain locked and refuse to play.
    await previewController.play();
    assert.equal(previewSnapshot.locked, true);
    assert.equal(previewSnapshot.transport, 'stopped', 'Preview must not play while lease is locked');

    // 2. Retrying stop on the same (lease-web-mid-1, req-web-mid-1) while disconnect/close/suspend still fail:
    //    must keep lease, 0 unlocks, 0 ACKs, and Preview still locked.
    assert.equal(await leaseCoordinator.stop(), false);
    assert.equal(leaseCoordinator.activeLeaseId, 'lease-web-mid-1');
    assert.equal(unlockLeaseIds.length, 0);
    assert.equal(acks.length, 0);
    await previewController.play();
    assert.equal(previewSnapshot.transport, 'stopped');

    // 3. Recovery: disconnect now succeeds -> stop retry disconnects chunk #1, emits 1 ACK, unlocks Preview once.
    auditionCtx.sources[0]!.failDisconnect = false;
    assert.equal(await leaseCoordinator.stop(), true);
    assert.equal(auditionCtx.sources[0]!.connected, false, 'chunk #1 must be disconnected before ACK');
    assert.equal(leaseCoordinator.activeLeaseId, undefined, 'lease must release once silence is confirmed');
    assert.equal(acks.length, 1, 'exactly 1 ACK emitted after recovery');
    assert.equal(acks[0]!.command, 'progressionAudioStopped');
    assert.equal(acks[0]!.leaseId, 'lease-web-mid-1');
    assert.equal(acks[0]!.requestId, requestId);
    assert.deepEqual(unlockLeaseIds, ['lease-web-mid-1'], 'Preview unlocked exactly once');

    // Allow unlock lease state sync to settle and verify Preview can now play cleanly.
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(previewSnapshot.locked, false);
    await previewController.play();
    assert.equal(previewSnapshot.transport, 'playing', 'Preview plays cleanly after confirmed unlock');

    previewController.stop();
    previewController.dispose();
    webAudition.dispose();
  });
});

test('WebAuditionController releases lease immediately on mid-start failure when cleanup confirms silence', async () => {
  setGuitarPhysWasmBytes(fs.readFileSync(WASM_PATH));
  await loadGuitarPhysWasmModule();

  await withFakeBrowserGlobals(async () => {
    FakeAudioContext.instances = [];
    FakeAudioContext.configureNext = ctx => {
      ctx.failDisconnectForCreatedSources = false;
      ctx.throwOnSourceNumber = 2;
    };

    const audition = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.d 4.d 4.d 4.d |\n', {
      startMeasure: 0, bars: 1, mode: 'bars', locale: 'en'
    });
    assert.equal(audition.ok, true);
    if (!audition.ok) return;

    let leaseCoordinator!: ProgressionAudioLeaseCoordinator;
    const acks: ProgressionAudioAcknowledgement[] = [];
    const unlockLeaseIds: string[] = [];
    const startPortResults: boolean[] = [];

    const webAudition = new WebAuditionController({
      getActiveLeaseId: () => leaseCoordinator.activeLeaseId,
      acknowledge: message => {
        acks.push(message);
        leaseCoordinator.acknowledge(message);
      },
      isImmediateStopForced: () => false,
      getAudioContextConstructor: () => FakeAudioContext as unknown as new () => AudioContext,
      loadWasmModule: () => loadGuitarPhysWasmModule(),
      onPlaying: () => {},
      onStopped: () => {},
      onUnavailable: () => {}
    });

    leaseCoordinator = new ProgressionAudioLeaseCoordinator({
      hasPreview: () => true,
      lockPreview: async leaseId => {
        leaseCoordinator.acknowledgePreviewStopped(leaseId);
        return true;
      },
      unlockPreview: leaseId => { unlockLeaseIds.push(leaseId); },
      startInspector: async message => {
        const result = await webAudition.start(message);
        startPortResults.push(result);
        return result;
      },
      stopInspector: (leaseId, requestId) => {
        void webAudition.stop(leaseId, requestId);
        return Promise.resolve(true);
      },
      reportStartError: () => {}
    }, 500, () => 'lease-web-cleanfail-1');

    const requestId = 'req-web-cleanfail-1';
    await webAudition.prepareFromGesture(requestId);
    const startGranted = await leaseCoordinator.start({
      requestId,
      generation: 1,
      sessionUri: 'local:test',
      sessionVersion: 1,
      sessionGeneration: 1,
      candidateId: 'cand-1',
      side: 'A',
      mode: 'bars',
      speed: 100
    }, audition.data, () => true, 'Playback unavailable');

    assert.equal(startGranted, false);
    assert.deepEqual(startPortResults, [false], 'confirmed-silenced start failure safely returns false');
    assert.equal(leaseCoordinator.activeLeaseId, undefined);
    assert.equal(acks.length, 1);
    assert.equal(acks[0]!.command, 'progressionAudioFailed');
    assert.deepEqual(unlockLeaseIds, ['lease-web-cleanfail-1']);
    const ctx = webAudition.currentAudioContext as unknown as FakeAudioContext;
    assert.equal(ctx.sources.length, 1);
    assert.equal(ctx.sources[0]!.connected, false);

    webAudition.dispose();
  });
});
