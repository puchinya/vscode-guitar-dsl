import * as assert from 'assert';
import { parseGuitarDsl, expandMeasureRepeat } from '../../src/compiler';
import { measureAtColumn, parseMeasureLyricToken, quoteMeasureLyric } from '../../src/measureLyrics';
import { getSystemGeometry } from '../../src/render/layout';
import { renderContinuousSvg, renderScoreSheets } from '../../src/render/svg';
import { guitarDslToInterchange, interchangeToGuitarDsl } from '../../src/interchange';
import { exportGp78, planGp78ChordStrum } from '../../src/gp78';
import { getBundledFontFiles, renderScorePdf } from '../../src/pdf';

describe('quoted measure lyrics (Issue #232)', () => {
  it('uses only unquoted barlines and comments for repeat and ending flags', () => {
    const flags = (source: string) => {
      const score = parseGuitarDsl(source);
      return { measures: score.measures.map(m => [m.lyric, m.repeatStart, m.repeatEnd, m.doubleEnd, m.finalEnd]),
        diagnostics: score.diagnostics.map(d => d.code) };
    };
    for (const source of ['|: C 1.d "words" :|]', '| C 1.d "words" ||', '|: "words" C 1.d :|']) {
      assert.deepStrictEqual(flags(source + ' # comment'), flags(source));
    }
    assert.deepStrictEqual(flags('|: C 1.d "words" :|]').measures, [['words', true, true, false, true]]);
    assert.deepStrictEqual(flags('| C 1.d "words" ||').measures, [['words', false, false, true, false]]);
    const source = '| C 1.d "unfinished:|]  \n| G "ok" |';
    const score = parseGuitarDsl(source);
    const errors = score.diagnostics.filter(d => d.severity === 'error');
    assert.deepStrictEqual(errors.map(d => d.code), ['unterminatedMeasureLyric']);
    assert.strictEqual(errors[0].endCol, source.split('\n')[0].length);
    assert.strictEqual(score.measures[0].repeatEnd, false);
    assert.strictEqual(score.measures[0].finalEnd, false);
    assert.strictEqual(score.measures[1].lyric, 'ok');
  });

  it('maps cursor positions through quoted pipes and merged physical cells', () => {
    for (const line of ['| C 1.d "words | more"   | G 1.d |', '| C 1.d "words more"   | G 1.d |',
      '| C "words | more" | 1.d | G 1.d |']) {
      const score = parseGuitarDsl(line);
      const spans = score.measureSourceSpans ?? [];
      const afterLyric = line.indexOf('"', line.indexOf('"') + 1) + 1;
      assert.strictEqual(measureAtColumn(line, afterLyric, 0, spans), 0);
      assert.strictEqual(measureAtColumn(line, line.indexOf('G 1.d') + 3, 0, spans), 1);
      if (line.includes('| 1.d')) assert.strictEqual(measureAtColumn(line, line.indexOf('1.d'), 0, spans), 0);
    }
  });

  it('maps lyric-only, empty and merged cells without widening music spans', () => {
    const source = '| "only" | G 1.d   | Am |\n| F | 4.d 4.d 4.d 4.d |   |';
    const score = parseGuitarDsl(source);
    const spans = score.measureSourceSpans ?? [];
    const [first, second] = source.split('\n');
    assert.deepStrictEqual(spans.map(span => [span.line, span.cellRanges.length]), [[0, 1], [0, 1], [0, 1], [1, 2]]);
    assert.strictEqual(spans[0].startCol, spans[0].endCol);
    for (const [column, expected] of [[first.indexOf('"', first.indexOf('"') + 1) + 1, 0],
      [first.indexOf('1.d') + 4, 1], [first.indexOf('Am') + 2, 2]]) {
      assert.strictEqual(measureAtColumn(first, column, 0, spans), expected);
    }
    assert.strictEqual(measureAtColumn(second, second.indexOf('F') + 1, 1, spans), 3);
    assert.strictEqual(measureAtColumn(second, second.indexOf('4.d') + 3, 1, spans), 3);
    assert.strictEqual(measureAtColumn(second, second.lastIndexOf('   ') + 1, 1, spans), 4);
  });

  it('preserves the existing TAB geometry for multiple syllable verses without visible measure lyrics', () => {
    for (const size of [8, 48]) {
      const score = parseGuitarDsl(`lyric_size: ${size}\n| C |\ntab: | 6f0/1 |\nlyr: la\nlyr: second`);
      const geometry = getSystemGeometry(score.measures, score);
      const lineHeight = Math.round(size * 1.5 * 100) / 100;
      assert.strictEqual(geometry.tabLyricLineHeight, lineHeight);
      assert.strictEqual(geometry.tabLyricBaseline, 150);
      assert.strictEqual(geometry.unitHeight, Math.max(140, 150 + lineHeight + 8 + 12)
        - geometry.lift + geometry.annotationTop + geometry.annotationBottom);
      const svg = renderContinuousSvg(score);
      const lyrics = [...svg.matchAll(/class="tab-lyric"[^>]* y="([\d.]+)"/g)];
      assert.strictEqual(lyrics.length, 2);
      assert.strictEqual(Number(lyrics[1][1]) - Number(lyrics[0][1]), lineHeight);
    }
  });

  it('reserves ink and a gap for large TAB measure lyrics before the next staff', () => {
    for (const size of [8, 48]) {
      const score = parseGuitarDsl(`lyric_size: ${size}\nshow_rhythm: true\n@dynamic: mf\n| C 1.d |\ntab: | 1f0/2 6f12/2 "TEST" |`);
      const geometry = getSystemGeometry(score.measures, score);
      const baseline = geometry.tabLyricBaseline - geometry.tabOffset;
      assert.ok(baseline - size * 0.9 >= geometry.tabStaffHeight + 7.9);
      assert.ok(geometry.finalRhythmOffset + 70 > geometry.tabLyricBaseline + size * 0.25 + 4);
      assert.ok(geometry.dynamicsBaseline - geometry.annotationTop + geometry.lift
        > geometry.tabLyricBaseline + size * 0.25 + 4);
      const svg = renderContinuousSvg(score);
      const match = /class="tab-measure-lyric"[^>]* y="([\d.]+)" font-size="([\d.]+)"/.exec(svg);
      assert.ok(match);
      assert.ok(Math.abs(Number(match[1]) - baseline) < 0.01);
      assert.strictEqual(Number(match[2]), size);
    }
    const plain = parseGuitarDsl('| C |\ntab: | 6f0/1 |\nlyr: la');
    const large = parseGuitarDsl('lyric_size: 48\n| C |\ntab: | 6f0/1 |\nlyr: la');
    assert.strictEqual(getSystemGeometry(plain.measures, plain).tabLyricBaseline,
      getSystemGeometry(large.measures, large).tabLyricBaseline);
  });

  it('breaks syllable extensions and hyphens at visible TAB measure lyrics', () => {
    for (const first of ['la', 'sun-']) {
      const score = parseGuitarDsl(`| C | G | Am |\ntab: | 2f5/1 |\nlyr: ${first}\ntab: | 2f7/1 "between" |\ntab: | 2f8/1 |\nlyr: _`);
      const svg = renderContinuousSvg(score);
      assert.ok(svg.includes('>between</text>'));
      assert.ok(!svg.includes('class="tab-lyric-extension"'));
      assert.ok(!svg.includes('class="tab-lyric-hyphen"'));
    }
    const ordinary = renderContinuousSvg(parseGuitarDsl('| C | G |\ntab: | 2f5/1 | 2f8/1 |\nlyr: sun- | _'));
    assert.ok(ordinary.includes('class="tab-lyric-extension"'));
  });
  it('decodes escapes and preserves punctuation and whitespace', () => {
    const text = '  C | # % $riff "hi" \\ path  ';
    const token = quoteMeasureLyric(text);
    assert.deepStrictEqual(parseMeasureLyricToken(token, 7), {
      kind: 'valid', text, span: { startCol: 7, endCol: 7 + token.length }
    });
    assert.throws(() => quoteMeasureLyric('a\nb'));
    const source = '| C 4.d 4.d 4.d 4.d ' + token + ' | G "next" | # comment';
    const score = parseGuitarDsl(source);
    assert.deepStrictEqual(score.diagnostics.filter(d => d.severity === 'error'), []);
    assert.deepStrictEqual(score.measures.map(m => m.lyric), [text, 'next']);
    assert.strictEqual(score.measures[0].rhythms.length, 4);
  });

  it('preserves source spans through two-cell merging and interleaved lyrics', () => {
    const source = '| "C 4.d" C | 2.d "2.d" 2.u |';
    const score = parseGuitarDsl(source);
    assert.strictEqual(score.measures.length, 1);
    assert.strictEqual(score.measures[0].lyric, 'C 4.d');
    assert.ok(score.diagnostics.some(d => d.code === 'duplicateMeasureLyric'));
    assert.strictEqual(score.measures[0].rhythmSource, undefined);
    assert.strictEqual(score.chordTokens[0].startCol, source.indexOf(' C |') + 1);
    assert.deepStrictEqual(score.codeActionTokens.filter(t => t.kind === 'rhythm').map(t => source.slice(t.startCol, t.endCol)), ['2.d', '2.u']);
  });

  it('rejects legacy, adjacent, duplicate and unterminated tokens with line recovery', () => {
    const score = parseGuitarDsl('| C l:"G | fake" ~"old" C"bad" "one" "two" |\n| G "unfinished | fake\n| Am "ok" |');
    assert.deepStrictEqual(score.diagnostics.filter(d => d.severity === 'error').map(d => d.code), [
      'legacyMeasureLyricSyntax', 'legacyMeasureLyricSyntax', 'invalidMeasureLyricToken', 'duplicateMeasureLyric', 'unterminatedMeasureLyric'
    ]);
    assert.deepStrictEqual(score.measures.map(m => m.lyric), ['one', '', 'ok']);
  });

  it('keeps repeat lyrics local and TAB syllables independent', () => {
    const score = parseGuitarDsl('| C | G | Am |\ntab: | 6f0/1 "first" | % "second" | % |\nlyr: la');
    assert.deepStrictEqual(score.diagnostics.filter(d => d.severity === 'error'), []);
    assert.deepStrictEqual(score.measures.map(m => m.tabVoices?.[0].measureLyric), ['first', 'second', undefined]);
    assert.strictEqual(score.diagnostics.filter(d => d.code === 'tabMeasureLyricWithSyllables').length, 1);
    assert.strictEqual(expandMeasureRepeat(score.measures[1], score.measures).tabVoices?.[0].measureLyric, 'second');
    const svg = renderContinuousSvg(score);
    assert.ok(!svg.includes('>first</text>'));
    assert.ok(svg.includes('class="tab-measure-lyric"'));
    assert.ok(svg.includes('>second</text>'));
    assert.ok(renderScoreSheets(score, 'A4', 'portrait').length > 0);
  });

  it('round trips both lyric owners and escaped values through interchange', () => {
    const source = '| C "rhythm | # \\"x\\"" |\ntab: | 6f0/1 "tab \\\\ text" |';
    const result = guitarDslToInterchange(source);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    const written = interchangeToGuitarDsl(result.value);
    assert.ok(written.ok, JSON.stringify(written));
    if (!written.ok) return;
    const again = guitarDslToInterchange(written.value);
    assert.ok(again.ok);
    if (again.ok) assert.deepStrictEqual(again.value, result.value);
  });

  it('rejects TAB measure lyrics at the GP boundary and renders the shared PDF', async () => {
    const source = '| N.C. |\ntab: | 6f0/1 "words & more" |';
    const result = guitarDslToInterchange(source);
    assert.ok(result.ok);
    if (!result.ok) return;
    const gp = exportGp78(result.value);
    assert.ok(!gp.ok);
    if (!gp.ok) assert.ok(JSON.stringify(gp).includes('/measures/0/tabVoices/0/measureLyric'));
    const plan = planGp78ChordStrum(result.value);
    assert.ok(!plan.ok);
    if (!plan.ok) {
      assert.strictEqual(plan.reason, 'unsupportedLyrics');
      assert.strictEqual(plan.path, '/measures/0/tabVoices/0/measureLyric');
    }
    const pdf = await renderScorePdf(source, 'A4', 'portrait', getBundledFontFiles(process.cwd()));
    assert.strictEqual(pdf.subarray(0, 5).toString(), '%PDF-');
  });
});
