import type { PlaybackHtmlData } from '../../previewHtml';
import type { PlaybackControlState } from './playback';

type PlaybackEvent = PlaybackHtmlData['events'][number];
type ScheduledNode = {
  source: OscillatorNode | AudioBufferSourceNode;
  gain: GainNode;
  category: 'melody' | 'rhythm' | 'metronome';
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
  private transport: 'stopped' | 'playing' | 'paused' | 'ended' = 'stopped';
  private position = 0;
  private anchorAudioTime = 0;
  private anchorScoreTime = 0;
  private cursorAudioTime = 0;
  private cursorScoreTime = 0;
  private startPending = false;
  private playIntentGeneration = 0;
  private disposed = false;
  private pageCacheSuspended = false;
  private stopLockPromise: Promise<boolean> | undefined;
  private locked = true;
  private synchronized = false;
  private leaseRevision = -1;
  private loopStartSeconds: number | undefined;
  private loopEndSeconds: number | undefined;
  private speed = 1;
  private countInEnabled = false;
  private metronomeEnabled = false;
  private onChange: (state: PlaybackControlState) => void;

  constructor(data: PlaybackHtmlData, onChange: (state: PlaybackControlState) => void) {
    this.data = data;
    this.onChange = onChange;
    this.publish();
  }

  update(data: PlaybackHtmlData): void {
    if (this.disposed) return;
    this.stop();
    this.data = data;
    this.position = 0;
    this.transport = 'stopped';
    this.synchronized = false;
    this.locked = true;
    this.publish();
  }

  async play(): Promise<void> {
    if (this.disposed || this.pageCacheSuspended || this.stopLockPromise || this.locked || !this.synchronized || !this.data.available || this.startPending
      || this.transport === 'playing') return;
    const playIntent = ++this.playIntentGeneration;
    const timeline = this.data;
    this.startPending = true;
    this.publish();
    try {
      const context = await this.ensureContext(playIntent, timeline);
      if (!context || !this.isCurrentPlayIntent(playIntent, timeline, context)) return;
      this.cancelScheduledNodes();
      const duration = Math.max(0, Number(this.data.durationSeconds) || 0);
      this.position = Math.max(0, Math.min(duration, this.transport === 'ended' ? 0 : this.position));
      const loopStart = this.loopStartSeconds;
      const loopEnd = this.loopEndSeconds;
      if (loopStart !== undefined && (this.position < loopStart || loopEnd !== undefined && this.position >= loopEnd)) this.position = loopStart;
      this.anchorScoreTime = this.position;
      const countInSeconds = this.countInEnabled && this.position === 0
        ? Math.max(0, Number(this.data.countInDurationSeconds) || 0) / this.speed : 0;
      this.anchorAudioTime = context.currentTime + 0.025 + countInSeconds;
      if (countInSeconds > 0) {
        for (const click of this.data.countInClicks ?? []) {
          const when = context.currentTime + 0.025 + Math.max(0, Number(click.timeSeconds) || 0) / this.speed;
          this.scheduleTone(context, when, 0.035, click.accent ? 880 : 660, 'sine', 0.16, 'metronome');
        }
      }
      this.cursorAudioTime = this.anchorAudioTime;
      this.cursorScoreTime = this.position;
      this.transport = 'playing';
      this.startScheduler();
    } catch {
      if (this.isCurrentPlayIntent(playIntent, timeline)) this.transport = 'stopped';
    } finally {
      if (this.playIntentGeneration === playIntent) {
        this.startPending = false;
        this.publish();
      }
    }
  }

  pause(): void {
    if (this.transport !== 'playing') return;
    this.position = this.currentScoreTime();
    this.clearScheduler();
    this.cancelScheduledNodes();
    this.transport = 'paused';
    this.publish();
  }

  stop(): void {
    this.playIntentGeneration += 1;
    this.startPending = false;
    this.clearScheduler();
    this.cancelScheduledNodes();
    this.position = 0;
    this.anchorScoreTime = 0;
    this.cursorAudioTime = 0;
    this.cursorScoreTime = 0;
    this.transport = 'stopped';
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

    this.loopStartSeconds = startSeconds;
    this.loopEndSeconds = endSeconds;
    const current = this.currentScoreTime();
    const target = startSeconds !== undefined && endSeconds !== undefined
      && (current < startSeconds || current >= endSeconds) ? startSeconds : current;
    if (this.transport === 'playing' && this.context) {
      this.cancelScheduledNodes();
      this.position = target;
      this.anchorScoreTime = target;
      this.anchorAudioTime = this.context.currentTime + 0.025;
      this.cursorScoreTime = target;
      this.cursorAudioTime = this.anchorAudioTime;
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
    if (this.transport === 'playing' && context) {
      this.cancelScheduledNodes();
      this.position = current;
      this.anchorScoreTime = current;
      this.anchorAudioTime = context.currentTime + 0.025;
      this.cursorScoreTime = current;
      this.cursorAudioTime = this.anchorAudioTime;
      this.startScheduler();
    }
    this.publish();
  }

  setCountInEnabled(enabled: boolean): void { this.countInEnabled = enabled; }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (!enabled) this.cancelScheduledNodes('metronome');
  }

  seekTo(value: number): void {
    if (this.disposed) return;
    const next = Math.max(0, Math.min(Number(this.data.durationSeconds) || 0, Number(value) || 0));
    this.position = next;
    if (this.transport === 'playing' && this.context) {
      this.cancelScheduledNodes();
      this.anchorScoreTime = next;
      this.anchorAudioTime = this.context.currentTime + 0.025;
      this.cursorScoreTime = next;
      this.cursorAudioTime = this.anchorAudioTime;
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

  private publish(): void {
    this.onChange({
      playing: this.transport === 'playing',
      available: this.data.available === true && this.synchronized && !this.locked,
      busy: this.startPending,
      locked: this.locked || !this.synchronized,
      label: String(this.data.labels?.playback ?? 'Playback'),
      position: this.transport === 'playing' ? this.currentScoreTime() : this.position,
      duration: Math.max(0, Number(this.data.durationSeconds) || 0)
    });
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
    return Math.max(0, Math.min(Number(this.data.durationSeconds) || 0, this.anchorScoreTime + elapsed));
  }

  private currentScoreTime(): number {
    return this.transport === 'playing' ? this.scoreTimeFromAudioClock() : this.position;
  }

  private gainAtTime(node: ScheduledNode, time: number): number {
    if (time <= node.when || time >= node.endTime) return 0;
    if (time < node.attackEnd) return node.volume * (time - node.when) / (node.attackEnd - node.when);
    if (time < node.releaseStart) return node.volume;
    return node.volume * (node.endTime - time) / (node.endTime - node.releaseStart);
  }

  private cancelScheduledNodes(category?: ScheduledNode['category']): void {
    const now = this.context?.currentTime ?? 0;
    for (const node of [...this.activeNodes]) {
      if (category && node.category !== category) continue;
      if (node.cancelAt !== undefined) continue;
      const currentGain = this.gainAtTime(node, now);
      const fadeEnd = node.when >= now || currentGain <= 0 ? now : Math.min(now + 0.008, node.endTime);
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
    waveform: OscillatorType, volume: number, category: ScheduledNode['category'], endTimeLimit = Infinity): void {
    if (duration <= 0 || when < context.currentTime - 0.005) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, when);
    const attack = Math.min(0.008, duration / 3);
    const release = Math.min(0.04, duration / 3);
    const endTime = Math.min(when + duration, endTimeLimit);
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
    if (event.kind === 'rhythmMute') { this.cancelScheduledNodes('rhythm'); return; }
    if (event.kind === 'rest' || !Array.isArray(event.midiNotes) || event.midiNotes.length === 0) return;
    if (event.kind === 'rhythmBrush') {
      if (!context.createBufferSource || !context.createBuffer) return;
      const sampleCount = Math.max(1, Math.floor(context.sampleRate * 0.05));
      const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let index = 0; index < channel.length; index++) channel[index] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      const duration = Math.min(0.04, Math.max(0.012, Number(event.durationSeconds) / this.speed || 0.03));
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
      try { source.start(when); source.stop(endTime + 0.002); } catch { this.activeNodes.delete(node); }
      return;
    }
    const isChord = event.kind === 'rhythmAttack';
    const category: ScheduledNode['category'] = isChord || ('source' in event && event.source === 'inline') ? 'rhythm' : 'melody';
    const duration = Math.max(0, Number(event.durationSeconds) || 0) / this.speed;
    const volume = (isChord ? 0.34 : 0.24) / event.midiNotes.length;
    for (const midi of event.midiNotes) {
      if (!Number.isFinite(midi)) continue;
      const frequency = 440 * Math.pow(2, (midi - 69) / 12);
      this.scheduleTone(context, when, duration, frequency, isChord ? 'triangle' : 'sine', volume, category);
    }
  }

  private scheduleTick(): void {
    const context = this.context;
    if (!context || this.transport !== 'playing') return;
    const now = context.currentTime;
    const horizon = now + 0.1;
    const loopStart = this.loopStartSeconds;
    const loopEnd = this.loopEndSeconds;
    let audioCursor = Math.max(this.cursorAudioTime, now);
    let scoreCursor = audioCursor === this.cursorAudioTime ? this.cursorScoreTime : this.scoreTimeFromAudioClock();
    while (audioCursor < horizon) {
      const scoreEnd = Math.min(loopEnd ?? Infinity, Number(this.data.durationSeconds) || 0,
        scoreCursor + (horizon - audioCursor) * this.speed);
      if (scoreEnd <= scoreCursor) break;
      for (const event of this.data.events) {
        if (event.timeSeconds < scoreCursor || event.timeSeconds >= scoreEnd) continue;
        const when = audioCursor + (event.timeSeconds - scoreCursor) / this.speed;
        if (when >= context.currentTime - 0.005) this.scheduleEvent(context, event, when);
      }
      if (this.metronomeEnabled) this.scheduleMetronome(context, scoreCursor, scoreEnd, audioCursor);
      audioCursor += (scoreEnd - scoreCursor) / this.speed;
      scoreCursor = scoreEnd;
      if (scoreCursor >= (Number(this.data.durationSeconds) || 0) || (loopEnd !== undefined && scoreCursor >= loopEnd)) break;
    }
    this.cursorAudioTime = audioCursor;
    this.cursorScoreTime = scoreCursor;
    this.position = this.scoreTimeFromAudioClock();
    if (loopEnd !== undefined && loopStart !== undefined && this.position >= loopEnd) {
      this.cancelScheduledNodes();
      this.position = loopStart;
      this.anchorScoreTime = loopStart;
      this.anchorAudioTime = Math.max(context.currentTime, this.cursorAudioTime) + 0.005;
      this.cursorScoreTime = loopStart;
      this.cursorAudioTime = this.anchorAudioTime;
    } else if (this.position >= (Number(this.data.durationSeconds) || 0)) {
      this.clearScheduler();
      this.cancelScheduledNodes();
      this.transport = 'ended';
      this.position = Number(this.data.durationSeconds) || 0;
      this.publish();
    }
    this.publish();
  }

  private scheduleMetronome(context: AudioContext, startSeconds: number, endSeconds: number, audioStart: number): void {
    for (const occurrence of this.data.occurrences) {
      const tempo = Number(occurrence.tempoBpm);
      if (!Number.isFinite(tempo) || tempo <= 0) continue;
      const beats = occurrence.durationBeats as unknown as { n?: number; d?: number };
      const beatCount = Number(beats.n) / Number(beats.d);
      if (!Number.isFinite(beatCount) || beatCount <= 0) continue;
      const beatSeconds = 60 / tempo;
      for (let beat = 0; beat < beatCount; beat++) {
        const tick = occurrence.startSeconds + beat * beatSeconds;
        if (tick < startSeconds || tick >= endSeconds) continue;
        const when = audioStart + (tick - startSeconds) / this.speed;
        if (when >= context.currentTime - 0.005) this.scheduleTone(context, when, 0.035 / this.speed,
          beat === 0 ? 880 : 660, 'sine', 0.12, 'metronome');
      }
    }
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
