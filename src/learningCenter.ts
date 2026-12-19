import { randomBytes } from 'node:crypto';
import * as core from '@guitardsl/core/index';
import { TutorialController } from '@guitardsl/ui/tutorial/protocol';
import { ExerciseBindings, type BoundDocument } from '@guitardsl/ui/tutorial/bindings';
import * as vscode from 'vscode';
import { getLearningCatalog, resolveLocale } from '@guitardsl/learning';
import { recentRoutes, routeKey } from '@guitardsl/ui/vue/learning/navigation';
import { openGuitarDslHelp } from './help';
import { LearningAudioHost, isLearningAudioRequest, type LearningAudioAction, type LearningAudioMessage } from '@guitardsl/ui/learningAudioHost';
import type { ProgressionAudioLeaseCoordinator } from './progressionAudioLease';

export const OPEN_LEARNING_COMMAND = 'guitardsl.openLearningCenter';
export const OPEN_TUTORIAL_COMMAND = 'guitardsl.openTutorial';
const RECENT_KEY = 'guitardsl.learning.recent.v1';
/** Extension-host test seam for exercising delayed or rejected progress writes. */
export const tutorialPersistenceProbe: { beforeWrite?: () => Promise<void> } = {};

/** The host owns panel lifetime, persistence and all document/clipboard mutations. */
export interface LearningAudioBridge { post(message: LearningAudioMessage): Promise<boolean> }
export function registerLearningCenter(context: vscode.ExtensionContext, lease: ProgressionAudioLeaseCoordinator,
  bridge: LearningAudioBridge): vscode.Disposable {
  let panel: vscode.WebviewPanel | undefined;
  bridge.post = async message => panel ? await panel.webview.postMessage({ type: 'learningAudio', message }) : false;
  const audio = new LearningAudioHost(lease, message => bridge.post(message));
  const open = (tutorial = false) => {
    if (panel) {
      panel.reveal(vscode.ViewColumn.Beside);
      void panel.webview.postMessage({type:'tutorialMessage',data:{type:tutorial ? 'open' : 'center'}});
      return;
    }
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
    const synthWasm = current.webview.asWebviewUri(vscode.Uri.joinPath(assets, 'guitar-phys.wasm'));
    const nonce = randomBytes(16).toString('base64');
    const recent = recentRoutes(context.globalState.get(RECENT_KEY)).map(routeKey);
    const initial = JSON.stringify({ locale, initialRecent: recent, initialTutorial: tutorial }).replace(/</g, '\u003c');
    const csp = `default-src 'none'; style-src ${current.webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}' ${current.webview.cspSource} 'wasm-unsafe-eval'; connect-src ${current.webview.cspSource};`;
    current.webview.html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="${csp}">
      <link rel="stylesheet" href="${style}">
      <style nonce="${nonce}">body{color:var(--vscode-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);margin:0} .learning-center{--learning-link:var(--vscode-textLink-foreground)}</style>
      </head><body><div id="learning-root"></div><script nonce="${nonce}" src="${script}"></script>
      <script nonce="${nonce}">(() => { const api = acquireVsCodeApi(); const options = ${initial};
      window.guitarDslSynthWasmUrl = ${JSON.stringify(synthWasm.toString())};
      window.addEventListener('message', event => {
        if (event.data?.type === 'learningCopyResult')
          window.dispatchEvent(new CustomEvent('guitardsl-learning-copy-result', { detail: event.data.ok === true }));
        if (event.data?.type === 'tutorialMessage')
          window.dispatchEvent(new CustomEvent('guitardsl-tutorial-message', { detail: event.data.data }));
        if (event.data?.type === 'learningAudio')
          window.dispatchEvent(new CustomEvent('guitardsl-learning-audio-message', { detail: event.data.message }));
      });
      window.GuitarDslUI.mountLearningCenter(document.getElementById('learning-root'), {
        ...options, onAction: action => api.postMessage(action)
      }); })();</script></body></html>`;
    const catalog = getLearningCatalog();
    let selected = vscode.window.activeTextEditor?.document;
    const generation = 1;
    const asBound = (doc: vscode.TextDocument): BoundDocument => ({
      object:doc, identity:doc.uri.toString(), generation, revision:doc.version, source:doc.getText()
    });
    const bindings = new ExerciseBindings(catalog,core, () => selected && !selected.isClosed ? asBound(selected) : undefined,
      doc => !((doc.object as vscode.TextDocument).isClosed) && (doc.object as vscode.TextDocument).uri.toString() === doc.identity);
    let live = true;
    const post = (data: unknown) => { if (live) void current.webview.postMessage({type:'tutorialMessage',data}); };
    const tutorialController = new TutorialController(catalog, {
      read: async () => context.globalState.get('guitardsl.tutorial.progress.v2'),
      persist: async p => {
        await tutorialPersistenceProbe.beforeWrite?.();
        await context.globalState.update('guitardsl.tutorial.progress.v2',p);
      },
      async start(l,s,id) {
        const example = catalog.examples.find(x=>x.id===id);
        if (!example || !live) return;
        const doc = await vscode.workspace.openTextDocument({language:'guitardsl',content:example.source});
        if (!live) return;
        const editor = await vscode.window.showTextDocument(doc,{preview:false});
        if (!live || editor.document !== doc || vscode.window.activeTextEditor?.document !== doc) return;
        selected=doc; return bindings.bind(l,s,asBound(doc));
      },
      binding:(l,s)=>bindings.get(l,s), check:(l,s,t,r)=>bindings.check(l,s,t,r), clear:l=>bindings.clear(l),
      async related(topic) { post({type:'related',topic}); },
      publish(snapshot) { post({type:'snapshot',snapshot}); }
    });
    const refresh = () => { if (live) post({type:'snapshot',snapshot:tutorialController.snapshot()}); };
    const editorListener = vscode.window.onDidChangeActiveTextEditor(editor => {
      if (editor) selected=editor.document;
      refresh();
    });
    const changeListener = vscode.workspace.onDidChangeTextDocument(refresh);
    const closeListener = vscode.workspace.onDidCloseTextDocument(refresh);
    void tutorialController.initialize();
    const dispatchTutorial = async (action: unknown) => {
      const release = audio.beginTransition();
      try {
        if (!await audio.dispose()) {
          void vscode.window.showWarningMessage('Could not stop playback.');
          await tutorialController.dispatch({ type:'requestSnapshot' });
          return;
        }
        await tutorialController.dispatch(action);
      } finally { release(); }
    };
    const messages = current.webview.onDidReceiveMessage(async (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const m = message as Record<string, unknown>;
      if (m.type === 'tutorial.request') {
        if (typeof m.id === 'string') {
          const s = tutorialController.snapshot();
          await dispatchTutorial({type:'selectLesson',targetLessonId:m.id,revision:s.revision,lessonId:s.lessonId,stepId:s.stepId});
        }
        refresh(); return;
      }
      if (m.type === 'tutorial.action') { await dispatchTutorial(m.action); return; }
      if (m.type === 'tutorial.example' && typeof m.id === 'string') {
        const snap = tutorialController.snapshot();
        const step = catalog.lessons.find(l=>l.id===snap.lessonId)?.steps.find(s=>s.id===snap.stepId);
        const source = m.action === 'snippet' && step?.id === m.id ? step.snippet
          : catalog.examples.find(x=>x.id===m.id)?.source;
        if (source === undefined) return;
        if (m.action === 'copy' || m.action === 'snippet') {
          try { await vscode.env.clipboard.writeText(source); } catch { void vscode.window.showWarningMessage('Copy failed.'); }
        } else if (m.action === 'open') {
          const doc = await vscode.workspace.openTextDocument({language:'guitardsl',content:source});
          await vscode.window.showTextDocument(doc,{preview:false});
        }
        return;
      }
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
      live = false; tutorialController.dispose(); editorListener.dispose(); changeListener.dispose(); closeListener.dispose();
      messages.dispose();
      if (panel === current) panel = undefined;
      if (isLearningAudioRequest(lease.activeRequestId)) lease.inspectorDisposed();
      void audio.dispose();
    });
  };
  return vscode.Disposable.from(
    vscode.commands.registerCommand(OPEN_LEARNING_COMMAND, () => open()),
    vscode.commands.registerCommand(OPEN_TUTORIAL_COMMAND, () => open(true))
  );
}
