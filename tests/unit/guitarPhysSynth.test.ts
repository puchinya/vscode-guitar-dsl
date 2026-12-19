import * as assert from 'assert';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { parseGuitarDsl } from '../../src/compiler';
import { buildPlaybackTimeline } from '../../src/playbackTimeline';
import { playbackEventGuitarNotes, playbackEventMidiNotes } from '../../src/playbackSynth';
import { buildPreviewModel, buildProgressionAuditionPlaybackData } from '../../packages/ui/src/previewHtml';
import { GuitarPhysDuoRenderer } from '../../packages/ui/src/vue/runtime/guitarPhysAudio';
import {
  GuitarArticulation,
  GuitarFactoryPreset,
  GuitarPhysInstance,
  GuitarPickDirection,
  loadGuitarPhysWasmModule,
  setGuitarPhysWasmBytes
} from '../../packages/ui/src/vue/runtime/guitarPhysWasm';

const WASM_PATH = path.resolve(__dirname, '../../media/ui/guitar-phys.wasm');
const EXPECTED_SHA256 = 'a54667bd7c266301f8d47a9b9dac09465352cb3871ad726e126c9dc68c18f1af';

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

describe('guitar-phys WASM acoustic guitar synthesis', () => {
  let wasmModule: WebAssembly.Module;

  before(async () => {
    const bytes = fs.readFileSync(WASM_PATH);
    assert.strictEqual(bytes.byteLength, 539771, 'pinned guitar-phys.wasm v0.0.1 byte length');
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

  it('synthesizes both chord strums and melody notes from a GuitarDSL score without clipping', () => {
    const dsl = [
      'bpm: 120',
      'time: 4/4',
      'capo: 2',
      '| C | 4.d 8.d 8.u 4.d.a 4.u.pm |',
      'mel: | e4/4 g4/4 a4/2 |'
    ].join('\n');
    const model = buildPreviewModel(dsl, { locale: 'en' });
    assert.strictEqual(model.playback.available, true);

    const chordEvent = model.playback.events.find(ev => ev.kind === 'rhythmAttack');
    assert.ok(chordEvent?.guitarNotes && chordEvent.guitarNotes.length >= 5, 'C chord resolves full physical voicing');
    // Capo 2 raises C chord (5th string fret 3 = C3=48) to D3=50
    const fifthString = chordEvent!.guitarNotes!.find(note => note.string === 5);
    assert.deepStrictEqual(fifthString, { string: 5, fret: 3, midi: 50 });

    const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 2048);
    renderer.startStream(0);
    for (const ev of model.playback.events) {
      if (ev.kind === 'metronome' || ev.kind === 'rest') continue;
      renderer.scheduleEvent(ev, ev.timeSeconds, 1, 120);
    }

    let maxPeak = 0;
    let totalRms = 0;
    for (let c = 0; c < 12; c++) {
      const chunk = renderer.renderNextChunk();
      assert.ok(chunk.left.every(Number.isFinite) && chunk.right.every(Number.isFinite));
      maxPeak = Math.max(maxPeak, peak(chunk.left, chunk.right));
      totalRms += rms(chunk.left) + rms(chunk.right);
    }
    renderer.dispose();
    assert.ok(maxPeak > 0.05 && maxPeak <= 0.96, `expected rich bounded duo output, got peak=${maxPeak}`);
    assert.ok(totalRms > 0.2, 'expected sustained acoustic energy across chunks');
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
      const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 2048);
      renderer.startStream(0);
      for (const ev of timeline.timeline.events) {
        if (ev.kind === 'metronome' || ev.kind === 'rest') continue;
        if (ev.kind === 'pitched' && ev.source === 'melody' && !includeMelody) continue;
        if (ev.kind === 'rhythmAttack' && ev.timeSeconds > 0.1) continue; // only first attack + mute
        renderer.scheduleEvent({
          ...ev,
          midiNotes: playbackEventMidiNotes(ev, 0, score.chordDefinitions, score.tuning),
          guitarNotes: playbackEventGuitarNotes(ev, 0, score.chordDefinitions, score.tuning)
        }, ev.timeSeconds, 1, 120);
      }
      // Measure energy around t = 0.65s..0.85s (well after .m at t = 0.50s)
      let tailEnergy = 0;
      for (let c = 0; c < 20; c++) {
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
    assert.ok(rhythmOnlyAfterMute < 0.04, `expected muted rhythm to decay quickly, got ${rhythmOnlyAfterMute}`);
    assert.ok(duoAfterMute > rhythmOnlyAfterMute * 3 + 0.05,
      `expected melody to keep ringing after rhythm .m mute (rhythm=${rhythmOnlyAfterMute}, duo=${duoAfterMute})`);
  });

  it('produces audible output for Inspector progression audition modes (chord, bars, melody, song)', () => {
    const dsl = [
      'bpm: 120',
      'time: 4/4',
      '| C | 4.d 4.d 4.u 4.d | G | 4.d 4.d 4.u 4.d |',
      'mel: | e4/4 g4/4 c5/2 | d5/4 b4/4 g4/2 |'
    ].join('\n');
    for (const mode of ['chord', 'bars', 'melody', 'song'] as const) {
      const audition = buildProgressionAuditionPlaybackData(dsl, { startMeasure: 0, bars: 1, mode, locale: 'en' });
      assert.strictEqual(audition.ok, true, `mode=${mode} must build audition data`);
      if (!audition.ok) continue;
      const renderer = new GuitarPhysDuoRenderer(wasmModule, 48000, 2048);
      renderer.startStream(0);
      for (const ev of audition.data.events) {
        renderer.scheduleEvent(ev, ev.timeSeconds, 1, ev.tempoBpm ?? 120);
      }
      let modePeak = 0;
      for (let c = 0; c < 6; c++) {
        const chunk = renderer.renderNextChunk();
        modePeak = Math.max(modePeak, peak(chunk.left, chunk.right));
      }
      renderer.dispose();
      assert.ok(modePeak > 0.02, `expected audible guitar-phys output in audition mode=${mode}, got peak=${modePeak}`);
    }
  });
});
