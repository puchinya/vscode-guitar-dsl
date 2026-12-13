// Deterministic validation and generation for the shared learning catalog.
// Content checks use the existing GuitarDSL core APIs supplied by the caller.
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { extractPageTopics, extractSections, renderAll as renderHelpAll, sectionDigest, validateManifest } from './help-sync-lib.mjs';

const ID = /^[a-z][a-z0-9-]*$/u;
const LEVELS = new Set(['beginner', 'intermediate', 'advanced']);
const CATEGORIES = new Set(['chords', 'accompaniment', 'ballad', 'lead-sheet', 'solo-tab', 'jazz', 'odd-meter', 'advanced', 'notation-catalog']);
const DIRECTIONS = new Set(['down', 'up', 'rest']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const exactKeys = (value, required, optional, where, errors) => {
  if (!isRecord(value)) { errors.push(`${where}: must be an object`); return false; }
  for (const key of required) if (!own(value, key)) errors.push(`${where}.${key}: is required`);
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`${where}.${key}: unknown field`);
  return true;
};
const string = (value, where, errors) => { if (!nonempty(value)) errors.push(`${where}: must be a non-empty string`); };
const id = (value, where, errors) => { if (typeof value !== 'string' || !ID.test(value)) errors.push(`${where}: must match ^[a-z][a-z0-9-]*$`); };
const list = (value, where, errors, min = 0) => {
  if (!Array.isArray(value) || value.length < min) { errors.push(`${where}: must be an array${min ? ` with at least ${min} item(s)` : ''}`); return false; }
  return true;
};
const uniqueList = (values, where, errors) => {
  const seen = new Set();
  for (const value of values) { if (seen.has(value)) errors.push(`${where}: duplicate reference "${value}"`); seen.add(value); }
};
const localized = (value, where, errors, array = false) => {
  if (!exactKeys(value, ['ja', 'en'], [], where, errors)) return;
  for (const locale of ['ja', 'en']) {
    if (array) {
      if (list(value[locale], `${where}.${locale}`, errors, 1)) value[locale].forEach((entry, index) => string(entry, `${where}.${locale}[${index}]`, errors));
    } else string(value[locale], `${where}.${locale}`, errors);
  }
};

function validateRefs(refs, where, errors) {
  if (!list(refs, where, errors, 1)) return;
  const seen = new Set();
  refs.forEach((ref, index) => {
    const at = `${where}[${index}]`;
    exactKeys(ref, ['source', 'section', 'reviewedSourceSha256'], [], at, errors);
    string(ref?.source, `${at}.source`, errors);
    string(ref?.section, `${at}.section`, errors);
    if (typeof ref?.reviewedSourceSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(ref.reviewedSourceSha256)) errors.push(`${at}.reviewedSourceSha256: must be a 64-character lowercase SHA-256`);
    const key = `${ref?.source}:${ref?.section}`;
    if (seen.has(key)) errors.push(`${where}: duplicate spec reference ${key}`);
    seen.add(key);
  });
}

function validateCheck(check, where, errors) {
  if (!isRecord(check)) { errors.push(`${where}: must be an object`); return; }
  if (check.kind === 'measure-count') {
    exactKeys(check, ['kind', 'count'], [], where, errors);
    if (!Number.isInteger(check.count) || check.count <= 0) errors.push(`${where}.count: must be a positive integer`);
  } else if (check.kind === 'rhythm-directions') {
    exactKeys(check, ['kind', 'measure', 'directions'], [], where, errors);
    if (!Number.isInteger(check.measure) || check.measure < 0) errors.push(`${where}.measure: must be a zero-based non-negative integer`);
    if (list(check.directions, `${where}.directions`, errors, 1) && check.directions.some(direction => !DIRECTIONS.has(direction))) errors.push(`${where}.directions: entries must be down, up, or rest`);
  } else errors.push(`${where}.kind: unsupported check kind`);
}

function validateExercise(exercise, where, errors) {
  exactKeys(exercise, ['starterExampleId', 'solutionExampleId', 'hint', 'explanation', 'checks'], [], where, errors);
  id(exercise?.starterExampleId, `${where}.starterExampleId`, errors);
  id(exercise?.solutionExampleId, `${where}.solutionExampleId`, errors);
  localized(exercise?.hint, `${where}.hint`, errors);
  localized(exercise?.explanation, `${where}.explanation`, errors);
  if (list(exercise?.checks, `${where}.checks`, errors, 1)) exercise.checks.forEach((check, i) => validateCheck(check, `${where}.checks[${i}]`, errors));
}

