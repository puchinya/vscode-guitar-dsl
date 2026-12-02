<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ChordEditorStateModel, ChordSnapshot, SurfaceAction } from './model/protocol';

type MutableState = {
  name: string;
  label: string;
  frets: Array<number | 'x'>;
  fingers: Array<string | null>;
  barres: Array<{ fret: number; from: number; to: number }>;
  windowBase: number;
};
type BarreStart = { string: number; fret: number } | undefined;

const props = defineProps<{ snapshot: ChordSnapshot }>();
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
const STRINGS = 6;
const WINDOW = 5;
const MAX_BASE = 20;
const LEFT = 44;
const TOP = 36;
const STRING_GAP = 34;
const FRET_GAP = 40;
const GRID_WIDTH = LEFT + (STRINGS - 1) * STRING_GAP + 28;
const GRID_HEIGHT = TOP + WINDOW * FRET_GAP + 12;
const state = ref<MutableState>(copyState(props.snapshot.state));
const tool = ref<'fret' | 'finger' | 'barre'>('fret');
const finger = ref('1');
const barreStart = ref<BarreStart>();
const selectedRoot = ref(props.snapshot.presetRoot ?? props.snapshot.presetRoots[0] ?? 'C');
const selectedSuffix = ref(props.snapshot.presetSuffix ?? '');
const stringIndexes = Array.from({ length: STRINGS }, (_, index) => index);
const windowIndexes = Array.from({ length: WINDOW }, (_, index) => index);
const fingerOptions = ['1', '2', '3', '4', 'T', '-'];
const baseFret = computed(() => state.value.windowBase);
const labels = computed(() => props.snapshot.labels ?? {});
let draftRevision = props.snapshot.draftRevision;
let draftDocumentUri = props.snapshot.identity.documentUri;
let draftSessionGeneration = props.snapshot.identity.sessionGeneration;

watch(() => props.snapshot.revision, () => {
  const identity = props.snapshot.identity;
  const newSession = identity.documentUri !== draftDocumentUri
    || identity.sessionGeneration !== draftSessionGeneration;
  const acceptsDraft = newSession || props.snapshot.draftRevision >= draftRevision;
  if (newSession) {
    draftDocumentUri = identity.documentUri;
    draftSessionGeneration = identity.sessionGeneration;
  }
  if (acceptsDraft) {
    state.value = copyState(props.snapshot.state);
    draftRevision = props.snapshot.draftRevision;
    selectedRoot.value = props.snapshot.presetRoot ?? selectedRoot.value;
    selectedSuffix.value = props.snapshot.presetSuffix ?? selectedSuffix.value;
    barreStart.value = undefined;
  }
});

function copyState(source: ChordEditorStateModel): MutableState {
  return {
    name: source.name,
    label: source.label,
    frets: [...source.frets],
    fingers: [...source.fingers],
    barres: source.barres.map(barre => ({ ...barre })),
    windowBase: source.windowBase
  };
}

function send(command: string, payload?: Record<string, unknown>): void {
  if (command !== 'chord.save' && command !== 'chord.saveAsNew' && command !== 'chord.close') draftRevision++;
  const saveDraft = command === 'chord.save' || command === 'chord.saveAsNew'
    ? { state: copyState(state.value) } : {};
  emit('action', { command, payload: { ...payload, ...saveDraft, draftRevision } });
}

function commit(): void {
  barreStart.value = undefined;
  send('chord.change', { field: 'state', value: copyState(state.value) });
}

function stringX(index: number): number {
  return LEFT + index * STRING_GAP;
}

function underBarre(string: number, fret: number): boolean {
  return state.value.barres.some(barre => barre.fret === fret && string >= barre.from && string <= barre.to);
}

function isUnderBarre(string: number, fret: number): boolean {
  return underBarre(string, fret);
}

function onGridClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof SVGElement)) return;
  const hit = target.closest<SVGElement>('[data-action]');
  if (!hit) return;
  const string = Number(hit.getAttribute('data-s'));
  if (!Number.isInteger(string) || string < 0 || string >= STRINGS) return;

  if (hit.getAttribute('data-action') === 'marker') {
    state.value.frets[string] = state.value.frets[string] === 0 ? 'x' : 0;
    state.value.fingers[string] = null;
    commit();
    return;
  }

  const fret = Number(hit.getAttribute('data-f'));
  if (!Number.isInteger(fret)) return;
  if (tool.value === 'fret') {
    if (state.value.frets[string] === fret) {
      state.value.frets[string] = 0;
      state.value.fingers[string] = null;
    } else {
      state.value.frets[string] = fret;
    }
  } else if (tool.value === 'finger') {
    if (state.value.frets[string] === fret || underBarre(string, fret)) {
      state.value.fingers[string] = finger.value === '-' ? null : finger.value;
    }
  } else {
    const existing = state.value.barres.findIndex(barre => barre.fret === fret && string >= barre.from && string <= barre.to);
    if (existing >= 0) {
      state.value.barres.splice(existing, 1);
      barreStart.value = undefined;
    } else if (barreStart.value && barreStart.value.fret === fret && barreStart.value.string !== string) {
      const from = Math.min(barreStart.value.string, string);
      const to = Math.max(barreStart.value.string, string);
      for (let index = from; index <= to; index++) {
        const current = state.value.frets[index];
        if (current === 'x' || current === 0 || current < fret) state.value.frets[index] = fret;
      }
      state.value.barres.push({ fret, from, to });
      barreStart.value = undefined;
    } else {
      barreStart.value = { string, fret };
      return;
    }
  }
  send('chord.change', { field: 'state', value: copyState(state.value) });
}

function selectTool(value: 'fret' | 'finger' | 'barre'): void {
  tool.value = value;
  barreStart.value = undefined;
}

function selectPresetRoot(root: string): void {
  selectedRoot.value = root;
  requestPresets();
}

function selectPresetQuality(suffix: string): void {
  selectedSuffix.value = suffix;
  requestPresets();
}

function requestPresets(): void {
  state.value.name = selectedRoot.value + selectedSuffix.value;
  send('chord.presets', { root: selectedRoot.value, suffix: selectedSuffix.value });
}

function setBaseFret(raw: string | number): void {
  const next = Math.max(1, Math.min(MAX_BASE, Math.round(Number(raw)) || 1));
  state.value.windowBase = next;
  commit();
}

function choosePreset(item: ChordSnapshot['presetItems'][number]): void {
  state.value = copyState(item.state);
  commit();
}

function chooseCandidate(candidate: string): void {
  state.value.name = candidate;
  commit();
}

function inputName(event: Event): void {
  state.value.name = (event.target as HTMLInputElement).value;
  send('chord.change', { field: 'name', value: state.value.name });
}

function inputLabel(event: Event): void {
  state.value.label = (event.target as HTMLInputElement).value;
  send('chord.change', { field: 'label', value: state.value.label });
}
</script>

