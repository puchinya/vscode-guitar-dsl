<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { PlaybackHtmlData } from '../previewHtml';
import type { PreviewPreferences, PreviewSnapshot, SurfaceAction } from './model/protocol';
import { DEFAULT_PREVIEW_PREFERENCES, normalizePreviewPreferences } from './model/previewPreferences';
import ScorePages from './ScorePages.vue';
import ScoreSettings from './ScoreSettings.vue';
import PlaybackControls from './PlaybackControls.vue';
import PracticeGuide from './PracticeGuide.vue';
import type { PlaybackControlState } from './runtime/playback';
import { PreviewPlaybackController } from './runtime/previewPlayback';
import { PreviewPlaybackOverlay } from './runtime/previewPlaybackOverlay';
import { resolveScoreMeasureOccurrence } from './runtime/practiceOccurrences';

type PracticeLoopMode = 'off' | 'measure' | 'section' | 'ab';
interface PracticeLoopPoint { readonly occurrenceIndex: number; readonly scoreSeconds: number }
interface PracticeLoopState {
  readonly mode: PracticeLoopMode;
  readonly selectedOccurrenceIndex?: number;
  readonly selectedScoreSeconds?: number;
  readonly range?: { readonly startSeconds: number; readonly endSeconds?: number };
  readonly abStart?: PracticeLoopPoint;
  readonly abEnd?: PracticeLoopPoint;
}

const props = defineProps<{ snapshot: PreviewSnapshot; playbackOwner: 'vscode' | 'web'; invalidated?: boolean; preferences?: PreviewPreferences; reloadLockId?: string }>();
const emit = defineEmits<{ action: [value: SurfaceAction]; preferencesChange: [value: PreviewPreferences] }>();
const playbackControls = ref<PlaybackControlState>({ transport: 'stopped', playing: false, countingIn: false, available: false, locked: true,
  overlayVisible: false, seekRevision: 0, reprojectionRevision: 0,
  label: props.snapshot.labels.playback ?? 'Playback', position: 0, duration: 0 });
const playbackData = computed(() => (props.snapshot.playback ?? {}) as unknown as PlaybackHtmlData);
const playbackDataJson = computed(() => JSON.stringify(playbackData.value));
const hasDocument = computed(() => props.snapshot.identity.documentUri.length > 0);
const preferenceDefaults = normalizePreviewPreferences(props.preferences ?? DEFAULT_PREVIEW_PREFERENCES);
const playbackOverlay = new PreviewPlaybackOverlay();
let playbackFrame: number | undefined;
let followProgrammaticTarget: number | null = null;
let playback!: PreviewPlaybackController;
function renderPlaybackOverlay(): void {
  if (!playback) return;
  playbackOverlay.update({ visible: playbackControls.value.overlayVisible, displayMode: displayMode.value,
    position: playback.currentPosition(), occurrences: playbackData.value.occurrences ?? [],
    follow: props.snapshot.mode === 'practice' && followEnabled.value }, target => { followProgrammaticTarget = target; });
}
function animatePlaybackOverlay(): void {
  playbackFrame = undefined;
  renderPlaybackOverlay();
  if (playbackControls.value.playing) playbackFrame = window.requestAnimationFrame(animatePlaybackOverlay);
}
function onPlaybackState(value: PlaybackControlState): void {
  playbackControls.value = value;
  renderPlaybackOverlay();
  if (value.playing && playbackFrame === undefined) playbackFrame = window.requestAnimationFrame(animatePlaybackOverlay);
  else if (!value.playing && playbackFrame !== undefined) {
    window.cancelAnimationFrame(playbackFrame);
    playbackFrame = undefined;
  }
}
playback = new PreviewPlaybackController(playbackData.value, onPlaybackState);
const selectedBindingId = ref('');
const editValue = ref('');
const editValueDirty = ref(false);
const previewEditStatus = ref('');
const surfaceSuspended = ref(false);
let snapshotInvalidated = false;
let invalidationStopPromise: Promise<boolean> = Promise.resolve(true);
const editRejectedAsReadOnly = ref(false);
const practiceLoopState = ref<PracticeLoopState>({ mode: 'off' });
const displayMode = ref<'single' | 'spread' | 'web'>(preferenceDefaults.currentMode);
const countInEnabled = ref(preferenceDefaults.countInEnabled);
const metronomeEnabled = ref(preferenceDefaults.metronomeEnabled);
const practiceSpeed = ref(preferenceDefaults.practiceSpeed);
const followEnabled = ref(preferenceDefaults.followEnabled);
const guideState = ref({ collapsed: preferenceDefaults.guideCollapsed,
  melodyVisible: preferenceDefaults.guideMelodyVisible, diagramsVisible: preferenceDefaults.guideDiagramsVisible,
  grid: preferenceDefaults.guideGrid, startOccurrence: preferenceDefaults.guideCompactStartOccurrence });
const practiceNotice = ref('');
const selectedBinding = computed(() => (props.snapshot.visualBindings ?? []).find(item => item.id === selectedBindingId.value) as Record<string, unknown> | undefined);
const labels = computed(() => ({ ...props.snapshot.labels, resume: playbackData.value.labels?.resume ?? props.snapshot.labels.resume }));
const playTime = computed(() => formatPlaybackTime(playbackControls.value.position ?? 0));
const durationTime = computed(() => formatPlaybackTime(playbackControls.value.duration ?? 0));
const editBindings = computed(() => props.snapshot.visualBindings ?? []);
function occurrenceAtScoreTime(position: number): PlaybackHtmlData['occurrences'][number] | undefined {
  const occurrences = playbackData.value.occurrences;
  return occurrences.find(item => position >= item.startSeconds
    && position < item.startSeconds + item.durationSeconds) ?? occurrences.at(-1);
}
let leaseRevision = 0;
let activeLeaseId: unknown = undefined;
let activeLockIds: string[] = [];
let melodyPointerGesture: { pointerId: number; bindingId: string; startY: number } | undefined;
let guideResizeObserver: ResizeObserver | undefined;
let previousSnapshotMode = props.snapshot.mode;
let previousSnapshotDocumentUri = props.snapshot.identity.documentUri;
let pageCacheAwaitingLease = false;

