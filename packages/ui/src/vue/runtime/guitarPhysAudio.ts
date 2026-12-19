import type { GuitarNoteVoicing } from '@guitardsl/core/playbackSynth';
import {
  CC_DAMPER,
  CC_PICK_POSITION,
  GuitarArticulation,
  GuitarFactoryPreset,
  GuitarParamId,
  GuitarPhysInstance,
  GuitarPickDirection,
  type GuitarParamSpec,
  type GuitarPhysRealtimeEvent
} from './guitarPhysWasm';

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

const RHYTHM_INITIAL_PARAMS: readonly GuitarParamSpec[] = [
  { id: GuitarParamId.PickPosition, plainValue: 0.24 },
  { id: GuitarParamId.PickHardness, plainValue: 0.48 },
  { id: GuitarParamId.PickNoise, plainValue: 0.14 },
  { id: GuitarParamId.SqueakLevel, plainValue: 0.08 },
  { id: GuitarParamId.SympatheticLevel, plainValue: 0.40 },
  { id: GuitarParamId.BodyAirResonance, plainValue: 0.70 },
  { id: GuitarParamId.BodyBrightness, plainValue: 0.56 },
  { id: GuitarParamId.StereoWidth, plainValue: 0.56 }
];

const MELODY_INITIAL_PARAMS: readonly GuitarParamSpec[] = [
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
  readonly voicingKey: number; // 0..5 for string 6..1, or -1 for fallback pitch
  readonly offsetSec: number;
  readonly velocity: number;
  readonly direction: GuitarPickDirection;
}

interface StrumPlan {
  readonly hits: PlannedStrumHit[];
  readonly pickPositionDelta: number;
}

/**
 * Port of `guitar-phys-core::strum::plan_strum` for natural acoustic chord strumming
 * (down/up wrist curve, tempo/velocity scaling, arpeggio/fermata rolls, and subtle humanization).
 */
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
  // Notes come ordered string 6 (bass) -> string 1 (treble)
  const ordered = options.down
    ? [...notes].sort((a, b) => b.string - a.string)
    : [...notes].sort((a, b) => a.string - b.string);

  // Upstrokes naturally target the top treble strings unless arpeggiated/fermata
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
  // Never let the strum spread exceed 45% of the stroke duration for fast 16th-note patterns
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

/**
 * Choose an idiomatic acoustic guitar `(string 1..6, fret 0..17)` for a melody MIDI pitch,
 * matching `guitar-phys-cli`'s `pick_melody_position` while extending gracefully to bass notes.
 */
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
    // Allow frets up to 22 on string 1 for high notes, or let WASM allocator handle out-of-range pitches.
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
  readonly event: DistributiveOmit<GuitarPhysRealtimeEvent, 'sampleOffset'>;
}

/**
 * Dual-guitar physical-modeling synthesizer (`Steel Dreadnought` rhythm + `Steel Fingerstyle` melody)
 * streaming sample-accurate stereo PCM chunks from `guitar-phys.wasm`.
 */
export class GuitarPhysDuoRenderer {
  readonly sampleRate: number;
  private readonly rhythm: GuitarPhysInstance;
  private readonly melody: GuitarPhysInstance;
  private readonly rng = new DeterministicRng(0x5A179C21);
  private readonly rhythmQueue: QueuedEvent[] = [];
  private readonly melodyQueue: QueuedEvent[] = [];
  private readonly scratchRhyL: Float32Array;
  private readonly scratchRhyR: Float32Array;
  private readonly scratchMelL: Float32Array;
  private readonly scratchMelR: Float32Array;
  private readonly chunkFrames: number;

  private streamOriginAudioTime = 0;
  private nextRenderSample = 0;
  private nextEventId = 1;
  private prevChordSignature = '';
  private prevRhythmFrets: Array<number | null> = [null, null, null, null, null, null];
  private activeRhythmIds: Array<number | undefined> = [undefined, undefined, undefined, undefined, undefined, undefined];
  private prevMelFret = 5;
  private prevMelString = 2;
  private melPickAlt = false;
  private disposed = false;

