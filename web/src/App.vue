<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { storeToRefs } from 'pinia';
import HeaderBar from './components/HeaderBar.vue';
import { provideLearningAudio } from '@guitardsl/ui/vue/learning/learningAudioScope';
import WebLearningCenter from './components/WebLearningCenter.vue';
import WorkspaceShell from './components/WorkspaceShell.vue';
import Snackbar from './components/Snackbar.vue';
import MenuLayer from './components/MenuLayer.vue';
import PwaUpdatePrompt from './components/PwaUpdatePrompt.vue';
import { WEB_ICON_SPRITE } from './icons';
import { useWorkspaceStore } from './stores/workspaceStore';
import { useDeveloperLogStore } from './stores/developerLogStore';
import type { DeveloperLogService } from './logging/developerLogService';
import type { WebWorkspaceController, WorkspaceHostBindings, WorkspaceCommand, WorkspaceContextMenuRequest, WorkspaceViewSnapshot } from './types/workspace';
import type { MainMenuId } from './components/MainMenuBar.vue';

const props = defineProps<{ controller: WebWorkspaceController & WorkspaceHostBindings; developerLogs: DeveloperLogService }>();
const { locale, t } = useI18n({ useScope: 'global' });
provideLearningAudio(() => locale.value === 'ja' ? 'ja' : 'en', action => { void props.controller.dispatch({ type: 'learning.audio', action }); });
const headerBar = ref<InstanceType<typeof HeaderBar>>();
const aboutDialog = ref<HTMLDialogElement>();
const workspaceStore = useWorkspaceStore();
const developerLogStore = useDeveloperLogStore();
const { view: storeView, problemSummary } = storeToRefs(workspaceStore);
const snapshot = computed<Readonly<WorkspaceViewSnapshot>>(() => {
  if (storeView.value === null) throw new Error('Workspace store must be attached before App is mounted.');
  return storeView.value;
});
const iconSprite = WEB_ICON_SPRITE;
const webVersion = __WEB_VERSION__;
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
const systemDark = ref(systemTheme.matches);
const updateSystemTheme = (event: MediaQueryListEvent) => { systemDark.value = event.matches; };
systemTheme.addEventListener('change', updateSystemTheme);
let learningInvoker: HTMLElement | null = null;
function captureLearningInvoker(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button, a') : null;
  if (!target || target.closest('.web-learning-dialog')) return;
  learningInvoker = target.closest('[role=menu]') ? document.getElementById('menu-help-trigger') : target;
  queueMicrotask(() => { learningInvoker = null; });
}
const getLearningInvoker = () => learningInvoker;
let disposed = false;
const disposeController = () => {
  if (disposed) return;
  disposed = true;
  workspaceStore.detach();
  developerLogStore.detach();
  props.developerLogs.dispose();
  props.controller.dispose();
};
const handlePageHide = (event: PageTransitionEvent) => {
  props.developerLogs.logger.emit({ event: 'system.lifecycle', level: 'DEBUG', operation: 'workspace.suspend', outcome: 'started' });
  props.developerLogs.suspend();
  if (event.persisted) dispatch({ type: 'lifecycle.pagehide', persisted: true });
  else disposeController();
};
const handlePageShow = (event: PageTransitionEvent) => {
  if (event.persisted) {
    props.developerLogs.resume();
    props.developerLogs.logger.emit({ event: 'system.lifecycle', level: 'INFO', operation: 'workspace.resume', outcome: 'success' });
    dispatch({ type: 'lifecycle.pageshow', persisted: true });
  }
};
onMounted(() => {
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);
});
onBeforeUnmount(() => {
  systemTheme.removeEventListener('change', updateSystemTheme);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('pageshow', handlePageShow);
  disposeController();
});
const theme = computed(() => snapshot.value.theme === 'system' ? (systemDark.value ? 'dark' : 'light') : snapshot.value.theme);
watch(theme, value => document.querySelector('#app')?.setAttribute('data-theme', value), { immediate: true });
watch(() => snapshot.value.locale, value => {
  locale.value = value;
  document.documentElement.lang = value;
}, { immediate: true });
watch(() => snapshot.value.ready, ready => {
  document.querySelector('#app')?.setAttribute('aria-busy', String(!ready));
}, { immediate: true });
watch(() => snapshot.value.aboutOpen, async open => {
  await nextTick();
  const dialog = aboutDialog.value;
  if (!dialog) return;
  if (open && !dialog.open) {
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('#close-about')?.focus();
  } else if (!open && dialog.open) dialog.close();
});
function dispatch(command: WorkspaceCommand): void {
  void props.controller.dispatch(command);
}
function requestContextMenu(request: WorkspaceContextMenuRequest): void {
  props.controller.requestContextMenu(request);
}
function navigateMainMenu(menu: MainMenuId): void {
  headerBar.value?.focusMainMenu(menu);
}
function closeAbout(): void {
  dispatch({ type: 'about.close' });
  void nextTick(() => document.getElementById('menu-help-trigger')?.focus());
}
</script>

