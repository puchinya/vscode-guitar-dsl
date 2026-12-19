<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { getLearningCatalog, isLearningSolution, searchLearning, type ReadonlyDeep, type LearningTopic } from '@guitardsl/learning';
import { chapterTitle, homeRoute, parseLearningRoute, recentRoutes, routeFromHash, routeKey, searchChapters, type LearningRoute } from './navigation';
import { safeMarkdown } from './markdown';
import LearningExample from './LearningExample.vue';
import { learningAudioFor } from './learningAudioScope';
import type { LearningAudioAction } from '../../learningAudioHost';

const props = defineProps<{ locale: 'ja' | 'en'; initialRecent?: unknown; browserHistory?: boolean; initialRoute?: string }>();
const emit = defineEmits<{ action: [action: { type: 'copy' | 'open' | 'recent' | 'tutorial' | 'help' | 'close'; id?: string; routes?: string[] } | LearningAudioAction] }>();
const audio = learningAudioFor('center');
const { playingId, failed: audioFailed } = audio;
async function leaveCenter(type: 'close' | 'help' | 'tutorial' | 'open', id?: string) {
  if (!await audio.cancel()) return;
  emit('action', { type, id });
}
const t = (ja: string, en: string) => props.locale === 'ja' ? ja : en;
const catalog = getLearningCatalog();
const initial = (props.browserHistory ? routeFromHash(window.location.hash) : parseLearningRoute(props.initialRoute ?? '')) ?? homeRoute;
const route = ref<LearningRoute>(initial);
const recent = ref<LearningRoute[]>(recentRoutes(props.initialRecent));
const history = ref<LearningRoute[]>([initial]);
const position = ref(0);
let browserSession = '';
type BrowserEntry = { session: string; index: number };
function restoreBrowserEntry(): boolean {
  const entry = window.history.state?.guitardslLearning as BrowserEntry | undefined;
  if (!entry || typeof entry.session !== 'string' || !Number.isSafeInteger(entry.index)) return false;
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem('guitardsl.learning.history.' + entry.session) ?? 'null');
    if (!Array.isArray(saved)) return false;
    const routes = saved.map(x => typeof x === 'string' ? parseLearningRoute(x) : undefined);
    if (routes.some(x => !x) || !routes[entry.index] || routeKey(routes[entry.index]!) !== routeKey(routeFromHash(location.hash) ?? homeRoute)) return false;
    browserSession = entry.session;
    history.value = routes as LearningRoute[];
    position.value = entry.index;
    return true;
  } catch { return false; }
}
function saveBrowserHistory() {
  try { sessionStorage.setItem('guitardsl.learning.history.' + browserSession, JSON.stringify(history.value.map(routeKey))); } catch { /* Storage may be unavailable. */ }
}
function truncateBrowserHistory() {
  if (!props.browserHistory) return;
  history.value = history.value.slice(0, position.value + 1);
  saveBrowserHistory();
}
defineExpose({ stopAudio: audio.cancel, truncateBrowserHistory });
function beginBrowserHistory(r: LearningRoute) {
  browserSession = crypto.randomUUID();
  history.value = [r]; position.value = 0; saveBrowserHistory();
  window.history.replaceState({ ...window.history.state, guitardslLearning: { session: browserSession, index: 0 } }, '');
}
const query = ref('');
const heading = ref<HTMLElement>();
const sectionLabels: Record<string, [string, string]> = {
  home: ['学習センター', 'Learning Center'], 'quick-start': ['クイックスタート', 'Quick Start'],
  tutorials: ['チュートリアル', 'Tutorials'], syntax: ['構文リファレンス', 'Syntax Reference'],
  samples: ['サンプル', 'Samples'], guide: ['ユーザーガイド', 'User Guide'],
  troubleshooting: ['トラブルシューティング', 'Troubleshooting'], recent: ['最近の学習', 'Recent Learning']
};
const sectionIds = ['quick-start','tutorials','syntax','samples','guide','troubleshooting','recent'];
const sectionLabel = (id: string) => sectionLabels[id]?.[props.locale === 'ja' ? 0 : 1] ?? id;
const topic = computed(() => route.value.kind === 'topic' ? catalog.topics.find(x => x.id === route.value.id) : undefined);
const lesson = computed(() => route.value.kind === 'lesson' ? catalog.lessons.find(x => x.id === route.value.id) : undefined);
const sample = computed(() => route.value.kind === 'sample' ? catalog.samples.find(x => x.id === route.value.id) : undefined);
const example = computed(() => route.value.kind === 'example' ? catalog.examples.find(x => x.id === route.value.id) : undefined);
const chapter = computed(() => route.value.kind === 'chapter' ? route.value.id : undefined);
const section = computed(() => route.value.kind === 'section' ? route.value.id : '');
const results = computed(() => searchLearning(query.value, props.locale));
const chapterResults = computed(() => searchChapters(query.value, props.locale));
const label = (r: LearningRoute): string => {
  if (r.kind === 'section') return sectionLabel(r.id);
  if (r.kind === 'chapter') return r.id + '. ' + chapterTitle(r.id, props.locale);
  const item = r.kind === 'topic' ? catalog.topics.find(x => x.id === r.id)
    : r.kind === 'lesson' ? catalog.lessons.find(x => x.id === r.id)
    : r.kind === 'sample' ? catalog.samples.find(x => x.id === r.id)
    : catalog.examples.find(x => x.id === r.id);
  return item?.title[props.locale] ?? r.id;
};
const href = (r: LearningRoute) => '#learning/' + routeKey(r);
function visit(r: LearningRoute) {
  if (r.kind === 'section') return;
  recent.value = recentRoutes([routeKey(r), ...recent.value.map(routeKey)]);
  emit('action', { type: 'recent', routes: recent.value.map(routeKey) });
}
async function focusHeading() { await nextTick(); heading.value?.focus(); }
function moveBrowserFocus(event: KeyboardEvent) {
  if (!props.browserHistory || event.altKey || event.ctrlKey || event.metaKey) return;
  const root = event.currentTarget as HTMLElement;
  const targets = Array.from(root.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(element => element.getClientRects().length > 0 && !element.closest('[inert]'));
  if (!targets.length) return;
  const current = document.activeElement as HTMLElement | null;
  const index = current ? targets.indexOf(current) : -1;
  let next: HTMLElement | undefined;
  if (index >= 0) next = targets[(index + (event.shiftKey ? -1 : 1) + targets.length) % targets.length];
  else if (current && root.contains(current)) {
    const ordered = event.shiftKey ? [...targets].reverse() : targets;
    const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    next = ordered.find(element => Boolean(current.compareDocumentPosition(element) & direction));
  }
  event.preventDefault();
  (next ?? (event.shiftKey ? targets.at(-1) : targets[0]))?.focus();
}
function setRoute(r: LearningRoute) {
  route.value = r; query.value = ''; visit(r); void focusHeading();
}
async function navigate(r: LearningRoute) {
  if (routeKey(r) === routeKey(route.value)) { query.value = ''; void focusHeading(); return; }
  if (!await audio.cancel()) return;
  history.value = [...history.value.slice(0, position.value + 1), r];
  position.value++;
  if (props.browserHistory) {
    saveBrowserHistory();
    window.history.pushState({ guitardslLearning: { session: browserSession, index: position.value } }, '', href(r));
  }
  setRoute(r);
}
async function onPop() {
  if (!props.browserHistory) return;
  const r = routeFromHash(window.location.hash);
  if (!r) { emit('action', { type: 'close' }); return; }
  if (routeKey(r) === routeKey(route.value)) return;
  if (!await audio.cancel()) {
    const index = window.history.state?.guitardslLearning?.index;
    if (Number.isSafeInteger(index) && index !== position.value) window.history.go(position.value - index);
    else window.history.replaceState(window.history.state, '', href(route.value));
    return;
  }
  if (!restoreBrowserEntry()) beginBrowserHistory(r);
  setRoute(r);
}
async function move(delta: number) {
  const next = position.value + delta;
  if (next < 0 || next >= history.value.length) return;
  if (!await audio.cancel()) return;
  if (props.browserHistory) { window.history.go(delta); return; }
  position.value = next; setRoute(history.value[next]!);
}
function onCopyResult(event: Event) {
  const ok = (event as CustomEvent<boolean>).detail;
  status.value = ok ? t('コピーしました', 'Copied') : t('コピーできませんでした', 'Copy failed');
}
onMounted(() => {
  if (props.browserHistory && !restoreBrowserEntry()) beginBrowserHistory(initial);
  visit(initial);
  window.addEventListener('guitardsl-learning-copy-result', onCopyResult);
  if (props.browserHistory) window.addEventListener('popstate', onPop);
  void focusHeading();
});
onBeforeUnmount(() => {
  window.removeEventListener('guitardsl-learning-copy-result', onCopyResult);
  if (props.browserHistory) window.removeEventListener('popstate', onPop);
});
const title = computed(() => label(route.value));
const parentTopics = computed(() => {
  const chain: ReadonlyDeep<LearningTopic>[] = [];
  let parent = topic.value?.parentId;
  const seen = new Set<string>();
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const item = catalog.topics.find(x => x.id === parent);
    if (!item) break;
    chain.unshift(item); parent = item.parentId;
  }
  return chain;
});
const chapterTopics = computed(() => catalog.topics.filter(x => x.pageId === 'language'
  && x.specRefs.some(s => s.source === 'syntax' && s.section === chapter.value)));
