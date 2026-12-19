import type { GuitarNoteVoicing } from '@guitardsl/core/playbackSynth';
import {
  CC_DAMPER,
  CC_PICK_POSITION,
  GuitarArticulation,
  GuitarFactoryPreset,
  GuitarParamId,
  GuitarPhysInstance,
  GuitarPhysTuningPreset,
  GuitarPickDirection,
  resolveGuitarPhysTuningPreset,
  type GuitarParamSpec,
  type GuitarPhysRealtimeEvent
} from './guitarPhysWasm';

export interface GuitarPhysInstrumentConfig {
  readonly tuning?: {
    readonly preset?: string;
    readonly openMidi?: readonly number[];
  };
  readonly capo?: number;
}

export interface GuitarPhysEventInput {
  readonly kind: 'pitched' | 'rhythmAttack' | 'rhythmBrush' | 'rhythmMute' | 'rest' | 'metronome';
  readonly source?: 'melody' | 'inline' | 'rhythm';
  readonly timeSeconds: number;
  readonly durationSeconds: number;
  readonly midiNotes?: readonly number[];
  readonly guitarNotes?: readonly GuitarNoteVoicing[];
  readonly chord?: { readonly name: string; readonly label?: string };
  readonly chordName?: string;
  readonly stringAttack?: number;
  readonly direction?: 'down' | 'up';
  readonly accent?: boolean;
  readonly arpeggio?: boolean;
  readonly palmMute?: boolean;
  readonly letRing?: boolean;
  readonly staccato?: boolean;
  readonly fermata?: boolean;
  readonly vibrato?: boolean;
  readonly harmonic?: boolean;
  readonly releaseTailSeconds?: number;
  readonly tempoBpm?: number;
}

/**
 * Maximum lead time by which a scheduled attack can emit an earlier sub-event
 * (max `chordChangeLiftSec` = 48 ms, `CC_PICK_POSITION` = 3 ms, plus margin).
 * No PCM chunk ending at `T` may be rendered until all timeline events up to
 * `T + PRE_EVENT_LEAD_SECONDS` have been scheduled (or the timeline has ended).
 */
export const PRE_EVENT_LEAD_SECONDS = 0.055;

/** Default stereo PCM chunk length (1024 samples = 21.33 ms @ 48 kHz, exact multiple of 128-frame quantum). */
export const DEFAULT_GUITAR_CHUNK_FRAMES = 1024;

const RHYTHM_BASE_SYMPATHETIC_LEVEL = 0.40;

const RHYTHM_INITIAL_PARAMS: readonly GuitarParamSpec[] = [
  { id: GuitarParamId.PickPosition, plainValue: 0.24 },
  { id: GuitarParamId.PickHardness, plainValue: 0.48 },
  { id: GuitarParamId.PickNoise, plainValue: 0.14 },
  { id: GuitarParamId.SqueakLevel, plainValue: 0.08 },
  { id: GuitarParamId.SympatheticLevel, plainValue: RHYTHM_BASE_SYMPATHETIC_LEVEL },
  { id: GuitarParamId.BodyAirResonance, plainValue: 0.70 },
  { id: GuitarParamId.BodyBrightness, plainValue: 0.56 },
  { id: GuitarParamId.StereoWidth, plainValue: 0.56 }
];

const MELODY_INITIAL_PARAMS: readonly GuitarParamSpec[] = [
  { id: GuitarParamId.TuningPreset, plainValue: GuitarPhysTuningPreset.Standard },
  { id: GuitarParamId.Capo, plainValue: 0 },
  { id: GuitarParamId.FingerMix, plainValue: 0.44 },
  { id: GuitarParamId.PickPosition, plainValue: 0.19 },
  { id: GuitarParamId.PickHardness, plainValue: 0.56 },
  { id: GuitarParamId.PickNoise, plainValue: 0.20 },
  { id: GuitarParamId.SqueakLevel, plainValue: 0.08 },
  { id: GuitarParamId.SympatheticLevel, plainValue: 0.14 },
  { id: GuitarParamId.BodyAirResonance, plainValue: 0.72 },
  { id: GuitarParamId.BodyBrightness, plainValue: 0.64 },
  { id: GuitarParamId.VibratoRate, plainValue: 5.1 },
  { id: GuitarParamId.VibratoDepth, plainValue: 15.0 },
  { id: GuitarParamId.StereoWidth, plainValue: 0.52 }
];

const STANDARD_OPEN_MIDI_BY_STRING = [64, 59, 55, 50, 45, 40] as const; // String 1..6