export function validateLearningSource(source) {
  const errors = [];
  exactKeys(source, ['schemaVersion', 'courses', 'lessons', 'examples', 'samples', 'topicExamples', 'topicLessons'], [], 'catalog', errors);
  if (source?.schemaVersion !== 1) errors.push('catalog.schemaVersion: must equal 1');
  for (const key of ['courses', 'lessons', 'examples', 'samples']) list(source?.[key], `catalog.${key}`, errors);
  for (const mapName of ['topicExamples', 'topicLessons']) {
    if (!isRecord(source?.[mapName])) errors.push(`catalog.${mapName}: must be an object of topic ID to ID array`);
    else for (const [topicId, values] of Object.entries(source[mapName])) {
      id(topicId, `catalog.${mapName} key`, errors);
      if (list(values, `catalog.${mapName}.${topicId}`, errors)) {
        values.forEach((value, i) => id(value, `catalog.${mapName}.${topicId}[${i}]`, errors));
        uniqueList(values, `catalog.${mapName}.${topicId}`, errors);
      }
    }
  }
  if (Array.isArray(source?.courses)) source.courses.forEach((course, i) => {
    const at = `catalog.courses[${i}]`;
    exactKeys(course, ['id', 'title', 'description', 'level', 'lessonIds'], [], at, errors);
    id(course?.id, `${at}.id`, errors); localized(course?.title, `${at}.title`, errors); localized(course?.description, `${at}.description`, errors);
    if (!LEVELS.has(course?.level)) errors.push(`${at}.level: unsupported level`);
    if (list(course?.lessonIds, `${at}.lessonIds`, errors, 1)) { course.lessonIds.forEach((v, j) => id(v, `${at}.lessonIds[${j}]`, errors)); uniqueList(course.lessonIds, `${at}.lessonIds`, errors); }
  });
  if (Array.isArray(source?.lessons)) source.lessons.forEach((lesson, i) => {
    const at = `catalog.lessons[${i}]`;
    exactKeys(lesson, ['id', 'title', 'description', 'objectives', 'minutes', 'specRefs', 'topicIds', 'steps'], [], at, errors);
    id(lesson?.id, `${at}.id`, errors); localized(lesson?.title, `${at}.title`, errors); localized(lesson?.description, `${at}.description`, errors); localized(lesson?.objectives, `${at}.objectives`, errors, true);
    if (!Number.isInteger(lesson?.minutes) || lesson.minutes <= 0) errors.push(`${at}.minutes: must be a positive integer`);
    validateRefs(lesson?.specRefs, `${at}.specRefs`, errors);
    if (list(lesson?.topicIds, `${at}.topicIds`, errors, 1)) { lesson.topicIds.forEach((v, j) => id(v, `${at}.topicIds[${j}]`, errors)); uniqueList(lesson.topicIds, `${at}.topicIds`, errors); }
    if (list(lesson?.steps, `${at}.steps`, errors, 1)) {
      const stepIds = new Set();
      lesson.steps.forEach((step, j) => {
        const stepAt = `${at}.steps[${j}]`;
        exactKeys(step, ['id', 'title', 'exampleIds'], ['exercise'], stepAt, errors);
        id(step?.id, `${stepAt}.id`, errors);
        if (stepIds.has(step?.id)) errors.push(`${stepAt}.id: duplicate step ID within lesson`); stepIds.add(step?.id);
        localized(step?.title, `${stepAt}.title`, errors);
        if (list(step?.exampleIds, `${stepAt}.exampleIds`, errors, 1)) { step.exampleIds.forEach((v, k) => id(v, `${stepAt}.exampleIds[${k}]`, errors)); uniqueList(step.exampleIds, `${stepAt}.exampleIds`, errors); }
        if (own(step ?? {}, 'exercise')) validateExercise(step.exercise, `${stepAt}.exercise`, errors);
      });
    }
  });
  if (Array.isArray(source?.examples)) source.examples.forEach((example, i) => {
    const at = `catalog.examples[${i}]`;
    exactKeys(example, ['id', 'title', 'description', 'sourcePath', 'specRefs', 'expectedDiagnostics', 'render', 'playback'], [], at, errors);
    id(example?.id, `${at}.id`, errors); localized(example?.title, `${at}.title`, errors); localized(example?.description, `${at}.description`, errors);
    string(example?.sourcePath, `${at}.sourcePath`, errors);
    if (typeof example?.sourcePath === 'string' && !example.sourcePath.endsWith('.guitardsl')) errors.push(`${at}.sourcePath: complete examples must use a .guitardsl file`);
    validateRefs(example?.specRefs, `${at}.specRefs`, errors);
    if (list(example?.expectedDiagnostics, `${at}.expectedDiagnostics`, errors)) example.expectedDiagnostics.forEach((diag, j) => {
      const diagAt = `${at}.expectedDiagnostics[${j}]`;
      exactKeys(diag, ['code', 'severity'], [], diagAt, errors); string(diag?.code, `${diagAt}.code`, errors);
      if (!['error', 'warning'].includes(diag?.severity)) errors.push(`${diagAt}.severity: must be error or warning`);
    });
    if (typeof example?.render !== 'boolean') errors.push(`${at}.render: must be boolean`);
    if (typeof example?.playback !== 'boolean') errors.push(`${at}.playback: must be boolean`);
    if (example?.playback && (!example?.render || (Array.isArray(example?.expectedDiagnostics) && example.expectedDiagnostics.length))) errors.push(`${at}: playback requires render=true and no expected diagnostics`);
    if (Array.isArray(example?.expectedDiagnostics) && example.expectedDiagnostics.length && (example.render || example.playback)) errors.push(`${at}: diagnostic examples must set render=false and playback=false`);
  });
  if (Array.isArray(source?.samples)) source.samples.forEach((sample, i) => {
    const at = `catalog.samples[${i}]`;
    exactKeys(sample, ['id', 'title', 'description', 'category', 'level', 'exampleId', 'topicIds', 'specRefs', 'rights'], [], at, errors);
    id(sample?.id, `${at}.id`, errors); localized(sample?.title, `${at}.title`, errors); localized(sample?.description, `${at}.description`, errors);
    if (!CATEGORIES.has(sample?.category)) errors.push(`${at}.category: unsupported category`);
    if (!LEVELS.has(sample?.level)) errors.push(`${at}.level: unsupported level`);
    id(sample?.exampleId, `${at}.exampleId`, errors);
    if (list(sample?.topicIds, `${at}.topicIds`, errors, 1)) { sample.topicIds.forEach((v, j) => id(v, `${at}.topicIds[${j}]`, errors)); uniqueList(sample.topicIds, `${at}.topicIds`, errors); }
    validateRefs(sample?.specRefs, `${at}.specRefs`, errors);
    exactKeys(sample?.rights, ['license', 'attribution'], [], `${at}.rights`, errors); string(sample?.rights?.license, `${at}.rights.license`, errors); string(sample?.rights?.attribution, `${at}.rights.attribution`, errors);
  });
  for (const kind of ['courses', 'lessons', 'examples', 'samples']) {
    const entities = Array.isArray(source?.[kind]) ? source[kind] : [];
    const ids = new Set();
    for (const entity of entities) { if (typeof entity?.id === 'string' && ids.has(entity.id)) errors.push(`catalog.${kind}: duplicate ID "${entity.id}"`); ids.add(entity?.id); }
  }
  return errors;
}

