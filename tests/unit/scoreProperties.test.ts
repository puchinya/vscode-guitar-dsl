import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { parseGuitarDsl } from '../../packages/core/src/compiler';
import { buildScoreAnalysis } from '../../packages/core/src/scoreAnalysis';
import { buildScoreProperties, getScorePropertyValues, planScorePropertyEdit, SCORE_PROPERTY_DEFINITIONS, type ScorePropertyEditRequest } from '../../packages/core/src/scoreProperties';
import { spliceSourceOffsets } from '../../packages/core/src/sourceEdits';

function plan(source: string, key: Parameters<typeof planScorePropertyEdit>[2]['key'], value?: unknown) {
  const score = parseGuitarDsl(source);
  const request = value === undefined ? { key, kind: 'reset' as const }
    : { key, kind: 'set' as const, value } as unknown as ScorePropertyEditRequest;
  return planScorePropertyEdit(source, score, request);
}

function analysis(source: string) {
  return buildScoreAnalysis(parseGuitarDsl(source), source);
}

describe('score properties', () => {
  it('exposes the 17 canonical properties with the specified defaults', () => {
    const properties = buildScoreProperties('', parseGuitarDsl(''));
    assert.equal(properties.length, 17);
    assert.equal(SCORE_PROPERTY_DEFINITIONS.length, 17);
    assert.deepEqual(properties.map(item => item.value), [
      'Guitar Rhythm Score', '', '', 'C', '90', '4/4', 'straight', '', '0', 'Standard', '4', 'true',
      '10pt', '20pt', '15px', '10px', '9.5px'
    ]);
    assert.equal(properties.find(item => item.id === 'capo')?.readOnly, true);
  });

  it('round-trips every writable canonical property while leaving the parsed body events unchanged', () => {
    const entries = [
      ['title', 'Song Ω'], ['artist', 'Writer'], ['memo', 'Session note'], ['key', 'D'], ['bpm', '123'],
      ['time', '3/4'], ['feel', 'swing'], ['pickup', '8'], ['tuning', 'Drop D'],
      ['measures_per_row', '6'], ['show_rhythm', 'false'], ['style_font_size', '11pt'],
      ['style_title_size', '22pt'], ['style_chord_size', '16px'], ['style_lyric_size', '12px'],
      ['style_section_size', '10px']
    ] as const;
    const source = '[Verse]\n| C | G |';
    const before = parseGuitarDsl(source);
    let edited = source;
    for (const [key, value] of entries) {
      const result = plan(edited, key, value);
      assert.ok(result.ok, `${key} is writable`);
      edited = result.resultingSource;
      assert.deepEqual(result.edits.length, 1);
    }
    const after = parseGuitarDsl(edited);
    assert.deepEqual(after.measures.map(measure => measure.events), before.measures.map(measure => measure.events));
    assert.deepEqual(buildScoreProperties(edited, after).map(item => [item.id, item.value, item.defined]), [
      ['title', 'Song Ω', true], ['artist', 'Writer', true], ['memo', 'Session note', true], ['key', 'D', true],
      ['bpm', '123', true], ['time', '3/4', true], ['feel', 'swing', true], ['pickup', '8', true], ['capo', '0', false],
      ['tuning', 'Drop D', true], ['measures_per_row', '6', true], ['show_rhythm', 'false', true],
      ['style_font_size', '11pt', true], ['style_title_size', '22pt', true], ['style_chord_size', '16px', true],
      ['style_lyric_size', '12px', true], ['style_section_size', '10px', true]
    ]);
  });

  it('reads case-insensitive aliases and whitespace before the colon without rewriting them', () => {
    const source = ['TiTlE   :  Example # retained', 'text_size : 11pt', 'bars_per_row\t:\t6', '| C |'].join('\r\n');
    const score = parseGuitarDsl(source);
    assert.equal(score.title, 'Example');
    assert.equal(score.style.fontSize, 11);
    assert.equal(score.measuresPerRow, 6);
    const font = getScorePropertyValues(source).find(item => item.id === 'style_font_size');
    assert.equal(font?.value, '11pt');
    const edited = plan(source, 'title', 'New title');
    assert.ok(edited.ok);
    assert.equal(edited.resultingSource, source.replace('Example', 'New title'));
    assert.deepEqual(edited.edits, [{ start: source.indexOf('Example'), end: source.indexOf('Example') + 'Example'.length,
      expected: 'Example', text: 'New title' }]);
    assert.ok(edited.resultingSource.includes('TiTlE   :  New title # retained'));
    assert.ok(edited.resultingSource.includes('text_size : 11pt'));
  });

  it('inserts a canonical header before the score body and preserves CRLF and BOM', () => {
    const source = '\uFEFF| C |\r\n| G |';
    const edited = plan(source, 'artist', 'A. Artist');
    assert.ok(edited.ok);
    assert.equal(edited.resultingSource, '\uFEFFartist: A. Artist\r\n| C |\r\n| G |');
    assert.equal(parseGuitarDsl(edited.resultingSource).artist, 'A. Artist');
  });

  it('removes only the selected header and leaves a comment-only line with its indentation', () => {
    const source = '  title: Old # keep this note\nartist: Writer\n| C |';
    const reset = plan(source, 'title');
    assert.ok(reset.ok);
    assert.equal(reset.resultingSource, '  # keep this note\nartist: Writer\n| C |');
    assert.equal(parseGuitarDsl(reset.resultingSource).artist, 'Writer');
  });

  it('uses parser comment boundaries for set and reset, including an immediate marker', () => {
    const cases = [
      { source: 'title:#keep\n| C |', value: 'New', expectedSet: 'title:New #keep\n| C |', expectedReset: '#keep\n| C |' },
      { source: 'title: #keep\n| C |', value: 'New', expectedSet: 'title: New #keep\n| C |', expectedReset: '#keep\n| C |' },
      { source: 'title: Old # keep\n| C |', value: '', expectedSet: 'title:  # keep\n| C |', expectedReset: '# keep\n| C |' },
      { source: 'title: Old#part\n| C |', value: 'New#part', expectedSet: 'title: New#part\n| C |', expectedReset: '| C |' },
      { source: '\uFEFFtitle:#keep\r\n| C |', value: 'New', expectedSet: '\uFEFFtitle:New #keep\r\n| C |', expectedReset: '\uFEFF#keep\r\n| C |' }
    ];
    for (const item of cases) {
      const set = plan(item.source, 'title', item.value);
      assert.ok(set.ok, `set succeeds for ${JSON.stringify(item.source)}`);
      assert.equal(set.resultingSource, item.expectedSet);
      const reset = plan(item.source, 'title');
      assert.ok(reset.ok, `reset succeeds for ${JSON.stringify(item.source)}`);
      assert.equal(reset.resultingSource, item.expectedReset);
    }
  });

  it('inserts missing headers after the last legal header or at the BOM aware song head using nearby EOLs', () => {
    const cases = [
      { source: '# lead\n title: Old\n# separator\n\n| C |', expected: '# lead\n title: Old\nbpm: 120\n# separator\n\n| C |' },
      { source: '\uFEFF# lead\r\nlet strum = 4.d\r\n\n| C |', expected: '\uFEFFbpm: 120\r\n# lead\r\nlet strum = 4.d\r\n\n| C |' },
      { source: 'title: Old\r\nartist: A\n# separator\r\n| C |', expected: 'title: Old\r\nartist: A\nbpm: 120\n# separator\r\n| C |' },
      { source: 'title: Old', expected: 'title: Old\nbpm: 120' }
    ];
    for (const item of cases) {
      const edited = plan(item.source, 'bpm', '120');
      assert.ok(edited.ok, `insert succeeds for ${JSON.stringify(item.source)}`);
      assert.equal(edited.resultingSource, item.expected);
    }
  });

  it('rejects invalid values, aliases that duplicate a property, body headers and stale spans', () => {
    assert.equal(plan('| C |', 'bpm', '0').ok, false);
    assert.equal(plan('key: C\noriginal_key: G\n| C |', 'key', 'D').ok, false);
    assert.equal(plan('| C |\ntitle: Later', 'title', 'Earlier').ok, false);
    assert.equal(plan('title: A', 'capo', '3').ok, false);
    assert.equal(spliceSourceOffsets('title: Changed', [{ start: 7, end: 14, expected: 'Earlier', text: 'B' }]).ok, false);
  });

  it('does not create a header for defaults or reset an unspecified property', () => {
    assert.deepEqual(plan('| C |', 'bpm', '90'), { ok: true, edits: [], resultingSource: '| C |', text: '| C |' });
    assert.deepEqual(plan('| C |', 'memo'), { ok: true, edits: [], resultingSource: '| C |', text: '| C |' });
  });

  it('rejects line breaks, unsupported units, empty numeric values, and invalid booleans without changing source', () => {
    for (const [key, value] of [
      ['title', 'two\nlines'], ['bpm', ''], ['bpm', 'Infinity'], ['style_chord_size', '15em'],
      ['style_chord_size', `${'9'.repeat(400)}px`], ['show_rhythm', 'yes'], ['title', true]
    ] as const) {
      const result = plan('title: Safe\n| C |', key, value);
      assert.equal(result.ok, false, `${key}=${JSON.stringify(value)} is rejected`);
    }
  });

  it('preserves imported invalid values verbatim and marks them for inline repair', () => {
    const source = 'key: H\nbpm: Infinity\ntime: 8/3\nfeel: lilt\ncapo: nope\ntuning: mystery\nmeasures_per_row: 10\nshow_rhythm: maybe\nstyle_chord_size: 15em\n| C |';
    const values = buildScoreProperties(source, parseGuitarDsl(source));
    for (const [id, value] of [
      ['key', 'H'], ['bpm', 'Infinity'], ['time', '8/3'], ['feel', 'lilt'], ['capo', 'nope'],
      ['tuning', 'mystery'], ['measures_per_row', '10'], ['show_rhythm', 'maybe'], ['style_chord_size', '15em']
    ] as const) {
      const property = values.find(item => item.id === id);
      assert.equal(property?.value, value, `${id} retains its source spelling`);
      assert.equal(property?.invalid, true, `${id} is marked invalid`);
    }
  });

  it('rejects a pickup as long as the opening measure', () => {
    assert.equal(plan('time: 4/4\n| C |', 'pickup', '1').ok, false);
    assert.equal(plan('time: 3/4\n| C |', 'pickup', '2.').ok, false);
    assert.equal(plan('time: 3/4\n| C |', 'pickup', '8').ok, true);
  });

  it('rejects an empty pickup value and resets an explicit pickup without losing its comment', () => {
    const emptyValue = plan('pickup:  # keep\n\n| C |', 'pickup', '');
    assert.equal(emptyValue.ok, false, 'empty set cannot leave an invalid pickup header behind');
    const properties = buildScoreProperties('pickup:  # keep\n\n| C |', parseGuitarDsl('pickup:  # keep\n\n| C |'));
    assert.equal(properties.find(item => item.id === 'pickup')?.invalid, true, 'an imported empty pickup is invalid');
    assert.equal(properties.find(item => item.id === 'pickup')?.value, '', 'the invalid source spelling remains visible');

    const reset = plan('pickup: 8 # keep\n\n| C |', 'pickup');
    assert.equal(reset.ok, true);
    if (reset.ok) assert.equal(reset.resultingSource, '# keep\n\n| C |');
    assert.deepEqual(plan('# keep\n\n| C |', 'pickup'), {
      ok: true, edits: [], resultingSource: '# keep\n\n| C |', text: '# keep\n\n| C |'
    }, 'resetting an unspecified pickup is a no-op');
  });
});