  constructor(module: WebAssembly.Module, sampleRate: number, chunkFrames = 2048) {
    this.sampleRate = Math.max(8000, Math.min(192000, Number.isFinite(sampleRate) ? sampleRate : 48000));
    this.chunkFrames = chunkFrames;
    this.rhythm = new GuitarPhysInstance(module, this.sampleRate, GuitarFactoryPreset.SteelDreadnought, RHYTHM_INITIAL_PARAMS);
    this.melody = new GuitarPhysInstance(module, this.sampleRate, GuitarFactoryPreset.SteelFingerstyle, MELODY_INITIAL_PARAMS);
    this.scratchRhyL = new Float32Array(chunkFrames);
    this.scratchRhyR = new Float32Array(chunkFrames);
    this.scratchMelL = new Float32Array(chunkFrames);
    this.scratchMelR = new Float32Array(chunkFrames);
  }

  /** Reset synthesis state and establish the audio-clock origin for the next stream. */
  startStream(originAudioTime: number): void {
    this.resetState();
    this.streamOriginAudioTime = originAudioTime;
    this.nextRenderSample = 0;
  }

  /** Reset all queued events and string waveguides immediately. */
  resetState(): void {
    this.rhythmQueue.length = 0;
    this.melodyQueue.length = 0;
    this.rhythm.reset();
    this.melody.reset();
    this.rng.reset(0x5A179C21);
    this.nextEventId = 1;
    this.prevChordSignature = '';
    this.prevRhythmFrets = [null, null, null, null, null, null];
    this.activeRhythmIds = [undefined, undefined, undefined, undefined, undefined, undefined];
    this.prevMelFret = 5;
    this.prevMelString = 2;
    this.melPickAlt = false;
  }

  get nextChunkAudioTime(): number {
    return this.streamOriginAudioTime + this.nextRenderSample / this.sampleRate;
  }

  get hasPendingWork(): boolean {
    return this.rhythmQueue.length > 0 || this.melodyQueue.length > 0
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
      this.rhythmQueue.push({
        sampleIndex: sample,
        event: { kind: 'controller', controllerId: CC_DAMPER, value: 1.0 }
      });
      this.rhythmQueue.push({
        sampleIndex: sample + 1,
        event: { kind: 'controller', controllerId: CC_DAMPER, value: 0.0 }
      });
      for (let i = 0; i < 6; i++) {
        const activeId = this.activeRhythmIds[i];
        if (activeId !== undefined) {
          this.rhythmQueue.push({
            sampleIndex: sample,
            event: { kind: 'noteOff', eventId: activeId, releaseVelocity: 0.85 }
          });
          this.activeRhythmIds[i] = undefined;
        }
      }
      return;
    }

