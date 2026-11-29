<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { WEB_PREVIEW_BOOTSTRAP_HTML } from '../adapters/previewBridge';
import type { WorkspaceHostBindings } from '../types/workspace';

const props = defineProps<{ controller: WorkspaceHostBindings }>();
const frame = ref<HTMLIFrameElement>();
const previewBootstrapHtml = WEB_PREVIEW_BOOTSTRAP_HTML;
onMounted(() => { if (frame.value) props.controller.mountScoreFrame(frame.value); });
</script>

<template>
  <section class="score-pane" aria-label="Score preview" id="score-pane">
    <iframe ref="frame" id="score-frame" title="GuitarDSL score preview" sandbox="allow-scripts" :srcdoc="previewBootstrapHtml"></iframe>
  </section>
</template>
