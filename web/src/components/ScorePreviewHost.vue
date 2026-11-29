<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { WEB_PREVIEW_BOOTSTRAP_HTML } from '../adapters/previewBridge';
import type { WorkspaceCommand, WorkspaceHostBindings, WorkspaceViewSnapshot } from '../types/workspace';

const props = defineProps<{ snapshot: Readonly<WorkspaceViewSnapshot>; controller: WorkspaceHostBindings }>();
const emit = defineEmits<{ command: [command: WorkspaceCommand] }>();
const frame = ref<HTMLIFrameElement>();
const previewBootstrapHtml = WEB_PREVIEW_BOOTSTRAP_HTML;
onMounted(() => { if (frame.value) props.controller.mountScoreFrame(frame.value); });
</script>

<template>
  <section class="score-pane" aria-label="Score preview" id="score-pane">
    <div v-if="snapshot.previewFailed" class="preview-recovery" role="status">
      <span>{{ snapshot.previewStatus }}</span>
      <button id="preview-safe-reload" type="button" @click="emit('command', { type: 'preview.safe-reload' })">
        {{ snapshot.locale === 'ja' ? '下書きを保存して再読み込み' : 'Save drafts and reload workspace' }}
      </button>
    </div>
    <iframe ref="frame" id="score-frame" title="GuitarDSL score preview" sandbox="allow-scripts" :srcdoc="previewBootstrapHtml"></iframe>
  </section>
</template>
