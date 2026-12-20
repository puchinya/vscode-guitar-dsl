import * as assert from 'assert';
import { parseGuitarDsl, expandMeasureRepeat } from '../../src/compiler';
import { parseMeasureLyricToken, quoteMeasureLyric } from '../../src/measureLyrics';
import { renderContinuousSvg, renderScoreSheets } from '../../src/render/svg';
import { guitarDslToInterchange, interchangeToGuitarDsl } from '../../src/interchange';
import { exportGp78, planGp78ChordStrum } from '../../src/gp78';
import { getBundledFontFiles, renderScorePdf } from '../../src/pdf';

describe('quoted measure lyrics (Issue #232)', () => {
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
