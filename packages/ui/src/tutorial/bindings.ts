import type { LearningCatalog, ReadonlyDeep } from '@guitardsl/learning';
import { evaluateExercise, type ExerciseCore } from './exercise';
import type { Binding } from './protocol';

export type BoundDocument = { object: object; identity: string; generation: number; revision: number; source: string };
type Entry = { token: string; document: BoundDocument };
/** Bind only documents returned by an explicit successful start operation. */
export class ExerciseBindings {
  private entries = new Map<string,Entry>();
  constructor(private catalog: ReadonlyDeep<LearningCatalog>, private core: ExerciseCore,
    private active: () => BoundDocument | undefined, private alive: (doc: BoundDocument) => boolean) {}
  private key(l: string,s: string) { return l + '/' + s; }
  bind(l: string,s: string, document: BoundDocument): Binding {
    const entry = {token:crypto.randomUUID(),document};
    this.entries.set(this.key(l,s),entry);
    return { token:entry.token,documentRevision:document.revision,valid:true };
  }
  get(l: string,s: string): Binding | undefined {
    const e = this.entries.get(this.key(l,s));
    if (!e) return;
    if (!this.alive(e.document)) { this.entries.delete(this.key(l,s)); return; }
    const a = this.active(), d = e.document;
    const valid = !!a && a.object === d.object && a.identity === d.identity && a.generation === d.generation;
    return {token:e.token,documentRevision:valid ? a!.revision : d.revision,valid};
  }
  check(l: string,s: string,token: string,revision: number) {
    const binding = this.get(l,s), active = this.active();
    const step = this.catalog.lessons.find(x=>x.id===l)?.steps.find(x=>x.id===s);
    if (!binding?.valid || binding.token !== token || binding.documentRevision !== revision || !active || !step?.exercise) return;
    return evaluateExercise(active.source,step.exercise,this.core);
  }
  clear(lesson?: string) {
    if (!lesson) this.entries.clear();
    else for (const key of this.entries.keys()) if (key.startsWith(lesson + '/')) this.entries.delete(key);
  }
}
