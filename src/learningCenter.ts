import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { getLearningCatalog, resolveLocale } from '@guitardsl/learning';
import { recentRoutes, routeKey } from '@guitardsl/ui/vue/learning/navigation';
import { openGuitarDslHelp } from './help';
import { LearningAudioHost, isLearningAudioRequest, type LearningAudioAction, type LearningAudioMessage } from '@guitardsl/ui/learningAudioHost';
import type { ProgressionAudioLeaseCoordinator } from './progressionAudioLease';

export const OPEN_LEARNING_COMMAND = 'guitardsl.openLearningCenter';
const RECENT_KEY = 'guitardsl.learning.recent.v1';

/** The host owns panel lifetime, persistence and all document/clipboard mutations. */
export interface LearningAudioBridge { post(message: LearningAudioMessage): Promise<boolean> }
export function registerLearningCenter(context: vscode.ExtensionContext, lease: ProgressionAudioLeaseCoordinator,
  bridge: LearningAudioBridge): vscode.Disposable {
  let panel: vscode.WebviewPanel | undefined;
  bridge.post = async message => panel ? await panel.webview.postMessage({ type: 'learningAudio', message }) : false;
  const audio = new LearningAudioHost(lease, message => bridge.post(message));
  return vscode.commands.registerCommand(OPEN_LEARNING_COMMAND, () => {
    if (panel) { panel.reveal(vscode.ViewColumn.Beside); return; }
    const locale = resolveLocale(vscode.env.language);
    panel = vscode.window.createWebviewPanel('guitardsl.learningCenter',
      locale === 'ja' ? 'GuitarDSL 学習センター' : 'GuitarDSL Learning Center', vscode.ViewColumn.Beside, {
        enableScripts: true, retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media', 'ui')]
      });
    const current = panel;
    const assets = vscode.Uri.joinPath(context.extensionUri, 'media', 'ui');
    const script = current.webview.asWebviewUri(vscode.Uri.joinPath(assets, 'ui.js'));
    const style = current.webview.asWebviewUri(vscode.Uri.joinPath(assets, 'ui.css'));
    const nonce = randomBytes(16).toString('base64');
    const recent = recentRoutes(context.globalState.get(RECENT_KEY)).map(routeKey);
    const initial = JSON.stringify({ locale, initialRecent: recent }).replace(/</g, '\u003c');
    const csp = `default-src 'none'; style-src ${current.webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}' ${current.webview.cspSource};`;
    current.webview.html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="${csp}">
      <link rel="stylesheet" href="${style}">
      <style nonce="${nonce}">body{color:var(--vscode-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);margin:0} .learning-center{--learning-link:var(--vscode-textLink-foreground)}</style>
      </head><body><div id="learning-root"></div><script nonce="${nonce}" src="${script}"></script>
      <script nonce="${nonce}">(() => { const api = acquireVsCodeApi(); const options = ${initial};
      window.addEventListener('message', event => {
        if (event.data?.type === 'learningCopyResult')
          window.dispatchEvent(new CustomEvent('guitardsl-learning-copy-result', { detail: event.data.ok === true }));
        if (event.data?.type === 'learningAudio')
          window.dispatchEvent(new CustomEvent('guitardsl-learning-audio-message', { detail: event.data.message }));
      });
      window.GuitarDslUI.mountLearningCenter(document.getElementById('learning-root'), {
        ...options, onAction: action => api.postMessage(action)
      }); })();</script></body></html>`;
    const messages = current.webview.onDidReceiveMessage(async (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const m = message as Record<string, unknown>;
      if (m.type === 'audio.request' || m.type === 'audio.cancel' || m.type === 'audio.ack') {
        if (m.type === 'audio.ack') {
          const ack = m.message as Record<string, unknown> | undefined;
          if (!ack || typeof ack.requestId !== 'string' || !isLearningAudioRequest(ack.requestId)
            || typeof ack.leaseId !== 'string' || !['progressionAudioStarted', 'progressionAudioStopped', 'progressionAudioFailed'].includes(String(ack.command))) return;
        } else if (m.type === 'audio.request' && (typeof m.id !== 'string' || typeof m.token !== 'string')) return;
        await audio.handle(m as unknown as LearningAudioAction);
      } else if (m.type === 'recent') {
        await context.globalState.update(RECENT_KEY, recentRoutes(m.routes).map(routeKey));
      } else if ((m.type === 'copy' || m.type === 'open') && typeof m.id === 'string') {
        const example = getLearningCatalog().examples.find(item => item.id === m.id);
        if (!example) return;
        if (m.type === 'copy') {
          let ok = false;
          try { await vscode.env.clipboard.writeText(example.source); ok = true; } catch { /* Clipboard unavailable. */ }
          await current.webview.postMessage({ type: 'learningCopyResult', ok });
        } else {
          const document = await vscode.workspace.openTextDocument({ language: 'guitardsl', content: example.source });
          await vscode.window.showTextDocument(document, { preview: false });
        }
      } else if (m.type === 'help') await openGuitarDslHelp(context.extensionUri, vscode.env.language);
      else if (m.type === 'close') current.dispose();
    });
    current.onDidChangeViewState(event => { if (!event.webviewPanel.visible) void audio.dispose(); });
    current.onDidDispose(() => {
      messages.dispose();
      if (panel === current) panel = undefined;
      if (isLearningAudioRequest(lease.activeRequestId)) lease.inspectorDisposed();
      void audio.dispose();
    });
  });
}
