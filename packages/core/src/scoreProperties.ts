import { parseGuitarDsl, type HeaderLine, type ParsedScore } from './compiler';
import { fcmp, frac, parseNoteValue } from './duration';
import { splitHeaderValue } from './headerValue';
import { parseKeySignature, parseBpm, parseFeel, parseTimeSignature } from './scoreEvents';
import { parseCapoValue } from './capo';
import { parseTuningValue } from './instrumentModel';
import { spliceSourceOffsets, type SourceOffsetEdit } from './sourceEdits';

export type PropertyKey = 'title' | 'artist' | 'memo' | 'key' | 'bpm' | 'time' | 'feel' | 'pickup' | 'capo'
  | 'tuning' | 'measures_per_row' | 'show_rhythm' | 'style_font_size' | 'style_title_size'
  | 'style_chord_size' | 'style_lyric_size' | 'style_section_size';
export type ScorePropertyId = PropertyKey;

export type ScorePropertyInput = string;
export type ScorePropertyControl = 'text' | 'number' | 'select' | 'checkbox';

export interface ScorePropertyDefinition {
  readonly id: ScorePropertyId;
  readonly header: string;
  readonly aliases: readonly string[];
  readonly defaultValue: string;
  readonly control: ScorePropertyControl;
  readonly options?: readonly string[];
  readonly readOnly?: boolean;
}

export const SCORE_PROPERTY_DEFINITIONS: readonly ScorePropertyDefinition[] = [
  { id: 'title', header: 'title', aliases: [], defaultValue: 'Guitar Rhythm Score', control: 'text' },
  { id: 'artist', header: 'artist', aliases: [], defaultValue: '', control: 'text' },
  { id: 'memo', header: 'memo', aliases: [], defaultValue: '', control: 'text' },
  { id: 'key', header: 'key', aliases: ['original_key'], defaultValue: 'C', control: 'select', options: ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'] },
  { id: 'bpm', header: 'bpm', aliases: ['tempo'], defaultValue: '90', control: 'number' },
  { id: 'time', header: 'time', aliases: ['time_signature', 'meter'], defaultValue: '4/4', control: 'select', options: ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '9/8', '12/8'] },
  { id: 'feel', header: 'feel', aliases: [], defaultValue: 'straight', control: 'select', options: ['straight', 'swing', 'shuffle'] },
  { id: 'pickup', header: 'pickup', aliases: [], defaultValue: '', control: 'select', options: ['', '1', '2', '4', '8', '16', '4.', '8.', '8+16'] },
  { id: 'capo', header: 'capo', aliases: [], defaultValue: '0', control: 'select', options: Array.from({ length: 13 }, (_, i) => String(i)), readOnly: true },
  { id: 'tuning', header: 'tuning', aliases: [], defaultValue: 'Standard', control: 'select', options: ['Standard', 'Drop D', 'DADGAD', 'Open G', 'Open D'] },
  { id: 'measures_per_row', header: 'measures_per_row', aliases: ['bars_per_row'], defaultValue: '4', control: 'select', options: ['1', '2', '3', '4', '5', '6', '7', '8'] },
  { id: 'show_rhythm', header: 'show_rhythm', aliases: ['rhythm'], defaultValue: 'true', control: 'checkbox' },
  { id: 'style_font_size', header: 'style_font_size', aliases: ['font_size', 'text_size'], defaultValue: '10pt', control: 'text' },
  { id: 'style_title_size', header: 'style_title_size', aliases: ['title_size'], defaultValue: '20pt', control: 'text' },
  { id: 'style_chord_size', header: 'style_chord_size', aliases: ['chord_size'], defaultValue: '15px', control: 'text' },
  { id: 'style_lyric_size', header: 'style_lyric_size', aliases: ['lyric_size'], defaultValue: '10px', control: 'text' },
  { id: 'style_section_size', header: 'style_section_size', aliases: ['section_size'], defaultValue: '9.5px', control: 'text' }
];

const definitionById = new Map(SCORE_PROPERTY_DEFINITIONS.map(item => [item.id, item]));
const normalizedHeader = (key: string): string => key.toLowerCase().replace(/^style_/, '').replace(/^text_size$/, 'font_size');
const aliasesById = (definition: ScorePropertyDefinition): Set<string> => new Set([definition.header, ...definition.aliases].map(normalizedHeader));

export interface ScorePropertyValue {
  readonly id: ScorePropertyId;
  readonly value: string;
  readonly defaultValue: string;
  readonly defined: boolean;
  readonly control: ScorePropertyControl;
  readonly options?: readonly string[];
  readonly readOnly?: boolean;
  readonly invalid?: boolean;
}