    if (event.kind === 'rhythmBrush') {
      const brushNotes: GuitarNoteVoicing[] = event.guitarNotes && event.guitarNotes.length > 0
        ? [...event.guitarNotes]
        : [
          { string: 6, fret: 0, midi: 40 },
          { string: 5, fret: 0, midi: 45 },
          { string: 4, fret: 0, midi: 50 },
          { string: 3, fret: 0, midi: 55 },
          { string: 2, fret: 0, midi: 59 },
          { string: 1, fret: 0, midi: 64 }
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
        const hitTime = Math.min(audioWhen + hit.offsetSec, Math.max(audioWhen, endTimeLimit - 0.005));
        const eventId = this.nextEventId++;
        this.rhythmQueue.push({
          sampleIndex: this.toSample(hitTime),
          event: {
            kind: 'noteOn',
            eventId,
            pitchSemitones: hit.midi,
            velocity: hit.velocity,
            articulation: GuitarArticulation.Brush,
            string: hit.string,
            fret: hit.fret,
            pickDirection: hit.direction
          }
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
   * Render the next stereo chunk of `chunkFrames` samples.
   * Advances `nextRenderSample` by `chunkFrames`.
   */
  renderNextChunk(): {
    readonly startAudioTime: number;
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly silent: boolean;
  } {
    const startSample = this.nextRenderSample;
    const endSample = startSample + this.chunkFrames;
    const startAudioTime = this.streamOriginAudioTime + startSample / this.sampleRate;
    this.nextRenderSample = endSample;

    const rhyEvents = this.drainEventsForWindow(this.rhythmQueue, startSample, endSample);
    const melEvents = this.drainEventsForWindow(this.melodyQueue, startSample, endSample);

    const rhySilent = this.rhythm.renderFrames(this.chunkFrames, rhyEvents, this.scratchRhyL, this.scratchRhyR, 0);
    const melSilent = this.melody.renderFrames(this.chunkFrames, melEvents, this.scratchMelL, this.scratchMelR, 0);

    const left = new Float32Array(this.chunkFrames);
    const right = new Float32Array(this.chunkFrames);
    if (rhySilent && melSilent) {
      return { startAudioTime, left, right, silent: true };
    }

    // Studio acoustic guitar duo stereo mix (matching guitar-phys-cli song_guitardsl.rs):
    // Rhythm subtly left (-20%), Melody subtly right (+18%), clean soft ceiling.
    let peak = 0;
    for (let i = 0; i < this.chunkFrames; i++) {
      const l = this.scratchRhyL[i]! * 0.86 + this.scratchMelL[i]! * 0.80;
      const r = this.scratchRhyR[i]! * 0.72 + this.scratchMelR[i]! * 0.96;
      left[i] = l;
      right[i] = r;
      const absL = Math.abs(l);
      const absR = Math.abs(r);
      if (absL > peak) peak = absL;
      if (absR > peak) peak = absR;
    }

    if (peak > 0.94) {
      for (let i = 0; i < this.chunkFrames; i++) {
        left[i] = Math.tanh(left[i]! * 1.05) * 0.94;
        right[i] = Math.tanh(right[i]! * 1.05) * 0.94;
      }
    }

    return { startAudioTime, left, right, silent: peak < 1e-6 };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rhythmQueue.length = 0;
    this.melodyQueue.length = 0;
    this.rhythm.dispose();
    this.melody.dispose();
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
      this.rhythmQueue.push({
        sampleIndex: startSample,
        event: {
          kind: 'noteOn',
          eventId,
          pitchSemitones: midi,
          velocity: clamp(baseVel + 0.04, 0.25, 0.96),
          articulation,
          string: target?.string ?? event.stringAttack,
          fret: target?.fret,
          pickDirection: isDown ? GuitarPickDirection.Down : GuitarPickDirection.Up
        }
      });
      const idx = 6 - (target?.string ?? event.stringAttack);
      if (idx >= 0 && idx < 6) this.activeRhythmIds[idx] = eventId;
      const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);
      if (releaseTime !== undefined) {
        this.rhythmQueue.push({
          sampleIndex: Math.max(startSample + 1, this.toSample(releaseTime)),
          event: { kind: 'noteOff', eventId, releaseVelocity: 0.45 }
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
            this.rhythmQueue.push({
              sampleIndex: releaseSample,
              event: { kind: 'noteOff', eventId: oldId, releaseVelocity: 0.45 }
            });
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
      this.rhythmQueue.push({
        sampleIndex: this.toSample(audioWhen - 0.003),
        event: { kind: 'controller', controllerId: CC_PICK_POSITION, value: normPickPos }
      });

      const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);
      for (const hit of plan.hits) {
        const hitTime = Math.min(audioWhen + hit.offsetSec, Math.max(audioWhen, endTimeLimit - 0.004));
        const startSample = this.toSample(hitTime);
        const eventId = this.nextEventId++;
        this.rhythmQueue.push({
          sampleIndex: startSample,
          event: {
            kind: 'noteOn',
            eventId,
            pitchSemitones: hit.midi,
            velocity: hit.velocity,
            articulation,
            string: hit.string,
            fret: hit.fret,
            pickDirection: hit.direction
          }
        });
        if (hit.voicingKey >= 0 && hit.voicingKey < 6) {
          this.activeRhythmIds[hit.voicingKey] = eventId;
        }
        if (releaseTime !== undefined) {
          this.rhythmQueue.push({
            sampleIndex: Math.max(startSample + 1, this.toSample(releaseTime)),
            event: { kind: 'noteOff', eventId, releaseVelocity: 0.45 }
          });
        }
      }
      return;
    }

    // Fallback when a chord has symbolic midiNotes but no standard 6-string fingering:
    // spread voices naturally and let guitar-phys StringAllocator assign physical strings.
    const sorted = isDown
      ? [...midiNotes].sort((a, b) => a - b)
      : [...midiNotes].sort((a, b) => b - a);
    const spread = Math.min(0.024, Math.max(0.004, duration * 0.35));
    const denom = Math.max(1, sorted.length - 1);
    const releaseTime = this.rhythmReleaseTime(audioWhen, duration, event, endTimeLimit);

    for (let i = 0; i < sorted.length; i++) {
      const midi = sorted[i]!;
      const hitTime = Math.min(audioWhen + (i / denom) * spread, Math.max(audioWhen, endTimeLimit - 0.004));
      const startSample = this.toSample(hitTime);
      const eventId = this.nextEventId++;
      this.rhythmQueue.push({
        sampleIndex: startSample,
        event: {
          kind: 'noteOn',
          eventId,
          pitchSemitones: midi,
          velocity: clamp(baseVel * (1 - 0.08 * (i / denom)), 0.20, 0.96),
          articulation,
          pickDirection: isDown ? GuitarPickDirection.Down : GuitarPickDirection.Up
        }
      });
      if (releaseTime !== undefined) {
        this.rhythmQueue.push({
          sampleIndex: Math.max(startSample + 1, this.toSample(releaseTime)),
          event: { kind: 'noteOff', eventId, releaseVelocity: 0.45 }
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
      return undefined; // Let acoustic body & strings decay naturally until next chord/mute
    }
    // Natural acoustic sustain slightly past nominal beat unless clipped by next chord lift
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
      this.rhythmQueue.push({
        sampleIndex: startSample,
        event: {
          kind: 'noteOn',
          eventId,
          pitchSemitones: midi,
          velocity: event.accent ? 0.86 : 0.74,
          articulation,
          string: pos.string,
          fret: pos.fret,
          pickDirection: GuitarPickDirection.Down
        }
      });
      if (pos.string !== undefined) this.activeRhythmIds[6 - pos.string] = eventId;
      this.rhythmQueue.push({
        sampleIndex: Math.max(startSample + 1, this.toSample(releaseTime)),
        event: { kind: 'noteOff', eventId, releaseVelocity: 0.45 }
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

      this.melodyQueue.push({
        sampleIndex: startSample,
        event: {
          kind: 'noteOn',
          eventId,
          pitchSemitones: midi,
          velocity,
          articulation,
          string: pos.string,
          fret: pos.fret,
          pickDirection: direction
        }
      });

      this.melodyQueue.push({
        sampleIndex: Math.max(startSample + 1, this.toSample(releaseTime)),
        event: { kind: 'noteOff', eventId, releaseVelocity: 0.42 }
      });

      // Gentle singing vibrato on sustained melody notes
      if ((event.vibrato || duration >= 0.36) && !event.staccato) {
        const vibStart = audioWhen + Math.min(0.13, duration * 0.30);
        const vibEnd = Math.min(audioWhen + duration * 0.85, releaseTime - 0.02);
        if (vibEnd > vibStart + 0.04) {
          this.melodyQueue.push({
            sampleIndex: this.toSample(vibStart),
            event: { kind: 'vibrato', eventId, depthNorm: event.vibrato ? 0.62 : 0.40 }
          });
          this.melodyQueue.push({
            sampleIndex: this.toSample(vibEnd),
            event: { kind: 'vibrato', eventId, depthNorm: 0.0 }
          });
        }
      }
    }
  }

  private toSample(audioTime: number): number {
    const raw = Math.round((audioTime - this.streamOriginAudioTime) * this.sampleRate);
    return Math.max(this.nextRenderSample, raw);
  }

  private drainEventsForWindow(queue: QueuedEvent[], startSample: number, endSample: number): GuitarPhysRealtimeEvent[] {
    if (queue.length === 0) return [];
    const matched: GuitarPhysRealtimeEvent[] = [];
    let writeIdx = 0;
    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i]!;
      if (entry.sampleIndex < endSample) {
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
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly startAudioTime: number;
  readonly endAudioTime: number;
  cancelAt?: number;
}

/**
 * Shared streaming audition player for Inspector progression audition (both VS Code and Web SPA).
 * Uses the exact same `GuitarPhysDuoRenderer` and stereo `AudioBufferSourceNode` chunking as Preview.
 */
export class GuitarPhysAuditionPlayer {
  private renderer: GuitarPhysDuoRenderer | undefined;
  private scheduler: ReturnType<typeof setInterval> | undefined;
  private completionTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly activeChunks = new Set<ScheduledAudioChunk>();
  private events: readonly GuitarPhysEventInput[] = [];
  private nextEventIndex = 0;
  private audioStart = 0;
  private speed = 1;
  private durationSeconds = 0;
  private running = false;

  start(
    context: AudioContext,
    destination: AudioNode,
    module: WebAssembly.Module,
    events: readonly GuitarPhysEventInput[],
    durationSeconds: number,
    speedMultiplier: number,
    onComplete: () => void
  ): void {
    this.stop(context);
    if (!this.renderer || this.renderer.sampleRate !== context.sampleRate) {
      this.renderer?.dispose();
      this.renderer = new GuitarPhysDuoRenderer(module, context.sampleRate, 2048);
    }
    this.events = [...events].sort((a, b) => a.timeSeconds - b.timeSeconds);
    this.nextEventIndex = 0;
    this.speed = Math.max(0.25, Math.min(2, Number(speedMultiplier) || 1));
    this.durationSeconds = Math.max(0.05, Number(durationSeconds) || 0.5);
    this.audioStart = context.currentTime + 0.04;
    this.running = true;

    this.renderer.startStream(this.audioStart);
    const pump = (): void => {
      if (!this.running || !this.renderer) return;
      const now = context.currentTime;
      const horizon = now + 0.18;
      const endAudioTime = this.audioStart + this.durationSeconds / this.speed;
      if (this.renderer.nextChunkAudioTime < now - 0.1) {
        this.renderer.startStream(now);
      }

      while (this.nextEventIndex < this.events.length) {
        const ev = this.events[this.nextEventIndex]!;
        const when = this.audioStart + Math.max(0, Number(ev.timeSeconds) || 0) / this.speed;
        if (when >= horizon) break;
        this.nextEventIndex++;
        this.renderer.scheduleEvent(ev, when, this.speed, ev.tempoBpm ?? 120, endAudioTime + 0.35);
      }

      const maxRenderTime = Math.min(horizon, endAudioTime + 0.35);
      while (this.renderer.nextChunkAudioTime < maxRenderTime) {
        const chunk = this.renderer.renderNextChunk();
        if (chunk.silent) continue;
        this.scheduleChunk(context, destination, chunk.startAudioTime, chunk.left, chunk.right);
      }
    };

    pump();
    this.scheduler = setInterval(pump, 25);
    this.completionTimer = setTimeout(() => {
      if (!this.running) return;
      this.stop(context);
      onComplete();
    }, Math.max(1, this.durationSeconds * 1000 / this.speed + 250));
  }

  /** Fade out active chunks smoothly and clear timers/WASM state. Returns true if audio was playing. */
  stop(context?: AudioContext, fadeSeconds = 0.02): boolean {
    const hadChunks = this.activeChunks.size > 0;
    this.running = false;
    if (this.scheduler !== undefined) {
      clearInterval(this.scheduler);
      this.scheduler = undefined;
    }
    if (this.completionTimer !== undefined) {
      clearTimeout(this.completionTimer);
      this.completionTimer = undefined;
    }
    const now = context?.currentTime ?? 0;
    for (const chunk of [...this.activeChunks]) {
      if (chunk.cancelAt !== undefined) continue;
      const fadeEnd = chunk.startAudioTime >= now ? now : Math.min(now + fadeSeconds, chunk.endAudioTime);
      chunk.cancelAt = fadeEnd;
      try {
        if (fadeEnd > now) {
          chunk.gain.gain.cancelScheduledValues(now);
          chunk.gain.gain.setValueAtTime(Math.max(0, chunk.gain.gain.value), now);
          chunk.gain.gain.linearRampToValueAtTime(0, fadeEnd);
        }
        chunk.source.stop(fadeEnd);
      } catch {
        try { chunk.source.stop(now); } catch { /* already ended */ }
      }
    }
    this.activeChunks.clear();
    this.renderer?.resetState();
    return hadChunks;
  }

  dispose(context?: AudioContext): void {
    this.stop(context, 0);
    this.renderer?.dispose();
    this.renderer = undefined;
  }

  private scheduleChunk(
    context: AudioContext,
    destination: AudioNode,
    when: number,
    left: Float32Array,
    right: Float32Array
  ): void {
    const chunkDuration = left.length / context.sampleRate;
    const now = context.currentTime;
    const lateOffset = now - when;
    if (lateOffset >= chunkDuration) return;

    const buffer = context.createBuffer(2, left.length, context.sampleRate);
    buffer.getChannelData(0).set(left);
    buffer.getChannelData(1).set(right);
    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = 1;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(destination);

    const endAudioTime = when + chunkDuration;
    const entry: ScheduledAudioChunk = { source, gain, startAudioTime: when, endAudioTime };
    this.activeChunks.add(entry);
    source.onended = () => {
      this.activeChunks.delete(entry);
      try { source.disconnect(); } catch { /* disposed */ }
      try { gain.disconnect(); } catch { /* disposed */ }
    };
    try {
      if (lateOffset > 0) source.start(now, lateOffset);
      else source.start(when);
    } catch {
      this.activeChunks.delete(entry);
      try { source.disconnect(); gain.disconnect(); } catch { /* disposed */ }
    }
  }
}