describe('score analysis', () => {
  it('counts written measures, play order, chord kinds, duration and repeat-expanded chord frequencies', () => {
    const source = '[Intro]\n| C | G |\n| % |';
    const result = analysis(source);
    assert.equal(result.metrics.find(item => item.id === 'notationMeasures')?.value, '3');
    assert.equal(result.metrics.find(item => item.id === 'performanceMeasures')?.value, '3');
    assert.deepEqual(result.chordFrequencies.map(item => [item.name, item.count]), [['G', 2], ['C', 1]]);
    assert.deepEqual(result.sections, [{ name: 'Intro', startMeasure: 1, endMeasure: 3 }]);
    assert.match(result.metrics.find(item => item.id === 'duration')?.value ?? '', /^\d+:\d{2}$/);
  });

  it('reports invalid play order and unavailable playability with reasons', () => {
    const invalidOrder = analysis('|: C |');
    assert.equal(invalidOrder.metrics.find(item => item.id === 'performanceMeasures')?.value, '—');
    assert.equal(invalidOrder.metrics.find(item => item.id === 'duration')?.value, '—');
    const noChords = analysis('| - |');
    assert.equal(noChords.playability, undefined);
    assert.ok(noChords.playabilityReason);
  });

  it('keeps notation frequencies stable through play-order repeats and returns duration unavailable for unresolved tempo', () => {
    const repeated = analysis('bpm: invalid\nplay_order: Verse x2\n\n[Verse]\n| C | G |\n| % |');
    assert.equal(repeated.metrics.find(item => item.id === 'notationMeasures')?.value, '3');
    assert.equal(repeated.metrics.find(item => item.id === 'performanceMeasures')?.value, '3');
    assert.equal(repeated.metrics.find(item => item.id === 'duration')?.value, '—');
    assert.deepEqual(repeated.chordFrequencies.map(item => [item.name, item.count]), [['G', 2], ['C', 1]]);
  });
});
