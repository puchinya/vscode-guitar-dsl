import { computed, inject, provide, ref } from 'vue';
import { useLearningAudio } from './useLearningAudio';
import type { LearningAudioAction } from '../../learningAudioHost';

type Transport = ReturnType<typeof useLearningAudio>;
type Scope = (owner: 'center' | 'tutorial') => Pick<Transport,'request'|'cancel'|'playingId'|'failed'>;
const key = Symbol('learning-audio');
export function provideLearningAudio(locale: () => 'ja'|'en', send: (a: LearningAudioAction) => void) {
  const audio = useLearningAudio(locale,send);
  const owner = ref<'center'|'tutorial'>();
  const scope: Scope = requested => ({
    playingId: computed(() => owner.value === requested ? audio.playingId.value : ''),
    failed: audio.failed,
    request(id: string) {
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
  });
  provide(key,scope);
  return scope;
}
export function learningAudioFor(owner: 'center'|'tutorial') {
  const scope = inject<Scope>(key);
  if (!scope) throw new Error('Learning audio provider missing');
  return scope(owner);
}
