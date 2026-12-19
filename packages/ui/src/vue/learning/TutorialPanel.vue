<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { getLearningCatalog } from '@guitardsl/learning';
import type { TutorialAction, TutorialSnapshot } from '../../tutorial/protocol';
import { safeMarkdown } from './markdown';
import LearningExample from './LearningExample.vue';
import { learningAudioFor, useLearningTransition } from './learningAudioScope';
const props = defineProps<{ locale:'ja'|'en'; snapshot?: TutorialSnapshot; visible?: boolean }>();
const emit = defineEmits<{ action:[action:TutorialAction]; example:[action:{type:'copy'|'open'|'snippet'; id:string}] }>();
const catalog = getLearningCatalog();
const audio = learningAudioFor('tutorial');
const beginTransition = useLearningTransition();
let pendingTransition: { revision: number; release: () => void; sent: boolean } | undefined;
watch(()=>props.snapshot?.revision, revision => {
  if (pendingTransition?.sent && revision !== undefined && revision !== pendingTransition.revision) {
    pendingTransition.release(); pendingTransition = undefined;
  }
});
onBeforeUnmount(()=>{ pendingTransition?.release(); pendingTransition = undefined; });
const t = (ja:string,en:string) => props.locale === 'ja' ? ja : en;
const lesson = computed(()=>catalog.lessons.find(l=>l.id===props.snapshot?.lessonId));
const step = computed(()=>lesson.value?.steps.find(s=>s.id===props.snapshot?.stepId));
const course = computed(()=>catalog.courses.find(c=>c.lessonIds.includes(lesson.value?.id ?? '')));
const examples = computed(()=>step.value?.exampleIds.filter(id=>id!==step.value?.exercise?.solutionExampleId)
  .flatMap(id=>catalog.examples.filter(e=>e.id===id)) ?? []);
