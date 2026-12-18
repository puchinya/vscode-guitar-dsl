import { createApp } from 'vue';
import LearningCenter from './LearningRoot.vue';
import type { TutorialAction } from '../../tutorial/protocol';
import type { LearningAudioAction } from '../../learningAudioHost';

export type LearningAction = { type:'tutorial.request'; id?:string } | { type:'tutorial.action'; action:TutorialAction }
  | { type:'tutorial.example'; action:'copy'|'open'|'snippet'; id:string } | { type: 'copy' | 'open' | 'recent' | 'tutorial' | 'help' | 'close'; id?: string; routes?: string[] } | LearningAudioAction;
export function mountLearningCenter(root: HTMLElement, options: {
  locale: 'ja' | 'en'; initialRecent?: unknown; initialRoute?: string; initialTutorial?: boolean; onAction: (action: LearningAction) => void;
}): () => void {
  const app = createApp(LearningCenter, { ...options, onAction: options.onAction });
  app.mount(root);
  return () => app.unmount();
}
