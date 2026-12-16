import { strict as assert } from 'node:assert';
import { chapterTitle, parseLearningRoute, recentRoutes, routeFromHash, routeKey, searchChapters } from '../../packages/ui/src/vue/learning/navigation';

describe('Learning Center navigation', () => {
  it('resolves all chapters and rejects unknown or malformed routes', () => {
    for (let n = 1; n <= 19; n++) {
      assert.equal(chapterTitle(String(n), 'ja').length > 0, true);
      assert.deepEqual(routeFromHash('#learning/chapter/' + n), { kind: 'chapter', id: String(n) });
    }
    for (const route of ['chapter/0', 'chapter/20', 'topic/missing', 'section/unknown', '../topic/x', 'example/']) {
      assert.equal(parseLearningRoute(route), undefined);
    }
  });
  it('finds chapters by Japanese, English and syntax symbols', () => {
    assert.ok(searchChapters('ストローク', 'ja').some(x => x.id === '8'));
    assert.ok(searchChapters('mel:', 'en').some(x => x.id === '12'));
    assert.ok(searchChapters('|:', 'en').some(x => x.id === '6'));
    assert.deepEqual(searchChapters('  ', 'en'), []);
  });
  it('keeps valid recent IDs in order and removes duplicates', () => {
    const rows = recentRoutes(['topic/language-headers', 'topic/language-headers', 'section/home', 'sample/missing', null]);
    assert.deepEqual(rows.map(routeKey), ['topic/language-headers']);
    assert.deepEqual(recentRoutes({}), []);
  });
});
