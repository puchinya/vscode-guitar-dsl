import * as assert from 'assert';
import * as core from '../../packages/core/src/index';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { pathToFileURL } from 'url';
import { strokeExerciseFixture } from './strokeExerciseFixture';

const ROOT = path.resolve(__dirname, '../..');
const GENERATED_METADATA_TOPIC_IDS = ['command-reference', 'settings-reference'] as const;
const RHYTHM_FOUNDATIONS_COURSE_ID = 'rhythm-foundations';
const STROKE_LESSON_ID = 'stroke-basics';
const STROKE_STEP_ID = 'read-stroke-markers';
const STROKE_STARTER_EXAMPLE_ID = 'stroke-basics-starter';
const load = () => import('../../scripts/learning-sync-lib.mjs');
const loadApi = () => import('../../packages/learning/src/index');
const readJson = (relativePath: string) => JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
function lessonById(source: any, lessonId: string) {
  const lesson = source.lessons.find((entry: any) => entry.id === lessonId);
  assert.ok(lesson, `lesson ${lessonId} exists`);
  return lesson;
}

function lessonStepById(source: any, lessonId: string, stepId: string) {
  const lesson = lessonById(source, lessonId);
  const step = lesson.steps.find((entry: any) => entry.id === stepId);
  assert.ok(step, `lesson ${lessonId} contains step ${stepId}`);
  return { lesson, step };
}