export type ScorePropertyEditRequest =
  | { readonly key: PropertyKey; readonly kind: 'set'; readonly value: ScorePropertyInput }
  | { readonly key: PropertyKey; readonly kind: 'reset' };

function valueFromScore(id: ScorePropertyId, score: ParsedScore): string {
  switch (id) {
    case 'title': return score.title;
    case 'artist': return score.artist;
    case 'memo': return score.memo;
    case 'key': return score.originalKey;
    case 'bpm': return score.bpm;
    case 'time': return `${score.timeSignature.numerator}/${score.timeSignature.denominator}${isDefaultGrouping(score.timeSignature.groups, score.timeSignature.numerator, score.timeSignature.denominator) ? '' : `(${score.timeSignature.groups.join('+')})`}`;
    case 'feel': return score.feel;
    case 'pickup': return '';
    case 'capo': return score.capo;
    case 'tuning': return score.tuning.preset ?? 'Standard';
    case 'measures_per_row': return String(score.measuresPerRow);
    case 'show_rhythm': return String(score.showRhythm);
    case 'style_font_size': return `${score.style.fontSize ?? 10}pt`;
    case 'style_title_size': return `${score.style.titleSize ?? 20}pt`;
    case 'style_chord_size': return `${score.style.chordSize ?? 15}px`;
    case 'style_lyric_size': return `${score.style.lyricSize ?? 10}px`;
    case 'style_section_size': return `${score.style.sectionSize ?? 9.5}px`;
  }
}

function isDefaultGrouping(groups: readonly number[], numerator: number, denominator: number): boolean {
  const defaultGroups = denominator === 8 || denominator === 16
    ? numerator > 3 && numerator % 3 === 0 ? Array(numerator / 3).fill(3) as number[] : Array(numerator).fill(1) as number[]
    : numerator >= 5 && numerator % 2 === 1 ? [...Array((numerator - 3) / 2).fill(2), 3] as number[] : Array(numerator).fill(1) as number[];
  return groups.length === defaultGroups.length && groups.every((value, index) => value === defaultGroups[index]);
}

function findPropertyHeaders(score: ParsedScore, id: ScorePropertyId): HeaderLine[] {
  const definition = definitionById.get(id)!;
  const accepted = aliasesById(definition);
  return (score.headerLines ?? []).filter(line => accepted.has(normalizedHeader(line.key)));
}

export function getScorePropertyValues(source: string, score = parseGuitarDsl(source)): readonly ScorePropertyValue[] {
  return SCORE_PROPERTY_DEFINITIONS.map(definition => {
    const headers = findPropertyHeaders(score, definition.id);
    const headerRange = headers[0] ? headerValueOffsets(source, headers[0]) : undefined;
    const rawValue = headerRange ? splitHeaderValue(source.slice(headerRange.start, headerRange.end)).value : undefined;
    const rhythmValid = rawValue === undefined || ['true', 'on', 'yes', '1', 'false', 'off', 'no', '0'].includes(rawValue.toLowerCase());
    const value = definition.id === 'show_rhythm' && rhythmValid ? String(score.showRhythm)
      : rawValue !== undefined ? rawValue
        : valueFromScore(definition.id, score);
    const validationValue = definition.id === 'show_rhythm' && rawValue !== undefined && rhythmValid
      ? String(['true', 'on', 'yes', '1'].includes(rawValue.toLowerCase())) : rawValue;
    const invalid = headers.length > 1 || (headers.length > 0 && (
      !headerRange || (score.firstBodyLine !== undefined && headers[0].line >= score.firstBodyLine)
      || validationValue !== undefined && validateValue(definition.id, validationValue, score) !== undefined
    ));
    return {
      id: definition.id, value, defaultValue: definition.defaultValue, defined: headers.length > 0,
      control: definition.control, ...(definition.options ? { options: definition.options } : {}),
      ...(definition.readOnly ? { readOnly: true } : {}), ...(invalid ? { invalid: true } : {})
    };
  });
}

/** Builds the canonical property projection from a host-parsed score and its exact source. */
export function buildScoreProperties(source: string, score: ParsedScore): readonly ScorePropertyValue[] {
  return getScorePropertyValues(source, score);
}

export type ScorePropertyValidationCode = 'invalidValue' | 'invalidProperty' | 'duplicateHeader' | 'headerInsideBody' | 'staleSource' | 'postconditionFailed';
export type ScorePropertyEditResult =
  | { readonly ok: true; readonly edits: readonly SourceOffsetEdit[]; readonly resultingSource: string; readonly text: string }
  | { readonly ok: false; readonly code: ScorePropertyValidationCode; readonly detail: string };

