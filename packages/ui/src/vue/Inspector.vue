<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { InspectorContextSnapshot, InspectorSnapshot, SurfaceAction } from './model/protocol';
import VariableEditor from './VariableEditor.vue';
import ScoreSettings from './ScoreSettings.vue';
import ProgressionPanel from './ProgressionPanel.vue';
import PropertiesPanel from './PropertiesPanel.vue';
import AnalysisPanel from './AnalysisPanel.vue';
import {
  AuditionStopCoordinator,
  GuitarPhysAuditionPlayer,
  ensureReusableAuditionContext,
  type GuitarPhysEventInput
} from './runtime/guitarPhysAudio';
import { loadGuitarPhysWasmModule } from './runtime/guitarPhysWasm';

const props = withDefaults(defineProps<{ snapshot: InspectorSnapshot; showHeading?: boolean; playbackOwner?: 'vscode' | 'web' }>(), { showHeading: true, playbackOwner: 'web' });
const emit = defineEmits<{ action: [value: SurfaceAction] }>();
type VariablesContext = Extract<InspectorContextSnapshot, { kind: 'variables' }>;
type SettingsContext = Extract<InspectorContextSnapshot, { kind: 'settings' }>;
type ProgressionContext = Extract<InspectorContextSnapshot, { kind: 'progression' }>;
const variablesModel = shallowRef<VariablesContext>();
const settingsModel = shallowRef<SettingsContext>();
const progressionModel = shallowRef<ProgressionContext>();
const documentModel = shallowRef<Extract<InspectorContextSnapshot, { kind: 'document' }>>();
const analysisModel = shallowRef<Extract<InspectorContextSnapshot, { kind: 'analysis' }>>();
const propertiesPanel = ref<{ discardDrafts?: () => void }>();
const audioState = shallowRef<'idle' | 'starting' | 'playing'>('idle');
const audioStatus = shallowRef('');
const context = computed(() => props.snapshot.context);
const activeTab = computed(() => props.snapshot.activeTab);
type ProgressionAuditionContext = {
  readonly uri: string;
  readonly version: number;
  readonly sessionGeneration: number | undefined;
  readonly selectedCandidateId?: string;
  readonly side?: string;
  readonly auditionMode?: string;
  readonly auditionSpeed?: number;
};
let auditionContext: ProgressionAuditionContext | undefined;
let modelIdentity: { uri: string; sessionGeneration?: number } | undefined;
let audioContext: AudioContext | undefined;
let masterGain: GainNode | undefined;
let pendingRequestId = '';
let pendingLeaseId = '';
let activeLeaseId = '';
let activeRequestId = '';
let pendingResume: Promise<boolean> = Promise.resolve(false);
const auditionPlayer = new GuitarPhysAuditionPlayer();
const auditionStopCoordinator = new AuditionStopCoordinator(auditionPlayer);
const audioContextConstructor = (): typeof AudioContext | undefined => {
  const browserWindow = window as Window & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return browserWindow.AudioContext || browserWindow.webkitAudioContext;
};
const audioLabels = computed(() => props.snapshot.labels ?? {});

function setAudioState(state: 'idle' | 'starting' | 'playing', status = ''): void {
  audioState.value = state;
  audioStatus.value = status;
}

function sendAudioAcknowledgement(command: string, leaseId: string, requestId: string): void {
  if (!leaseId || !requestId) return;
  const message = { command, leaseId, requestId };
  if (props.playbackOwner === 'vscode') {
    (window as Window & { guitarDslPostHostMessage?: (value: unknown) => unknown })
      .guitarDslPostHostMessage?.(message);
    return;
  }
  emit('action', { command: 'progression.audioAck', payload: message });
}

