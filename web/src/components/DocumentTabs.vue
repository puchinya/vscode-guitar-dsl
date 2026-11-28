<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { WorkspaceCommand, WorkspaceViewSnapshot } from '../types/workspace';
import type { TabViewItem } from '../types/tabView';
import TabView from './TabView.vue';

const props = defineProps<{ snapshot: Readonly<WorkspaceViewSnapshot> }>();
const emit = defineEmits<{ command: [command: WorkspaceCommand] }>();
const { t } = useI18n({ useScope: 'global' });
const welcomeKey = 'aux:welcome';
const items = computed<readonly TabViewItem[]>(() => [
  ...(props.snapshot.welcomeOpen ? [{
    key: welcomeKey, label: t('tabs.welcome'), closable: true, closeLabel: t('tabs.closeWelcome')
  }] : []),
  ...props.snapshot.tabs.map(tab => ({
    key: tab.key, label: tab.name, title: tab.name, closable: true,
    closeLabel: t('tabs.closeDocument', { name: tab.name })
  }))
]);
const activeKey = computed(() => props.snapshot.welcomeActive ? welcomeKey : props.snapshot.activeKey);
const saveStates = computed(() => new Map(props.snapshot.tabs.map(tab => [tab.key, tab.saveStatus])));

function activate(key: string): void {
  if (key === welcomeKey) emit('command', { type: 'welcome.open' });
  else if (props.snapshot.tabs.some(tab => tab.key === key)) emit('command', { type: 'document.activate', key });
}

function close(key: string): void {
  if (key === welcomeKey) emit('command', { type: 'welcome.close' });
  else if (props.snapshot.tabs.some(tab => tab.key === key)) emit('command', { type: 'document.close', key });
}
</script>

<template>
  <div class="tabs" :class="{ 'tabs-empty': items.length === 0 }">
    <TabView
      v-if="items.length"
      id="open-tabs"
      :aria-label="t('tabs.openDocumentsAndViews')"
      :items="items"
      :active-key="activeKey"
      @activate="activate"
      @close="close"
    >
      <template #trailing="{ item }">
        <span v-if="saveStates.has(item.key)" class="tab-save-state" :data-state="saveStates.get(item.key)" aria-hidden="true"></span>
      </template>
    </TabView>
    <div v-if="snapshot.tabs.length && !snapshot.welcomeActive" class="view-mode-controls" role="group" :aria-label="t('tabs.workspaceView')">
      <button type="button" class="view-mode-button" id="view-source" :aria-label="t('tabs.sourceView')" :aria-pressed="snapshot.viewMode === 'source'" @click="emit('command', { type: 'view.set-mode', mode: 'source' })"><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-code"></use></svg></button>
      <button type="button" class="view-mode-button" id="view-split" :aria-label="t('tabs.splitView')" :aria-pressed="snapshot.viewMode === 'split'" @click="emit('command', { type: 'view.set-mode', mode: 'split' })"><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-split"></use></svg></button>
      <button type="button" class="view-mode-button" id="view-score" :aria-label="t('tabs.scoreView')" :aria-pressed="snapshot.viewMode === 'score'" @click="emit('command', { type: 'view.set-mode', mode: 'score' })"><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-eye"></use></svg></button>
    </div>
  </div>
</template>
