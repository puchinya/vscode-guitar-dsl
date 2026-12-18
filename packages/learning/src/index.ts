import { GENERATED_LEARNING_CATALOG } from './generated/catalog';
import type { LearningCatalog, ReadonlyDeep, SearchResult } from './types';

export * from './types';

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const catalog = deepFreeze(GENERATED_LEARNING_CATALOG);

/** Return the same recursively frozen, local catalog snapshot on every call. */
export function getLearningCatalog(): ReadonlyDeep<LearningCatalog> {
  return catalog;
}

export function resolveLocale(locale: string): 'ja' | 'en' {
  return /^ja(?:-|$)/iu.test(locale) ? 'ja' : 'en';
}

const normalize = (value: string): string => value.normalize('NFKC').toLowerCase().trim();
const allHaveTerms = (fields: string[], terms: string[]): boolean => {
  const searchable = fields.map(normalize).filter(Boolean);
  return terms.every(term => searchable.some(field => field.includes(term)));
};
const containsAllInTitle = (titles: string[], terms: string[]): boolean => allHaveTerms(titles, terms);

type RankedResult = { result: SearchResult; rank: number; kindRank: number; order: number };

/** Search local topics, lessons, and samples. Results are deterministic and have no I/O. */
export function searchLearning(query: string, locale: string): readonly SearchResult[] {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return Object.freeze([]);
  const terms = normalizedQuery.split(/\s+/u).filter(Boolean);
  const language = resolveLocale(locale);
  const topicById = new Map(catalog.topics.map(topic => [topic.id, topic]));
  const ranked: RankedResult[] = [];
  const kindRank = { topic: 0, lesson: 1, sample: 2 } as const;
  let order = 0;

  for (const topic of catalog.topics) {
    const titles = [topic.title.ja, topic.title.en];
    const fields = [...titles, topic.body.ja, topic.body.en, ...topic.keywords.ja, ...topic.keywords.en, topic.id];
    if (allHaveTerms(fields, terms)) {
      const exactId = normalize(topic.id) === normalizedQuery;
      const exactTitle = titles.some(title => normalize(title) === normalizedQuery);
      const rank = exactId ? 0 : exactTitle ? 1 : containsAllInTitle(titles, terms) ? 2 : 3;
      ranked.push({ result: { kind: 'topic', id: topic.id, title: topic.title[language] }, rank, kindRank: kindRank.topic, order });
    }
    order++;
  }
  for (const lesson of catalog.lessons) {
    const titles = [lesson.title.ja, lesson.title.en];
    const fields = [
      ...titles, lesson.description.ja, lesson.description.en,
      ...lesson.objectives.ja, ...lesson.objectives.en, lesson.id,
      ...lesson.steps.flatMap(step => [step.title.ja, step.title.en, step.body.ja, step.body.en])
    ];
    if (allHaveTerms(fields, terms)) {
      const exactId = normalize(lesson.id) === normalizedQuery;
      const exactTitle = titles.some(title => normalize(title) === normalizedQuery);
      const rank = exactId ? 0 : exactTitle ? 1 : containsAllInTitle(titles, terms) ? 2 : 3;
      ranked.push({ result: { kind: 'lesson', id: lesson.id, title: lesson.title[language] }, rank, kindRank: kindRank.lesson, order });
    }
    order++;
  }
  for (const sample of catalog.samples) {
    const titles = [sample.title.ja, sample.title.en];
    const relatedTopics = sample.topicIds.map(id => topicById.get(id)).filter((topic): topic is NonNullable<typeof topic> => Boolean(topic));
    const fields = [
      ...titles, sample.description.ja, sample.description.en, sample.id,
      ...relatedTopics.flatMap(topic => [...topic.title.ja.split(/\s+/u), ...topic.title.en.split(/\s+/u), topic.body.ja, topic.body.en, ...topic.keywords.ja, ...topic.keywords.en])
    ];
    if (allHaveTerms(fields, terms)) {
      const exactId = normalize(sample.id) === normalizedQuery;
      const exactTitle = titles.some(title => normalize(title) === normalizedQuery);
      const rank = exactId ? 0 : exactTitle ? 1 : containsAllInTitle(titles, terms) ? 2 : 3;
      ranked.push({ result: { kind: 'sample', id: sample.id, title: sample.title[language] }, rank, kindRank: kindRank.sample, order });
    }
    order++;
  }
  ranked.sort((a, b) => a.rank - b.rank || a.kindRank - b.kindRank || a.order - b.order);
  return Object.freeze(ranked.map(item => Object.freeze(item.result)));
}

/** Solutions are disclosed only from their exercise. */
export function isLearningSolution(id: string): boolean {
  return catalog.lessons.some(l => l.steps.some(s => s.exercise?.solutionExampleId === id));
}
