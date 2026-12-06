<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { computePracticeGuideLayout, renderPracticeGuideOccurrenceSvg, updatePracticeGuideOccurrencePlayback } from './practiceGuideLayout';

interface CompactOccurrence {
  readonly occurrenceIndex: number;
  readonly measureIndex: number;
  readonly lyricVerse: number;
  readonly measureBeats: number;
  readonly startSeconds: number;
  readonly durationSeconds: number;
  readonly tempoBpm?: number;
  readonly svg: string;
}
interface BankLayer {
  readonly id: number;
  readonly items: readonly CompactOccurrence[];
  readonly outgoing: boolean;
  readonly opacity: number;
  readonly transitionDuration: number;
}
type BankId = 'left' | 'right';
interface GuideProjection {
  readonly pageIndex: number;
  readonly currentBank: 'left' | 'right';
  readonly banks?: { readonly left?: readonly number[]; readonly right?: readonly number[] };
}
const props = defineProps<{
  model: Readonly<Record<string, unknown>>;
  labels: Readonly<Record<string, string>>;
  initialState: { collapsed: boolean; melodyVisible: boolean; diagramsVisible: boolean;
    grid: 'auto' | '4' | '8' | '16'; startOccurrence: number };
  position: number;
  speed: number;
  active: boolean;
  playing: boolean;
  overlayVisible: boolean;
  currentOccurrenceIndex?: number;
  seekRevision: number;
  reprojectionRevision: number;
}>();
const emit = defineEmits<{
  action: [command: string, payload?: Record<string, unknown>];
  stateChange: [state: { collapsed: boolean; melodyVisible: boolean; diagramsVisible: boolean;
    grid: 'auto' | '4' | '8' | '16'; startOccurrence: number }];
}>();

const collapsed = ref(props.initialState.collapsed);
const grid = ref(props.initialState.grid);
const melodyVisible = ref(props.initialState.melodyVisible);
const diagramsVisible = ref(props.initialState.diagramsVisible);
const startOccurrence = ref(Math.max(0, props.initialState.startOccurrence));
const viewportWidth = ref(0);
const panel = ref<HTMLElement>();
const leftLayers = ref<BankLayer[]>([]);
const rightLayers = ref<BankLayer[]>([]);
let resizeObserver: ResizeObserver | undefined;
let layoutFrame = 0;
let bankLayerSequence = 0;
let pageHidden = false;
let instantProjectionPending = false;
let lastProjection: { occurrencePosition: number; pageIndex: number; currentBank: BankId } | undefined;
const fadeFrames: Partial<Record<BankId, number>> = {};
const fadeTimers: Partial<Record<BankId, number>> = {};
const fadeIds: Partial<Record<BankId, number>> = {};
const staticSvgCache = new WeakMap<object, Map<string, string>>();
const occurrences = computed(() => Array.isArray(props.model.compactOccurrences)
  ? props.model.compactOccurrences as readonly CompactOccurrence[] : []);
const projections = computed(() => props.model.compactProjections as Readonly<Record<string, readonly GuideProjection[]>> | undefined);
const automaticGrid = computed(() => Number(props.model.automaticGrid) || 4);
const selectedGrid = computed(() => grid.value === 'auto' ? automaticGrid.value : Number(grid.value));
const compactProjection = computed(() => projections.value?.['4'] ?? []);
const playbackOccurrenceIndex = computed(() => occurrences.value.findIndex(item => item.occurrenceIndex === props.currentOccurrenceIndex));
const currentOccurrence = computed(() => occurrences.value[playbackOccurrenceIndex.value] ?? occurrences.value.at(-1));
const projection = computed(() => {
  const index = Math.max(0, Math.min(compactProjection.value.length - 1,
    props.playing ? playbackOccurrenceIndex.value : startOccurrence.value));
  return compactProjection.value[index];
});
const visibleIndexes = computed(() => {
  if (projection.value?.banks) return {
    left: projection.value.banks.left ?? [], right: projection.value.banks.right ?? []
  };
  return { left: occurrences.value.slice(startOccurrence.value, startOccurrence.value + 2).map(item => item.occurrenceIndex),
    right: occurrences.value.slice(startOccurrence.value + 2, startOccurrence.value + 4).map(item => item.occurrenceIndex) };
});
const occurrenceById = computed(() => new Map(occurrences.value.map(item => [item.occurrenceIndex, item])));
const leftItems = computed(() => visibleIndexes.value.left.flatMap(id => {
  const item = occurrenceById.value.get(id);
  return item ? [item] : [];
}));
const rightItems = computed(() => visibleIndexes.value.right.flatMap(id => {
  const item = occurrenceById.value.get(id);
  return item ? [item] : [];
}));
const start = computed(() => Math.min(occurrences.value.length, startOccurrence.value + 1));
const end = computed(() => Math.min(occurrences.value.length, startOccurrence.value + 4));
const range = computed(() => occurrences.value.length ? `${start.value}–${end.value}/${occurrences.value.length}` : '0/0');
const canBrowse = computed(() => occurrences.value.length > 4 && !props.playing);
const stripWidth = computed(() => Math.max(0, viewportWidth.value - (viewportWidth.value <= 480 ? 0 : viewportWidth.value <= 600 ? 96 : 112)));
const slotWidth = computed(() => stripWidth.value / 4);
const layoutMetrics = computed(() => computePracticeGuideLayout(occurrences.value, slotWidth.value, selectedGrid.value,
  melodyVisible.value, diagramsVisible.value));
