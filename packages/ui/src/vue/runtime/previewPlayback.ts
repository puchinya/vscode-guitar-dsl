import type { PlaybackHtmlData } from '../../previewHtml';
import type { PlaybackControlState } from './playback';
import {
  DEFAULT_GUITAR_CHUNK_FRAMES,
  GuitarPhysDuoRenderer,
  PRE_EVENT_LEAD_SECONDS,
  type GuitarPhysInstrumentConfig
} from './guitarPhysAudio';
import { hasGuitarPhysWasmSource, loadGuitarPhysWasmModule } from './guitarPhysWasm';

type PlaybackEvent = PlaybackHtmlData['events'][number];
type ScheduledNode = {
  source: OscillatorNode | AudioBufferSourceNode;
  gain: GainNode;
  category: 'guitar' | 'metronome' | 'count-in';
  when: number;
  volume: number;
  attackEnd: number;
  releaseStart: number;
  endTime: number;
  cancelAt?: number;
};

const MASTER_GAIN_LEVEL = 0.85;
const CLICK_VOLUME = 0.15;
const RENDER_LOOKAHEAD_SECONDS = 0.14;
const EVENT_LOOKAHEAD_SECONDS = RENDER_LOOKAHEAD_SECONDS + PRE_EVENT_LEAD_SECONDS;
const GUITAR_CHUNK_FRAMES = DEFAULT_GUITAR_CHUNK_FRAMES;

/** One lazy AudioContext and one scheduler for a mounted Preview surface. */
export class PreviewPlaybackController {
  private data: PlaybackHtmlData;
  private context: AudioContext | undefined;
  private masterGain: GainNode | undefined;
  private synth: GuitarPhysDuoRenderer | undefined;
  private scheduler: number | undefined;
  private readonly activeNodes = new Set<ScheduledNode>();
  private transport: 'stopped' | 'counting-in' | 'playing' | 'paused' | 'ended' = 'stopped';
  private position = 0;
  private overlayVisible = false;
  private anchorAudioTime = 0;
  private anchorScoreTime = 0;
  private cursorAudioTime = 0;
  private cursorScoreTime = 0;
  private startPending = false;
  private seekRevision = 0;
  private reprojectionRevision = 0;
  private playIntentGeneration = 0;
  private disposed = false;
  private pageCacheSuspended = false;
  private stopLockPromise: Promise<boolean> | undefined;
  private reloadLockId: string | undefined;
  private reloadClosePromise: Promise<boolean> | undefined;
  private locked = true;
  private synchronized = false;
  private leaseRevision = -1;
  private loopStartSeconds: number | undefined;
  private loopEndSeconds: number | undefined;
  private tieRestartPending = false;
  private speed = 1;
  private countInEnabled = false;
  private metronomeEnabled = false;
  private practiceMode = false;
  private onChange: (state: PlaybackControlState) => void;

  constructor(data: PlaybackHtmlData, onChange: (state: PlaybackControlState) => void) {
    this.data = data;
    this.onChange = onChange;
    this.publish();
  }

  /** Prepare the existing transport during a user gesture without opening its playback gate. */
  prepareFromGesture(): void {
    if (this.disposed || this.pageCacheSuspended || this.reloadLockId || this.reloadClosePromise) return;
    try {
      if (!this.context || this.context.state === 'closed') {
        const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Constructor) return;
        this.context = new Constructor();
        this.masterGain = this.context.createGain();
        this.masterGain.gain.value = 0;
        this.masterGain.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
      if (hasGuitarPhysWasmSource()) void loadGuitarPhysWasmModule().catch(() => {});
    } catch { /* Playback remains locked if audio is unavailable. */ }
  }

  update(data: PlaybackHtmlData): void {
    if (this.disposed) return;
    this.stop();
    this.data = data;
    this.position = 0;
    this.overlayVisible = false;
    this.loopStartSeconds = undefined;
    this.loopEndSeconds = undefined;
    this.transport = 'stopped';
    this.synchronized = false;
    this.locked = true;
    this.publish();
  }