function validateValue(id: ScorePropertyId, value: ScorePropertyInput, score: ParsedScore): string | undefined {
  const text = value;
  if (/\r|\n/.test(text)) return 'A property value must fit on one line.';
  if (['title', 'artist', 'memo'].includes(id)) return /\s+#/.test(text) ? 'A value containing a trailing comment marker cannot be represented.' : undefined;
  if (id === 'key') return parseKeySignature(text) === null ? 'Enter a supported major or minor key.' : undefined;
  if (id === 'bpm') return parseBpm(text) === null ? 'Enter a positive BPM value.' : undefined;
  if (id === 'time') return !parseTimeSignature(text).ok ? 'Enter a supported time signature.' : undefined;
  if (id === 'feel') return parseFeel(text) === null ? 'Choose straight, swing, or shuffle.' : undefined;
  if (id === 'pickup') {
    if (text === '') return 'Choose an explicit note value or reset pickup to unspecified.';
    const pickup = parseNoteValue(text);
    if (!pickup) return 'Enter a supported note value.';
    const measure = frac(score.timeSignature.numerator * 4, score.timeSignature.denominator);
    return fcmp(pickup.beats, measure) < 0 ? undefined : 'Pickup must be shorter than the opening measure.';
  }
  if (id === 'capo') return parseCapoValue(text) === null ? 'Choose a capo from 0 through 12.' : undefined;
  if (id === 'tuning') return !parseTuningValue(text).ok ? 'Enter a supported tuning or six pitches.' : undefined;
  if (id === 'measures_per_row') return /^[1-8]$/.test(text) ? undefined : 'Choose a value from 1 through 8.';
  if (id === 'show_rhythm') return text === 'true' || text === 'false' ? undefined : 'Choose whether rhythm notation is shown.';
  if (id.startsWith('style_')) {
    const size = Number.parseFloat(text);
    return /^(?:[0-9]+(?:\.[0-9]+)?)(?:px|pt)$/.test(text) && Number.isFinite(size) && size > 0
      ? undefined : 'Enter a positive font size using px or pt.';
  }
  return undefined;
}

function lineOffsets(source: string): { starts: number[]; ends: number[] } {
  const starts = [0];
  const ends: number[] = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') { ends.push(i > 0 && source[i - 1] === '\r' ? i - 1 : i); starts.push(i + 1); }
  }
  ends.push(source.length);
  return { starts, ends };
}

function lineEndingNear(source: string, offset: number): string {
  for (let index = offset; index < source.length; index++) {
    if (source[index] === '\n') return index > 0 && source[index - 1] === '\r' ? '\r\n' : '\n';
  }
  for (let index = Math.min(offset - 1, source.length - 1); index >= 0; index--) {
    if (source[index] === '\n') return index > 0 && source[index - 1] === '\r' ? '\r\n' : '\n';
  }
  return '\n';
}

function headerValueOffsets(source: string, header: HeaderLine): { start: number; end: number } | undefined {
  const offsets = lineOffsets(source);
  const lineStart = offsets.starts[header.line];
  if (lineStart === undefined) return undefined;
  return { start: lineStart + header.valueStart, end: lineStart + header.valueEnd };
}