describe('Shared learning content foundation (Issue #215)', () => {
  it('builds localized Help topics and resolves catalog links from authored sources', async () => {
    const lib = await load();
    const { catalog, errors } = lib.buildLearningCatalog(ROOT, core);
    assert.deepStrictEqual(errors, []);
    assert.ok(catalog);
    const source = readJson('docs/learning/catalog.json');
    const helpManifest = readJson('docs/help/help-manifest.json');
    assert.strictEqual(
      catalog.topics.length,
      helpManifest.pages.reduce((sum: number, page: any) => sum + page.topics.length, 0) + GENERATED_METADATA_TOPIC_IDS.length
    );
    assert.strictEqual(catalog.lessons.length, source.lessons.length);
    for (const sourceLesson of source.lessons) {
      const lesson = catalog.lessons.find((entry: any) => entry.id === sourceLesson.id);
      assert.ok(lesson, `lesson ${sourceLesson.id} is present`);
      assert.strictEqual(lesson.steps.length, sourceLesson.steps.length);
      for (let index = 0; index < sourceLesson.steps.length; index++) {
        assert.strictEqual(lesson.steps[index].id, sourceLesson.steps[index].id);
        assert.ok(lesson.steps[index].body.ja.length > 0);
        assert.ok(lesson.steps[index].body.en.length > 0);
        assert.deepStrictEqual(lesson.steps[index].exercise, sourceLesson.steps[index].exercise);
      }
    }
    assert.deepStrictEqual(catalog.samples.map((sample: any) => sample.exampleId), source.samples.map((sample: any) => sample.exampleId));
    for (const sample of catalog.samples) {
      const example = source.examples.find((entry: any) => entry.id === sample.exampleId);
      assert.ok(example, `sample ${sample.id} resolves to an example`);
      assert.ok(fs.statSync(path.join(ROOT, example.sourcePath)).isFile(), `sample ${sample.id} source exists`);
      assert.ok(sample.rights.license.trim().length > 0);
      assert.ok(sample.rights.attribution.trim().length > 0);
    }
    const preservedSamples = [
      ['wind-compass', 'samples/sample.guitardsl'],
      ['sunset-compass', 'samples/sample_melody.guitardsl'],
      ['clear-sky', 'samples/sample_leadsheet.guitardsl'],
      ['guitar-voicings', 'samples/sample_voicings.guitardsl'],
      ['notation-catalog', 'samples/sample_notes.guitardsl']
    ];
    for (const [sampleId, sourcePath] of preservedSamples) {
      const sample = catalog.samples.find((entry: any) => entry.id === sampleId);
      assert.ok(sample, `existing sample ${sampleId} is preserved`);
      const example = source.examples.find((entry: any) => entry.id === sample.exampleId);
      assert.strictEqual(example.sourcePath, sourcePath);
      assert.deepStrictEqual(sample.rights, { license: 'MIT', attribution: 'puchinya' });
    }
    const rhythmTopic = catalog.topics.find((topic: any) => topic.id === 'language-rhythm-strokes');
    assert.strictEqual(rhythmTopic.pageId, 'language');
    assert.strictEqual(rhythmTopic.level, 3);
    assert.strictEqual(rhythmTopic.parentId, 'language-guide');
    assert.ok(!rhythmTopic.body.en.includes('help-sources'));
    assert.ok(!rhythmTopic.body.en.includes('learn-id'));
    for (const topicId of GENERATED_METADATA_TOPIC_IDS) {
      assert.strictEqual(catalog.topics.find((topic: any) => topic.id === topicId).specRefs.length, 0);
    }
    assert.strictEqual(lib.renderLearningModule(catalog), lib.renderLearningModule(catalog));
  });

  it('generates and checks an added lesson, step, sample, and fenced Help body in a temporary repo', async function () {
    // This test copies a repository and runs two TypeScript-backed generators.
    this.timeout(15000);
    const lib = await load();
    const help = await import('../../scripts/help-sync-lib.mjs');
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'guitardsl-learning-authoring-'));
    const copy = (relativePath: string) => {
      const sourcePath = path.join(ROOT, relativePath);
      const targetPath = path.join(tempRoot, relativePath);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.cpSync(sourcePath, targetPath, { recursive: true });
    };

    try {
      for (const relativePath of [
        'docs/help', 'docs/specs', 'docs/learning', 'docs/tutorials', 'samples',
        'packages/core', 'packages/learning/src', 'packages/ui/src/tutorial', 'package.json', 'package.nls.json', 'package.nls.ja.json',
        'scripts/help-sync-lib.mjs', 'scripts/learning-sync-lib.mjs', 'scripts/generate-learning.mjs', 'scripts/check-learning-sync.mjs'
      ]) copy(relativePath);

      const catalogPath = path.join(tempRoot, 'docs/learning/catalog.json');
      const source = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      const topicId = 'language-rhythm-strokes';
      const baselineLessonId = 'authoring-existing-exercise';
      const baselineStepId = 'authoring-existing-exercise-step';
      const lessonId = 'authoring-probe-lesson';
      const stepId = 'authoring-probe-step';
      const exampleId = 'authoring-probe-example';
      const exerciseStarterId = 'authoring-probe-starter';
      const exerciseSolutionId = 'authoring-probe-solution';
      const sampleId = 'authoring-probe-sample';
      const sourcePath = 'docs/tutorials/fixtures/authoring-probe.guitardsl';
      const specRefs = structuredClone(source.examples.find((entry: any) => entry.id === 'stroke-basics-solution').specRefs);
      const { lesson: strokeLesson, step: strokeStep } = lessonStepById(source, STROKE_LESSON_ID, STROKE_STEP_ID);
      strokeStep.exercise = structuredClone(strokeExerciseFixture);
      const baselineLesson = structuredClone(strokeLesson);
      baselineLesson.id = baselineLessonId;
      baselineLesson.title = { ja: '既存演習の追加fixture', en: 'Existing Exercise Fixture' };
      baselineLesson.description = { ja: '一時repoの既存演習fixtureです。', en: 'An existing exercise fixture in the temporary repo.' };
      baselineLesson.steps = [{
        ...structuredClone(strokeStep),
        id: baselineStepId,
        title: { ja: '既存演習ステップ', en: 'Existing Exercise Step' }
      }];
      source.lessons.splice(source.lessons.findIndex((entry: any) => entry.id === STROKE_LESSON_ID), 0, baselineLesson);
      const course = source.courses.find((entry: any) => entry.id === RHYTHM_FOUNDATIONS_COURSE_ID);
      assert.ok(course, `course ${RHYTHM_FOUNDATIONS_COURSE_ID} exists`);
      course.lessonIds.unshift(baselineLessonId);
      source.topicLessons[topicId].unshift(baselineLessonId);
      for (const locale of ['ja', 'en'] as const) {
        const baselineStepPath = path.join(tempRoot, `docs/tutorials/${locale}/${baselineLessonId}/${baselineStepId}.md`);
        fs.mkdirSync(path.dirname(baselineStepPath), { recursive: true });
        fs.writeFileSync(baselineStepPath, `Temporary existing exercise body (${locale}).\n`);
      }
      const exerciseCountBeforeAuthoring = source.lessons
        .flatMap((entry: any) => entry.steps)
        .filter((entry: any) => entry.exercise).length;
      assert.ok(exerciseCountBeforeAuthoring > 1, 'the temporary repo starts with multiple valid exercises');
      const lesson = {
        id: lessonId,
        title: { ja: '追加教材テスト', en: 'Authoring Probe Lesson' },
        description: { ja: '一時repoに追加したレッスンです。', en: 'lessonprobeunique validates authoring additions.' },
        objectives: { ja: ['追加された本文を検索する'], en: ['Find the new lesson body'] },
        minutes: 2,
        specRefs,
        topicIds: [topicId],
        steps: [{
          id: stepId,
          title: { ja: '追加演習ステップ', en: 'Added Exercise Step' },
          exampleIds: [exerciseStarterId, exerciseSolutionId, exampleId],
          exercise: {
            starterExampleId: exerciseStarterId,
            solutionExampleId: exerciseSolutionId,
            hint: { ja: '上向きから交互に弾きます。', en: 'Alternate strokes starting upward.' },
            explanation: { ja: '上、下、上、下の順です。', en: 'The directions are up, down, up, down.' },
            checks: [
              { kind: 'measure-count', count: 1 },
              { kind: 'rhythm-directions', measure: 0, directions: ['up', 'down', 'up', 'down'] }
            ]
          }
        }]
      };
      const example = {
        id: exampleId,
        title: { ja: '追加教材の例', en: 'Authoring Probe Example' },
        description: { ja: '追加教材用DSL例です。', en: 'An added source for authoring coverage.' },
        sourcePath,
        specRefs,
        expectedDiagnostics: [],
        render: true,
        playback: true
      };
      const exerciseStarter = {
        id: exerciseStarterId,
        title: { ja: '追加演習の出発点', en: 'Authoring Probe Exercise Starter' },
        description: { ja: '追加演習の開始用DSLです。', en: 'Starting point for the added exercise.' },
        sourcePath: 'docs/tutorials/fixtures/authoring-probe-starter.guitardsl',
        specRefs,
        expectedDiagnostics: [],
        render: true,
        playback: true
      };
      const exerciseSolution = {
        id: exerciseSolutionId,
        title: { ja: '追加演習の解答', en: 'Authoring Probe Exercise Solution' },
        description: { ja: '追加演習の解答DSLです。', en: 'Solution for the added exercise.' },
        sourcePath: 'docs/tutorials/fixtures/authoring-probe-solution.guitardsl',
        specRefs,
        expectedDiagnostics: [],
        render: true,
        playback: true
      };
      const sample = {
        id: sampleId,
        title: { ja: '追加権利情報の見本', en: 'Authoring Probe Sample' },
        description: { ja: '一時repoだけにある追加sampleです。', en: 'A temporary sample with separate rights metadata.' },
        category: 'chords',
        level: 'beginner',
        exampleId,
        topicIds: [topicId],
        specRefs,
        rights: { license: 'CC0-1.0', attribution: 'temporary test fixture' }
      };
      course.lessonIds.unshift(lessonId);
      source.lessons.unshift(lesson);
      source.examples.push(example, exerciseStarter, exerciseSolution);
      source.samples.push(sample);
      source.topicExamples[topicId].unshift(exerciseStarterId, exerciseSolutionId, exampleId);
      source.topicLessons[topicId].unshift(lessonId);
      fs.writeFileSync(catalogPath, `${JSON.stringify(source, null, 2)}\n`);

      const dslSource = '| G | 4.d 4.u 4.d 4.d |\n';
      const exerciseStarterSource = '| Dm | 4.d 4.d 4.d 4.d |\n';
      const exerciseSolutionSource = '| Dm | 4.u 4.d 4.u 4.d |\n';
      for (const [relativePath, body] of [
        [sourcePath, dslSource],
        [exerciseStarter.sourcePath, exerciseStarterSource],
        [exerciseSolution.sourcePath, exerciseSolutionSource]
      ]) {
        const fixturePath = path.join(tempRoot, relativePath);
        fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
        fs.writeFileSync(fixturePath, body);
      }
      for (const [locale, body] of [
        ['ja', '一時repoの日英本文には lessonprobeunique があります。'],
        ['en', 'This temporary lesson body contains lessonprobeunique.']
      ]) {
        const stepPath = path.join(tempRoot, `docs/tutorials/${locale}/${lessonId}/${stepId}.md`);
        fs.mkdirSync(path.dirname(stepPath), { recursive: true });
        fs.writeFileSync(stepPath, `${body}\n`);
      }

      const fencedContent = {
        ja: { comment: '日本語コードコメント', after: 'コード例の後にも日本語の説明が残ります。', next: '次トピック独立テスト用の文です。' },
        en: { comment: 'English DSL comment', after: 'English prose after the code example stays here.', next: 'Next-topic independence sentinel.' }
      };
      const nextTopicIds: Record<string, string> = {};
      for (const locale of ['ja', 'en'] as const) {
        const helpPath = path.join(tempRoot, `docs/help/${locale}/language.md`);
        const helpText = fs.readFileSync(helpPath, 'utf8').replace(/\r\n?/gu, '\n');
        const topics = help.extractPageTopics(helpText).topics;
        const topicIndex = topics.findIndex((entry: any) => entry.id === topicId);
        assert.ok(topicIndex >= 0 && topics[topicIndex + 1], `${locale} target topic has a following topic`);
        const nextTopic = topics[topicIndex + 1];
        nextTopicIds[locale] = nextTopic.id;
        const lines = helpText.split('\n');
        const fenceLines = [
          '', '```guitardsl', `# ${fencedContent[locale].comment}`,
          '| G | 4.d 4.u 4.d 4.d |', '```', '', fencedContent[locale].after, ''
        ];
        lines.splice(nextTopic.line - 1, 0, ...fenceLines);
        const updatedTopics = help.extractPageTopics(lines.join('\n')).topics;
        const updatedNextTopic = updatedTopics.find((entry: any) => entry.id === nextTopic.id);
        assert.ok(updatedNextTopic);
        lines.splice(updatedNextTopic.line + 2, 0, fencedContent[locale].next);
        fs.writeFileSync(helpPath, lines.join('\n'));
      }

      const tsxLoader = path.join(ROOT, 'node_modules/tsx/dist/loader.mjs');
      assert.ok(fs.existsSync(tsxLoader), 'tsx loader is installed for the temporary generator scripts');
      for (const script of ['generate-learning.mjs', 'check-learning-sync.mjs']) {
        const result = spawnSync(process.execPath, ['--import', tsxLoader, path.join(tempRoot, 'scripts', script)], {
          cwd: tempRoot,
          encoding: 'utf8'
        });
        assert.strictEqual(result.error, undefined, result.error?.message);
        assert.strictEqual(result.status, 0, `${script} failed:\n${result.stdout}\n${result.stderr}`);
      }

      const tempLib = await import(pathToFileURL(path.join(tempRoot, 'scripts/learning-sync-lib.mjs')).href);
      const core = await import('../../packages/core/src/index');
      const completeCatalog = tempLib.buildLearningCatalog(tempRoot, core);
      assert.deepStrictEqual(completeCatalog.errors, [], 'all exercises pass with the new lesson ordered first');
      const lessonOrder = completeCatalog.catalog.lessons.map((entry: any) => entry.id);
      assert.ok(lessonOrder.indexOf(lessonId) < lessonOrder.indexOf(STROKE_LESSON_ID));
      const exercises = completeCatalog.catalog.lessons.flatMap((entry: any) => entry.steps
        .filter((step: any) => step.exercise)
        .map((step: any) => ({ lessonId: entry.id, stepId: step.id, exercise: step.exercise })));
      assert.strictEqual(exercises.length, exerciseCountBeforeAuthoring + 1);
      const addedExercise = exercises.find((entry: any) => entry.lessonId === lessonId && entry.stepId === stepId);
      assert.ok(addedExercise, 'the added lesson and step expose their exercise by stable IDs');
      assert.strictEqual(addedExercise.exercise.starterExampleId, exerciseStarterId);
      assert.strictEqual(addedExercise.exercise.solutionExampleId, exerciseSolutionId);
      const strokeExampleIds = [strokeStep.exercise.starterExampleId, strokeStep.exercise.solutionExampleId];
      const strokeScores = new Map(strokeExampleIds.map((id: string) => {
        const example = source.examples.find((entry: any) => entry.id === id);
        return [id, { source: fs.readFileSync(path.join(tempRoot, example.sourcePath), 'utf8'), score: core.parseGuitarDsl(fs.readFileSync(path.join(tempRoot, example.sourcePath), 'utf8')) }];
      }));
      const strokeOnlyErrors: string[] = [];
      tempLib.verifyExercises({ lessons: [{ ...strokeLesson, steps: [strokeStep] }] }, strokeScores, core, strokeOnlyErrors);
      assert.deepStrictEqual(strokeOnlyErrors, [], 'the targeted stroke exercise passes independently of the added lesson');

      const apiPath = path.join(tempRoot, 'packages/learning/src/index.ts');
      const api = await import(pathToFileURL(apiPath).href);
      const generated = api.getLearningCatalog();
      const addedLesson = generated.lessons.find((entry: any) => entry.id === lessonId);
      assert.ok(addedLesson);
      assert.ok(addedLesson.steps.find((entry: any) => entry.id === stepId).body.ja.includes('lessonprobeunique'));
      assert.ok(addedLesson.steps.find((entry: any) => entry.id === stepId).body.en.includes('lessonprobeunique'));
      assert.deepStrictEqual(addedLesson.steps.find((entry: any) => entry.id === stepId).exercise.checks[1].directions, ['up', 'down', 'up', 'down']);
      assert.strictEqual(generated.examples.find((entry: any) => entry.id === exampleId).source, dslSource);
      assert.strictEqual(generated.examples.find((entry: any) => entry.id === exerciseStarterId).source, exerciseStarterSource);
      assert.strictEqual(generated.examples.find((entry: any) => entry.id === exerciseSolutionId).source, exerciseSolutionSource);
      assert.deepStrictEqual(generated.samples.find((entry: any) => entry.id === sampleId).rights, sample.rights);
      assert.ok(api.searchLearning('lessonprobeunique', 'ja').some((entry: any) => entry.id === lessonId));
      assert.ok(api.searchLearning('lessonprobeunique', 'en').some((entry: any) => entry.id === lessonId));
      assert.ok(api.searchLearning(sampleId, 'en').some((entry: any) => entry.id === sampleId));

      const helpInputs = help.loadRepoInputs(tempRoot);
      const renderedHelp = help.renderAll(helpInputs);
      const sectionBody = (markdown: string, title: string): string | null => {
        const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
        let sectionStart = -1;
        let fence: { char: string; length: number } | null = null;
        for (let index = 0; index < lines.length; index++) {
          const marker = /^\s*(`{3,}|~{3,})/u.exec(lines[index]);
          if (marker) {
            if (!fence) fence = { char: marker[1][0], length: marker[1].length };
            else if (marker[1][0] === fence.char && marker[1].length >= fence.length) fence = null;
            continue;
          }
          if (fence) continue;
          const heading = /^(#{1,6})\s+(.+?)\s*$/u.exec(lines[index]);
          if (sectionStart >= 0 && heading) return lines.slice(sectionStart, index).join('\n').trim();
          if (heading?.[2] === title) sectionStart = index + 1;
        }
        return sectionStart >= 0 ? lines.slice(sectionStart).join('\n').trim() : null;
      };
      for (const locale of ['ja', 'en'] as const) {
        const topic = generated.topics.find((entry: any) => entry.id === topicId);
        const nextTopic = generated.topics.find((entry: any) => entry.id === nextTopicIds[locale]);
        const helpRelativePath = locale === 'ja' ? 'media/help/guitardsl-help.ja.md' : 'media/help/guitardsl-help.en.md';
        const helpBody = sectionBody(renderedHelp[helpRelativePath], topic.title[locale]);
        assert.strictEqual(helpBody, topic.body[locale], `${locale} generated Help and learning topic bodies match`);
        assert.ok(topic.body[locale].includes(`\`\`\`guitardsl\n# ${fencedContent[locale].comment}\n| G | 4.d 4.u 4.d 4.d |\n\`\`\``));
        assert.ok(topic.body[locale].includes(fencedContent[locale].after));
        assert.ok(!topic.body[locale].includes(fencedContent[locale].next));
        assert.ok(nextTopic.body[locale].includes(fencedContent[locale].next));
      }
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects unknown schema fields, incomplete localization, invalid IDs, and unsupported exercise checks', async () => {
    const lib = await load();
    const source = readJson('docs/learning/catalog.json');
    assert.deepStrictEqual(lib.validateLearningSource(source, core), []);

    const unknownVersion = structuredClone(source);
    unknownVersion.schemaVersion = 2;
    assert.ok(lib.validateLearningSource(unknownVersion, core).some((error: string) => error.includes('schemaVersion')));

    const unknownField = structuredClone(source);
    lessonById(unknownField, STROKE_LESSON_ID).unexpected = true;
    assert.ok(lib.validateLearningSource(unknownField, core).some((error: string) => error.includes('unknown field')));

    const invalidId = structuredClone(source);
    const invalidExample = invalidId.examples.find((entry: any) => entry.id === STROKE_STARTER_EXAMPLE_ID);
    assert.ok(invalidExample, `example ${STROKE_STARTER_EXAMPLE_ID} exists`);
    invalidExample.id = 'Stroke Starter';
    assert.ok(lib.validateLearningSource(invalidId, core).some((error: string) => error.includes('must match')));

    const missingTranslation = structuredClone(source);
    delete lessonById(missingTranslation, STROKE_LESSON_ID).title.ja;
    assert.ok(lib.validateLearningSource(missingTranslation, core).some((error: string) => error.includes('title.ja')));

    const badExercise = structuredClone(source);
    const { step: badExerciseStep } = lessonStepById(badExercise, STROKE_LESSON_ID, STROKE_STEP_ID);
    badExerciseStep.exercise = { ...strokeExerciseFixture, checks: [{ kind: 'rhythm-directions', measure: 0, directions: ['left'] }] };
    assert.ok(lib.validateLearningSource(badExercise, core).some((error: string) => error.includes('directions')));

    const nullOptional = structuredClone(source);
    lessonStepById(nullOptional, STROKE_LESSON_ID, STROKE_STEP_ID).step.exercise = null;
    assert.ok(lib.validateLearningSource(nullOptional, core).some((error: string) => error.includes('exercise')));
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
    assert.deepStrictEqual(scores.get('stroke-basics-solution').score.measures[0].rhythms.map((item: any) => [item.down, item.up, item.isRest]), [
      [true, false, false], [false, true, false], [true, false, false], [true, false, false]
    ]);
  });

  it('publishes all twenty help lessons with practice, hint, and solution steps without grading', async () => {
    const { getLearningCatalog } = await loadApi();
    const catalog = getLearningCatalog();
    const lessons = catalog.lessons.filter(lesson => !['momiji-a', 'momiji-b'].includes(lesson.id));
    assert.strictEqual(lessons.length, 20);
    for (const lesson of lessons) {
      const [intro, hint, solution] = lesson.steps;
      assert.strictEqual(lesson.steps.length, 3, lesson.id);
      assert.ok(lesson.steps.every(step => step.exercise === undefined), lesson.id);
      assert.ok(intro.exampleIds.includes(`${lesson.id}-starter`), lesson.id);
      assert.strictEqual(hint.id, 'practice-hint');
      assert.strictEqual(solution.id, 'practice-solution');
      assert.deepStrictEqual(solution.exampleIds, [`${lesson.id}-solution`]);
      assert.ok(hint.body.ja && hint.body.en && solution.body.ja && solution.body.en, lesson.id);
    }
  });

  it('rejects ambiguous, directionless, reversed, extra-measure, and diagnostic exercise solutions', async () => {
    const lib = await load();
    const core = await import('../../packages/core/src/index');
    const source = readJson('docs/learning/catalog.json');
    const { lesson: strokeLesson, step: strokeStep } = lessonStepById(source, STROKE_LESSON_ID, STROKE_STEP_ID);
    const exercise = strokeExerciseFixture;
    const targetedExerciseSource = { lessons: [{ ...strokeLesson, steps: [{ ...strokeStep, exercise }] }] };
    const starterPath = path.join(ROOT, 'docs/tutorials/fixtures/stroke-basics-starter.guitardsl');
    const starter = fs.readFileSync(starterPath, 'utf8');
    const runExercise = (solutionText: string, starterText = starter) => {
      const scores = new Map([
        [exercise.starterExampleId, { source: starterText, score: core.parseGuitarDsl(starterText) }],
        [exercise.solutionExampleId, { source: solutionText, score: core.parseGuitarDsl(solutionText) }]
      ]);
      const errors: string[] = [];
      lib.verifyExercises(targetedExerciseSource, scores, core, errors);
      return errors;
    };
    const valid = fs.readFileSync(path.join(ROOT, 'docs/tutorials/fixtures/stroke-basics-solution.guitardsl'), 'utf8');

    assert.deepStrictEqual(runExercise(valid), []);
    assert.deepStrictEqual(runExercise('| C | 4.d   4.u  4.d 4.d |'), []);
    assert.deepStrictEqual(runExercise('| C | 4.d.a 4.u.g 4.d.a 4.d.g |'), []);
    assert.ok(runExercise('| C | 4.d.u 4.u 4.d 4.d |').some(error => error.includes('solution does not satisfy')));
    assert.ok(runExercise('| C | r4.d 4.u 4.d 4.d |').some(error => error.includes('solution does not satisfy')));
    assert.ok(runExercise('| C | 4 4.u 4.d 4.d |').some(error => error.includes('solution does not satisfy')));
    assert.ok(runExercise('| C | 4.u 4.d 4.d 4.d |').some(error => error.includes('solution does not satisfy')));
    assert.ok(runExercise('| C | 4.d 4.u 4.d 4.d | 4.d 4.d 4.d 4.d |').some(error => error.includes('solution does not satisfy')));
    assert.ok(runExercise('| C | 4.d.zz 4.u 4.d 4.d |').some(error => error.includes('solution example has parser diagnostics')));
    assert.ok(runExercise(valid, valid).some(error => error.includes('starter must fail at least one')));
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
    assert.ok(errors.some((error: string) => error.includes('topic-one')));
    assert.ok(errors.some((error: string) => error.includes('docs/help/ja/language.md')));
    assert.ok(errors.some((error: string) => error.includes('docs/help/en/language.md')));
    assert.ok(errors.some((error: string) => error.includes('docs/tutorials/ja/lesson-one/step-one.md')));
    assert.ok(errors.some((error: string) => error.includes('docs/tutorials/en/lesson-one/step-one.md')));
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
    assert.ok(Object.isFrozen(catalog.topics.find((topic: any) => topic.id === 'language-rhythm-strokes')));
    assert.strictEqual(api.resolveLocale('ja'), 'ja');
    assert.strictEqual(api.resolveLocale('ja-JP'), 'ja');
    assert.strictEqual(api.resolveLocale('ja-JP-mac'), 'ja');
    assert.strictEqual(api.resolveLocale('en-US'), 'en');
    assert.strictEqual(api.resolveLocale('fr'), 'en');
    assert.deepStrictEqual(api.searchLearning('', 'en'), []);
    assert.deepStrictEqual(api.searchLearning('stroke-basics', 'en').slice(0, 1), [{ kind: 'lesson', id: 'stroke-basics', title: 'Down and Up Strokes' }]);
    assert.ok(api.searchLearning('Down and Up Strokes', 'en').some((result: any) => result.id === STROKE_LESSON_ID));
    assert.ok(api.searchLearning('ストローク', 'ja').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('ｓｔｒｏｋｅ', 'en').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('mel:', 'en').some((result: any) => result.id === 'language-melody-lyrics'));
    assert.ok(api.searchLearning('4.d', 'en').some((result: any) => result.id === 'language-rhythm-strokes'));
    assert.ok(api.searchLearning('stroke', 'en').some((result: any) => result.id === 'wind-compass'));
    assert.deepStrictEqual(api.searchLearning('stroke unknown-term', 'en'), []);
    assert.deepStrictEqual(api.searchLearning('stroke', 'en'), api.searchLearning('stroke', 'en'));
  });
});