export function normalizedRepoPath(repoRoot, sourcePath, where = 'sourcePath', errors = []) {
  if (typeof sourcePath !== 'string' || !sourcePath || isAbsolute(sourcePath) || /^[A-Za-z]:\//u.test(sourcePath) || sourcePath.includes('\\')) {
    errors.push(`${where}: path must be a normalized repository-relative path`); return null;
  }
  const segments = sourcePath.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..') || sourcePath !== segments.join('/')) {
    errors.push(`${where}: path must not contain traversal or empty segments`); return null;
  }
  const absolutePath = resolve(repoRoot, ...segments);
  const rel = relative(resolve(repoRoot), absolutePath);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) { errors.push(`${where}: path escapes the repository`); return null; }
  if (!existsSync(absolutePath)) { errors.push(`${where}: file not found: ${sourcePath}`); return null; }
  const realRoot = realpathSync(repoRoot);
  const realFile = realpathSync(absolutePath);
  const realRel = relative(realRoot, realFile);
  if (realRel === '..' || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) { errors.push(`${where}: symlink resolves outside the repository`); return null; }
  return absolutePath;
}

function readLocalizedStep(repoRoot, lessonId, stepId, errors, where) {
  const result = {};
  for (const locale of ['ja', 'en']) {
    const path = `docs/tutorials/${locale}/${lessonId}/${stepId}.md`;
    const absolutePath = normalizedRepoPath(repoRoot, path, `${where}.${locale}`, errors);
    if (absolutePath) {
      const body = readFileSync(absolutePath, 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').trim();
      if (!body) errors.push(`${where}.${locale}: localized step body must not be empty`);
      result[locale] = body;
    }
  }
  return result;
}

function topicRows(manifest, pageFiles, errors) {
  const rows = [];
  const digestByRef = new Map((manifest.coverage ?? []).map(entry => [`${entry.source}:${entry.section}`, entry.reviewedSourceSha256]));
  for (const page of manifest.pages ?? []) {
    for (const locale of ['ja', 'en']) {
      const text = pageFiles[`${locale}/${page.id}`];
      if (typeof text !== 'string') continue;
      const { topics, errors: parseErrors } = extractPageTopics(text);
      parseErrors.forEach(error => errors.push(`docs/help/${locale}/${page.id}.md: ${error}`));
      const lines = text.replace(/\r\n?/gu, '\n').split('\n');
      for (let topicIndex = 0; topicIndex < topics.length; topicIndex++) {
        const item = topics[topicIndex];
        if (!item.id) continue;
        const start = item.line + 2; // skip heading, help-sources, and learn-id marker
        const nextTopic = topics[topicIndex + 1];
        const end = nextTopic ? nextTopic.line - 1 : lines.length;
        const body = lines.slice(start, end).filter(line => !/^<!--\s*(?:help-sources:|learn-id:)/u.test(line)).join('\n').trim();
        const refs = item.refs.map(ref => {
          const sha = digestByRef.get(`${ref.source}:${ref.section}`);
          if (!sha) errors.push(`topic ${item.id} (${locale}) references uncovered ${ref.source}:${ref.section}`);
          return { source: ref.source, section: ref.section, reviewedSourceSha256: sha ?? '' };
        });
        rows.push({ locale, id: item.id, pageId: page.id, depth: item.depth, title: item.heading, body, refs });
      }
    }
  }
  const grouped = new Map();
  for (const topic of rows) {
    const key = `${topic.pageId}:${topic.locale}`;
    const list = grouped.get(key) ?? []; list.push(topic); grouped.set(key, list);
  }
  for (const page of manifest.pages ?? []) {
    for (const locale of ['ja', 'en']) {
      const list = grouped.get(`${page.id}:${locale}`) ?? [];
      const parents = [];
      for (const topic of list) {
        while (parents.length && parents.at(-1).depth >= topic.depth) parents.pop();
        topic.parentId = parents.at(-1)?.id ?? null;
        parents.push(topic);
      }
    }
  }
  return rows;
}

function validateTopicMappings(source, topics, errors) {
  const topicIds = [...new Set(topics.map(topic => topic.id))];
  for (const id of ['command-reference', 'settings-reference']) if (topicIds.includes(id)) errors.push(`Help topic ID "${id}" is reserved for generated metadata`);
  const all = new Set([...topicIds, 'command-reference', 'settings-reference']);
  for (const mapName of ['topicExamples', 'topicLessons']) {
    const map = source?.[mapName];
    if (!isRecord(map)) continue;
    for (const topicId of Object.keys(map)) if (!all.has(topicId)) errors.push(`catalog.${mapName}: unknown Help topic "${topicId}"`);
  }
}

function validateGraph(source, topics, manifest, errors) {
  const courses = new Map((source.courses ?? []).map(row => [row.id, row]));
  const lessons = new Map((source.lessons ?? []).map(row => [row.id, row]));
  const examples = new Map((source.examples ?? []).map(row => [row.id, row]));
  const topicSet = new Set([...topics.map(topic => topic.id), 'command-reference', 'settings-reference']);
  const membership = new Map([...lessons.keys()].map(lessonId => [lessonId, 0]));
  for (const course of source.courses ?? []) for (const lessonId of course.lessonIds ?? []) {
    if (!lessons.has(lessonId)) errors.push(`course ${course.id} references unknown lesson ${lessonId}`);
    else membership.set(lessonId, (membership.get(lessonId) ?? 0) + 1);
  }
  for (const [lessonId, count] of membership) if (count !== 1) errors.push(`lesson ${lessonId} must belong to exactly one course (found ${count})`);
  for (const lesson of source.lessons ?? []) {
    for (const topicId of lesson.topicIds ?? []) if (!topicSet.has(topicId)) errors.push(`lesson ${lesson.id} references unknown topic ${topicId}`);
    for (const step of lesson.steps ?? []) {
      for (const exampleId of step.exampleIds ?? []) if (!examples.has(exampleId)) errors.push(`lesson ${lesson.id} step ${step.id} references unknown example ${exampleId}`);
      if (step.exercise) {
        for (const exampleId of [step.exercise.starterExampleId, step.exercise.solutionExampleId]) if (!examples.has(exampleId)) errors.push(`lesson ${lesson.id} step ${step.id} exercise references unknown example ${exampleId}`);
      }
    }
  }
  for (const sample of source.samples ?? []) {
    if (!examples.has(sample.exampleId)) errors.push(`sample ${sample.id} references unknown example ${sample.exampleId}`);
    for (const topicId of sample.topicIds ?? []) if (!topicSet.has(topicId)) errors.push(`sample ${sample.id} references unknown topic ${topicId}`);
  }
  for (const [topicId, ids] of Object.entries(source.topicExamples ?? {})) for (const exampleId of ids) if (!examples.has(exampleId)) errors.push(`topicExamples.${topicId} references unknown example ${exampleId}`);
  for (const [topicId, ids] of Object.entries(source.topicLessons ?? {})) for (const lessonId of ids) if (!lessons.has(lessonId)) errors.push(`topicLessons.${topicId} references unknown lesson ${lessonId}`);
  const digestByRef = new Map((manifest.coverage ?? []).map(entry => [`${entry.source}:${entry.section}`, entry.reviewedSourceSha256]));
  for (const [kind, entities] of [['lesson', source.lessons], ['example', source.examples], ['sample', source.samples]]) {
    for (const entity of entities ?? []) for (const ref of entity.specRefs ?? []) {
      const key = `${ref.source}:${ref.section}`;
      const actual = digestByRef.get(key);
      if (!actual) errors.push(`${kind} ${entity.id}: specRef ${key} is not covered by docs/help/help-manifest.json`);
      else if (actual !== ref.reviewedSourceSha256) {
        const affected = kind === 'lesson'
          ? (entity.steps ?? []).flatMap(step => ['ja', 'en'].map(locale => `docs/tutorials/${locale}/${entity.id}/${step.id}.md`)).join(', ')
          : entity.sourcePath;
        errors.push(`${kind} ${entity.id}: stale reviewedSourceSha256 for ${key}; review ${affected} against ${manifest.sources?.[ref.source] ?? ref.source}`);
      }
    }
  }
}

export function reportStaleDigestImpacts(source, manifest, specTexts, topicRows, errors) {
  const parsed = new Map();
  for (const [sourceId, text] of Object.entries(specTexts ?? {})) {
    if (typeof text === 'string') parsed.set(sourceId, extractSections(text).sections);
  }
  const examples = new Map((source.examples ?? []).map(example => [example.id, example]));
  for (const coverage of manifest.coverage ?? []) {
    const section = parsed.get(coverage.source)?.get(coverage.section);
    if (!section) continue;
    const actual = sectionDigest(section);
    if (actual === coverage.reviewedSourceSha256) continue;
    const topics = topicRows.filter(topic => topic.refs.some(ref => ref.source === coverage.source && ref.section === coverage.section));
    const topicIds = [...new Set(topics.map(topic => topic.id))].sort();
    const helpFiles = [...new Set(topics.map(topic => `docs/help/${topic.locale}/${topic.pageId}.md`))].sort();
    const affected = [];
    for (const lesson of source.lessons ?? []) if ((lesson.specRefs ?? []).some(ref => ref.source === coverage.source && ref.section === coverage.section)) {
      affected.push(`lesson ${lesson.id} (${lesson.steps.flatMap(step => ['ja', 'en'].map(locale => `docs/tutorials/${locale}/${lesson.id}/${step.id}.md`)).join(', ')})`);
    }
    for (const example of source.examples ?? []) if ((example.specRefs ?? []).some(ref => ref.source === coverage.source && ref.section === coverage.section)) affected.push(`example ${example.id} (${example.sourcePath})`);
    for (const sample of source.samples ?? []) if ((sample.specRefs ?? []).some(ref => ref.source === coverage.source && ref.section === coverage.section)) {
      affected.push(`sample ${sample.id} (${examples.get(sample.exampleId)?.sourcePath ?? sample.exampleId})`);
    }
    errors.push(`stale source digest ${coverage.source}:${coverage.section}; review topic IDs [${topicIds.join(', ') || '-'}] and locale files [${helpFiles.join(', ') || '-'}]; ${affected.join('; ') || 'no catalog entities reference this section'}`);
  }
}

function diagnosticSignature(diagnostics) {
  return diagnostics.map(diagnostic => `${diagnostic.code}:${diagnostic.severity}`).sort();
}

function assertSvg(svg, where, errors) {
  if (typeof svg !== 'string' || !/<svg\b/u.test(svg)) { errors.push(`${where}: core renderer did not return SVG`); return; }
  const viewBox = /\bviewBox="([^"]+)"/u.exec(svg)?.[1]?.trim().split(/[ ,]+/u).map(Number);
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0) errors.push(`${where}: rendered SVG has no finite positive viewBox`);
}