<template>
  <div class="layout" :data-session-generation="snapshot.identity.sessionGeneration">
    <section class="presets" :aria-label="labels.presets ?? 'Presets'">
      <h2>{{ labels.presets ?? 'Presets' }}</h2>
      <div class="row"><label>{{ labels.root ?? 'Root' }}</label><div id="preset-roots">
        <button v-for="root in snapshot.presetRoots" :key="root" type="button" class="chip" :class="{ active: root === selectedRoot }" @click="selectPresetRoot(root)">{{ root }}</button>
      </div></div>
      <div class="row"><label>{{ labels.quality ?? 'Quality' }}</label><div id="preset-qualities">
        <button v-for="quality in snapshot.presetQualities" :key="quality.suffix" type="button" class="chip" :class="{ active: quality.suffix === selectedSuffix }" @click="selectPresetQuality(quality.suffix)">{{ quality.label }}</button>
      </div></div>
      <div id="preset-items" class="preset-items">
        <button v-for="(item, index) in snapshot.presetItems" :key="`${item.frets}:${index}`" type="button" class="preset" :title="item.frets" @click="choosePreset(item)" v-html="item.svg"></button>
        <span v-if="snapshot.presetItems.length === 0">{{ labels.noPresets ?? '' }}</span>
      </div>
    </section>

    <section class="editor">
      <h2>{{ labels.title ?? 'Chord diagram' }}</h2>
      <div id="editing">{{ snapshot.editingText }}</div>
      <div class="row">
        <button type="button" class="tool-btn" :class="{ active: tool === 'fret' }" data-tool="fret" @click="selectTool('fret')">{{ labels.toolFret ?? 'Fret' }}</button>
        <button type="button" class="tool-btn" :class="{ active: tool === 'finger' }" data-tool="finger" @click="selectTool('finger')">{{ labels.toolFinger ?? 'Finger' }}</button>
        <button type="button" class="tool-btn" :class="{ active: tool === 'barre' }" data-tool="barre" @click="selectTool('barre')">{{ labels.toolBarre ?? 'Barre' }}</button>
        <button type="button" class="secondary" id="btn-clear" @click="state = { ...state, frets: Array(STRINGS).fill(0), fingers: Array(STRINGS).fill(null), barres: [] }; commit()">{{ labels.clear ?? 'Clear' }}</button>
      </div>
      <div class="row" id="finger-picker" :hidden="tool !== 'finger'">
        <button v-for="value in fingerOptions" :key="value" type="button" class="chip" :class="{ active: finger === value }" :data-finger="value" @click="finger = value">{{ value === '-' ? (labels.fingerNone ?? value) : value }}</button>
      </div>
      <div class="help" id="tool-help">{{ labels[`help_${tool}`] ?? '' }}</div>
      <div class="paper"><svg id="grid" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif" :viewBox="`0 0 ${GRID_WIDTH} ${GRID_HEIGHT}`" :width="GRID_WIDTH" :height="GRID_HEIGHT" @click="onGridClick">
        <g v-for="string in stringIndexes" :key="`marker-${string}`">
          <rect class="hit" :x="stringX(string) - STRING_GAP / 2" y="0" :width="STRING_GAP" :height="TOP - 4" data-action="marker" :data-s="string" />
          <text v-if="state.frets[string] === 'x'" class="marker" :x="stringX(string)" :y="TOP - 12" text-anchor="middle">×</text>
          <circle v-else-if="state.frets[string] === 0" class="open" :cx="stringX(string)" :cy="TOP - 17" r="6" />
        </g>
        <line :class="baseFret === 1 ? 'nut' : 'fret'" :x1="stringX(0)" :y1="TOP" :x2="stringX(STRINGS - 1)" :y2="TOP" />
        <line v-for="index in windowIndexes" :key="`fret-${index}`" class="fret" :x1="stringX(0)" :y1="TOP + (index + 1) * FRET_GAP" :x2="stringX(STRINGS - 1)" :y2="TOP + (index + 1) * FRET_GAP" />
        <text v-for="index in windowIndexes" :key="`fret-no-${index}`" class="fret-no" :x="LEFT - 22" :y="TOP + index * FRET_GAP + FRET_GAP / 2 + 4" text-anchor="end">{{ baseFret + index }}</text>
        <line v-for="string in stringIndexes" :key="`string-${string}`" class="string" :x1="stringX(string)" :y1="TOP" :x2="stringX(string)" :y2="TOP + WINDOW * FRET_GAP" />
        <g v-for="string in stringIndexes" :key="`cells-${string}`">
          <rect v-for="index in windowIndexes" :key="`cell-${string}-${index}`" class="hit cell" :class="{ pending: barreStart?.string === string && barreStart.fret === baseFret + index }" :x="stringX(string) - STRING_GAP / 2" :y="TOP + index * FRET_GAP" :width="STRING_GAP" :height="FRET_GAP" data-action="cell" :data-s="string" :data-f="baseFret + index" />
        </g>
        <rect v-for="(barre, index) in state.barres" :key="`barre-${index}`" class="barre" :x="stringX(barre.from) - 11" :y="TOP + (barre.fret - baseFret) * FRET_GAP + FRET_GAP / 2 - 9" :width="stringX(barre.to) - stringX(barre.from) + 22" height="18" rx="9" v-show="barre.fret >= baseFret && barre.fret < baseFret + WINDOW" />
        <g v-for="string in stringIndexes" :key="`dot-${string}`">
          <template v-if="typeof state.frets[string] === 'number' && state.frets[string] > 0 && state.frets[string] >= baseFret && state.frets[string] < baseFret + WINDOW">
            <circle v-if="!isUnderBarre(string, state.frets[string] as number)" class="dot" :cx="stringX(string)" :cy="TOP + (state.frets[string] - baseFret) * FRET_GAP + FRET_GAP / 2" r="11" />
            <text v-if="state.fingers[string]" class="finger" :x="stringX(string)" :y="TOP + (state.frets[string] - baseFret) * FRET_GAP + FRET_GAP / 2 + 4.5" text-anchor="middle">{{ state.fingers[string] }}</text>
          </template>
        </g>
      </svg></div>
      <div class="row" style="margin-top:8px">
        <label for="base-fret">{{ labels.baseFret ?? 'Base fret' }}</label>
        <button type="button" class="chip" id="base-down" aria-label="-1" @click="setBaseFret(baseFret - 1)">−</button>
        <input id="base-fret" type="number" min="1" max="20" :value="baseFret" @change="setBaseFret(($event.target as HTMLInputElement).value)">
        <button type="button" class="chip" id="base-up" aria-label="+1" @click="setBaseFret(baseFret + 1)">+</button>
      </div>
    </section>

    <section class="side">
      <h2>{{ labels.name ?? 'Chord name' }}</h2>
      <div class="row"><label for="chord-name">{{ labels.name ?? 'Chord name' }}</label><input type="text" id="chord-name" size="10" spellcheck="false" :value="state.name" @input="inputName"></div>
      <div class="row"><label for="chord-label">{{ labels.label ?? 'Label' }}</label><input type="text" id="chord-label" size="10" spellcheck="false" :placeholder="labels.labelPlaceholder ?? ''" :value="state.label" @input="inputLabel"></div>
      <div class="row"><label>{{ labels.detected ?? 'Detected' }}</label><div id="candidates">
        <button v-for="candidate in snapshot.candidates" :key="candidate" type="button" class="chip" :class="{ active: candidate === state.name }" @click="chooseCandidate(candidate)">{{ candidate }}</button>
        <span v-if="snapshot.candidates.length === 0">—</span>
      </div></div>
      <h2>{{ labels.preview ?? 'Preview' }}</h2>
      <div class="paper" id="preview" v-html="snapshot.previewSvg"></div>
      <h2>{{ labels.dslLine ?? 'DSL' }}</h2>
      <code id="dsl-line">{{ snapshot.chordLine }}</code>
      <div id="error" role="alert">{{ snapshot.status?.error ? snapshot.status.text : '' }}</div>
      <div class="actions">
        <button class="primary" id="btn-save" :disabled="Boolean(snapshot.status?.error && !snapshot.chordLine)" @click="send('chord.save')">{{ labels.save ?? 'Save' }}</button>
        <button class="secondary" id="btn-save-new" :disabled="Boolean(snapshot.status?.error && !snapshot.chordLine)" @click="send('chord.saveAsNew')">{{ labels.saveAsNew ?? 'Save as new' }}</button>
        <button class="secondary" id="btn-close" @click="send('chord.close')">{{ labels.close ?? 'Close' }}</button>
      </div>
      <div id="status" class="status" :class="{ error: snapshot.status?.error }" role="status">{{ snapshot.status?.text ?? '' }}</div>
    </section>
  </div>
</template>
