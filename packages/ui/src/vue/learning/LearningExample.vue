<script setup lang="ts">
import { computed } from 'vue';
import type { LearningExample, ReadonlyDeep } from '@guitardsl/learning';
import { buildPreviewModel } from '../../previewHtml';

const props = defineProps<{ example: ReadonlyDeep<LearningExample>; locale: 'ja' | 'en'; playing?: boolean }>();
const emit = defineEmits<{ action: [action: { type: 'copy' | 'open' | 'play' | 'stop'; id: string }] }>();
const t = (ja: string, en: string) => props.locale === 'ja' ? ja : en;
const model = computed(() => props.example.render ? buildPreviewModel(props.example.source, { locale: props.locale }) : undefined);
</script>

<template>
  <section class="learning-example" :aria-label="example.title[locale]">
    <h3>{{ example.title[locale] }}</h3>
    <p>{{ example.description[locale] }}</p>
    <pre><code>{{ example.source }}</code></pre>
    <div class="learning-actions">
      <button type="button" @click="emit('action', { type: 'copy', id: example.id })">{{ t('コピー', 'Copy') }}</button>
      <button type="button" @click="emit('action', { type: 'open', id: example.id })">{{ t('例を開く', 'Open example') }}</button>
      <button v-if="example.playback && model?.playback.available" type="button" @click="emit('action', { type: playing ? 'stop' : 'play', id: example.id })">{{ playing ? t('停止', 'Stop') : t('試聴', 'Play') }}</button>
      <button v-if="example.playback && model?.playback.available" type="button" @click="emit('action', { type: 'stop', id: example.id })">{{ t('停止', 'Stop') }}</button>
    </div>
    <!-- SVG is produced by the shared score renderer from validated catalog examples. -->
    <div v-if="model" class="learning-score" v-html="model.continuousSvg"></div>
    <p v-if="example.expectedDiagnostics.length">{{ example.expectedDiagnostics.map(x => x.code).join(', ') }}</p>
  </section>
</template>