/** Deterministic lightweight PRNG matching guitar-phys-core humanization. */
class DeterministicRng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  reset(seed: number): void {
    this.state = seed >>> 0;
  }
  nextBipolar(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    const unit = (this.state >>> 8) / 16777216;
    return unit * 2 - 1;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isBarreLike(voicing: readonly GuitarNoteVoicing[]): boolean {
  let fretted = 0;
  let open = 0;
  for (const note of voicing) {
    if (note.fret > 0) fretted++;
    else open++;
  }
  return fretted >= 4 && open === 0;
}

function chordChangeLiftSec(bpm: number, voicing: readonly GuitarNoteVoicing[]): number {
  const gap = 0.40;
  const effBpm = clamp(bpm, 45, 220);
  const tempoScale = clamp(110 / effBpm, 0.55, 1.55);
  const barreMult = isBarreLike(voicing) ? 1.30 : 1.0;
  return clamp((0.010 + 0.024 * gap) * tempoScale * barreMult, 0.008, 0.048);
}

interface PlannedStrumHit {
  readonly string?: number;
  readonly fret?: number;
  readonly midi: number;
  readonly voicingKey: number;
  readonly offsetSec: number;
  readonly velocity: number;
  readonly direction: GuitarPickDirection;
}

interface StrumPlan {
  readonly hits: PlannedStrumHit[];
  readonly pickPositionDelta: number;
}

function planGuitarStrum(
  notes: readonly GuitarNoteVoicing[],
  options: {
    down: boolean;
    velocity: number;
    bpm: number;
    durationSec: number;
    isArp: boolean;
    isFermata: boolean;
    isBrush: boolean;
  },
  rng: DeterministicRng
): StrumPlan {
  const ordered = options.down
    ? [...notes].sort((a, b) => b.string - a.string)
    : [...notes].sort((a, b) => a.string - b.string);

  const selected = !options.down && !options.isArp && !options.isFermata && !options.isBrush && ordered.length > 4
    ? ordered.slice(0, 4)
    : ordered;

  const count = selected.length;
  if (count === 0) return { hits: [], pickPositionDelta: 0 };

  const effVel = clamp(options.velocity, 0.16, 0.99);
  const effBpm = clamp(options.bpm, 45, 220);
  const humanize = 0.35;
  const curve = 0.25;
  const velSpeed = 0.60;

  let totalSweepSec: number;
  if (options.isBrush) {
    totalSweepSec = clamp(0.016 * (120 / effBpm), 0.010, 0.024);
  } else if (options.isFermata) {
    totalSweepSec = clamp(0.115 * clamp(100 / effBpm, 0.7, 1.35), 0.075, 0.16);
  } else if (options.isArp) {
    totalSweepSec = clamp(0.088 * clamp(108 / effBpm, 0.65, 1.4), 0.055, 0.13);
  } else {
    const baseSpan = options.down ? 0.028 : 0.021;
    const tempoScale = 1 + 0.70 * (clamp(115 / effBpm, 0.55, 1.55) - 1);
    const velScale = 1 + velSpeed * (0.72 - effVel) * 0.45;
    totalSweepSec = clamp(baseSpan * tempoScale * velScale, 0.010, 0.058);
  }
  if (options.durationSec > 0) {
    totalSweepSec = Math.min(totalSweepSec, Math.max(0.004, options.durationSec * 0.45));
  }

  const grooveJitter = rng.nextBipolar() * 0.0025 * humanize;
  const velPosShift = (0.68 - effVel) * 0.065 * velSpeed;
  const dirPosShift = options.down ? 0 : -0.014;
  const humanPosShift = rng.nextBipolar() * 0.024 * humanize;
  const pickPositionDelta = clamp(velPosShift + dirPosShift + humanPosShift, -0.06, 0.08);

  const denom = Math.max(1, count - 1);
  const hits: PlannedStrumHit[] = [];
  for (let step = 0; step < count; step++) {
    const note = selected[step]!;
    const u = count <= 1 ? 0 : step / denom;
    const tNorm = count <= 1 ? 0 : clamp(u + 0.34 * curve * u * (1 - u), 0, 1);
    const perStringJitter = rng.nextBipolar() * 0.0010 * humanize;
    const offsetSec = Math.max(0, grooveJitter + tNorm * totalSweepSec + perStringJitter);
    const strWeight = options.isArp
      ? 0.90 + 0.12 * u
      : options.down
        ? 1.02 - 0.12 * u
        : 0.98 - 0.24 * u;
    const velJitter = 1 + rng.nextBipolar() * 0.055 * humanize;
    const hitVel = clamp(effVel * strWeight * velJitter, 0.16, 0.99);
    hits.push({
      string: note.string,
      fret: note.fret,
      midi: note.midi,
      voicingKey: 6 - note.string,
      offsetSec,
      velocity: hitVel,
      direction: options.down ? GuitarPickDirection.Down : GuitarPickDirection.Up
    });
  }

  return { hits, pickPositionDelta };
}

function pickMelodyPosition(
  midi: number,
  prevFret: number,
  prevString: number,
  usedStrings: ReadonlySet<number>
): { string?: number; fret?: number } {
  let bestString: number | undefined;
  let bestFret = 0;
  let bestCost = Number.POSITIVE_INFINITY;

  const maxString = midi < 50 ? 6 : 4;
  for (let s = 1; s <= maxString; s++) {
    if (usedStrings.has(s)) continue;
    const open = STANDARD_OPEN_MIDI_BY_STRING[s - 1]!;
    const fret = Math.round(midi) - open;
    if (fret < 0 || fret > 17) continue;
    const targetCenter = midi >= 74 ? 7.0 : 3.5;
    const rangeCost = Math.abs(fret - targetCenter) * 0.48;
    const jumpCost = Math.abs(fret - prevFret) * 0.85;
    const stringCost = s === prevString ? 0.45 : 0;
    const openPenalty = fret === 0 && prevFret >= 5 ? 1.2 : 0;
    const bassPenalty = s === 4 ? 2.5 : s >= 5 ? 4.0 : 0;
    const cost = rangeCost + jumpCost + stringCost + openPenalty + bassPenalty;
    if (cost < bestCost) {
      bestCost = cost;
      bestString = s;
      bestFret = fret;
    }
  }

  if (bestString === undefined) {
    const highFret = Math.round(midi) - STANDARD_OPEN_MIDI_BY_STRING[0];
    if (highFret >= 0 && highFret <= 22 && !usedStrings.has(1)) {
      return { string: 1, fret: highFret };
    }
    return {};
  }
  return { string: bestString, fret: bestFret };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface QueuedEvent {
  readonly sampleIndex: number;
  readonly epoch: number;
  readonly event: DistributiveOmit<GuitarPhysRealtimeEvent, 'sampleOffset'>;
}

interface LoopBoundary {
  readonly sampleIndex: number;
  readonly nextEpoch: number;
}

/**
 * Dual-guitar physical-modeling synthesizer (`Steel Dreadnought` rhythm + `Steel Fingerstyle` melody)
 * streaming sample-accurate stereo PCM chunks from `guitar-phys.wasm`.
 */
export class GuitarPhysDuoRenderer {
  readonly sampleRate: number;
  readonly chunkFrames: number;
  private readonly rhythm: GuitarPhysInstance;
  private readonly melody: GuitarPhysInstance;
  private readonly rng = new DeterministicRng(0x5A179C21);
  private readonly rhythmQueue: QueuedEvent[] = [];
  private readonly melodyQueue: QueuedEvent[] = [];
  private readonly loopBoundaries: LoopBoundary[] = [];
  private readonly scratchRhyL: Float32Array;
  private readonly scratchRhyR: Float32Array;
  private readonly scratchMelL: Float32Array;
  private readonly scratchMelR: Float32Array;

  private streamOriginAudioTime = 0;
  private nextRenderSample = 0;
  private scheduleEpoch = 0;
  private scheduleEpochStartSample = 0;
  private renderEpoch = 0;
  private nextEventId = 1;
  private prevChordSignature = '';
  private prevRhythmFrets: Array<number | null> = [null, null, null, null, null, null];
  private activeRhythmIds: Array<number | undefined> = [undefined, undefined, undefined, undefined, undefined, undefined];
  private prevMelFret = 5;
  private prevMelString = 2;
  private melPickAlt = false;
  private disposed = false;
  private instrumentTuningPreset: GuitarPhysTuningPreset = GuitarPhysTuningPreset.Standard;
  private instrumentIsCustomTuning = false;
  private instrumentCapo = 0;

  constructor(
    module: WebAssembly.Module,
    sampleRate: number,
    chunkFrames = DEFAULT_GUITAR_CHUNK_FRAMES,
    instrument?: GuitarPhysInstrumentConfig
  ) {
    this.sampleRate = Math.max(8000, Math.min(192000, Number.isFinite(sampleRate) ? sampleRate : 48000));
    this.chunkFrames = chunkFrames;
    this.rhythm = new GuitarPhysInstance(module, this.sampleRate, GuitarFactoryPreset.SteelDreadnought, RHYTHM_INITIAL_PARAMS);
    this.melody = new GuitarPhysInstance(module, this.sampleRate, GuitarFactoryPreset.SteelFingerstyle, MELODY_INITIAL_PARAMS);
    this.scratchRhyL = new Float32Array(chunkFrames);
    this.scratchRhyR = new Float32Array(chunkFrames);
    this.scratchMelL = new Float32Array(chunkFrames);
    this.scratchMelR = new Float32Array(chunkFrames);
    if (instrument) this.configureInstrument(instrument);
  }

  /**
   * Configure the rhythm guitar's physical open-string tuning preset and capo (`0..12`).
   * The melody guitar intentionally remains in Standard / Capo 0 (sounding pitch, non-capo-shifted).
   * For arbitrary custom tunings outside `guitar-phys` v0.0.1's 5 presets, sympathetic open-string
   * resonance is set to 0 so unplucked strings never resonate in an unrelated tuning.
   */
  configureInstrument(instrument?: GuitarPhysInstrumentConfig): void {
    if (this.disposed) return;
    const resolved = resolveGuitarPhysTuningPreset(instrument?.tuning);
    const rawCapo = Number(instrument?.capo);
    const capo = Number.isInteger(rawCapo) && rawCapo >= 0 && rawCapo <= 12 ? rawCapo : 0;
    this.instrumentTuningPreset = resolved.preset;
    this.instrumentIsCustomTuning = resolved.isCustom;
    this.instrumentCapo = capo;
    this.rhythm.setParameters([
      { id: GuitarParamId.TuningPreset, plainValue: resolved.preset },
      { id: GuitarParamId.Capo, plainValue: capo },
      { id: GuitarParamId.SympatheticLevel, plainValue: resolved.isCustom ? 0.0 : RHYTHM_BASE_SYMPATHETIC_LEVEL }
    ]);
  }

  get configuredInstrument(): { readonly tuningPreset: GuitarPhysTuningPreset; readonly isCustomTuning: boolean; readonly capo: number } {
    return {
      tuningPreset: this.instrumentTuningPreset,
      isCustomTuning: this.instrumentIsCustomTuning,
      capo: this.instrumentCapo
    };
  }

  /** Inspect live WASM parameter snapshots (for verification tests). */
  readRhythmParameterSnapshot(): ReadonlyMap<number, number> {
    return this.rhythm.readParameterSnapshot();
  }

  readMelodyParameterSnapshot(): ReadonlyMap<number, number> {
    return this.melody.readParameterSnapshot();
  }

  /** Reset synthesis state and establish the audio-clock origin for the next stream. */
  startStream(originAudioTime: number): void {
    this.resetState();
    this.streamOriginAudioTime = originAudioTime;
    this.nextRenderSample = 0;
    this.scheduleEpoch = 0;
    this.scheduleEpochStartSample = 0;
    this.renderEpoch = 0;
  }

  /** Reset all queued events, loop barriers, and string waveguides immediately. */
  resetState(): void {
    this.rhythmQueue.length = 0;
    this.melodyQueue.length = 0;
    this.loopBoundaries.length = 0;
    this.rhythm.reset();
    this.melody.reset();
    this.rng.reset(0x5A179C21);
    this.scheduleEpoch = 0;
    this.scheduleEpochStartSample = 0;
    this.renderEpoch = 0;
    this.nextEventId = 1;
    this.resetPhraseTracking();
  }

  /**
   * Schedule a sample-exact hard cut at Loop B (`boundaryAudioTime`).
   * At that exact sample, all ringing waveguide/body/room tails and stale events from the
   * previous loop iteration are cleared before any Loop A events of the next iteration execute.
   */
  scheduleLoopBoundary(boundaryAudioTime: number): void {
    if (this.disposed) return;
    const rawSample = Math.round((boundaryAudioTime - this.streamOriginAudioTime) * this.sampleRate);
    const boundarySample = Math.max(this.nextRenderSample, this.scheduleEpochStartSample, rawSample);
    const nextEpoch = this.scheduleEpoch + 1;
    this.loopBoundaries.push({ sampleIndex: boundarySample, nextEpoch });
    this.scheduleEpoch = nextEpoch;
    this.scheduleEpochStartSample = boundarySample;
    this.resetPhraseTracking();
  }

  get chunkDurationSeconds(): number {
    return this.chunkFrames / this.sampleRate;
  }

  get nextChunkAudioTime(): number {
    return this.streamOriginAudioTime + this.nextRenderSample / this.sampleRate;
  }

  get nextChunkEndAudioTime(): number {
    return this.streamOriginAudioTime + (this.nextRenderSample + this.chunkFrames) / this.sampleRate;
  }

  get hasPendingWork(): boolean {
    return this.rhythmQueue.length > 0 || this.melodyQueue.length > 0 || this.loopBoundaries.length > 0
      || !this.rhythm.isSilent || !this.melody.isSilent;
  }

  /** Schedule one GuitarDSL playback event at `audioWhen` (in AudioContext seconds). */
  scheduleEvent(
    event: GuitarPhysEventInput,
    audioWhen: number,
    speed: number,
    bpm: number,
    endTimeLimit = Number.POSITIVE_INFINITY
  ): void {
    if (this.disposed) return;
    const effectiveSpeed = Math.max(0.25, Math.min(2, Number(speed) || 1));
    const effectiveBpm = clamp((Number(bpm) || 120) * effectiveSpeed, 40, 260);
    const rawDuration = Math.max(0, Number(event.durationSeconds) || 0) / effectiveSpeed;
    const clampedEnd = Math.min(audioWhen + rawDuration, endTimeLimit);
    const duration = Math.max(0, clampedEnd - audioWhen);

    if (event.kind === 'rhythmMute') {
      const sample = this.toSample(audioWhen);
      this.pushRhythmEvent(sample, { kind: 'controller', controllerId: CC_DAMPER, value: 1.0 });
      this.pushRhythmEvent(sample + 1, { kind: 'controller', controllerId: CC_DAMPER, value: 0.0 });
      for (let i = 0; i < 6; i++) {
        const activeId = this.activeRhythmIds[i];
        if (activeId !== undefined) {
          this.pushRhythmEvent(sample, { kind: 'noteOff', eventId: activeId, releaseVelocity: 0.85 });
          this.activeRhythmIds[i] = undefined;
        }
      }
      return;
    }

    if (event.kind === 'rhythmBrush') {
      const brushNotes: GuitarNoteVoicing[] = event.guitarNotes && event.guitarNotes.length > 0
        ? [...event.guitarNotes]
        : [
          { string: 6, fret: 0, midi: 40 + this.instrumentCapo },
          { string: 5, fret: 0, midi: 45 + this.instrumentCapo },
          { string: 4, fret: 0, midi: 50 + this.instrumentCapo },
          { string: 3, fret: 0, midi: 55 + this.instrumentCapo },
          { string: 2, fret: 0, midi: 59 + this.instrumentCapo },
          { string: 1, fret: 0, midi: 64 + this.instrumentCapo }
        ];
      const plan = planGuitarStrum(brushNotes, {
        down: event.direction !== 'up',
        velocity: event.accent ? 0.80 : 0.62,
        bpm: effectiveBpm,
        durationSec: Math.max(0.03, duration),
        isArp: false,
        isFermata: false,
        isBrush: true
      }, this.rng);

      for (const hit of plan.hits) {
        const hitTime = Math.min(audioWhen + hit.offsetSec, Math.max(audioWhen, endTimeLimit - 0.002));
        const eventId = this.nextEventId++;
        this.pushRhythmEvent(this.toSample(hitTime), {
          kind: 'noteOn',
          eventId,
          pitchSemitones: hit.midi,
          velocity: hit.velocity,
          articulation: GuitarArticulation.Brush,
          string: hit.string,
          fret: hit.fret,
          pickDirection: hit.direction
        });
      }
      return;
    }

    if (event.kind === 'rhythmAttack') {
      this.scheduleRhythmAttack(event, audioWhen, duration, effectiveBpm, endTimeLimit);
      return;
    }

    if (event.kind === 'pitched') {
      const midiNotes = Array.isArray(event.midiNotes) ? event.midiNotes.filter(Number.isFinite) : [];
      if (midiNotes.length === 0 || duration <= 0) return;
      if (event.source === 'inline') {
        this.scheduleInlinePitched(event, midiNotes, audioWhen, duration, endTimeLimit);
      } else {
        this.scheduleMelodyPitched(event, midiNotes, audioWhen, duration, endTimeLimit);
      }
    }
  }

  /**
   * Render the next stereo chunk (up to `frameCount`, default `chunkFrames`).
   * Honors sample-exact loop boundaries inside the chunk by micro-fading the tail, resetting
   * both WASM engines, discarding stale events from the ended epoch, and continuing cleanly.
   */
  renderNextChunk(frameCount = this.chunkFrames): {
    readonly startAudioTime: number;
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly silent: boolean;
  } {
    const frames = Math.max(1, Math.min(this.chunkFrames, Math.trunc(frameCount)));
    const startSample = this.nextRenderSample;
    const endSample = startSample + frames;
    const startAudioTime = this.streamOriginAudioTime + startSample / this.sampleRate;
    this.nextRenderSample = endSample;

    const left = new Float32Array(frames);
    const right = new Float32Array(frames);

    let cursorSample = startSample;
    let maxPeak = 0;

    while (cursorSample < endSample) {
      // Apply any boundary at exact cursorSample before rendering this sub-segment
      while (this.loopBoundaries.length > 0 && this.loopBoundaries[0]!.sampleIndex <= cursorSample) {
        const boundary = this.loopBoundaries.shift()!;
        this.applyLoopBoundaryReset(boundary.nextEpoch);
      }

      const nextBoundary = this.loopBoundaries[0];
      const segEnd = nextBoundary && nextBoundary.sampleIndex < endSample
        ? nextBoundary.sampleIndex
        : endSample;
      const segFrames = segEnd - cursorSample;
      const outOffset = cursorSample - startSample;

      if (segFrames > 0) {
        const rhyEvents = this.drainEventsForWindow(this.rhythmQueue, cursorSample, segEnd, this.renderEpoch);
        const melEvents = this.drainEventsForWindow(this.melodyQueue, cursorSample, segEnd, this.renderEpoch);

        const rhySilent = this.rhythm.renderFrames(segFrames, rhyEvents, this.scratchRhyL, this.scratchRhyR, 0);
        const melSilent = this.melody.renderFrames(segFrames, melEvents, this.scratchMelL, this.scratchMelR, 0);

        if (!rhySilent || !melSilent) {
          let segPeak = 0;
          for (let i = 0; i < segFrames; i++) {
            const l = this.scratchRhyL[i]! * 0.86 + this.scratchMelL[i]! * 0.80;
            const r = this.scratchRhyR[i]! * 0.72 + this.scratchMelR[i]! * 0.96;
            left[outOffset + i] = l;
            right[outOffset + i] = r;
            const absL = Math.abs(l);
            const absR = Math.abs(r);
            if (absL > segPeak) segPeak = absL;
            if (absR > segPeak) segPeak = absR;
          }
          if (segPeak > 0.94) {
            for (let i = 0; i < segFrames; i++) {
              left[outOffset + i] = Math.tanh(left[outOffset + i]! * 1.05) * 0.94;
              right[outOffset + i] = Math.tanh(right[outOffset + i]! * 1.05) * 0.94;
            }
            segPeak = 0.94;
          }
          if (segPeak > maxPeak) maxPeak = segPeak;
        }

        // If this segment ends at a hard loop boundary, apply a click-free micro-fade to 0
        // over the final <= 64 samples (~1.3 ms) so cutting ringing tails never pops.
        if (nextBoundary && segEnd === nextBoundary.sampleIndex) {
          const fadeSamples = Math.min(64, segFrames);
          const fadeStart = outOffset + segFrames - fadeSamples;
          for (let i = 0; i < fadeSamples; i++) {
            const gain = fadeSamples <= 1 ? 0 : (fadeSamples - 1 - i) / (fadeSamples - 1);
            left[fadeStart + i] = left[fadeStart + i]! * gain;
            right[fadeStart + i] = right[fadeStart + i]! * gain;
          }
        }
      }

      cursorSample = segEnd;
      while (this.loopBoundaries.length > 0 && this.loopBoundaries[0]!.sampleIndex <= cursorSample) {
        const boundary = this.loopBoundaries.shift()!;
        this.applyLoopBoundaryReset(boundary.nextEpoch);
      }
    }

    return { startAudioTime, left, right, silent: maxPeak < 1e-6 };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rhythmQueue.length = 0;
    this.melodyQueue.length = 0;
    this.loopBoundaries.length = 0;
    this.rhythm.dispose();
    this.melody.dispose();
  }

  private resetPhraseTracking(): void {
    this.prevChordSignature = '';
    this.prevRhythmFrets = [null, null, null, null, null, null];
    this.activeRhythmIds = [undefined, undefined, undefined, undefined, undefined, undefined];
    this.prevMelFret = 5;
    this.prevMelString = 2;
    this.melPickAlt = false;
  }

  private applyLoopBoundaryReset(nextEpoch: number): void {
    this.discardEventsBeforeEpoch(this.rhythmQueue, nextEpoch);
    this.discardEventsBeforeEpoch(this.melodyQueue, nextEpoch);
    this.rhythm.reset();
    this.melody.reset();
    this.renderEpoch = nextEpoch;
  }

  private discardEventsBeforeEpoch(queue: QueuedEvent[], minEpoch: number): void {
    let writeIdx = 0;
    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i]!;
      if (entry.epoch >= minEpoch) queue[writeIdx++] = entry;
    }
    queue.length = writeIdx;
  }

  private pushRhythmEvent(sampleIndex: number, event: DistributiveOmit<GuitarPhysRealtimeEvent, 'sampleOffset'>): void {
    this.rhythmQueue.push({ sampleIndex, epoch: this.scheduleEpoch, event });
  }

  private pushMelodyEvent(sampleIndex: number, event: DistributiveOmit<GuitarPhysRealtimeEvent, 'sampleOffset'>): void {
    this.melodyQueue.push({ sampleIndex, epoch: this.scheduleEpoch, event });
  }

  private scheduleRhythmAttack(
    event: GuitarPhysEventInput,
    audioWhen: number,
    duration: number,
    effectiveBpm: number,
    endTimeLimit: number
  ): void {
    const midiNotes = Array.isArray(event.midiNotes) ? event.midiNotes.filter(Number.isFinite) : [];
    const guitarNotes = Array.isArray(event.guitarNotes) ? event.guitarNotes : undefined;
    if (midiNotes.length === 0 && (!guitarNotes || guitarNotes.length === 0)) return;
    if (duration <= 0) return;

    const isDown = event.direction !== 'up';
    const baseVel = event.accent
      ? 0.88
      : event.palmMute
        ? 0.68
        : !isDown
          ? 0.64
          : 0.77;

    const articulation = event.fermata
      ? GuitarArticulation.LetRing
      : event.palmMute
        ? GuitarArticulation.PalmMute
        : event.staccato
          ? GuitarArticulation.Staccato
          : event.accent
            ? GuitarArticulation.Accent
            : (event.arpeggio || event.letRing)
              ? GuitarArticulation.LetRing
              : GuitarArticulation.Normal;

    // Single-string attack (.s1..s6): pluck only that exact physical string
    if (event.stringAttack !== undefined) {
      const target = guitarNotes?.[0];
      const midi = target?.midi ?? midiNotes[0];
      if (midi === undefined) return;
      const eventId = this.nextEventId++;
      const startSample = this.toSample(audioWhen);
      this.pushRhythmEvent(startSample, {
        kind: 'noteOn',
        eventId,
        pitchSemitones: midi,
        velocity: clamp(baseVel + 0.04, 0.25, 0.96),
        articulation,
        string: target?.string ?? event.stringAttack,
        fret: target?.fret,
        pickDirection: isDown ? GuitarPickDirection.Down : GuitarPickDirection.Up
      });
      const idx = 6 - (target?.string ?? event.stringAttack);
      if (idx >= 0 && idx < 6) this.activeRhythmIds[idx] = eventId;
      const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);
      if (releaseTime !== undefined) {
        this.pushRhythmEvent(Math.max(startSample + 1, this.toSample(releaseTime)), {
          kind: 'noteOff',
          eventId,
          releaseVelocity: 0.45
        });
      }
      return;
    }

    // Chord voicing available: full physical 6-string strum with chord-change lift gap
    if (guitarNotes && guitarNotes.length > 0) {
      const chordName = event.chord?.name ?? event.chordName ?? '';
      const signature = `${chordName}:${guitarNotes.map(n => `${n.string}@${n.fret}`).join(',')}`;
      const nextFrets: Array<number | null> = [null, null, null, null, null, null];
      for (const note of guitarNotes) nextFrets[6 - note.string] = note.fret;

      if (this.prevChordSignature && signature !== this.prevChordSignature) {
        const liftGap = chordChangeLiftSec(effectiveBpm, guitarNotes);
        const releaseSample = this.toSample(audioWhen - liftGap);
        for (let idx = 0; idx < 6; idx++) {
          const oldId = this.activeRhythmIds[idx];
          if (oldId !== undefined && (nextFrets[idx] === null || nextFrets[idx] !== this.prevRhythmFrets[idx])) {
            this.pushRhythmEvent(releaseSample, { kind: 'noteOff', eventId: oldId, releaseVelocity: 0.45 });
            this.activeRhythmIds[idx] = undefined;
          }
        }
      }
      this.prevChordSignature = signature;
      this.prevRhythmFrets = nextFrets;

      const plan = planGuitarStrum(guitarNotes, {
        down: isDown,
        velocity: baseVel,
        bpm: effectiveBpm,
        durationSec: duration,
        isArp: Boolean(event.arpeggio),
        isFermata: Boolean(event.fermata),
        isBrush: false
      }, this.rng);

      const effPickPos = clamp(0.24 + plan.pickPositionDelta, 0.05, 0.50);
      const normPickPos = clamp((effPickPos - 0.05) / 0.45, 0, 1);
      this.pushRhythmEvent(this.toSample(audioWhen - 0.003), {
        kind: 'controller',
        controllerId: CC_PICK_POSITION,
        value: normPickPos
      });

      const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);
      for (const hit of plan.hits) {
        const hitTime = Math.min(audioWhen + hit.offsetSec, Math.max(audioWhen, endTimeLimit - 0.002));
        const startSample = this.toSample(hitTime);
        const eventId = this.nextEventId++;
        this.pushRhythmEvent(startSample, {
          kind: 'noteOn',
          eventId,
          pitchSemitones: hit.midi,
          velocity: hit.velocity,
          articulation,
          string: hit.string,
          fret: hit.fret,
          pickDirection: hit.direction
        });
        if (hit.voicingKey >= 0 && hit.voicingKey < 6) {
          this.activeRhythmIds[hit.voicingKey] = eventId;
        }
        if (releaseTime !== undefined) {
          this.pushRhythmEvent(Math.max(startSample + 1, this.toSample(releaseTime)), {
            kind: 'noteOff',
            eventId,
            releaseVelocity: 0.45
          });
        }
      }
      return;
    }

    // Fallback when a chord has symbolic midiNotes but no standard 6-string fingering
    const sorted = isDown
      ? [...midiNotes].sort((a, b) => a - b)
      : [...midiNotes].sort((a, b) => b - a);
    const spread = Math.min(0.024, Math.max(0.004, duration * 0.35));
    const denom = Math.max(1, sorted.length - 1);
    const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);

    for (let i = 0; i < sorted.length; i++) {
      const midi = sorted[i]!;
      const hitTime = Math.min(audioWhen + (i / denom) * spread, Math.max(audioWhen, endTimeLimit - 0.002));
      const startSample = this.toSample(hitTime);
      const eventId = this.nextEventId++;
      this.pushRhythmEvent(startSample, {
        kind: 'noteOn',
        eventId,
        pitchSemitones: midi,
        velocity: clamp(baseVel * (1 - 0.08 * (i / denom)), 0.20, 0.96),
        articulation,
        pickDirection: isDown ? GuitarPickDirection.Down : GuitarPickDirection.Up
      });
      if (releaseTime !== undefined) {
        this.pushRhythmEvent(Math.max(startSample + 1, this.toSample(releaseTime)), {
          kind: 'noteOff',
          eventId,
          releaseVelocity: 0.45
        });
      }
    }
  }

  private rhythmReleaseTime(
    audioWhen: number,
    duration: number,
    event: GuitarPhysEventInput,
    endTimeLimit: number
  ): number | undefined {
    const tail = Math.min(0.12, Math.max(0, Number(event.releaseTailSeconds) || 0));
    if (event.staccato) {
      return Math.min(audioWhen + Math.min(duration * 0.55, 0.14), endTimeLimit);
    }
    if (Number.isFinite(endTimeLimit)) {
      return Math.min(audioWhen + duration + (tail > 0 ? tail : 0.06), endTimeLimit);
    }
    if (event.fermata || event.letRing || event.arpeggio) {
      return undefined;
    }
    return audioWhen + duration + (tail > 0 ? tail : 0.08);
  }

  private scheduleInlinePitched(
    event: GuitarPhysEventInput,
    midiNotes: readonly number[],
    audioWhen: number,
    duration: number,
    endTimeLimit: number
  ): void {
    const articulation = event.harmonic
      ? GuitarArticulation.Harmonic
      : event.palmMute
        ? GuitarArticulation.PalmMute
        : event.staccato
          ? GuitarArticulation.Staccato
          : event.accent
            ? GuitarArticulation.Accent
            : GuitarArticulation.Normal;
    const usedStrings = new Set<number>();
    const gate = event.staccato ? 0.55 : 0.96;
    const releaseTime = Math.min(audioWhen + Math.max(0.05, duration * gate), endTimeLimit);

    for (const midi of midiNotes) {
      const pos = pickMelodyPosition(midi, this.prevMelFret, this.prevMelString, usedStrings);
      if (pos.string !== undefined) usedStrings.add(pos.string);
      const startSample = this.toSample(audioWhen);
      const eventId = this.nextEventId++;
      this.pushRhythmEvent(startSample, {
        kind: 'noteOn',
        eventId,
        pitchSemitones: midi,
        velocity: event.accent ? 0.86 : 0.74,
        articulation,
        string: pos.string,
        fret: pos.fret,
        pickDirection: GuitarPickDirection.Down
      });
      if (pos.string !== undefined) this.activeRhythmIds[6 - pos.string] = eventId;
      this.pushRhythmEvent(Math.max(startSample + 1, this.toSample(releaseTime)), {
        kind: 'noteOff',
        eventId,
        releaseVelocity: 0.45
      });
    }
  }

  private scheduleMelodyPitched(
    event: GuitarPhysEventInput,
    midiNotes: readonly number[],
    audioWhen: number,
    duration: number,
    endTimeLimit: number
  ): void {
    const articulation = event.harmonic
      ? GuitarArticulation.Harmonic
      : event.palmMute
        ? GuitarArticulation.PalmMute
        : event.staccato
          ? GuitarArticulation.Staccato
          : event.accent
            ? GuitarArticulation.Accent
            : GuitarArticulation.Normal;
    const usedStrings = new Set<number>();

    for (const midi of midiNotes) {
      const pos = pickMelodyPosition(midi, this.prevMelFret, this.prevMelString, usedStrings);
      const changedString = pos.string !== undefined && pos.string !== this.prevMelString;
      if (pos.string !== undefined) {
        usedStrings.add(pos.string);
        this.prevMelString = pos.string;
        this.prevMelFret = pos.fret ?? this.prevMelFret;
      }

      const direction = this.melPickAlt ? GuitarPickDirection.Up : GuitarPickDirection.Down;
      this.melPickAlt = !this.melPickAlt;

      const pitchLift = clamp((midi - 66) * 0.012, -0.06, 0.12);
      const velocity = clamp((0.76 + pitchLift + (event.accent ? 0.08 : 0)) * (1 + this.rng.nextBipolar() * 0.04), 0.42, 0.96);
      const gate = event.staccato
        ? 0.55
        : event.letRing || event.fermata
          ? 1.35
          : changedString
            ? 1.25
            : 0.96;
      const releaseTime = Math.min(audioWhen + Math.max(0.06, duration * gate), endTimeLimit);
      const startSample = this.toSample(audioWhen);
      const eventId = this.nextEventId++;

      this.pushMelodyEvent(startSample, {
        kind: 'noteOn',
        eventId,
        pitchSemitones: midi,
        velocity,
        articulation,
        string: pos.string,
        fret: pos.fret,
        pickDirection: direction
      });

      this.pushMelodyEvent(Math.max(startSample + 1, this.toSample(releaseTime)), {
        kind: 'noteOff',
        eventId,
        releaseVelocity: 0.42
      });

      if ((event.vibrato || duration >= 0.36) && !event.staccato) {
        const vibStart = audioWhen + Math.min(0.13, duration * 0.30);
        const vibEnd = Math.min(audioWhen + duration * 0.85, releaseTime - 0.02);
        if (vibEnd > vibStart + 0.04) {
          this.pushMelodyEvent(this.toSample(vibStart), {
            kind: 'vibrato',
            eventId,
            depthNorm: event.vibrato ? 0.62 : 0.40
          });
          this.pushMelodyEvent(this.toSample(vibEnd), {
            kind: 'vibrato',
            eventId,
            depthNorm: 0.0
          });
        }
      }
    }
  }

  private toSample(audioTime: number): number {
    const raw = Math.round((audioTime - this.streamOriginAudioTime) * this.sampleRate);
    return Math.max(this.nextRenderSample, this.scheduleEpochStartSample, raw);
  }

  private drainEventsForWindow(
    queue: QueuedEvent[],
    startSample: number,
    endSample: number,
    epoch: number
  ): GuitarPhysRealtimeEvent[] {
    if (queue.length === 0) return [];
    const matched: GuitarPhysRealtimeEvent[] = [];
    let writeIdx = 0;
    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i]!;
      if (entry.epoch === epoch && entry.sampleIndex < endSample) {
        const sampleOffset = Math.max(0, Math.min(endSample - startSample - 1, entry.sampleIndex - startSample));
        matched.push({ ...entry.event, sampleOffset } as GuitarPhysRealtimeEvent);
      } else {
        queue[writeIdx++] = entry;
      }
    }
    queue.length = writeIdx;
    return matched;
  }
}

