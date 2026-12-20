/** Source offsets are UTF-16, with an exclusive end. */
export interface SourceSpan { readonly startCol: number; readonly endCol: number }
export interface MeasureToken extends SourceSpan { readonly text: string }
export type LyricError = 'legacyMeasureLyricSyntax' | 'unterminatedMeasureLyric' | 'invalidMeasureLyricToken';
export type MeasureLyricToken =
  | { readonly kind: 'notLyric' }
  | { readonly kind: 'valid'; readonly text: string; readonly span: SourceSpan }
  | { readonly kind: 'invalid'; readonly code: LyricError; readonly span: SourceSpan };

export function parseMeasureLyricToken(token: string, startCol: number): MeasureLyricToken {
  const quote = token.indexOf('"');
  if (quote < 0) return { kind: 'notLyric' };
  const span = { startCol, endCol: startCol + token.length };
  const prefix = token.slice(0, quote);
  if (/[{[(]/.test(prefix)) return { kind: 'notLyric' };
  if (prefix === 'l:' || prefix === '~') return { kind: 'invalid', code: 'legacyMeasureLyricSyntax', span };
  if (prefix) return { kind: 'invalid', code: 'invalidMeasureLyricToken', span };
  let text = '';
  for (let i = 1; i < token.length; i++) {
    const ch = token[i];
    if (ch === '\\' && (token[i + 1] === '"' || token[i + 1] === '\\')) { text += token[++i]; continue; }
    if (ch === '"') {
      if (i !== token.length - 1) return { kind: 'invalid', code: 'invalidMeasureLyricToken', span };
      return { kind: 'valid', text, span };
    }
    text += ch;
  }
  return { kind: 'invalid', code: 'unterminatedMeasureLyric', span };
}

export function quoteMeasureLyric(text: string): string {
  if (/[\r\n]/.test(text)) throw new Error('Measure lyrics must be a single line');
  return '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/** Split top-level cells, retaining source offsets and treating quoted text as opaque. */
export function measureCellSpans(line: string): MeasureToken[] {
  const cells: MeasureToken[] = [];
  let start = 0, quote = '', escaped = false;
  const push = (end: number) => {
    let a = start, b = end;
    while (a < b && /\s/.test(line[a])) a++;
    while (b > a && /\s/.test(line[b - 1])) b--;
    if (a < b && ![':', ']', ':]'].includes(line.slice(a, b))) cells.push({ text: line.slice(a, b), startCol: a, endCol: b });
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"') { quote = ch; continue; }
    if (ch === '#' && i > 0 && /\s/.test(line[i - 1])) { push(i); return cells; }
    if (ch === '|') { push(i); start = i + 1; }
  }
  push(line.length);
  return cells;
}

/** Split a measure cell without splitting whitespace inside a quoted lyric. */
export function measureTokens(cell: MeasureToken): MeasureToken[] {
  const result: MeasureToken[] = [];
  let start = -1, quote = false, escaped = false;
  for (let i = 0; i <= cell.text.length; i++) {
    const ch = cell.text[i] ?? ' ';
    if (i === cell.text.length || (!quote && /\s/.test(ch))) {
      if (start >= 0) result.push({ text: cell.text.slice(start, i), startCol: cell.startCol + start, endCol: cell.startCol + i });
      start = -1;
      continue;
    }
    if (start < 0) start = i;
    if (quote && escaped) escaped = false;
    else if (quote && ch === '\\') escaped = true;
    else if (ch === '"') quote = !quote;
  }
  return result;
}

export function isMeasureLyricPosition(line: string, column: number): boolean {
  return measureCellSpans(line).flatMap(measureTokens).some(token =>
    token.startCol <= column && column < token.endCol &&
    parseMeasureLyricToken(token.text, token.startCol).kind !== 'notLyric');
}

/** Locate a trailing comment outside quoted text on a measure or TAB line. */
export function measureCommentStart(line: string): number {
  let quoted = '', escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quoted) quoted = '';
    } else if (ch === '"' || ch === "'") quoted = ch;
    else if (ch === '#' && i > 0 && /\s/.test(line[i - 1])) {
      let start = i - 1;
      while (start > 0 && /\s/.test(line[start - 1])) start--;
      return start;
    }
  }
  return -1;
}
