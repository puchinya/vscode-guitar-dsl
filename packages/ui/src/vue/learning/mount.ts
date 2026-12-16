import { createApp } from 'vue';
import LearningCenter from './LearningCenter.vue';

export type LearningAction = { type: 'copy' | 'open' | 'recent' | 'tutorial' | 'help' | 'close'; id?: string; routes?: string[] };
export function mountLearningCenter(root: HTMLElement, options: {
  locale: 'ja' | 'en'; initialRecent?: unknown; initialRoute?: string; onAction: (action: LearningAction) => void;
}): () => void {
  const app = createApp(LearningCenter, { ...options, onAction: options.onAction });
  app.mount(root);
  return () => app.unmount();
}
