<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { InspectorContextSnapshot, PreviewSnapshot, SurfaceAction } from './model/protocol';

const props = defineProps<{
  snapshot?: PreviewSnapshot;
  model?: Extract<InspectorContextSnapshot, { kind: 'settings' }>;
  labels?: Readonly<Record<string, string>>;
  active?: boolean;
}>();
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
const sectionField = computed(() => props.model?.sections.flatMap(section => section.fields).find(field => field.id === 'section'));
const activeSection = computed(() => String(sectionField.value?.value ?? 'capo'));
const details = computed(() => props.model?.details ?? {});
const candidates = computed(() => Array.isArray(details.value.candidates) ? details.value.candidates as Array<Record<string, unknown>> : []);
const mappingRows = computed(() => Array.isArray(details.value.mapping) ? details.value.mapping as Array<unknown> : []);
const previewCapoCandidates = computed(() => Array.isArray(props.snapshot?.capo?.candidates) ? props.snapshot.capo.candidates as Array<Record<string, unknown>> : []);
const beginner = computed(() => props.snapshot?.beginner ?? {});
const capo = computed(() => props.snapshot?.capo ?? {});
const hasDetails = computed(() => Boolean((beginner.value.active === true && Array.isArray(beginner.value.substitutions) && beginner.value.substitutions.length)
  || capo.value.warning));
