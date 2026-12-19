<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import LearningCenter from '@guitardsl/ui/vue/learning/LearningCenter.vue';
import { useCancelCurrentLearningAudio, useLearningTransition } from '@guitardsl/ui/vue/learning/learningAudioScope';
import { routeFromHash, recentRoutes, routeKey } from '@guitardsl/ui/vue/learning/navigation';
import type { LearningAction } from '@guitardsl/ui/vue/learning/mount';
import { getLearningCatalog } from '@guitardsl/learning';
import { indexedDb } from '../storage/indexedDb';
import type { WorkspaceCommand } from '../types/workspace';

const props = defineProps<{ locale: 'ja' | 'en'; getInvoker: () => HTMLElement | null }>();
const emit = defineEmits<{ command: [command: WorkspaceCommand] }>();
const dialog = ref<HTMLDialogElement>();
const center = ref<InstanceType<typeof LearningCenter>>();
const open = ref(false);
const recent = ref<string[]>([]);
let invoker: HTMLElement | null = null;
let previousUrl = '';
let opening = 0;
let writes = Promise.resolve();
const key = 'learning-recent-v1';
const cancelAudio = useCancelCurrentLearningAudio();
const beginTransition = useLearningTransition();
async function show(fromUrl = false, topic?: string) {
  if (open.value) return;
  const sequence = ++opening;
  const release = beginTransition();
  try {
    if (!await cancelAudio() || sequence !== opening) return;
    const target = props.getInvoker() ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : document.getElementById('help-button'));
    const previous = location.pathname + location.search + (routeFromHash(location.hash) ? '' : location.hash);
    let stored: unknown;
    try { stored = await indexedDb.getValue('settings', key); } catch { stored = []; }
    if (sequence !== opening) return;
    invoker = target;
    previousUrl = previous;
    if (!fromUrl) history.pushState({ learning: true }, '', topic ? '#learning/topic/' + topic : '#learning/section/home');
    recent.value = recentRoutes(stored).map(routeKey);
    open.value = true;
    await nextTick();
    if (sequence === opening && dialog.value && !dialog.value.open) dialog.value.showModal();
  } finally { release(); }
}
async function close(updateUrl = true) {
  ++opening;
  if (!open.value) return true;
  const release = beginTransition();
  try {
    if (await center.value?.stopAudio() === false) return false;
    dialog.value?.close();
    if (updateUrl && routeFromHash(location.hash)) {
      center.value?.truncateBrowserHistory();
      history.pushState({}, '', previousUrl || location.pathname + location.search);
    }
    open.value = false;
    await nextTick();
    window.requestAnimationFrame(() => {
      if (invoker?.isConnected) invoker.focus();
      else document.getElementById('help-button')?.focus();
    });
    return true;
  } finally { release(); }
}
async function copySource(source: string) {
  let ok = false;
  try { await navigator.clipboard.writeText(source); ok = true; }
  catch {
    const field = document.createElement('textarea');
    field.value = source;
    dialog.value?.appendChild(field);
    field.select();
    try { ok = document.execCommand('copy'); } catch { /* Clipboard unavailable. */ }
    field.remove();
  }
  window.dispatchEvent(new CustomEvent('guitardsl-learning-copy-result', { detail: ok }));
}
function action(a: LearningAction) {
  if (a.type === 'audio.request' || a.type === 'audio.cancel' || a.type === 'audio.ack') {
    emit('command', { type: 'learning.audio', action: a });
  } else if (a.type === 'recent') {
    recent.value = recentRoutes(a.routes).map(routeKey);
    const snapshot = [...recent.value];
    writes = writes.catch(() => {}).then(() => indexedDb.setValue('settings', key, snapshot));
  } else if (a.type === 'copy' && a.id) {
    const example = getLearningCatalog().examples.find(x => x.id === a.id);
    if (example) void copySource(example.source);
  } else if (a.type === 'open' && a.id) {
    void close().then(ok => { if (ok) emit('command', { type: 'learning.open-example', id: a.id! }); });
  } else if (a.type === 'tutorial') { void close().then(ok => { if (ok) emit('command', { type: 'tutorial.open', lessonId: a.id }); }); }
  else if (a.type === 'help') { void close().then(ok => { if (ok) emit('command', { type: 'help.open' }); }); }
  else if (a.type === 'close') void close();
}
const onOpen = (event: Event) => {
  const topic = (event as CustomEvent<string>).detail;
  void show(false, topic && getLearningCatalog().topics.some(t => t.id === topic) ? topic : undefined);
};
const onLocation = () => {
  if (routeFromHash(location.hash)) { if (!open.value) void show(true); }
  else void close(false);
};
onMounted(() => {
  window.addEventListener('guitardsl-learning-open', onOpen);
  window.addEventListener('popstate', onLocation);
  window.addEventListener('hashchange', onLocation);
  onLocation();
});
onBeforeUnmount(() => {
  ++opening;
  window.removeEventListener('guitardsl-learning-open', onOpen);
  window.removeEventListener('popstate', onLocation);
  window.removeEventListener('hashchange', onLocation);
});
</script>

<template>
  <dialog v-if="open" ref="dialog" class="web-learning-dialog" :aria-label="locale === 'ja' ? '学習センター' : 'Learning Center'" @cancel.prevent="close()">
    <LearningCenter ref="center" :locale="locale" :initial-recent="recent" browser-history @action="action" />
  </dialog>
</template>

<style>
.web-learning-dialog{position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;color:var(--learning-fg,inherit);background:var(--learning-bg,Canvas);overflow:auto}
.web-learning-dialog::backdrop{background:Canvas}
[data-theme=dark] .web-learning-dialog{--learning-bg:#202124;--learning-fg:#eee;--learning-link:#91baff}
[data-theme=light] .web-learning-dialog{--learning-bg:#fff;--learning-fg:#20242b;--learning-link:#2458a6}
</style>
