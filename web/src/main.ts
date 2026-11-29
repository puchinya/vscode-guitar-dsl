import './style.css';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { createWorkspaceController } from './controllers/workspaceController';
import { useWorkspaceStore } from './stores/workspaceStore';
import { createWebI18n } from './i18n';
import { createDeveloperLogService } from './logging/developerLogService';
import { useDeveloperLogStore } from './stores/developerLogStore';
import type { WorkspaceLogger } from './logging/workspaceLogger';

const developerLogs = createDeveloperLogService();
const runtimeLogger: WorkspaceLogger = {
  sessionId: developerLogs.logger.sessionId,
  emit: developerLogs.logger.emit,
  flush: developerLogs.flush
};
const controller = createWorkspaceController(runtimeLogger);
const pinia = createPinia();
const i18n = createWebI18n(controller.snapshot().locale);
useWorkspaceStore(pinia).attach(controller);
useDeveloperLogStore(pinia).attach(developerLogs);
createApp(App, { controller, developerLogs }).use(pinia).use(i18n).mount('#app');
void developerLogs.start().catch(() => undefined).then(() => {
  developerLogs.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started', version: __WEB_VERSION__ });
  void controller.start();
});
