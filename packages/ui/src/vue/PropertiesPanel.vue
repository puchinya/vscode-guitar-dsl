<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { InspectorContextSnapshot, InspectorIdentity, InspectorPropertySnapshot, SurfaceAction } from './model/protocol';

const props = defineProps<{
  model?: Extract<InspectorContextSnapshot, { kind: 'document' }>;
  identity: InspectorIdentity;
  labels: Readonly<Record<string, string>>;
  active: boolean;
}>();
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
const drafts = reactive<Record<string, string>>({});
const dirty = reactive(new Set<string>());
const composing = reactive(new Set<string>());
const blurPending = reactive(new Set<string>());
const lastSent = reactive<Record<string, string>>({});
const open = reactive<Record<string, boolean>>({ song: true, music: true, layout: true, fonts: false, file: false });
const properties = computed(() => props.model?.properties ?? []);
const byId = computed(() => new Map(properties.value.map(item => [item.id, item])));
const fieldsByGroup = computed(() => ({
  song: properties.value.filter(item => ['title', 'artist', 'memo'].includes(item.id)),
  music: properties.value.filter(item => ['key', 'bpm', 'time', 'feel', 'pickup', 'capo', 'tuning'].includes(item.id)),
  layout: properties.value.filter(item => ['measures_per_row', 'show_rhythm'].includes(item.id)),
  fonts: properties.value.filter(item => item.id.startsWith('style_'))
}));
const sectionLabels: Record<string, string> = { song: 'propertySong', music: 'propertyMusic', layout: 'propertyLayout', fonts: 'propertyFonts', file: 'propertyFile' };
watch(() => [props.identity.documentUri, props.identity.documentVersion] as const, () => {
  discardDrafts();
}, { flush: 'sync' });
function value(item: InspectorPropertySnapshot): string {
  return dirty.has(item.id) ? drafts[item.id] ?? item.value : item.value;
}
function setValue(item: InspectorPropertySnapshot, next: string): void {
  drafts[item.id] = next;
  dirty.add(item.id);
  delete lastSent[item.id];
}
function commit(item: InspectorPropertySnapshot): void {
  if (!dirty.has(item.id)) return;
  const next = drafts[item.id] ?? item.value;
  if (next === item.value) { dirty.delete(item.id); delete drafts[item.id]; return; }
  if (lastSent[item.id] === next) return;
  lastSent[item.id] = next;
  emit('action', { command: 'properties.commit', payload: { request: { key: item.id, kind: 'set', value: next }, expectedValue: item.value, expectedDefined: item.defined } });
}
function onKeydown(item: InspectorPropertySnapshot, event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    dirty.delete(item.id);
    delete drafts[item.id];
  } else if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    commit(item);
  }
}
function onBlur(item: InspectorPropertySnapshot): void {
  if (composing.has(item.id)) { blurPending.add(item.id); return; }
  commit(item);
}
function finishComposition(item: InspectorPropertySnapshot): void {
  if (!blurPending.has(item.id)) return;
  blurPending.delete(item.id);
  commit(item);
}
function reset(item: InspectorPropertySnapshot): void {
  if (!item.defined) return;
  dirty.delete(item.id);
  delete drafts[item.id];
  delete lastSent[item.id];
  emit('action', { command: 'properties.commit', payload: { request: { key: item.id, kind: 'reset' }, expectedValue: item.value, expectedDefined: item.defined } });
}
function changeSelect(item: InspectorPropertySnapshot, event: Event): void {
  const next = (event.target as HTMLSelectElement).value;
  if (next === '__custom__') {
    drafts[item.id] = item.value;
    dirty.add(item.id);
    return;
  }
  if (item.id === 'pickup' && next === '') {
    emit('action', { command: 'properties.commit', payload: { request: { key: item.id, kind: 'reset' }, expectedValue: item.value, expectedDefined: item.defined } });
    return;
  }
  emit('action', { command: 'properties.commit', payload: { request: { key: item.id, kind: 'set', value: next }, expectedValue: item.value, expectedDefined: item.defined } });
}
function customSelected(item: InspectorPropertySnapshot): boolean {
  return Boolean(item.options?.length && !item.options.some(option => option.value === item.value));
}
function label(item: InspectorPropertySnapshot): string { return props.labels[`property.${item.id}`] ?? item.label; }
function groupLabel(id: string): string { return props.labels[sectionLabels[id]] ?? id; }
function toggle(id: string): void { open[id] = !open[id]; }
function resetOnMouseDown(event: MouseEvent): void { event.preventDefault(); }
function discardDrafts(): void {
  for (const key of Object.keys(drafts)) delete drafts[key];
  dirty.clear();
  composing.clear();
  blurPending.clear();
  for (const key of Object.keys(lastSent)) delete lastSent[key];
}
function send(command: string, payload?: Record<string, unknown>): void { emit('action', { command, payload }); }
defineExpose({ discardDrafts });
</script>