const chapterExamples = computed(() => catalog.examples.filter(x => !isLearningSolution(x.id) && x.specRefs.some(s => s.source === 'syntax' && s.section === chapter.value)));
const relatedExamples = computed(() => catalog.examples.filter(x => !isLearningSolution(x.id) && ((topic.value && catalog.topicExamples[topic.value.id]?.includes(x.id))
  || (lesson.value?.steps.some(s => s.exampleIds.includes(x.id)) ?? false))));
const relatedLessons = computed(() => catalog.lessons.filter(x => topic.value && catalog.topicLessons[topic.value.id]?.includes(x.id)));
const sectionTopics = computed(() => catalog.topics.filter(x => section.value === 'guide'
  ? ['about','features','commands','settings'].includes(x.pageId)
  : section.value === 'troubleshooting' ? x.pageId === 'troubleshooting'
  : section.value === 'quick-start' ? x.id === 'about-getting-started' : false));
const bodyHtml = computed(() => topic.value ? safeMarkdown(topic.value.body[props.locale]) : '');
const status = ref('');
function exampleAction(action: { type: 'copy' | 'open' | 'play' | 'stop'; id: string }) {
  status.value = '';
  if (action.type === 'play') audio.request(action.id);
  else if (action.type === 'stop') void audio.cancel();
  else if (action.type === 'open') void leaveCenter('open', action.id);
  else emit('action', { type: 'copy', id: action.id });
}
const sampleExample = computed(() => catalog.examples.find(x => x.id === sample.value?.exampleId));
function link(kind: LearningRoute['kind'], id: string): LearningRoute { return { kind, id }; }
</script>

