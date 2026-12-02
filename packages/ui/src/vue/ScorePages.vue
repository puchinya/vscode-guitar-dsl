<script setup lang="ts">
import { computed } from 'vue';
import type { PreviewPageModel } from './model/protocol';

const emit = defineEmits<{ action: [value: { command: string; payload?: Record<string, unknown> }] }>();
const props = defineProps<{ pages: readonly PreviewPageModel[]; continuousSvg?: string }>();
const pageGroups = computed(() => Array.from({ length: Math.ceil(props.pages.length / 2) }, (_, index) => ({
  key: `spread:${index}`,
  pages: props.pages.slice(index * 2, index * 2 + 2)
})));
function onScoreClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : undefined;
  const chord = target?.closest<SVGElement>('[data-chord-key]');
  const key = chord?.getAttribute('data-chord-key');
  if (key) emit('action', { command: 'preview.editChord', payload: { key } });
  const binding = target?.closest<SVGElement>('[data-visual-binding]');
  const id = binding?.getAttribute('data-visual-binding');
  if (id) {
    document.querySelectorAll('[data-visual-binding].preview-edit-selected').forEach(item => item.classList.remove('preview-edit-selected'));
    binding?.classList.add('preview-edit-selected');
    emit('action', { command: 'preview.bindingSelect', payload: { id } });
  }
  const measure = target?.closest<SVGElement>('[data-measure-index]');
  const measureIndex = measure?.getAttribute('data-measure-index');
  if (measureIndex !== null && measureIndex !== undefined && /^\d+$/.test(measureIndex)) {
    emit('action', { command: 'preview.measureSelect', payload: { measureIndex: Number(measureIndex) } });
  }
}
</script>

<template>
  <div class="sheet-pages-wrapper" @click="onScoreClick">
    <div v-for="group in pageGroups" :key="group.key" class="spread-sheet">
      <div v-for="page in group.pages" :key="page.key" class="spread-page" v-html="page.svg"></div>
    </div>
  </div>
  <div class="web-score-container" v-html="continuousSvg ?? ''" @click="onScoreClick"></div>
</template>