<template>
  <div id="document-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-document" :hidden="!active" class="properties-panel">
    <section v-for="group in ['song', 'music', 'layout', 'fonts']" :key="group" class="property-group">
      <button type="button" class="property-group-heading" :aria-expanded="open[group]" @click="toggle(group)">
        <span class="disclosure" :class="open[group] ? 'expanded' : ''" aria-hidden="true">›</span>{{ groupLabel(group) }}
      </button>
      <div v-if="open[group]" class="property-group-rows">
        <div v-for="item in fieldsByGroup[group as keyof typeof fieldsByGroup]" :key="item.id" class="property-row" :class="item.defined ? 'is-defined' : 'is-defaulted'">
          <label class="property-label" :for="`property-${item.id}`">{{ label(item) }}</label>
          <div class="property-control">
            <template v-if="item.id === 'capo'">
              <button type="button" class="property-capo-link" :aria-label="labels.propertyOpenTransform ?? 'Open Transform'" @click="send('properties.openCapo')">{{ value(item) }} → {{ labels.propertyTransform ?? 'Transform' }} ›</button>
            </template>
            <template v-else-if="item.control === 'checkbox' && !item.invalid">
              <label class="property-checkbox"><input :id="`property-${item.id}`" type="checkbox" :checked="value(item) === 'true'" :aria-describedby="!item.defined ? `property-default-${item.id}` : undefined" :disabled="!active" @change="emit('action', { command: 'properties.commit', payload: { request: { key: item.id, kind: 'set', value: ($event.target as HTMLInputElement).checked ? 'true' : 'false' }, expectedValue: item.value, expectedDefined: item.defined } })"><span>{{ labels.propertyShow ?? 'Show' }}</span></label>
            </template>
            <template v-else-if="item.control === 'select' && item.options?.length && !item.invalid">
              <select :id="`property-${item.id}`" :value="customSelected(item) ? '__custom__' : value(item)" :aria-describedby="!item.defined ? `property-default-${item.id}` : undefined" :disabled="!active" @change="changeSelect(item, $event)">
                <option v-for="option in item.options" :key="option.value" :value="option.value">{{ option.value === '' ? (labels.propertyUnspecified ?? 'Unspecified') : option.label }}</option>
                <option value="__custom__">{{ labels.propertyCustom ?? 'Custom…' }}</option>
              </select>
              <input v-if="customSelected(item) || dirty.has(item.id)" :id="`${item.id}-custom`" type="text" :value="value(item)" :aria-label="label(item)" :aria-describedby="!item.defined ? `property-default-${item.id}` : undefined" :disabled="!active" @input="setValue(item, ($event.target as HTMLInputElement).value)" @keydown="onKeydown(item, $event)" @blur="onBlur(item)" @compositionstart="composing.add(item.id)" @compositionend="composing.delete(item.id); blurPending.has(item.id) && finishComposition(item)" />
            </template>
            <input v-else :id="`property-${item.id}`" :type="item.control === 'number' && !item.invalid ? 'number' : 'text'" :step="item.control === 'number' && !item.invalid ? 'any' : undefined" :min="item.control === 'number' && !item.invalid ? '0.01' : undefined" :inputmode="item.control === 'number' && !item.invalid ? 'decimal' : undefined" :value="value(item)" :aria-describedby="!item.defined ? `property-default-${item.id}` : undefined" :disabled="!active || item.readOnly" @input="setValue(item, ($event.target as HTMLInputElement).value)" @keydown="onKeydown(item, $event)" @blur="onBlur(item)" @compositionstart="composing.add(item.id)" @compositionend="composing.delete(item.id); blurPending.has(item.id) && finishComposition(item)" />
            <button v-if="item.defined && !item.readOnly" type="button" class="property-reset" :aria-label="`${labels.propertyReset ?? 'Reset'} ${label(item)}`" :title="labels.propertyReset ?? 'Reset to default'" :disabled="!active" @mousedown="resetOnMouseDown" @click="reset(item)">↶</button>
          </div>
          <span v-if="!item.defined" :id="`property-default-${item.id}`" class="sr-only">{{ labels.propertyDefault ?? 'Default value' }}: {{ item.defaultValue }}</span>
          <p v-if="item.error" class="property-error" role="alert">{{ item.error }}</p>
        </div>
      </div>
    </section>
    <section class="property-group file-group">
      <button type="button" class="property-group-heading" :aria-expanded="open.file" @click="toggle('file')"><span class="disclosure" :class="open.file ? 'expanded' : ''" aria-hidden="true">›</span>{{ groupLabel('file') }}</button>
      <div v-if="open.file" class="property-file-info">
        <div><span>{{ labels.propertyFileName ?? 'File name' }}</span><strong>{{ model?.fileName ?? '—' }}</strong></div>
        <div><span>{{ labels.propertySaveLocation ?? 'Save location' }}</span><strong>{{ model?.saveLocation ?? '—' }}</strong></div>
        <div v-if="model?.actions?.length" class="inspector-actions">
          <button v-for="item in model.actions" :key="item.id" type="button" @click="send(`document.${item.id}`)">{{ item.label }}</button>
        </div>
      </div>
    </section>
  </div>
</template>
