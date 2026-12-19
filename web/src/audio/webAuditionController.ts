import type {
  ProgressionAudioAcknowledgement,
  ProgressionAudioStartMessage
} from '@guitardsl/ui/progressionAudioLease';
import {
  AuditionStopCoordinator,
  GuitarPhysAuditionPlayer,
  ensureReusableAuditionContext,
  type GuitarPhysEventInput
} from '@guitardsl/ui/vue/runtime/guitarPhysAudio';
import { loadGuitarPhysWasmModule } from '@guitardsl/ui/vue/runtime/guitarPhysWasm';

interface ActiveWebAudioRun {
  readonly leaseId: string;
  readonly requestId: string;
}

export interface WebAuditionControllerDeps {
  readonly getActiveLeaseId: () => string | undefined;
  readonly acknowledge: (message: ProgressionAudioAcknowledgement) => void;
  readonly isImmediateStopForced: () => boolean;
  readonly getHoldAcknowledgement?: (leaseId: string) => Promise<void> | undefined;
  readonly getAudioContextConstructor?: () => (new () => AudioContext) | undefined;
  readonly loadWasmModule?: () => Promise<WebAssembly.Module>;
  readonly onPlaying: (requestId: string) => void;
  readonly onStopped: (renderImmediately: boolean) => void;
  readonly onUnavailable: (requestId: string, logFailure: boolean) => void;
  readonly resumeTimeoutMs?: number;
}

/**
 * Production Web Inspector audition port connected directly to `ProgressionAudioLeaseCoordinator`.
 *
 * Lease-release contract for `start()`:
 * - Returns `false` ONLY when playback never created audio nodes or every created node has been
 *   confirmed silenced (safe for `ProgressionAudioLeaseCoordinator` to release the lease).
 * - If `player.start()` throws after creating audible nodes and `handleStartFailure()` cannot
 *   confirm silence (`silenced === false`), emits 0 ACKs and returns `true` (start accepted,
 *   ACK withheld) so `ProgressionAudioLeaseCoordinator` keeps the same `(leaseId, requestId)`
 *   locked through its uncertain-start timeout -> `stop()` retry path until silence is confirmed.
 */
export class WebAuditionController {
  readonly player = new GuitarPhysAuditionPlayer();
  readonly stopCoordinator = new AuditionStopCoordinator(this.player);
  private readonly audioResumePromises = new Map<string, Promise<boolean>>();
  private audioContext: AudioContext | undefined;
  private masterGain: GainNode | undefined;
  private activeRun: ActiveWebAudioRun | undefined;

  constructor(private readonly deps: WebAuditionControllerDeps) {}

  get currentAudioContext(): AudioContext | undefined {
    return this.audioContext;
  }

  clearResumePromise(requestId: string): void {
    this.audioResumePromises.delete(requestId);
  }

  prepareFromGesture(requestId: string): Promise<boolean> {
    const AudioContextConstructor = this.getAudioContextConstructor();
    if (!AudioContextConstructor) {
      const unavailable = Promise.resolve(false);
      this.audioResumePromises.set(requestId, unavailable);
      return unavailable;
    }
    try {
      const ensured = ensureReusableAuditionContext(
        this.audioContext,
        this.masterGain,
        AudioContextConstructor,
        this.player,
        this.stopCoordinator
      );
      if (!ensured.ok || !ensured.context || !ensured.masterGain) {
        const unavailable = Promise.resolve(false);
        this.audioResumePromises.set(requestId, unavailable);
        return unavailable;
      }
      this.audioContext = ensured.context;
      this.masterGain = ensured.masterGain;
      const targetContext = this.audioContext;
      const loadWasm = this.deps.loadWasmModule ?? loadGuitarPhysWasmModule;
      const resume = Promise.all([
        targetContext.resume().then(() => targetContext.state === 'running').catch(() => false),
        loadWasm().then(() => true, () => false)
      ]).then(([running, wasmReady]) => running && wasmReady);
      this.audioResumePromises.set(requestId, resume);
      return resume;
    } catch {
      const unavailable = Promise.resolve(false);
      this.audioResumePromises.set(requestId, unavailable);
      return unavailable;
    }
  }

  stop(leaseId: string, requestId: string, immediate = false): Promise<boolean> {
    const forceImmediate = immediate || this.deps.isImmediateStopForced();
    const holdBeforeAck = this.deps.getHoldAcknowledgement
      ? () => this.deps.getHoldAcknowledgement?.(leaseId)
      : undefined;
    const onSilenced = (ackedLeaseId: string, ackedRequestId: string): void => {
      this.audioResumePromises.delete(ackedRequestId);
      this.deps.acknowledge({
        command: 'progressionAudioStopped',
        leaseId: ackedLeaseId,
        requestId: ackedRequestId
      });
      this.deps.onStopped(true);
    };
    const run = this.activeRun;
    const matchesActive = run?.leaseId === leaseId && run.requestId === requestId;
    if (matchesActive) {
      this.activeRun = undefined;
      this.deps.onStopped(false);
    }
    if (matchesActive || this.stopCoordinator.isTrackedRun(leaseId, requestId)) {
      return this.stopCoordinator.stop({
        leaseId,
        requestId,
        context: this.audioContext,
        fadeSeconds: 0.02,
        immediate: forceImmediate,
        holdBeforeAck,
        onSilenced
      });
    }
    // Never-started run (e.g., stopped before player.start()) or already confirmed silenced:
    // still route through AuditionStopCoordinator so any untracked live chunks are verified before ACK.
    return this.stopCoordinator.stop({
      leaseId,
      requestId,
      context: this.audioContext,
      fadeSeconds: 0,
      immediate: true,
      onSilenced: (ackedLeaseId, ackedRequestId) => {
        this.audioResumePromises.delete(ackedRequestId);
        this.deps.acknowledge({
          command: 'progressionAudioStopped',
          leaseId: ackedLeaseId,
          requestId: ackedRequestId
        });
        setTimeout(() => this.deps.onStopped(true), 0);
      }
    });
  }

