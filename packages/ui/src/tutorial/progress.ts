import type { LearningCatalog, ReadonlyDeep } from '@guitardsl/learning';

export type TutorialCatalog = ReadonlyDeep<Pick<LearningCatalog,'courses'|'lessons'>>;
export type LessonProgress = { stepId: string; passedStepIds: string[]; completed: boolean };
export type TutorialProgress = { version: 2; lastLessonId: string; lessons: Record<string,LessonProgress> };
const record = (x: unknown): x is Record<string,unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9-]*$/u.test(x);
const first = (c: TutorialCatalog) => c.lessons.find(l => !['momiji-a','momiji-b'].includes(l.id)) ?? c.lessons[0];
const initialLesson = (l: TutorialCatalog['lessons'][number]): LessonProgress =>
  ({ stepId: l.steps[0].id, passedStepIds: [], completed: false });
export function initialProgress(c: TutorialCatalog): TutorialProgress {
  const l = first(c);
  if (!l) throw new Error('Empty tutorial catalog');
  return { version: 2, lastLessonId: l.id, lessons: {} };
}
export function sanitizeProgress(value: unknown, c: TutorialCatalog): TutorialProgress {
  if (!record(value) || value.version !== 2 || !id(value.lastLessonId) || !record(value.lessons)) throw new Error('Invalid tutorial progress');
  const lessons: Record<string,LessonProgress> = {};
  for (const [key,v] of Object.entries(value.lessons)) {
    if (!id(key) || !record(v) || !id(v.stepId) || !Array.isArray(v.passedStepIds)
      || !v.passedStepIds.every(id) || typeof v.completed !== 'boolean') throw new Error('Invalid lesson progress');
    const lesson = c.lessons.find(l => l.id === key);
    if (!lesson) { lessons[key] = { stepId: v.stepId, passedStepIds: [...new Set(v.passedStepIds)], completed: v.completed }; continue; }
    const passed = [...new Set(v.passedStepIds)].filter(s => lesson.steps.some(step => step.id === s && step.exercise));
    lessons[key] = { stepId: lesson.steps.some(s => s.id === v.stepId) ? v.stepId : lesson.steps[0].id,
      passedStepIds: passed, completed: v.completed && lesson.steps.every(s => !s.exercise || passed.includes(s.id)) };
  }
  return { version: 2, lastLessonId: c.lessons.some(l => l.id === value.lastLessonId) ? value.lastLessonId : initialProgress(c).lastLessonId, lessons };
}
export function migrateProgress(value: unknown, c: TutorialCatalog): TutorialProgress {
  const p = initialProgress(c);
  if (value === undefined) return p;
  if (!record(value) || value.version !== 1 || !Number.isInteger(value.stepIndex) || (value.stepIndex as number) < 0
    || (value.stepIndex as number) > 9 || typeof value.chordOnlyCompleted !== 'boolean'
    || typeof value.melodyCompleted !== 'boolean') throw new Error('Invalid legacy progress');
  const a = c.lessons.find(l => l.id === 'momiji-a'), b = c.lessons.find(l => l.id === 'momiji-b');
  if (!a || !b) throw new Error('Missing legacy lessons');
  const n = value.stepIndex as number;
  p.lastLessonId = n < 6 ? a.id : b.id;
  p.lessons[a.id] = { ...initialLesson(a), stepId: a.steps[n < 6 ? n : 5].id, completed: value.chordOnlyCompleted };
  p.lessons[b.id] = { ...initialLesson(b), stepId: b.steps[n >= 6 ? n - 6 : 0].id, completed: value.melodyCompleted };
  return p;
}
export const lessonProgress = (p: TutorialProgress, l: TutorialCatalog['lessons'][number]): LessonProgress =>
  p.lessons[l.id] ?? initialLesson(l);
export function canFinish(p: TutorialProgress, l: TutorialCatalog['lessons'][number]): boolean {
  const progress = lessonProgress(p,l);
  return progress.stepId === l.steps.at(-1)?.id && l.steps.every(s => !s.exercise || progress.passedStepIds.includes(s.id));
}
export type ProgressChange =
  | { type: 'selectLesson'; lessonId: string }
  | { type: 'selectStep'; stepId: string }
  | { type: 'previous' | 'next' | 'finishLesson' | 'resetLesson' | 'resetAll' }
  | { type: 'pass'; stepId: string };
export function reduceProgress(p: TutorialProgress, c: TutorialCatalog, action: ProgressChange): TutorialProgress | undefined {
  const next: TutorialProgress = { ...p, lessons: { ...p.lessons } };
  const current = c.lessons.find(l => l.id === p.lastLessonId);
  if (!current) return undefined;
  if (action.type === 'resetAll') return initialProgress(c);
  if (action.type === 'selectLesson') {
    if (!c.lessons.some(l => l.id === action.lessonId)) return undefined;
    next.lastLessonId = action.lessonId; return next;
  }
  const l = current, lp = { ...lessonProgress(p,l), passedStepIds: [...lessonProgress(p,l).passedStepIds] };
  const index = l.steps.findIndex(s => s.id === lp.stepId);
  if (action.type === 'resetLesson') next.lessons[l.id] = initialLesson(l);
  else {
    if (action.type === 'selectStep') {
      if (!l.steps.some(s => s.id === action.stepId)) return undefined;
      lp.stepId = action.stepId;
    } else if (action.type === 'previous' || action.type === 'next') {
      lp.stepId = l.steps[Math.max(0,Math.min(l.steps.length - 1,index + (action.type === 'next' ? 1 : -1)))].id;
    } else if (action.type === 'finishLesson') {
      if (!canFinish(p,l)) return undefined;
      lp.completed = true;
    } else if (action.type === 'pass') {
      if (action.stepId !== lp.stepId || !l.steps[index]?.exercise) return undefined;
      if (!lp.passedStepIds.includes(action.stepId)) lp.passedStepIds.push(action.stepId);
    }
    next.lessons[l.id] = lp;
  }
  return next;
}