function formatPlaybackTime(value: number): string {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function emitPreferences(): void {
  emit('preferencesChange', normalizePreviewPreferences({
    currentMode: displayMode.value,
    countInEnabled: countInEnabled.value,
    metronomeEnabled: metronomeEnabled.value,
    practiceSpeed: practiceSpeed.value,
    followEnabled: followEnabled.value,
    guideCollapsed: guideState.value.collapsed,
    guideMelodyVisible: guideState.value.melodyVisible,
    guideDiagramsVisible: guideState.value.diagramsVisible,
    guideGrid: guideState.value.grid,
    guideCompactStartOccurrence: guideState.value.startOccurrence
  }));
}

function announcePractice(message: string | undefined): void {
  practiceNotice.value = message ?? '';
}

function requirePractice(): boolean {
  if (!playbackControls.value.available) {
    announcePractice(playbackData.value.labels.practiceUnavailable || playbackData.value.labels.audioUnavailable);
    return false;
  }
  if (props.snapshot.mode !== 'practice') {
    announcePractice(playbackData.value.labels.practiceEnableFirst);
    return false;
  }
  return true;
}

function commitPracticeLoop(next: PracticeLoopState, notice?: string): boolean {
  const accepted = playback.setPracticeLoopRange(next.range?.startSeconds, next.range?.endSeconds);
  if (!accepted) return false;
  practiceLoopState.value = next;
  if (notice !== undefined) announcePractice(notice);
  return true;
}

function currentOccurrence(): PlaybackHtmlData['occurrences'][number] | undefined {
  return occurrenceAtScoreTime(playback.currentPosition());
}

function occurrenceForLoopMode(): PlaybackHtmlData['occurrences'][number] | undefined {
  const occurrences = playbackData.value.occurrences ?? [];
  const selected = occurrences.find(item => item.occurrenceIndex === practiceLoopState.value.selectedOccurrenceIndex);
  return selected ?? currentOccurrence();
}

function applyOccurrenceLoop(mode: 'measure' | 'section', selected: PlaybackHtmlData['occurrences'][number]): boolean {
  const occurrences = playbackData.value.occurrences ?? [];
  let firstIndex = occurrences.findIndex(item => item.occurrenceIndex === selected.occurrenceIndex);
  if (firstIndex < 0) return false;
  let lastIndex = firstIndex;
  if (mode === 'section') {
    const sectionName = selected.sectionName?.trim();
    if (!sectionName) {
      announcePractice(playbackData.value.labels.practiceUnnamedSection || playbackData.value.labels.practiceInvalidEnd);
      return false;
    }
    while (firstIndex > 0 && occurrences[firstIndex - 1].sectionName === selected.sectionName) firstIndex--;
    while (lastIndex + 1 < occurrences.length && occurrences[lastIndex + 1].sectionName === selected.sectionName) lastIndex++;
  }
  const first = occurrences[firstIndex];
  const last = occurrences[lastIndex];
  const next: PracticeLoopState = {
    mode,
    selectedOccurrenceIndex: selected.occurrenceIndex,
    selectedScoreSeconds: selected.startSeconds,
    range: { startSeconds: first.startSeconds, endSeconds: last.startSeconds + last.durationSeconds }
  };
  return commitPracticeLoop(next, playbackData.value.labels.practiceLoopSet);
}

function selectOccurrence(occurrence: PlaybackHtmlData['occurrences'][number], scoreSeconds: number): void {
  if (practiceLoopState.value.mode === 'measure' || practiceLoopState.value.mode === 'section') {
    applyOccurrenceLoop(practiceLoopState.value.mode, occurrence);
    return;
  }
  practiceLoopState.value = {
    ...practiceLoopState.value,
    selectedOccurrenceIndex: occurrence.occurrenceIndex,
    selectedScoreSeconds: scoreSeconds
  };
}

function selectMeasure(payload: Record<string, unknown> | undefined): void {
  const occurrences = playbackData.value.occurrences ?? [];
  const measureIndex = payload?.measureIndex;
  if (!Number.isSafeInteger(measureIndex)) return;
  const directOccurrenceIndex = payload?.occurrenceIndex;
  const directOccurrence = Number.isSafeInteger(directOccurrenceIndex)
    ? occurrences.find(item => item.occurrenceIndex === directOccurrenceIndex
      && item.measureIndex === measureIndex)
    : undefined;
  const occurrence = directOccurrence ?? resolveScoreMeasureOccurrence(occurrences, Number(measureIndex),
    playback.currentPosition(), practiceLoopState.value.selectedOccurrenceIndex);
  if (!occurrence) return;
  const requestedSeconds = Number(payload?.scoreSeconds);
  const scoreSeconds = Number.isFinite(requestedSeconds)
    ? Math.max(occurrence.startSeconds, Math.min(occurrence.startSeconds + occurrence.durationSeconds, requestedSeconds))
    : occurrence.startSeconds;
  selectOccurrence(occurrence, scoreSeconds);
}

function action(command: string, payload?: Record<string, unknown>): void {
  if (surfaceSuspended.value) {
    const audioLeaseActive = Boolean(activeLeaseId) || activeLockIds.length > 0;
    const safeDuringAudioLease = ['score.pageSize', 'score.orientation', 'preview.displayMode', 'preview.openHelp', 'preview.savePdf'];
    if (snapshotInvalidated || !audioLeaseActive || !safeDuringAudioLease.includes(command)) return;
  }
  if (props.snapshot.progressionPresentation && command === 'preview.mode') return;
  if (command === 'preview.measureSelect') { selectMeasure(payload); return; }
  if (command === 'playback.play') {
    if (!playbackControls.value.available) announcePractice(playbackData.value.labels.practiceUnavailable || playbackData.value.labels.audioUnavailable);
    else { announcePractice(''); void playback.play(); }
    return;
  }
  if (command === 'playback.pause') { playback.pause(); return; }
  if (command === 'playback.stop') { playback.stopAndReprojectGuide(); announcePractice(''); return; }
  if (command === 'practice.setLoopStart') {
    if (!requirePractice()) return;
    const point = { occurrenceIndex: currentOccurrence()?.occurrenceIndex ?? -1, scoreSeconds: playback.currentPosition() };
    if (point.occurrenceIndex < 0 || !commitPracticeLoop({
      mode: 'ab', selectedOccurrenceIndex: point.occurrenceIndex, selectedScoreSeconds: point.scoreSeconds,
      range: { startSeconds: point.scoreSeconds }, abStart: point
    }, playbackData.value.labels.practiceASet)) announcePractice(playbackData.value.labels.practiceUnavailable);
    return;
  }
  if (command === 'practice.setLoopEnd') {
    if (!requirePractice()) return;
    const start = practiceLoopState.value.abStart;
    if (!start) {
      announcePractice(playbackData.value.labels.practiceARequired);
      return;
    }
    const end = { occurrenceIndex: currentOccurrence()?.occurrenceIndex ?? -1, scoreSeconds: playback.currentPosition() };
    if (end.occurrenceIndex < 0 || end.scoreSeconds <= start.scoreSeconds) {
      announcePractice(playbackData.value.labels.practiceInvalidEnd);
      return;
    }
    if (!commitPracticeLoop({ mode: 'ab', selectedOccurrenceIndex: end.occurrenceIndex,
      selectedScoreSeconds: end.scoreSeconds, range: { startSeconds: start.scoreSeconds, endSeconds: end.scoreSeconds },
      abStart: start, abEnd: end }, playbackData.value.labels.practiceLoopSet)) {
      announcePractice(playbackData.value.labels.practiceInvalidEnd);
    }
    return;
  }
  if (command === 'practice.clearLoop') {
    if (!requirePractice()) return;
    commitPracticeLoop({ mode: 'off' }, playbackData.value.labels.practiceLoopCleared);
    return;
  }
  if (command === 'preview.displayMode' && (payload?.value === 'single' || payload?.value === 'spread' || payload?.value === 'web')) {
    displayMode.value = payload.value;
    document.body.dataset.displayMode = payload.value;
    renderPlaybackOverlay();
    emitPreferences();
    return;
  }
  if (command === 'preview.countIn' && typeof payload?.value === 'boolean') {
    countInEnabled.value = payload.value;
    playback.setCountInEnabled(payload.value);
    emitPreferences();
    return;
  }
  if (command === 'preview.metronome' && typeof payload?.value === 'boolean') {
    metronomeEnabled.value = payload.value;
    playback.setMetronomeEnabled(payload.value);
    emitPreferences();
    return;
  }
  if (command === 'practice.speed' && typeof payload?.value === 'number') {
    if (!requirePractice()) return;
    practiceSpeed.value = Math.max(25, Math.min(200, Math.round(payload.value / 5) * 5));
    playback.setSpeed(practiceSpeed.value / 100);
    announcePractice('');
    emitPreferences();
    return;
  }
  if (command === 'practice.loopMode' && typeof payload?.value === 'string') {
    if (!requirePractice()) return;
    if (!['off', 'measure', 'section', 'ab'].includes(payload.value)) return;
    const mode = payload.value as PracticeLoopMode;
    if (mode === 'ab') {
      const { abStart, abEnd } = practiceLoopState.value;
      if (!abStart || !abEnd) {
        announcePractice(playbackData.value.labels.practiceARequired);
        return;
      }
      if (!commitPracticeLoop({ ...practiceLoopState.value, mode: 'ab',
        range: { startSeconds: abStart.scoreSeconds, endSeconds: abEnd.scoreSeconds } },
      playbackData.value.labels.practiceLoopSet)) announcePractice(playbackData.value.labels.practiceInvalidEnd);
      return;
    }
    if (mode === 'off') {
      commitPracticeLoop({ mode: 'off' }, playbackData.value.labels.practiceLoopCleared);
      return;
    }
    const selected = occurrenceForLoopMode();
    if (!selected) {
      announcePractice(playbackData.value.labels.practiceUnavailable);
      return;
    }
    if (mode === 'measure' || mode === 'section') {
      applyOccurrenceLoop(mode, selected);
    }
    return;
  }
  if (command === 'practice.follow' && typeof payload?.value === 'boolean') {
    if (!requirePractice()) return;
    followEnabled.value = payload.value;
    emitPreferences();
    return;
  }
  emit('action', { command, payload });
}

function performPlaybackAction(hostAction: string): void {
  if (hostAction === 'stop') { action('playback.stop'); return; }
  if (hostAction === 'togglePlayPause') {
    if (!playbackControls.value.available) {
      announcePractice(playbackData.value.labels.practiceUnavailable || playbackData.value.labels.audioUnavailable);
    } else if (playbackControls.value.playing) action('playback.pause');
    else action('playback.play');
    return;
  }
  if (!requirePractice()) return;
  if (hostAction === 'practiceSetLoopStart') action('practice.setLoopStart');
  else if (hostAction === 'practiceSetLoopEnd') action('practice.setLoopEnd');
  else if (hostAction === 'practiceClearLoop') action('practice.clearLoop');
  else if (hostAction === 'practiceSlower') action('practice.speed', { value: practiceSpeed.value - 5 });
  else if (hostAction === 'practiceFaster') action('practice.speed', { value: practiceSpeed.value + 5 });
}

async function onLeaseState(event: Event): Promise<void> {
  const detail = (event as CustomEvent<Record<string, unknown>>).detail;
  if (!detail || !Number.isSafeInteger(detail.leaseRevision)) return;
  leaseRevision = Number(detail.leaseRevision);
  activeLeaseId = detail.leaseId;
  activeLockIds = Array.isArray(detail.workspaceLockIds) ? detail.workspaceLockIds.filter((item): item is string => typeof item === 'string') : [];
  if (activeLeaseId || activeLockIds.length > 0) surfaceSuspended.value = true;
  const stopped = await playback.applyLeaseStateAndWait(Number(detail.leaseRevision), detail.leaseId, detail.workspaceLockIds);
  if (typeof detail.acknowledge === 'function') (detail.acknowledge as (stopped: boolean) => void)(stopped);
  if (stopped && !props.reloadLockId && activeLockIds.length === 0 && !activeLeaseId) {
    surfaceSuspended.value = false;
    pageCacheAwaitingLease = false;
  }
}

function onVscodeMessage(event: Event): void {
  const message = (event as CustomEvent<Record<string, unknown>>).detail;
  if (!message || typeof message.command !== 'string') return;
  if (surfaceSuspended.value && ![
    'previewEditStopRequest', 'progressionAudioLock', 'progressionAudioUnlock',
    'previewUiModeResult', 'previewVisualEditResult'
  ].includes(message.command)) return;
  const identity = props.snapshot.identity;
  const matchesIdentity = message.documentUri === identity.documentUri
    && message.documentVersion === identity.documentVersion
    && message.previewGeneration === identity.previewGeneration;
  const postHostMessage = (value: Record<string, unknown>) =>
    (window as Window & { guitarDslPostHostMessage?: (message: unknown) => void }).guitarDslPostHostMessage?.(value);
  if (message.command === 'requestReady') {
    postHostMessage({ command: 'previewDocumentReady', attemptId: props.snapshot.attemptId, ...identity });
    return;
  }
  if (message.command === 'previewViewportStateCheck' && typeof message.requestId === 'string' && matchesIdentity) {
    postHostMessage({ command: 'previewViewportStateCheckAcknowledged', requestId: message.requestId,
      ...identity, scrollTop: Math.max(0, Math.min(1_000_000, Math.floor(window.scrollY || document.documentElement.scrollTop || 0))) });
    return;
  }
  if (message.command === 'previewViewportStateRestore' && typeof message.requestId === 'string' && matchesIdentity
    && typeof message.scrollTop === 'number' && Number.isFinite(message.scrollTop) && message.scrollTop >= 0) {
    const requestId = message.requestId;
    const scrollTop = Math.min(1_000_000, Math.floor(message.scrollTop));
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      if (props.snapshot.identity.documentUri !== identity.documentUri
        || props.snapshot.identity.documentVersion !== identity.documentVersion
        || props.snapshot.identity.previewGeneration !== identity.previewGeneration) return;
      window.scrollTo(0, Math.min(scrollTop, Math.max(0, document.documentElement.scrollHeight - window.innerHeight)));
      postHostMessage({ command: 'previewViewportStateRestored', requestId, ...identity,
        scrollTop: Math.max(0, Math.min(1_000_000, Math.floor(window.scrollY || document.documentElement.scrollTop || 0))) });
    }));
    return;
  }
  if (message.command === 'previewModeDraftCheck' && typeof message.requestId === 'string'
    && message.documentUri === props.snapshot.identity.documentUri
    && message.documentVersion === props.snapshot.identity.documentVersion
    && message.previewGeneration === props.snapshot.identity.previewGeneration) {
    const binding = selectedBinding.value;
    const hasDraft = props.snapshot.mode === 'edit' && Boolean(binding) && editValueDirty.value
      && editValue.value !== String(binding?.expected ?? '');
    (window as Window & { guitarDslPostHostMessage?: (value: unknown) => void }).guitarDslPostHostMessage?.({
      command: 'previewModeDraftCheckAcknowledged', requestId: message.requestId, hasDraft,
      documentUri: props.snapshot.identity.documentUri, documentVersion: props.snapshot.identity.documentVersion,
      previewGeneration: props.snapshot.identity.previewGeneration
    });
    return;
  }
  if (message.command === 'previewUiModeResult' || message.command === 'previewVisualEditResult') {
    const identity = props.snapshot.identity;
    if (message.documentUri !== identity.documentUri || message.documentVersion !== identity.documentVersion
      || message.previewGeneration !== identity.previewGeneration) return;
    const reason = String(message.reason ?? '');
    if (message.command === 'previewUiModeResult') {
      previewEditStatus.value = message.success === true ? ''
        : reason === 'pendingDraft' ? labels.value.editPending
          : reason === 'stopFailed' ? labels.value.editStopFailed
            : reason === 'temporaryTransform' ? labels.value.editDisabled
              : labels.value.editStale;
    } else if (message.success === true) {
      previewEditStatus.value = labels.value.editApplied;
      editRejectedAsReadOnly.value = false;
    } else if (reason === 'staleSource' || reason === 'staleContext') previewEditStatus.value = labels.value.editStale;
    else if (reason === 'unsupportedTarget' || reason === 'diagnosticRegression') {
      previewEditStatus.value = labels.value.editReadOnly;
      editRejectedAsReadOnly.value = true;
    } else previewEditStatus.value = reason === 'stopFailed' ? labels.value.editStopFailed : labels.value.editFailed;
    if (message.command === 'previewVisualEditResult' && reason !== 'stopFailed') {
      void playback.unlockAfterStopAcknowledgement().then(unlocked => {
        if (unlocked && !pageCacheAwaitingLease && !activeLeaseId && activeLockIds.length === 0) {
          surfaceSuspended.value = false;
        }
      });
    }
    return;
  }
  if (message.command === 'progressionAudioLock' || message.command === 'progressionAudioUnlock') {
    activeLeaseId = message.command === 'progressionAudioLock' && typeof message.leaseId === 'string' ? message.leaseId : undefined;
    if (activeLeaseId) surfaceSuspended.value = true;
    const revision = ++leaseRevision;
    const leaseId = activeLeaseId;
    const identityAtRequest = { ...props.snapshot.identity };
    void playback.applyLeaseStateAndWait(revision, activeLeaseId, activeLockIds).then(stopped => {
      if (stopped && !activeLeaseId && activeLockIds.length === 0 && !pageCacheAwaitingLease) surfaceSuspended.value = false;
      if (stopped && leaseId && props.snapshot.identity.documentUri === identityAtRequest.documentUri
        && props.snapshot.identity.documentVersion === identityAtRequest.documentVersion
        && props.snapshot.identity.previewGeneration === identityAtRequest.previewGeneration) {
        (window as Window & { guitarDslPostHostMessage?: (value: unknown) => void }).guitarDslPostHostMessage?.({
          command: 'progressionAudioPreviewStopped', leaseId, ...identityAtRequest
        });
      }
    });
  } else if (message.command === 'playbackAction' && typeof message.action === 'string') performPlaybackAction(message.action);
  else if (message.command === 'previewEditStopRequest' && typeof message.requestId === 'string') {
    surfaceSuspended.value = true;
    const identity = props.snapshot.identity;
    void playback.stopAndLock().then(stopped => {
      (window as Window & { guitarDslPostHostMessage?: (value: unknown) => void }).guitarDslPostHostMessage?.({
        command: 'previewEditStopAcknowledged', requestId: message.requestId, stopped,
        documentUri: identity.documentUri, documentVersion: identity.documentVersion,
        previewGeneration: identity.previewGeneration
      });
    });
  }
}

