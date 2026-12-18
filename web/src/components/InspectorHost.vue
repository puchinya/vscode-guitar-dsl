<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import Inspector from '@guitardsl/ui/vue/Inspector.vue';
import type { WorkspaceCommand, WorkspaceHostBindings, WorkspaceViewSnapshot } from '../types/workspace';
import type { SurfaceAction } from '@guitardsl/ui/vue/model/protocol';
import TutorialPanel from '@guitardsl/ui/vue/learning/TutorialPanel.vue';

const props = defineProps<{ snapshot: Readonly<WorkspaceViewSnapshot>; controller: WorkspaceHostBindings }>();
const emit = defineEmits<{ command: [command: WorkspaceCommand] }>();
const { t, locale } = useI18n({ useScope: 'global' });
const inspectorSnapshot = computed(() => props.snapshot.inspector);
function dispatchInspectorAction(action: SurfaceAction): void {
  const current = inspectorSnapshot.value;
  if (current) props.controller.dispatchInspectorAction(action, current.identity);
}
</script>

<template>
  <aside class="inspector" :aria-label="t('inspector.title')">
    <div class="right-dock-tabs" role="tablist" :aria-label="t('workspace.toolWindows')">
      <button type="button" role="tab" id="right-dock-inspector" :aria-selected="snapshot.rightDockPane === 'inspector'" @click="emit('command', { type: 'panel.select-right', pane: 'inspector', mode: 'show' })">{{ t('inspector.title') }}</button>
      <button type="button" role="tab" id="right-dock-tutorial" :aria-selected="snapshot.rightDockPane === 'tutorial'" @click="emit('command', { type: 'panel.select-right', pane: 'tutorial', mode: 'show' })">{{ t('inspector.tutorial') }}</button>
    </div>
    <div v-show="snapshot.rightDockPane === 'inspector'" class="inspector-view" role="tabpanel" aria-labelledby="right-dock-inspector">
      <div v-show="snapshot.welcomeActive" class="inspector-welcome-placeholder">{{ t('inspector.welcomePlaceholder') }}</div>
      <div v-show="!snapshot.welcomeActive" class="inspector-document-view">
      <div class="pane-heading"><span id="inspector-heading">{{ t('inspector.title') }}</span><button type="button" id="inspector-more" class="icon-action" :aria-label="t('inspector.options')" :title="t('inspector.options')" aria-haspopup="menu" @click="emit('command', { type: 'menu.open', menu: 'inspector' })"><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-more"></use></svg></button></div>
      <Inspector v-if="inspectorSnapshot" :snapshot="inspectorSnapshot" :show-heading="false" @action="dispatchInspectorAction" />
      </div>
    </div>
    <div v-show="snapshot.rightDockPane === 'tutorial'" class="tutorial-view" role="tabpanel" aria-labelledby="right-dock-tutorial"><TutorialPanel :snapshot="snapshot.tutorial" :locale="locale === 'ja' ? 'ja' : 'en'"
      :visible="snapshot.rightDockPane === 'tutorial' && snapshot.rightDockVisible"
      @action="emit('command', { type: 'tutorial.action', action: $event })"
      @example="emit('command', { type: 'tutorial.example', action: $event.type, id: $event.id })" /></div>
  </aside>
</template>