const solution = computed(()=>catalog.examples.find(e=>e.id===step.value?.exercise?.solutionExampleId));
const hint = ref(false), reveal = ref(false), confirmation = ref<'resetLesson'|'resetAll'>();
watch([()=>props.snapshot?.lessonId,()=>props.snapshot?.stepId], async () => { hint.value=false; reveal.value=false; confirmation.value=undefined; await audio.cancel(); });
watch(()=>props.visible, async visible => { if (visible === false) await audio.cancel(); });
async function send(action: Omit<TutorialAction,'revision'|'lessonId'|'stepId'> | Record<string,unknown>) {
  const s=props.snapshot; if (!s || pendingTransition) return;
  const release=beginTransition();
  const transition={revision:s.revision,release,sent:false};
  pendingTransition=transition;
  if (!await audio.cancel() || pendingTransition !== transition || props.snapshot?.revision !== s.revision) {
    release(); pendingTransition=undefined; return;
  }
  transition.sent=true;
  emit('action',{...action,revision:s.revision,lessonId:s.lessonId,stepId:s.stepId} as TutorialAction);
}
function exampleAction(a:{type:'copy'|'open'|'play'|'stop';id:string}) {
  if (a.type==='play') audio.request(a.id);
  else if (a.type==='stop') void audio.cancel();
  else void audio.cancel().then(ok=>{ if(ok) emit('example',a as {type:'copy'|'open';id:string}); });
}
</script>
<template>
  <section v-if="snapshot && lesson && step" class="tutorial-panel" :aria-label="t('チュートリアル','Tutorial')">
    <header class="tutorial-heading"><h2>{{ t('チュートリアル','Tutorial') }}</h2>
      <p>{{ t('ステップ','Step') }} {{ lesson.steps.findIndex(s=>s.id===step!.id)+1 }} / {{ lesson.steps.length }}</p>
      <span v-if="snapshot.progress.lessons[lesson.id]?.completed">{{ t('完了済み','Completed') }}</span></header>
    <label>{{ t('コース','Course') }}
      <select :value="course?.id" @change="send({type:'selectLesson',targetLessonId:catalog.courses.find(c=>c.id===($event.target as HTMLSelectElement).value)?.lessonIds[0]})">
        <option v-for="c in catalog.courses" :key="c.id" :value="c.id">{{ c.title[locale] }}</option>
      </select>
    </label>
    <label>{{ t('レッスン','Lesson') }}
      <select :value="lesson.id" @change="send({type:'selectLesson',targetLessonId:($event.target as HTMLSelectElement).value})">
        <option v-for="l in catalog.lessons.filter(l=>course?.lessonIds.includes(l.id))" :key="l.id" :value="l.id">{{ l.title[locale] }} {{ snapshot.progress.lessons[l.id]?.completed ? '✓' : '' }}</option>
      </select>
    </label>
    <p>{{ lesson.description[locale] }}</p>
    <p>{{ t(`目安 ${lesson.minutes} 分`, `About ${lesson.minutes} min`) }}</p>
    <h3>{{ t('学習目標','Objectives') }}</h3>
    <ul><li v-for="o in lesson.objectives[locale]" :key="o">{{ o }}</li></ul>
    <label>{{ t('ステップ','Step') }}
      <select :value="step.id" @change="send({type:'selectStep',targetStepId:($event.target as HTMLSelectElement).value})">
        <option v-for="s in lesson.steps" :key="s.id" :value="s.id">{{ s.title[locale] }}</option>
      </select>
    </label>
    <article class="tutorial-step" :key="step.id">
      <h3>{{ step.title[locale] }}</h3>
      <div class="learning-markdown" v-html="safeMarkdown(step.body[locale])"></div>
      <template v-if="step.snippet"><pre><code>{{ step.snippet }}</code></pre>
        <button type="button" @click="emit('example',{type:'snippet',id:step.id})">{{ t('コピー','Copy') }}</button></template>
      <LearningExample v-for="e in examples" :key="e.id" :example="e" :locale="locale" :playing="audio.playingId.value===e.id" @action="exampleAction" />
      <section v-if="step.exercise">
        <h3>{{ t('演習','Exercise') }}</h3>
        <button @click="send({type:'startExercise'})">{{ t('演習を開始','Start exercise') }}</button>
        <button :disabled="!snapshot.bindingToken" @click="send({type:'checkExercise',bindingToken:snapshot.bindingToken,documentRevision:snapshot.documentRevision})">{{ t('判定','Check') }}</button>
        <button @click="hint=!hint">{{ t('ヒント','Hint') }}</button>
        <p v-if="hint">{{ step.exercise.hint[locale] }}</p>
        <button @click="reveal=!reveal">{{ t('解答を表示','Show solution') }}</button>
        <template v-if="reveal"><p>{{ step.exercise.explanation[locale] }}</p>
          <LearningExample v-if="solution" :example="solution" :locale="locale" :playing="audio.playingId.value===solution.id" @action="exampleAction" /></template>
        <p role="status" v-if="snapshot.result">{{ snapshot.result.status === 'pass' ? t('正解','Passed') : snapshot.result.status === 'invalid' ? t('構文を確認してください','Invalid score') : t('もう一度試してください','Try again') }}</p>
      </section>
      <section v-if="lesson.topicIds.length"><h3>{{ t('関連リファレンス','Related reference') }}</h3>
        <button v-for="id in lesson.topicIds" :key="id" @click="send({type:'showRelatedTopic',topicId:id})">{{ catalog.topics.find(x=>x.id===id)?.title[locale] }}</button></section>
    </article>
    <p v-if="audio.failed.value" role="alert">{{ t('再生できませんでした。','Playback unavailable') }}</p>
    <p v-if="snapshot.error" role="alert">{{ t('進捗の読み込みまたは保存に失敗しました。','Could not load or save progress.') }}
      <button @click="send({type:'requestSnapshot'})">{{ t('再試行','Retry') }}</button></p>
    <footer class="tutorial-actions">
      <button :disabled="lesson.steps[0].id===step.id" @click="send({type:'previous'})">{{ t('戻る','Back') }}</button>
      <button :disabled="lesson.steps.at(-1)?.id===step.id" @click="send({type:'next'})">{{ t('次へ','Next') }}</button>
      <button :disabled="!snapshot.canFinish" @click="send({type:'finishLesson'})">{{ t('完了','Finish') }}</button>
      <button @click="confirmation='resetLesson'">{{ t('レッスンをリセット','Reset lesson') }}</button>
      <button @click="confirmation='resetAll'">{{ t('すべてリセット','Reset all') }}</button>
    </footer>
    <div v-if="confirmation" role="alertdialog" :aria-label="t('リセットの確認','Confirm reset')">
      <p>{{ t('進捗をリセットしますか？','Reset progress?') }}</p>
      <button @click="send({type:confirmation}); confirmation=undefined">{{ t('確認','Confirm') }}</button>
      <button @click="confirmation=undefined">{{ t('取消','Cancel') }}</button>
    </div>
  </section>
</template>
