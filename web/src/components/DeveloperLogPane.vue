<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LOG_CATEGORIES, LOG_LEVELS, type LogCategory, type LogLevel, type LogRecord } from '@guitardsl/logging';
import { useDeveloperLogStore } from '../stores/developerLogStore';
import type { DeveloperLogService } from '../logging/developerLogService';
import type { WorkspaceCommand, WorkspaceLocale } from '../types/workspace';

const props = defineProps<{ developerLogs: DeveloperLogService }>();
const emit = defineEmits<{ command: [command: WorkspaceCommand] }>();
const { t, locale: currentLocale } = useI18n({ useScope: 'global' });
const logStore = useDeveloperLogStore();
const snapshot = computed(() => logStore.view);
const search = ref('');
const levelFilter = ref<LogLevel | 'all'>('all');
const categoryFilter = ref<LogCategory | 'all'>('all');
const sessionFilter = ref('all');
const selectedIds = ref(new Set<string>());
const list = ref<HTMLElement>();
const scrollTop = ref(0);
const viewportHeight = ref(320);
const followLatest = ref(true);
const actionMessage = ref('');
const rowHeight = 30;
const overscan = 8;

function formatLine(record: LogRecord): string {
  return `${record.timestamp} ${record.level} [${record.category}] session=${record.sessionId}${record.correlationId ? ` correlation=${record.correlationId}` : ''} ${record.message}`;
}

const sessions = computed(() => [...new Set(snapshot.value.records.map(record => record.sessionId))].sort().reverse());
const filteredRecords = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return snapshot.value.records.filter(record => (levelFilter.value === 'all' || record.level === levelFilter.value)
    && (categoryFilter.value === 'all' || record.category === categoryFilter.value)
    && (sessionFilter.value === 'all' || record.sessionId === sessionFilter.value)
    && (!query || formatLine(record).toLocaleLowerCase().includes(query)));
});
const firstVisible = computed(() => Math.max(0, Math.floor(scrollTop.value / rowHeight) - overscan));
const visibleCount = computed(() => Math.max(20, Math.ceil(viewportHeight.value / rowHeight) + overscan * 2));
const visibleRecords = computed(() => filteredRecords.value.slice(firstVisible.value, firstVisible.value + visibleCount.value));
const topSpacer = computed(() => firstVisible.value * rowHeight);
const bottomSpacer = computed(() => Math.max(0, (filteredRecords.value.length - firstVisible.value - visibleRecords.value.length) * rowHeight));
const selectedCount = computed(() => selectedIds.value.size);
const locale = computed<WorkspaceLocale>(() => currentLocale.value === 'ja' ? 'ja' : 'en');

function updateViewport(): void {
  if (!list.value) return;
  viewportHeight.value = list.value.clientHeight;
  scrollTop.value = list.value.scrollTop;
}

function onScroll(): void {
  updateViewport();
  if (!list.value) return;
  followLatest.value = list.value.scrollHeight - list.value.scrollTop - list.value.clientHeight <= rowHeight * 2;
}

function onFollowToggle(): void {
  if (followLatest.value) void nextTick(scrollToTail);
}

function scrollToTail(): void {
  if (!list.value || !followLatest.value) return;
  list.value.scrollTop = list.value.scrollHeight;
  updateViewport();
}

watch(filteredRecords, async () => {
  selectedIds.value = new Set([...selectedIds.value].filter(id => snapshot.value.records.some(record => record.id === id)));
  await nextTick();
  if (followLatest.value) scrollToTail();
  else updateViewport();
});
watch(() => [snapshot.value.records.length, snapshot.value.queuedCount], async () => {
  await nextTick();
  if (followLatest.value) scrollToTail();
  else updateViewport();
});
watch(list, async () => { await nextTick(); updateViewport(); });

