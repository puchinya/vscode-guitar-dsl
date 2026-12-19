import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { sameSurfaceIdentity } from '@guitardsl/ui/vue/model/protocol';
import type { SurfaceClientMessage, SurfaceHostMessage, SurfaceIdentity, SurfaceKind, SurfaceSnapshot } from '@guitardsl/ui/vue/model/protocol';

export interface SurfaceContent {
  readonly surface: SurfaceKind;
  readonly identity: SurfaceIdentity;
  readonly content: Readonly<Record<string, unknown>>;
}

/** A fixed shell shared by the VS Code webviews. Runtime data always travels as messages. */
export function renderSurfaceShell(webview: vscode.Webview, extensionUri: vscode.Uri, surface: SurfaceKind): string {
  const nonce = randomBytes(16).toString('base64');
  const assets = vscode.Uri.joinPath(extensionUri, 'media', 'ui');
  const script = webview.asWebviewUri(vscode.Uri.joinPath(assets, 'ui.js'));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(assets, 'ui.css'));
  const synthWasm = webview.asWebviewUri(vscode.Uri.joinPath(assets, 'guitar-phys.wasm'));
  const fonts = vscode.Uri.joinPath(extensionUri, 'media', 'fonts');
  const regularFont = webview.asWebviewUri(vscode.Uri.joinPath(fonts, 'NotoSansJP-Regular.ttf'));
  const boldFont = webview.asWebviewUri(vscode.Uri.joinPath(fonts, 'NotoSansJP-Bold.ttf'));
  const csp = `default-src 'none'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}' ${webview.cspSource} 'wasm-unsafe-eval'; connect-src ${webview.cspSource};`;
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="${csp}"><link rel="stylesheet" href="${style}"><style nonce="${nonce}">@font-face{font-family:NotoSansJP;src:url('${regularFont}')}@font-face{font-family:NotoSansJP;font-weight:700;src:url('${boldFont}')}body{font-family:NotoSansJP,system-ui,sans-serif}</style><title>GuitarDSL</title></head><body data-guitardsl-surface="${surface}"><div id="surface-root" data-surface="${surface}"></div><script nonce="${nonce}" src="${script}"></script><script nonce="${nonce}">
(() => {
  const vscode = acquireVsCodeApi();
  const listeners = new Set();
  let state;
  const preferenceState = () => {
    try {
      const stored = vscode.getState();
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return undefined;
      return stored.previewPreferences && typeof stored.previewPreferences === 'object' ? stored.previewPreferences : stored;
    } catch (_) { return undefined; }
  };
  const port = {
    owner: 'vscode',
    send: message => {
    if (message && message.type === 'snapshotApplied' && message.surface === '${surface}'
        && message.surfaceEpoch === window.guitarDslSurfaceEpoch && message.attemptId === state?.attemptId) {
        document.body.dataset.previewInteractionsReady = 'true';
      }
      vscode.postMessage(message);
    },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getState: () => state,
    getPreferences: preferenceState,
    setPreferences: value => { try { vscode.setState(value); } catch (_) {} },
    setState: value => {
      state = value;
      if ('${surface}' !== 'preview') return;
      const identity = value.identity;
      document.body.dataset.previewAttemptId = value.attemptId;
      document.body.dataset.previewSurfaceEpoch = value.surfaceEpoch;
      document.body.dataset.previewRevision = String(value.revision);
      document.body.dataset.previewDocumentUri = identity.documentUri;
      document.body.dataset.previewDocumentVersion = String(identity.documentVersion);
      document.body.dataset.previewGeneration = String(identity.previewGeneration);
      document.body.dataset.previewUiMode = value.mode;
      document.body.dataset.previewInteractionsReady = 'false';
      document.body.classList.toggle('preview-edit-mode', value.mode === 'edit');
      document.body.classList.toggle('has-practice-row', value.mode === 'practice');
      document.body.classList.toggle('has-practice-guide', value.mode === 'practice' && Boolean(value.practiceGuide));
    },
    invalidateState: () => {
      if ('${surface}' === 'preview') document.body.dataset.previewInteractionsReady = 'false';
    }
  };
  window.addEventListener('message', event => {
    const message = event.data;
    if (message && typeof message.command === 'string') window.dispatchEvent(new CustomEvent('guitardsl-vscode-host-message', { detail: message }));
    if (message && typeof message.command === 'string' && '${surface}' === 'preview') window.dispatchEvent(new CustomEvent('guitardsl-surface-host-message', { detail: message }));
    if (message && (message.type === 'requestReady' || message.type === 'setSnapshot' || message.type === 'invalidateSnapshot')) {
      for (const listener of listeners) listener(message);
    }
  });
  window.guitarDslSynthWasmUrl = ${JSON.stringify(synthWasm.toString())};
  window.guitarDslPostHostMessage = message => vscode.postMessage(message);
  const surfaceHandle = window.GuitarDslUI.mountSurface(document.getElementById('surface-root'), '${surface}', port);
  window.guitarDslSurfaceEpoch = surfaceHandle.surfaceEpoch;
  if ('${surface}' === 'preview') window.dispatchEvent(new CustomEvent('guitardsl-vscode-host-message', { detail: { command: 'progressionAudioUnlock', leaseId: '' } }));
})();
</script></body></html>`;
}

/** Host side epoch/challenge and latest-only snapshot delivery for a single live surface. */
export class VSCodeSurfaceHost {
  private epoch: string | undefined;
  private pendingEpoch: string | undefined;
  private pendingEpochChallenge: string | undefined;
  private readonly retiredEpochs = new Set<string>();
  private outstandingChallenge: string | undefined;
  private acknowledged = false;
  private desired: SurfaceContent | undefined;
  private inFlight: SurfaceSnapshot | undefined;
  private applied: SurfaceSnapshot | undefined;
  private actionSource: SurfaceSnapshot | undefined;
  private readonly pendingActionSources = new Map<string, SurfaceSnapshot>();
  private revision = 0;
  private ackTimer: ReturnType<typeof setTimeout> | undefined;
  private retryCount = 0;
  private failed = false;

  constructor(
    private readonly surface: SurfaceKind,
    private readonly webview: vscode.Webview,
    private readonly onAction: (message: Extract<SurfaceClientMessage, { type: 'action' }>) => void
  ) {}

  set(content: SurfaceContent): void {
    const sameSession = Boolean(this.desired && sameSurfaceIdentity(this.desired.identity, content.identity));
    if (sameSession && this.inFlight) this.pendingActionSources.set(this.inFlight.attemptId, this.inFlight);
    this.desired = content;
    this.failed = false;
    if (!sameSession) {
      this.actionSource = undefined;
      this.pendingActionSources.clear();
    }
    this.invalidate(content.identity);
    this.deliver();
  }

  invalidate(identity: SurfaceIdentity): void {
    this.inFlight = undefined;
    this.applied = undefined;
    this.clearAckTimer();
    if (this.epoch) this.post({ type: 'invalidateSnapshot', surface: this.surface, surfaceEpoch: this.epoch,
      identity, revision: this.revision });
  }

  retry(): void {
    if (!this.epoch) return;
    this.clearAckTimer();
    this.acknowledged = false;
    this.failed = false;
    this.retryCount = 0;
    this.inFlight = undefined;
    this.applied = undefined;
    this.outstandingChallenge = randomBytes(16).toString('hex');
    this.pendingEpoch = undefined;
    this.pendingEpochChallenge = undefined;
    this.post({ type: 'requestReady', surface: this.surface, surfaceEpoch: this.epoch, challenge: this.outstandingChallenge });
    this.armAckTimer(() => {
      this.post({ type: 'requestReady', surface: this.surface, surfaceEpoch: this.epoch!, challenge: this.outstandingChallenge! });
    });
  }

  handle(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const message = value as Record<string, unknown>;
    if (message.surface !== this.surface || typeof message.type !== 'string') return false;
    if (message.type === 'surfaceReady') {
      if (typeof message.surfaceEpoch !== 'string' || message.surfaceEpoch.length < 16) return true;
      const readyEpoch = message.surfaceEpoch;
      if (readyEpoch === this.pendingEpoch && message.challenge === this.pendingEpochChallenge
        && this.pendingEpochChallenge) {
        if (this.epoch) this.retiredEpochs.add(this.epoch);
        this.epoch = readyEpoch;
        this.pendingEpoch = undefined;
        this.pendingEpochChallenge = undefined;
        this.acknowledged = true;
        this.failed = false;
        this.clearAckTimer();
        this.retryCount = 0;
        this.outstandingChallenge = undefined;
        this.inFlight = undefined;
        this.applied = undefined;
        this.actionSource = undefined;
        this.pendingActionSources.clear();
        this.deliver();
        return true;
      }
      if (readyEpoch !== this.epoch) {
        if (this.retiredEpochs.has(readyEpoch)) return true;
        if (readyEpoch !== this.pendingEpoch) {
          this.pendingEpoch = readyEpoch;
          this.pendingEpochChallenge = randomBytes(16).toString('hex');
        }
        this.post({ type: 'requestReady', surface: this.surface, surfaceEpoch: readyEpoch, challenge: this.pendingEpochChallenge! });
        return true;
      }
      if (message.challenge === this.outstandingChallenge && this.outstandingChallenge) {
        this.acknowledged = true;
        this.outstandingChallenge = undefined;
        this.clearAckTimer();
        this.retryCount = 0;
        this.deliver();
      }
      return true;
    }
    if (message.type === 'snapshotApplied') {
      const current = this.inFlight;
      if (!current || message.surfaceEpoch !== this.epoch || message.attemptId !== current.attemptId
        || message.revision !== current.revision || !sameIdentityValue(message.identity, current.identity)) return true;
      this.applied = current;
      this.actionSource = current;
      this.pendingActionSources.clear();
      this.inFlight = undefined;
      this.clearAckTimer();
      this.retryCount = 0;
      return true;
    }
    if (message.type === 'action') {
      const current = this.surface === 'chord'
        ? [this.applied, this.inFlight, this.actionSource, this.pendingActionSources.get(String(message.attemptId))]
          .find(candidate => candidate?.attemptId === message.attemptId)
        : this.applied;
      if (!current || message.surfaceEpoch !== this.epoch || message.attemptId !== current.attemptId
        || !sameIdentityValue(message.identity, current.identity) || !isActionMessage(message, this.surface)) return true;
      this.onAction(message);
      return true;
    }
    return false;
  }

  isApplied(identity: SurfaceIdentity): boolean {
    return Boolean(this.applied && !this.inFlight && sameSurfaceIdentity(this.applied.identity, identity));
  }

  dispose(): void {
    this.desired = undefined;
    this.inFlight = undefined;
    this.applied = undefined;
    this.actionSource = undefined;
    this.pendingActionSources.clear();
    this.outstandingChallenge = undefined;
    this.acknowledged = false;
    this.epoch = undefined;
    this.pendingEpoch = undefined;
    this.pendingEpochChallenge = undefined;
    this.retiredEpochs.clear();
    this.failed = false;
    this.clearAckTimer();
  }

  private deliver(): void {
    if (!this.acknowledged || !this.epoch || !this.desired || this.failed) return;
    const attemptId = randomBytes(16).toString('hex');
    const snapshot = {
      ...this.desired.content,
      surface: this.surface,
      surfaceEpoch: this.epoch,
      attemptId,
      revision: ++this.revision,
      identity: this.desired.identity
    } as SurfaceSnapshot;
    this.inFlight = snapshot;
    this.post({ type: 'setSnapshot', surface: this.surface, surfaceEpoch: this.epoch,
      attemptId, identity: snapshot.identity, snapshot });
    this.retryCount = 0;
    this.armAckTimer(() => this.post({ type: 'setSnapshot', surface: this.surface!, surfaceEpoch: this.epoch!,
      attemptId, identity: snapshot.identity, snapshot }));
  }

  private post(message: SurfaceHostMessage): void {
    void this.webview.postMessage(message);
  }

  private armAckTimer(retry: () => void): void {
    this.clearAckTimer();
    this.ackTimer = setTimeout(() => {
      this.ackTimer = undefined;
      if (this.retryCount === 0) {
        this.retryCount++;
        retry();
        this.armAckTimer(retry);
      } else {
        this.failed = true;
        this.acknowledged = false;
        this.inFlight = undefined;
        this.applied = undefined;
      }
    }, 1500);
  }

  private clearAckTimer(): void {
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.ackTimer = undefined;
  }
}

function sameIdentityValue(value: unknown, identity: SurfaceIdentity): boolean {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.surface !== identity.surface || candidate.documentUri !== identity.documentUri
    || candidate.documentVersion !== identity.documentVersion) return false;
  if (identity.surface === 'preview') return candidate.previewGeneration === identity.previewGeneration;
  if (identity.surface === 'inspector') return candidate.inspectorGeneration === identity.inspectorGeneration
    && candidate.sessionGeneration === identity.sessionGeneration;
  return candidate.sessionGeneration === identity.sessionGeneration;
}

function isActionMessage(value: unknown, surface: SurfaceKind): value is Extract<SurfaceClientMessage, { type: 'action' }> {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return message.surface === surface && typeof message.surfaceEpoch === 'string'
    && typeof message.attemptId === 'string' && message.identity !== undefined
    && typeof message.action === 'object' && message.action !== null
    && typeof (message.action as Record<string, unknown>).command === 'string';
}