export interface ScheduledAudioChunk {
  readonly context: AudioContext;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly startAudioTime: number;
  readonly endAudioTime: number;
  readonly runKey?: string;
  cancelAt?: number;
  ended: boolean;
  disconnected: boolean;
}

export interface AuditionFadeOutResult {
  readonly remainingChunks: number;
  readonly maxFadeEndAudioTime: number;
}

export interface AuditionForceSilenceResult {
  readonly allSilenced: boolean;
  readonly remainingChunks: number;
}

function isInvalidStateError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'InvalidStateError');
}

/**
 * Shared streaming audition player for Inspector progression audition (both VS Code and Web SPA).
 *
 * Ownership contract:
 * - Natural completion does NOT pre-stop or clear `activeChunks` before invoking `onComplete`.
 * - Active and fading chunks stay tracked in `activeChunks` until `onended` + disconnect,
 *   explicit `forceSilenceChunks()`, or permanent `AudioContext.close()` confirms silence.
 * - Any `AudioContext` that could only be silenced by `suspend()` while un-disconnected chunks
 *   remain is marked tainted and may NEVER be resumed or reused for a new run.
 */
export class GuitarPhysAuditionPlayer {
  private renderer: GuitarPhysDuoRenderer | undefined;
  private scheduler: ReturnType<typeof setInterval> | undefined;
  private completionTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly activeChunks = new Set<ScheduledAudioChunk>();
  private readonly taintedContexts = new WeakSet<AudioContext>();
  private readonly chunkSettledListeners = new Set<() => void>();
  private events: readonly GuitarPhysEventInput[] = [];
  private nextEventIndex = 0;
  private audioStart = 0;
  private speed = 1;
  private durationSeconds = 0;
  private running = false;
  private runToken = 0;
  private activeRunKey: string | undefined;

