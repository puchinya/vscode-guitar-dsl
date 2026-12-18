import type { Exercise, ExerciseCheck, Fraction, ReadonlyDeep } from '@guitardsl/learning';
import type * as Core from '@guitardsl/core/index';

export type ExerciseCore = Pick<typeof Core, 'parseGuitarDsl' | 'getScorePropertyValues' | 'SCORE_PROPERTY_DEFINITIONS' | 'duration'>;
export type ExerciseResult = { status: 'pass' | 'fail' | 'invalid'; failedChecks: number[]; diagnostics: string[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const integer = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const fraction = (v: unknown, positive = false): v is Fraction =>
  record(v) && keys(v, ['n','d']) && integer(v.n, positive ? 1 : 0) && integer(v.d, 1);
const array = (v: unknown, test: (x: unknown) => boolean, nonempty = true): v is unknown[] =>
  Array.isArray(v) && (!nonempty || v.length > 0) && v.every(test);
const unique = (v: unknown[], key: string) => new Set(v.map(x => record(x) ? x[key] : undefined)).size === v.length;

/** The same strict schema is used by the catalog generator and runtime. */
export function validExerciseCheck(v: unknown, core: Pick<ExerciseCore, 'SCORE_PROPERTY_DEFINITIONS'>): v is ExerciseCheck {
  if (!record(v)) return false;
  const measure = () => integer(v.measure, 1);
  const pitch = (p: unknown) => record(p) && keys(p, ['step','alter','octave'])
    && typeof p.step === 'string' && ['c','d','e','f','g','a','b'].includes(p.step)
    && [-1,0,1].includes(p.alter as number) && integer(p.octave, 0, 9);
  switch (v.kind) {
    case 'measure-count': return keys(v, ['kind','count']) && integer(v.count, 1);
    // Existing catalog directions use zero-based measure indexes.
    case 'rhythm-directions': return keys(v, ['kind','measure','directions']) && integer(v.measure, 0)
      && array(v.directions, x => ['down','up','rest'].includes(x as string));
    case 'score-property': return keys(v, ['kind','key','value']) && typeof v.value === 'string'
      && core.SCORE_PROPERTY_DEFINITIONS.some(d => d.id === v.key);
    case 'chord-sequence': return keys(v, ['kind','measure','chords']) && measure() && array(v.chords, c =>
      record(c) && keys(c, ['name','beat'], ['label']) && typeof c.name === 'string' && c.name.length > 0
      && (!Object.hasOwn(c,'label') || typeof c.label === 'string' && c.label.length > 0) && fraction(c.beat));
    case 'rhythm-lengths': return keys(v, ['kind','measure','beats']) && measure() && array(v.beats, x => fraction(x, true));
    case 'melody-sequence': return keys(v, ['kind','measure','notes']) && measure() && array(v.notes, n =>
      record(n) && keys(n, ['pitches','beats']) && fraction(n.beats, true) && array(n.pitches, pitch, false)
      && new Set(n.pitches.map(p => JSON.stringify([(p as Record<string, unknown>).step,(p as Record<string, unknown>).alter,(p as Record<string, unknown>).octave]))).size === n.pitches.length);
    case 'tab-sequence': return keys(v, ['kind','measure','voice','beats']) && measure() && integer(v.voice, 1, 4)
      && array(v.beats, b => record(b) && keys(b, ['positions','beats']) && fraction(b.beats, true)
        && array(b.positions, p => record(p) && keys(p, ['string','fret']) && integer(p.string, 1, 6)
          && (p.fret === null || integer(p.fret, 0)), false) && unique(b.positions, 'string'));
    case 'play-order': return keys(v, ['kind','occurrences']) && array(v.occurrences, o => record(o)
      && keys(o, ['measure'], ['lyricVerse']) && integer(o.measure, 1)
      && (!Object.hasOwn(o,'lyricVerse') || integer(o.lyricVerse, 1)));
    default: return false;
  }
}

const equalFraction = (a: Fraction | undefined, b: Fraction | undefined) =>
  !!a && !!b && fraction(a) && fraction(b) && BigInt(a.n) * BigInt(b.d) === BigInt(b.n) * BigInt(a.d);
const same = <A,B>(a: readonly A[], b: readonly B[], test: (x: A, y: B) => boolean) =>
  a.length === b.length && a.every((x,i) => test(x,b[i]));

function matches(source: string, score: ReturnType<typeof Core.parseGuitarDsl>, check: ExerciseCheck, core: ExerciseCore): boolean {
  if (check.kind === 'measure-count') return score.measures.length === check.count;
  if (check.kind === 'score-property') {
    const p = core.getScorePropertyValues(source, score).find(x => x.id === check.key);
    return !!p && p.defined && !p.invalid && p.value === check.value;
  }
  if (check.kind === 'play-order') return score.playOrder.valid && same(score.playOrder.occurrences, check.occurrences,
    (a,b) => a.measureIndex + 1 === b.measure && a.lyricVerse === b.lyricVerse);
  const measure = score.measures[check.kind === 'rhythm-directions' ? check.measure : check.measure - 1];
  if (!measure) return false;
  switch (check.kind) {
    case 'rhythm-directions': return same(measure.rhythms, check.directions, (r,d) =>
      [r.isRest,r.down,r.up].filter(Boolean).length === 1 && (d === 'rest' ? r.isRest : d === 'down' ? r.down : r.up));
    case 'chord-sequence': return same(measure.chords, check.chords, (a,b) => a.name === b.name && a.label === b.label)
      && same(measure.chordBeatOffsets, check.chords, (a,b) => equalFraction(a,b.beat));
    case 'rhythm-lengths': return same(measure.rhythms, check.beats, (r,b) =>
      equalFraction(core.duration.parseRhythmDuration(r.duration)?.beats, b));
    case 'melody-sequence': return same(measure.melody ?? [], check.notes, (n,b) => {
      const pitches = n.isRest ? [] : n.pitches ?? (n.pitch ? [n.pitch] : []);
      const order = (p: {step:string; alter:number; octave:number}) => p.step + ':' + p.alter + ':' + p.octave;
      return equalFraction(n.beats,b.beats) && same([...pitches].sort((a,c)=>order(a).localeCompare(order(c))),
        [...b.pitches].sort((a,c)=>order(a).localeCompare(order(c))), (a,c)=>order(a) === order(c));
    });
    case 'tab-sequence': {
      const voice = measure.tabVoices?.find(v => v.voice === check.voice);
      return !!voice && same(voice.beats, check.beats, (a,b) => equalFraction(a.duration.beats,b.beats)
        && same([...a.notes].sort((x,y)=>x.string-y.string), [...b.positions].sort((x,y)=>x.string-y.string),
          (x,y)=>x.string === y.string && (x.dead ? null : x.fret) === y.fret));
    }
  }
}

export function evaluateChecks(source: string, score: ReturnType<typeof Core.parseGuitarDsl>, checks: readonly ReadonlyDeep<ExerciseCheck>[], core: ExerciseCore): ExerciseResult {
  try {
    if (score.diagnostics.length) return { status: 'invalid', failedChecks: [], diagnostics: score.diagnostics.map(d => d.code) };
    if (!Array.isArray(checks) || !checks.length) return { status: 'invalid', failedChecks: [], diagnostics: ['invalid-checks'] };
    const failedChecks: number[] = [];
    const diagnostics: string[] = [];
    checks.forEach((check, i) => {
      if (!validExerciseCheck(check, core)) { failedChecks.push(i); diagnostics.push('invalid-check:' + i); }
      else if (!matches(source, score, check as ExerciseCheck, core)) failedChecks.push(i);
    });
    return { status: diagnostics.length ? 'invalid' : failedChecks.length ? 'fail' : 'pass', failedChecks, diagnostics };
  } catch { return { status: 'invalid', failedChecks: [], diagnostics: ['evaluation-error'] }; }
}
export function evaluateExercise(source: string, exercise: ReadonlyDeep<Pick<Exercise,'checks'>>, core: ExerciseCore): ExerciseResult {
  try { return evaluateChecks(source, core.parseGuitarDsl(source), exercise.checks, core); }
  catch { return { status: 'invalid', failedChecks: [], diagnostics: ['parse-error'] }; }
}