<template>
  <main class="learning-center" :aria-label="sectionLabel('home')" @keydown.tab="moveBrowserFocus">
    <header class="learning-header">
      <button type="button" @click="leaveCenter('close')">{{ t('閉じる', 'Close') }}</button>
      <h1 ref="heading" tabindex="-1">{{ title }}</h1>
      <button type="button" @click="leaveCenter('help')">{{ t('既存のヘルプ', 'Markdown Help') }}</button>
    </header>
    <div class="learning-layout">
      <aside class="learning-sidebar">
        <label class="learning-search">{{ t('学習コンテンツを検索', 'Search learning content') }}
          <input v-model="query" type="search" :placeholder="t('構文・キーワード', 'Syntax or keyword')" />
        </label>
        <nav :aria-label="t('学習メニュー', 'Learning navigation')">
          <a :href="href(homeRoute)" @click.prevent="navigate(homeRoute)">{{ sectionLabel('home') }}</a>
          <a v-for="id in sectionIds" :key="id" :href="href(link('section', id))"
            :aria-current="section === id ? 'page' : undefined" @click.prevent="navigate(link('section', id))">{{ sectionLabel(id) }}</a>
        </nav>
      </aside>
      <div class="learning-content">
        <div class="learning-actions">
          <button type="button" :disabled="position === 0" @click="move(-1)">{{ t('戻る', 'Back') }}</button>
          <button type="button" :disabled="position >= history.length - 1" @click="move(1)">{{ t('進む', 'Forward') }}</button>
        </div>
        <nav class="learning-crumbs" :aria-label="t('パンくず', 'Breadcrumb')">
          <a :href="href(homeRoute)" @click.prevent="navigate(homeRoute)">{{ sectionLabel('home') }}</a>
          <template v-if="chapter || topic?.pageId === 'language'">
            <span aria-hidden="true"> / </span><a :href="href(link('section','syntax'))" @click.prevent="navigate(link('section','syntax'))">{{ sectionLabel('syntax') }}</a>
          </template>
          <template v-for="parent in parentTopics" :key="parent.id">
            <span aria-hidden="true"> / </span><a :href="href(link('topic', parent.id))" @click.prevent="navigate(link('topic', parent.id))">{{ parent.title[locale] }}</a>
          </template>
          <span v-if="route.kind !== 'section' || section !== 'home'" aria-current="page"> / {{ title }}</span>
        </nav>
        <section v-if="query.trim()" :aria-label="t('検索結果', 'Search results')">
          <h2>{{ t('検索結果', 'Search results') }}</h2>
          <p role="status">{{ results.length + chapterResults.length ? t((results.length + chapterResults.length) + ' 件', (results.length + chapterResults.length) + ' results') : t('一致する項目がありません。', 'No results found.') }}</p>
          <ul><li v-for="r in chapterResults" :key="routeKey(r)"><a :href="href(r)" @click.prevent="navigate(r)">{{ label(r) }}</a></li><li v-for="r in results" :key="r.kind + r.id"><a :href="href(r)" @click.prevent="navigate(r)">{{ r.title }}</a></li></ul>
        </section>
        <template v-else>
          <ul v-if="section === 'home'">
            <li v-for="id in sectionIds" :key="id"><a :href="href(link('section', id))" @click.prevent="navigate(link('section', id))">{{ sectionLabel(id) }}</a></li>
          </ul>
          <ol v-if="section === 'syntax'">
            <li v-for="n in 19" :key="n"><a :href="href(link('chapter', String(n)))" @click.prevent="navigate(link('chapter', String(n)))">{{ chapterTitle(String(n), locale) }}</a></li>
          </ol>
          <template v-if="chapter">
            <ul><li v-for="item in chapterTopics" :key="item.id"><a :href="href(link('topic', item.id))" @click.prevent="navigate(link('topic', item.id))">{{ item.title[locale] }}</a></li></ul>
            <p v-if="!chapterTopics.length">{{ t('この章の教材はまだありません。', 'Content for this chapter is not yet available.') }}</p>
            <ul><li v-for="item in chapterExamples" :key="item.id"><a :href="href(link('example', item.id))" @click.prevent="navigate(link('example', item.id))">{{ item.title[locale] }}</a></li></ul>
          </template>
          <template v-if="section === 'quick-start' || section === 'guide' || section === 'troubleshooting'">
            <ul><li v-for="item in sectionTopics" :key="item.id"><a :href="href(link('topic', item.id))" @click.prevent="navigate(link('topic', item.id))">{{ item.title[locale] }}</a></li></ul>
          </template>
          <template v-if="section === 'tutorials' || section === 'quick-start'">
            <section v-for="course in catalog.courses" :key="course.id">
              <h2>{{ course.title[locale] }}</h2>
              <ul><li v-for="item in catalog.lessons.filter(l=>course.lessonIds.includes(l.id))" :key="item.id"><a :href="href(link('lesson', item.id))" @click.prevent="navigate(link('lesson', item.id))">{{ item.title[locale] }}</a></li></ul>
            </section>
            <button type="button" @click="leaveCenter('tutorial')">{{ t('チュートリアルを開く', 'Open tutorial') }}</button>
          </template>
          <ul v-if="section === 'samples'"><li v-for="item in catalog.samples" :key="item.id"><a :href="href(link('sample', item.id))" @click.prevent="navigate(link('sample', item.id))">{{ item.title[locale] }}</a></li></ul>
          <template v-if="section === 'recent'">
            <p v-if="!recent.length">{{ t('学習履歴はありません。', 'No recent learning yet.') }}</p>
            <ul><li v-for="r in recent" :key="routeKey(r)"><a :href="href(r)" @click.prevent="navigate(r)">{{ label(r) }}</a></li></ul>
          </template>
          <article v-if="topic" class="learning-markdown" v-html="bodyHtml"></article>
          <template v-if="lesson">
            <p>{{ lesson.description[locale] }}</p>
            <button type="button" @click="leaveCenter('tutorial', lesson.id)">{{ t('開始・再開','Start or resume lesson') }}</button>
            <section v-for="step in lesson.steps" :key="step.id">
              <h2>{{ step.title[locale] }}</h2><div class="learning-markdown" v-html="safeMarkdown(step.body[locale])"></div>
            </section>
          </template>
          <p v-if="sample">{{ sample.description[locale] }}</p>
          <LearningExample v-if="example || sampleExample" :key="(example || sampleExample)!.id"
            :example="(example || sampleExample)!" :locale="locale" :playing="playingId === (example || sampleExample)!.id" @action="exampleAction" />
          <template v-if="relatedExamples.length">
            <h2>{{ t('関連する例', 'Related examples') }}</h2>
            <LearningExample v-for="item in relatedExamples" :key="item.id" :example="item" :locale="locale" :playing="playingId === item.id" @action="exampleAction" />
          </template>
          <template v-if="relatedLessons.length">
            <h2>{{ t('関連教材', 'Related lessons') }}</h2>
            <ul><li v-for="item in relatedLessons" :key="item.id"><a :href="href(link('lesson', item.id))" @click.prevent="navigate(link('lesson', item.id))">{{ item.title[locale] }}</a></li></ul>
          </template>
        </template>
        <p v-if="status" role="status">{{ status }}</p>
        <p v-if="audioFailed" role="status">{{ t('再生できません', 'Playback unavailable') }}</p>
      </div>
    </div>
  </main>
