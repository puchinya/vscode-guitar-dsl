import uiClientScript from '../../../packages/ui/dist/client/ui.js?raw';
import uiClientStyle from '../../../packages/ui/dist/client/ui.css?raw';

/** Web Preview palette formerly appended to each generated Preview document. */
export const WEB_PREVIEW_STYLE = `
  :root { color-scheme: light; --vscode-editorWidget-background:#fff; --vscode-editorWidget-border:#dfe2e7;
    --vscode-foreground:#20242b; --vscode-descriptionForeground:#68717e; --vscode-widget-border:#d9dde5;
    --vscode-input-background:#fff; --vscode-input-foreground:#20242b; --vscode-button-background:#5364d9;
    --vscode-button-border:#5364d9; --vscode-button-secondaryBackground:#f2f3f6;
    --vscode-button-secondaryForeground:#343a46; --vscode-button-secondaryHoverBackground:#e7e9f0;
    --vscode-focusBorder:#5364d9; }
  body { padding-top: 102px; background:#f4f5f7; color:#20242b; }
  .toolbar-container,.score-settings-row { box-shadow:none; }
  @media(prefers-color-scheme:dark) { :root { color-scheme:dark; --vscode-editorWidget-background:#242830;
    --vscode-editorWidget-border:#3a3f4a; --vscode-foreground:#e4e7ee; --vscode-descriptionForeground:#aeb5c2;
    --vscode-widget-border:#454c59; --vscode-input-background:#1e2127; --vscode-input-foreground:#e4e7ee;
    --vscode-button-background:#6877eb; --vscode-button-border:#6877eb; --vscode-button-secondaryBackground:#2e333d;
    --vscode-button-secondaryForeground:#e4e7ee; --vscode-button-secondaryHoverBackground:#3b424e;
    --vscode-focusBorder:#8792ea; }
    body { background:#1e2127; color:#e4e7ee; } }
`;

function escapeBootstrapAsset(value: string, closingTag: 'script' | 'style'): string {
  return value.replace(new RegExp(`</${closingTag}`, 'giu'), `<\\/${closingTag}`);
}