  onChunkSettled(listener: () => void): () => void {
    this.chunkSettledListeners.add(listener);
    return () => { this.chunkSettledListeners.delete(listener); };
  }

  markContextTainted(context: AudioContext): void {
    this.taintedContexts.add(context);
  }

  pruneClosedContextChunks(context: AudioContext): void {
    if (context.state !== 'closed') return;
    for (const chunk of [...this.activeChunks]) {
      if (chunk.context === context) {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
      }
    }
  }

  hasUnconfirmedChunks(context?: AudioContext): boolean {
    for (const chunk of [...this.activeChunks]) {
      if (context !== undefined && chunk.context !== context) continue;
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (!chunk.ended || !chunk.disconnected) return true;
    }
    return false;
  }

  /**
   * Returns `true` if any un-disconnected chunk resides on a context that could still emit audio
   * (i.e. not `closed` and not a tainted `suspended` context that will never be resumed).
   */
  hasLiveUnconfirmedChunks(): boolean {
    for (const chunk of [...this.activeChunks]) {
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (chunk.ended && chunk.disconnected) continue;
      if (this.taintedContexts.has(chunk.context) && chunk.context.state === 'suspended') continue;
      return true;
    }
    return false;
  }

  /**
   * Returns `true` only if `context` is not closed, not tainted by un-disconnected suspended nodes,
   * and has no unconfirmed active chunks attached.
   */
  isContextReusable(context?: AudioContext): boolean {
    if (!context) return false;
    if (context.state === 'closed') return false;
    if (this.taintedContexts.has(context)) return false;
    return !this.hasUnconfirmedChunks(context);
  }