  async start(message: ProgressionAudioStartMessage): Promise<boolean> {
    const resume = this.audioResumePromises.get(message.requestId);
    // Firefox (including headless/OS audio without an output device) can leave resume()
    // unresolved. Bound startup so the audio lease fails closed instead of staying in
    // the "Starting" state indefinitely while Preview is locked.
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const timeoutMs = this.deps.resumeTimeoutMs ?? 2000;
    const ready = resume ? await Promise.race([
      resume,
      new Promise<false>(resolve => {
        resumeTimer = setTimeout(() => resolve(false), timeoutMs);
      })
    ]) : false;
    if (resumeTimer !== undefined) clearTimeout(resumeTimer);

    const context = this.audioContext;
    if (!ready || !context || !this.masterGain || context.state !== 'running'
      || this.deps.getActiveLeaseId() !== message.leaseId
      || this.stopCoordinator.hasUnconfirmedRuns()
      || !this.player.isContextReusable(context)) {
      this.audioResumePromises.delete(message.requestId);
      this.deps.onUnavailable(message.requestId, true);
      this.deps.acknowledge({
        command: 'progressionAudioFailed',
        leaseId: message.leaseId,
        requestId: message.requestId
      });
      return false;
    }

    const run: ActiveWebAudioRun = { leaseId: message.leaseId, requestId: message.requestId };
    this.activeRun = run;
    const speed = message.speed / 100;
    const loadWasm = this.deps.loadWasmModule ?? loadGuitarPhysWasmModule;

    try {
      const wasmModule = await loadWasm();
      if (this.activeRun !== run || context.state !== 'running'
        || this.deps.getActiveLeaseId() !== message.leaseId
        || this.stopCoordinator.hasUnconfirmedRuns()
        || !this.player.isContextReusable(context)) {
        return false;
      }
      const events: GuitarPhysEventInput[] = message.playback.events.filter(event => {
        if (!event) return false;
        if (event.kind === 'rhythmBrush' || event.kind === 'rhythmMute') return true;
        return Array.isArray(event.midiNotes) && event.midiNotes.length > 0;
      });
      this.stopCoordinator.registerActiveRun(message.leaseId, message.requestId, context);
      this.player.start(
        context,
        this.masterGain,
        wasmModule,
        events,
        message.playback.durationSeconds,
        speed,
        () => { void this.stop(message.leaseId, message.requestId); },
        { tuning: message.playback.tuning, capo: message.playback.capo },
        AuditionStopCoordinator.runKey(message.leaseId, message.requestId)
      );
    } catch {
      this.activeRun = undefined;
      this.deps.onUnavailable(message.requestId, false);
      const silenced = await this.stopCoordinator.handleStartFailure({
        leaseId: message.leaseId,
        requestId: message.requestId,
        context,
        onSilenced: (ackedLeaseId, ackedRequestId) => {
          this.audioResumePromises.delete(ackedRequestId);
          this.deps.acknowledge({
            command: 'progressionAudioFailed',
            leaseId: ackedLeaseId,
            requestId: ackedRequestId
          });
          this.deps.onUnavailable(ackedRequestId, true);
        }
      });
      // Return `false` ONLY when silence was confirmed (safe to release lease).
      // When `silenced === false`, return `true` (start accepted, ACK withheld) so
      // `ProgressionAudioLeaseCoordinator` keeps the same `(leaseId, requestId)` locked
      // through its uncertain-start timeout -> `stop()` retry path until silence is confirmed.
      return !silenced;
    }

    this.audioResumePromises.delete(message.requestId);
    this.deps.onPlaying(message.requestId);
    this.deps.acknowledge({
      command: 'progressionAudioStarted',
      leaseId: message.leaseId,
      requestId: message.requestId
    });
    return true;
  }

  stopAllImmediate(options?: { closeContext?: boolean }): Promise<boolean> {
    const active = this.activeRun;
    const stopActive = active ? this.stop(active.leaseId, active.requestId, true) : Promise.resolve(true);
    if (!this.stopCoordinator.hasAnyPending() && !this.player.hasLiveUnconfirmedChunks()) {
      return stopActive;
    }
    return Promise.all([
      stopActive,
      this.stopCoordinator.stopAllImmediate(this.audioContext, options)
    ]).then(([activeOk, restOk]) => activeOk && restOk);
  }

  dispose(): void {
    this.activeRun = undefined;
    const contextToClose = this.audioContext;
    void this.stopCoordinator.stopAllImmediate(contextToClose, { closeContext: true }).finally(() => {
      this.stopCoordinator.dispose();
      this.player.dispose(contextToClose);
      if (contextToClose && contextToClose.state !== 'closed') {
        void contextToClose.close().catch(() => {});
      }
    });
  }

  private getAudioContextConstructor(): (new () => AudioContext) | undefined {
    if (this.deps.getAudioContextConstructor) return this.deps.getAudioContextConstructor();
    return typeof window !== 'undefined' ? window.AudioContext : undefined;
  }
}