function onInvalidated(event: Event): void {
  const detail = (event as CustomEvent<Record<string, unknown>>).detail;
  if (detail?.surface === 'preview') {
    snapshotInvalidated = true;
    surfaceSuspended.value = true;
    invalidationStopPromise = playback.stopAndLock();
  }
}

function onPageHide(event: PageTransitionEvent): void {
  surfaceSuspended.value = true;
  if (event.persisted) void playback.suspendForPageCache();
  else playback.dispose();
}

function onPageShow(event: PageTransitionEvent): void {
  if (!event.persisted) return;
  pageCacheAwaitingLease = true;
  surfaceSuspended.value = true;
  playback.resumeFromPageCache();
}

function onPagesAction(message: { command: string; payload?: Record<string, unknown> }): void {
  if (surfaceSuspended.value) return;
  if (message.command === 'preview.bindingSelect' && typeof message.payload?.id === 'string') {
    selectedBindingId.value = message.payload.id;
    const selected = selectedBinding.value;
    editValue.value = String(selected?.expected ?? '');
    editValueDirty.value = false;
    editRejectedAsReadOnly.value = false;
    if (selected?.kind === 'letReference' && props.snapshot.mode === 'edit') action('preview.editReference', { visualElementId: selected.id });
  } else action(message.command, message.payload);
}

