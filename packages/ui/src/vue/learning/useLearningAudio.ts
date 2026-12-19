import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getLearningCatalog } from '@guitardsl/learning';
import { buildPreviewModel } from '../../previewHtml';
import type { LearningAudioAction, LearningAudioMessage } from '../../learningAudioHost';
import { PreviewPlaybackController } from '../runtime/previewPlayback';

/** One transport for the entire center. Only a host-granted lease opens its playback gate. */
export function useLearningAudio(locale: () => 'ja' | 'en', send: (action: LearningAudioAction) => void) {
  const playingId = ref('');
  const failed = ref(false);
  let player: PreviewPlaybackController | undefined;
  let pending = '';
  let active: { leaseId: string; requestId: string; id: string } | undefined;
  let operation = 0;
  let stopping = false;
  let advancing = false;
  let stopPromise: Promise<boolean> | undefined;
  function acknowledge(command: 'progressionAudioStarted' | 'progressionAudioStopped' | 'progressionAudioFailed', leaseId: string, requestId: string) {
    send({ type: 'audio.ack', message: { command, leaseId, requestId } });
  }
  function makePlayer(id: string): PreviewPlaybackController | undefined {
    const example = getLearningCatalog().examples.find(x => x.id === id && x.playback);
    if (!example) return;
    const data = buildPreviewModel(example.source, { locale: locale() }).playback;
    if (!data.available) return;
    if (!player) player = new PreviewPlaybackController(data, state => {
      advancing = state.playing || state.countingIn;
      if (state.transport === 'ended' && active && !stopping) void stopLocal(active.leaseId, active.requestId);
    });
    else player.update(data);
    return player;
  }
  function stopLocal(leaseId: string, requestId: string): Promise<boolean> {
    if (!active || active.leaseId !== leaseId || active.requestId !== requestId) {
      acknowledge('progressionAudioStopped', leaseId, requestId); return Promise.resolve(true);
    }
    if (stopPromise) return stopPromise;
    ++operation; stopping = true;
    stopPromise = (async () => {
      const stopped = await player?.stopAndLock() ?? true;
      if (stopped && active?.leaseId === leaseId) { active = undefined; playingId.value = ''; failed.value = false; }
      stopping = false;
      if (stopped) acknowledge('progressionAudioStopped', leaseId, requestId);
      else failed.value = true;
      return stopped;
    })().finally(() => { stopPromise = undefined; });
    return stopPromise;
  }
  async function receive(message: LearningAudioMessage) {
    if (message.type === 'audio.error') {
      if (pending === message.token) { pending = ''; failed.value = true; playingId.value = ''; }
      return;
    }
    if (message.type === 'audio.stop') {
      if (pending && message.requestId === 'learning:' + pending) { pending = ''; ++operation; }
      await stopLocal(message.leaseId, message.requestId); return;
    }
    const { id, token, leaseId, requestId } = message;
    if (pending !== token) { acknowledge('progressionAudioFailed', leaseId, requestId); return; }
    const serial = ++operation;
    const transport = makePlayer(id);
    if (!transport) { acknowledge('progressionAudioFailed', leaseId, requestId); return; }
    active = { leaseId, requestId, id };
    const unlocked = await transport.unlockAfterStopAcknowledgement();
    if (!unlocked || serial !== operation || pending !== token) {
      if (active?.leaseId === leaseId) await stopLocal(leaseId, requestId);
      return;
    }
    await transport.play();
    if (serial !== operation || pending !== token || active?.leaseId !== leaseId) return;
    // play() completes after the existing scheduler has started.
    if (!advancing) { await stopLocal(leaseId, requestId); return; }
    playingId.value = id; pending = ''; acknowledge('progressionAudioStarted', leaseId, requestId);
  }
  function request(id: string) {
    failed.value = false;
    // Resume the context in the gesture while leaving the transport locked.
    const transport = player ?? makePlayer(id);
    if (!transport) { failed.value = true; return; }
    transport.prepareFromGesture();
    pending = crypto.randomUUID();
    send({ type: 'audio.request', id, token: pending });
  }
  async function cancel(): Promise<boolean> {
    if (!pending && !active) return true;
    pending = ''; ++operation; send({ type: 'audio.cancel' });
    return active ? stopLocal(active.leaseId, active.requestId) : true;
  }
  const onMessage = (event: Event) => { void receive((event as CustomEvent<LearningAudioMessage>).detail); };
  const onVisibility = () => { if (document.hidden) void cancel(); };
  onMounted(() => {
    window.addEventListener('guitardsl-learning-audio-message', onMessage);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', onVisibility);
  });
  onBeforeUnmount(() => {
    const lease = active;
    void cancel();
    const current = player;
    if (current) void current.disposeAndConfirm().then(confirmed => {
      if (confirmed && lease) acknowledge('progressionAudioStopped', lease.leaseId, lease.requestId);
    });
    window.removeEventListener('guitardsl-learning-audio-message', onMessage);
    window.removeEventListener('pagehide', cancel);
    document.removeEventListener('visibilitychange', onVisibility);
  });
  return { playingId, failed, request, cancel, isBusy: () => Boolean(pending || active) };
}