const pageWidth = computed(() => slotWidth.value * 4);
const visibleLabel = computed(() => props.labels.guidePlaybackOrder ?? 'Playback order');
const nextChord = computed(() => {
  const measures = Array.isArray(props.model.measures)
    ? props.model.measures as readonly { chords?: readonly { name?: string; svg?: string; beat?: number }[]; beats?: { n?: number; d?: number } | number }[] : [];
  const current = currentOccurrence.value;
  if (!current) return props.model.initialNextChord as { name?: string; svg?: string } | undefined;
  const currentMeasure = measures[current.measureIndex];
  const measureBeats = Math.max(0, Number(currentMeasure?.beats && typeof currentMeasure.beats === 'object'
    ? currentMeasure.beats.n ?? 0 : currentMeasure?.beats ?? 0) / Number(currentMeasure?.beats && typeof currentMeasure.beats === 'object'
    ? currentMeasure.beats.d ?? 1 : 1));
  const currentBeat = current.durationSeconds > 0
    ? Math.max(0, Math.min(measureBeats, (props.position - current.startSeconds) / current.durationSeconds * measureBeats)) : 0;
  const sameMeasure = currentMeasure?.chords?.find(chord => Number(chord.beat) > currentBeat + 0.000001);
  if (sameMeasure) return sameMeasure;
  const index = occurrences.value.findIndex(item => item.occurrenceIndex === current.occurrenceIndex);
  for (let nextIndex = index + 1; nextIndex < occurrences.value.length; nextIndex++) {
    const chord = measures[occurrences.value[nextIndex].measureIndex]?.chords?.[0];
    if (chord) return chord;
  }
  return undefined;
});
const automaticFill = computed(() => grid.value === 'auto' && props.model.automaticFill === true);
const emptyMessage = computed(() => String(props.model.emptyMessage ?? 'No playback data'));
const projJson = computed(() => JSON.stringify(props.model.compactProjections ?? {}));

