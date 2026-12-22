import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveLineEndings, tokenizeGuitarDslRanges } from '../../src/editor/sourceEditor';

test('highlights repeat-adjacent lyrics and masks invalid quoted text through the line end', () => {
  const source = '|: C 1.d "words":|\n|:"words" C 1.d :|\n| C ~"G | # C" |\n| C "unfinished | # G\n| G "ok" |';
  const ranges = tokenizeGuitarDslRanges(source);
  for (const [text, kind] of [['"words"', 'lyric'], ['~"G | # C"', 'invalid'], ['"unfinished | # G', 'invalid'], ['"ok"', 'lyric']]) {
    const start = source.indexOf(text);
    assert.deepEqual(ranges.filter(range => range.from >= start && range.from < start + text.length),
      [{ from: start, to: start + text.length, kind }]);
  }
  assert.equal(ranges.filter(range => range.kind === 'lyric' && source.slice(range.from, range.to) === '"words"').length, 2);
});

test('keeps quoted measure and TAB lyrics opaque to highlighting', () => {
  const source = '| C "G | # 4.d" |\ntab: | 6f0/1 "2f7 | # C" | # end';
  const ranges = tokenizeGuitarDslRanges(source);
  for (const text of ['"G | # 4.d"', '"2f7 | # C"']) {
    const start = source.indexOf(text);
    assert.deepEqual(ranges.filter(range => range.from >= start && range.from < start + text.length),
      [{ from: start, to: start + text.length, kind: 'lyric' }]);
  }
  assert.ok(ranges.some(range => range.kind === 'comment' && source.slice(range.from, range.to).includes('# end')));
});

test('tokenizes GuitarDSL headers, sections, chord cells, comments and directives into source ranges', () => {
  const source = 'title: Song <script>\n[Verse]\nC | G | Am | F | # comment\nmel: | c4/4 d4/4 |\ntab: | 6f3/4 5f2/4 |';
  const ranges = tokenizeGuitarDslRanges(source);
  const at = (text: string, kind: string) => {
    const from = source.indexOf(text);
    assert.ok(ranges.some(range => range.from === from && range.to === from + text.length && range.kind === kind), text + ' should be ' + kind);
  };
  at('title', 'key');
  at('[Verse]', 'section');
  at('Am', 'chord');
  at('# comment', 'comment');
  at('mel', 'keyword');
  at('c4/4', 'note');
  at('6f3', 'tab-note');
  assert.ok(!ranges.some(range => range.kind === 'comment' && source.slice(range.from, range.to).includes('<script>')));
});

test('preserves original mixed line endings when an edit changes text on one line', () => {
  const source = 'title: Song\r\n[Verse]\nC | G |\r\n';
  const previousText = source.replace(/\r\n?/gu, '\n');
  const nextText = previousText.replace('Song', 'Track');
  assert.equal(preserveLineEndings(source, previousText, nextText), 'title: Track\r\n[Verse]\nC | G |\r\n');
});

test('uses the surrounding source line ending for a newly inserted line', () => {
  const source = 'title: Song\r\n[Verse]\r\nC | G |\r\n';
  const previousText = source.replace(/\r\n?/gu, '\n');
  const nextText = previousText + 'lyr: | hello |\n';
  assert.equal(preserveLineEndings(source, previousText, nextText), source + 'lyr: | hello |\r\n');
});
