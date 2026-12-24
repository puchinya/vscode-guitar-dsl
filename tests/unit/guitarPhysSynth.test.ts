import * as assert from 'assert';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { parseGuitarDsl } from '../../src/compiler';
import { buildPlaybackTimeline } from '../../src/playbackTimeline';
import { playbackEventGuitarNotes, playbackEventMidiNotes } from '../../src/playbackSynth';
import { buildPreviewModel, buildProgressionAuditionPlaybackData } from '../../packages/ui/src/previewHtml';
import {
  ProgressionAudioLeaseCoordinator,
  type ProgressionAudioLeasePort,
  type ProgressionAudioStartMessage
} from '../../packages/ui/src/progressionAudioLease';
import { PreviewPlaybackController } from '../../packages/ui/src/vue/runtime/previewPlayback';
import {
  AuditionStopCoordinator,
  GuitarPhysAuditionPlayer,
  GuitarPhysDuoRenderer,
  ensureReusableAuditionContext
} from '../../packages/ui/src/vue/runtime/guitarPhysAudio';
import {
  GuitarArticulation,
  GuitarFactoryPreset,
  GuitarParamId,
  GuitarPhysInstance,
  GuitarPhysTuningPreset,
  GuitarPickDirection,
  loadGuitarPhysWasmModule,
  paramPlainToNormalized,
  setGuitarPhysWasmBytes
} from '../../packages/ui/src/vue/runtime/guitarPhysWasm';

const WASM_PATH = path.resolve(__dirname, '../../media/ui/guitar-phys.wasm');
const EXPECTED_SHA256 = 'ddba5b9f3c8d611235089a9544aaad2ac9ed39ec5b29c0ca727091594a8130f0';

function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function peak(left: Float32Array, right: Float32Array): number {
  let max = 0;
  for (let i = 0; i < left.length; i++) {
    max = Math.max(max, Math.abs(left[i]!), Math.abs(right[i]!));
  }
  return max;
}

/** Goertzel DFT magnitude at target frequency (Hz) for verifying physical fundamental pitch. */
function goertzelMagnitude(samples: Float32Array, sampleRate: number, freqHz: number, start = 0, len = samples.length - start): number {
  const k = (len * freqHz) / sampleRate;
  const omega = (2 * Math.PI * k) / len;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;
  for (let i = start; i < start + len; i++) {
    const q0 = coeff * q1 - q2 + samples[i]!;
    q2 = q1;
    q1 = q0;
  }
  return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) / Math.max(1, len);
}

/** Stepped fake AudioContext recording every AudioBufferSourceNode chunk & oscillator with exact times. */
class SteppedFakeAudioParam {
  value = 0;
  readonly events: Array<{ kind: string; value?: number; time?: number }> = [];
  cancelScheduledValues(time = 0): void { this.events.push({ kind: 'cancel', time }); }
  setValueAtTime(value: number, time = 0): void { this.value = value; this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time = 0): void { this.value = value; this.events.push({ kind: 'ramp', value, time }); }
}

class SteppedFakeGain {
  readonly gain = new SteppedFakeAudioParam();
  connected = false;
  disconnectCalls = 0;
  failDisconnect = false;
  connect(): void { this.connected = true; }
  disconnect(): void {
    this.disconnectCalls++;
    if (this.failDisconnect) throw new Error('Simulated gain disconnect failure');
    this.connected = false;
  }
}

class SteppedFakeBufferSource {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  startTime: number | undefined;
  startOffset = 0;
  stopTime: number | undefined;
  readonly stopCalls: number[] = [];
  gainNode?: SteppedFakeGain;
  connected = false;
  disconnectCalls = 0;
  failDisconnect = false;
  strictSingleStop = false;
  connect(dest: unknown): void {
    this.gainNode = dest as SteppedFakeGain;
    this.connected = true;
  }
  disconnect(): void {
    this.disconnectCalls++;
    if (this.failDisconnect) throw new Error('Simulated source disconnect failure');
    this.connected = false;
  }
  start(when = 0, offset = 0): void { this.startTime = when; this.startOffset = offset; }
  stop(when = 0): void {
    if (this.strictSingleStop && this.stopCalls.length > 0) {
      const error = new Error('Cannot call stop more than once');
      error.name = 'InvalidStateError';
      throw error;
    }
    this.stopCalls.push(when);
    this.stopTime = when;
  }
}

class SteppedFakeOscillator {
  type: OscillatorType = 'sine';
  readonly frequency = new SteppedFakeAudioParam();
  onended: (() => void) | null = null;
  startTime: number | undefined;
  stopTime: number | undefined;
  connect(): void {}
  disconnect(): void {}
  start(when = 0): void { this.startTime = when; }
  stop(when = 0): void { this.stopTime = when; }
}

class SteppedFakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = 48000;
  readonly destination = {} as AudioDestinationNode;
  readonly sources: SteppedFakeBufferSource[] = [];
  readonly oscillators: SteppedFakeOscillator[] = [];
  readonly gains: SteppedFakeGain[] = [];

  createGain(): GainNode {
    const node = new SteppedFakeGain();
    this.gains.push(node);
    return node as unknown as GainNode;
  }
  createOscillator(): OscillatorNode {
    const node = new SteppedFakeOscillator();
    this.oscillators.push(node);
    return node as unknown as OscillatorNode;
  }
  createBufferSource(): AudioBufferSourceNode {
    const node = new SteppedFakeBufferSource();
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
  failSuspend = false;
  failClose = false;
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;
  closeDelayMs = 0;

  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.suspendCalls++;
    if (this.failSuspend) return Promise.reject(new Error('Simulated suspend failure'));
    this.state = 'suspended';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls++;
    if (this.failClose) return Promise.reject(new Error('Simulated close failure'));
    if (this.closeDelayMs > 0) {
      return new Promise<void>(resolve => setTimeout(() => {
        this.state = 'closed';
        resolve();
      }, this.closeDelayMs));
    }
    this.state = 'closed';
    return Promise.resolve();
  }

  /** Stitch all scheduled stereo AudioBufferSourceNodes into a timeline buffer `[0, totalSeconds)`. */
  stitchMono(totalSeconds: number): Float32Array {
    const totalSamples = Math.ceil(totalSeconds * this.sampleRate);
    const out = new Float32Array(totalSamples);
    for (const src of this.sources) {
      if (!src.buffer || src.startTime === undefined) continue;
      const left = src.buffer.getChannelData(0);
      const right = src.buffer.numberOfChannels > 1 ? src.buffer.getChannelData(1) : left;
      const dstStart = Math.round(src.startTime * this.sampleRate);
      const srcStart = Math.round(src.startOffset * this.sampleRate);
      const stopSample = src.stopTime !== undefined ? Math.round(src.stopTime * this.sampleRate) : totalSamples;
      for (let i = srcStart; i < left.length; i++) {
        const dst = dstStart + (i - srcStart);
        if (dst < 0 || dst >= totalSamples || dst >= stopSample) continue;
        out[dst] = out[dst]! + 0.5 * (left[i]! + right[i]!);
      }
    }
    return out;
  }
}

