import type { ExerciseResult } from './exercise';
import { canFinish, initialProgress, lessonProgress, migrateProgress, reduceProgress, sanitizeProgress,
  type ProgressChange, type TutorialCatalog, type TutorialProgress } from './progress';

export type TutorialSnapshot = {
  revision: number; lessonId: string; stepId: string; progress: TutorialProgress;
  canFinish: boolean; bindingToken?: string; documentRevision?: number; result?: ExerciseResult; error?: string;
};
type Target = { revision: number; lessonId: string; stepId: string };
export type TutorialAction = Target & (
  | { type: 'selectLesson'; targetLessonId: string }
  | { type: 'selectStep'; targetStepId: string }
  | { type: 'previous' | 'next' | 'startExercise' | 'finishLesson' | 'resetLesson' | 'resetAll' | 'requestSnapshot' }
  | { type: 'checkExercise'; bindingToken: string; documentRevision: number }
  | { type: 'showRelatedTopic'; topicId: string });
export type Binding = { token: string; documentRevision: number; valid: boolean };
export interface TutorialHost {
  read(): Promise<unknown>;
  readLegacy?(): Promise<unknown>;
  persist(p: TutorialProgress): Promise<void>;
  start(lessonId: string, stepId: string, source: string): Promise<Binding | undefined>;
  binding(lessonId: string, stepId: string): Binding | undefined;
  check(lessonId: string, stepId: string, token: string, revision: number): ExerciseResult | undefined;
  clear(lessonId?: string): void;
  related(topicId: string): Promise<void>;
  publish(snapshot: TutorialSnapshot): void;
}
export class TutorialController {
  private progress: TutorialProgress;
  private revision = 0;
  private result?: { value: ExerciseResult; lessonId: string; stepId: string; token: string; documentRevision: number };
  private error?: string;
  private ready = false;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();
  private pending = new Set<string>();
  private retry?: TutorialAction;
  constructor(private catalog: TutorialCatalog, private host: TutorialHost) { this.progress = initialProgress(catalog); }
  async initialize(): Promise<void> {
    try {
      const raw = await this.host.read();
      if (raw !== undefined) this.progress = sanitizeProgress(raw,this.catalog);
      else {
        const legacy = await this.host.readLegacy?.();
        const candidate = migrateProgress(legacy,this.catalog);
        if (legacy !== undefined) await this.host.persist(candidate);
        this.progress = candidate;
      }
      this.ready = true; this.error = undefined;
    } catch { this.error = 'progress-load-failed'; this.ready = false; }
    this.emit();
  }
  dispose() { this.disposed = true; this.host.clear(); }
  snapshot(): TutorialSnapshot {
    const lesson = this.catalog.lessons.find(l => l.id === this.progress.lastLessonId)!;
    const stepId = lessonProgress(this.progress,lesson).stepId;
    const b = this.host.binding(lesson.id,stepId);
    const result = this.result;
    return { revision: this.revision, lessonId: lesson.id, stepId, progress: structuredClone(this.progress),
      canFinish: this.ready && canFinish(this.progress,lesson), ...(b?.valid ? {bindingToken:b.token,documentRevision:b.documentRevision} : {}),
      ...(result && result.lessonId === lesson.id && result.stepId === stepId && b?.valid
        && result.token === b.token && result.documentRevision === b.documentRevision ? {result:result.value} : {}), ...(this.error ? {error:this.error} : {}) };
  }
  private emit() { if (!this.disposed) { this.revision++; this.host.publish(this.snapshot()); } }
  dispatch(raw: unknown): Promise<void> {
    if (!raw || typeof raw !== 'object' || this.disposed) return Promise.resolve();
    const a = raw as TutorialAction;
    const key = JSON.stringify(a);
    if (this.pending.has(key)) return this.queue;
    this.pending.add(key);
    this.queue = this.queue.catch(()=>{}).then(async () => {
      try { await this.apply(a); } catch { this.error = 'operation-failed'; this.emit(); }
      finally { this.pending.delete(key); }
    });
    return this.queue;
  }
  private async apply(a: TutorialAction) {
    if (this.disposed) return;
    if (a.type === 'requestSnapshot') {
      if (!this.ready) { await this.initialize(); return; }
      const retry = this.retry;
      this.retry = undefined;
      const current = this.snapshot();
      if (retry && retry.lessonId === current.lessonId && retry.stepId === current.stepId) {
        await this.apply({...retry,revision:current.revision}); return;
      }
      this.error = undefined; this.emit(); return;
    }
    const s = this.snapshot();
    if (!this.ready || a.revision !== s.revision || a.lessonId !== s.lessonId || a.stepId !== s.stepId) { this.emit(); return; }
    const lesson = this.catalog.lessons.find(l => l.id === s.lessonId)!;
    const step = lesson.steps.find(x => x.id === s.stepId)!;
    this.error = undefined;
    this.retry = undefined;
    if (a.type === 'startExercise') {
      const exercise = step.exercise;
      if (!exercise) { this.emit(); return; }
      // The host creates the document and binds only after its open operation succeeds.
      await this.host.start(s.lessonId,s.stepId,exercise.starterExampleId);
      this.result = undefined; this.emit(); return;
    }
    if (a.type === 'showRelatedTopic') {
      if (lesson.topicIds.includes(a.topicId)) await this.host.related(a.topicId);
      this.emit(); return;
    }
    let change: ProgressChange | undefined;
    let checked: ExerciseResult | undefined;
    if (a.type === 'checkExercise') {
      if (!step.exercise || !s.bindingToken || a.bindingToken !== s.bindingToken || a.documentRevision !== s.documentRevision) { this.emit(); return; }
      const result = this.host.check(s.lessonId,s.stepId,a.bindingToken,a.documentRevision);
      if (!result) { this.emit(); return; }
      checked = result;
      if (result.status !== 'pass') {
        this.result = { value:result, lessonId:s.lessonId, stepId:s.stepId, token:a.bindingToken, documentRevision:a.documentRevision };
        this.emit(); return;
      }
      change = {type:'pass',stepId:s.stepId};
    } else if (a.type === 'selectLesson') change = {type:a.type,lessonId:a.targetLessonId};
    else if (a.type === 'selectStep') change = {type:a.type,stepId:a.targetStepId};
    else if (['previous','next','finishLesson','resetLesson','resetAll'].includes(a.type)) change = {type:a.type} as ProgressChange;
    if (!change) { this.emit(); return; }
    const candidate = reduceProgress(this.progress,this.catalog,change);
    if (!candidate) { this.emit(); return; }
    try { await this.host.persist(candidate); }
    catch { this.retry = a; this.error = 'progress-save-failed'; this.emit(); return; }
    if (this.disposed) return;
    this.progress = candidate;
    if (change.type === 'resetAll') this.host.clear();
    if (change.type === 'resetLesson') this.host.clear(s.lessonId);
    if (change.type !== 'pass') this.result = undefined;
    if (change.type === 'pass' && checked && a.type === 'checkExercise') {
      this.result = { value:checked, lessonId:s.lessonId, stepId:s.stepId, token:a.bindingToken, documentRevision:a.documentRevision };
    }
    this.emit();
  }
}
