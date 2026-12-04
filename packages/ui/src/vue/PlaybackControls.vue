<script setup lang="ts">
import type { PlaybackControlState } from './runtime/playback';
import { ref, watch } from 'vue';

const props = defineProps<{ state: PlaybackControlState; labels: Readonly<Record<string, string>> }>();
const emit = defineEmits<{
  action: [command: 'playback.play' | 'playback.pause' | 'playback.stop'];
  seek: [seconds: number];
}>();
const seeking = ref(false);
const seekValue = ref(props.state.position);
watch(() => props.state.position, value => { if (!seeking.value) seekValue.value = value; });
function formatPlaybackTime(value: number): string {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
</script>

<template>
  <div class="toolbar-transport" role="group" :aria-label="state.label" :data-playback-transport="state.transport" :data-playback-available="String(state.available)" :data-playback-locked="String(state.locked === true)" :data-playback-busy="String(state.busy === true)" :data-counting-in="String(state.countingIn)">
    <button class="playback-control-btn" id="btn-play" type="button" :title="state.transport === 'paused' ? (labels.resume ?? labels.play) : labels.play" :aria-label="state.transport === 'paused' ? (labels.resume ?? labels.play) : labels.play" :disabled="!state.available || state.busy || state.locked || state.transport === 'playing' || state.transport === 'counting-in'" @click="emit('action', 'playback.play')"><span class="transport-glyph" aria-hidden="true">▶</span></button>
    <button class="playback-control-btn" id="btn-pause" type="button" :title="labels.pause" :aria-label="labels.pause" :disabled="(state.transport !== 'playing' && state.transport !== 'counting-in') || state.busy || state.locked" @click="emit('action', 'playback.pause')"><span aria-hidden="true">Ⅱ</span></button>
    <button class="playback-control-btn" id="btn-stop" type="button" :title="labels.stop" :aria-label="labels.stop" :disabled="state.transport === 'stopped' && !state.busy" @click="emit('action', 'playback.stop')"><span aria-hidden="true">■</span></button>
    <input class="playback-seek" id="playback-seek" type="range" min="0" :max="state.duration" step="0.01" :value="seeking ? seekValue : state.position" :aria-label="labels.seek" :disabled="!state.available || state.busy || state.locked" @pointerdown="seeking = true" @keydown="seeking = true" @input="seekValue = Number(($event.target as HTMLInputElement).value) || 0" @change="emit('seek', seekValue); seeking = false">
    <span class="playback-time" id="playback-time" :aria-label="labels.playbackTime">{{ formatPlaybackTime(seeking ? seekValue : state.position) }} / {{ formatPlaybackTime(state.duration) }}</span>
  </div>
</template>