async function withSteppedWindow<T>(
  ctx: SteppedFakeAudioContext,
  run: (tick: () => void) => Promise<T>
): Promise<T> {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const intervals = new Map<number, () => void>();
  let nextId = 1;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      AudioContext: function () { return ctx; },
      setInterval(cb: () => void) { const id = nextId++; intervals.set(id, cb); return id; },
      clearInterval(id: number) { intervals.delete(id); }
    }
  });
  try {
    return await run(() => { for (const cb of intervals.values()) cb(); });
  } finally {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

/** Find the first sample index >= `fromSample` where |x| exceeds `threshold`. */
function findFirstOnsetSample(samples: Float32Array, fromSample: number, toSample: number, threshold = 0.008): number {
  const end = Math.min(samples.length, toSample);
  for (let i = Math.max(0, fromSample); i < end; i++) {
    if (Math.abs(samples[i]!) >= threshold) return i;
  }
  return -1;
}

describe('guitar-phys WASM acoustic guitar synthesis', () => {
  let wasmModule: WebAssembly.Module;

  before(async () => {
    const bytes = fs.readFileSync(WASM_PATH);
    assert.strictEqual(bytes.byteLength, 600291, 'pinned guitar-phys.wasm v0.1.3 byte length');
    assert.strictEqual(crypto.createHash('sha256').update(bytes).digest('hex'), EXPECTED_SHA256);
    setGuitarPhysWasmBytes(bytes);
    wasmModule = await loadGuitarPhysWasmModule();
    assert.strictEqual(WebAssembly.Module.imports(wasmModule).length, 0, 'standalone Core Wasm must require 0 host imports');
  });

  it('renders deterministic stereo PCM via soraoto.plugin.v1 ABI and clears energy on reset', () => {
    const renderOnce = () => {
      const engine = new GuitarPhysInstance(wasmModule, 48000, GuitarFactoryPreset.SteelDreadnought);
      const outL = new Float32Array(4096);
      const outR = new Float32Array(4096);
      engine.renderFrames(4096, [{
        kind: 'noteOn',
        sampleOffset: 0,
        eventId: 1,
        pitchSemitones: 52,
        velocity: 0.85,
        articulation: GuitarArticulation.Normal,
        string: 4,
        fret: 2,
        pickDirection: GuitarPickDirection.Down
      }], outL, outR);
      engine.reset();
      const postL = new Float32Array(512);
      const postR = new Float32Array(512);
      const silentAfterReset = engine.renderFrames(512, [], postL, postR);
      engine.dispose();
      return { outL, outR, postL, postR, silentAfterReset };
    };

    const first = renderOnce();
    const second = renderOnce();
    assert.ok(peak(first.outL, first.outR) > 0.02, 'expected audible acoustic guitar waveform');
    assert.ok(peak(first.outL, first.outR) <= 0.99, 'output must remain bounded');
    assert.deepStrictEqual(first.outL, second.outL, 'WASM synthesis must be bit-deterministic');
    assert.strictEqual(first.silentAfterReset, true, 'reset must silence active waveguides and body convolver');
    assert.strictEqual(peak(first.postL, first.postR), 0);
  });

  it('renders standalone melody-only PCM at exact sounding pitch independent of capo', () => {
    const dsl = [
      'bpm: 120',
      'time: 4/4',
      'capo: 4',
      '| | r1 |',
      'mel: | c5/1 |'
    ].join('\n');
    const model = buildPreviewModel(dsl, { locale: 'en' });
    assert.strictEqual(model.playback.available, true);
    const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024, {
      tuning: model.playback.tuning,
      capo: model.playback.capo
    });
    renderer.startStream(0);
    for (const ev of model.playback.events) {
      if (ev.kind === 'pitched' && ev.source === 'melody') {
        renderer.scheduleEvent(ev, ev.timeSeconds, 1, 120);
      }
    }
    const mono = new Float32Array(1024 * 16);
    for (let c = 0; c < 16; c++) {
      const chunk = renderer.renderNextChunk();
      for (let i = 0; i < chunk.left.length; i++) {
        mono[c * 1024 + i] = 0.5 * (chunk.left[i]! + chunk.right[i]!);
      }
    }
    const melSnap = renderer.readMelodyParameterSnapshot();
    const rhySnap = renderer.readRhythmParameterSnapshot();
    renderer.dispose();

    // Rhythm receives capo=4, melody stays at capo=0 (non-capo-shifted sounding pitch)
    assert.ok(Math.abs((rhySnap.get(GuitarParamId.Capo) ?? -1) - paramPlainToNormalized(GuitarParamId.Capo, 4)) < 1e-4);
    assert.ok(Math.abs((melSnap.get(GuitarParamId.Capo) ?? -1) - paramPlainToNormalized(GuitarParamId.Capo, 0)) < 1e-4);

    // C5 = 523.25 Hz must dominate over capo+4 shifted E5 = 659.25 Hz
    const energyC5 = goertzelMagnitude(mono, 48000, 523.25, 1024, 12000);
    const energyE5 = goertzelMagnitude(mono, 48000, 659.25, 1024, 12000);
    assert.ok(energyC5 > 0.01, `expected strong C5 fundamental, got ${energyC5}`);
    assert.ok(energyC5 > energyE5 * 3, `melody must not shift with capo (C5=${energyC5}, E5=${energyE5})`);
  });

  it('propagates TuningPreset, Capo, and custom-tuning sympathetic isolation to the physical WASM engine and PCM pitch', () => {
    const renderOpenString6 = (dsl: string) => {
      const model = buildPreviewModel(dsl, { locale: 'en' });
      assert.strictEqual(model.playback.available, true);
      const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024, {
        tuning: model.playback.tuning,
        capo: model.playback.capo
      });
      const snapshot = renderer.readRhythmParameterSnapshot();
      renderer.startStream(0);
      for (const ev of model.playback.events) {
        if (ev.kind === 'rhythmAttack') renderer.scheduleEvent(ev, ev.timeSeconds, 1, 120);
      }
      const mono = new Float32Array(1024 * 24);
      for (let c = 0; c < 24; c++) {
        const chunk = renderer.renderNextChunk();
        for (let i = 0; i < chunk.left.length; i++) mono[c * 1024 + i] = 0.5 * (chunk.left[i]! + chunk.right[i]!);
      }
      renderer.dispose();
      return { mono, snapshot, model };
    };

    const std = renderOpenString6('bpm: 120\nchord Em = 022000\n| Em | 1.s6 |\n');
    const dropD = renderOpenString6('bpm: 120\ntuning: Drop D\nchord D5 = 00023x\n| D5 | 1.s6 |\n');
    const capo2 = renderOpenString6('bpm: 120\ncapo: 2\nchord Em = 022000\n| Em | 1.s6 |\n');
    const customEb = renderOpenString6('bpm: 120\ntuning: Eb2 Ab2 Db3 Gb3 Bb3 Eb4\nchord Em = 022000\n| Em | 1.s6 |\n');

    // Verify ABI parameter snapshot reflects exact TuningPreset, Capo, and SympatheticLevel
    assert.ok(Math.abs((std.snapshot.get(GuitarParamId.TuningPreset) ?? -1) - paramPlainToNormalized(GuitarParamId.TuningPreset, GuitarPhysTuningPreset.Standard)) < 1e-4);
    assert.ok(Math.abs((dropD.snapshot.get(GuitarParamId.TuningPreset) ?? -1) - paramPlainToNormalized(GuitarParamId.TuningPreset, GuitarPhysTuningPreset.DropD)) < 1e-4);
    assert.ok(Math.abs((capo2.snapshot.get(GuitarParamId.Capo) ?? -1) - paramPlainToNormalized(GuitarParamId.Capo, 2)) < 1e-4);
    assert.ok((dropD.snapshot.get(GuitarParamId.SympatheticLevel) ?? 0) > 0.3, 'preset tuning keeps sympathetic resonance active');
    assert.ok((customEb.snapshot.get(GuitarParamId.SympatheticLevel) ?? 1) < 1e-4, 'custom non-preset tuning disables sympathetic resonance so unplucked strings do not resonate in Standard');

    // Verify actual PCM fundamental energy matches E2 (82.4 Hz), D2 (73.4 Hz), F#2 (92.5 Hz), Eb2 (77.8 Hz)
    const eStd = goertzelMagnitude(std.mono, 48000, 82.41, 1024, 18000);
    const dStd = goertzelMagnitude(std.mono, 48000, 73.42, 1024, 18000);
    assert.ok(eStd > dStd * 2.5, `Standard s6 should resonate at E2 (${eStd}) over D2 (${dStd})`);

    const dDropD = goertzelMagnitude(dropD.mono, 48000, 73.42, 1024, 18000);
    const eDropD = goertzelMagnitude(dropD.mono, 48000, 82.41, 1024, 18000);
    assert.ok(dDropD > eDropD * 2.5, `Drop D s6 should resonate at D2 (${dDropD}) over E2 (${eDropD})`);

    const fsCapo2 = goertzelMagnitude(capo2.mono, 48000, 92.50, 1024, 18000);
    const eCapo2 = goertzelMagnitude(capo2.mono, 48000, 82.41, 1024, 18000);
    assert.ok(fsCapo2 > eCapo2 * 2.5, `Capo 2 s6 should resonate at F#2 (${fsCapo2}) over E2 (${eCapo2})`);

    const ebCustom = goertzelMagnitude(customEb.mono, 48000, 77.78, 1024, 18000);
    const eCustom = goertzelMagnitude(customEb.mono, 48000, 82.41, 1024, 18000);
    assert.ok(ebCustom > eCustom * 2.5, `Custom Eb tuning s6 should sound at Eb2 (${ebCustom}) over E2 (${eCustom})`);
  });

  it('renders standalone brush (.b/.g) and single-string (.s5) PCM while leaving muted strings silent', () => {
    const brushModel = buildPreviewModel('bpm: 120\n| C | 4.b r4 r2 |\n', { locale: 'en' });
    const brushRenderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024);
    brushRenderer.startStream(0);
    for (const ev of brushModel.playback.events) {
      if (ev.kind === 'rhythmBrush') brushRenderer.scheduleEvent(ev, ev.timeSeconds, 1, 120);
    }
    let brushPeak = 0;
    for (let c = 0; c < 4; c++) {
      const ch = brushRenderer.renderNextChunk();
      brushPeak = Math.max(brushPeak, peak(ch.left, ch.right));
    }
    brushRenderer.dispose();
    assert.ok(brushPeak > 0.01, `expected audible brush transient, got peak=${brushPeak}`);

    // Muted 6th string on C (x32010) must stay silent when attacked with .s6
    const mutedModel = buildPreviewModel('bpm: 120\nchord C = x32010\n| C | 4.s6 r4 r2 |\n', { locale: 'en' });
    const mutedRenderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024);
    mutedRenderer.startStream(0);
    for (const ev of mutedModel.playback.events) {
      if (ev.kind === 'rhythmAttack') mutedRenderer.scheduleEvent(ev, ev.timeSeconds, 1, 120);
    }
    let mutedPeak = 0;
    for (let c = 0; c < 4; c++) {
      const ch = mutedRenderer.renderNextChunk();
      mutedPeak = Math.max(mutedPeak, peak(ch.left, ch.right));
    }
    mutedRenderer.dispose();
    assert.strictEqual(mutedPeak, 0, 'muted string .s6 on C (x32010) must not fall back to full chord');
  });

  it('keeps exact sample timing across 25ms ticks, chunk boundaries, and horizon edges (no 1-chunk drift)', async () => {
    // Score with attacks at 0.000s, 0.145s (right past old 0.140s horizon!), 0.250s, and a metronome at 0.0s & 0.5s
    const dsl = [
      'bpm: 120',
      'time: 4/4',
      '| C | r8 r8 8.s5 r8 r8 8.s5 r4 |',
      'mel: | r4 r8 c5/8 r4 g4/4 |'
    ].join('\n');
    // Note onsets:
    // - 0.500s (beat 1.0): C 8.s5
    // - 0.750s (beat 1.5): mel c5/8
    // - 1.250s (beat 2.5): C 8.s5
    // - 1.500s (beat 3.0): mel g4/4
    // Also place a custom event directly at 0.145s (classic old-horizon boundary!) via PreviewPlaybackController
    const baseModel = buildPreviewModel('bpm: 120\n| C | 1.s5 |\n', { locale: 'en' });
    const s5Template = baseModel.playback.events.find(e => e.kind === 'rhythmAttack')!;
    const data = {
      ...baseModel.playback,
      durationSeconds: 1.0,
      events: [
        { ...s5Template, timeSeconds: 0.145, durationSeconds: 0.08 },
        { ...s5Template, timeSeconds: 0.420, durationSeconds: 0.08 },
        {
          kind: 'metronome' as const,
          accent: true,
          occurrenceIndex: 0,
          measureIndex: 0,
          beatInMeasure: { n: 0, d: 1 },
          absoluteBeat: { n: 0, d: 1 },
          timeSeconds: 0.145,
          durationBeats: { n: 1, d: 4 },
          durationSeconds: 0.03,
          midiNotes: []
        }
      ]
    };

    const ctx = new SteppedFakeAudioContext();
    await withSteppedWindow(ctx, async tick => {
      const controller = new PreviewPlaybackController(data, () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      controller.setMetronomeEnabled(true);
      await controller.play();
      // Step clock in exact 25 ms increments across the 1.0s score
      for (let step = 1; step <= 40; step++) {
        ctx.currentTime = step * 0.025;
        tick();
      }
      controller.stop();
      controller.dispose();
    });

    const stitched = ctx.stitchMono(1.0);
    const anchor = 0.025;
    // Event 1 nominal = 0.025 + 0.145 = 0.170s (sample 8160)
    // Event 2 nominal = 0.025 + 0.420 = 0.445s (sample 21360)
    const pre1Peak = rms(stitched.subarray(0, Math.floor((anchor + 0.140) * 48000)));
    assert.ok(pre1Peak < 1e-6, `expected silence before 0.170s onset, got rms=${pre1Peak}`);

    const onset1Sample = findFirstOnsetSample(stitched, Math.floor((anchor + 0.130) * 48000), Math.floor((anchor + 0.220) * 48000));
    const onset1Sec = onset1Sample / 48000;
    assert.ok(onset1Sample >= 0, 'first horizon-edge attack must sound');
    assert.ok(Math.abs(onset1Sec - (anchor + 0.145)) < 0.002,
      `horizon-edge onset drifted! expected ${(anchor + 0.145).toFixed(4)}s, got ${onset1Sec.toFixed(4)}s`);

    // Metronome click at 0.145s must align with PCM onset within 2 ms
    const metro = ctx.oscillators.find(osc => osc.frequency.value === 1000);
    assert.ok(metro && metro.startTime !== undefined);
    assert.ok(Math.abs(onset1Sec - metro!.startTime!) < 0.002,
      `PCM onset (${onset1Sec.toFixed(4)}s) drifted from metronome (${metro!.startTime!.toFixed(4)}s)`);

    const onset2Sample = findFirstOnsetSample(stitched, Math.floor((anchor + 0.410) * 48000), Math.floor((anchor + 0.500) * 48000));
    const onset2Sec = onset2Sample / 48000;
    assert.ok(onset2Sample >= 0, 'second attack must sound');
    // The amplitude threshold includes the physical attack envelope, which can take a few ms.
    // A whole 1024-frame chunk at 48 kHz would still exceed this bound by a wide margin.
    assert.ok(Math.abs(onset2Sec - (anchor + 0.420)) < 0.003,
      `second chunk-boundary onset drifted! expected ${(anchor + 0.420).toFixed(4)}s, got ${onset2Sec.toFixed(4)}s`);
    void dsl;
  });

  it('hard-cuts waveguide/body tails at Practice Loop B across multiple wraps and speeds (25%/100%/200%) with tie restarts', async function () {
    this.timeout(10000);
    // Bar 1 (0.0..1.0s @ 240 BPM): beat 0 = rest (0.0..0.25s), beats 1..4 = loud ringing C let-ring chord + melody
    const dsl = [
      'bpm: 240',
      'time: 4/4',
      '| C | r4 4.d.lr 4.d.lr 4.d.lr |',
      'mel: | r/4 c5/2 g5/4 |'
    ].join('\n');
    const model = buildPreviewModel(dsl, { locale: 'en' });

    for (const speed of [0.25, 1.0, 2.0]) {
      const ctx = new SteppedFakeAudioContext();
      const loopSpanAudio = 1.0 / speed;
      await withSteppedWindow(ctx, async tick => {
        const controller = new PreviewPlaybackController(model.playback, () => {});
        await controller.applyLeaseStateAndWait(1, null, []);
        assert.strictEqual(controller.setPracticeLoopRange(0, 1.0), true);
        controller.setSpeed(speed);
        await controller.play();
        const totalSteps = Math.ceil((loopSpanAudio * 2.4) / 0.025);
        for (let step = 1; step <= totalSteps; step++) {
          ctx.currentTime = step * 0.025;
          tick();
        }
        controller.stop();
        controller.dispose();
      });

      const stitched = ctx.stitchMono(loopSpanAudio * 2.5);
      const anchor = 0.025;
      // Iteration 1 sounding window: [anchor + 0.3/speed, anchor + 0.95/speed]
      const iter1Start = Math.floor((anchor + 0.3 / speed) * 48000);
      const iter1End = Math.floor((anchor + 0.95 / speed) * 48000);
      const iter1Energy = rms(stitched.subarray(iter1Start, iter1End));
      assert.ok(iter1Energy > 0.02, `speed=${speed}: expected strong ringing audio before Loop B, got ${iter1Energy}`);

      // Iteration 2 rest window right after Loop B wrap: [anchor + 1.0/speed + 2ms, anchor + 1.22/speed]
      const iter2RestStart = Math.floor((anchor + 1.0 / speed + 0.002) * 48000);
      const iter2RestEnd = Math.floor((anchor + 1.22 / speed) * 48000);
      let leakedPeak = 0;
      for (let i = iter2RestStart; i < iter2RestEnd; i++) {
        leakedPeak = Math.max(leakedPeak, Math.abs(stitched[i]!));
      }
      assert.ok(leakedPeak < 1e-5,
        `speed=${speed}: Loop B must hard-cut previous waveguide/body tail before Loop A rest, got leakedPeak=${leakedPeak}`);

      // Iteration 2 sounding window after the rest must sound again cleanly
      const iter2SoundStart = Math.floor((anchor + 1.3 / speed) * 48000);
      const iter2SoundEnd = Math.floor((anchor + 1.9 / speed) * 48000);
      if (iter2SoundEnd < stitched.length) {
        const iter2Energy = rms(stitched.subarray(iter2SoundStart, iter2SoundEnd));
        assert.ok(iter2Energy > 0.02, `speed=${speed}: expected Loop iteration 2 to sound cleanly, got ${iter2Energy}`);
      }
    }

    // Tie-restart loop starting at bar 2 continuation (1.0..2.0s @ 240 BPM)
    const tiedDsl = [
      'bpm: 240',
      '| G | 4.d 4.d 4.d 4.d.t |',
      '| G | 4 4.d 4.d 4.d |'
    ].join('\n');
    const tiedModel = buildPreviewModel(tiedDsl, { locale: 'en' });
    const tiedCtx = new SteppedFakeAudioContext();
    await withSteppedWindow(tiedCtx, async tick => {
      const controller = new PreviewPlaybackController(tiedModel.playback, () => {});
      await controller.applyLeaseStateAndWait(1, null, []);
      assert.strictEqual(controller.setPracticeLoopRange(1.0, 2.0), true);
      await controller.play();
      for (let step = 1; step <= 60; step++) {
        tiedCtx.currentTime = step * 0.025;
        tick();
      }
      controller.stop();
      controller.dispose();
    });
    const tiedStitched = tiedCtx.stitchMono(2.6);
    // Iteration 1 restart at 0.025s and Iteration 2 restart at 1.025s must both produce immediate attacks
    const restart1 = findFirstOnsetSample(tiedStitched, Math.floor(0.020 * 48000), Math.floor(0.080 * 48000));
    const restart2 = findFirstOnsetSample(tiedStitched, Math.floor(1.020 * 48000), Math.floor(1.080 * 48000));
    assert.ok(restart1 >= 0, 'tie continuation must reattack at initial Loop A start');
    assert.ok(restart2 >= 0, 'tie continuation must reattack on Loop B -> A wrap');
  });

  it('applies .m rhythm mute exclusively to rhythm chords without silencing simultaneous melody', () => {
    const score = parseGuitarDsl([
      'bpm: 120',
      'time: 4/4',
      '| C | 4.d 8.m 8 r2 |',
      'mel: | c5/1 |'
    ].join('\n'));
    const timeline = buildPlaybackTimeline(score);
    assert.strictEqual(timeline.ok, true);
    if (!timeline.ok) return;

    const renderWithMelody = (includeMelody: boolean): number => {
      const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024);
      renderer.startStream(0);
      for (const ev of timeline.timeline.events) {
        if (ev.kind === 'metronome' || ev.kind === 'rest') continue;
        if (ev.kind === 'pitched' && ev.source === 'melody' && !includeMelody) continue;
        if (ev.kind === 'rhythmAttack' && ev.timeSeconds > 0.1) continue;
        renderer.scheduleEvent({
          ...ev,
          midiNotes: playbackEventMidiNotes(ev, 0, score.chordDefinitions, score.tuning),
          guitarNotes: playbackEventGuitarNotes(ev, 0, score.chordDefinitions, score.tuning)
        }, ev.timeSeconds, 1, 120);
      }
      let tailEnergy = 0;
      for (let c = 0; c < 40; c++) {
        const chunk = renderer.renderNextChunk();
        if (chunk.startAudioTime >= 0.62 && chunk.startAudioTime <= 0.85) {
          tailEnergy += rms(chunk.left) + rms(chunk.right);
        }
      }
      renderer.dispose();
      return tailEnergy;
    };

    const rhythmOnlyAfterMute = renderWithMelody(false);
    const duoAfterMute = renderWithMelody(true);
    assert.ok(rhythmOnlyAfterMute < 0.08, `expected muted rhythm to decay quickly, got ${rhythmOnlyAfterMute}`);
    assert.ok(duoAfterMute > rhythmOnlyAfterMute * 3 + 0.1,
      `expected melody to keep ringing after rhythm .m mute (rhythm=${rhythmOnlyAfterMute}, duo=${duoAfterMute})`);
  });

  it('preserves .b/.g brushes, .m mutes, .sN stringAttack, releaseTail, tuning, and capo across audition modes and brush-only scores', () => {
    const richDsl = [
      'bpm: 120',
      'time: 4/4',
      'tuning: Drop D',
      'capo: 2',
      'chord D5 = 00023x',
      '| D5 | 8.s6 8.b 8.m 8.d 2.d |',
      'mel: | a4/1 |'
    ].join('\n');

    for (const mode of ['bars', 'melody', 'song'] as const) {
      const audition = buildProgressionAuditionPlaybackData(richDsl, { startMeasure: 0, bars: 1, mode, locale: 'en' });
      assert.strictEqual(audition.ok, true, `mode=${mode} must succeed`);
      if (!audition.ok) continue;
      assert.strictEqual(audition.data.capo, 2);
      assert.strictEqual(audition.data.tuning?.preset, 'Drop D');
      assert.ok(audition.data.events.some(e => e.kind === 'rhythmBrush'), `mode=${mode} must preserve rhythmBrush`);
      assert.ok(audition.data.events.some(e => e.kind === 'rhythmMute'), `mode=${mode} must preserve rhythmMute`);
      const single = audition.data.events.find(e => e.kind === 'rhythmAttack' && e.stringAttack === 6);
      assert.ok(single, `mode=${mode} must preserve stringAttack=.s6`);
      assert.ok((single!.releaseTailSeconds ?? 0) > 0, `mode=${mode} must preserve releaseTailSeconds`);
    }

    // Brush-only score must be playable (used by Learning Center & Inspector song audition)
    const brushOnly = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.b 4.b 4.b 4.b |\n', {
      startMeasure: 0, bars: 1, mode: 'song', locale: 'en'
    });
    assert.strictEqual(brushOnly.ok, true, 'brush-only score must be playable');
    if (brushOnly.ok) {
      assert.strictEqual(brushOnly.data.events.filter(e => e.kind === 'rhythmBrush').length, 4);
    }

    // Mute-only score has control events only and must remain audioUnavailable
    const muteOnly = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.m r4 r2 |\n', {
      startMeasure: 0, bars: 1, mode: 'song', locale: 'en'
    });
    assert.strictEqual(muteOnly.ok, false, 'mute-only score with no audible attacks/brushes must be audioUnavailable');

    // Audition PCM with melody + chord + .m mute keeps melody ringing while damping rhythm
    const auditionMute = buildProgressionAuditionPlaybackData([
      'bpm: 120',
      '| C | 4.d 8.m r8 r2 |',
      'mel: | c5/1 |'
    ].join('\n'), { startMeasure: 0, bars: 1, mode: 'melody', locale: 'en' });
    assert.strictEqual(auditionMute.ok, true);
    if (auditionMute.ok) {
      const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 1024);
      renderer.startStream(0);
      for (const ev of auditionMute.data.events) renderer.scheduleEvent(ev, ev.timeSeconds, 1, ev.tempoBpm ?? 120);
      let postMuteEnergy = 0;
      for (let c = 0; c < 40; c++) {
        const ch = renderer.renderNextChunk();
        if (ch.startAudioTime >= 0.65 && ch.startAudioTime <= 0.85) postMuteEnergy += rms(ch.left) + rms(ch.right);
      }
      renderer.dispose();
      assert.ok(postMuteEnergy > 0.1, `melody must keep ringing after audition .m mute, got ${postMuteEnergy}`);
    }
  });

  it('confirms node stop and disconnect through AuditionStopCoordinator before ACK even when AudioContext.currentTime freezes', async function () {
    this.timeout(10000);
    const ctx = new SteppedFakeAudioContext();
    const masterGain = ctx.createGain();
    const player = new GuitarPhysAuditionPlayer();
    const stopCoordinator = new AuditionStopCoordinator(player);
    const audition = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.d r4 r2 |\n', {
      startMeasure: 0, bars: 1, mode: 'chord', locale: 'en'
    });
    assert.strictEqual(audition.ok, true);
    if (!audition.ok) return;

    const events: string[] = [];
    let leaseSeq = 0;
    const port: ProgressionAudioLeasePort = {
      hasPreview: () => true,
      async lockPreview(leaseId) { events.push(`lock:${leaseId}`); return true; },
      unlockPreview(leaseId) { events.push(`unlock:${leaseId}`); },
      async startInspector(message: ProgressionAudioStartMessage) {
        events.push(`start:${message.leaseId}`);
        return true;
      },
      async stopInspector(leaseId, requestId) {
        events.push(`stop:${leaseId}:${requestId}`);
        return true;
      },
      reportStartError() {}
    };
    const leaseCoordinator = new ProgressionAudioLeaseCoordinator(port, 500, () => `lease-natural-${++leaseSeq}`);
    const started1 = leaseCoordinator.start({
      requestId: 'req-natural-1',
      generation: 1,
      sessionUri: 'file:///audition.guitardsl',
      sessionVersion: 1,
      sessionGeneration: 1,
      candidateId: 'cand-1',
      side: 'A',
      mode: 'chord',
      speed: 100
    }, audition.data, () => true, 'unavailable');
    leaseCoordinator.acknowledgePreviewStopped('lease-natural-1');
    await new Promise<void>(resolve => setImmediate(resolve));
    leaseCoordinator.acknowledge({ command: 'progressionAudioStarted', leaseId: 'lease-natural-1', requestId: 'req-natural-1' });
    assert.strictEqual(await started1, true);

    let ackCount = 0;
    let allRun1NodesDisconnectedAtAck = false;
    let stopPromise: Promise<boolean> | undefined;
    let run1Sources: SteppedFakeBufferSource[] = [];

    await new Promise<void>(resolve => {
      player.start(
        ctx as unknown as AudioContext,
        masterGain,
        wasmModule,
        audition.data.events,
        0.08,
        1,
        () => {
          run1Sources = [...ctx.sources];
          for (const src of run1Sources) src.strictSingleStop = true;
          // Natural completion triggers the real shared AuditionStopCoordinator (35ms fade window).
          stopPromise = stopCoordinator.stop({
            leaseId: 'lease-natural-1',
            requestId: 'req-natural-1',
            context: ctx as unknown as AudioContext,
            fadeSeconds: 0.02,
            onSilenced: (ackedLeaseId, ackedRequestId) => {
              ackCount++;
              // At the exact moment ACK fires, EVERY old-run source & gain MUST already be disconnected.
              allRun1NodesDisconnectedAtAck = run1Sources.length > 0
                && run1Sources.every(src => !src.connected && src.disconnectCalls >= 1
                  && Boolean(src.gainNode) && !src.gainNode!.connected && src.gainNode!.disconnectCalls >= 1);
              leaseCoordinator.acknowledge({
                command: 'progressionAudioStopped',
                leaseId: ackedLeaseId,
                requestId: ackedRequestId
              });
            }
          });
          resolve();
        },
        { tuning: audition.data.tuning, capo: audition.data.capo },
        AuditionStopCoordinator.runKey('lease-natural-1', 'req-natural-1')
      );
      // Freeze AudioContext.currentTime at 0.08s so onended never fires on its own while wall-clock advances.
      ctx.currentTime = 0.08;
    });

    assert.ok(run1Sources.length > 0, 'run 1 must schedule audio chunks');
    // At wall-clock +10ms (still inside 35ms fade window with frozen audio clock):
    // chunks remain connected, ACK has NOT fired, and the lease is STILL locked!
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    assert.strictEqual(ackCount, 0, 'ACK must not fire while fade-out is still pending');
    assert.strictEqual(leaseCoordinator.activeLeaseId, 'lease-natural-1', 'lease must stay locked before silence confirmation');
    assert.ok(!events.includes('unlock:lease-natural-1'), 'Preview must not unlock before silence confirmation');
    assert.ok(run1Sources.some(src => src.connected), 'fading chunks stay tracked until teardown');

    // Wait for the real 35ms timer to expire with ctx.currentTime STILL frozen at 0.08s
    assert.strictEqual(await stopPromise, true);
    assert.strictEqual(ctx.currentTime, 0.08, 'AudioContext.currentTime remained frozen throughout');
    assert.strictEqual(ackCount, 1);
    assert.strictEqual(allRun1NodesDisconnectedAtAck, true,
      'every old-run source and gain node must be disconnected BEFORE progressionAudioStopped ACK');
    assert.strictEqual(leaseCoordinator.activeLeaseId, undefined, 'lease releases after confirmed disconnect ACK');
    assert.ok(events.includes('unlock:lease-natural-1'), 'Preview unlocks after confirmed disconnect ACK');

    // Start Run 2 on the same AudioContext and verify ZERO Run 1 nodes remain connected (no audio mixing).
    const started2 = leaseCoordinator.start({
      requestId: 'req-natural-2',
      generation: 2,
      sessionUri: 'file:///audition.guitardsl',
      sessionVersion: 1,
      sessionGeneration: 1,
      candidateId: 'cand-2',
      side: 'A',
      mode: 'chord',
      speed: 100
    }, audition.data, () => true, 'unavailable');
    leaseCoordinator.acknowledgePreviewStopped('lease-natural-2');
    await new Promise<void>(resolve => setImmediate(resolve));
    leaseCoordinator.acknowledge({ command: 'progressionAudioStarted', leaseId: 'lease-natural-2', requestId: 'req-natural-2' });
    assert.strictEqual(await started2, true);
    const run2StartIdx = ctx.sources.length;
    player.start(
      ctx as unknown as AudioContext,
      masterGain,
      wasmModule,
      audition.data.events,
      0.5,
      1,
      () => {},
      { tuning: audition.data.tuning, capo: audition.data.capo },
      AuditionStopCoordinator.runKey('lease-natural-2', 'req-natural-2')
    );
    const run2Sources = ctx.sources.slice(run2StartIdx);
    assert.ok(run2Sources.length > 0 && run2Sources.every(src => src.connected), 'run 2 chunks are connected');
    assert.ok(run1Sources.every(src => !src.connected && !src.gainNode!.connected),
      'zero run 1 nodes remain connected when run 2 plays on the same AudioContext');

    await stopCoordinator.stopAllImmediate(ctx as unknown as AudioContext);
    stopCoordinator.dispose();
    player.dispose(ctx as unknown as AudioContext);
  });

  it('escalates in-flight fade on duplicate Stop and pagehide within 5ms by disconnecting fading chunks before ACK', async function () {
    this.timeout(10000);
    const ctx = new SteppedFakeAudioContext();
    const masterGain = ctx.createGain();
    const player = new GuitarPhysAuditionPlayer();
    const stopCoordinator = new AuditionStopCoordinator(player);
    const audition = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.d 4.d 4.d 4.d |\n', {
      startMeasure: 0, bars: 1, mode: 'bars', locale: 'en'
    });
    assert.strictEqual(audition.ok, true);
    if (!audition.ok) return;

    const events: string[] = [];
    const port: ProgressionAudioLeasePort = {
      hasPreview: () => true,
      async lockPreview(leaseId) { events.push(`lock:${leaseId}`); return true; },
      unlockPreview(leaseId) { events.push(`unlock:${leaseId}`); },
      async startInspector(message: ProgressionAudioStartMessage) { events.push(`start:${message.leaseId}`); return true; },
      async stopInspector(leaseId, requestId) { events.push(`stop:${leaseId}:${requestId}`); return true; },
      reportStartError() {}
    };
    const leaseCoordinator = new ProgressionAudioLeaseCoordinator(port, 500, () => 'lease-pagehide-1');
    const started = leaseCoordinator.start({
      requestId: 'req-pagehide-1',
      generation: 1,
      sessionUri: 'file:///audition.guitardsl',
      sessionVersion: 1,
      sessionGeneration: 1,
      candidateId: 'cand-1',
      side: 'A',
      mode: 'bars',
      speed: 100
    }, audition.data, () => true, 'unavailable');
    leaseCoordinator.acknowledgePreviewStopped('lease-pagehide-1');
    await new Promise<void>(resolve => setImmediate(resolve));
    leaseCoordinator.acknowledge({ command: 'progressionAudioStarted', leaseId: 'lease-pagehide-1', requestId: 'req-pagehide-1' });
    assert.strictEqual(await started, true);

    const runKey = AuditionStopCoordinator.runKey('lease-pagehide-1', 'req-pagehide-1');
    player.start(
      ctx as unknown as AudioContext,
      masterGain,
      wasmModule,
      audition.data.events,
      1.0,
      1,
      () => {},
      { tuning: audition.data.tuning, capo: audition.data.capo },
      runKey
    );
    ctx.currentTime = 0.08;
    const sources = [...ctx.sources];
    assert.ok(sources.length > 0);
    // Simulate strict Web Audio AudioBufferSourceNode: second stop() throws InvalidStateError.
    for (const src of sources) src.strictSingleStop = true;

    let ackCount = 0;
    let allDisconnectedBeforeAck = false;
    const onSilenced = (ackedLeaseId: string, ackedRequestId: string): void => {
      ackCount++;
      allDisconnectedBeforeAck = sources.every(src =>
        !src.connected && src.disconnectCalls >= 1 && !src.gainNode!.connected && src.gainNode!.disconnectCalls >= 1
      );
      leaseCoordinator.acknowledge({
        command: 'progressionAudioStopped',
        leaseId: ackedLeaseId,
        requestId: ackedRequestId
      });
    };

    // T=0ms: Normal Stop initiates 20ms fade-out while keeping chunks tracked.
    const stop1 = stopCoordinator.stop({
      leaseId: 'lease-pagehide-1',
      requestId: 'req-pagehide-1',
      context: ctx as unknown as AudioContext,
      fadeSeconds: 0.02,
      onSilenced
    });
    assert.ok(player.activeChunkCount(runKey) > 0, 'fading chunks must stay tracked in activeChunks');
    assert.strictEqual(ackCount, 0);
    assert.strictEqual(leaseCoordinator.activeLeaseId, 'lease-pagehide-1');

    // T=5ms: Duplicate non-immediate Stop joins the SAME in-flight promise and does NOT ACK early.
    await new Promise<void>(resolve => setTimeout(resolve, 5));
    const stop2 = stopCoordinator.stop({
      leaseId: 'lease-pagehide-1',
      requestId: 'req-pagehide-1',
      context: ctx as unknown as AudioContext,
      fadeSeconds: 0.02,
      onSilenced
    });
    assert.strictEqual(stop2, stop1, 'duplicate stop must share the exact same completion promise');
    assert.strictEqual(ackCount, 0, 'duplicate stop during fade must not send premature ACK');
    assert.strictEqual(leaseCoordinator.activeLeaseId, 'lease-pagehide-1');

    // T=5ms: pagehide / unmount triggers immediate teardown of the ALREADY-fading chunks.
    const pagehideResult = await stopCoordinator.stopAllImmediate(ctx as unknown as AudioContext);
    assert.strictEqual(pagehideResult, true);
    assert.strictEqual(await stop1, true);
    assert.strictEqual(ackCount, 1, 'pagehide must emit exactly one ACK after disconnecting fading chunks');
    assert.strictEqual(allDisconnectedBeforeAck, true,
      'already-fading chunks (with cancelAt set) must be disconnected BEFORE pagehide ACK');
    assert.strictEqual(player.activeChunkCount(runKey), 0);
    assert.strictEqual(leaseCoordinator.activeLeaseId, undefined);
    assert.ok(events.includes('unlock:lease-pagehide-1'));

    // Ensure the cancelled 35ms timer never fires a second stale ACK.
    await new Promise<void>(resolve => setTimeout(resolve, 50));
    assert.strictEqual(ackCount, 1);

    stopCoordinator.dispose();
    player.dispose(ctx as unknown as AudioContext);
  });

  it('retains failed stop state across retries until silence is confirmed, never resumes tainted contexts, and guards mid-start failures', async function () {
    this.timeout(10000);
    const audition = buildProgressionAuditionPlaybackData('bpm: 120\n| C | 4.d 4.d |\n', {
      startMeasure: 0, bars: 1, mode: 'bars', locale: 'en'
    });
    assert.strictEqual(audition.ok, true);
    if (!audition.ok) return;

    const FakeCtor = SteppedFakeAudioContext as unknown as new () => AudioContext;

    // Case A: Retryable stop failure (1st fails -> 2nd fails -> 3rd disconnects & succeeds -> Run 2 starts cleanly).
    {
      const ctx = new SteppedFakeAudioContext();
      ctx.failSuspend = true;
      ctx.failClose = true;
      const masterGain = ctx.createGain();
      const player = new GuitarPhysAuditionPlayer();
      const stopCoordinator = new AuditionStopCoordinator(player);
      const events: string[] = [];
      let ackCount = 0;
      let leaseSeq = 0;
      let leaseCoordinator!: ProgressionAudioLeaseCoordinator;

      const hostStop = (leaseId: string, requestId: string): Promise<boolean> => stopCoordinator.stop({
        leaseId,
        requestId,
        context: ctx as unknown as AudioContext,
        fadeSeconds: 0.02,
        onSilenced: (ackedLeaseId, ackedRequestId) => {
          ackCount++;
          leaseCoordinator.acknowledge({
            command: 'progressionAudioStopped',
            leaseId: ackedLeaseId,
            requestId: ackedRequestId
          });
        }
      });

      const port: ProgressionAudioLeasePort = {
        hasPreview: () => true,
        async lockPreview(leaseId) { events.push(`lock:${leaseId}`); return true; },
        unlockPreview(leaseId) { events.push(`unlock:${leaseId}`); },
        async startInspector(message: ProgressionAudioStartMessage) { events.push(`start:${message.leaseId}`); return true; },
        async stopInspector(leaseId, requestId) {
          events.push(`stop:${leaseId}:${requestId}`);
          void hostStop(leaseId, requestId);
          return true;
        },
        reportStartError() {}
      };
      leaseCoordinator = new ProgressionAudioLeaseCoordinator(port, 80, () => `lease-fail-${++leaseSeq}`);
      const started = leaseCoordinator.start({
        requestId: 'req-fail-1',
        generation: 1,
        sessionUri: 'file:///audition.guitardsl',
        sessionVersion: 1,
        sessionGeneration: 1,
        candidateId: 'cand-1',
        side: 'A',
        mode: 'bars',
        speed: 100
      }, audition.data, () => true, 'unavailable');
      leaseCoordinator.acknowledgePreviewStopped('lease-fail-1');
      await new Promise<void>(resolve => setImmediate(resolve));
      leaseCoordinator.acknowledge({ command: 'progressionAudioStarted', leaseId: 'lease-fail-1', requestId: 'req-fail-1' });
      assert.strictEqual(await started, true);

      const runKey = AuditionStopCoordinator.runKey('lease-fail-1', 'req-fail-1');
      stopCoordinator.registerActiveRun('lease-fail-1', 'req-fail-1', ctx as unknown as AudioContext);
      player.start(ctx as unknown as AudioContext, masterGain, wasmModule, audition.data.events, 1.0, 1, () => {}, undefined, runKey);
      const run1Sources = [...ctx.sources];
      assert.ok(run1Sources.length > 0);
      for (const src of run1Sources) src.failDisconnect = true;

      // Attempt #1 via real ProgressionAudioLeaseCoordinator.stop() (fails after 35ms fade -> times out at 80ms):
      assert.strictEqual(await leaseCoordinator.stop(), false);
      assert.strictEqual(ackCount, 0, 'Attempt #1 failure must emit 0 ACKs');
      assert.strictEqual(leaseCoordinator.activeLeaseId, 'lease-fail-1', 'lease stays locked after Attempt #1');
      assert.ok(!events.includes('unlock:lease-fail-1'));
      assert.strictEqual(stopCoordinator.isTrackedRun('lease-fail-1', 'req-fail-1'), true,
        'failed run must stay tracked for retry');

      // While Run 1 is unconfirmed, neither context reuse nor player.start() may proceed:
      assert.strictEqual(
        ensureReusableAuditionContext(ctx as unknown as AudioContext, masterGain, FakeCtor, player, stopCoordinator).ok,
        false,
        'ensureReusableAuditionContext must fail closed while Run 1 silence is unconfirmed'
      );
      assert.throws(() => {
        player.start(ctx as unknown as AudioContext, masterGain, wasmModule, audition.data.events, 0.5, 1, () => {}, undefined, 'lease-bad:req-bad');
      }, /unconfirmed|reusable|tainted|closed/i, 'player.start must refuse while prior run is unconfirmed');

      // Attempt #2 for the SAME (lease-fail-1, req-fail-1) while failure persists: must NOT hit unknown-run ACK!
      assert.strictEqual(await leaseCoordinator.stop(), false);
      assert.strictEqual(ackCount, 0, 'Attempt #2 retry while still failing must emit 0 ACKs');
      assert.strictEqual(leaseCoordinator.activeLeaseId, 'lease-fail-1', 'lease stays locked after Attempt #2');
      assert.ok(!events.includes('unlock:lease-fail-1'));

      // Now disconnect recovers -> Attempt #3 for the SAME (lease-fail-1, req-fail-1) succeeds and unlocks!
      for (const src of run1Sources) src.failDisconnect = false;
      assert.strictEqual(await leaseCoordinator.stop(), true);
      assert.strictEqual(ackCount, 1, 'Attempt #3 recovery must emit exactly 1 ACK');
      assert.strictEqual(leaseCoordinator.activeLeaseId, undefined, 'lease releases once silence is confirmed');
      assert.ok(events.includes('unlock:lease-fail-1'));
      assert.ok(run1Sources.every(src => !src.connected && !src.gainNode!.connected));

      // Run 2 starts cleanly on the now-clean context with ZERO Run 1 nodes connected.
      const ensured = ensureReusableAuditionContext(ctx as unknown as AudioContext, masterGain, FakeCtor, player, stopCoordinator);
      assert.strictEqual(ensured.ok, true);
      assert.strictEqual(ensured.context, ctx as unknown as AudioContext);
      const run2StartIdx = ctx.sources.length;
      stopCoordinator.registerActiveRun('lease-fail-2', 'req-fail-2', ctx as unknown as AudioContext);
      player.start(ctx as unknown as AudioContext, masterGain, wasmModule, audition.data.events, 0.5, 1, () => {}, undefined, 'lease-fail-2:req-fail-2');
      assert.ok(ctx.sources.slice(run2StartIdx).every(src => src.connected));
      assert.ok(run1Sources.every(src => !src.connected && !src.gainNode!.connected));

      await stopCoordinator.stopAllImmediate(ctx as unknown as AudioContext);
      stopCoordinator.dispose();
      player.dispose(ctx as unknown as AudioContext);
    }

    // Case B: Node disconnect & close fail, suspend succeeds -> ctx1 is TAINTED and MUST NEVER be resumed for Run 2.
    {
      const ctx1 = new SteppedFakeAudioContext();
      ctx1.failClose = true;
      ctx1.failSuspend = false;
      const gain1 = ctx1.createGain();
      const player = new GuitarPhysAuditionPlayer();
      const stopCoordinator = new AuditionStopCoordinator(player);

      const run1Key = AuditionStopCoordinator.runKey('lease-taint-1', 'req-taint-1');
      stopCoordinator.registerActiveRun('lease-taint-1', 'req-taint-1', ctx1 as unknown as AudioContext);
      player.start(ctx1 as unknown as AudioContext, gain1, wasmModule, audition.data.events, 1.0, 1, () => {}, undefined, run1Key);
      const run1Sources = [...ctx1.sources];
      for (const src of run1Sources) src.failDisconnect = true;

      let ackCount = 0;
      const stopped = await stopCoordinator.stop({
        leaseId: 'lease-taint-1',
        requestId: 'req-taint-1',
        context: ctx1 as unknown as AudioContext,
        immediate: true,
        onSilenced: () => { ackCount++; }
      });
      assert.strictEqual(stopped, true);
      assert.strictEqual(ackCount, 1);
      assert.strictEqual(ctx1.state, 'suspended', 'fallback suspended ctx1 after close failed');
      assert.strictEqual(player.isContextReusable(ctx1 as unknown as AudioContext), false,
        'suspended context with un-disconnected chunks must be marked tainted/non-reusable');
      assert.throws(() => {
        player.start(ctx1 as unknown as AudioContext, gain1, wasmModule, audition.data.events, 0.5, 1, () => {}, undefined, 'lease-taint-bad:req');
      }, /closed or tainted/i, 'player.start must reject tainted AudioContext');

      // Next gesture MUST replace ctx1 with a brand-new AudioContext and NEVER call ctx1.resume().
      const ensured = ensureReusableAuditionContext(ctx1 as unknown as AudioContext, gain1, FakeCtor, player, stopCoordinator);
      assert.strictEqual(ensured.ok, true);
      assert.strictEqual(ensured.replaced, true);
      assert.notStrictEqual(ensured.context, ctx1 as unknown as AudioContext);
      const ctx2 = ensured.context as unknown as SteppedFakeAudioContext;
      await ctx2.resume();
      assert.strictEqual(ctx1.resumeCalls, 0, 'tainted ctx1 must NEVER be resumed');
      assert.strictEqual(ctx1.state, 'suspended', 'tainted ctx1 stays suspended');

      // Run 2 plays cleanly on ctx2 with zero Run 1 nodes on ctx2.
      stopCoordinator.registerActiveRun('lease-taint-2', 'req-taint-2', ctx2 as unknown as AudioContext);
      player.start(ctx2 as unknown as AudioContext, ensured.masterGain!, wasmModule, audition.data.events, 0.5, 1, () => {}, undefined, 'lease-taint-2:req-taint-2');
      assert.ok(ctx2.sources.length > 0 && ctx2.sources.every(src => src.connected));
      assert.strictEqual(ctx1.resumeCalls, 0);

      await stopCoordinator.stopAllImmediate(ctx2 as unknown as AudioContext);
      stopCoordinator.dispose();
      for (const src of run1Sources) src.failDisconnect = false;
      player.dispose(ctx2 as unknown as AudioContext);
    }

    // Case C: Node disconnect fails, async context.close() succeeds -> ACK waits for close(), next gesture replaces closed context.
    {
      const ctx = new SteppedFakeAudioContext();
      ctx.closeDelayMs = 20;
      const masterGain = ctx.createGain();
      const player = new GuitarPhysAuditionPlayer();
      const stopCoordinator = new AuditionStopCoordinator(player);
      const runKey = AuditionStopCoordinator.runKey('lease-close-1', 'req-close-1');
      stopCoordinator.registerActiveRun('lease-close-1', 'req-close-1', ctx as unknown as AudioContext);
      player.start(ctx as unknown as AudioContext, masterGain, wasmModule, audition.data.events, 1.0, 1, () => {}, undefined, runKey);
      for (const src of ctx.sources) src.failDisconnect = true;

      let stateAtAck: AudioContextState | undefined;
      let ackCount = 0;
      const stopPromise = stopCoordinator.stop({
        leaseId: 'lease-close-1',
        requestId: 'req-close-1',
        context: ctx as unknown as AudioContext,
        fadeSeconds: 0.02,
        onSilenced: () => {
          ackCount++;
          stateAtAck = ctx.state;
        }
      });
      await new Promise<void>(resolve => setTimeout(resolve, 5));
      const immediatePromise = stopCoordinator.stopAllImmediate(ctx as unknown as AudioContext, { closeContext: true });
      assert.strictEqual(ackCount, 0, 'ACK must wait for async context.close() fallback when disconnect failed');
      assert.strictEqual(await immediatePromise, true);
      assert.strictEqual(await stopPromise, true);
      assert.strictEqual(ackCount, 1);
      assert.strictEqual(stateAtAck, 'closed', 'ACK must fire only after AudioContext reaches closed state');

      // Closed context must be replaced by a new AudioContext on the next gesture (both Web and VS Code).
      const ensured = ensureReusableAuditionContext(ctx as unknown as AudioContext, masterGain, FakeCtor, player, stopCoordinator);
      assert.strictEqual(ensured.ok, true);
      assert.strictEqual(ensured.replaced, true);
      assert.notStrictEqual(ensured.context, ctx as unknown as AudioContext);
      assert.strictEqual(ctx.resumeCalls, 0);

      stopCoordinator.dispose();
      player.dispose(ctx as unknown as AudioContext);
    }

    // Case D: Mid-start failure after an audible chunk was already created routes through handleStartFailure()
    // and refuses progressionAudioFailed ACK until the created chunk is actually silenced.
    {
      const ctx = new SteppedFakeAudioContext();
      ctx.failSuspend = true;
      ctx.failClose = true;
      let createdSources = 0;
      const originalCreateBufferSource = ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource = () => {
        createdSources++;
        if (createdSources >= 2) throw new Error('Simulated mid-start failure on 2nd chunk');
        const src = originalCreateBufferSource();
        (src as unknown as SteppedFakeBufferSource).failDisconnect = true;
        return src;
      };
      const masterGain = ctx.createGain();
      const player = new GuitarPhysAuditionPlayer();
      const stopCoordinator = new AuditionStopCoordinator(player);

      const runKey = AuditionStopCoordinator.runKey('lease-midstart-1', 'req-midstart-1');
      stopCoordinator.registerActiveRun('lease-midstart-1', 'req-midstart-1', ctx as unknown as AudioContext);
      let startThrew = false;
      try {
        player.start(ctx as unknown as AudioContext, masterGain, wasmModule, audition.data.events, 1.0, 1, () => {}, undefined, runKey);
      } catch {
        startThrew = true;
      }
      assert.strictEqual(startThrew, true, '2nd chunk creation threw mid-start');
      assert.strictEqual(ctx.sources.length, 1, '1st audible chunk was already created before throwing');

      let failedAckCount = 0;
      let stoppedAckCount = 0;
      const startFailureSilenced = await stopCoordinator.handleStartFailure({
        leaseId: 'lease-midstart-1',
        requestId: 'req-midstart-1',
        context: ctx as unknown as AudioContext,
        onSilenced: () => { failedAckCount++; }
      });
      assert.strictEqual(startFailureSilenced, false);
      assert.strictEqual(failedAckCount, 0, 'mid-start failure must NOT emit progressionAudioFailed while 1st chunk is un-silenced');
      assert.strictEqual(stopCoordinator.isTrackedRun('lease-midstart-1', 'req-midstart-1'), true);

      // Retry Stop after disconnect recovers -> disconnects 1st chunk and emits Stop ACK once.
      ctx.sources[0]!.failDisconnect = false;
      const retryOk = await stopCoordinator.stop({
        leaseId: 'lease-midstart-1',
        requestId: 'req-midstart-1',
        context: ctx as unknown as AudioContext,
        onSilenced: () => { stoppedAckCount++; }
      });
      assert.strictEqual(retryOk, true);
      assert.strictEqual(failedAckCount, 0);
      assert.strictEqual(stoppedAckCount, 1);
      assert.strictEqual(ctx.sources[0]!.connected, false);

      stopCoordinator.dispose();
      player.dispose(ctx as unknown as AudioContext);
    }
  });
});