/** Build the one static, opaque-origin Web Preview shell. Score data arrives only as messages. */
export function createWebPreviewBootstrapHtml(nonce: string): string {
  const safeNonce = nonce.replace(/[^a-zA-Z0-9_-]/gu, '');
  const csp = [
    "default-src 'none'", `script-src 'nonce-${safeNonce}' 'wasm-unsafe-eval'`, `style-src 'nonce-${safeNonce}'`,
    "style-src-attr 'unsafe-inline'", 'img-src data:', 'font-src data:', "connect-src 'none'",
    "media-src 'none'", "object-src 'none'", "worker-src 'none'", "base-uri 'none'", "form-action 'none'"
  ].join('; ');
  const script = escapeBootstrapAsset(uiClientScript, 'script');
  const style = escapeBootstrapAsset(uiClientStyle, 'style');
  const hostStyle = escapeBootstrapAsset(WEB_PREVIEW_STYLE, 'style');
  const mount = `(() => {
    const listeners = new Set();
    let currentSnapshot;
    let invalidationWatermark = -1;
    let leaseStateSequence = 0;
    let leaseStateRevision = -1;
    let leaseStateFingerprint = '';
    let reloadRequest;
    let reloadStop;
    let reloadGeneration = -1;
    const send = message => {
      if (message && message.type === 'snapshotApplied' && message.surface === 'preview'
        && message.surfaceEpoch === currentSurfaceEpoch && message.attemptId === currentSnapshot?.attemptId) {
        document.body.dataset.previewInteractionsReady = 'true';
      }
      window.parent.postMessage({ channel: 'guitardsl-preview', message }, '*');
    };
    window.guitarDslPostHostMessage = message => send(message);
    window.guitarDslSynthWasmViaPostMessage = true;
    let currentSurfaceEpoch;
    const port = {
      send,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      getState() { return currentSnapshot; },
      getPreferences() { return currentSnapshot?.preferences; },
      setPreferences(preferences) {
        if (!currentSnapshot) return;
        currentSnapshot = { ...currentSnapshot, preferences };
      },
      setState(snapshot) {
        currentSnapshot = snapshot;
        currentSurfaceEpoch = snapshot.surfaceEpoch;
        leaseStateSequence += 1;
        leaseStateRevision = -1;
        leaseStateFingerprint = '';
        const identity = snapshot.identity;
        document.body.dataset.previewAttemptId = snapshot.attemptId;
        document.body.dataset.previewSurfaceEpoch = snapshot.surfaceEpoch;
        document.body.dataset.previewRevision = String(snapshot.revision);
        document.body.dataset.previewDocumentUri = identity.documentUri;
        document.body.dataset.previewDocumentVersion = String(identity.documentVersion);
        document.body.dataset.previewGeneration = String(identity.previewGeneration);
        document.body.dataset.previewUiMode = snapshot.mode;
        document.body.dataset.previewInteractionsReady = 'false';
        document.body.dataset.progressionAudioSynchronized = 'false';
        document.body.dataset.progressionAudioLocked = 'true';
        document.body.classList.toggle('preview-edit-mode', snapshot.mode === 'edit');
        document.body.classList.toggle('has-practice-row', snapshot.mode === 'practice');
        document.documentElement.lang = snapshot.locale;
      },
      invalidateState(_identity, revision) {
        invalidationWatermark = Math.max(invalidationWatermark, revision);
        leaseStateSequence += 1;
        document.body.dataset.previewInteractionsReady = 'false';
        document.body.dataset.progressionAudioSynchronized = 'false';
        document.body.dataset.progressionAudioLocked = 'true';
      }
    };
    let mountedRoot;
    let surfaceHandle;
    const mount = () => {
      let root = document.getElementById('preview-root');
      if (!root) {
        root = document.createElement('div');
        root.id = 'preview-root';
        document.body.append(root);
      }
      if (root === mountedRoot && root.isConnected) return false;
      surfaceHandle?.dispose();
      reloadRequest = undefined;
      reloadStop = undefined;
      reloadGeneration = -1;
      mountedRoot = root;
      surfaceHandle = window.GuitarDslUI.mountSurface(root, 'preview', port);
      return true;
    };
    const contextMenu = event => {
      const target = event.target instanceof Element ? event.target : document.activeElement;
      const binding = target instanceof Element ? target.closest('[data-visual-binding]') : null;
      const identity = currentSnapshot?.identity;
      send({ command: 'contextMenu', clientX: event.clientX, clientY: event.clientY,
        visualElementId: binding?.getAttribute('data-visual-binding') || '',
        documentUri: identity?.documentUri || '', documentVersion: identity?.documentVersion ?? -1,
        previewGeneration: identity?.previewGeneration ?? -1 });
    };
    document.addEventListener('contextmenu', event => { event.preventDefault(); contextMenu(event); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault(); contextMenu(event);
    });
    window.addEventListener('message', event => {
      if (event.source !== window.parent) return;
      const envelope = event.data;
      if (!envelope || envelope.channel !== 'guitardsl-preview-host') return;
      mount();
      const message = envelope.message ?? (typeof envelope.command === 'string' ? envelope : undefined);
      if (!message || typeof message !== 'object') return;
      if (message.type === 'requestReady' && message.surface === 'preview' && !message.surfaceEpoch
        && typeof message.challenge === 'string' && message.challenge && surfaceHandle) {
        send({ type: 'surfaceReady', surface: 'preview', surfaceEpoch: surfaceHandle.surfaceEpoch, challenge: message.challenge });
        return;
      }
      if (message.command === 'previewReloadStop' || message.command === 'previewReloadRelease') {
        const { surfaceEpoch, updatePreparationGeneration, lockId } = message;
        if (!surfaceHandle || surfaceEpoch !== surfaceHandle.surfaceEpoch
          || !Number.isSafeInteger(updatePreparationGeneration) || updatePreparationGeneration < 0
          || typeof lockId !== 'string' || !lockId) return;
        const matches = reloadRequest && reloadRequest.surfaceEpoch === surfaceEpoch
          && reloadRequest.updatePreparationGeneration === updatePreparationGeneration && reloadRequest.lockId === lockId;
        if (message.command === 'previewReloadRelease') {
          if (matches) {
            surfaceHandle.releaseReloadLock(lockId);
            reloadRequest = undefined;
            reloadStop = undefined;
          }
          return;
        }
        if (!matches) {
          if (reloadRequest || updatePreparationGeneration <= reloadGeneration) return;
          reloadGeneration = updatePreparationGeneration;
          reloadRequest = { surfaceEpoch, updatePreparationGeneration, lockId };
          reloadStop = surfaceHandle.setReloadLock(lockId).catch(() => false);
        }
        const request = reloadRequest;
        void reloadStop.then(stopped => {
          if (reloadRequest === request) send({ command: 'previewReloadStopAcknowledged', ...request, stopped });
        });
        return;
      }
      if (message.command === 'synthWasmBytes' && (message.bytes instanceof ArrayBuffer || ArrayBuffer.isView(message.bytes))) {
        const view = message.bytes instanceof ArrayBuffer
          ? new Uint8Array(message.bytes)
          : new Uint8Array(message.bytes.buffer, message.bytes.byteOffset, message.bytes.byteLength);
        window.GuitarDslUI?.setGuitarPhysWasmBytes?.(view);
        return;
      }
      if (typeof message.command === 'string') window.dispatchEvent(new CustomEvent('guitardsl-surface-host-message', { detail: message }));
      if (message.command === 'progressionAudioLeaseState') {
        const lockIds = Array.isArray(message.workspaceLockIds) ? message.workspaceLockIds.filter(id => typeof id === 'string') : [];
        const identity = currentSnapshot?.identity;
        if (!currentSnapshot || message.attemptId !== currentSnapshot.attemptId
          || message.documentUri !== identity?.documentUri || message.documentVersion !== identity?.documentVersion
          || message.previewGeneration !== identity?.previewGeneration || currentSnapshot.revision <= invalidationWatermark
          || !Number.isSafeInteger(message.leaseRevision) || message.leaseRevision < leaseStateRevision) return;
        const leaseId = typeof message.leaseId === 'string' ? message.leaseId : null;
        const fingerprint = JSON.stringify({ attemptId: message.attemptId, leaseId, lockIds });
        if (message.leaseRevision === leaseStateRevision && fingerprint !== leaseStateFingerprint) return;
        leaseStateRevision = message.leaseRevision;
        leaseStateFingerprint = fingerprint;
        const sequence = ++leaseStateSequence;
        if (message.previewDeliveryFailed === true) document.body.dataset.previewInteractionsReady = 'false';
        document.body.dataset.progressionAudioLocked = String(Boolean(leaseId) || lockIds.length > 0);
        document.body.dataset.progressionAudioSynchronized = 'false';
        let acknowledged = false;
        const timeout = window.setTimeout(() => {
          if (acknowledged || sequence !== leaseStateSequence) return;
          document.body.dataset.progressionAudioLocked = 'true';
          document.body.dataset.progressionAudioSynchronized = 'false';
        }, 1800);
        const acknowledge = stopped => {
          if (acknowledged || sequence !== leaseStateSequence) return;
          if (!stopped) {
            document.body.dataset.progressionAudioLocked = 'true';
            document.body.dataset.progressionAudioSynchronized = 'false';
            return;
          }
          acknowledged = true;
          window.clearTimeout(timeout);
          document.body.dataset.progressionAudioSynchronized = 'true';
          send({ command: 'progressionAudioLeaseStateAcknowledged', leaseId,
            workspaceLockIds: lockIds,
            leaseRevision: message.leaseRevision, attemptId: message.attemptId,
            documentUri: message.documentUri, documentVersion: message.documentVersion,
            previewGeneration: message.previewGeneration });
        };
        window.dispatchEvent(new CustomEvent('guitardsl-preview-lease-state', { detail: {
          leaseId, workspaceLockIds: lockIds, leaseRevision: message.leaseRevision, acknowledge
        } }));
        return;
      }
      for (const listener of listeners) listener(message);
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  })();`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>GuitarDSL Preview</title><style nonce="${safeNonce}">${style}\n${hostStyle}\nhtml,body,#preview-root{min-height:100%;margin:0}#preview-root{min-height:100vh}</style><script nonce="${safeNonce}">${script}</script><script nonce="${safeNonce}">${mount}</script></head><body data-guitardsl-surface="preview"><div id="preview-root"></div></body></html>`;
}

const bootstrapNonce = globalThis.crypto?.randomUUID?.().replace(/-/gu, '') ?? Math.random().toString(36).slice(2);
export const WEB_PREVIEW_BOOTSTRAP_HTML = createWebPreviewBootstrapHtml(bootstrapNonce);

export type PreviewMessage = Record<string, unknown>;
export type PreviewPostMessage = (payload: Record<string, unknown>) => void;

/** Validate the opaque iframe boundary and return a host-neutral message handler. */
export function listenForPreviewMessages(
  frame: HTMLIFrameElement,
  handler: (message: PreviewMessage, postToFrame: PreviewPostMessage) => void
): () => void {
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== frame.contentWindow) return;
    const envelope = event.data as { channel?: string; message?: PreviewMessage } | undefined;
    if (envelope?.channel !== 'guitardsl-preview' || !envelope.message) return;
    handler(envelope.message, payload => frame.contentWindow?.postMessage({
      channel: 'guitardsl-preview-host', message: payload
    }, '*'));
  };
  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
