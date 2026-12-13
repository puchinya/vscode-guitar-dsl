<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InspectorContextSnapshot, SurfaceAction, VariableDefinitionSnapshot } from './model/protocol';
import type { LetOperation } from '@guitardsl/core/visualEditing/model';

const props = defineProps<{ model: Extract<InspectorContextSnapshot, { kind: 'variables' }>; labels: Readonly<Record<string, string>>; active: boolean; draftResetGeneration?: number }>();
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
type OperationKind = 'chooseReference' | 'add' | 'editGlobal' | 'rename' | 'clone' | 'deleteUnused' | 'detachLocal';
const operation = ref<OperationKind>('editGlobal');
const name = ref('');
const value = ref('');
const referenceIndex = ref('0');
const error = ref('');
const draftStateRevision = ref(0);
type FormState = { operation: OperationKind; name: string; value: string; referenceIndex: string };
const baseline = ref<FormState>();
const selected = computed(() => props.model.variables.find(item => item.name === props.model.selectedName) ?? props.model.variables[0]);
const references = computed(() => selected.value?.references ?? []);
const directReferences = computed(() => (selected.value?.directReferences ?? references.value)
  .filter(item => item.kind === 'score' && !item.via));
const selectedReference = computed(() => directReferences.value[Number(referenceIndex.value)]);
const usageSummary = computed(() => {
  if (!selected.value) return '';
  const directCount = references.value.filter(item => !item.via).length;
  const indirectCount = references.value.filter(item => Boolean(item.via)).length;
  const contexts = selected.value.allowedContexts.join(', ');
  return `${props.labels.variablesDirect ?? 'Direct'}: ${directCount} · ${props.labels.variablesIndirect ?? 'Indirect'}: ${indirectCount} · ${props.labels.variablesContexts ?? 'Contexts'}: ${contexts}`;
});
const canApply = computed(() => {
  const hasValidDefinition = Boolean(selected.value?.valid) && selected.value?.duplicate !== true;
  return (operation.value === 'add' || hasValidDefinition)
    && !(operation.value === 'detachLocal' && !selectedReference.value)
    && operation.value !== 'chooseReference';
});
const operationLabels: Array<[OperationKind, string]> = [
  ['chooseReference', 'choose'], ['add', 'add'], ['editGlobal', 'editGlobal'], ['rename', 'renameOperation'],
  ['clone', 'clone'], ['deleteUnused', 'deleteUnused'], ['detachLocal', 'detachLocal']
];

function resetForm(): void {
  name.value = selected.value?.name ?? '';
  value.value = selected.value?.value ?? '';
  operation.value = props.model.requiresReferenceChoice ? 'chooseReference' : selected.value ? 'editGlobal' : 'add';
  const referenceIndexForContext = directReferences.value.findIndex(item =>
    `${item.line}:${item.startCol}:${item.endCol}` === props.model.referenceSelection);
  referenceIndex.value = String(referenceIndexForContext < 0 ? 0 : referenceIndexForContext);
  error.value = '';
  baseline.value = { operation: operation.value, name: name.value, value: value.value, referenceIndex: referenceIndex.value };
}

const dirty = computed(() => {
  const initial = baseline.value;
  return Boolean(initial && (operation.value !== initial.operation || name.value !== initial.name
    || value.value !== initial.value || referenceIndex.value !== initial.referenceIndex));
});

watch([
  () => props.model.draftRevision,
  () => props.model.selectedName,
  () => props.model.requiresReferenceChoice,
  () => props.model.referenceSelection,
  () => props.draftResetGeneration
], () => resetForm(), { immediate: true });
watch(dirty, value => emit('action', { command: 'inspector.draftState', payload: {
  kind: 'variables', dirty: value, stateRevision: ++draftStateRevision.value
} }),
  { immediate: true, flush: 'sync' });

function selectOperation(): void {
  error.value = '';
  if (operation.value === 'add') { name.value = ''; value.value = ''; }
  else if (operation.value === 'rename' || operation.value === 'clone') name.value = selected.value?.name ?? '';
  else { name.value = selected.value?.name ?? ''; value.value = selected.value?.value ?? ''; }
}

function buildOperation(): LetOperation | undefined {
  if (operation.value === 'add') return { kind: 'add', name: name.value, value: value.value };
  if (!selected.value) return undefined;
  if (operation.value === 'editGlobal') return { kind: 'editGlobal', name: selected.value.name, value: value.value };
  if (operation.value === 'rename') return { kind: 'rename', name: selected.value.name, newName: name.value };
  if (operation.value === 'clone') return { kind: 'clone', name: selected.value.name, newName: name.value };
  if (operation.value === 'deleteUnused') return { kind: 'deleteUnused', name: selected.value.name };
  if (operation.value === 'detachLocal' && selectedReference.value) {
    const item = selectedReference.value;
    return { kind: 'detachLocal', name: selected.value.name, line: item.line, startCol: item.startCol, endCol: item.endCol, value: value.value };
  }
  return undefined;
}

