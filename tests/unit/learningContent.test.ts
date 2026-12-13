import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const load = () => import('../../scripts/learning-sync-lib.mjs');
const loadApi = () => import('../../packages/learning/src/index');
const readJson = (relativePath: string) => JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));

describe('Shared learning content foundation (Issue #215)', () => {
  it('builds localized Help topics and resolves catalog links from authored sources', async () => {
    const lib = await load();
    const { catalog, errors } = lib.buildLearningCatalog(ROOT);
    assert.deepStrictEqual(errors, []);
    assert.ok(catalog);
    const source = readJson('docs/learning/catalog.json');
    const helpManifest = readJson('docs/help/help-manifest.json');
    assert.strictEqual(catalog.topics.length, helpManifest.pages.reduce((sum: number, page: any) => sum + page.topics.length, 0) + 2);
    assert.strictEqual(catalog.lessons.length, 1);
    assert.strictEqual(catalog.lessons[0].steps[0].body.ja.length > 0, true);
    assert.strictEqual(catalog.lessons[0].steps[0].body.en.length > 0, true);
    assert.deepStrictEqual(catalog.lessons[0].steps[0].exercise, source.lessons[0].steps[0].exercise);
    assert.deepStrictEqual(catalog.samples.map((sample: any) => sample.exampleId), source.samples.map((sample: any) => sample.exampleId));
    const samplePaths = catalog.samples.map((sample: any) => source.examples.find((example: any) => example.id === sample.exampleId).sourcePath).sort();
    assert.deepStrictEqual(samplePaths, [
      'samples/sample.guitardsl', 'samples/sample_leadsheet.guitardsl', 'samples/sample_melody.guitardsl',
      'samples/sample_notes.guitardsl', 'samples/sample_voicings.guitardsl'
    ].sort());
    assert.ok(catalog.samples.every((sample: any) => sample.rights.license === 'MIT' && sample.rights.attribution === 'puchinya'));
    const rhythmTopic = catalog.topics.find((topic: any) => topic.id === 'language-rhythm-strokes');
    assert.strictEqual(rhythmTopic.pageId, 'language');
    assert.strictEqual(rhythmTopic.level, 3);
    assert.strictEqual(rhythmTopic.parentId, 'language-guide');
    assert.ok(!rhythmTopic.body.en.includes('help-sources'));
    assert.ok(!rhythmTopic.body.en.includes('learn-id'));
    assert.strictEqual(catalog.topics.find((topic: any) => topic.id === 'command-reference').specRefs.length, 0);
    assert.strictEqual(catalog.topics.find((topic: any) => topic.id === 'settings-reference').specRefs.length, 0);
    assert.strictEqual(lib.renderLearningModule(catalog), lib.renderLearningModule(catalog));
  });

  it('rejects unknown schema fields, incomplete localization, invalid IDs, and unsupported exercise checks', async () => {
    const lib = await load();
    const source = readJson('docs/learning/catalog.json');
    assert.deepStrictEqual(lib.validateLearningSource(source), []);

    const unknownVersion = structuredClone(source);
    unknownVersion.schemaVersion = 2;
    assert.ok(lib.validateLearningSource(unknownVersion).some((error: string) => error.includes('schemaVersion')));

    const unknownField = structuredClone(source);
    unknownField.lessons[0].unexpected = true;
    assert.ok(lib.validateLearningSource(unknownField).some((error: string) => error.includes('unknown field')));

    const invalidId = structuredClone(source);
    invalidId.examples[0].id = 'Stroke Starter';
    assert.ok(lib.validateLearningSource(invalidId).some((error: string) => error.includes('must match')));

    const missingTranslation = structuredClone(source);
    delete missingTranslation.lessons[0].title.ja;
    assert.ok(lib.validateLearningSource(missingTranslation).some((error: string) => error.includes('title.ja')));

    const badExercise = structuredClone(source);
    badExercise.lessons[0].steps[0].exercise.checks[1].directions[1] = 'left';
    assert.ok(lib.validateLearningSource(badExercise).some((error: string) => error.includes('directions')));

    const nullOptional = structuredClone(source);
    nullOptional.lessons[0].steps[0].exercise = null;
    assert.ok(lib.validateLearningSource(nullOptional).some((error: string) => error.includes('exercise')));
  });

  it('validates every complete example with the existing core parser, renderers, and playback builder', async () => {
    const lib = await load();
    const core = await import('../../packages/core/src/index');
    const source = readJson('docs/learning/catalog.json');
    const files = new Map(source.examples.map((example: any) => [example.id, path.join(ROOT, example.sourcePath)]));
    const errors: string[] = [];
    const scores = lib.verifyExampleFiles(source, files, core, errors);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(scores.size, source.examples.length);
    const exerciseErrors: string[] = [];
    lib.verifyExercises(source, scores, exerciseErrors);
    assert.deepStrictEqual(exerciseErrors, []);
    assert.deepStrictEqual(scores.get('stroke-basics-solution').measures[0].rhythms.map((item: any) => [item.down, item.up, item.isRest]), [
      [true, false, false], [false, true, false], [true, false, false], [true, false, false]
    ]);
  });

  it('names affected topic IDs and Japanese/English source files when a spec digest is stale', async () => {
    const lib = await load();
    const help = await import('../../scripts/help-sync-lib.mjs');
    const sourceText = '# Syntax\n\n## 1. Overview\nReviewed text.\n';
    const errors: string[] = [];
    lib.reportStaleDigestImpacts(
      {
        lessons: [{ id: 'lesson-one', specRefs: [{ source: 'syntax', section: '1' }], steps: [{ id: 'step-one' }] }],
        examples: [], samples: []
      },
      { coverage: [{ source: 'syntax', section: '1', reviewedSourceSha256: '0'.repeat(64) }] },
      { syntax: sourceText },
      [
        { id: 'topic-one', pageId: 'language', locale: 'ja', refs: [{ source: 'syntax', section: '1' }] },
        { id: 'topic-one', pageId: 'language', locale: 'en', refs: [{ source: 'syntax', section: '1' }] }
      ],
      errors
    );
    assert.strictEqual(help.extractSections(sourceText).sections.has('1'), true);
    assert.ok(errors[0].includes('topic-one'));
    assert.ok(errors[0].includes('docs/help/ja/language.md'));
    assert.ok(errors[0].includes('docs/help/en/language.md'));
    assert.ok(errors[0].includes('docs/tutorials/ja/lesson-one/step-one.md'));
    assert.ok(errors[0].includes('docs/tutorials/en/lesson-one/step-one.md'));
  });

  it('rejects traversal and symlinks that escape the repository root', async () => {
    const lib = await load();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guitardsl-learning-path-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'guitardsl-learning-outside-'));
    fs.mkdirSync(path.join(root, 'fixtures'));
    fs.writeFileSync(path.join(root, 'fixtures', 'inside.guitardsl'), '| C | 4.d |\n');
    fs.writeFileSync(path.join(outside, 'escape.guitardsl'), '| C | 4.d |\n');
    fs.symlinkSync(path.join(outside, 'escape.guitardsl'), path.join(root, 'fixtures', 'escape.guitardsl'));
    try {
      const validErrors: string[] = [];
      assert.strictEqual(lib.normalizedRepoPath(root, 'fixtures/inside.guitardsl', 'fixture', validErrors), path.join(root, 'fixtures', 'inside.guitardsl'));
      assert.deepStrictEqual(validErrors, []);
      const traversalErrors: string[] = [];
      assert.strictEqual(lib.normalizedRepoPath(root, '../escape.guitardsl', 'fixture', traversalErrors), null);
      assert.ok(traversalErrors.some((error: string) => error.includes('traversal')));
      const symlinkErrors: string[] = [];
      assert.strictEqual(lib.normalizedRepoPath(root, 'fixtures/escape.guitardsl', 'fixture', symlinkErrors), null);
      assert.ok(symlinkErrors.some((error: string) => error.includes('symlink')));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('exposes one deeply immutable snapshot with stable locale fallback and search ranking', async () => {
    const api = await loadApi();
    const catalog = api.getLearningCatalog();
    const extensionHost = await import('../../src/learning');
    const extensionCatalog = extensionHost.getExtensionLearningCatalog();
    assert.deepStrictEqual(extensionCatalog, catalog);
    assert.strictEqual(extensionHost.getExtensionLearningCatalog(), extensionCatalog);
    assert.strictEqual(api.getLearningCatalog(), catalog);
    assert.ok(Object.isFrozen(catalog));
    assert.ok(Object.isFrozen(catalog.topics));
    assert.ok(Object.isFrozen(catalog.topics[0]));
    assert.strictEqual(api.resolveLocale('ja'), 'ja');
    assert.strictEqual(api.resolveLocale('ja-JP'), 'ja');
    assert.strictEqual(api.resolveLocale('ja-JP-mac'), 'ja');
    assert.strictEqual(api.resolveLocale('en-US'), 'en');
    assert.strictEqual(api.resolveLocale('fr'), 'en');
    assert.deepStrictEqual(api.searchLearning('', 'en'), []);
    assert.deepStrictEqual(api.searchLearning('stroke-basics', 'en').slice(0, 1), [{ kind: 'lesson', id: 'stroke-basics', title: 'Down and Up Strokes' }]);
    assert.strictEqual(api.searchLearning('Down and Up Strokes', 'en')[0].id, 'stroke-basics');
    assert.ok(api.searchLearning('ストローク', 'ja').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('ｓｔｒｏｋｅ', 'en').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('mel:', 'en').some((result: any) => result.id === 'language-melody-lyrics'));
    assert.ok(api.searchLearning('4.d', 'en').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('stroke', 'en').some((result: any) => result.id === 'wind-compass'));
    assert.deepStrictEqual(api.searchLearning('stroke unknown-term', 'en'), []);
    assert.deepStrictEqual(api.searchLearning('stroke', 'en'), api.searchLearning('stroke', 'en'));
  });
});