  activeChunkCount(runKey?: string): number {
    let count = 0;
    for (const chunk of [...this.activeChunks]) {
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (runKey !== undefined && chunk.runKey !== runKey) continue;
      if (chunk.ended && chunk.disconnected) continue;
      count++;
    }
    return count;
  }

  start(
    context: AudioContext,
    destination: AudioNode,
    module: WebAssembly.Module,
    events: readonly GuitarPhysEventInput[],
    durationSeconds: number,
    speedMultiplier: number,
    onComplete: () => void,
    instrument?: GuitarPhysInstrumentConfig,
    runKey?: string
  ): void {
    if (context.state === 'closed' || this.taintedContexts.has(context)) {
      throw new Error('Cannot start audition on a closed or tainted AudioContext.');
    }
    // Fail closed if any prior run still has unconfirmed live chunks (excluding already-suspended tainted contexts
    // which are never resumed, and already-closed contexts).
    const priorSilence = this.forceSilenceLiveChunks(context);
    if (!priorSilence.allSilenced || !this.isContextReusable(context)) {
      throw new Error('Cannot start audition while previous audio nodes remain unconfirmed.');
    }
    const sampleRate = context.sampleRate || 48000;
    if (!this.renderer || this.renderer.sampleRate !== sampleRate) {
      this.renderer?.dispose();
      this.renderer = new GuitarPhysDuoRenderer(module, sampleRate, DEFAULT_GUITAR_CHUNK_FRAMES, instrument);
    } else {
      this.renderer.configureInstrument(instrument);
    }
    this.events = [...events].sort((a, b) => a.timeSeconds - b.timeSeconds);
    this.nextEventIndex = 0;
    this.speed = Math.max(0.25, Math.min(2, Number(speedMultiplier) || 1));
    this.durationSeconds = Math.max(0.05, Number(durationSeconds) || 0.5);
    this.audioStart = context.currentTime + 0.04;
    this.running = true;
    this.activeRunKey = runKey;
    const myRunToken = ++this.runToken;

    this.renderer.startStream(this.audioStart);
    const pump = (): void => {
      if (!this.running || !this.renderer || myRunToken !== this.runToken) return;
      const now = context.currentTime;
      const renderHorizon = now + 0.16;
      const eventHorizon = renderHorizon + PRE_EVENT_LEAD_SECONDS;
      const endAudioTime = this.audioStart + this.durationSeconds / this.speed;
      const tailEndAudioTime = endAudioTime + 0.35;

      if (this.renderer.nextChunkAudioTime < now - 0.1) {
        this.renderer.startStream(now);
      }

      // 1. Schedule all events up to `eventHorizon` so chord-change lifts never lag behind PCM chunks.
      while (this.nextEventIndex < this.events.length) {
        const ev = this.events[this.nextEventIndex]!;
        const when = this.audioStart + Math.max(0, Number(ev.timeSeconds) || 0) / this.speed;
        if (when >= eventHorizon) break;
        this.nextEventIndex++;
        this.renderer.scheduleEvent(ev, when, this.speed, ev.tempoBpm ?? 120, tailEndAudioTime);
      }

      // 2. Only render chunks whose END time lies safely within the event-committed window.
      const allEventsScheduled = this.nextEventIndex >= this.events.length;
      const safeRenderUntil = Math.min(
        tailEndAudioTime,
        allEventsScheduled ? renderHorizon : Math.min(renderHorizon, eventHorizon - PRE_EVENT_LEAD_SECONDS)
      );

      while (this.renderer.nextChunkEndAudioTime <= safeRenderUntil + 1e-6) {
        const chunk = this.renderer.renderNextChunk();
        if (!chunk.silent) {
          this.scheduleChunk(context, destination, chunk.startAudioTime, chunk.left, chunk.right, runKey);
        }
      }

      // Render final partial chunk cleanly up to tailEndAudioTime once all events are scheduled.
      if (allEventsScheduled && safeRenderUntil >= tailEndAudioTime - 1e-6 && this.renderer.nextChunkAudioTime < tailEndAudioTime - 1e-6) {
        const remainingFrames = Math.ceil((tailEndAudioTime - this.renderer.nextChunkAudioTime) * this.renderer.sampleRate);
        if (remainingFrames > 0) {
          const chunk = this.renderer.renderNextChunk(remainingFrames);
          if (!chunk.silent) {
            this.scheduleChunk(context, destination, chunk.startAudioTime, chunk.left, chunk.right, runKey);
          }
        }
      }
    };

    try {
      pump();
    } catch (error) {
      this.stopScheduling(runKey);
      throw error;
    }
    this.scheduler = setInterval(pump, 25);
    this.completionTimer = setTimeout(() => {
      if (!this.running || myRunToken !== this.runToken) return;
      this.completionTimer = undefined;
      onComplete();
    }, Math.max(1, this.durationSeconds * 1000 / this.speed + 250));
  }