/** Plans one source-preserving property update or reset against the host's parsed score. */
export function planScorePropertyEdit(source: string, score: ParsedScore, request: ScorePropertyEditRequest): ScorePropertyEditResult {
  const id = request.key;
  const input = request.kind === 'reset' ? undefined : request.value;
  const definition = definitionById.get(id);
  if (!definition || definition.readOnly) return { ok: false, code: 'invalidProperty', detail: 'This property cannot be edited directly.' };
  const removing = input === undefined;
  if (!removing && typeof input !== 'string') return { ok: false, code: 'invalidValue', detail: 'Property value must be text.' };
  const text = removing ? '' : input;
  if (!removing) {
    const reason = validateValue(id, input!, score);
    if (reason) return { ok: false, code: 'invalidValue', detail: reason };
  }
  const headers = findPropertyHeaders(score, id);
  if (headers.length > 1) return { ok: false, code: 'duplicateHeader', detail: 'More than one header or alias defines this property.' };
  const header = headers[0];
  if (header && score.firstBodyLine !== undefined && header.line >= score.firstBodyLine) {
    return { ok: false, code: 'headerInsideBody', detail: 'The matching header is inside the score body.' };
  }
  if (removing && !header) return { ok: true, edits: [], resultingSource: source, text: source };
  if (!removing && !header && text === definition.defaultValue) return { ok: true, edits: [], resultingSource: source, text: source };
  if (header && !removing) {
    const range = headerValueOffsets(source, header);
    if (!range) return { ok: false, code: 'staleSource', detail: 'The parser returned a stale header span.' };
    const current = source.slice(range.start, range.end).trim();
    if (current === text) return { ok: true, edits: [], resultingSource: source, text: source };
  }

  const offsets = lineOffsets(source);
  let edit: { start: number; end: number; expected: string; text: string };
  if (header) {
    const start = offsets.starts[header.line] ?? -1;
    const end = offsets.ends[header.line] ?? -1;
    const rawLine = source.slice(start, end);
    const indent = rawLine.match(/^\s*/)?.[0] ?? '';
    const valueStartInLine = header.valueStart - start;
    const rawValue = rawLine.slice(valueStartInLine);
    const valueParts = splitHeaderValue(rawValue);
    const hasComment = valueParts.source.length < rawValue.length;
    const commentIndex = hasComment ? rawValue.indexOf('#', valueParts.source.length) : -1;
    if (removing) {
      if (commentIndex >= 0) {
        const hashAt = valueStartInLine + commentIndex;
        edit = { start: start + indent.length, end: start + hashAt, expected: rawLine.slice(indent.length, hashAt), text: '' };
      } else {
        const lineEndWithNewline = end < source.length ? (source[end] === '\r' ? end + 2 : end + 1) : end;
        const removeStart = start === 0 && source.charCodeAt(0) === 0xfeff ? start + 1 : start;
        edit = { start: removeStart, end: lineEndWithNewline, expected: source.slice(removeStart, lineEndWithNewline), text: '' };
      }
    } else {
      const range = headerValueOffsets(source, header);
      if (!range) return { ok: false, code: 'staleSource', detail: 'The parser returned a stale header span.' };
      const currentSpan = source.slice(range.start, range.end);
      const suffix = source.slice(range.end, end);
      const replacement = hasComment && suffix.startsWith('#') && !/[ \t]$/.test(text) ? `${text} ` : text;
      edit = { start: range.start, end: range.end, expected: currentSpan, text: replacement };
      if (valueStartInLine < 0) return { ok: false, code: 'staleSource', detail: 'The parser returned a stale header span.' };
    }
  } else {
    const legalHeaderLines = (score.headerLines ?? []).filter(line => score.firstBodyLine === undefined || line.line < score.firstBodyLine);
    const lastHeaderLine = legalHeaderLines.reduce<number | undefined>((last, line) => last === undefined ? line.line : Math.max(last, line.line), undefined);
    const bomOffset = source.charCodeAt(0) === 0xfeff ? 1 : 0;
    let insertAt = bomOffset;
    let prefix = '';
    let insertionEol: string | undefined;
    if (lastHeaderLine !== undefined) {
      const lineEnd = offsets.ends[lastHeaderLine] ?? source.length;
      const terminatorEnd = source[lineEnd] === '\r' ? lineEnd + 2 : source[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
      if (terminatorEnd > lineEnd) {
        insertAt = terminatorEnd;
        insertionEol = source[lineEnd] === '\r' ? '\r\n' : '\n';
      }
      else { insertAt = lineEnd; prefix = lineEndingNear(source, lineEnd); }
    }
    const eol = insertionEol ?? lineEndingNear(source, insertAt);
    const after = source.slice(insertAt);
    const suffix = after.length > 0 ? eol : '';
    const insert = `${prefix}${definition.header}: ${text}${suffix}`;
    edit = { start: insertAt, end: insertAt, expected: '', text: insert };
  }
  const result = spliceSourceOffsets(source, [edit]);
  if (!result.ok) return { ok: false, code: 'staleSource', detail: result.detail };
  const reparsed = parseGuitarDsl(result.text);
  const afterHeaders = findPropertyHeaders(reparsed, id);
  if (removing) {
    if (afterHeaders.length !== 0) return { ok: false, code: 'postconditionFailed', detail: 'The property header remained after reset.' };
  } else {
    if (afterHeaders.length !== 1 || sourceValueAfterEdit(result.text, reparsed, id) !== text) {
      return { ok: false, code: 'postconditionFailed', detail: 'The edited property did not round-trip through the parser.' };
    }
  }
  return { ok: true, edits: [edit], resultingSource: result.text, text: result.text };
}

function sourceValueAfterEdit(source: string, score: ParsedScore, id: ScorePropertyId): string {
  const header = findPropertyHeaders(score, id)[0];
  const range = header ? headerValueOffsets(source, header) : undefined;
  return range ? splitHeaderValue(source.slice(range.start, range.end)).value : '';
}
