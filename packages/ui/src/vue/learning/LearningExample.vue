<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { LearningExample, ReadonlyDeep } from '@guitardsl/learning';
import { buildPreviewModel } from '../../previewHtml';
import { PreviewPlaybackController } from '../runtime/previewPlayback';
import type { PlaybackControlState } from '../runtime/playback';

const props = defineProps<{ example: ReadonlyDeep<LearningExample>; locale: 'ja' | 'en' }>();
const emit = defineEmits<{ action: [action: { type: 'copy' | 'open'; id: string }] }>();
const t = (ja: string, en: string) => props.locale === 'ja' ? ja : en;
const model = computed(() => props.example.render ? buildPreviewModel(props.example.source, { locale: props.locale }) : undefined);
const playing = ref(false);
const status = ref('');
let player: PreviewPlaybackController | undefined;
function update(state: PlaybackControlState) { playing.value = state.playing || state.countingIn; }
function dispose() { player?.dispose(); player = undefined; playing.value = false; status.value = ''; }
watch(() => props.example.id, dispose);
onBeforeUnmount(dispose);
async function toggle() {
  if (!model.value?.playback.available) return;
  if (!player) {
    player = new PreviewPlaybackController(model.value.playback, update);
    if (!await player.unlockAfterStopAcknowledgement()) { status.value = t('再生できません', 'Playback unavailable'); return; }
  }
  if (playing.value) player.pause();
  else await player.play();
}
</script>

<template>
  <section class="learning-example" :aria-label="example.title[locale]">
    <h3>{{ example.title[locale] }}</h3>
    <p>{{ example.description[locale] }}</p>
    <pre><code>{{ example.source }}</code></pre>
    <div class="learning-actions">
      <button type="button" @click="emit('action', { type: 'copy', id: example.id })">{{ t('コピー', 'Copy') }}</button>
      <button type="button" @click="emit('action', { type: 'open', id: example.id })">{{ t('例を開く', 'Open example') }}</button>
      <button v-if="example.playback && model?.playback.available" type="button" @click="toggle">{{ playing ? t('一時停止', 'Pause') : t('試聴', 'Play') }}</button>
      <button v-if="example.playback && model?.playback.available" type="button" @click="player?.stop()">{{ t('停止', 'Stop') }}</button>
    </div>
    <p role="status">{{ status }}</p>
    <!-- SVG is produced by the shared score renderer from validated catalog examples. -->
    <div v-if="model" class="learning-score" v-html="model.continuousSvg"></div>
    <p v-if="example.expectedDiagnostics.length">{{ example.expectedDiagnostics.map(x => x.code).join(', ') }}</p>
  </section>
</template>
