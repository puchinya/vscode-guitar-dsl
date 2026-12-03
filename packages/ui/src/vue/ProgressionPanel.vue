<script setup lang="ts">
import type { InspectorContextSnapshot } from './model/protocol';

defineProps<{
  model: Extract<InspectorContextSnapshot, { kind: 'progression' }>;
  labels: Readonly<Record<string, string>>;
  active: boolean;
}>();
const emit = defineEmits<{ action: [command: string, payload?: Record<string, unknown>] }>();
</script>

<template>
  <section id="progression-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-progression" :hidden="!active">
    <h2 id="progression-heading">{{ labels.progressionTitle ?? model.status }}</h2>
    <p id="progression-description" class="description">{{ model.description }}</p>
    <fieldset>
      <legend id="bars-legend">{{ labels.lengthPrompt ?? labels.bars ?? 'Measures' }}</legend>
      <div class="choice-row" id="bars-options">
        <button v-for="[bars, key] in [[4, 'lengthFour'], [8, 'lengthEight'], [16, 'lengthSixteen']] as const" :key="bars" type="button" :aria-pressed="model.bars === bars" :disabled="model.busy" @click="emit('action', 'progression.bars', { value: bars })">{{ labels[key] ?? bars }}</button>
      </div>
    </fieldset>
    <fieldset>
      <legend id="operation-legend">{{ labels.operation ?? 'Operation' }}</legend>
      <div class="choice-row" id="operation-options">
        <button v-for="operation in ['replace', 'append'] as const" :key="operation" type="button" :aria-pressed="model.operation === operation" :disabled="model.busy" @click="emit('action', 'progression.operation', { value: operation })">{{ labels[operation] ?? operation }}</button>
      </div>
    </fieldset>
    <h2 id="candidate-heading">{{ labels.candidates ?? 'Candidates' }}</h2>
    <p id="progression-repeat-notice" class="description repeat-notice" :hidden="model.bars <= 4">{{ labels.repeatNotice ?? '' }}</p>
    <ul id="candidate-list" class="candidate-list">
      <li v-for="candidate in model.candidates" :key="candidate.id">
        <button type="button" data-inspector-control="candidate" :data-inspector-key="candidate.id" :aria-pressed="model.selectedCandidateId === candidate.id" :disabled="model.busy" @click="emit('action', 'progression.select', { id: candidate.id })">
          <span class="candidate-chords">{{ candidate.label }}</span><span v-if="candidate.detail" class="candidate-rationale">{{ candidate.detail }}</span>
        </button>
      </li>
    </ul>
    <p id="progression-error" class="error" role="alert" :hidden="!model.error">{{ model.error }}</p>
    <div class="toolbar">
      <button id="progression-play" type="button" data-inspector-control="play" data-inspector-key="play" :disabled="!model.selectedCandidateId || model.busy" @click="emit('action', 'progression.play')">{{ labels.audition ?? labels.play ?? 'Audition' }}</button>
      <button id="progression-stop" type="button" data-inspector-control="stop" data-inspector-key="stop" :disabled="!model.busy" @click="emit('action', 'progression.stop')">{{ labels.stop ?? 'Stop' }}</button>
      <label class="mode-control"><span id="audition-mode-label">{{ labels.auditionMode ?? 'Audition mode' }}</span>
        <select id="progression-audition-mode" :value="model.auditionMode ?? 'chord'" :disabled="model.busy" @change="emit('action', 'progression.auditionMode', { value: ($event.target as HTMLSelectElement).value })">
          <option v-for="[mode, key] in [['chord', 'chord'], ['bars', 'barsLabel'], ['melody', 'melody'], ['song', 'song']] as const" :key="mode" :value="mode">{{ labels[key] ?? mode }}</option>
        </select>
      </label>
      <div class="side-group" role="group" :aria-label="labels.progressionTitle ?? model.status">
        <button id="progression-side-a" type="button" :aria-pressed="model.side === 'A'" :disabled="model.busy" @click="emit('action', 'progression.side', { value: 'A' })">{{ labels.sideA ?? 'A' }}</button>
        <button id="progression-side-b" type="button" :aria-pressed="model.side === 'B'" :disabled="model.busy" @click="emit('action', 'progression.side', { value: 'B' })">{{ labels.sideB ?? 'B' }}</button>
      </div>
      <label class="speed-control"><span id="speed-label">{{ labels.speed ?? 'Speed' }}</span>
        <select id="progression-speed" :value="model.speed ?? 100" :disabled="model.busy" @change="emit('action', 'progression.speed', { value: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="speed in [50, 75, 100, 125, 150]" :key="speed" :value="speed">{{ speed }}%</option>
        </select>
      </label>
    </div>
    <p id="progression-audio-status" class="description" role="status" aria-live="polite">{{ model.audioStatus ?? '' }}</p>
    <div class="actions">
      <button id="progression-apply" type="button" :disabled="!model.selectedCandidateId || model.busy" @click="emit('action', 'progression.apply')">{{ labels.applyCandidate ?? labels.apply ?? 'Apply' }}</button>
      <button id="progression-cancel" type="button" @click="emit('action', 'progression.cancel')">{{ labels.closeProgression ?? labels.cancel ?? 'Close' }}</button>
    </div>
  </section>
</template>