  /**
   * Schedule a click-free fade-out on all tracked chunks for `runKey` (or all runs) WITHOUT
   * removing them from `activeChunks`. Callers must keep tracking them until `onended` + disconnect
   * or `forceSilenceChunks()` confirms actual silence.
   */
  beginFadeOut(context?: AudioContext, fadeSeconds = 0.02, runKey?: string): AuditionFadeOutResult {
    const now = context?.currentTime ?? 0;
    this.stopScheduling(runKey);
    let remainingChunks = 0;
    let maxFadeEndAudioTime = now;
    for (const chunk of [...this.activeChunks]) {
      if (runKey !== undefined && chunk.runKey !== runKey) continue;
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (chunk.ended && chunk.disconnected) {
        this.activeChunks.delete(chunk);
        continue;
      }
      remainingChunks++;
      const chunkNow = chunk.context.currentTime ?? now;
      if (chunk.cancelAt !== undefined) {
        maxFadeEndAudioTime = Math.max(maxFadeEndAudioTime, chunk.cancelAt);
        continue;
      }
      const fadeEnd = chunk.startAudioTime >= chunkNow ? chunkNow : Math.min(chunkNow + Math.max(0, fadeSeconds), chunk.endAudioTime);
      chunk.cancelAt = fadeEnd;
      maxFadeEndAudioTime = Math.max(maxFadeEndAudioTime, fadeEnd);
      try {
        if (fadeEnd > chunkNow) {
          chunk.gain.gain.cancelScheduledValues(chunkNow);
          chunk.gain.gain.setValueAtTime(Math.max(0, chunk.gain.gain.value), chunkNow);
          chunk.gain.gain.linearRampToValueAtTime(0, fadeEnd);
        }
        chunk.source.stop(fadeEnd);
      } catch {
        try { chunk.source.stop(chunkNow); } catch { /* already ended or already stopped */ }
      }
    }
    return { remainingChunks, maxFadeEndAudioTime };
  }

  /**
   * Immediately zero gain, stop, and disconnect EVERY tracked chunk (including chunks already in a fade-out).
   * Returns `allSilenced: true` only when every targeted chunk has been confirmed stopped & disconnected
   * (or its owning AudioContext is already closed).
   */
  forceSilenceChunks(context?: AudioContext, runKey?: string): AuditionForceSilenceResult {
    const now = context?.currentTime ?? 0;
    this.stopScheduling(runKey);
    let remainingChunks = 0;
    for (const chunk of [...this.activeChunks]) {
      if (runKey !== undefined && chunk.runKey !== runKey) continue;
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (chunk.ended && chunk.disconnected) {
        this.activeChunks.delete(chunk);
        continue;
      }
      const chunkNow = chunk.context.currentTime ?? now;
      if (!this.forceDisconnectChunk(chunk, chunkNow)) {
        remainingChunks++;
      }
    }
    return { allSilenced: remainingChunks === 0, remainingChunks };
  }

  /**
   * Silence all live chunks before starting a new run on `targetContext`.
   * Chunks residing on a different, already-suspended tainted context (which is never resumed) do not block
   * starting on a fresh `targetContext`, while any chunk on `targetContext` or any non-suspended context MUST disconnect.
   */
  private forceSilenceLiveChunks(targetContext: AudioContext): AuditionForceSilenceResult {
    this.stopScheduling();
    let remainingChunks = 0;
    for (const chunk of [...this.activeChunks]) {
      if (chunk.context.state === 'closed') {
        chunk.ended = true;
        chunk.disconnected = true;
        this.activeChunks.delete(chunk);
        continue;
      }
      if (chunk.ended && chunk.disconnected) {
        this.activeChunks.delete(chunk);
        continue;
      }
      const chunkNow = chunk.context.currentTime ?? 0;
      if (!this.forceDisconnectChunk(chunk, chunkNow)) {
        const safelyIsolatedInSuspendedTaintedContext =
          chunk.context !== targetContext
          && this.taintedContexts.has(chunk.context)
          && chunk.context.state === 'suspended';
        if (!safelyIsolatedInSuspendedTaintedContext) {
          remainingChunks++;
        }
      }
    }
    return { allSilenced: remainingChunks === 0, remainingChunks };
  }

  /**
   * Backwards-compatible helper: schedules fade-out (`fadeSeconds > 0`) or immediate disconnect (`fadeSeconds <= 0`).
   * Keeps fading chunks tracked until ended/disconnected.
   */
  stop(context?: AudioContext, fadeSeconds = 0.02, runKey?: string): boolean {
    if (fadeSeconds <= 0) {
      const hadChunks = this.activeChunkCount(runKey) > 0;
      this.forceSilenceChunks(context, runKey);
      return hadChunks;
    }
    return this.beginFadeOut(context, fadeSeconds, runKey).remainingChunks > 0;
  }