export function verifyExampleFiles(source, files, core, errors) {
  const scores = new Map();
  for (const example of source.examples ?? []) {
    const path = files.get(example.id);
    if (!path) continue;
    const body = readFileSync(path, 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
    if (!body.trim()) { errors.push(`example ${example.id}: DSL source is empty`); continue; }
    let score;
    try { score = core.parseGuitarDsl(body); }
    catch (error) { errors.push(`example ${example.id}: core parser threw ${error instanceof Error ? error.message : String(error)}`); continue; }
    scores.set(example.id, score);
    const expected = diagnosticSignature(example.expectedDiagnostics ?? []);
    const actual = diagnosticSignature(score.diagnostics ?? []);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`example ${example.id}: diagnostics differ; expected [${expected.join(', ')}], actual [${actual.join(', ')}]`);
    if (!expected.length && (score.diagnostics ?? []).length) errors.push(`example ${example.id}: normal example has parser diagnostics`);
    if (example.expectedDiagnostics?.length && (example.render || example.playback)) errors.push(`example ${example.id}: diagnostic example cannot render or play`);
    if (example.render && !expected.length) {
      try {
        assertSvg(core.renderContinuousSvg(score), `example ${example.id} continuous render`, errors);
        const sheets = core.renderScoreSheets(score, 'A4', 'portrait');
        if (!Array.isArray(sheets) || sheets.length === 0) errors.push(`example ${example.id}: core sheet renderer returned no pages`);
        else sheets.forEach((svg, index) => assertSvg(svg, `example ${example.id} sheet ${index}`, errors));
      } catch (error) { errors.push(`example ${example.id}: core renderer threw ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (example.playback && !expected.length) {
      try {
        const playback = core.buildPlaybackTimeline(score);
        if (!playback?.ok) errors.push(`example ${example.id}: core playback builder rejected the score${playback?.code ? ` (${playback.code})` : ''}`);
      } catch (error) { errors.push(`example ${example.id}: core playback builder threw ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  return scores;
}

/** Map contract-level rhythm directions to the existing parser-owned RhythmItem array.
 * Direction checks inspect only isRest/down/up; sound and technique flags do not affect the result.
 */
function coreRhythmDirections(measure) {
  if (!Array.isArray(measure?.rhythms)) return null;
  return measure.rhythms.map(item => {
    const flags = [item?.isRest, item?.down, item?.up];
    if (!flags.every(flag => typeof flag === 'boolean') || flags.filter(Boolean).length !== 1) return null;
    if (item.isRest) return 'rest';
    if (item.down) return 'down';
    if (item.up) return 'up';
    return null;
  });
}

function exerciseCheckPasses(score, check) {
  if (check.kind === 'measure-count') return score.measures.length === check.count;
  if (check.kind === 'rhythm-directions') {
    const measure = score.measures[check.measure];
    const directions = coreRhythmDirections(measure);
    return directions !== null
      && directions.length === check.directions.length
      && directions.every((direction, index) => direction === check.directions[index]);
  }
  return false;
}

export function verifyExercises(source, scores, errors) {
  for (const lesson of source.lessons ?? []) for (const step of lesson.steps ?? []) {
    if (!step.exercise) continue;
    const { starterExampleId, solutionExampleId, checks } = step.exercise;
    const starter = scores.get(starterExampleId);
    const solution = scores.get(solutionExampleId);
    if (!starter || !solution) {
      errors.push(`lesson ${lesson.id} step ${step.id}: exercise starter or solution has no parsed example`);
      continue;
    }
    if (starter.diagnostics.length) errors.push(`lesson ${lesson.id} step ${step.id}: starter example has parser diagnostics`);
    if (solution.diagnostics.length) errors.push(`lesson ${lesson.id} step ${step.id}: solution example has parser diagnostics`);
    const starterPasses = checks.map(check => exerciseCheckPasses(starter, check));
    const solutionPasses = checks.map(check => exerciseCheckPasses(solution, check));
    if (solutionPasses.some(passes => !passes)) errors.push(`lesson ${lesson.id} step ${step.id}: solution does not satisfy every exercise check`);
    if (starterPasses.every(Boolean)) errors.push(`lesson ${lesson.id} step ${step.id}: starter must fail at least one exercise check`);
  }
}

function localizedTopics(topicRows, manifest, errors) {
  const localizedById = new Map();
  for (const row of topicRows) {
    const value = localizedById.get(row.id) ?? { ja: null, en: null };
    value[row.locale] = row;
    localizedById.set(row.id, value);
  }
  const topics = [];
  const declared = new Map((manifest.pages ?? []).flatMap(page => (page.topics ?? []).map(topic => [topic.id, { pageId: page.id, keywords: topic.keywords }])));
  for (const [topicId, value] of localizedById) {
    const definition = declared.get(topicId);
    if (!value.ja || !value.en) { errors.push(`Help topic ${topicId}: both Japanese and English sources are required`); continue; }
    if (JSON.stringify(value.ja.refs) !== JSON.stringify(value.en.refs) || value.ja.depth !== value.en.depth || value.ja.parentId !== value.en.parentId) errors.push(`Help topic ${topicId}: ja and en hierarchy or spec refs differ`);
    topics.push({
      id: topicId, pageId: definition?.pageId ?? value.ja.pageId,
      parentId: value.ja.parentId,
      level: value.ja.depth,
      title: { ja: value.ja.title, en: value.en.title }, body: { ja: value.ja.body, en: value.en.body },
      keywords: definition?.keywords ?? { ja: [], en: [] }, specRefs: value.ja.refs
    });
  }
  return topics;
}

function generatedReferenceTopics(manifest, pageFiles, pkg, nls) {
  const rendered = renderHelpAll({ manifest, pageFiles, pkg, nls });
  const values = [];
  for (const [id, headingByLocale] of [
    ['command-reference', { ja: 'コマンド一覧', en: 'Command Reference' }],
    ['settings-reference', { ja: '設定一覧', en: 'Settings Reference' }]
  ]) {
    const localized = {};
    for (const locale of ['ja', 'en']) {
      const content = rendered[locale === 'ja' ? 'media/help/guitardsl-help.ja.md' : 'media/help/guitardsl-help.en.md'];
      const lines = content.split('\n');
      const headingIndex = lines.indexOf(`## ${headingByLocale[locale]}`);
      const nextHeadingIndex = lines.findIndex((line, index) => index > headingIndex && /^##\s/u.test(line));
      localized[locale] = lines.slice(headingIndex + 1, nextHeadingIndex < 0 ? lines.length : nextHeadingIndex).join('\n').trim();
    }
    values.push({ id, pageId: 'generated', parentId: null, level: 2,
      title: headingByLocale, body: localized, keywords: { ja: [], en: [] }, specRefs: [] });
  }
  return values;
}

function loadJson(path, errors, label) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { errors.push(`${label}: could not read JSON (${error instanceof Error ? error.message : String(error)})`); return null; }
}

function sourceInputs(repoRoot, source, errors) {
  const helpManifest = loadJson(join(repoRoot, 'docs/help/help-manifest.json'), errors, 'docs/help/help-manifest.json');
  const pageFiles = {};
  for (const page of helpManifest?.pages ?? []) for (const locale of ['ja', 'en']) {
    const path = join(repoRoot, 'docs/help', locale, `${page.id}.md`);
    try { pageFiles[`${locale}/${page.id}`] = readFileSync(path, 'utf8'); }
    catch { pageFiles[`${locale}/${page.id}`] = undefined; }
  }
  const specTexts = {};
  for (const [sourceId, path] of Object.entries(helpManifest?.sources ?? {})) {
    try { specTexts[sourceId] = readFileSync(join(repoRoot, path), 'utf8'); }
    catch { specTexts[sourceId] = undefined; }
  }
  const packageJson = loadJson(join(repoRoot, 'package.json'), errors, 'package.json');
  const nls = {
    en: loadJson(join(repoRoot, 'package.nls.json'), errors, 'package.nls.json'),
    ja: loadJson(join(repoRoot, 'package.nls.ja.json'), errors, 'package.nls.ja.json')
  };
  if (helpManifest && packageJson && nls.en && nls.ja) errors.push(...validateManifest(helpManifest, specTexts, pageFiles));
  return { helpManifest, pageFiles, packageJson, nls, specTexts };
}

export function buildLearningCatalog(repoRoot, core) {
  const errors = [];
  const source = loadJson(join(repoRoot, 'docs/learning/catalog.json'), errors, 'docs/learning/catalog.json');
  if (!source) return { catalog: null, errors };
  errors.push(...validateLearningSource(source));
  if (errors.length) return { catalog: null, errors };
  const { helpManifest, pageFiles, packageJson, nls, specTexts } = sourceInputs(repoRoot, source, errors);
  if (!helpManifest || !packageJson || !nls?.ja || !nls?.en) return { catalog: null, errors };

  const rows = topicRows(helpManifest, pageFiles, errors);
  reportStaleDigestImpacts(source, helpManifest, specTexts, rows, errors);
  validateTopicMappings(source, rows, errors);
  validateGraph(source, rows, helpManifest, errors);
  const topics = localizedTopics(rows, helpManifest, errors);
  const commandAndSettings = generatedReferenceTopics(helpManifest, pageFiles, packageJson, nls);

  const stepBodies = new Map();
  for (const lesson of source.lessons ?? []) for (const step of lesson.steps ?? []) {
    stepBodies.set(`${lesson.id}:${step.id}`, readLocalizedStep(repoRoot, lesson.id, step.id, errors, `lesson ${lesson.id} step ${step.id}`));
  }

  const exampleFiles = new Map();
  for (const example of source.examples ?? []) {
    const path = normalizedRepoPath(repoRoot, example.sourcePath, `example ${example.id}.sourcePath`, errors);
    if (path) exampleFiles.set(example.id, path);
  }
  const scores = core ? verifyExampleFiles(source, exampleFiles, core, errors) : new Map();
  if (core) verifyExercises(source, scores, errors);

  const allTopics = [...topics, ...commandAndSettings];
  const runtimeCatalog = {
    schemaVersion: 1,
    topics: allTopics,
    courses: source.courses,
    lessons: (source.lessons ?? []).map(lesson => ({
      ...lesson,
      steps: lesson.steps.map(step => ({ ...step, body: stepBodies.get(`${lesson.id}:${step.id}`) ?? { ja: '', en: '' } }))
    })),
    examples: (source.examples ?? []).map(example => ({
      id: example.id, title: example.title, description: example.description,
      source: exampleFiles.has(example.id) ? readFileSync(exampleFiles.get(example.id), 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n') : '',
      specRefs: example.specRefs, expectedDiagnostics: example.expectedDiagnostics,
      render: example.render, playback: example.playback
    })),
    samples: source.samples,
    topicExamples: source.topicExamples,
    topicLessons: source.topicLessons
  };
  return { catalog: runtimeCatalog, errors };
}

export function renderLearningModule(catalog) {
  return `// Generated by npm run generate:learning. Do not edit.\nimport type { LearningCatalog } from '../types';\n\nexport const GENERATED_LEARNING_CATALOG: LearningCatalog = ${JSON.stringify(catalog, null, 2)};\n`;
}


