import * as assert from 'assert';
import { readFileSync } from 'fs';
import * as oniguruma from 'vscode-oniguruma';
import { parseRawGrammar, Registry } from 'vscode-textmate';

describe('quoted measure lyric TextMate scopes', () => {
  it('keeps valid and invalid quotes opaque at repeat boundaries and recovers on the next line', async () => {
    await oniguruma.loadWASM(readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
    const registry = new Registry({
      onigLib: Promise.resolve(oniguruma),
      loadGrammar: async scope => scope === 'source.guitardsl'
        ? parseRawGrammar(readFileSync('syntaxes/guitardsl.tmLanguage.json', 'utf8'), 'guitardsl.tmLanguage.json')
        : null
    });
    try {
      const grammar = await registry.loadGrammar('source.guitardsl');
      assert.ok(grammar);
      const cases = [
        ['|: C 1.d "words":|', '"words"', 'string.quoted.double.lyric'],
        ['|:"words" C 1.d :|', '"words"', 'string.quoted.double.lyric'],
        ['| C ~"G | # C" |', '~"G | # C"', 'invalid.illegal.measure-lyric'],
        ['| C "unfinished | # G', '"unfinished | # G', 'invalid.illegal.measure-lyric'],
        ['tab: | 6f0/1 "unfinished | # G', '"unfinished | # G', 'invalid.illegal.measure-lyric'],
        ['|:"unfinished | # C', '"unfinished | # C', 'invalid.illegal.measure-lyric'],
        ['|:l:"G | # C" :|', 'l:"G | # C"', 'invalid.illegal.measure-lyric'],
        ['| C "unfinished | # G\\', '"unfinished | # G\\', 'invalid.illegal.measure-lyric'],
        ['tab: |:"unfinished | # G\\', '"unfinished | # G\\', 'invalid.illegal.measure-lyric'],
        ['tab: |:l:"G | # C" :|', 'l:"G | # C"', 'invalid.illegal.measure-lyric']
      ];
      for (const [line, text, scope] of cases) {
        const result = grammar.tokenizeLine(line, null);
        const start = line.indexOf(text);
        for (let index = start; index < start + text.length; index++) {
          const token = result.tokens.find(item => item.startIndex <= index && index < item.endIndex);
          assert.ok(token?.scopes.some(value => value.startsWith(scope)), `${line} at ${index}: ${token?.scopes}`);
          assert.ok(!token?.scopes.some(value => /comment|barline|chord|rhythm/.test(value)));
        }
        const next = grammar.tokenizeLine('| G "ok" |', result.ruleStack);
        assert.ok(next.tokens.some(token => token.scopes.some(value => value.startsWith('string.quoted.double.lyric'))));
      }
      for (const line of ['|: C "words":|', '|:"words" C :|', 'tab: |: "words" :|']) {
        const tokens = grammar.tokenizeLine(line, null).tokens;
        for (const delimiter of ['|:', ':|']) {
          const start = line.indexOf(delimiter);
          assert.ok(tokens.some(token => token.startIndex <= start && token.endIndex >= start + 2
            && token.scopes.some(scope => scope.includes('barline'))), `${line}: ${delimiter}`);
        }
      }
    } finally {
      registry.dispose();
    }
  });
});