  async play(): Promise<void> {
    if (this.disposed || this.pageCacheSuspended || this.reloadLockId || this.reloadClosePromise || this.stopLockPromise || this.locked || !this.synchronized || !this.data.available || this.startPending
      || this.isAdvancing()) return;
    const playIntent = ++this.playIntentGeneration;
    const timeline = this.data;
    this.startPending = true;
    this.publish();
    try {
      const context = await this.ensureContext(playIntent, timeline);
      if (!context || !this.isCurrentPlayIntent(playIntent, timeline, context)) return;
      this.cancelScheduledNodes();
      const duration = Math.max(0, Number(this.data.durationSeconds) || 0);
      const transportBeforeStart = this.transport;
      this.position = Math.max(0, Math.min(duration, this.transport === 'ended' ? 0 : this.position));
      const loopStart = this.loopStartSeconds;
      const loopEnd = this.loopEndSeconds;
      if (loopStart !== undefined && loopEnd !== undefined && (this.position < loopStart || this.position >= loopEnd)) this.position = loopStart;
      this.anchorScoreTime = this.position;
      const countInData = this.countInForPosition(this.position);
      const shouldCountIn = this.countInEnabled && transportBeforeStart === 'stopped'
        && (this.practiceMode || this.position === 0);
      const countInSeconds = shouldCountIn
        ? Math.max(0, Number(countInData.countInDurationSeconds) || 0) / this.speed : 0;
      this.anchorAudioTime = context.currentTime + 0.025 + countInSeconds;
      if (countInSeconds > 0) {
        for (const click of countInData.countInClicks ?? []) {
          const when = context.currentTime + 0.025 + Math.max(0, Number(click.timeSeconds) || 0) / this.speed;
          this.scheduleTone(context, when, 0.03 / this.speed, click.accent ? 1000 : 700, 'sine', CLICK_VOLUME, 'count-in');
        }
      }
      this.cursorAudioTime = this.anchorAudioTime;
      this.cursorScoreTime = this.position;
      this.tieRestartPending = this.hasLoopRange() && Math.abs(this.position - this.loopStartSeconds!) < 0.000001;
      this.synth?.startStream(this.anchorAudioTime);
      this.transport = countInSeconds > 0 ? 'counting-in' : 'playing';
      this.overlayVisible = true;
      this.startScheduler();
    } catch {
      if (this.isCurrentPlayIntent(playIntent, timeline)) {
        this.transport = 'stopped';
        this.overlayVisible = false;
      }
    } finally {
      if (this.playIntentGeneration === playIntent) {
        this.startPending = false;
        this.publish();
      }
    }
  }

  pause(): void {
    if (!this.isAdvancing()) return;
    this.position = this.currentScoreTime();
    this.clearScheduler();
    this.cancelScheduledNodes();
    this.transport = 'paused';
    this.overlayVisible = true;
    this.publish();
  }

  stop(): void {
    this.resetTransport(false);
  }

  stopAndReprojectGuide(): void {
    this.resetTransport(true);
  }

  /** Stop and close audio for a web surface reload without disposing the controller. */
  stopForReload(lockId: string): Promise<boolean> {
    if (this.disposed || !lockId || this.reloadLockId && this.reloadLockId !== lockId) return Promise.resolve(false);
    if (this.reloadLockId === lockId && this.reloadClosePromise) return this.reloadClosePromise;
    this.reloadLockId = lockId;
    this.locked = true;
    this.synchronized = false;
    this.stop();
    const context = this.context;
    const gain = this.masterGain;
    const previousClose = this.reloadClosePromise;
    const stopping = (async () => {
      try {
        if (previousClose && !await previousClose) return false;
        if (gain && context && context.state !== 'closed') {
          gain.gain.cancelScheduledValues(context.currentTime);
          gain.gain.setValueAtTime(0, context.currentTime);
        }
        this.synth?.resetState();
        if (context && context.state !== 'closed') await context.close();
        if (context && context.state !== 'closed') return false;
        if (this.context === context) {
          this.synth?.dispose();
          this.synth = undefined;
          this.context = undefined;
          this.masterGain = undefined;
        }
        return !this.disposed;
      } catch {
        return false;
      }
    })();
    this.reloadClosePromise = stopping;
    return stopping.then(stopped => stopped && this.reloadLockId === lockId);
  }

  releaseReloadLock(lockId: string): void {
    if (this.reloadLockId !== lockId) return;
    this.reloadLockId = undefined;
    const closing = this.reloadClosePromise;
    if (closing) void closing.then(() => {
      if (this.reloadClosePromise === closing) this.reloadClosePromise = undefined;
    });
    this.locked = true;
    this.synchronized = false;
    this.stop();
  }