const inlinePanel = ref(false);
const panelHidden = ref(true);
const detailsOpen = ref(false);
const capoOptionDetailsVisible = ref(false);
const emitAction = (command: string, payload?: Record<string, unknown>) => emit('action', { command, payload });
const change = (command: string, value: string) => emitAction(command, { value });
function selectSettingSection(value: string): void { emitAction('settings.section', { value }); }
function candidateLabel(candidate: Record<string, unknown>): string {
  const label = [String(candidate.capo)];
  if (candidate.capo === details.value.sourceCapo) label.push(props.labels?.settingsCurrent ?? 'Current');
  if (candidate.recommended) label.push(`★ ${props.labels?.settingsRecommended ?? 'Recommended'}`);
  label.push(candidate.score === undefined ? '—' : String(candidate.score));
  if (candidate.levelLabel) label.push(String(candidate.levelLabel));
  label.push(candidate.supported ? (props.labels?.settingsSupported ?? 'Supported') : (props.labels?.settingsUnsupported ?? 'Unsupported'));
  return label.join(' · ');
}
function isSelectedCandidate(candidate: Record<string, unknown>): boolean {
  const selected = activeSection.value === 'capo' ? details.value.selectedCapo : details.value.targetCapo;
  return Number(candidate.capo) === Number(selected);
}
function capoOptionLabel(candidate: Record<string, unknown>, detailsVisible = capoOptionDetailsVisible.value): string {
  if (!detailsVisible) return String(candidate.capo);
  if (candidate.score === undefined || !candidate.level) {
    return `${candidate.capo} · ${props.snapshot?.labels.unavailable ?? 'Not available'}`;
  }
  const recommendation = candidate.recommended ? ` · ★ ${props.snapshot?.labels.recommended ?? 'Recommended'}` : '';
  return `${candidate.capo} · ${candidate.score}/100 · ${playabilityLevel(candidate.level)}${recommendation}`;
}
function setCapoOptionDetailsVisible(visible: boolean): void {
  capoOptionDetailsVisible.value = visible;
}
function onCapoOptionsKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' || event.key === 'Tab') setCapoOptionDetailsVisible(false);
  else if (event.key === ' ') setCapoOptionDetailsVisible(true);
  else if (event.key === 'Enter' && !event.repeat) setCapoOptionDetailsVisible(!capoOptionDetailsVisible.value);
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setCapoOptionDetailsVisible(true);
}
function onCapoSelectionChange(event: Event): void {
  setCapoOptionDetailsVisible(false);
  emitAction('preview.capo', { value: Number((event.target as HTMLSelectElement).value) });
}
function onCapoOptionPointerDown(event: PointerEvent): void {
  if (event.target !== document.getElementById('preview-capo-select')) setCapoOptionDetailsVisible(false);
}
function detailValue(key: string): string {
  const value = details.value[key];
  return value === undefined || value === null || value === '' ? '—' : String(value);
}
function playabilityValue(key: string): string {
  const value = details.value[key];
  if (!value || typeof value !== 'object') return '—';
  const item = value as Record<string, unknown>;
  return `${String(item.levelLabel ?? '')} ${String(item.score ?? '')}/100`.trim();
}
function factValue(value: unknown): string {
  return value === undefined || value === null || value === '' ? '—' : String(value);
}
function sendSetting(field: string, value: string | number | boolean): void {
  if (field === 'capo' && activeSection.value === 'transpose') {
    emitAction('settings.capoMode', { value: details.value.capoMode, capo: Number(value) });
  } else if (field === 'capoMode') {
    emitAction('settings.capoMode', { value, capo: Number(details.value.explicitCapo ?? 0) });
  } else {
    change(field === 'targetKey' ? 'settings.semitones' : `settings.${field}`, String(value));
  }
}
function chooseCandidate(candidate: Record<string, unknown>): void {
  emitAction(activeSection.value === 'capo' ? 'settings.capo' : 'settings.beginnerCapo', {
    value: Number(candidate.capo)
  });
}
function rowValue(row: unknown, key: string, index: number): string {
  if (Array.isArray(row)) return String(row[index] ?? '');
  return row && typeof row === 'object' ? String((row as Record<string, unknown>)[key] ?? '') : '';
}
function syncLayout(): void {
  const nextInline = window.innerWidth >= 840;
  if (inlinePanel.value !== nextInline && detailsOpen.value) detailsOpen.value = false;
  inlinePanel.value = nextInline;
  panelHidden.value = nextInline ? false : true;
}
function togglePanel(event: MouseEvent, details = false): void {
  const button = event.currentTarget as HTMLButtonElement;
  const panel = document.getElementById('temporary-score-settings-panel');
  const isOpen = details ? detailsOpen.value : !panelHidden.value && !detailsOpen.value;
  if (isOpen) {
    detailsOpen.value = false;
    if (!inlinePanel.value) panelHidden.value = true;
    button.setAttribute('aria-expanded', 'false');
    if (panel) {
      panel.hidden = !inlinePanel.value;
      panel.dataset.detailsOpen = 'false';
      panel.setAttribute('aria-label', props.snapshot?.labels.moreSettings ?? props.labels?.moreSettings ?? 'More settings');
    }
    return;
  }
  detailsOpen.value = details;
  panelHidden.value = false;
  button.setAttribute('aria-expanded', 'true');
  if (panel) {
    panel.hidden = false;
    panel.dataset.detailsOpen = String(details);
    panel.setAttribute('aria-label', details
      ? props.snapshot?.labels.previewDetails ?? props.labels?.previewDetails ?? 'Preview details'
      : props.snapshot?.labels.moreSettings ?? props.labels?.moreSettings ?? 'More settings');
  }
  document.getElementById(details ? 'temporary-score-settings-toggle' : 'score-settings-details-toggle')
    ?.setAttribute('aria-expanded', 'false');
  requestAnimationFrame(() => {
    if (!panel || panelHidden.value || inlinePanel.value && !detailsOpen.value) return;
    const trigger = button.getBoundingClientRect();
    const width = Math.min(360, Math.max(0, window.innerWidth - 16));
    const panelHeight = Math.min(panel.scrollHeight, Math.max(0, window.innerHeight - 64));
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, trigger.right - width))}px`;
    panel.style.top = `${Math.max(56, Math.min(trigger.bottom + 4, window.innerHeight - panelHeight - 8))}px`;
  });
}
function onDisclosureTriggerKeydown(event: KeyboardEvent): void {
  if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  (event.currentTarget as HTMLButtonElement).click();
}
function closeDetails(): void {
  detailsOpen.value = false;
  document.getElementById('score-settings-details-toggle')?.focus();
}
function onDisclosureKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  const panel = document.getElementById('temporary-score-settings-panel');
  const more = document.getElementById('temporary-score-settings-toggle');
  const details = document.getElementById('score-settings-details-toggle');
  const active = document.activeElement;
  if (!panel || !more || panelHidden.value && !detailsOpen.value
    || !panel.contains(active) && active !== more && active !== details) return;
  const closingDetails = detailsOpen.value;
  event.preventDefault();
  event.stopPropagation();
  detailsOpen.value = false;
  panelHidden.value = closingDetails ? false : true;
  panel.hidden = !closingDetails;
  panel.dataset.detailsOpen = 'false';
  panel.setAttribute('aria-label', props.snapshot?.labels.moreSettings ?? props.labels?.moreSettings ?? 'More settings');
  more.setAttribute('aria-expanded', 'false');
  details?.setAttribute('aria-expanded', 'false');
  (closingDetails ? details : more)?.focus();
}
function playabilityLevel(level: unknown): string {
  return props.snapshot?.labels?.[`playability${String(level).replace(/^./u, value => value.toUpperCase())}`] ?? String(level ?? '');
}
watch(() => [props.snapshot?.identity.documentUri ?? '', props.snapshot?.identity.documentVersion ?? -1, props.snapshot?.mode ?? ''] as const,
  ([uri, version, mode], [previousUri, previousVersion, previousMode]) => {
    if (uri === previousUri && version === previousVersion && mode === previousMode) return;
    setCapoOptionDetailsVisible(false);
  }, { flush: 'sync' });
onMounted(() => {
  syncLayout();
  window.addEventListener('resize', syncLayout);
  window.addEventListener('keydown', onDisclosureKeydown);
  document.addEventListener('pointerdown', onCapoOptionPointerDown, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', syncLayout);
  window.removeEventListener('keydown', onDisclosureKeydown);
  document.removeEventListener('pointerdown', onCapoOptionPointerDown, true);
});
</script>

<template>
  <div v-if="snapshot" id="score-settings-row" class="score-settings-row" role="group" :aria-label="snapshot.labels.settings">
    <div class="score-settings-primary">
      <label class="score-settings-capo" for="preview-capo-select"><span class="score-settings-label">{{ snapshot.labels.capo }}</span>
        <select id="preview-capo-select" class="score-settings-select" :aria-label="snapshot.labels.capo" :title="snapshot.labels.capoTitle" :value="String(capo.targetCapo ?? '')" :disabled="capo.sourceCapo === null || capo.sourceCapo === undefined || beginner.active === true && beginner.autoCapo === true" @mousedown="setCapoOptionDetailsVisible(true)" @keydown.capture="onCapoOptionsKeydown" @blur="setCapoOptionDetailsVisible(false)" @change="onCapoSelectionChange">
          <option v-if="!previewCapoCandidates.length" value="" disabled>{{ snapshot.labels.unavailable }}</option>
          <option v-for="item in previewCapoCandidates" :key="String(item.capo)" :value="String(item.capo)" :disabled="item.supported !== true" :data-closed-label="String(item.capo)" :data-open-label="capoOptionLabel(item, true)">{{ capoOptionLabel(item) }}</option>
        </select>
      </label>
      <div id="preview-playability" class="score-settings-playability" :data-level="(capo.currentPlayability as Record<string, unknown> | undefined)?.level ?? 'unavailable'" role="status" aria-live="polite" :aria-label="`${snapshot.labels.playability} ${(capo.currentPlayability as Record<string, unknown> | undefined)?.level ? playabilityLevel((capo.currentPlayability as Record<string, unknown>).level) : snapshot.labels.unavailable}`">
        <span class="score-settings-label">{{ snapshot.labels.playability }}</span>
        <span v-if="capo.currentPlayability" class="score-settings-playability-value"><span>{{ (capo.currentPlayability as Record<string, unknown>).score }}/100</span><span class="score-settings-playability-separator"> · </span><span>{{ playabilityLevel((capo.currentPlayability as Record<string, unknown>).level) }}</span></span>
        <span v-else class="score-settings-playability-value">{{ snapshot.labels.unavailable }}</span>
      </div>
      <label class="score-settings-beginner" :title="snapshot.labels.beginnerTitle"><input id="toggle-preview-beginner" type="checkbox" :checked="beginner.active === true" @change="emitAction('preview.beginner', { value: ($event.target as HTMLInputElement).checked })"><span>{{ snapshot.labels.beginnerShort }}</span><span>{{ beginner.active === true ? snapshot.labels.beginnerOn : snapshot.labels.beginnerOff }}</span></label>
    </div>
    <div class="score-settings-overflow">
      <button class="toolbar-action score-settings-overflow-toggle" id="temporary-score-settings-toggle" type="button" aria-expanded="false" aria-controls="temporary-score-settings-panel" :aria-label="snapshot.labels.moreSettings" :title="snapshot.labels.moreSettings" @click="togglePanel($event)" @keydown="onDisclosureTriggerKeydown">⋯ <span>{{ snapshot.labels.moreSettings }}</span></button>
      <button class="toolbar-action score-settings-details-toggle" id="score-settings-details-toggle" type="button" aria-expanded="false" aria-controls="temporary-score-settings-panel" :aria-label="snapshot.labels.previewDetails" :title="snapshot.labels.previewDetails" :data-has-details="String(hasDetails)" :hidden="!inlinePanel || !hasDetails" @click="togglePanel($event, true)" @keydown="onDisclosureTriggerKeydown">{{ capo.warning ? '⚠' : 'ⓘ' }}</button>
      <div class="toolbar-disclosure-panel temporary-score-settings-panel" id="temporary-score-settings-panel" role="group" :aria-label="detailsOpen ? snapshot.labels.previewDetails : snapshot.labels.moreSettings" :data-group-label="snapshot.labels.moreSettings" :data-details-label="snapshot.labels.previewDetails" :data-inline="String(inlinePanel)" :data-details-open="String(detailsOpen)" :hidden="panelHidden">
        <button class="toolbar-action score-settings-details-close" id="close-score-settings-details" type="button" :aria-label="snapshot.labels.closePreviewDetails" :title="snapshot.labels.closePreviewDetails" :hidden="!detailsOpen" @click="closeDetails">×</button>
        <div class="toolbar-panel-section" data-settings-section="beginner">
          <label class="toolbar-panel-field" for="select-preview-barre-policy"><span>{{ snapshot.labels.barreChords }}</span><select id="select-preview-barre-policy" class="score-settings-select" :title="snapshot.labels.barreTitle" :value="String(beginner.barrePolicy ?? 'forbid')" :disabled="beginner.active !== true" @change="emitAction('preview.barrePolicy', { value: ($event.target as HTMLSelectElement).value })"><option value="forbid">{{ snapshot.labels.barreForbid }}</option><option value="allow">{{ snapshot.labels.barreAllow }}</option></select></label>
          <label class="toolbar-panel-field" for="select-preview-beginner-capo-mode"><span>{{ snapshot.labels.capoMode }}</span><select id="select-preview-beginner-capo-mode" class="score-settings-select" :value="beginner.autoCapo === true ? 'auto' : 'fixed'" :disabled="beginner.active !== true" @change="emitAction('preview.beginnerCapoMode', { value: ($event.target as HTMLSelectElement).value, capo: capo.targetCapo })"><option value="auto">{{ snapshot.labels.capoAuto }}</option><option value="fixed">{{ snapshot.labels.capoFixed }}</option></select></label>
        </div>
        <div v-if="beginner.active === true && Array.isArray(beginner.substitutions) && beginner.substitutions.length" class="toolbar-panel-section"><span class="toolbar-panel-label">{{ snapshot.labels.beginnerSubstitutions }}</span><ul class="settings-substitutions"><li v-for="([from, to], index) in beginner.substitutions as [string, string][]" :key="index">{{ from }} → {{ to }}</li></ul></div>
        <div v-if="capo.warning" class="toolbar-panel-section"><p class="settings-warning" role="status">{{ capo.warning }}</p></div>
        <div class="toolbar-panel-section"><button class="toolbar-action" id="open-score-settings-capo-from-preview" type="button" :aria-label="snapshot.labels.openCapoSettings" :title="snapshot.labels.openCapoSettings" @click="emitAction('preview.openSettings', { section: 'capo' })">↗ {{ snapshot.labels.capo }}</button><button class="toolbar-action" id="open-score-settings-beginner-from-preview" type="button" :aria-label="snapshot.labels.openBeginnerSettings" :title="snapshot.labels.openBeginnerSettings" @click="emitAction('preview.openSettings', { section: 'beginner' })">↗ {{ snapshot.labels.beginnerShort }}</button></div>
      </div>
    </div>
  </div>
  <section v-else-if="model" id="settings-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-settings" :hidden="active === false">
    <h2 id="settings-heading" tabindex="-1">{{ model.status }}</h2>
    <nav id="settings-tabs" class="settings-tabs" role="tablist" :aria-label="model.status">
      <button v-for="option in sectionField?.options ?? []" :key="option.value" type="button" class="settings-tab" role="tab"
        :data-inspector-control="'section'" :data-inspector-key="option.value" :aria-selected="activeSection === option.value"
        @click="selectSettingSection(option.value)">{{ option.label }}</button>
    </nav>
    <div id="settings-content">
      <section v-for="section in model.sections" :key="section.id" :data-settings-group="section.id">
        <h3 v-if="section.id === 'paper'">{{ section.label }}</h3>
        <div class="settings-control-grid">
          <template v-for="field in section.fields" :key="field.id">
            <label v-if="field.id !== 'section' && (field.id !== 'capo' || activeSection === 'transpose')">{{ field.label }}
              <select v-if="field.options" :value="String(field.value)" :data-inspector-control="'input'" :data-inspector-key="field.id" :aria-label="field.label" :disabled="field.id === 'capo' && details.capoMode !== 'explicit'" @change="sendSetting(field.id, ($event.target as HTMLSelectElement).value)">
                <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <input v-else-if="typeof field.value === 'boolean'" type="checkbox" :checked="field.value" :data-inspector-control="'input'" :data-inspector-key="field.id" @change="emitAction(`settings.${field.id}`, { value: ($event.target as HTMLInputElement).checked })">
              <input v-else type="number" :value="field.value" :data-inspector-control="'input'" :data-inspector-key="field.id" :aria-label="field.label" @change="sendSetting(field.id, ($event.target as HTMLInputElement).value)">
            </label>
          </template>
        </div>
        <template v-if="section.id !== 'paper' && activeSection === 'capo'">
          <div class="settings-facts">
            <div class="settings-fact"><span>{{ labels?.settingsCurrentCapo }}</span><strong>{{ factValue(details.sourceCapo) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsSelectedCapo }}</span><strong>{{ factValue(details.selectedCapo) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsRecommendedCapo }}</span><strong>{{ factValue(details.recommendedCapo) }}</strong></div>
          </div>
          <h3>{{ labels?.settingsCandidates }}</h3>
          <div class="settings-candidates" role="group" :aria-label="labels?.settingsCandidates">
            <button v-for="candidate in candidates" :key="String(candidate.capo)" type="button" class="settings-candidate"
              data-inspector-control="candidate" :data-inspector-key="String(candidate.capo)" :disabled="candidate.supported !== true"
              :aria-pressed="isSelectedCandidate(candidate)" @click="chooseCandidate(candidate)"><span class="settings-candidate-title">{{ candidateLabel(candidate) }}</span><span v-if="candidate.reason" class="settings-candidate-reason">{{ candidate.reason }}</span></button>
          </div>
          <h3>{{ labels?.settingsCurrentVocabulary }}</h3><div class="settings-chips"><span v-for="item in (details.currentVocabulary as string[] ?? [])" :key="item" class="settings-chip">{{ item }}</span></div>
          <h3>{{ labels?.settingsTargetVocabulary }}</h3><div class="settings-chips"><span v-for="item in (details.targetVocabulary as string[] ?? [])" :key="item" class="settings-chip">{{ item }}</span></div>
          <h3>{{ labels?.settingsMapping }}</h3>
        </template>
        <template v-else-if="section.id !== 'paper' && activeSection === 'beginner'">
          <p class="settings-note">{{ labels?.settingsBeginnerNote }}</p>
          <div class="settings-facts">
            <div class="settings-fact"><span>{{ labels?.settingsRecommendedCapo }}</span><strong>{{ factValue(details.recommendedCapo) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsCurrentPlayability }}</span><strong>{{ playabilityValue('currentPlayability') }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsTargetPlayability }}</span><strong>{{ playabilityValue('targetPlayability') }}</strong></div>
          </div>
          <h3>{{ labels?.settingsCandidates }}</h3>
          <div class="settings-candidates" role="group" :aria-label="labels?.settingsCandidates">
            <button v-for="candidate in candidates" :key="String(candidate.capo)" type="button" class="settings-candidate"
              data-inspector-control="candidate" :data-inspector-key="String(candidate.capo)" :disabled="candidate.supported !== true"
              :aria-pressed="isSelectedCandidate(candidate)" @click="chooseCandidate(candidate)"><span class="settings-candidate-title">{{ candidateLabel(candidate) }}</span><span v-if="candidate.reason" class="settings-candidate-reason">{{ candidate.reason }}</span></button>
          </div>
          <h3>{{ labels?.settingsMapping }}</h3>
        </template>
        <template v-else-if="section.id !== 'paper'">
          <p class="settings-note">{{ labels?.settingsTransposeNote }}</p>
          <div class="settings-facts">
            <div class="settings-fact"><span>{{ labels?.settingsCurrentKey }}</span><strong>{{ factValue(details.sourceKey) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsTargetKey }}</span><strong>{{ factValue(details.targetKey) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsCurrentCapo }}</span><strong>{{ factValue(details.sourceCapo) }}</strong></div>
            <div class="settings-fact"><span>{{ labels?.settingsTargetCapo }}</span><strong>{{ factValue(details.targetCapo) }}</strong></div>
          </div>
          <h3>{{ labels?.settingsMapping }}</h3>
        </template>
        <p v-if="section.id !== 'paper' && details.noChords" class="settings-warning">{{ labels?.settingsNoChords }}</p>
        <div v-if="section.id !== 'paper' && Array.isArray(details.mapping) && details.mapping.length" class="settings-table-scroll">
          <table class="settings-table mapping"><thead><tr><th scope="col">{{ labels?.settingsSource ?? 'Source' }}</th><th v-if="activeSection === 'beginner'" scope="col">{{ labels?.settingsColCapoChord }}</th><th scope="col"></th><th scope="col">{{ labels?.settingsTarget ?? 'Target' }}</th><th v-if="activeSection === 'beginner'" scope="col"></th></tr></thead>
            <tbody><tr v-for="(row, index) in details.mapping" :key="index" :class="{ substituted: (row as Record<string, unknown>)?.substituted === true }"><td>{{ rowValue(row, 'source', 0) }}</td><td v-if="activeSection === 'beginner'">{{ rowValue(row, 'capoChord', 1) }}</td><td>→</td><td>{{ rowValue(row, 'target', activeSection === 'beginner' ? 2 : 1) }}</td><td v-if="activeSection === 'beginner'">{{ (row as Record<string, unknown>)?.substituted ? (labels?.settingsSubstituted ?? '') : '' }}</td></tr></tbody>
          </table>
        </div>
        <div v-if="section.id !== 'paper' && Array.isArray(details.warnings)" class="settings-warnings">
          <p v-for="warning in details.warnings" :key="String(warning)" class="settings-warning">{{ warning }}</p>
        </div>
        <p v-if="section.id !== 'paper' && details.error" class="settings-error" role="alert">{{ details.error }}</p>
      </section>
    </div>
    <div id="settings-actions" class="actions">
      <button id="settings-apply" type="button" data-inspector-control="action" data-inspector-key="apply" :disabled="details.canApply !== true" @click="emitAction('settings.apply')">{{ labels?.settingsApply ?? labels?.applyToDsl ?? labels?.apply ?? 'Apply' }}</button>
      <button id="settings-cancel" type="button" data-inspector-control="action" data-inspector-key="close" @click="emitAction('settings.cancel')">{{ labels?.settingsClose ?? labels?.cancel ?? 'Close' }}</button>
    </div>
  </section>
</template>
