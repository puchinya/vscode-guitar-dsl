import { getLearningCatalog } from '@guitardsl/learning';
import { buildProgressionAuditionPlaybackData } from './previewHtml';
import type { ProgressionAudioAcknowledgement, ProgressionAudioLeaseCoordinator } from './progressionAudioLease';

export type LearningAudioAction =
  | { type: 'audio.request'; id: string; token: string }
  | { type: 'audio.cancel' }
  | { type: 'audio.ack'; message: ProgressionAudioAcknowledgement };
export type LearningAudioMessage =
  | { type: 'audio.start'; id: string; token: string; leaseId: string; requestId: string }
  | { type: 'audio.stop'; leaseId: string; requestId: string }
  | { type: 'audio.error'; token: string };

export const isLearningAudioRequest = (id: string | undefined): boolean => Boolean(id?.startsWith('learning:'));

/** Shares the host's Preview/Inspector lease. A new intent invalidates pending starts immediately. */
export class LearningAudioHost {
  private generation = 0;
  private transitions = 0;
  constructor(private readonly lease: ProgressionAudioLeaseCoordinator,
    private readonly send: (message: LearningAudioMessage) => Promise<boolean>) {}

  /** Lifecycle control is accepted only for the currently owned Learning lease. */
  acknowledgeStop(message: ProgressionAudioAcknowledgement): boolean {
    if (!message || message.command !== 'progressionAudioStopped' || typeof message.requestId !== 'string' || !isLearningAudioRequest(message.requestId)
      || this.lease.activeRequestId !== message.requestId || this.lease.activeLeaseId !== message.leaseId) return false;
    this.lease.acknowledge(message);
    return true;
  }

  /** Hold the request gate across every asynchronous part of a view transition. */
  beginTransition(): () => void {
    this.transitions++;
    let released = false;
    return () => { if (!released) { released = true; this.transitions--; } };
  }

  async handle(action: LearningAudioAction): Promise<void> {
    if (action.type === 'audio.ack') { this.lease.acknowledge(action.message); return; }
    if (action.type === 'audio.request' && this.transitions) {
      await this.send({ type: 'audio.error', token: action.token }); return;
    }
    const generation = ++this.generation;
    if (action.type === 'audio.cancel') {
      if (isLearningAudioRequest(this.lease.activeRequestId)) await this.lease.stop();
      return;
    }
    const example = getLearningCatalog().examples.find(x => x.id === action.id && x.playback);
    if (!example || typeof action.token !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/u.test(action.token)) return;
    const requestId = 'learning:' + action.token;
    if (this.lease.activeLeaseId && !await this.lease.stop()) {
      if (generation === this.generation) await this.send({ type: 'audio.error', token: action.token });
      return;
    }
    if (generation !== this.generation) return;
    const playback = buildProgressionAuditionPlaybackData(example.source, { startMeasure: 0, bars: 1, mode: 'song' });
    if (!playback.ok) { await this.send({ type: 'audio.error', token: action.token }); return; }
    const started = await this.lease.start({ requestId, generation, sessionUri: 'learning:' + action.token,
      sessionVersion: generation, sessionGeneration: generation, candidateId: example.id, side: 'A', mode: 'song', speed: 100 },
    playback.data, () => generation === this.generation, 'Playback unavailable');
    if (!started && generation === this.generation) await this.send({ type: 'audio.error', token: action.token });
  }
  stop(leaseId: string, requestId: string): Promise<boolean> {
    return this.send({ type: 'audio.stop', leaseId, requestId });
  }
  async dispose(): Promise<boolean> {
    ++this.generation;
    return !isLearningAudioRequest(this.lease.activeRequestId) || await this.lease.stop();
  }
}