  private resetTransport(reprojectGuide: boolean): void {
    this.playIntentGeneration += 1;
    this.startPending = false;
    this.clearScheduler();
    this.cancelScheduledNodes();
    this.position = this.hasLoopRange() ? this.loopStartSeconds! : 0;
    this.anchorScoreTime = this.position;
    this.cursorAudioTime = 0;
    this.cursorScoreTime = 0;
    this.transport = 'stopped';
    this.overlayVisible = false;
    if (reprojectGuide) this.reprojectionRevision += 1;
    this.publish();
  }

  /** Close the playback gate and wait until Web Audio can no longer render sound. */
  stopAndLock(): Promise<boolean> {
    this.locked = true;
    this.synchronized = false;
    this.stop();
    if (this.stopLockPromise) return this.stopLockPromise;
    const stopping = this.finishStopAndLock();
    this.stopLockPromise = stopping;
    void stopping.finally(() => {
      if (this.stopLockPromise === stopping) this.stopLockPromise = undefined;
    });
    return stopping;
  }

  private async finishStopAndLock(): Promise<boolean> {
    const context = this.context;
    this.synth?.resetState();
    if (!context || context.state === 'closed') return true;
    const currentState = (): AudioContextState => context.state;
    try {
      if (context.state === 'running') await context.suspend();
      if (currentState() !== 'suspended' && currentState() !== 'closed') return false;
      if (currentState() === 'suspended') {
        const now = context.currentTime;
        if (this.masterGain) {
          this.masterGain.gain.cancelScheduledValues(now);
          this.masterGain.gain.setValueAtTime(0, now);
        }
        for (const node of [...this.activeNodes]) {
          try { node.source.stop(now); } catch { /* already stopped */ }
          try { node.source.disconnect(); } catch { /* already disconnected */ }
          try { node.gain.disconnect(); } catch { /* already disconnected */ }
          this.activeNodes.delete(node);
        }
      }
      return currentState() === 'suspended' || currentState() === 'closed';
    } catch {
      return false;
    }
  }

  async applyLeaseStateAndWait(revision: number, leaseId: unknown, lockIds: unknown): Promise<boolean> {
    if (this.disposed || this.reloadLockId || !Number.isSafeInteger(revision) || revision < this.leaseRevision
      || !Array.isArray(lockIds) || !lockIds.every(item => typeof item === 'string')) return false;
    const closing = this.reloadClosePromise;
    if (closing && !await closing) return false;
    if (this.disposed || this.reloadLockId || revision < this.leaseRevision) return false;
    const locked = (typeof leaseId === 'string' && leaseId.length > 0) || lockIds.length > 0;
    if (locked) {
      this.leaseRevision = revision;
      this.locked = true;
      this.synchronized = false;
      if (!await this.stopAndLock()) return false;
      if (this.disposed || revision !== this.leaseRevision) return false;
      this.synchronized = true;
      this.publish();
      return true;
    }
    this.leaseRevision = revision;
    const pendingStop = this.stopLockPromise;
    if (pendingStop && !await pendingStop) return false;
    if (this.disposed || this.reloadLockId || revision !== this.leaseRevision) return false;
    this.locked = false;
    this.synchronized = true;
    this.publish();
    return true;
  }

  /** Reopen playback after a host accepted the local Stop acknowledgement. */
  async unlockAfterStopAcknowledgement(): Promise<boolean> {
    if (this.disposed || this.pageCacheSuspended || this.reloadLockId) return false;
    const revision = this.leaseRevision;
    const pendingStop = this.stopLockPromise;
    if (pendingStop && !await pendingStop) return false;
    if (this.disposed || this.pageCacheSuspended || this.reloadLockId || revision !== this.leaseRevision) return false;
    this.locked = false;
    this.synchronized = true;
    this.publish();
    return true;
  }

  async suspendForPageCache(): Promise<boolean> {
    this.pageCacheSuspended = true;
    return this.stopAndLock();
  }

  resumeFromPageCache(): void {
    if (this.disposed) return;
    this.pageCacheSuspended = false;
    this.locked = true;
    this.synchronized = false;
    this.stop();
    this.publish();
  }