  dispose(context?: AudioContext): void {
    this.forceSilenceChunks(context);
    this.renderer?.dispose();
    this.renderer = undefined;
  }

  private stopScheduling(runKey?: string): void {
    if (runKey !== undefined && this.activeRunKey !== undefined && this.activeRunKey !== runKey) {
      return;
    }
    this.running = false;
    this.activeRunKey = undefined;
    this.runToken++;
    if (this.scheduler !== undefined) {
      clearInterval(this.scheduler);
      this.scheduler = undefined;
    }
    if (this.completionTimer !== undefined) {
      clearTimeout(this.completionTimer);
      this.completionTimer = undefined;
    }
    this.renderer?.resetState();
  }

  private forceDisconnectChunk(chunk: ScheduledAudioChunk, now: number): boolean {
    try {
      chunk.gain.gain.cancelScheduledValues(now);
      chunk.gain.gain.setValueAtTime(0, now);
    } catch { /* context closed / disposed */ }

    let stopped = chunk.ended;
    if (!stopped) {
      try {
        chunk.source.stop(now);
        stopped = true;
      } catch (error) {
        // In Web Audio, calling stop() a second time on a node already scheduled via beginFadeOut throws InvalidStateError.
        if (chunk.cancelAt !== undefined || chunk.ended || isInvalidStateError(error)) {
          stopped = true;
        }
      }
    }

    let disconnected = chunk.disconnected;
    if (!disconnected) {
      try {
        chunk.source.disconnect();
        chunk.gain.disconnect();
        disconnected = true;
      } catch {
        disconnected = false;
      }
    }

    if (stopped && disconnected) {
      chunk.ended = true;
      chunk.disconnected = true;
      this.activeChunks.delete(chunk);
      return true;
    }
    return false;
  }

  private notifyChunkSettled(): void {
    for (const listener of [...this.chunkSettledListeners]) {
      listener();
    }
  }

  private scheduleChunk(
    context: AudioContext,
    destination: AudioNode,
    when: number,
    left: Float32Array,
    right: Float32Array,
    runKey?: string
  ): void {
    const sampleRate = context.sampleRate || 48000;
    const chunkDuration = left.length / sampleRate;
    const now = context.currentTime;
    const lateOffset = now - when;
    if (lateOffset >= chunkDuration) return;

    const buffer = context.createBuffer(2, left.length, sampleRate);
    buffer.getChannelData(0).set(left);
    if (buffer.numberOfChannels > 1) buffer.getChannelData(1).set(right);
    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = 1;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(destination);

    const endAudioTime = when + chunkDuration;
    const entry: ScheduledAudioChunk = {
      context,
      source,
      gain,
      startAudioTime: when,
      endAudioTime,
      runKey,
      ended: false,
      disconnected: false
    };
    this.activeChunks.add(entry);
    source.onended = () => {
      entry.ended = true;
      try {
        source.disconnect();
        gain.disconnect();
        entry.disconnected = true;
      } catch {
        entry.disconnected = false;
      }
      if (entry.ended && entry.disconnected) {
        this.activeChunks.delete(entry);
      }
      this.notifyChunkSettled();
    };
    try {
      if (lateOffset > 0) source.start(now, lateOffset);
      else source.start(when);
    } catch {
      this.forceDisconnectChunk(entry, now);
    }
  }
}

export interface AuditionStopRequest {
  readonly leaseId: string;
  readonly requestId: string;
  readonly context?: AudioContext;
  readonly fadeSeconds?: number;
  readonly immediate?: boolean;
  readonly closeContext?: boolean;
  readonly holdBeforeAck?: () => Promise<void> | undefined;
  readonly onSilenced: (leaseId: string, requestId: string) => void;
}

type AuditionRunStopState = 'active' | 'stopping' | 'failed';

interface TrackedAuditionRun {
  readonly key: string;
  readonly leaseId: string;
  readonly requestId: string;
  state: AuditionRunStopState;
  context?: AudioContext;
  onSilenced?: (leaseId: string, requestId: string) => void;
  holdBeforeAck?: () => Promise<void> | undefined;
  attemptPromise?: Promise<boolean>;
  attemptResolve?: (silenced: boolean) => void;
  timer?: ReturnType<typeof setTimeout>;
  finalizing: boolean;
}

type ContextSilenceOutcome = 'closed' | 'suspended' | 'failed';

async function confirmSilenceViaAudioContext(context?: AudioContext): Promise<ContextSilenceOutcome> {
  if (!context) return 'failed';
  const currentState = (): AudioContextState => context.state;
  if (currentState() === 'closed') return 'closed';
  // Prefer permanently closing a context whose nodes could not be disconnected so those nodes can never sound again.
  try {
    await context.close();
    if (currentState() === 'closed') return 'closed';
  } catch { /* fall through to suspend fallback */ }
  try {
    if (currentState() === 'running') {
      await context.suspend();
    }
    if (currentState() === 'closed') return 'closed';
    if (currentState() === 'suspended') return 'suspended';
  } catch { /* silence could not be confirmed */ }
  return 'failed';
}

/**
 * Shared silence-confirmed stop & retry coordinator for both VS Code Inspector and Web Inspector audition.
 *
 * State transitions per `(leaseId, requestId)`:
 * - `active`: Registered when playback starts; has not begun stopping.
 * - `stopping`: A stop attempt is in flight. Duplicate non-immediate stops share the same Promise;
 *   immediate stops (`pagehide`/`unmount`) escalate the in-flight attempt.
 * - `failed`: A previous stop attempt could not confirm silence. The run stays tracked (retryable)
 *   with 0 ACKs emitted; a subsequent Stop for the same `(leaseId, requestId)` starts a new attempt.
 * - `silenced` (removed from `runs`, recorded in `silencedRuns`): Silence was confirmed and ACK emitted once.
 */
export class AuditionStopCoordinator {
  private readonly runs = new Map<string, TrackedAuditionRun>();
  private readonly silencedRuns = new Set<string>();
  private readonly unsubscribeSettled: () => void;

  constructor(private readonly player: GuitarPhysAuditionPlayer) {
    this.unsubscribeSettled = this.player.onChunkSettled(() => {
      for (const run of [...this.runs.values()]) {
        if (run.state === 'stopping' && !run.finalizing && this.player.activeChunkCount(run.key) === 0) {
          void this.finalizeRunAttempt(run, { context: run.context });
        }
      }
    });
  }

  static runKey(leaseId: string, requestId: string): string {
    return `${leaseId}:${requestId}`;
  }

  /** Register a run before `player.start()` creates audio nodes so mid-start failure and stop retries track it. */
  registerActiveRun(leaseId: string, requestId: string, context?: AudioContext): void {
    const key = AuditionStopCoordinator.runKey(leaseId, requestId);
    this.silencedRuns.delete(key);
    this.runs.set(key, {
      key,
      leaseId,
      requestId,
      state: 'active',
      context,
      finalizing: false
    });
  }

  isTrackedRun(leaseId: string, requestId: string): boolean {
    return this.runs.has(AuditionStopCoordinator.runKey(leaseId, requestId));
  }

  hasPending(leaseId: string, requestId: string): boolean {
    const run = this.runs.get(AuditionStopCoordinator.runKey(leaseId, requestId));
    return Boolean(run && (run.state === 'stopping' || run.state === 'failed'));
  }

  hasAnyPending(): boolean {
    for (const run of this.runs.values()) {
      if (run.state === 'stopping' || run.state === 'failed') return true;
    }
    return false;
  }

  /** Returns `true` if any run is active, stopping, or previously failed to confirm silence. */
  hasUnconfirmedRuns(): boolean {
    return this.runs.size > 0 || this.player.hasLiveUnconfirmedChunks();
  }

