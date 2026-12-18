<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import LearningCenter from './LearningCenter.vue';
import TutorialPanel from './TutorialPanel.vue';
import { provideLearningAudio } from './learningAudioScope';
import type { LearningAction } from './mount';
import type { TutorialSnapshot } from '../../tutorial/protocol';
const props = defineProps<{ locale:'ja'|'en'; initialRecent?:unknown; initialRoute?:string; initialTutorial?:boolean; onAction:(a:LearningAction)=>void }>();
const audio = provideLearningAudio(() => props.locale, a => props.onAction(a))('tutorial');
const center = ref<InstanceType<typeof LearningCenter>>();
const tutorial = ref(props.initialTutorial ?? false);
const snapshot = ref<TutorialSnapshot>();
const route = ref(props.initialRoute);
async function centerAction(a: LearningAction) {
  if (a.type === 'tutorial') {
    if (await center.value?.stopAudio() === false) return;
    tutorial.value = true; props.onAction({type:'tutorial.request', id:a.id});
  } else props.onAction(a);
}
async function leaveTutorial() {
  if (!await audio.cancel()) return;
  tutorial.value = false; route.value = 'section/tutorials';
}
function receive(event: Event) {
  const data=(event as CustomEvent<{type:string;snapshot?:TutorialSnapshot;topic?:string}>).detail;
  if (data.type==='snapshot') snapshot.value=data.snapshot;
  if (data.type==='open') {
    void center.value?.stopAudio().then(ok=>{ if(ok) tutorial.value=true; });
    if (!center.value) tutorial.value=true;
  }
  if (data.type==='center') void leaveTutorial();
  if (data.type==='related' && data.topic) {
    void audio.cancel().then(ok=>{ if(ok) { route.value='topic/'+data.topic; tutorial.value=false; } });
  }
}
onMounted(()=>{ window.addEventListener('guitardsl-tutorial-message',receive); props.onAction({type:'tutorial.request'}); });
onBeforeUnmount(()=>window.removeEventListener('guitardsl-tutorial-message',receive));
</script>
<template>
  <main v-if="tutorial" class="learning-center">
    <button type="button" @click="leaveTutorial">{{ locale==='ja' ? '学習センターへ戻る' : 'Back to Learning Center' }}</button>
    <TutorialPanel :locale="locale" :snapshot="snapshot" @action="onAction({type:'tutorial.action',action:$event})"
      @example="onAction({type:'tutorial.example',action:$event.type,id:$event.id})" />
  </main>
  <LearningCenter v-else ref="center" :key="route" :locale="locale" :initial-recent="initialRecent" :initial-route="route" @action="centerAction" />
</template>