  setLeaseState(revision: number, leaseId: unknown, lockIds: unknown): void {
    void this.applyLeaseStateAndWait(revision, leaseId, lockIds);
  }

  setPracticeLoop(startMeasure?: number, endMeasure?: number): boolean {
    if (startMeasure !== undefined && !Number.isSafeInteger(startMeasure)) return false;
    if (endMeasure !== undefined && !Number.isSafeInteger(endMeasure)) return false;
    const start = startMeasure === undefined ? undefined : this.data.occurrences.find(item => item.measureIndex === startMeasure);
    const end = endMeasure === undefined ? undefined : this.data.occurrences.find(item => item.measureIndex === endMeasure);
    if ((startMeasure !== undefined && !start) || (endMeasure !== undefined && !end)
      || (start && end && start.startSeconds > end.startSeconds)) return false;
    return this.setPracticeLoopRange(start?.startSeconds,
      end ? end.startSeconds + end.durationSeconds : undefined);
  }

  setPracticeLoopRange(startSeconds?: number, endSeconds?: number): boolean {
    const duration = Math.max(0, Number(this.data.durationSeconds) || 0);
    if (startSeconds !== undefined && (!Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > duration)) return false;
    if (endSeconds !== undefined && (!Number.isFinite(endSeconds) || endSeconds < 0 || endSeconds > duration)) return false;
    if (startSeconds !== undefined && endSeconds !== undefined && endSeconds <= startSeconds) return false;
    if (this.disposed) return false;

    const current = this.currentScoreTime();
    this.loopStartSeconds = startSeconds;
    this.loopEndSeconds = endSeconds;
    const target = startSeconds !== undefined && endSeconds !== undefined
      && (current < startSeconds || current >= endSeconds) ? startSeconds : current;
    if (this.isAdvancing() && this.context) {
      this.cancelScheduledNodes();
      this.position = target;
      this.anchorScoreTime = target;
      this.anchorAudioTime = this.context.currentTime + 0.025;
      this.cursorScoreTime = target;
      this.cursorAudioTime = this.anchorAudioTime;
      this.tieRestartPending = this.hasLoopRange() && Math.abs(target - this.loopStartSeconds!) < 0.000001;
      this.synth?.startStream(this.anchorAudioTime);
      this.transport = 'playing';
      this.startScheduler();
    } else {
      this.position = target;
      if (this.transport === 'ended' && target < duration) this.transport = 'stopped';
      this.publish();
    }
    return true;
  }

  setSpeed(value: number): void {
    const next = Math.max(0.25, Math.min(2, Number(value) || 1));
    if (next === this.speed || this.disposed) return;
    const context = this.context;
    const current = this.currentScoreTime();
    this.speed = next;
    if (this.isAdvancing() && context) {
      this.cancelScheduledNodes();
      this.position = current;
      this.anchorScoreTime = current;
      this.anchorAudioTime = context.currentTime + 0.025;
      this.cursorScoreTime = current;
      this.cursorAudioTime = this.anchorAudioTime;
      this.tieRestartPending = this.hasLoopRange() && Math.abs(current - this.loopStartSeconds!) < 0.000001;
      this.synth?.startStream(this.anchorAudioTime);
      this.transport = 'playing';
      this.startScheduler();
    }
    this.publish();
  }

  setCountInEnabled(enabled: boolean): void { this.countInEnabled = enabled; }

  setPracticeMode(enabled: boolean): void { this.practiceMode = enabled; }