function label(key: string, fallback: string): string { return String(props.labels[key] ?? fallback); }
function layersFor(bank: BankId): typeof leftLayers {
  return bank === 'left' ? leftLayers : rightLayers;
}
function clearFade(bank: BankId): void {
  if (fadeFrames[bank] !== undefined) window.cancelAnimationFrame(fadeFrames[bank]);
  if (fadeTimers[bank] !== undefined) window.clearTimeout(fadeTimers[bank]);
  delete fadeFrames[bank];
  delete fadeTimers[bank];
  delete fadeIds[bank];
}
function finishFade(bank: BankId, id: number): void {
  if (fadeIds[bank] !== id) return;
  clearFade(bank);
  const layers = layersFor(bank);
  const active = layers.value.find(layer => !layer.outgoing);
  layers.value = active ? [{ ...active, opacity: 1, transitionDuration: 0 }] : [];
}
function onBankTransitionEnd(bank: BankId, event: TransitionEvent): void {
  if (event.target !== event.currentTarget || event.propertyName !== 'opacity') return;
  const incoming = layersFor(bank).value.find(layer => !layer.outgoing);
  if (incoming && incoming.id === fadeIds[bank]) finishFade(bank, incoming.id);
}
function cancelFade(bank: BankId): void {
  clearFade(bank);
  const layers = layersFor(bank);
  const active = layers.value.find(layer => !layer.outgoing);
  layers.value = active ? [{ ...active, opacity: 1, transitionDuration: 0 }] : [];
}
function cancelFades(clearBanks = false): void {
  for (const bank of ['left', 'right'] as const) {
    cancelFade(bank);
    if (clearBanks) layersFor(bank).value = [];
  }
}
function setBank(bank: BankId, items: readonly CompactOccurrence[], animate: boolean, duration: number): void {
  const layers = layersFor(bank);
  const active = layers.value.find(layer => !layer.outgoing);
  const currentIds = items.map(item => item.occurrenceIndex).join(',');
  const activeIds = active?.items.map(item => item.occurrenceIndex).join(',') ?? '';
  if (animate && active && activeIds !== currentIds) {
    cancelFade(bank);
    const outgoing: BankLayer = { ...active, outgoing: true, opacity: 1, transitionDuration: duration };
    const id = ++bankLayerSequence;
    const incoming: BankLayer = { id, items, outgoing: false, opacity: 0, transitionDuration: duration };
    layers.value = [outgoing, incoming];
    fadeIds[bank] = id;
    fadeFrames[bank] = window.requestAnimationFrame(() => {
      delete fadeFrames[bank];
      if (fadeIds[bank] !== id) return;
      layers.value = layers.value.map(layer => ({
        ...layer,
        opacity: layer.id === id ? 1 : 0
      }));
    });
    fadeTimers[bank] = window.setTimeout(() => finishFade(bank, id), duration + 80);
    return;
  }
  if (fadeIds[bank] !== undefined) cancelFade(bank);
  const current = layers.value.find(layer => !layer.outgoing);
  const id = current?.id ?? ++bankLayerSequence;
  layers.value = items.length ? [{ id, items, outgoing: false, opacity: 1, transitionDuration: 0 }] : [];
}
function reconcileBanks(): void {
  if (pageHidden) {
    cancelFades(true);
    lastProjection = undefined;
    instantProjectionPending = false;
    return;
  }
  const frame = projection.value;
  if (!frame || occurrences.value.length === 0) {
    cancelFades(true);
    lastProjection = undefined;
    instantProjectionPending = false;
    return;
  }
  const occurrencePosition = props.playing ? playbackOccurrenceIndex.value : startOccurrence.value;
  const previous = lastProjection;
  const forceInstant = instantProjectionPending;
  const fadeRunning = fadeIds.left !== undefined || fadeIds.right !== undefined;
  if (!forceInstant && fadeRunning && previous && frame.pageIndex === previous.pageIndex && frame.currentBank === previous.currentBank) {
    lastProjection = { occurrencePosition, pageIndex: frame.pageIndex, currentBank: frame.currentBank };
    return;
  }
  const sequentialBoundary = Boolean(props.active && props.playing && previous
    && occurrencePosition === previous.occurrencePosition + 1 && frame.pageIndex === previous.pageIndex + 1);
  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = sequentialBoundary && !reducedMotion && !forceInstant;
  const occurrence = occurrences.value[occurrencePosition];
  const effectiveBpm = Number(occurrence?.tempoBpm) * Math.max(0.25, Math.min(2, props.speed || 1));
  const duration = animate
    ? Number.isFinite(effectiveBpm) && effectiveBpm > 0
      ? Math.max(450, Math.min(900, Math.round(60_000 / effectiveBpm)))
      : 600
    : 0;
  const outgoingBank = animate ? previous?.currentBank : undefined;
  setBank('left', leftItems.value, outgoingBank === 'left', duration);
  setBank('right', rightItems.value, outgoingBank === 'right', duration);
  lastProjection = { occurrencePosition, pageIndex: frame.pageIndex, currentBank: frame.currentBank };
  instantProjectionPending = false;
}
function renderMeasure(item: CompactOccurrence): string {
  const layout = layoutMetrics.value;
  let cache = staticSvgCache.get(layout);
  if (!cache) {
    cache = new Map<string, string>();
    staticSvgCache.set(layout, cache);
  }
  const key = `${item.occurrenceIndex}:${slotWidth.value}`;
  let rendered = cache.get(key);
  if (rendered === undefined) {
    rendered = renderPracticeGuideOccurrenceSvg(layout, item, slotWidth.value, 0, false, false, undefined);
    cache.set(key, rendered);
  }
  return rendered;
}
function updatePlaybackHighlights(): void {
  const root = panel.value;
  if (!root) return;
  for (const card of Array.from(root.querySelectorAll<HTMLElement>('.practice-guide-compact-measure'))) {
    const item = occurrenceById.value.get(Number(card.dataset.guideOccurrenceIndex));
    const svg = card.querySelector<SVGSVGElement>('.practice-guide-compact-svg');
    if (item && svg) updatePracticeGuideOccurrencePlayback(svg, item, selectedGrid.value, props.position, props.active,
      props.overlayVisible, props.currentOccurrenceIndex);
  }
}
function hidePlaybackCursors(): void {
  panel.value?.querySelectorAll<SVGLineElement>('.practice-guide-compact-playhead')
    .forEach(playhead => playhead.setAttribute('hidden', ''));
}
function setGuideState(): void {
  emit('stateChange', { collapsed: collapsed.value, melodyVisible: melodyVisible.value,
    diagramsVisible: diagramsVisible.value, grid: grid.value as 'auto' | '4' | '8' | '16', startOccurrence: startOccurrence.value });
}
function toggleCollapsed(): void { collapsed.value = !collapsed.value; setGuideState(); }
function toggleMelody(): void { melodyVisible.value = !melodyVisible.value; setGuideState(); }
function toggleDiagrams(): void { diagramsVisible.value = !diagramsVisible.value; setGuideState(); }
function maxPairStart(): number { return Math.max(0, Math.floor(Math.max(0, occurrences.value.length - 3) / 2) * 2); }
function previous(): void { startOccurrence.value = Math.max(0, startOccurrence.value - 2); setGuideState(); }
function next(): void { startOccurrence.value = Math.min(maxPairStart(), startOccurrence.value + 2); setGuideState(); }
function changeGrid(value: string): void {
  if (value !== 'auto' && value !== '4' && value !== '8' && value !== '16') return;
  grid.value = value;
  setGuideState();
}
function selectMeasure(item: CompactOccurrence): void {
  emit('action', 'preview.measureSelect', { occurrenceIndex: item.occurrenceIndex,
    measureIndex: item.measureIndex, scoreSeconds: item.startSeconds });
}
watch(() => props.initialState, value => {
  collapsed.value = value.collapsed;
  melodyVisible.value = value.melodyVisible;
  diagramsVisible.value = value.diagramsVisible;
  grid.value = value.grid;
  startOccurrence.value = Math.min(maxPairStart(), Math.max(0, value.startOccurrence));
}, { deep: true });
watch(occurrences, () => { startOccurrence.value = Math.min(maxPairStart(), startOccurrence.value); }, { flush: 'sync' });
function onResize(): void {
  const width = panel.value?.clientWidth || document.documentElement.clientWidth;
  if (width !== viewportWidth.value) {
    const wasSized = viewportWidth.value > 0;
    viewportWidth.value = width;
    if (wasSized) {
      cancelFades();
      void nextTick(reconcileBanks);
    }
  }
  syncPanelGeometry();
}
function syncPanelGeometry(): void {
  const element = panel.value;
  if (!element) return;
  const viewportHeight = Math.max(0, window.innerHeight || 0);
  const reservedScoreHeight = viewportHeight >= 700 ? 160 : Math.max(80, viewportHeight * 0.2);
  const editRow = document.getElementById('preview-edit-row');
  const dockHeight = editRow && !editRow.hidden ? editRow.getBoundingClientRect().height : 0;
  element.style.maxHeight = `${Math.max(42, viewportHeight - 152 - reservedScoreHeight - dockHeight)}px`;
  if (layoutFrame) return;
  layoutFrame = window.requestAnimationFrame(() => {
    layoutFrame = 0;
    const current = panel.value;
    if (!current) return;
    if (collapsed.value || document.body.classList.contains('guide-collapsed')) {
      current.style.height = '42px';
    } else if (!document.body.classList.contains('has-practice-guide')) {
      current.style.height = 'auto';
    } else {
      const layout = current.querySelector<HTMLElement>('.practice-guide-layout');
      const header = current.querySelector<HTMLElement>('.practice-guide-header');
      const nextChordElement = current.querySelector<HTMLElement>('.practice-guide-next-chord');
      const compactGuide = current.querySelector<HTMLElement>('.practice-guide-compact');
      const panelTop = current.getBoundingClientRect().top;
      const layoutScrollTop = Number(layout?.scrollTop) || 0;
      const contentBottoms: number[] = [];
      const measureBottom = (item: HTMLElement | null): void => {
        if (!item) return;
        const rect = item.getBoundingClientRect();
        contentBottoms.push(Math.max(rect.bottom, rect.top + (Number(item.scrollHeight) || 0)) + layoutScrollTop);
      };
      measureBottom(nextChordElement);
      measureBottom(compactGuide);
      const headerHeight = header?.getBoundingClientRect().height ?? 42;
      const borderTop = Number.parseFloat(getComputedStyle(current).borderTopWidth) || 0;
      const headerBottom = header?.getBoundingClientRect().bottom ?? panelTop + headerHeight;
      const contentBottom = Math.max(headerBottom, ...contentBottoms);
      current.style.height = `${Math.max(42, contentBottom - panelTop + borderTop)}px`;
    }
    const guideHeight = document.body.classList.contains('has-practice-guide')
      ? Math.max(0, current.getBoundingClientRect().height) : 0;
    document.body.style.setProperty('--practice-guide-panel-height', `${guideHeight}px`);
  });
}
watch([collapsed, selectedGrid, melodyVisible, diagramsVisible, layoutMetrics], async () => {
  await nextTick();
  syncPanelGeometry();
}, { flush: 'post' });
watch(() => props.model.automaticGrid, () => { if (grid.value === 'auto') setGuideState(); });
watch([projection, playbackOccurrenceIndex, () => props.playing, () => props.active, occurrences, layoutMetrics], () => {
  void nextTick(reconcileBanks);
}, { flush: 'post' });
function reprojectCurrentOccurrence(): void {
  if (playbackOccurrenceIndex.value < 0) return;
  startOccurrence.value = Math.min(maxPairStart(), Math.max(0, Math.floor(playbackOccurrenceIndex.value / 2) * 2));
}
watch([() => props.position, () => props.currentOccurrenceIndex, () => props.playing,
  () => props.overlayVisible, () => props.active], () => {
  if (props.active && props.overlayVisible) reprojectCurrentOccurrence();
});
function requestInstantProjection(reprojectHiddenOverlay = false): void {
  cancelFades();
  instantProjectionPending = true;
  if (props.active && (props.overlayVisible || reprojectHiddenOverlay)) reprojectCurrentOccurrence();
  void nextTick(() => { reconcileBanks(); updatePlaybackHighlights(); });
}
watch(() => props.seekRevision, () => requestInstantProjection(), { flush: 'sync' });
watch(() => props.reprojectionRevision, () => requestInstantProjection(true), { flush: 'sync' });
watch(() => props.position, (value, previous) => {
  if (value < previous - 0.000001) requestInstantProjection();
}, { flush: 'sync' });
watch([() => props.active, () => props.overlayVisible], ([active, overlayVisible]) => {
  if (!active || !overlayVisible) hidePlaybackCursors();
}, { flush: 'sync' });
watch([() => props.position, () => props.active, () => props.overlayVisible, () => props.currentOccurrenceIndex,
  currentOccurrence, selectedGrid, layoutMetrics, leftLayers, rightLayers], async () => {
  await nextTick();
  updatePlaybackHighlights();
}, { flush: 'post' });
onMounted(() => {
  onResize();
  if (typeof ResizeObserver !== 'undefined' && panel.value) {
    let previousWidth = 0;
    resizeObserver = new ResizeObserver(() => {
      const width = panel.value?.clientWidth || 0;
      onResize();
      if (previousWidth > 0 && Math.abs(width - previousWidth) > 1) syncPanelGeometry();
      previousWidth = width;
    });
    resizeObserver.observe(panel.value);
  }
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  void nextTick(() => { reconcileBanks(); updatePlaybackHighlights(); });
});
function onPageHide(): void { pageHidden = true; cancelFades(true); lastProjection = undefined; }
function onPageShow(): void {
  pageHidden = false;
  void nextTick(reconcileBanks);
}
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  window.removeEventListener('resize', onResize);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  cancelFades(true);
  if (layoutFrame) window.cancelAnimationFrame(layoutFrame);
});
</script>

