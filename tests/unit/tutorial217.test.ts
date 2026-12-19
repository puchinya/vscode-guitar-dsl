import * as assert from 'assert';
import * as core from '../../packages/core/src/index';
import { getLearningCatalog, type ExerciseCheck } from '../../packages/learning/src';
import { evaluateExercise, validExerciseCheck } from '../../packages/ui/src/tutorial/exercise';
import { canFinish, initialProgress, migrateProgress, reduceProgress, sanitizeProgress } from '../../packages/ui/src/tutorial/progress';
import { TutorialController, type TutorialHost } from '../../packages/ui/src/tutorial/protocol';
import { ExerciseBindings, type BoundDocument } from '../../packages/ui/src/tutorial/bindings';
import { strokeExerciseFixture } from './strokeExerciseFixture';

const catalog = getLearningCatalog();
const stroke = catalog.lessons.find(lesson => lesson.id === 'stroke-basics')!;
const gradedStroke = { ...stroke, steps: [{ ...stroke.steps[0], exercise: strokeExerciseFixture }] };
const gradedCatalog = { ...catalog, lessons: catalog.lessons.map(lesson => lesson === stroke ? gradedStroke : lesson) };
const f = (n:number,d=1) => ({n,d});
const run = (source:string, checks:ExerciseCheck[]) => evaluateExercise(source,{checks},core);
describe('Issue #217 shared exercise evaluation', () => {
  const cases: Array<[string, ExerciseCheck, ExerciseCheck]> = [
    ['title: Test\n| C |', {kind:'score-property',key:'title',value:'Test'}, {kind:'score-property',key:'title',value:'Other'}],
    ['chord C@alt = x32010\n| C@alt G |', {kind:'chord-sequence',measure:1,chords:[{name:'C',label:'alt',beat:f(0)},{name:'G',beat:f(4,2)}]},
      {kind:'chord-sequence',measure:1,chords:[{name:'C',beat:f(0)},{name:'G',beat:f(2)}]}],
    ['| C | 4.d 4.u r2 |', {kind:'rhythm-lengths',measure:1,beats:[f(2,2),f(1),f(2)]}, {kind:'rhythm-lengths',measure:1,beats:[f(1),f(2),f(1)]}],
    ['| C | 4.d 4.u r2 |', {kind:'rhythm-directions',measure:0,directions:['down','up','rest']}, {kind:'rhythm-directions',measure:0,directions:['up','down','rest']}],
    ['| C |\nmel: | [c4,e4,g4]/2 r/2 |', {kind:'melody-sequence',measure:1,notes:[{pitches:[{step:'g',alter:0,octave:4},{step:'c',alter:0,octave:4},{step:'e',alter:0,octave:4}],beats:f(2)},{pitches:[],beats:f(2)}]},
      {kind:'melody-sequence',measure:1,notes:[{pitches:[],beats:f(2)},{pitches:[],beats:f(2)}]}],
    ['| C |\ntab: | [6f3,5x]/2 r/2 |', {kind:'tab-sequence',measure:1,voice:1,beats:[{positions:[{string:5,fret:null},{string:6,fret:3}],beats:f(2)},{positions:[],beats:f(2)}]},
      {kind:'tab-sequence',measure:1,voice:2,beats:[{positions:[],beats:f(2)}]}],
    ['| C | G |', {kind:'play-order',occurrences:[{measure:1},{measure:2}]}, {kind:'play-order',occurrences:[{measure:2},{measure:1}]}],
    ['| C |', {kind:'measure-count',count:1}, {kind:'measure-count',count:2}]
  ];
  for (const [source, pass, fail] of cases) it('checks '+pass.kind+' against the parsed score', () => {
    assert.strictEqual(run(source,[pass]).status,'pass');
    assert.strictEqual(run(source,[fail]).status,'fail');
    assert.deepStrictEqual(run(source,[pass,fail]).failedChecks,[1]);
  });
  it('rejects invalid schema, diagnostics, duplicate strings and out-of-range targets', () => {
    for (const check of [
      {kind:'unknown'}, {kind:'rhythm-lengths',measure:0,beats:[f(1)]},
      {kind:'rhythm-lengths',measure:1,beats:[f(1,0)]},
      {kind:'rhythm-lengths',measure:1,beats:[f(Number.MAX_SAFE_INTEGER+1)]},
      {kind:'score-property',key:'constructor',value:'x'},
      {kind:'tab-sequence',measure:1,voice:1,beats:[{positions:[{string:1,fret:0},{string:1,fret:1}],beats:f(1)}]},
      {kind:'measure-count',count:1,extra:true}
    ]) assert.strictEqual(validExerciseCheck(check,core),false);
    assert.strictEqual(run('title: X\n| C | 4.d |',[{kind:'measure-count',count:1}]).status,'invalid');
    assert.notStrictEqual(run('| C |',[{kind:'rhythm-lengths',measure:2,beats:[f(1)]}]).status,'pass');
  });
  it('requires positive melody durations for notes and rests, while chord offsets may be zero', () => {
    for (const pitches of [[], [{step:'c',alter:0,octave:4}]]) {
      assert.strictEqual(validExerciseCheck({kind:'melody-sequence',measure:1,notes:[{pitches,beats:f(0)}]},core),false);
    }
    assert.strictEqual(validExerciseCheck({kind:'chord-sequence',measure:1,chords:[{name:'C',beat:f(0)}]},core),true);
  });
});
describe('Issue #217 tutorial progress and bindings', () => {
  it('publishes a pass only after persistence and only for the current document revision', async () => {
    let release!: () => void, reject!: (error: Error) => void, entered!: () => void;
    let started = new Promise<void>(r => { entered=r; });
    let write = new Promise<void>((r,j) => { release=r; reject=j; });
    let binding = {token:'token',documentRevision:1,valid:true};
    const host: TutorialHost = {
      read:async()=>({...initialProgress(gradedCatalog),lastLessonId:gradedStroke.id}), persist:async()=>{ entered(); await write; }, start:async()=>undefined,
      binding:()=>binding, check:()=>({status:'pass',failedChecks:[],diagnostics:[]}),
      clear:()=>{},related:async()=>{},publish:()=>{}
    };
    const c=new TutorialController(gradedCatalog,host);
    await c.initialize();
    const check=()=>{const s=c.snapshot();return c.dispatch({type:'checkExercise',revision:s.revision,
      lessonId:s.lessonId,stepId:s.stepId,bindingToken:'token',documentRevision:binding.documentRevision});};
    const first=check(); await started;
    assert.strictEqual(c.snapshot().result,undefined);
    assert.strictEqual(c.snapshot().canFinish,false);
    reject(Error('write failed')); await first;
    assert.strictEqual(c.snapshot().result,undefined);
    assert.strictEqual(c.snapshot().canFinish,false);
    started=new Promise<void>(r=>{entered=r;});
    write=new Promise<void>(r=>{release=r;});
    const retry=c.dispatch({type:'requestSnapshot',...c.snapshot()}); await started;
    binding={...binding,documentRevision:2};
    assert.strictEqual(c.snapshot().result,undefined);
    release(); await retry;
    assert.strictEqual(c.snapshot().result,undefined);
    assert.strictEqual(c.snapshot().canFinish,true, 'the committed history survives a later edit');
    started=new Promise<void>(r=>{entered=r;});
    write=new Promise<void>(r=>{release=r;});
    const second=check(); await started; release(); await second;
    assert.strictEqual(c.snapshot().result?.status,'pass');
    binding={...binding,valid:false};
    assert.strictEqual(c.snapshot().result,undefined, 'another document cannot display the result');
  });
  it('migrates boundaries and independent flags without changing v1', () => {
    for (const n of [0,5,6,9]) for (const a of [false,true]) for (const b of [false,true]) {
      const legacy={version:1,stepIndex:n,chordOnlyCompleted:a,melodyCompleted:b};
      const p=migrateProgress(legacy,catalog);
      assert.strictEqual(p.lastLessonId,n<6?'momiji-a':'momiji-b');
      assert.strictEqual(p.lessons['momiji-a'].completed,a);
      assert.strictEqual(p.lessons['momiji-b'].completed,b);
      assert.strictEqual(p.lessons[p.lastLessonId].stepId,catalog.lessons.find(l=>l.id===p.lastLessonId)!.steps[n<6?n:n-6].id);
    }
  });
  it('retains unknown lessons, sanitizes IDs and invalidates completion for new exercises', () => {
    const p=initialProgress(gradedCatalog);
    p.lessons['future-lesson']={stepId:'future-step',passedStepIds:['future-step'],completed:true};
    p.lessons['stroke-basics']={stepId:'removed',passedStepIds:['removed'],completed:true};
    const clean=sanitizeProgress(p,gradedCatalog);
    assert.deepStrictEqual(clean.lessons['future-lesson'],p.lessons['future-lesson']);
    assert.strictEqual(clean.lessons['stroke-basics'].stepId,'read-stroke-markers');
    assert.strictEqual(clean.lessons['stroke-basics'].completed,false);
    assert.throws(()=>sanitizeProgress({version:2},catalog));
  });
  it('requires explicit finish and all passes, with isolated resets', () => {
    let p=reduceProgress(initialProgress(gradedCatalog),gradedCatalog,{type:'selectLesson',lessonId:gradedStroke.id})!;
    assert.strictEqual(canFinish(p,gradedStroke),false);
    assert.strictEqual(reduceProgress(p,gradedCatalog,{type:'finishLesson'}),undefined);
    p=reduceProgress(p,gradedCatalog,{type:'pass',stepId:'read-stroke-markers'})!;
    assert.strictEqual(canFinish(p,gradedStroke),true);
    assert.strictEqual(p.lessons['stroke-basics'].completed,false);
    p=reduceProgress(p,gradedCatalog,{type:'finishLesson'})!;
    p=reduceProgress(p,gradedCatalog,{type:'selectLesson',lessonId:'momiji-a'})!;
    p=reduceProgress(p,gradedCatalog,{type:'next'})!;
    p=reduceProgress(p,gradedCatalog,{type:'resetLesson'})!;
    assert.strictEqual(p.lessons['stroke-basics'].completed,true);
    assert.strictEqual(p.lessons['momiji-a'].completed,false);
    assert.deepStrictEqual(reduceProgress(p,gradedCatalog,{type:'resetAll'}),initialProgress(gradedCatalog));
  });
  it('preserves committed progress on failure, retries migration and never falls back from corrupt v2', async () => {
    let stored:unknown, legacyReads=0, fail=true;
    const host:TutorialHost={read:async()=>stored,readLegacy:async()=>{legacyReads++;return {version:1,stepIndex:6,chordOnlyCompleted:true,melodyCompleted:false};},
      persist:async p=>{if(fail) throw Error('write');stored=structuredClone(p);}, start:async()=>undefined,binding:()=>undefined,
      check:()=>undefined,clear:()=>{},related:async()=>{},publish:()=>{}};
    const c=new TutorialController(catalog,host);
    await c.initialize(); assert.strictEqual(c.snapshot().error,'progress-load-failed');
    fail=false; await c.dispatch({type:'requestSnapshot',...c.snapshot()});
    assert.strictEqual(c.snapshot().lessonId,'momiji-b');
    const before=c.snapshot();fail=true;
    await c.dispatch({type:'resetAll',revision:before.revision,lessonId:before.lessonId,stepId:before.stepId});
    assert.deepStrictEqual(c.snapshot().progress,before.progress);
    fail=false; await c.dispatch({type:'requestSnapshot',...c.snapshot()});
    assert.strictEqual(c.snapshot().lessonId,initialProgress(catalog).lastLessonId);
    const restarted=new TutorialController(catalog,host);await restarted.initialize();
    assert.strictEqual(restarted.snapshot().lessonId,initialProgress(catalog).lastLessonId);
    stored={version:2,broken:true}; const count=legacyReads;
    await restarted.initialize();assert.strictEqual(legacyReads,count);
    assert.strictEqual(restarted.snapshot().error,'progress-load-failed');
  });
  it('checks only the live bound document at its current revision', () => {
    const source=catalog.examples.find(e=>e.id==='stroke-basics-solution')!.source;
    const doc:BoundDocument={object:{},identity:'a',generation:1,revision:1,source};
    let active:BoundDocument|undefined=doc,alive=true;
    const bindings=new ExerciseBindings(gradedCatalog,core,()=>active,()=>alive);
    const b=bindings.bind('stroke-basics','read-stroke-markers',doc);
    assert.strictEqual(bindings.check('stroke-basics','read-stroke-markers',b.token,1)?.status,'pass');
    active={...doc,revision:2};
    assert.strictEqual(bindings.check('stroke-basics','read-stroke-markers',b.token,1),undefined);
    assert.strictEqual(bindings.check('stroke-basics','read-stroke-markers',b.token,2)?.status,'pass');
    active={...doc,object:{}};
    assert.strictEqual(bindings.check('stroke-basics','read-stroke-markers',b.token,1),undefined);
    active=doc;alive=false;
    assert.strictEqual(bindings.get('stroke-basics','read-stroke-markers'),undefined);
    alive=true; assert.strictEqual(bindings.get('stroke-basics','read-stroke-markers'),undefined);
  });
});