  /**
   * Shared host entry point for Stop / retry requests (used by both Web and VS Code Inspector).
   * - Active / stopping / failed runs go through real silence confirmation (retrying on `failed`).
   * - Only runs confirmed to have never created audio nodes (or already confirmed silenced) take the immediate ACK path.
   */
  stop(request: AuditionStopRequest): Promise<boolean> {
    const key = AuditionStopCoordinator.runKey(request.leaseId, request.requestId);
    const existing = this.runs.get(key);

    if (existing) {
      if (request.context) existing.context = request.context;
      existing.onSilenced = request.onSilenced;
      if (request.holdBeforeAck) existing.holdBeforeAck = request.holdBeforeAck;

      if (existing.state === 'stopping') {
        if (request.immediate && !existing.finalizing) {
          return this.finalizeRunAttempt(existing, {
            context: request.context ?? existing.context
          });
        }
        return existing.attemptPromise ?? Promise.resolve(false);
      }

      // `active` or retry of a previously `failed` run: start a new stop attempt.
      const isRetry = existing.state === 'failed';
      return this.beginStopAttempt(existing, {
        context: request.context ?? existing.context,
        fadeSeconds: isRetry ? 0 : Math.max(0, request.fadeSeconds ?? 0.02),
        immediate: Boolean(request.immediate) || isRetry
      });
    }

    // Not currently tracked in `runs`. Verify no untracked chunks exist for this runKey before treating as silent.
    if (this.player.activeChunkCount(key) > 0) {
      const untrackedRun: TrackedAuditionRun = {
        key,
        leaseId: request.leaseId,
        requestId: request.requestId,
        state: 'active',
        context: request.context,
        onSilenced: request.onSilenced,
        holdBeforeAck: request.holdBeforeAck,
        finalizing: false
      };
      this.runs.set(key, untrackedRun);
      return this.beginStopAttempt(untrackedRun, {
        context: request.context,
        fadeSeconds: Math.max(0, request.fadeSeconds ?? 0.02),
        immediate: Boolean(request.immediate)
      });
    }

    // Confirmed: this run never emitted audio (e.g. cancelled before player.start()) or was already confirmed silenced.
    if (this.silencedRuns.has(key)) {
      return Promise.resolve(true);
    }
    this.recordSilenced(key);
    const hold = request.holdBeforeAck?.();
    if (hold) {
      return Promise.resolve(hold).then(
        () => {
          request.onSilenced(request.leaseId, request.requestId);
          return true;
        },
        () => false
      );
    }
    request.onSilenced(request.leaseId, request.requestId);
    return Promise.resolve(true);
  }

  /**
   * Shared host entry point for mid-start failures (throws during/after `player.start()`).
   * Ensures any already-created audio nodes are confirmed silenced before emitting `progressionAudioFailed`.
   * If silence cannot be confirmed, keeps the run in retryable `failed` state with 0 ACKs emitted.
   */
  handleStartFailure(request: Omit<AuditionStopRequest, 'fadeSeconds' | 'immediate'>): Promise<boolean> {
    return this.stop({
      ...request,
      fadeSeconds: 0,
      immediate: true
    });
  }

  /**
   * Immediately hard-stop & disconnect all active, fading, and retryable-failed audition runs (`pagehide` / `unmount`).
   * Escalates every run and only emits ACK after silence is confirmed.
   */
  stopAllImmediate(context?: AudioContext, _options?: { closeContext?: boolean }): Promise<boolean> {
    const promises: Promise<boolean>[] = [];
    for (const run of [...this.runs.values()]) {
      const targetContext = context ?? run.context;
      if (run.state === 'stopping') {
        promises.push(this.finalizeRunAttempt(run, { context: targetContext }));
      } else {
        promises.push(this.beginStopAttempt(run, {
          context: targetContext,
          fadeSeconds: 0,
          immediate: true
        }));
      }
    }
    if (promises.length === 0) {
      const stray = this.player.forceSilenceChunks(context);
      if (stray.allSilenced) return Promise.resolve(true);
      return this.confirmFallbackSilence(context);
    }
    return Promise.all(promises).then(async results => {
      if (!results.every(Boolean)) return false;
      const stray = this.player.forceSilenceChunks(context);
      if (stray.allSilenced) return true;
      return this.confirmFallbackSilence(context);
    });
  }

  dispose(): void {
    for (const run of this.runs.values()) {
      if (run.timer !== undefined) {
        clearTimeout(run.timer);
        run.timer = undefined;
      }
      if (run.state === 'stopping' && run.attemptResolve) {
        const resolve = run.attemptResolve;
        run.attemptResolve = undefined;
        run.attemptPromise = undefined;
        run.finalizing = false;
        run.state = 'failed';
        resolve(false);
      }
    }
    this.runs.clear();
    this.silencedRuns.clear();
    this.unsubscribeSettled();
  }

  private beginStopAttempt(
    run: TrackedAuditionRun,
    options: { context?: AudioContext; fadeSeconds: number; immediate: boolean }
  ): Promise<boolean> {
    run.state = 'stopping';
    run.finalizing = false;
    if (options.context) run.context = options.context;
    let resolveAttempt!: (silenced: boolean) => void;
    const promise = new Promise<boolean>(resolve => { resolveAttempt = resolve; });
    run.attemptPromise = promise;
    run.attemptResolve = resolveAttempt;

    if (options.immediate || options.fadeSeconds <= 0) {
      return this.finalizeRunAttempt(run, { context: run.context });
    }

    const { remainingChunks } = this.player.beginFadeOut(run.context, options.fadeSeconds, run.key);
    if (remainingChunks === 0) {
      return this.finalizeRunAttempt(run, { context: run.context });
    }

    const fadeWaitMs = Math.max(35, Math.ceil(options.fadeSeconds * 1000) + 15);
    run.timer = setTimeout(() => {
      run.timer = undefined;
      void this.finalizeRunAttempt(run, { context: run.context });
    }, fadeWaitMs);
    return promise;
  }

  private finalizeRunAttempt(
    run: TrackedAuditionRun,
    options: { context?: AudioContext }
  ): Promise<boolean> {
    const attemptPromise = run.attemptPromise ?? Promise.resolve(false);
    if (run.state !== 'stopping' || run.finalizing) return attemptPromise;
    run.finalizing = true;
    if (run.timer !== undefined) {
      clearTimeout(run.timer);
      run.timer = undefined;
    }

    const ctx = options.context ?? run.context;
    const { allSilenced } = this.player.forceSilenceChunks(ctx, run.key);

    const resolveAttempt = (silenced: boolean): void => {
      const resolve = run.attemptResolve;
      run.attemptResolve = undefined;
      run.attemptPromise = undefined;
      run.finalizing = false;
      if (silenced) {
        this.runs.delete(run.key);
        this.recordSilenced(run.key);
        run.onSilenced?.(run.leaseId, run.requestId);
      } else {
        // Keep the run tracked in retryable `failed` state so subsequent Stop retries re-attempt real silence.
        run.state = 'failed';
      }
      resolve?.(silenced);
    };

    const finishAfterSilence = (): Promise<boolean> => {
      const hold = run.holdBeforeAck?.();
      if (hold) {
        return Promise.resolve(hold).then(
          () => { resolveAttempt(true); return true; },
          () => { resolveAttempt(false); return false; }
        );
      }
      resolveAttempt(true);
      return attemptPromise;
    };

    if (allSilenced) {
      return finishAfterSilence();
    }

    // Node disconnect/stop could not be confirmed synchronously; fall back to AudioContext close/suspend.
    return this.confirmFallbackSilence(ctx).then(confirmed => {
      if (!confirmed) {
        resolveAttempt(false);
        return false;
      }
      return finishAfterSilence();
    });
  }

  private confirmFallbackSilence(context?: AudioContext): Promise<boolean> {
    return confirmSilenceViaAudioContext(context).then(outcome => {
      if (outcome === 'closed' && context) {
        this.player.pruneClosedContextChunks(context);
        return true;
      }
      if (outcome === 'suspended' && context) {
        // Context is suspended while un-disconnected chunks remain: taint it so it is NEVER resumed again.
        this.player.markContextTainted(context);
        return true;
      }
      return false;
    });
  }

  private recordSilenced(key: string): void {
    this.silencedRuns.add(key);
    if (this.silencedRuns.size > 64) {
      const oldest = this.silencedRuns.values().next().value;
      if (oldest !== undefined) this.silencedRuns.delete(oldest);
    }
  }
}

export interface ReusableAuditionContextResult {
  readonly ok: boolean;
  readonly context?: AudioContext;
  readonly masterGain?: GainNode;
  readonly replaced?: boolean;
}

/**
 * Shared AudioContext acquisition / reuse guard for both Web and VS Code Inspector.
 * - Fails closed if any previous run still has unconfirmed silence.
 * - Never resumes a `closed` or tainted (un-disconnected suspended) AudioContext; creates a fresh one instead.
 */
export function ensureReusableAuditionContext(
  currentContext: AudioContext | undefined,
  currentMasterGain: GainNode | undefined,
  AudioContextCtor: (new () => AudioContext) | undefined,
  player: GuitarPhysAuditionPlayer,
  coordinator: AuditionStopCoordinator
): ReusableAuditionContextResult {
  if (!AudioContextCtor) return { ok: false };
  if (coordinator.hasUnconfirmedRuns()) return { ok: false };
  if (currentContext && currentMasterGain && player.isContextReusable(currentContext)) {
    return { ok: true, context: currentContext, masterGain: currentMasterGain, replaced: false };
  }
  const nextContext = new AudioContextCtor();
  const nextGain = nextContext.createGain();
  nextGain.gain.value = 0.85;
  nextGain.connect(nextContext.destination);
  return { ok: true, context: nextContext, masterGain: nextGain, replaced: true };
}
