<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { InspectorContextSnapshot } from './model/protocol';

const props = defineProps<{
  model?: Extract<InspectorContextSnapshot, { kind: 'analysis' }>;
  labels: Readonly<Record<string, string>>;
  active: boolean;
}>();
const emit = defineEmits<{ 'open-transform': [] }>();
const open = reactive<Record<string, boolean>>({ metrics: true, playability: true, frequency: true, sections: true });
const groups = computed(() => new Map((props.model?.groups ?? []).map(group => [group.id, group])));
const metricGroup = computed(() => groups.value.get('metrics'));
const playabilityGroup = computed(() => groups.value.get('playability'));
const frequencyGroup = computed(() => groups.value.get('frequency'));
const sectionGroup = computed(() => groups.value.get('sections'));
const maxFrequency = computed(() => Math.max(1, ...(frequencyGroup.value?.frequencies ?? []).map(item => item.count)));
function label(id: string): string { return props.labels[id] ?? id; }
function toggle(id: string): void { open[id] = !open[id]; }
function range(start: number, end: number): string { return start === end ? String(start) : `${start}–${end}`; }
</script>

<template>
  <div id="analysis-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-analysis" :hidden="!active" class="analysis-panel">
    <section class="analysis-group">
      <button type="button" class="analysis-group-heading" :aria-expanded="open.metrics" @click="toggle('metrics')"><span class="disclosure" :class="open.metrics ? 'expanded' : ''" aria-hidden="true">›</span>{{ label('analysisStatistics') }}</button>
      <dl v-if="open.metrics" class="analysis-metrics">
        <div v-for="metric in metricGroup?.metrics ?? []" :key="metric.id" :title="metric.reason"><dt>{{ metric.label }}</dt><dd>{{ metric.value }}</dd></div>
      </dl>
    </section>
    <section class="analysis-group">
      <button type="button" class="analysis-group-heading" :aria-expanded="open.playability" @click="toggle('playability')"><span class="disclosure" :class="open.playability ? 'expanded' : ''" aria-hidden="true">›</span>{{ label('analysisPlayability') }}</button>
      <div v-if="open.playability" class="analysis-playability">
        <template v-if="playabilityGroup?.playability">
          <div class="analysis-playability-value"><strong>{{ playabilityGroup.playability.score }}</strong><span>/ 100</span><b>{{ label(`playability.${playabilityGroup.playability.level}`) }}</b></div>
          <div class="analysis-score-track" role="progressbar" :aria-label="label('analysisPlayability')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="playabilityGroup.playability.score"><span :style="{ width: `${playabilityGroup.playability.score}%` }"></span></div>
          <div class="analysis-recommended" v-if="playabilityGroup.playability.recommendedCapo !== undefined"><span>{{ label('analysisRecommendedCapo') }}</span><strong>{{ playabilityGroup.playability.recommendedCapo }}</strong></div>
          <button type="button" class="analysis-link" @click="emit('open-transform')">{{ label('analysisOpenTransform') }} ›</button>
        </template>
        <p v-else class="analysis-unavailable" :title="playabilityGroup?.reason">— · {{ playabilityGroup?.reason ?? label('analysisUnavailable') }}</p>
      </div>
    </section>
    <section class="analysis-group">
      <button type="button" class="analysis-group-heading" :aria-expanded="open.frequency" @click="toggle('frequency')"><span class="disclosure" :class="open.frequency ? 'expanded' : ''" aria-hidden="true">›</span>{{ label('analysisChordFrequency') }}</button>
      <div v-if="open.frequency" class="analysis-frequency-list">
        <p v-if="!(frequencyGroup?.frequencies?.length)" class="analysis-unavailable">— · {{ label('analysisNoChords') }}</p>
        <div v-for="item in frequencyGroup?.frequencies ?? []" :key="item.key" class="analysis-frequency-row">
          <span class="analysis-chord-name">{{ item.name }}</span><span class="analysis-frequency-track"><span :style="{ width: `${item.count / maxFrequency * 100}%` }"></span></span><strong>{{ item.count }}</strong>
        </div>
      </div>
    </section>
    <section class="analysis-group">
      <button type="button" class="analysis-group-heading" :aria-expanded="open.sections" @click="toggle('sections')"><span class="disclosure" :class="open.sections ? 'expanded' : ''" aria-hidden="true">›</span>{{ label('analysisSongStructure') }}</button>
      <ol v-if="open.sections" class="analysis-section-list">
        <li v-for="(section, index) in sectionGroup?.sections ?? []" :key="`${section.name}:${section.startMeasure}:${index}`"><span>{{ section.name }}</span><strong>{{ range(section.startMeasure, section.endMeasure) }}</strong></li>
        <li v-if="!(sectionGroup?.sections?.length)" class="analysis-unavailable">— · {{ label('analysisNoSections') }}</li>
      </ol>
    </section>
  </div>
</template>