function apply(): void {
  if (!canApply.value) return;
  const intent = buildOperation();
  if (!intent) return;
  error.value = '';
  emit('action', { command: 'variables.apply', payload: { operation: intent, draftRevision: props.model.draftRevision } });
}

function cancel(): void {
  resetForm();
  emit('action', { command: 'variables.cancel' });
}

function jump(): void {
  if (selected.value) emit('action', { command: 'variables.jump', payload: { name: selected.value.name } });
}

function selectDefinition(item: VariableDefinitionSnapshot): void {
  emit('action', { command: 'variables.select', payload: { name: item.name } });
}
</script>

<template>
  <section id="variables-state" role="tabpanel" tabindex="0" aria-labelledby="inspector-tab-variables" :hidden="!active">
    <h2 id="variables-heading">{{ model.status }}</h2>
    <p id="variables-description" class="description">{{ model.description }}</p>
    <div class="pattern-list-table" role="table" :aria-label="model.status">
      <div role="rowgroup">
        <div class="pattern-list-heading" role="row">
          <span role="columnheader">{{ labels.patternName ?? 'Name' }}</span>
          <span role="columnheader">{{ labels.patternType ?? 'Type' }}</span>
          <span role="columnheader">{{ labels.patternUse ?? 'Use' }}</span>
        </div>
      </div>
      <div id="variables-list" class="variable-list pattern-list" role="rowgroup">
        <div v-for="item in model.variables" :key="item.name" class="pattern-list-row" role="row">
          <span role="cell"><button class="pattern-name-button" type="button" :aria-pressed="selected?.name === item.name" @click="selectDefinition(item)">
            <span class="pattern-name">{{ item.valid ? '' : '⚠ ' }}{{ item.name }}</span>
          </button></span>
          <span class="pattern-kind" role="cell">{{ labels[`patternKind.${item.patternKind ?? 'unknown'}`] ?? 'Unknown' }}</span>
          <span class="pattern-usage" role="cell">{{ item.usageCount }}</span>
        </div>
      </div>
    </div>
    <p id="variables-meta" class="variable-meta" role="status">{{ selected ? usageSummary : '' }}</p>
    <ul id="variables-usages" class="variable-usage-list" :aria-label="labels.usage ?? 'Variable usages'">
      <li v-for="(item, index) in references" :key="`${item.line}:${item.startCol}:${item.endCol}`">
        <button type="button" :aria-label="`${item.via ? `${labels.variablesIndirect ?? 'Indirect'} via $${item.via}` : (labels.variablesDirect ?? 'Direct')} reference at line ${item.line + 1}`"
          @click="selected && emit('action', { command: 'variables.jump', payload: { name: selected.name,
            line: item.line, startCol: item.startCol, endCol: item.endCol } })">{{ item.via ? `${labels.variablesIndirect ?? 'Indirect'} via $${item.via}` : (labels.variablesDirect ?? 'Direct') }} · L{{ item.line + 1 }}:{{ item.startCol + 1 }}</button>
        <span class="sr-only">{{ index + 1 }}</span>
      </li>
    </ul>
    <div class="variable-form">
      <label><span id="variables-name-label">{{ labels.name ?? 'Name' }}</span><input id="variables-name" v-model="name" type="text" maxlength="64" autocomplete="off"></label>
      <label><span id="variables-value-label">{{ labels.value ?? 'Value' }}</span><textarea id="variables-value" v-model="value" rows="3" maxlength="2048" spellcheck="false"></textarea></label>
      <label><span id="variables-reference-label">{{ labels.reference ?? 'Reference' }}</span>
        <select id="variables-reference" v-model="referenceIndex" :disabled="operation !== 'detachLocal' && operation !== 'chooseReference'">
          <option v-for="(item, index) in directReferences" :key="`${item.line}:${item.startCol}:${index}`" :value="String(index)">L{{ item.line + 1 }}:{{ item.startCol + 1 }}</option>
        </select>
      </label>
      <label><span>{{ labels.usage ?? 'Operation' }}</span>
        <select id="variables-operation" v-model="operation" @change="selectOperation">
          <option v-for="[key, label] in operationLabels" :key="key" :value="key">{{ labels[label] ?? label }}</option>
        </select>
      </label>
      <div class="variable-actions">
        <button id="variables-jump" type="button" :disabled="!selected" @click="jump">{{ labels.jump ?? 'Jump to source' }}</button>
        <button id="variables-apply" type="button" :disabled="!canApply" @click="apply">{{ labels.apply ?? 'Apply' }}</button>
        <button id="variables-cancel" type="button" @click="cancel">{{ labels.cancel ?? 'Cancel' }}</button>
      </div>
      <p id="variables-error" class="error" role="alert" :hidden="!error && !model.error">{{ error || model.error }}</p>
    </div>
  </section>
</template>