  /** Read the current score position from the audio clock without publishing a host event. */
  currentPosition(): number { return this.currentScoreTime(); }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (!enabled) this.cancelScheduledNodes('metronome');
  }

  seekTo(value: number): void {
    if (this.disposed) return;
    const next = this.normalizedSeekTarget(value);
    this.position = next;
    this.seekRevision += 1;
    if (this.transport === 'ended' && next < (Number(this.data.durationSeconds) || 0)) this.transport = 'stopped';
    this.overlayVisible = true;
    if (this.isAdvancing() && this.context) {
      this.cancelScheduledNodes();
      this.anchorScoreTime = next;
      this.anchorAudioTime = this.context.currentTime + 0.025;
      this.cursorScoreTime = next;
      this.cursorAudioTime = this.anchorAudioTime;
      this.tieRestartPending = this.hasLoopRange() && Math.abs(next - this.loopStartSeconds!) < 0.000001;
      this.synth?.startStream(this.anchorAudioTime);
      this.transport = 'playing';
      this.startScheduler();
    }
    this.publish();
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.synth?.dispose();
    this.synth = undefined;
    const context = this.context;
    this.context = undefined;
    this.masterGain = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  /** Confirm the audio context is closed before releasing an outstanding host lease. */
  async disposeAndConfirm(): Promise<boolean> {
    this.locked = true;
    this.synchronized = false;
    this.stop();
    this.synth?.dispose();
    this.synth = undefined;
    const context = this.context;
    try {
      if (context && context.state !== 'closed') await context.close();
      if (context && context.state !== 'closed') return false;
      this.dispose();
      return true;
    } catch { return false; }
  }

  private publish(): void {
    const position = this.isAdvancing() ? this.currentScoreTime() : this.position;
    this.onChange({
      transport: this.transport,
      playing: this.isAdvancing(),
      countingIn: this.transport === 'counting-in',
      available: this.data.available === true && this.synchronized && !this.locked,
      overlayVisible: this.overlayVisible,
      occurrenceIndex: this.occurrenceIndexAt(position),
      seekRevision: this.seekRevision,
      reprojectionRevision: this.reprojectionRevision,
      busy: this.startPending,
      locked: this.locked || !this.synchronized,
      label: String(this.data.labels?.playback ?? 'Playback'),
      position,
      duration: Math.max(0, Number(this.data.durationSeconds) || 0)
    });
  }

  private occurrenceIndexAt(position: number): number | undefined {
    const occurrences = this.data.occurrences ?? [];
    const current = occurrences.find(item => position >= item.startSeconds
      && position < item.startSeconds + item.durationSeconds);
    if (current) return current.occurrenceIndex;
    const last = occurrences.at(-1);
    if (last && position >= last.startSeconds + last.durationSeconds - 0.000001) return last.occurrenceIndex;
    return undefined;
  }

  private hasGuitarEvents(timeline: PlaybackHtmlData): boolean {
    const isGuitarEvent = (ev: PlaybackEvent): boolean =>
      ev.kind === 'pitched' || ev.kind === 'rhythmAttack' || ev.kind === 'rhythmBrush' || ev.kind === 'rhythmMute';
    return timeline.events.some(isGuitarEvent)
      || (timeline.rhythmTieRestartEvents ?? []).some(isGuitarEvent);
  }

  private async ensureContext(playIntent: number, timeline: PlaybackHtmlData): Promise<AudioContext | undefined> {
    if (this.context?.state === 'closed') this.context = undefined;
    if (!this.context) {
      const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) return undefined;
      this.context = new Constructor();
      this.masterGain = this.context.createGain();
      this.masterGain.gain.value = MASTER_GAIN_LEVEL;
      this.masterGain.connect(this.context.destination);
    }
    const context = this.context;
    const needsGuitarSynth = this.hasGuitarEvents(timeline);
    const wasmPromise = needsGuitarSynth ? loadGuitarPhysWasmModule() : undefined;
    if (context.state === 'suspended') {
      await context.resume();
      if (!this.isCurrentPlayIntent(playIntent, timeline, context)) return undefined;
    }
    if (wasmPromise) {
      const module = await wasmPromise;
      if (!this.isCurrentPlayIntent(playIntent, timeline, context)) return undefined;
      const instrument: GuitarPhysInstrumentConfig = {
        tuning: timeline.tuning,
        capo: timeline.capo
      };
      if (!this.synth || this.synth.sampleRate !== context.sampleRate) {
        this.synth?.dispose();
        this.synth = new GuitarPhysDuoRenderer(module, context.sampleRate || 48000, GUITAR_CHUNK_FRAMES, instrument);
      } else {
        this.synth.configureInstrument(instrument);
      }
    }
    if (!this.isCurrentPlayIntent(playIntent, timeline, context)) return undefined;
    if (context.state === 'running' && this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(context.currentTime);
      this.masterGain.gain.setValueAtTime(MASTER_GAIN_LEVEL, context.currentTime);
    }
    return context;
  }

  private isCurrentPlayIntent(playIntent: number, timeline: PlaybackHtmlData, context?: AudioContext): boolean {
    return !this.disposed && !this.pageCacheSuspended && this.playIntentGeneration === playIntent
      && this.data === timeline && (!context || this.context === context)
      && !this.locked && this.synchronized && timeline.available === true;
  }

  private scoreTimeFromAudioClock(): number {
    if (!this.context) return this.position;
    const elapsed = Math.max(0, this.context.currentTime - this.anchorAudioTime) * this.speed;
    const linear = Math.max(0, this.anchorScoreTime + elapsed);
    if (this.hasLoopRange() && linear >= this.loopEndSeconds!) {
      const span = this.loopEndSeconds! - this.loopStartSeconds!;
      if (span > 0) return this.loopStartSeconds! + ((linear - this.loopEndSeconds!) % span);
    }
    return Math.min(Number(this.data.durationSeconds) || 0, linear);
  }

  private currentScoreTime(): number {
    return this.isAdvancing() ? this.scoreTimeFromAudioClock() : this.position;
  }

  private isAdvancing(): boolean {
    return this.transport === 'playing' || this.transport === 'counting-in';
  }

  private gainAtTime(node: ScheduledNode, time: number): number {
    if (time <= node.when || time >= node.endTime) return 0;
    if (time < node.attackEnd) return node.volume * (time - node.when) / (node.attackEnd - node.when);
    if (time < node.releaseStart) return node.volume;
    return node.volume * (node.endTime - time) / (node.endTime - node.releaseStart);
  }

  private cancelScheduledNodes(category?: ScheduledNode['category'], atTime?: number, fadeSeconds = 0.008): void {
    const currentTime = this.context?.currentTime ?? 0;
    const now = Math.max(currentTime, Number.isFinite(atTime) ? Number(atTime) : currentTime);
    if (!category || category === 'guitar') {
      this.synth?.resetState();
    }
    for (const node of [...this.activeNodes]) {
      if (category && node.category !== category) continue;
      if (node.cancelAt !== undefined) continue;
      const currentGain = this.gainAtTime(node, now);
      const fadeEnd = node.when >= now || currentGain <= 0 ? now : Math.min(now + Math.max(0, fadeSeconds), node.endTime);
      node.cancelAt = fadeEnd;
      try {
        if (fadeEnd > now) {
          node.gain.gain.cancelScheduledValues(now);
          node.gain.gain.setValueAtTime(currentGain, now);
          node.gain.gain.linearRampToValueAtTime(0, fadeEnd);
        }
        node.source.stop(fadeEnd);
      } catch {
        try { node.source.stop(now); } catch { /* already stopped */ }
      }
    }
  }

  private scheduleTone(context: AudioContext, when: number, duration: number, frequency: number,
    waveform: OscillatorType, volume: number, category: 'metronome' | 'count-in', endTimeLimit = Infinity): void {
    if (duration <= 0 || when < context.currentTime - 0.005) return;
    const endTime = Math.min(when + duration, endTimeLimit);
    const soundingDuration = endTime - when;
    if (soundingDuration <= 0) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, when);
    const attack = Math.min(0.008, soundingDuration / 3);
    const release = Math.min(0.04, soundingDuration / 3);
    const releaseStart = Math.max(when + attack, endTime - release);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(volume, when + attack);
    gain.gain.setValueAtTime(volume, releaseStart);
    gain.gain.linearRampToValueAtTime(0, endTime);
    oscillator.connect(gain);
    gain.connect(this.masterGain!);
    const node: ScheduledNode = { source: oscillator, gain, category, when, volume,
      attackEnd: when + attack, releaseStart, endTime };
    this.activeNodes.add(node);
    oscillator.onended = () => {
      this.activeNodes.delete(node);
      try { oscillator.disconnect(); } catch { /* already disconnected */ }
      try { gain.disconnect(); } catch { /* already disconnected */ }
    };
    try { oscillator.start(when); oscillator.stop(Math.min(endTime + 0.002, endTimeLimit)); }
    catch {
      this.activeNodes.delete(node);
      try { oscillator.stop(context.currentTime); } catch { /* already stopped */ }
      try { oscillator.disconnect(); } catch { /* already disconnected */ }
      try { gain.disconnect(); } catch { /* already disconnected */ }
    }
  }

  private scheduleGuitarChunk(context: AudioContext, when: number, left: Float32Array, right: Float32Array): void {
    if (!context.createBufferSource || !context.createBuffer || !this.masterGain) return;
    const sampleRate = context.sampleRate || 48000;
    const chunkDuration = left.length / sampleRate;
    const now = context.currentTime;
    const lateOffset = now - when;
    if (lateOffset >= chunkDuration) return;

    const buffer = context.createBuffer(2, left.length, sampleRate);
    buffer.getChannelData(0).set(left);
    if (buffer.numberOfChannels > 1) buffer.getChannelData(1).set(right);

    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = 1;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.masterGain);

    const startAt = lateOffset > 0 ? now : when;
    const endTime = when + chunkDuration;
    const node: ScheduledNode = {
      source,
      gain,
      category: 'guitar',
      when: startAt,
      volume: 1,
      attackEnd: startAt,
      releaseStart: endTime,
      endTime
    };
    this.activeNodes.add(node);
    source.onended = () => {
      this.activeNodes.delete(node);
      try { source.disconnect(); } catch { /* already disconnected */ }
      try { gain.disconnect(); } catch { /* already disconnected */ }
    };
    try {
      if (lateOffset > 0) source.start(now, lateOffset);
      else source.start(when);
    } catch {
      this.activeNodes.delete(node);
      try { source.disconnect(); } catch { /* already disconnected */ }
      try { gain.disconnect(); } catch { /* already disconnected */ }
    }
  }

  private tempoBpmForOccurrence(occurrenceIndex: number): number {
    const occurrence = this.data.occurrences?.find(item => item.occurrenceIndex === occurrenceIndex);
    return occurrence?.tempoBpm && Number.isFinite(occurrence.tempoBpm) ? occurrence.tempoBpm : 120;
  }

  private scheduleEvent(context: AudioContext, event: PlaybackEvent, when: number): void {
    const looping = this.hasLoopRange();
    const endTimeLimit = looping
      ? when + Math.max(0, this.loopEndSeconds! - event.timeSeconds) / this.speed
      : Infinity;
    if (event.kind === 'metronome') {
      if (this.metronomeEnabled) {
        const duration = looping ? Math.min(0.03, Math.max(0, this.loopEndSeconds! - event.timeSeconds)) : 0.03;
        this.scheduleTone(context, when, duration / this.speed, event.accent ? 1000 : 700, 'sine', CLICK_VOLUME, 'metronome', endTimeLimit);
      }
      return;
    }
    if (event.kind === 'rest' || !this.synth) return;
    const bpm = this.tempoBpmForOccurrence(event.occurrenceIndex);
    this.synth.scheduleEvent(event, when, this.speed, bpm, endTimeLimit);
  }

  private scheduleTick(): void {
    const context = this.context;
    if (!context || !this.isAdvancing()) return;
    if (this.transport === 'counting-in' && context.currentTime >= this.anchorAudioTime) {
      this.transport = 'playing';
    }
    const now = context.currentTime;
    const renderHorizon = now + RENDER_LOOKAHEAD_SECONDS;
    const eventHorizon = now + EVENT_LOOKAHEAD_SECONDS;
    if (this.synth && this.synth.nextChunkAudioTime < now - 0.1) {
      this.synth.startStream(now);
    }
    const loopStart = this.loopStartSeconds;
    const loopEnd = this.loopEndSeconds;
    const looping = this.hasLoopRange();
    let audioCursor = Math.max(this.cursorAudioTime, now);
    let scoreCursor = audioCursor === this.cursorAudioTime ? this.cursorScoreTime : this.scoreTimeFromAudioClock();
    if (looping && this.tieRestartPending && Math.abs(scoreCursor - loopStart!) < 0.000001) {
      this.scheduleLoopTieRestarts(context, audioCursor, loopStart!);
      this.tieRestartPending = false;
    }
    while (audioCursor < eventHorizon) {
      const scoreBoundary = looping ? loopEnd! : Number(this.data.durationSeconds) || 0;
      if (scoreCursor >= scoreBoundary) {
        if (!looping) break;
        this.synth?.scheduleLoopBoundary(audioCursor);
        scoreCursor = loopStart!;
        this.scheduleLoopTieRestarts(context, audioCursor, scoreCursor);
      }
      const scoreEnd = Math.min(scoreBoundary,
        scoreCursor + (eventHorizon - audioCursor) * this.speed);
      if (scoreEnd <= scoreCursor) break;
      for (const event of this.data.events) {
        if (event.timeSeconds < scoreCursor || event.timeSeconds >= scoreEnd) continue;
        const when = audioCursor + (event.timeSeconds - scoreCursor) / this.speed;
        if (when >= context.currentTime - 0.005) this.scheduleEvent(context, event, when);
      }
      audioCursor += (scoreEnd - scoreCursor) / this.speed;
      scoreCursor = scoreEnd;
      if (looping && scoreCursor >= loopEnd!) {
        this.synth?.scheduleLoopBoundary(audioCursor);
        scoreCursor = loopStart!;
        this.scheduleLoopTieRestarts(context, audioCursor, scoreCursor);
      } else if (!looping && scoreCursor >= (Number(this.data.durationSeconds) || 0)) break;
    }
    this.cursorAudioTime = audioCursor;
    this.cursorScoreTime = scoreCursor;

    if (this.synth) {
      const totalDuration = Number(this.data.durationSeconds) || 0;
      const reachedScoreEnd = !looping && scoreCursor >= totalDuration;
      const scoreEndAudioTime = this.anchorAudioTime + Math.max(0, totalDuration - this.anchorScoreTime) / this.speed;
      const safeRenderUntil = reachedScoreEnd
        ? Math.min(renderHorizon, scoreEndAudioTime)
        : Math.min(renderHorizon, audioCursor - PRE_EVENT_LEAD_SECONDS);

      while (this.synth.nextChunkEndAudioTime <= safeRenderUntil + 1e-6) {
        const chunk = this.synth.renderNextChunk();
        if (!chunk.silent) {
          this.scheduleGuitarChunk(context, chunk.startAudioTime, chunk.left, chunk.right);
        }
      }

      if (reachedScoreEnd && safeRenderUntil >= scoreEndAudioTime - 1e-6 && this.synth.nextChunkAudioTime < scoreEndAudioTime - 1e-6) {
        const remainingFrames = Math.ceil((scoreEndAudioTime - this.synth.nextChunkAudioTime) * this.synth.sampleRate);
        if (remainingFrames > 0) {
          const chunk = this.synth.renderNextChunk(remainingFrames);
          if (!chunk.silent) {
            this.scheduleGuitarChunk(context, chunk.startAudioTime, chunk.left, chunk.right);
          }
        }
      }
    }

    this.position = this.scoreTimeFromAudioClock();
    if (!looping && this.position >= (Number(this.data.durationSeconds) || 0)) {
      this.clearScheduler();
      this.cancelScheduledNodes();
      this.transport = 'ended';
      this.position = Number(this.data.durationSeconds) || 0;
      this.publish();
    }
    this.publish();
  }

  private scheduleLoopTieRestarts(context: AudioContext, audioTime: number, scoreTime: number): void {
    if (audioTime < context.currentTime - 0.005) return;
    for (const event of this.data.rhythmTieRestartEvents ?? []) {
      if (Math.abs(event.timeSeconds - scoreTime) >= 0.000001 || event.kind !== 'rhythmAttack') continue;
      this.scheduleEvent(context, event, audioTime);
    }
  }

  private hasLoopRange(): boolean {
    return this.loopStartSeconds !== undefined && this.loopEndSeconds !== undefined
      && this.loopEndSeconds > this.loopStartSeconds;
  }

  private normalizedSeekTarget(value: number): number {
    const target = Math.max(0, Math.min(Number(this.data.durationSeconds) || 0, Number(value) || 0));
    return this.hasLoopRange() && (target < this.loopStartSeconds! || target >= this.loopEndSeconds!)
      ? this.loopStartSeconds! : target;
  }

  private countInForPosition(scoreSeconds: number): Pick<PlaybackHtmlData['occurrences'][number], 'countInDurationSeconds' | 'countInClicks'> {
    const occurrence = this.data.occurrences.find(item => scoreSeconds >= item.startSeconds
      && scoreSeconds < item.startSeconds + item.durationSeconds);
    return occurrence ?? { countInDurationSeconds: this.data.countInDurationSeconds, countInClicks: this.data.countInClicks ?? [] };
  }

  private startScheduler(): void {
    this.clearScheduler();
    this.scheduler = window.setInterval(() => this.scheduleTick(), 25);
    this.scheduleTick();
  }

  private clearScheduler(): void {
    if (this.scheduler !== undefined) window.clearInterval(this.scheduler);
    this.scheduler = undefined;
  }
}