function navigatePreviewMode(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-preview-ui-mode]'))
    .filter(button => !button.disabled);
  if (buttons.length === 0) return;
  const current = buttons.findIndex(button => button.dataset.previewUiMode === props.snapshot.mode);
  const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (current + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
  event.preventDefault();
  buttons[nextIndex].focus();
  buttons[nextIndex].click();
}

function bindingIsEditable(binding: Record<string, unknown> | undefined): boolean {
  return Boolean(binding && ['chord', 'rhythm', 'noteGroup', 'inlineNote', 'tab', 'lyric', 'melodyNote', 'melodyGroup', 'melodyRest'].includes(String(binding.kind)));
}
function isMelodyDuration(binding: Record<string, unknown> | undefined): boolean {
  return Boolean(binding && ['melodyNote', 'melodyGroup', 'melodyRest', 'noteGroup', 'inlineNote'].includes(String(binding.kind)));
}
function isTabChord(binding: Record<string, unknown> | undefined): boolean {
  return binding?.kind === 'tab' && Array.isArray(binding.subTokens) && binding.subTokens.length >= 2;
}
function isReadOnly(binding: Record<string, unknown> | undefined): boolean {
  return Boolean(binding && !['chord', 'rhythm', 'noteGroup', 'inlineNote', 'tab', 'lyric', 'melodyNote', 'melodyGroup', 'melodyRest', 'letReference'].includes(String(binding.kind)));
}
function markSelectedBinding(id: string): void {
  document.querySelectorAll('[data-visual-binding].preview-edit-selected').forEach(element => element.classList.remove('preview-edit-selected'));
  if (id) document.querySelectorAll('[data-visual-binding]').forEach(element => {
    if (element.getAttribute('data-visual-binding') === id) element.classList.add('preview-edit-selected');
  });
}
function submitVisualEdit(operation: string, data: Record<string, unknown> = {}, focusFallback = ''): void {
  if (surfaceSuspended.value || props.snapshot.progressionPresentation || !props.snapshot.canEdit || !selectedBinding.value) return;
  action('preview.visualEdit', { visualElementId: selectedBindingId.value, operation, data,
    scoreScrollTop: Math.max(0, Math.floor(window.scrollY || document.documentElement.scrollTop || 0)),
    focusedControlId: (document.activeElement as HTMLElement | null)?.id || focusFallback });
}
function applyVisualEdit(): void {
  const kind = selectedBinding.value?.kind;
  const operation = kind === 'chord' ? 'replaceChord'
    : kind === 'rhythm' ? 'replaceRhythmToken'
      : kind === 'tab' ? 'replaceTabToken'
        : kind === 'lyric' ? 'replaceLyric' : 'replaceMelodyToken';
  submitVisualEdit(operation, kind === 'chord' ? { name: editValue.value } : { text: editValue.value }, 'preview-edit-apply');
}
function selectVisualBinding(): void {
  const binding = selectedBinding.value;
  editValue.value = String(binding?.expected ?? '');
  editValueDirty.value = false;
  editRejectedAsReadOnly.value = false;
  markSelectedBinding(String(binding?.id ?? ''));
  if (binding?.kind === 'letReference' && props.snapshot.mode === 'edit') action('preview.editReference', { visualElementId: binding.id });
}
function onEditValueInput(): void {
  editValueDirty.value = editValue.value !== String(selectedBinding.value?.expected ?? '');
}
function onPitchButtonKeydown(event: KeyboardEvent, semitones: number): void {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat) submitVisualEdit('transposeMelody', { semitones });
}
function onEditPointerDown(event: PointerEvent): void {
  if (surfaceSuspended.value || !event.isPrimary || event.button !== 0 || props.snapshot.mode !== 'edit' || !props.snapshot.canEdit) return;
  const target = event.target instanceof Element ? event.target.closest('[data-visual-binding]') : null;
  const id = target?.getAttribute('data-visual-binding');
  const binding = editBindings.value.find(item => item.id === id);
  if (!target || !binding || binding.kind !== 'melodyNote') return;
  selectedBindingId.value = binding.id;
  selectVisualBinding();
  melodyPointerGesture = { pointerId: event.pointerId, bindingId: binding.id, startY: event.clientY };
  try { target.setPointerCapture(event.pointerId); } catch { /* Document-level handlers finish the gesture. */ }
}
function onEditPointerUp(event: PointerEvent): void {
  const gesture = melodyPointerGesture;
  if (!gesture || gesture.pointerId !== event.pointerId) return;
  melodyPointerGesture = undefined;
  if (props.snapshot.mode !== 'edit' || selectedBinding.value?.id !== gesture.bindingId) return;
  const delta = gesture.startY - event.clientY;
  if (Math.abs(delta) < 8) return;
  const semitones = Math.max(-11, Math.min(11, Math.round(delta / 12)));
  if (semitones !== 0) submitVisualEdit('transposeMelody', { semitones });
}
function onEditPointerCancel(event: PointerEvent): void {
  if (melodyPointerGesture?.pointerId === event.pointerId) melodyPointerGesture = undefined;
}