<template>
  <aside ref="panel" class="practice-guide-panel" id="practice-guide-panel" :aria-label="label('guideTitle', 'Practice guide')"
    :data-automatic-grid="automaticGrid" :data-guide-grid="selectedGrid" :data-guide-diagram-size="layoutMetrics.diagramSize"
    :data-guide-lyric-font-size="layoutMetrics.lyricFontSize" :data-guide-slot-width="slotWidth">
    <header class="practice-guide-header">
      <button class="practice-guide-collapse" id="practice-guide-collapse" type="button" :aria-expanded="String(!collapsed)"
        :title="collapsed ? label('guideExpand', 'Expand') : label('guideCollapse', 'Collapse')" @click="toggleCollapsed">{{ collapsed ? '›' : '⌄' }}</button>
      <strong>{{ label('guideTitle', 'Practice guide') }}</strong>
        <span class="practice-guide-auto-fill" id="practice-guide-auto-fill" :hidden="!automaticFill">{{ label('guideAutoFill', 'Auto rhythm') }}</span>
      <div class="practice-guide-controls">
        <label>{{ label('guideGrid', 'Grid') }} <select class="practice-select" id="practice-guide-grid" :value="grid" @change="changeGrid(($event.target as HTMLSelectElement).value)"><option value="auto">{{ label('guideAuto', 'Auto') }} ({{ automaticGrid }})</option><option value="4">{{ label('guideGrid4', '4') }}</option><option value="8">{{ label('guideGrid8', '8') }}</option><option value="16">{{ label('guideGrid16', '16') }}</option></select></label>
        <button class="practice-button practice-guide-compact-page-control" id="practice-guide-compact-previous" type="button" aria-controls="practice-guide-pair-page" :aria-label="label('guidePrevious', 'Previous')" :title="label('guidePrevious', 'Previous')" :disabled="!canBrowse || startOccurrence <= 0" @click="previous">‹</button>
        <span class="practice-guide-compact-range" id="practice-guide-compact-range" aria-live="polite" :aria-label="occurrences.length ? `${visibleLabel} ${start}–${end} / ${occurrences.length}` : `${visibleLabel} 0/0`">{{ range }}</span>
        <button class="practice-button practice-guide-compact-page-control" id="practice-guide-compact-next" type="button" aria-controls="practice-guide-pair-page" :aria-label="label('guideNext', 'Next')" :title="label('guideNext', 'Next')" :disabled="!canBrowse || startOccurrence + 4 >= occurrences.length" @click="next">›</button>
        <button class="practice-button" id="practice-guide-diagrams-toggle" type="button" :aria-pressed="String(diagramsVisible)" @click="toggleDiagrams">{{ label('guideDiagrams', 'Diagrams') }} {{ diagramsVisible ? 'ON' : 'OFF' }}</button>
        <button class="practice-button" id="practice-guide-melody-toggle" type="button" :aria-pressed="String(melodyVisible)" @click="toggleMelody">{{ label('guideMelody', 'Melody') }} {{ melodyVisible ? 'ON' : 'OFF' }}</button>
      </div>
    </header>
    <div class="practice-guide-layout" :class="{ 'is-narrow-compact': viewportWidth <= 480 }">
      <div class="practice-guide-compact" id="practice-guide-compact" :aria-label="label('guideCompact', 'Compact guide')" :data-guide-projections="projJson">
        <div class="practice-guide-pair-page" id="practice-guide-pair-page" data-guide-capacity="4"
          :data-guide-occurrence-index="currentOccurrence?.occurrenceIndex ?? -1" :data-guide-current-bank="projection?.currentBank ?? 'left'"
          :data-guide-projection-index="projection?.pageIndex ?? 0" role="region" tabindex="0" :aria-label="label('guideCompact', 'Compact guide')"
          :style="{ width: `${pageWidth}px`, height: `${layoutMetrics.totalHeight + 12}px` }">
          <div class="practice-guide-scale-holder" id="practice-guide-scale-holder" :style="{ width: `${pageWidth}px`, height: `${layoutMetrics.totalHeight + 12}px` }">
            <div class="practice-guide-scale-layer" id="practice-guide-scale-layer" :style="{ width: `${pageWidth}px`, height: `${layoutMetrics.totalHeight}px` }">
              <div class="practice-guide-page-bank" :class="{ 'is-empty': leftItems.length === 0 }" id="practice-guide-bank-left" data-guide-bank="left" :aria-hidden="String(leftItems.length === 0)" :style="{ left: '0px', top: '0px', width: `${slotWidth * 2}px` }">
                <div v-for="layer in leftLayers" :key="layer.id" class="practice-guide-bank-content" :aria-hidden="String(layer.outgoing)" :inert="layer.outgoing" :style="{ opacity: layer.opacity, transitionDuration: `${layer.transitionDuration}ms`, pointerEvents: layer.outgoing ? 'none' : undefined }" @transitionend="onBankTransitionEnd('left', $event)">
                  <article v-for="item in layer.items" :key="item.occurrenceIndex" class="practice-guide-compact-measure" :class="{ 'is-current': item.occurrenceIndex === currentOccurrence?.occurrenceIndex }" :data-guide-compact-measure="item.measureIndex" :data-guide-occurrence-index="item.occurrenceIndex" :data-guide-measure-beats="item.measureBeats" :data-guide-lyric-verse="item.lyricVerse" :data-guide-measure-index="item.measureIndex" :data-guide-playback-position="item.occurrenceIndex + 1" :aria-label="`${label('practiceMeasure', 'Measure')} ${item.measureIndex + 1}, ${visibleLabel} ${item.occurrenceIndex + 1}`" :style="{ width: `${slotWidth}px`, height: `${layoutMetrics.totalHeight}px`, flexBasis: `${slotWidth}px` }" v-html="renderMeasure(item)" @click="selectMeasure(item)"></article>
                </div>
              </div>
              <div class="practice-guide-page-bank" :class="{ 'is-empty': rightItems.length === 0 }" id="practice-guide-bank-right" data-guide-bank="right" :aria-hidden="String(rightItems.length === 0)" :style="{ left: `${slotWidth * 2}px`, top: '0px', width: `${slotWidth * 2}px` }">
                <div v-for="layer in rightLayers" :key="layer.id" class="practice-guide-bank-content" :aria-hidden="String(layer.outgoing)" :inert="layer.outgoing" :style="{ opacity: layer.opacity, transitionDuration: `${layer.transitionDuration}ms`, pointerEvents: layer.outgoing ? 'none' : undefined }" @transitionend="onBankTransitionEnd('right', $event)">
                  <article v-for="item in layer.items" :key="item.occurrenceIndex" class="practice-guide-compact-measure" :class="{ 'is-current': item.occurrenceIndex === currentOccurrence?.occurrenceIndex }" :data-guide-compact-measure="item.measureIndex" :data-guide-occurrence-index="item.occurrenceIndex" :data-guide-measure-beats="item.measureBeats" :data-guide-lyric-verse="item.lyricVerse" :data-guide-measure-index="item.measureIndex" :data-guide-playback-position="item.occurrenceIndex + 1" :aria-label="`${label('practiceMeasure', 'Measure')} ${item.measureIndex + 1}, ${visibleLabel} ${item.occurrenceIndex + 1}`" :style="{ width: `${slotWidth}px`, height: `${layoutMetrics.totalHeight}px`, flexBasis: `${slotWidth}px` }" v-html="renderMeasure(item)" @click="selectMeasure(item)"></article>
                </div>
              </div>
            </div>
          </div>
        </div>
        <p v-if="occurrences.length === 0" class="practice-guide-empty">{{ emptyMessage }}</p>
      </div>
      <aside class="practice-guide-next-chord" id="practice-guide-next-chord">
        <span class="practice-guide-next-chord-label">{{ label('guideNextChord', 'Next chord') }}</span>
        <strong class="practice-guide-next-chord-name" id="practice-guide-next-chord-name">{{ nextChord?.name ?? '—' }}</strong>
        <div class="practice-guide-next-chord-diagram" id="practice-guide-next-chord-diagram" v-html="nextChord?.svg ?? ''"></div>
      </aside>
    </div>
  </aside>
</template>
