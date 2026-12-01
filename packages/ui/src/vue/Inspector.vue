<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { InspectorContextSnapshot, InspectorSnapshot, SurfaceAction } from './model/protocol';
import VariableEditor from './VariableEditor.vue';
import ScoreSettings from './ScoreSettings.vue';
import ProgressionPanel from './ProgressionPanel.vue';

const props = withDefaults(defineProps<{ snapshot: InspectorSnapshot; showHeading?: boolean }>(), { showHeading: true });
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
type VariablesContext = Extract<InspectorContextSnapshot, { kind: 'variables' }>;
type SettingsContext = Extract<InspectorContextSnapshot, { kind: 'settings' }>;
type ProgressionContext = Extract<InspectorContextSnapshot, { kind: 'progression' }>;
const variablesModel = shallowRef<VariablesContext>();
const settingsModel = shallowRef<SettingsContext>();
const progressionModel = shallowRef<ProgressionContext>();
const context = computed(() => props.snapshot.context);
const activeTab = computed(() => props.snapshot.activeTab);
watch(context, value => {
  if (value.kind === 'variables') variablesModel.value = value;
  else if (value.kind === 'settings') settingsModel.value = value;
  else if (value.kind === 'progression') progressionModel.value = value;
}, { immediate: true });

const tabLabels: Readonly<Record<string, string>> = { document: 'Document', variables: 'Variables', settings: 'Settings', progression: 'Progression' };
const compactTabLabels: Readonly<Record<string, string>> = { document: 'Doc', variables: 'Vars', settings: 'Set', progression: 'Progress' };
const label = (tab: string): string => props.snapshot.labels?.[tab] ?? (props.snapshot.locale === 'ja'
  ? ({ document: '文書', variables: '変数', settings: '設定', progression: '進行' } as Record<string, string>)[tab]
  : tabLabels[tab] ?? tab);
const compactLabel = (tab: string): string => props.snapshot.labels?.[`${tab}Compact`]
  ?? (props.snapshot.locale === 'ja' ? label(tab) : compactTabLabels[tab] ?? label(tab));
const send = (command: string, payload?: Record<string, unknown>) => emit('action', { command, payload });

function navigateTabs(event: KeyboardEvent): void {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
  const root = event.currentTarget as HTMLElement;
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-inspector-tab]')).filter(item => !item.disabled);
  const focusedTab = event.target instanceof HTMLButtonElement ? event.target : document.activeElement;
  const current = tabs.indexOf(focusedTab as HTMLButtonElement);
  if (current < 0 || tabs.length === 0) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    tabs[current].click();
    return;
  }
  const next = event.key === 'ArrowRight' ? tabs[(current + 1) % tabs.length]
    : event.key === 'ArrowLeft' ? tabs[(current - 1 + tabs.length) % tabs.length]
      : event.key === 'Home' ? tabs[0] : tabs[tabs.length - 1];
  event.preventDefault();
  next.focus();
}
</script>

<template>
  <main id="inspector-state" :data-generation="snapshot.identity.inspectorGeneration" :data-context-kind="context.kind"
    :data-document-uri="snapshot.identity.documentUri" :data-document-version="snapshot.identity.documentVersion"
    :data-session-generation="snapshot.identity.sessionGeneration ?? ''" :aria-label="snapshot.labels?.region ?? 'Inspector'"
    :aria-labelledby="showHeading ? 'inspector-heading' : undefined">
    <h1 v-if="showHeading" id="inspector-heading">{{ snapshot.labels?.heading ?? 'Inspector' }}</h1>
    <div id="inspector-tabs-host">
      <div id="inspector-context-tabs" class="inspector-context-tabs shared-inspector-tabs" role="tablist"
        :aria-label="snapshot.labels?.inspectorTablistLabel ?? (snapshot.locale === 'ja' ? 'インスペクターの項目' : 'Inspector sections')" @keydown="navigateTabs">
        <button v-for="tab in snapshot.availableTabs" :key="tab" type="button" role="tab" :id="`inspector-tab-${tab}`"
          :data-inspector-tab="tab" :data-inspector="tab" :data-inspector-key="tab" :aria-label="label(tab)" :title="label(tab)"
          :aria-controls="`${tab}-state`" :aria-selected="activeTab === tab" :tabindex="activeTab === tab ? 0 : -1"
          :disabled="snapshot.disabledTabs?.includes(tab) ?? (context.kind === 'empty' && tab !== 'progression')" @click="send('inspector.tab', { tab })">
          <span class="inspector-tab-label-full">{{ label(tab) }}</span><span class="inspector-tab-label-compact" aria-hidden="true">{{ compactLabel(tab) }}</span>
        </button>
      </div>
    </div>
    <div id="inspector-content" :class="showHeading ? '' : 'inspector-content'">
      <div id="document-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-document" :hidden="activeTab !== 'document'">
        <p id="inspector-status" class="status" role="status" aria-live="polite">{{ context.status }}</p>
        <p id="inspector-description" class="description">{{ context.description }}</p>
        <dl v-if="context.kind === 'document'" class="inspector-document-values">
          <template v-for="item in context.values" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></template>
        </dl>
        <div v-if="context.kind === 'document'" class="inspector-actions">
          <button v-for="item in context.actions ?? []" :key="item.id" type="button" @click="send(`document.${item.id}`)">{{ item.label }}</button>
        </div>
      </div>
      <VariableEditor v-if="variablesModel" v-show="activeTab === 'variables'" :model="variablesModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'variables'" @action="emit('action', $event)" />
      <ScoreSettings v-if="settingsModel" v-show="activeTab === 'settings'" :model="settingsModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'settings'" @action="emit('action', $event)" />
      <ProgressionPanel v-if="progressionModel" v-show="activeTab === 'progression'" :model="progressionModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'progression'" @action="send" />
    </div>
  </main>
</template>