function onGuideState(state: { collapsed: boolean; melodyVisible: boolean; diagramsVisible: boolean;
  grid: PreviewPreferences['guideGrid']; startOccurrence: number }): void {
  guideState.value = state;
  document.body.classList.toggle('guide-collapsed', state.collapsed);
  document.body.classList.toggle('guide-melody-hidden', !state.melodyVisible);
  document.body.classList.toggle('guide-diagrams-hidden', !state.diagramsVisible);
  emitPreferences();
}

function disableFollowForManualNavigation(): void {
  if (props.snapshot.mode !== 'practice' || !followEnabled.value || surfaceSuspended.value) return;
  followEnabled.value = false;
  followProgrammaticTarget = null;
  emitPreferences();
}

function onPreviewScroll(): void {
  if (followProgrammaticTarget !== null && Math.abs((Number(window.scrollY) || 0) - followProgrammaticTarget) < 2) {
    followProgrammaticTarget = null;
    return;
  }
  disableFollowForManualNavigation();
}

function onPreviewKeydown(event: KeyboardEvent): void {
  const targetTag = String((event.target as HTMLElement | null)?.tagName || '').toUpperCase();
  if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(targetTag)) return;
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) disableFollowForManualNavigation();
}

function scrollFocusedControlIntoView(event: FocusEvent): void {
  if (event.target instanceof HTMLElement) event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

watch(() => props.preferences, value => {
  const preferences = normalizePreviewPreferences(value ?? DEFAULT_PREVIEW_PREFERENCES);
  displayMode.value = preferences.currentMode;
  document.body.dataset.displayMode = preferences.currentMode;
  countInEnabled.value = preferences.countInEnabled;
  metronomeEnabled.value = preferences.metronomeEnabled;
  practiceSpeed.value = preferences.practiceSpeed;
  followEnabled.value = preferences.followEnabled;
  guideState.value = { collapsed: preferences.guideCollapsed, melodyVisible: preferences.guideMelodyVisible,
    diagramsVisible: preferences.guideDiagramsVisible, grid: preferences.guideGrid,
    startOccurrence: preferences.guideCompactStartOccurrence };
  document.body.classList.toggle('guide-collapsed', preferences.guideCollapsed);
  document.body.classList.toggle('guide-melody-hidden', !preferences.guideMelodyVisible);
  document.body.classList.toggle('guide-diagrams-hidden', !preferences.guideDiagramsVisible);
  playback.setPracticeMode(props.snapshot.mode === 'practice');
  playback.setCountInEnabled(preferences.countInEnabled);
  playback.setMetronomeEnabled(preferences.metronomeEnabled);
  playback.setSpeed(props.snapshot.mode === 'practice' ? preferences.practiceSpeed / 100 : 1);
  renderPlaybackOverlay();
}, { flush: 'sync', immediate: true });

function syncBottomPanelsGeometry(): void {
  const body = document.body;
  const guide = document.getElementById('practice-guide-panel');
  const editRow = document.getElementById('preview-edit-row');
  const guideVisible = body.classList.contains('has-practice-guide');
  const guideHeight = guideVisible && guide ? Math.max(0, guide.getBoundingClientRect().height) : 0;
  const editHeight = editRow && !editRow.hidden ? Math.max(0, editRow.getBoundingClientRect().height) : 0;
  body.style.setProperty('--practice-guide-panel-height', `${guideHeight}px`);
  body.style.setProperty('--preview-edit-dock-height', `${editHeight}px`);
  body.classList.toggle('has-preview-edit-dock', editHeight > 0);
}

function toggleDisclosure(panelId: string, event: MouseEvent): void {
  const button = event.currentTarget as HTMLButtonElement;
  const panel = document.getElementById(panelId);
  if (!panel) return;
  const opening = panel.hidden;
  document.querySelectorAll<HTMLElement>('.toolbar-disclosure-panel').forEach(other => {
    if (other === panel || other.id === 'temporary-score-settings-panel') return;
    other.hidden = true;
    document.querySelector(`[aria-controls="${CSS.escape(other.id)}"]`)?.setAttribute('aria-expanded', 'false');
  });
  panel.hidden = !opening;
  button.setAttribute('aria-expanded', String(opening));
  if (opening) {
    const trigger = button.getBoundingClientRect();
    const width = Math.min(360, Math.max(0, window.innerWidth - 16));
    const panelHeight = Math.min(panel.scrollHeight, Math.max(0, window.innerHeight - 64));
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, trigger.right - width))}px`;
    panel.style.top = `${Math.max(56, Math.min(trigger.bottom + 4, window.innerHeight - panelHeight - 8))}px`;
  }
}
function onToolbarDisclosureKeydown(event: KeyboardEvent): void {
  if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  (event.currentTarget as HTMLButtonElement).click();
}

function closeToolbarDisclosures(): void {
  document.querySelectorAll<HTMLElement>('.toolbar-disclosure-panel').forEach(panel => {
    panel.hidden = true;
    document.querySelector(`[aria-controls="${CSS.escape(panel.id)}"]`)?.setAttribute('aria-expanded', 'false');
  });
}
function closeToolbarDisclosureOnFocusIn(event: FocusEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest('.toolbar-disclosure')) return;
  for (const id of ['playback-options-panel', 'view-export-panel']) {
    const panel = document.getElementById(id);
    panel?.setAttribute('hidden', '');
    document.querySelector(`[aria-controls="${CSS.escape(id)}"]`)?.setAttribute('aria-expanded', 'false');
  }
}
function closeDisclosureFromEscape(event: KeyboardEvent): void {
  const target = event.currentTarget as HTMLElement;
  const trigger = target.matches('[aria-controls]') ? target : undefined;
  const panel = trigger
    ? document.getElementById(trigger.getAttribute('aria-controls') ?? '')
    : target.closest<HTMLElement>('.toolbar-disclosure-panel');
  const button = trigger ?? (panel
    ? document.querySelector<HTMLButtonElement>(`[aria-controls="${CSS.escape(panel.id)}"]`)
    : null);
  if (!panel || panel.hidden || !button) return;
  event.preventDefault();
  closeToolbarDisclosures();
  button.focus();
}

window.addEventListener('guitardsl-preview-lease-state', onLeaseState);
window.addEventListener('guitardsl-surface-host-message', onVscodeMessage);
window.addEventListener('guitardsl-surface-invalidated', onInvalidated);
window.addEventListener('pagehide', onPageHide);
window.addEventListener('pageshow', onPageShow);
document.addEventListener('pointerdown', onEditPointerDown);
document.addEventListener('pointerup', onEditPointerUp);
document.addEventListener('pointercancel', onEditPointerCancel);
document.addEventListener('focusin', closeToolbarDisclosureOnFocusIn);
onMounted(() => {
  window.addEventListener('wheel', disableFollowForManualNavigation, { passive: true });
  window.addEventListener('touchmove', disableFollowForManualNavigation, { passive: true });
  window.addEventListener('keydown', onPreviewKeydown);
  window.addEventListener('scroll', onPreviewScroll, { passive: true });
});
let snapshotRestoreRevision = -1;
let snapshotRestoreTask: Promise<void> = Promise.resolve();
async function restoreSnapshotState(): Promise<void> {
  const revision = props.snapshot.revision;
  snapshotInvalidated = false;
  const modeChanged = props.snapshot.mode !== previousSnapshotMode;
  const documentChanged = props.snapshot.identity.documentUri !== previousSnapshotDocumentUri;
  previousSnapshotMode = props.snapshot.mode;
  previousSnapshotDocumentUri = props.snapshot.identity.documentUri;
  if (modeChanged || documentChanged) closeToolbarDisclosures();
  playback.setPracticeMode(props.snapshot.mode === 'practice');
  playback.setSpeed(props.snapshot.mode === 'practice' ? practiceSpeed.value / 100 : 1);
  playback.update(playbackData.value);
  previewEditStatus.value = '';
  editRejectedAsReadOnly.value = false;
  if (!props.snapshot.visualBindings?.some(item => item.id === selectedBindingId.value)) {
    selectedBindingId.value = '';
    editValue.value = '';
    editValueDirty.value = false;
  }
  if (props.playbackOwner === 'vscode' && !props.snapshot.playback?.requireProgressionAudioLeaseSync) {
    activeLeaseId = props.snapshot.playback?.progressionAudioLeaseId;
    playback.setLeaseState(++leaseRevision, activeLeaseId, activeLockIds);
    if (!pageCacheAwaitingLease && !activeLeaseId && activeLockIds.length === 0) surfaceSuspended.value = false;
  }
  await nextTick();
  if (props.snapshot.revision !== revision) return;
  const hints = props.snapshot.restoreHints;
  if (typeof hints?.visualElementId === 'string') {
    selectedBindingId.value = hints.visualElementId;
    editValue.value = String(selectedBinding.value?.expected ?? '');
    editValueDirty.value = false;
    markSelectedBinding(hints.visualElementId);
  }
  if (modeChanged) {
    editValue.value = String(selectedBinding.value?.expected ?? '');
    editValueDirty.value = false;
  }
  const focusId = typeof hints?.visualEditFocusId === 'string' ? hints.visualEditFocusId
    : typeof hints?.focusControl === 'string' ? hints.focusControl : undefined;
  const scrollTop = typeof hints?.scoreScrollTop === 'number' && Number.isFinite(hints.scoreScrollTop)
    ? Math.max(0, Math.min(1_000_000, Math.floor(hints.scoreScrollTop))) : undefined;
  if (scrollTop !== undefined || focusId) {
    await nextTick();
    if (props.snapshot.revision !== revision) return;
  }
  syncBottomPanelsGeometry();
  if (scrollTop !== undefined || focusId) {
    await new Promise<void>(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    if (props.snapshot.revision !== revision) return;
  }
  if (scrollTop !== undefined) {
    window.scrollTo(0, Math.min(scrollTop, Math.max(0, document.documentElement.scrollHeight - window.innerHeight)));
  }
  if (focusId) {
    document.getElementById(focusId)?.focus({ preventScroll: true });
  }
  if (!pageCacheAwaitingLease && props.playbackOwner === 'vscode' && !activeLeaseId && activeLockIds.length === 0) {
    surfaceSuspended.value = false;
  }
}
async function whenSnapshotApplied(revision: number): Promise<void> {
  if (snapshotRestoreRevision === revision) await snapshotRestoreTask;
  if (!await invalidationStopPromise) throw new Error('Preview playback did not stop after snapshot invalidation.');
}
function stopForReload(lockId: string): Promise<boolean> {
  if (props.playbackOwner !== 'web' || props.reloadLockId !== lockId) return Promise.resolve(false);
  surfaceSuspended.value = true;
  return playback.stopForReload(lockId);
}
function releaseReloadLock(lockId: string): void {
  playback.releaseReloadLock(lockId);
  surfaceSuspended.value = true;
}
watch(() => props.reloadLockId, lockId => {
  if (lockId) void stopForReload(lockId);
}, { flush: 'sync', immediate: true });
defineExpose({ whenSnapshotApplied, stopForReload, releaseReloadLock });
watch(() => props.snapshot.revision, () => {
  snapshotRestoreRevision = props.snapshot.revision;
  snapshotRestoreTask = restoreSnapshotState();
}, { flush: 'sync', immediate: true });
watch([
  () => props.snapshot.identity.documentUri,
  () => props.snapshot.identity.documentVersion
], () => {
  selectedBindingId.value = '';
  editValue.value = '';
  editValueDirty.value = false;
  practiceLoopState.value = { mode: 'off' };
  melodyPointerGesture = undefined;
}, { flush: 'sync', immediate: true });
watch(() => props.snapshot, snapshot => {
  const body = document.body;
  body.dataset.displayMode ||= displayMode.value;
  body.dataset.previewDocumentUri = snapshot.identity.documentUri;
  body.dataset.previewDocumentVersion = String(snapshot.identity.documentVersion);
  body.dataset.previewGeneration = String(snapshot.identity.previewGeneration);
  body.dataset.previewUiMode = snapshot.mode;
  playback.setPracticeMode(snapshot.mode === 'practice');
  playback.setSpeed(snapshot.mode === 'practice' ? practiceSpeed.value / 100 : 1);
  body.dataset.previewProgressionSessionGeneration = snapshot.progressionPresentation
    ? String(snapshot.progressionPresentation.sessionGeneration) : '';
  body.dataset.previewProgressionCandidateId = snapshot.progressionPresentation?.candidateId ?? '';
  body.dataset.previewProgressionSide = snapshot.progressionPresentation?.side ?? '';
  body.dataset.previewProgressionCanEdit = String(snapshot.progressionPresentation?.canEdit ?? snapshot.canEdit);
  body.dataset.previewEditMode = String(snapshot.mode === 'edit');
  body.dataset.previewEditAvailable = String(snapshot.canEdit);
  body.dataset.pageSize = snapshot.pageSize;
  body.dataset.orientation = snapshot.orientation;
  body.classList.toggle('preview-edit-mode', snapshot.mode === 'edit');
  body.classList.toggle('has-preview-edit-dock', snapshot.mode === 'edit');
  body.classList.toggle('has-practice-row', snapshot.mode === 'practice');
  body.classList.toggle('has-practice-guide', snapshot.mode === 'practice' && Boolean(snapshot.practiceGuide));
  document.documentElement.lang = snapshot.locale;
  void nextTick(() => syncBottomPanelsGeometry());
}, { flush: 'sync', immediate: true });
watch(() => props.snapshot.mode, async () => {
  await nextTick();
  if (guideResizeObserver) guideResizeObserver.disconnect();
  const guide = document.getElementById('practice-guide-panel');
  if (guide && typeof ResizeObserver !== 'undefined') {
    guideResizeObserver = new ResizeObserver(syncBottomPanelsGeometry);
    guideResizeObserver.observe(guide);
  }
  syncBottomPanelsGeometry();
}, { flush: 'post', immediate: true });
onBeforeUnmount(() => {
  window.removeEventListener('guitardsl-preview-lease-state', onLeaseState);
  window.removeEventListener('guitardsl-surface-host-message', onVscodeMessage);
  window.removeEventListener('guitardsl-surface-invalidated', onInvalidated);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  document.removeEventListener('pointerdown', onEditPointerDown);
  document.removeEventListener('pointerup', onEditPointerUp);
  document.removeEventListener('pointercancel', onEditPointerCancel);
  document.removeEventListener('focusin', closeToolbarDisclosureOnFocusIn);
  window.removeEventListener('wheel', disableFollowForManualNavigation);
  window.removeEventListener('touchmove', disableFollowForManualNavigation);
  window.removeEventListener('keydown', onPreviewKeydown);
  window.removeEventListener('scroll', onPreviewScroll);
  guideResizeObserver?.disconnect();
  if (playbackFrame !== undefined) window.cancelAnimationFrame(playbackFrame);
  playbackFrame = undefined;
  playbackOverlay.remove();
  playback.dispose();
});
</script>

<template>
  <div class="preview-document" :style="{ '--preview-sheet-max-width': `${snapshot.dimensions?.sheetMaxWidthPx ?? 794}px`, '--preview-continuous-max-width': `${snapshot.dimensions?.continuousMaxWidthPx ?? 794}px` }">
    <div id="playback-data" hidden>{{ playbackDataJson }}</div>
    <template v-if="hasDocument && !props.invalidated">
    <div class="toolbar-container" role="group" :aria-label="labels.transportGroup">
      <PlaybackControls :state="playbackControls" :labels="labels" @action="action" @seek="playback.seekTo($event)" />
      <div id="toolbar-actions" class="toolbar-actions" @focusin="scrollFocusedControlIntoView">
        <div class="preview-mode-control" id="preview-mode-control" role="group" :aria-label="labels.modeGroup" @keydown="navigatePreviewMode">
          <button v-for="mode in ['normal', 'edit', 'practice'] as const" :id="`preview-mode-${mode}`" :key="mode"
            class="preview-mode-choice" type="button" :data-preview-ui-mode="mode" :aria-pressed="String(snapshot.mode === mode)"
            :aria-label="labels[mode]" :tabindex="snapshot.mode === mode ? 0 : -1" :title="labels[mode]"
            :disabled="mode === 'practice' && !playbackControls.available"
            @click="action('preview.mode', { mode })">{{ labels[mode] }}</button>
        </div>
        <label class="preview-mode-compact" for="preview-mode-select">
          <select id="preview-mode-select" :aria-label="labels.modeGroup" :value="snapshot.mode" @change="action('preview.mode', { mode: ($event.target as HTMLSelectElement).value })">
            <option value="normal">{{ labels.modeCompact }}: {{ labels.normal }}</option>
            <option value="edit" :disabled="!snapshot.canEdit">{{ labels.modeCompact }}: {{ labels.edit }}</option>
            <option value="practice" :disabled="!playbackControls.available">{{ labels.modeCompact }}: {{ labels.practice }}</option>
          </select>
        </label>
        <div class="toolbar-disclosure">
          <button class="toolbar-action" id="playback-options-toggle" type="button" aria-expanded="false" aria-controls="playback-options-panel"
            :aria-label="labels.playbackOptionsTitle" :title="labels.playbackOptionsTitle" @click="toggleDisclosure('playback-options-panel', $event)" @keydown="onToolbarDisclosureKeydown" @keydown.esc="closeDisclosureFromEscape"><span aria-hidden="true">⚙</span> <span class="toolbar-action-label">{{ labels.playbackOptions }}</span></button>
          <div class="toolbar-disclosure-panel" id="playback-options-panel" role="group" :aria-label="labels.playbackOptions" hidden @keydown.esc="closeDisclosureFromEscape">
            <label class="playback-toggle"><input id="count-in-toggle" type="checkbox" :checked="countInEnabled" @change="action('preview.countIn', { value: ($event.target as HTMLInputElement).checked })">{{ labels.countIn }}</label>
            <label class="playback-toggle"><input id="metronome-toggle" type="checkbox" :checked="metronomeEnabled" @change="action('preview.metronome', { value: ($event.target as HTMLInputElement).checked })">{{ labels.metronome }}</label>
          </div>
        </div>
        <div class="toolbar-disclosure">
          <button class="toolbar-action" id="view-export-toggle" type="button" aria-expanded="false" aria-controls="view-export-panel"
            :aria-label="labels.viewAndExportTitle" :title="labels.viewAndExportTitle" @click="toggleDisclosure('view-export-panel', $event)" @keydown="onToolbarDisclosureKeydown" @keydown.esc="closeDisclosureFromEscape"><span aria-hidden="true">▤</span> <span class="toolbar-action-label">{{ labels.viewAndExport }}</span></button>
          <div class="toolbar-disclosure-panel" id="view-export-panel" role="group" :aria-label="labels.viewAndExport" hidden @keydown.esc="closeDisclosureFromEscape">
            <div class="toolbar-panel-section">
              <span class="toolbar-panel-label">{{ labels.view }}</span>
              <div class="segmented-control">
                <button v-for="mode in ['single', 'spread', 'web'] as const" :key="mode" class="tool-btn" :class="{ active: displayMode === mode }" type="button" :data-mode="mode" :aria-pressed="String(displayMode === mode)" :title="labels[`${mode}Title`]" @click="action('preview.displayMode', { value: mode })">{{ labels[mode] }}</button>
              </div>
            </div>
            <div class="toolbar-panel-section">
              <label class="toolbar-panel-label" for="select-page-size">{{ labels.paper }}</label>
              <select id="select-page-size" class="tool-select" :value="snapshot.pageSize" :title="labels.paperTitle" @change="action('score.pageSize', { value: ($event.target as HTMLSelectElement).value })">
                <option v-for="size in ['A4', 'A3', 'A5', 'B4', 'B5', 'Letter']" :key="size" :value="size">{{ labels[`paper${size}`] }}</option>
              </select>
              <span class="toolbar-panel-label">{{ labels.orientation }}</span>
              <div class="segmented-control">
                <button id="orientation-portrait" class="tool-btn" :class="{ active: snapshot.orientation === 'portrait' }" type="button" data-orientation="portrait" :aria-pressed="String(snapshot.orientation === 'portrait')" :title="labels.portraitTitle" @click="action('score.orientation', { value: 'portrait' })">{{ labels.portrait }}</button>
                <button id="orientation-landscape" class="tool-btn" :class="{ active: snapshot.orientation === 'landscape' }" type="button" data-orientation="landscape" :aria-pressed="String(snapshot.orientation === 'landscape')" :title="labels.landscapeTitle" @click="action('score.orientation', { value: 'landscape' })">{{ labels.landscape }}</button>
              </div>
              <button class="toolbar-action btn-pdf" id="btn-save-pdf" type="button" :title="labels.savePdfTitle" :aria-label="labels.savePdfTitle" @click="action('preview.savePdf')">{{ labels.savePdf }}</button>
            </div>
          </div>
        </div>
        <button class="toolbar-action btn-help" id="btn-help" type="button" :title="labels.helpTitle" :aria-label="labels.helpTitle" @click="action('preview.openHelp')"><span aria-hidden="true">?</span><span class="toolbar-action-label"> {{ labels.help }}</span></button>
      </div>
    </div>

    <div class="preview-edit-row" id="preview-edit-row" role="group" :aria-label="labels.editMode" :hidden="snapshot.mode !== 'edit'">
      <span class="preview-edit-instruction" id="preview-edit-instruction" :hidden="editBindings.length > 0">{{ labels.editInstruction }}</span>
      <label for="preview-edit-target">{{ labels.editTarget }}</label>
      <select id="preview-edit-target" v-model="selectedBindingId" :aria-label="labels.editTarget" :disabled="!snapshot.canEdit || editBindings.length === 0" @change="selectVisualBinding">
        <option v-for="binding in editBindings" :key="String(binding.id)" :value="String(binding.id)">L{{ Number(binding.line) + 1 }}:{{ Number(binding.startCol) + 1 }} · {{ String(binding.kind) }} · {{ String(binding.expected) }}</option>
      </select>
      <label id="preview-edit-value-label" for="preview-edit-value">{{ labels.editValue }}</label>
      <input id="preview-edit-value" v-model="editValue" type="text" maxlength="256" autocomplete="off" :disabled="!snapshot.canEdit || !bindingIsEditable(selectedBinding) || editRejectedAsReadOnly" @input="onEditValueInput">
      <div id="preview-edit-melody-controls" class="preview-edit-controls" role="group" :aria-label="labels.editMode" :hidden="!isMelodyDuration(selectedBinding)">
        <button class="toolbar-action" id="preview-edit-pitch-down" type="button" :aria-label="labels.pitchDown" :disabled="editRejectedAsReadOnly" :hidden="selectedBinding?.kind !== 'melodyNote'" @click="submitVisualEdit('transposeMelody', { semitones: -1 })" @keydown.enter="onPitchButtonKeydown($event, -1)">{{ labels.pitchDown }}</button>
        <button class="toolbar-action" id="preview-edit-pitch-up" type="button" :aria-label="labels.pitchUp" :disabled="editRejectedAsReadOnly" :hidden="selectedBinding?.kind !== 'melodyNote'" @click="submitVisualEdit('transposeMelody', { semitones: 1 })" @keydown.enter="onPitchButtonKeydown($event, 1)">{{ labels.pitchUp }}</button>
        <button class="toolbar-action" id="preview-edit-duration-longer" type="button" :aria-label="labels.durationLonger" :disabled="editRejectedAsReadOnly" @click="submitVisualEdit('changeDuration', { direction: 'longer' })">{{ labels.durationLonger }}</button>
        <button class="toolbar-action" id="preview-edit-duration-shorter" type="button" :aria-label="labels.durationShorter" :disabled="editRejectedAsReadOnly" @click="submitVisualEdit('changeDuration', { direction: 'shorter' })">{{ labels.durationShorter }}</button>
      </div>
      <button class="toolbar-action" id="preview-edit-apply" type="button" :disabled="!snapshot.canEdit || !bindingIsEditable(selectedBinding) || editRejectedAsReadOnly" @click="applyVisualEdit">{{ labels.applyEdit }}</button>
      <button class="toolbar-action" id="preview-edit-insert" type="button" :disabled="!snapshot.canEdit || !bindingIsEditable(selectedBinding) || editRejectedAsReadOnly" :hidden="!selectedBinding || !bindingIsEditable(selectedBinding)" @click="submitVisualEdit('insertToken', { text: editValue })">{{ labels.insertToken }}</button>
      <button class="toolbar-action" id="preview-edit-delete" type="button" :disabled="!snapshot.canEdit || !bindingIsEditable(selectedBinding) || editRejectedAsReadOnly" :hidden="!selectedBinding || !bindingIsEditable(selectedBinding)" @click="submitVisualEdit('deleteToken')">{{ labels.deleteToken }}</button>
      <button class="toolbar-action" id="preview-edit-add-tab-note" type="button" :disabled="editRejectedAsReadOnly" :hidden="!isTabChord(selectedBinding)" @click="submitVisualEdit('addTabChordNote', { note: editValue })">{{ labels.addTabNote }}</button>
      <button class="toolbar-action" id="preview-edit-delete-tab-note" type="button" :disabled="editRejectedAsReadOnly" :hidden="!isTabChord(selectedBinding)" @click="submitVisualEdit('deleteTabChordNote', { note: editValue })">{{ labels.deleteTabNote }}</button>
      <button class="toolbar-action" id="preview-edit-open-source" type="button" :disabled="!selectedBinding" :hidden="!isReadOnly(selectedBinding) && !editRejectedAsReadOnly" @click="action('preview.openSource', { visualElementId: selectedBinding?.id })">{{ labels.openSource }}</button>
      <span class="preview-edit-status" id="preview-edit-status" role="status" aria-live="polite">{{ previewEditStatus || (!snapshot.canEdit ? labels.editDisabled : selectedBinding?.kind === 'letReference' ? labels.editReferenceChoice : isTabChord(selectedBinding) ? labels.tabChordHint : isReadOnly(selectedBinding) ? labels.editReadOnly : '') }}</span>
    </div>

    <ScoreSettings :snapshot="snapshot" @action="emit('action', $event)" />
    <div class="practice-toolbar" id="practice-toolbar" role="group" :aria-label="labels.practice">
      <label class="practice-control-label">{{ labels.practiceSpeed }}
        <select id="practice-speed" class="practice-select" :value="practiceSpeed" :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @change="action('practice.speed', { value: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="speed in Array.from({ length: 36 }, (_, index) => 25 + index * 5)" :key="speed" :value="speed">{{ speed }}%</option>
        </select>
      </label>
      <label class="practice-control-label">{{ labels.practiceLoop }}
        <select id="practice-loop" class="practice-select" :value="practiceLoopState.mode"
          :data-selected-occurrence-index="practiceLoopState.selectedOccurrenceIndex ?? ''"
          :data-selected-score-seconds="practiceLoopState.selectedScoreSeconds ?? ''"
          :data-loop-start-seconds="practiceLoopState.range?.startSeconds ?? ''"
          :data-loop-end-seconds="practiceLoopState.range?.endSeconds ?? ''"
          :data-ab-start-occurrence-index="practiceLoopState.abStart?.occurrenceIndex ?? ''"
          :data-ab-end-occurrence-index="practiceLoopState.abEnd?.occurrenceIndex ?? ''"
          :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @change="action('practice.loopMode', { value: ($event.target as HTMLSelectElement).value })">
          <option value="off">{{ labels.practiceLoopOff }}</option><option value="measure">{{ labels.practiceLoopMeasure }}</option>
          <option value="section">{{ labels.practiceLoopSection }}</option><option value="ab">{{ labels.practiceLoopAB }}</option>
        </select>
      </label>
      <button class="practice-button" id="practice-set-a" type="button" :title="labels.practiceSetA" :aria-label="labels.practiceSetA" :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @click="action('practice.setLoopStart')">{{ labels.practiceA }}</button>
      <button class="practice-button" id="practice-set-b" type="button" :title="labels.practiceSetB" :aria-label="labels.practiceSetB" :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @click="action('practice.setLoopEnd')">{{ labels.practiceB }}</button>
      <button class="practice-button" id="practice-clear-loop" type="button" :title="labels.practiceClear" :aria-label="labels.practiceClear" :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @click="action('practice.clearLoop')">{{ labels.practiceClear }}</button>
      <button class="practice-button" id="practice-follow" type="button" :aria-pressed="String(followEnabled)" :title="labels.practiceFollowTitle" :aria-label="labels.practiceFollowTitle" :disabled="!playbackControls.available || snapshot.mode !== 'practice'" @click="action('practice.follow', { value: !followEnabled })">{{ labels.practiceFollow }}</button>
      <span class="practice-status" id="practice-status" role="status" aria-live="polite">{{ practiceNotice || playbackData.error || '' }}</span>
    </div>
    <PracticeGuide v-if="snapshot.practiceGuide" :model="snapshot.practiceGuide" :labels="playbackData.labels" :initial-state="guideState" :position="playbackControls.position ?? 0" :speed="practiceSpeed / 100" :active="snapshot.mode === 'practice'" :playing="playbackControls.playing" :overlay-visible="playbackControls.overlayVisible" :current-occurrence-index="playbackControls.occurrenceIndex" :seek-revision="playbackControls.seekRevision" :reprojection-revision="playbackControls.reprojectionRevision" @state-change="onGuideState" @action="action" />
    <div class="playback-error" id="playback-error" role="status" aria-live="polite" aria-atomic="true">{{ playbackData.error ?? '' }}</div>
    <ScorePages :pages="snapshot.pages" :continuous-svg="snapshot.continuousSvg" @action="onPagesAction" />
    </template>
    <div v-else-if="props.invalidated" class="preview-empty" aria-hidden="true" aria-busy="true" style="min-height: 50vh"></div>
    <p v-else class="preview-empty" role="status" :aria-label="snapshot.title" style="font: 14px system-ui; padding: 24px; color: #6b7280">{{ snapshot.title }}</p>
  </div>
</template>