function toggleSelected(id: string, event: MouseEvent): void {
  const next = new Set(event.shiftKey ? selectedIds.value : selectedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}

async function copySelected(): Promise<void> {
  const selected = filteredRecords.value.filter(record => selectedIds.value.has(record.id));
  if (!selected.length) return;
  try {
    await navigator.clipboard.writeText(selected.map(formatLine).join('\n'));
    actionMessage.value = t('developerLog.selected', { count: selected.length });
  } catch { actionMessage.value = t('developerLog.copyFailed'); }
}

async function exportAll(): Promise<void> {
  try {
    const records = await props.developerLogs.exportAll();
    const content = records.map(formatLine).join('\n') + (records.length ? '\n' : '');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `guitardsl-developer-log-${new Date().toISOString().slice(0, 10)}.log`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  } catch { actionMessage.value = t('developerLog.exportFailed'); }
}

async function clearLogs(): Promise<void> {
  if (!window.confirm(t('developerLog.clearConfirm'))) return;
  actionMessage.value = '';
  if (!await props.developerLogs.clear()) actionMessage.value = t('developerLog.clearFailed');
  else selectedIds.value = new Set();
}

function levelName(level: LogLevel, locale: WorkspaceLocale): string {
  const names = locale === 'ja'
    ? { TRACE: 'トレース', DEBUG: 'デバッグ', INFO: '情報', WARN: '警告', ERROR: 'エラー' }
    : { TRACE: 'Trace', DEBUG: 'Debug', INFO: 'Info', WARN: 'Warning', ERROR: 'Error' };
  return names[level];
}

function categoryName(category: LogCategory, locale: WorkspaceLocale): string {
  const ja: Record<LogCategory, string> = {
    App: 'アプリ', Workspace: 'ワークスペース', Storage: 'ストレージ', Compiler: 'コンパイラー', Preview: 'プレビュー',
    Playback: '再生', Inspector: 'インスペクター', PDF: 'PDF', AudioMIR: 'AudioMIR', PWA: 'PWA', System: 'システム',
    DriveOAuth: 'Drive OAuth', DriveSession: 'Drive セッション', DrivePicker: 'Drive Picker', DriveFiles: 'Drive ファイル',
    DriveAppData: 'Drive appData', DriveHTTP: 'Drive HTTP', Logger: 'ロガー'
  };
  const en: Record<LogCategory, string> = {
    App: 'App', Workspace: 'Workspace', Storage: 'Storage', Compiler: 'Compiler', Preview: 'Preview',
    Playback: 'Playback', Inspector: 'Inspector', PDF: 'PDF', AudioMIR: 'AudioMIR', PWA: 'PWA', System: 'System',
    DriveOAuth: 'Drive OAuth', DriveSession: 'Drive session', DrivePicker: 'Drive Picker', DriveFiles: 'Drive files',
    DriveAppData: 'Drive appData', DriveHTTP: 'Drive HTTP', Logger: 'Logger'
  };
  return (locale === 'ja' ? ja : en)[category];
}

const storageMessage = computed(() => {
  const parts: string[] = [];
  if (!snapshot.value.persistenceAvailable) parts.push(t('developerLog.persistenceUnavailable'));
  if (snapshot.value.droppedCount > 0) parts.push(t('developerLog.dropped', { count: snapshot.value.droppedCount }));
  if (snapshot.value.queuedCount > 0) parts.push(t('developerLog.queued', { count: snapshot.value.queuedCount }));
  return parts.join(' · ');
});
onBeforeUnmount(() => { selectedIds.value.clear(); });
</script>

<template>
  <section class="developer-log-panel" id="developer-log-panel" :aria-label="t('developerLog.title')">
    <header class="developer-log-heading">
      <svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-problems"></use></svg>
      <strong id="developer-log-title">{{ t('developerLog.title') }}</strong>
      <span class="developer-log-count" aria-live="polite">{{ t('developerLog.committed', { count: snapshot.committedCount }) }}</span>
      <span class="toolbar-spacer"></span>
      <button type="button" class="developer-log-action" :disabled="selectedCount === 0" @click="copySelected">{{ t('developerLog.copy') }}</button>
      <button type="button" class="developer-log-action" @click="exportAll">{{ t('developerLog.export') }}</button>
      <button type="button" class="developer-log-action" @click="clearLogs">{{ t('developerLog.clear') }}</button>
      <button type="button" id="close-developer-log" class="icon-action" :aria-label="t('developerLog.close')" :title="t('developerLog.close')" @click="emit('command', { type: 'panel.set-open', panel: 'problems', open: false })"><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-close"></use></svg></button>
    </header>
    <div class="developer-log-filters">
      <label><span>{{ t('developerLog.level') }}</span><select v-model="levelFilter" :aria-label="t('developerLog.level')"><option value="all">{{ t('developerLog.all') }}</option><option v-for="level in LOG_LEVELS" :key="level" :value="level">{{ levelName(level, locale) }}</option></select></label>
      <label><span>{{ t('developerLog.category') }}</span><select v-model="categoryFilter" :aria-label="t('developerLog.category')"><option value="all">{{ t('developerLog.all') }}</option><option v-for="category in LOG_CATEGORIES" :key="category" :value="category">{{ categoryName(category, locale) }}</option></select></label>
      <label><span>{{ t('developerLog.session') }}</span><select v-model="sessionFilter" :aria-label="t('developerLog.session')"><option value="all">{{ t('developerLog.all') }}</option><option v-for="session in sessions" :key="session" :value="session">{{ session }}</option></select></label>
      <input v-model="search" type="search" class="developer-log-search" :placeholder="t('developerLog.search')" :aria-label="t('developerLog.search')" />
      <label class="developer-log-follow"><input v-model="followLatest" type="checkbox" @change="onFollowToggle" />{{ t('developerLog.followTail') }}</label>
    </div>
    <p v-if="storageMessage || actionMessage" class="developer-log-status" role="status">{{ [storageMessage, actionMessage].filter(Boolean).join(' · ') }}</p>
    <div ref="list" class="developer-log-list" role="list" :aria-label="t('developerLog.title')" @scroll="onScroll">
      <div v-if="topSpacer" class="developer-log-spacer" :style="{ height: `${topSpacer}px` }" aria-hidden="true"></div>
      <button v-for="record in visibleRecords" :key="record.id" type="button" role="listitem" class="developer-log-row" :class="[`level-${record.level.toLowerCase()}`, { selected: selectedIds.has(record.id) }]" :aria-pressed="selectedIds.has(record.id)" :title="formatLine(record)" @click="toggleSelected(record.id, $event)">
        <span class="developer-log-time">{{ record.timestamp }}</span>
        <span class="developer-log-level">{{ record.level }}</span>
        <span class="developer-log-category">{{ categoryName(record.category, locale) }}</span>
        <span class="developer-log-message">{{ record.message }}</span>
      </button>
      <div v-if="bottomSpacer" class="developer-log-spacer" :style="{ height: `${bottomSpacer}px` }" aria-hidden="true"></div>
      <p v-if="!filteredRecords.length" class="developer-log-empty">{{ snapshot.records.length ? t('developerLog.noMatches') : t('developerLog.empty') }}</p>
    </div>
    <footer class="developer-log-footer" aria-live="polite"><span>{{ t('developerLog.selected', { count: selectedCount }) }}</span><span v-if="snapshot.queuedCount">{{ t('developerLog.queued', { count: snapshot.queuedCount }) }}</span></footer>
  </section>
</template>
