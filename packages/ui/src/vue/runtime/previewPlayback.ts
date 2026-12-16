import type { PlaybackHtmlData } from '../../previewHtml';
import type { PlaybackControlState } from './playback';

type PlaybackEvent = PlaybackHtmlData['events'][number];
type ScheduledNode = {
  source: OscillatorNode | AudioBufferSourceNode;
  gain: GainNode;
  category: 'melody' | 'rhythm' | 'metronome' | 'count-in';
  when: number;
  volume: number;
  attackEnd: number;
  releaseStart: number;
  endTime: number;
  cancelAt?: number;
};

/** One lazy AudioContext and one scheduler for a mounted Preview surface. */
export class PreviewPlaybackController {
  private data: PlaybackHtmlData;
  private context: AudioContext | undefined;
  private masterGain: GainNode | undefined;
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
    if (this.disposed || this.pageCacheSuspended) return;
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
    if (this.disposed || this.pageCacheSuspended || this.stopLockPromise || this.locked || !this.synchronized || !this.data.available || this.startPending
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
          this.scheduleTone(context, when, 0.03 / this.speed, click.accent ? 1000 : 700, 'sine', 0.25, 'count-in');
        }
      }
      this.cursorAudioTime = this.anchorAudioTime;
      this.cursorScoreTime = this.position;
      this.tieRestartPending = this.hasLoopRange() && Math.abs(this.position - this.loopStartSeconds!) < 0.000001;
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
    if (this.disposed || !Number.isSafeInteger(revision) || revision < this.leaseRevision
      || !Array.isArray(lockIds) || !lockIds.every(item => typeof item === 'string')) return false;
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
    if (this.disposed || revision !== this.leaseRevision) return false;
    this.locked = false;
    this.synchronized = true;
    this.publish();
    return true;
  }

  /** Reopen playback after a host accepted the local Stop acknowledgement. */
  async unlockAfterStopAcknowledgement(): Promise<boolean> {
    if (this.disposed || this.pageCacheSuspended) return false;
    const revision = this.leaseRevision;
    const pendingStop = this.stopLockPromise;
    if (pendingStop && !await pendingStop) return false;
    if (this.disposed || this.pageCacheSuspended || revision !== this.leaseRevision) return false;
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
      this.transport = 'playing';
      this.startScheduler();
    }
    this.publish();
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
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

  private async ensureContext(playIntent: number, timeline: PlaybackHtmlData): Promise<AudioContext | undefined> {
    if (this.context?.state === 'closed') this.context = undefined;
    if (!this.context) {
      const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) return undefined;
      this.context = new Constructor();
      this.masterGain = this.context.createGain();
      this.masterGain.gain.value = 0.5;
      this.masterGain.connect(this.context.destination);
    }
    const context = this.context;
    if (context.state === 'suspended') {
      await context.resume();
      if (!this.isCurrentPlayIntent(playIntent, timeline, context)) return undefined;
    }
    if (!this.isCurrentPlayIntent(playIntent, timeline, context)) return undefined;
    if (context.state === 'running' && this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(context.currentTime);
      this.masterGain.gain.setValueAtTime(0.5, context.currentTime);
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
    waveform: OscillatorType, volume: number, category: ScheduledNode['category'], releaseTailSeconds = 0, endTimeLimit = Infinity): void {
    if (duration <= 0 || when < context.currentTime - 0.005) return;
    const endTime = Math.min(when + duration + Math.min(0.12, Math.max(0, Number(releaseTailSeconds) || 0)), endTimeLimit);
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

  private scheduleEvent(context: AudioContext, event: PlaybackEvent, when: number): void {
    const looping = this.hasLoopRange();
    const endTimeLimit = looping
      ? when + Math.max(0, this.loopEndSeconds! - event.timeSeconds) / this.speed
      : Infinity;
    if (event.kind === 'rhythmMute') { this.cancelScheduledNodes('rhythm', when, 0.008); return; }
    if (event.kind === 'metronome') {
      if (this.metronomeEnabled) {
        const duration = looping ? Math.min(0.03, Math.max(0, this.loopEndSeconds! - event.timeSeconds)) : 0.03;
        this.scheduleTone(context, when, duration / this.speed, event.accent ? 1000 : 700, 'sine', 0.25, 'metronome', 0, endTimeLimit);
      }
      return;
    }
    if (event.kind === 'rhythmBrush') {
      if (!context.createBufferSource || !context.createBuffer) return;
      const sampleCount = Math.max(1, Math.floor(context.sampleRate * 0.05));
      const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let index = 0; index < channel.length; index++) channel[index] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      const scoreDuration = Math.min(0.04, Math.max(0.012, Number(event.durationSeconds) || 0.03),
        looping ? Math.max(0, this.loopEndSeconds! - event.timeSeconds) : Infinity);
      const duration = scoreDuration / this.speed;
      const endTime = when + duration;
      const attack = Math.min(0.003, duration / 3);
      const release = Math.min(0.025, duration / 2);
      const releaseStart = Math.max(when + attack, endTime - release);
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(0.14, when + attack);
      gain.gain.setValueAtTime(0.14, releaseStart);
      gain.gain.linearRampToValueAtTime(0, endTime);
      source.connect(gain); gain.connect(this.masterGain!);
      const node: ScheduledNode = { source, gain, category: 'rhythm', when, volume: 0.14,
        attackEnd: when + attack, releaseStart, endTime };
      this.activeNodes.add(node);
      source.onended = () => { this.activeNodes.delete(node); try { source.disconnect(); gain.disconnect(); } catch { /* disposed */ } };
      try { source.start(when); source.stop(Math.min(endTime + 0.002, endTimeLimit)); } catch { this.activeNodes.delete(node); }
      return;
    }
    if (event.kind === 'rest' || !Array.isArray(event.midiNotes) || event.midiNotes.length === 0) return;
    const isChord = event.kind === 'rhythmAttack';
    const category: ScheduledNode['category'] = isChord || ('source' in event && event.source === 'inline') ? 'rhythm' : 'melody';
    const scoreDuration = Math.min(Math.max(0, Number(event.durationSeconds) || 0),
      looping ? Math.max(0, this.loopEndSeconds! - event.timeSeconds) : Infinity);
    const duration = scoreDuration / this.speed;
    const volume = (isChord ? 0.34 : 0.24) / event.midiNotes.length;
    const releaseTail = category === 'rhythm' ? Number('releaseTailSeconds' in event ? event.releaseTailSeconds : 0) || 0 : 0;
    for (const midi of event.midiNotes) {
      if (!Number.isFinite(midi)) continue;
      const frequency = 440 * Math.pow(2, (midi - 69) / 12);
      this.scheduleTone(context, when, duration, frequency, isChord ? 'triangle' : 'sine', volume, category, releaseTail, endTimeLimit);
    }
  }

  private scheduleTick(): void {
    const context = this.context;
    if (!context || !this.isAdvancing()) return;
    if (this.transport === 'counting-in' && context.currentTime >= this.anchorAudioTime) {
      this.transport = 'playing';
    }
    const now = context.currentTime;
    const horizon = now + 0.1;
    const loopStart = this.loopStartSeconds;
    const loopEnd = this.loopEndSeconds;
    const looping = this.hasLoopRange();
    let audioCursor = Math.max(this.cursorAudioTime, now);
    let scoreCursor = audioCursor === this.cursorAudioTime ? this.cursorScoreTime : this.scoreTimeFromAudioClock();
    if (looping && this.tieRestartPending && Math.abs(scoreCursor - loopStart!) < 0.000001) {
      this.scheduleLoopTieRestarts(context, audioCursor, loopStart!);
      this.tieRestartPending = false;
    }
    while (audioCursor < horizon) {
      const scoreBoundary = looping ? loopEnd! : Number(this.data.durationSeconds) || 0;
      if (scoreCursor >= scoreBoundary) {
        if (!looping) break;
        scoreCursor = loopStart!;
        this.scheduleLoopTieRestarts(context, audioCursor, scoreCursor);
      }
      const scoreEnd = Math.min(scoreBoundary,
        scoreCursor + (horizon - audioCursor) * this.speed);
      if (scoreEnd <= scoreCursor) break;
      for (const event of this.data.events) {
        if (event.timeSeconds < scoreCursor || event.timeSeconds >= scoreEnd) continue;
        const when = audioCursor + (event.timeSeconds - scoreCursor) / this.speed;
        if (when >= context.currentTime - 0.005) this.scheduleEvent(context, event, when);
      }
      audioCursor += (scoreEnd - scoreCursor) / this.speed;
      scoreCursor = scoreEnd;
      if (looping && scoreCursor >= loopEnd!) {
        scoreCursor = loopStart!;
        this.scheduleLoopTieRestarts(context, audioCursor, scoreCursor);
      } else if (!looping && scoreCursor >= (Number(this.data.durationSeconds) || 0)) break;
    }
    this.cursorAudioTime = audioCursor;
    this.cursorScoreTime = scoreCursor;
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