</template>

<style>
.learning-center{box-sizing:border-box;min-height:100%;padding:clamp(12px,3vw,36px);color:var(--learning-fg,inherit);background:var(--learning-bg,transparent);font:inherit}
.learning-center *{box-sizing:border-box}
.learning-header,.learning-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.learning-header h1{flex:1;margin:0;overflow-wrap:anywhere}
.learning-layout{display:grid;grid-template-columns:minmax(170px,240px) minmax(0,1fr);gap:24px;margin-top:22px}
.learning-sidebar nav,.learning-search{display:grid;gap:8px}
.learning-sidebar nav{margin-top:16px}
.learning-sidebar a,.learning-content a{color:var(--learning-link,#497acb);text-decoration:underline;overflow-wrap:anywhere}
.learning-center [aria-current=page]{font-weight:700}
.learning-center button,.learning-center input{font:inherit;color:inherit;border:1px solid currentColor;border-radius:4px;padding:6px 10px;background:transparent}
.learning-center button{cursor:pointer}
.learning-center button:disabled{opacity:.5;cursor:default}
.learning-center :focus-visible{outline:2px solid var(--learning-link,#497acb);outline-offset:3px}
.learning-content{min-width:0}
.learning-crumbs{margin:14px 0}
.learning-center pre{overflow:auto;padding:10px;background:var(--learning-code,rgba(128,128,128,.13));white-space:pre}
.learning-center table{border-collapse:collapse;display:block;overflow:auto}
.learning-center td,.learning-center th{border:1px solid #8886;padding:5px 8px}
.learning-score svg{width:100%;height:auto;max-width:100%}
.learning-example{border-top:1px solid #8886;margin-top:16px}
@media(max-width:680px){.learning-layout{grid-template-columns:minmax(0,1fr);gap:12px}.learning-sidebar nav{display:flex;flex-wrap:wrap;gap:10px}}
</style>