function prepareAudioFromGesture(): Promise<boolean> {
  const AudioContextConstructor = audioContextConstructor();
  if (!AudioContextConstructor) return Promise.resolve(false);
  try {
    const ensured = ensureReusableAuditionContext(
      audioContext,
      masterGain,
      AudioContextConstructor,
      auditionPlayer,
      auditionStopCoordinator
    );
    if (!ensured.ok || !ensured.context || !ensured.masterGain) return Promise.resolve(false);
    audioContext = ensured.context;
    masterGain = ensured.masterGain;
    const targetContext = audioContext;
    return Promise.all([
      targetContext.resume().then(() => targetContext.state === 'running'),
      loadGuitarPhysWasmModule()
    ]).then(([running]) => running, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

function stopLocalAudio(
  status = audioLabels.value.audioStopped ?? '',
  immediate = false,
  closeContext = false
): Promise<boolean> {
  const leaseId = activeLeaseId || pendingLeaseId;
  const requestId = activeLeaseId ? activeRequestId : pendingRequestId;
  activeLeaseId = '';
  activeRequestId = '';
  pendingLeaseId = '';
  pendingRequestId = '';
  pendingResume = Promise.resolve(false);
  setAudioState('idle', status);
  const stopCurrent = leaseId && requestId
    ? auditionStopCoordinator.stop({
      leaseId,
      requestId,
      context: audioContext,
      fadeSeconds: 0.02,
      immediate,
      closeContext,
      onSilenced: (ackedLeaseId, ackedRequestId) => {
        sendAudioAcknowledgement('progressionAudioStopped', ackedLeaseId, ackedRequestId);
      }
    })
    : Promise.resolve(true);
  if (immediate) {
    return Promise.all([
      stopCurrent,
      auditionStopCoordinator.stopAllImmediate(audioContext, { closeContext })
    ]).then(([currentOk, allOk]) => currentOk && allOk);
  }
  return stopCurrent;
}

function failAudioStart(leaseId: string, requestId: string): void {
  const matchesPending = pendingRequestId === requestId && (!pendingLeaseId || pendingLeaseId === leaseId);
  const matchesActive = activeLeaseId === leaseId && activeRequestId === requestId;
  if (matchesPending || matchesActive) {
    activeLeaseId = '';
    activeRequestId = '';
    pendingLeaseId = '';
    pendingRequestId = '';
    pendingResume = Promise.resolve(false);
    setAudioState('idle', audioLabels.value.audioUnavailable ?? '');
  }
  if (!leaseId || !requestId) return;
  void auditionStopCoordinator.handleStartFailure({
    leaseId,
    requestId,
    context: audioContext,
    onSilenced: (ackedLeaseId, ackedRequestId) => {
      sendAudioAcknowledgement('progressionAudioFailed', ackedLeaseId, ackedRequestId);
    }
  });
}

async function startAudioMessage(message: Record<string, unknown>): Promise<void> {
  const current = progressionModel.value;
  const identity = props.snapshot.identity;
  const playback = message.playback as {
    events?: unknown[];
    durationSeconds?: unknown;
    tuning?: { preset?: string; openMidi?: readonly number[] };
    capo?: number;
  } | undefined;
  const requestId = typeof message.requestId === 'string' ? message.requestId : '';
  const leaseId = typeof message.leaseId === 'string' ? message.leaseId : '';
  const matches = pendingRequestId === requestId && current
    && message.generation === identity.inspectorGeneration
    && message.sessionUri === identity.documentUri && message.sessionVersion === identity.documentVersion
    && message.sessionGeneration === identity.sessionGeneration && message.candidateId === current.selectedCandidateId
    && message.side === current.side && message.mode === current.auditionMode && message.speed === current.speed;
  if (!leaseId || !matches || !playback || !Array.isArray(playback.events) || playback.events.length === 0) {
    sendAudioAcknowledgement('progressionAudioFailed', leaseId, requestId);
    return;
  }
  pendingLeaseId = leaseId;
  try {
    const ready = await pendingResume;
    const latest = progressionModel.value;
    const latestIdentity = props.snapshot.identity;
    const stillMatches = pendingRequestId === requestId && pendingLeaseId === leaseId && latest
      && message.generation === latestIdentity.inspectorGeneration
      && message.sessionUri === latestIdentity.documentUri && message.sessionVersion === latestIdentity.documentVersion
      && message.sessionGeneration === latestIdentity.sessionGeneration && message.candidateId === latest.selectedCandidateId
      && message.side === latest.side && message.mode === latest.auditionMode && message.speed === latest.speed;
    if (!ready || !audioContext || audioContext.state !== 'running' || !stillMatches) {
      if (pendingRequestId === requestId && pendingLeaseId === leaseId) failAudioStart(leaseId, requestId);
      return;
    }
    activeLeaseId = leaseId;
    activeRequestId = requestId;
    pendingLeaseId = '';
    pendingRequestId = '';
    const multiplier = Number(message.speed) / 100;
    const wasmModule = await loadGuitarPhysWasmModule();
    if (activeLeaseId !== leaseId || activeRequestId !== requestId || !audioContext || !masterGain
      || audioContext.state !== 'running' || auditionStopCoordinator.hasUnconfirmedRuns()
      || !auditionPlayer.isContextReusable(audioContext)) {
      if (activeLeaseId === leaseId && activeRequestId === requestId) failAudioStart(leaseId, requestId);
      return;
    }
    const events = playback.events.filter((item): item is GuitarPhysEventInput => {
      if (!item || typeof item !== 'object') return false;
      const candidate = item as { kind?: unknown; midiNotes?: unknown };
      if (candidate.kind === 'rhythmBrush' || candidate.kind === 'rhythmMute') return true;
      return (candidate.kind === 'pitched' || candidate.kind === 'rhythmAttack')
        && Array.isArray(candidate.midiNotes) && candidate.midiNotes.length > 0;
    });
    auditionStopCoordinator.registerActiveRun(leaseId, requestId, audioContext);
    auditionPlayer.start(
      audioContext,
      masterGain,
      wasmModule,
      events,
      Number(playback.durationSeconds) || 0.5,
      multiplier,
      () => {
        if (activeLeaseId === leaseId && activeRequestId === requestId) void stopLocalAudio();
      },
      { tuning: playback.tuning, capo: playback.capo },
      AuditionStopCoordinator.runKey(leaseId, requestId)
    );
    setAudioState('playing', audioLabels.value.audioPlaying ?? '');
    sendAudioAcknowledgement('progressionAudioStarted', leaseId, requestId);
  } catch {
    failAudioStart(leaseId, requestId);
  }
}

function handleAudioMessage(event: Event): void {
  if (props.playbackOwner !== 'vscode') return;
  const message = (event as CustomEvent<Record<string, unknown>>).detail;
  if (!message || typeof message.command !== 'string') return;
  if (message.command === 'progressionAudioStart') {
    void startAudioMessage(message);
  } else if (message.command === 'progressionAudioStop') {
    const leaseId = typeof message.leaseId === 'string' ? message.leaseId : '';
    const requestId = typeof message.requestId === 'string' ? message.requestId : '';
    if ((leaseId === activeLeaseId && requestId === activeRequestId)
      || (leaseId === pendingLeaseId && requestId === pendingRequestId)) {
      void stopLocalAudio();
    } else if (leaseId && requestId && auditionStopCoordinator.isTrackedRun(leaseId, requestId)) {
      void auditionStopCoordinator.stop({
        leaseId,
        requestId,
        context: audioContext,
        fadeSeconds: 0.02,
        onSilenced: (ackedLeaseId, ackedRequestId) => {
          sendAudioAcknowledgement('progressionAudioStopped', ackedLeaseId, ackedRequestId);
        }
      });
    }
  } else if (message.command === 'progressionAudioError' && message.requestId === pendingRequestId) {
    pendingLeaseId = '';
    pendingRequestId = '';
    pendingResume = Promise.resolve(false);
    setAudioState('idle', typeof message.message === 'string' ? message.message : audioLabels.value.audioUnavailable ?? '');
  }
}

function handleProgressionAction(command: string, payload?: Record<string, unknown>): void {
  if (command === 'progression.play') {
    const current = progressionModel.value;
    if (props.playbackOwner !== 'vscode') {
      send(command, payload);
      return;
    }
    if (!current || !current.selectedCandidateId || current.busy || audioState.value === 'starting' || audioState.value === 'playing') return;
    const requestId = `audition-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    pendingRequestId = requestId;
    pendingLeaseId = '';
    setAudioState('starting', audioLabels.value.audioStarting ?? '');
    pendingResume = prepareAudioFromGesture();
    send(command, { requestId, userGesture: true, audioReady: !!audioContextConstructor() });
    return;
  }
  if (props.playbackOwner === 'vscode' && command === 'progression.stop') stopLocalAudio();
  else if (props.playbackOwner === 'vscode' && (pendingRequestId || activeLeaseId)) stopLocalAudio();
  send(command, payload);
}

function onPageHide(): void {
  if (props.playbackOwner === 'vscode') {
    void stopLocalAudio(audioLabels.value.audioStopped ?? '', true);
  }
}

if (props.playbackOwner === 'vscode') {
  window.addEventListener('guitardsl-vscode-host-message', handleAudioMessage);
  window.addEventListener('pagehide', onPageHide);
}

onBeforeUnmount(() => {
  propertiesPanel.value?.discardDrafts?.();
  if (props.playbackOwner === 'vscode') {
    const contextToClose = audioContext;
    const stopping = stopLocalAudio(audioLabels.value.audioStopped ?? '', true, true);
    window.removeEventListener('guitardsl-vscode-host-message', handleAudioMessage);
    window.removeEventListener('pagehide', onPageHide);
    void stopping.finally(() => {
      auditionStopCoordinator.dispose();
      auditionPlayer.dispose(contextToClose);
      if (contextToClose && contextToClose.state !== 'closed') {
        void contextToClose.close().catch(() => {});
      }
    });
  }
});

watch(() => [props.snapshot.context, props.snapshot.identity] as const, ([value, identity]) => {
  const nextIdentity = value.kind === 'empty' ? undefined : {
    uri: identity.documentUri, sessionGeneration: identity.sessionGeneration
  };
  const changedDocument = modelIdentity !== undefined && (nextIdentity === undefined
    || modelIdentity.uri !== nextIdentity.uri || modelIdentity.sessionGeneration !== nextIdentity.sessionGeneration);
  if (value.kind === 'empty' || changedDocument) {
    variablesModel.value = undefined;
    settingsModel.value = undefined;
    progressionModel.value = undefined;
    documentModel.value = undefined;
    analysisModel.value = undefined;
    propertiesPanel.value?.discardDrafts?.();
  }
  modelIdentity = nextIdentity;
  const previous = auditionContext;
  const next = value.kind === 'progression' ? {
    uri: identity.documentUri, version: identity.documentVersion, sessionGeneration: identity.sessionGeneration,
    selectedCandidateId: value.selectedCandidateId, side: value.side,
    auditionMode: value.auditionMode, auditionSpeed: value.speed
  } : undefined;
  const sameAudition = previous && next && previous.uri === next.uri && previous.version === next.version
    && previous.sessionGeneration === next.sessionGeneration && previous.selectedCandidateId === next.selectedCandidateId
    && previous.side === next.side && previous.auditionMode === next.auditionMode && previous.auditionSpeed === next.auditionSpeed;
  if (props.playbackOwner === 'vscode' && (pendingRequestId || activeLeaseId) && !sameAudition) stopLocalAudio();
  auditionContext = next;
  if (value.kind === 'variables') variablesModel.value = value;
  else if (value.kind === 'settings') settingsModel.value = value;
  else if (value.kind === 'document') documentModel.value = value;
  else if (value.kind === 'analysis') analysisModel.value = value;
  else if (value.kind === 'progression') {
    progressionModel.value = value;
    if (audioState.value === 'idle') audioStatus.value = value.audioStatus ?? '';
  }
}, { immediate: true });
const progressionPanelModel = computed(() => {
  const model = progressionModel.value;
  if (!model || props.playbackOwner !== 'vscode') return model;
  return { ...model, busy: Boolean(model.busy || audioState.value !== 'idle'), audioStatus: audioStatus.value || model.audioStatus };
});
watch(activeTab, next => { if (next !== 'document') propertiesPanel.value?.discardDrafts?.(); });

const tabLabels: Readonly<Record<string, string>> = { document: 'Properties', variables: 'Patterns', settings: 'Transform', progression: 'Progression', analysis: 'Analysis' };
const compactTabLabels: Readonly<Record<string, string>> = { document: 'Props', variables: 'Patterns', settings: 'Xform', progression: 'Chords', analysis: 'Analysis' };
const label = (tab: string): string => props.snapshot.labels?.[tab] ?? (props.snapshot.locale === 'ja'
  ? ({ document: 'プロパティ', variables: 'パターン', settings: '変換', progression: 'コード進行', analysis: '分析' } as Record<string, string>)[tab]
  : tabLabels[tab] ?? tab);
const compactLabel = (tab: string): string => props.snapshot.labels?.[`${tab}Compact`]
  ?? (props.snapshot.locale === 'ja'
    ? ({ document: '属性', variables: 'パターン', settings: '変換', progression: '進行', analysis: '分析' } as Record<string, string>)[tab]
    : compactTabLabels[tab] ?? label(tab));
const tabIcon: Readonly<Record<string, string>> = { document: 'properties', variables: 'patterns', settings: 'transform', progression: 'progression', analysis: 'analysis' };
const send = (command: string, payload?: Record<string, unknown>) => emit('action', { command, payload });
function openCapo(): void { send('properties.openCapo'); }

function navigateTabs(event: KeyboardEvent): void {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
  const root = event.currentTarget as HTMLElement;
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-inspector-tab]')).filter(item => !item.disabled);
  const focusedTab = event.target instanceof HTMLButtonElement ? event.target : document.activeElement;
  const current = tabs.indexOf(focusedTab as HTMLButtonElement);
  if (current < 0 || tabs.length === 0) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    tabs[current].click();
    return;
  }
  const next = event.key === 'ArrowRight' ? tabs[(current + 1) % tabs.length]
    : event.key === 'ArrowLeft' ? tabs[(current - 1 + tabs.length) % tabs.length]
      : event.key === 'Home' ? tabs[0] : tabs[tabs.length - 1];
  event.preventDefault();
  next.focus();
}
</script>

<template>
  <main id="inspector-state" :data-locale="snapshot.locale" :data-generation="snapshot.identity.inspectorGeneration" :data-context-kind="context.kind"
    :data-document-uri="snapshot.identity.documentUri" :data-document-version="snapshot.identity.documentVersion"
    :data-session-generation="snapshot.identity.sessionGeneration ?? ''" :data-audio-state="playbackOwner === 'vscode' ? audioState : undefined" :aria-label="snapshot.labels?.region ?? 'Inspector'"
    :aria-labelledby="showHeading ? 'inspector-heading' : undefined">
    <h1 v-if="showHeading" id="inspector-heading">{{ snapshot.labels?.heading ?? 'Inspector' }}</h1>
    <p v-if="context.kind !== 'empty'" id="inspector-status" class="sr-only" role="status" aria-live="polite">{{ context.status }}</p>
    <p v-if="context.kind !== 'empty'" id="inspector-description" class="sr-only">{{ context.description }}</p>
    <div id="inspector-tabs-host">
      <div id="inspector-context-tabs" class="inspector-context-tabs shared-inspector-tabs" role="tablist"
        :aria-label="snapshot.labels?.inspectorTablistLabel ?? (snapshot.locale === 'ja' ? 'インスペクターの項目' : 'Inspector sections')" @keydown="navigateTabs">
        <button v-for="tab in snapshot.availableTabs" :key="tab" type="button" role="tab" :id="`inspector-tab-${tab}`"
          :data-inspector-tab="tab" :data-inspector="tab" :data-inspector-key="tab" :aria-label="label(tab)" :title="label(tab)"
          :aria-controls="`${tab}-state`" :aria-selected="activeTab === tab" :tabindex="activeTab === tab ? 0 : -1"
          :disabled="snapshot.disabledTabs?.includes(tab) ?? (context.kind === 'empty' && tab !== 'progression')" @click="send('inspector.tab', { tab })">
          <svg class="inspector-tab-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <template v-if="tabIcon[tab] === 'properties'"><path d="M2 4h12M5 2v4M2 8h12m-3-2v4M2 12h12m-5-2v4" /></template>
            <template v-else-if="tabIcon[tab] === 'patterns'"><path d="M2 5 8 2l6 3-6 3-6-3Zm0 3 6 3 6-3M2 11l6 3 6-3" /></template>
            <template v-else-if="tabIcon[tab] === 'transform'"><path d="M2 4h12m-4-3 4 3-4 3M14 12H2m4-3-4 3 4 3" /></template>
            <template v-else-if="tabIcon[tab] === 'progression'"><path d="M6 12V3l7-1v8M6 12c0 2-4 3-4 0s4-3 4 0Zm7-2c0 2-4 3-4 0s4-3 4 0Z" /></template>
            <template v-else><path d="M2 14V9h3v5M7 14V5h3v9m2 0V1h3v13" /></template>
          </svg>
          <span class="inspector-tab-label-full">{{ label(tab) }}</span><span class="inspector-tab-label-compact" aria-hidden="true">{{ compactLabel(tab) }}</span>
        </button>
      </div>
    </div>
    <div v-if="context.kind === 'empty'" id="inspector-empty-state" role="status">
      <p class="status">{{ context.status }}</p>
      <p class="description">{{ context.description }}</p>
    </div>
    <div v-else id="inspector-content" :class="showHeading ? '' : 'inspector-content'">
      <PropertiesPanel :key="`${snapshot.identity.documentUri}:${snapshot.identity.sessionGeneration ?? ''}`" ref="propertiesPanel" :model="documentModel" :identity="snapshot.identity" :labels="snapshot.labels ?? {}" :active="activeTab === 'document'" @action="emit('action', $event)" />
      <VariableEditor v-if="variablesModel" :key="`${snapshot.identity.documentUri}:${snapshot.identity.sessionGeneration ?? ''}`" v-show="activeTab === 'variables'" :model="variablesModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'variables'" :draft-reset-generation="snapshot.draftResetGeneration" @action="emit('action', $event)" />
      <ScoreSettings v-if="settingsModel" :key="`${snapshot.identity.documentUri}:${snapshot.identity.sessionGeneration ?? ''}`" v-show="activeTab === 'settings'" :model="settingsModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'settings'" @action="emit('action', $event)" />
      <ProgressionPanel v-if="progressionPanelModel" :key="`${snapshot.identity.documentUri}:${snapshot.identity.sessionGeneration ?? ''}`" v-show="activeTab === 'progression'" :model="progressionPanelModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'progression'" @action="handleProgressionAction" />
      <AnalysisPanel :key="`${snapshot.identity.documentUri}:${snapshot.identity.sessionGeneration ?? ''}`" :model="analysisModel" :labels="snapshot.labels ?? {}" :active="activeTab === 'analysis'" @open-capo="openCapo" />
    </div>
  </main>
</template>