<template>
  <main @click.capture="captureLearningInvoker" class="app-shell" :data-theme="theme" :aria-busy="!snapshot.ready" aria-label="GuitarDSL">
    <div class="icon-sprite" aria-hidden="true" v-html="iconSprite"></div>
    <WebLearningCenter :get-invoker="getLearningInvoker" :locale="snapshot.locale" @command="dispatch" />
    <HeaderBar ref="headerBar" @command="dispatch" />
    <WorkspaceShell :snapshot="snapshot" :controller="controller" :developer-logs="developerLogs" @command="dispatch" />
    <Snackbar :message="snapshot.message" @dismiss="dispatch({ type: 'message.dismiss' })" />
    <footer class="statusbar" :aria-label="t('status.workspace')">
      <span id="status-problems">{{ problemSummary }}</span>
      <span id="status-cursor">{{ snapshot.cursorPosition || t('status.cursorPosition') }}</span><span class="status-spacer"></span>
      <span class="preview-state sr-only" id="preview-state" aria-live="polite">{{ snapshot.previewStatus || (snapshot.ready ? '' : t('status.previewLoading')) }}</span>
      <span class="status-dot" :class="{ unavailable: !snapshot.ready }" aria-hidden="true"></span><span class="saved-state" id="saved-state">{{ snapshot.storageStatus || t(snapshot.online ? 'status.ready' : 'status.offline') }}</span>
    </footer>
    <input id="file-input" type="file" accept=".guitardsl,.gdsl,text/plain" hidden @change="dispatch({ type: 'document.import-local' })" />
    <dialog id="help-dialog" class="help-dialog"><header><h2 id="help-title"></h2><button type="button" id="close-help" class="icon-action" :aria-label="t('action.close')" :title="t('action.close')">×</button></header><p id="help-popup-note" hidden></p><p id="help-direct-link-row" hidden><a id="help-direct-link" target="_blank" rel="noopener noreferrer"></a></p><nav id="help-toc" :aria-label="t('help.topics')"></nav><article id="help-content"></article></dialog>
    <dialog id="about-dialog" ref="aboutDialog" class="help-dialog" :aria-labelledby="'about-heading'" @cancel.prevent="closeAbout"><header><h2 id="about-heading">{{ t('about.title') }}</h2><button type="button" id="close-about" class="icon-action" :aria-label="t('action.close')" :title="t('action.close')" @click="closeAbout">×</button></header><p><strong>{{ t('about.product') }}</strong></p><p>{{ t('about.version', { version: webVersion }) }}</p><p><a href="https://guitardsl.app/licenses/" target="_blank" rel="noopener noreferrer">{{ t('about.license') }}</a></p><p><a href="https://github.com/puchinya/vscode-guitar-dsl" target="_blank" rel="noopener noreferrer">{{ t('about.source') }}</a></p><p><a href="mailto:support@guitardsl.app">{{ t('about.support') }}</a></p></dialog>
    <MenuLayer :snapshot="snapshot" @command="dispatch" @context-request="requestContextMenu" @navigate-main="navigateMainMenu" />
    <PwaUpdatePrompt :state="snapshot.pwa" @update="dispatch({ type: 'pwa.update' })" @later="dispatch({ type: 'pwa.later' })" />
  </main>
</template>
