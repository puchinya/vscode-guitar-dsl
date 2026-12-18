import { computed, inject, provide, ref } from 'vue';
import { useLearningAudio } from './useLearningAudio';
import type { LearningAudioAction } from '../../learningAudioHost';

type Transport = ReturnType<typeof useLearningAudio>;
type Scope = ((owner: 'center' | 'tutorial') => Pick<Transport,'request'|'cancel'|'playingId'|'failed'>) & { cancelCurrent: () => Promise<boolean>; beginTransition: () => () => void };
const key = Symbol('learning-audio');
export function provideLearningAudio(locale: () => 'ja'|'en', send: (a: LearningAudioAction) => void) {
  const audio = useLearningAudio(locale,send);
  const owner = ref<'center'|'tutorial'>();
  let transitions = 0;
  const beginTransition = () => {
    transitions++;
    let released = false;
    return () => { if (!released) { released = true; transitions--; } };
  };
  const scope: Scope = Object.assign((requested: 'center' | 'tutorial') => ({
    playingId: computed(() => owner.value === requested ? audio.playingId.value : ''),
    failed: audio.failed,
    request(id: string) {
      if (transitions) return;
      if (owner.value && owner.value !== requested && audio.isBusy()) return;
      owner.value = requested;
      audio.request(id);
    },
    async cancel() {
      if (owner.value !== requested) return true;
      const ok = await audio.cancel();
      if (ok && owner.value === requested) owner.value = undefined;
      return ok;
    }
  }), { cancelCurrent: audio.cancel, beginTransition });
  provide(key,scope);
  return scope;
}
export function useLearningTransition(): () => () => void {
  const scope = inject<Scope>(key);
  if (!scope) throw new Error('Learning audio provider missing');
  return scope.beginTransition;
}
export function useCancelCurrentLearningAudio(): () => Promise<boolean> {
  const scope = inject<Scope>(key);
  if (!scope) throw new Error('Learning audio provider missing');
  return scope.cancelCurrent;
}
export function learningAudioFor(owner: 'center'|'tutorial') {
  const scope = inject<Scope>(key);
  if (!scope) throw new Error('Learning audio provider missing');
  return scope(owner);
}
