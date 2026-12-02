import uiClient from '../../../packages/ui/dist/client/ui.js?raw';
import uiStyles from '../../../packages/ui/dist/client/ui.css?raw';
import { buildChordLine, createEditorSession, planChordSave, stateFromVoicing, type ChordEditorState } from '@guitardsl/core/chordEditorModel';
import { getChordEditorMessages, formatChordDefinitionError, type SupportedLocale } from '@guitardsl/core/i18n';
import { PRESET_QUALITIES, PRESET_ROOTS, getPresetVoicings } from '@guitardsl/core/chordPresets';
import { NOTE_NAMES, detectChordNames, parseChordName } from '@guitardsl/core/chordDetect';
import { formatFrets, STRING_COUNT } from '@guitardsl/core/chordDefinition';
import { DIAGRAM_FINGER_UNIT_HEIGHT, DIAGRAM_UNIT_HEIGHT, DIAGRAM_UNIT_WIDTH, renderChordDiagramSvg } from '@guitardsl/core/render/chordDiagram';

const CHANNEL = 'guitardsl-chord-web';

interface ChordEditorOptions {
  source: string;
  key: string;
  locale: SupportedLocale;
  documentUri?: string;
  documentVersion?: number;
  /** The owner checks active document and source revision before applying. */
  apply(updatedSource: string, originalSource: string): boolean | Promise<boolean>;
}

function diagramSvg(voicing: Parameters<typeof renderChordDiagramSvg>[0], scale: number): string {
  const height = DIAGRAM_UNIT_HEIGHT + DIAGRAM_FINGER_UNIT_HEIGHT;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DIAGRAM_UNIT_WIDTH * scale}" height="${height * scale}" viewBox="0 0 ${DIAGRAM_UNIT_WIDTH} ${height}" font-family="sans-serif">${renderChordDiagramSvg(voicing)}</svg>`;
}

function sanitizeState(raw: unknown): ChordEditorState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const object = raw as Record<string, unknown>;
  if (!Array.isArray(object.frets) || object.frets.length !== STRING_COUNT) return undefined;
  const frets = object.frets.map(f => f === 'x' ? 'x' : Number.isInteger(f) && Number(f) >= 0 ? Number(f) : 0);
  const fingers = Array.isArray(object.fingers) && object.fingers.length === STRING_COUNT
    ? object.fingers.map(f => ['1', '2', '3', '4', 'T'].includes(String(f)) ? f : null)
    : new Array(STRING_COUNT).fill(null);
  const barres = Array.isArray(object.barres) ? object.barres
    .filter(b => b && typeof b === 'object' && Number.isInteger(b.fret) && Number.isInteger(b.from) && Number.isInteger(b.to))
    .map(b => ({ fret: b.fret as number, from: b.from as number, to: b.to as number })) : [];
  return {
    name: String(object.name ?? ''), label: String(object.label ?? ''),
    frets, fingers, barres, windowBase: Number.isInteger(object.windowBase) && Number(object.windowBase) >= 1
      ? Number(object.windowBase) : 1
  } as ChordEditorState;
}

/** Replaces one line or inserts a chord definition without normalizing unrelated line endings. */
function applyPlan(source: string, plan: Exclude<ReturnType<typeof planChordSave>, { kind: 'duplicate' }>): string {
  const eol = source.includes('\r\n') ? '\r\n' : source.includes('\r') ? '\r' : '\n';
  const starts = [0];
  for (const match of source.matchAll(/\r\n|\r|\n/g)) starts.push((match.index ?? 0) + match[0].length);
  if (plan.kind === 'replace') {
    const start = starts[plan.line];
    if (start === undefined) throw new Error('Chord definition is no longer available');
    const next = starts[plan.line + 1] ?? source.length;
    const match = /\r\n|\r|\n/.exec(source.slice(start, next));
    const end = match ? start + match.index : next;
    const original = source.slice(start, end);
    const indent = /^\s*/.exec(original)?.[0] ?? '';
    const comment = /\s#.*$/.exec(original)?.[0] ?? '';
    return source.slice(0, start) + indent + plan.text + comment + source.slice(end);
  }
  const start = starts[plan.line] ?? source.length;
  if (start < source.length) return source.slice(0, start) + plan.text + eol + source.slice(start);
  return source + (source && !/[\r\n]$/.test(source) ? eol : '') + plan.text + eol;
}

/** Sandboxed Web chord editor using the same Vue surface bundle as VS Code. */
export function showChordDiagramEditor(options: ChordEditorOptions): void {
  const originalSource = options.source;
  const session = createEditorSession(originalSource, options.key);
  const labels = getChordEditorMessages(options.locale);
  const dialog = document.createElement('dialog');
  dialog.className = 'web-chord-editor';
  dialog.setAttribute('aria-label', labels.panelTitle);
  const frame = document.createElement('iframe');
  frame.setAttribute('title', labels.panelTitle);
  frame.sandbox.add('allow-scripts');
  frame.style.cssText = 'width:min(90vw,1040px);height:min(78vh,780px);border:0;display:block;background:white';
  const themeStyle = `<style>:root{--vscode-font-family:system-ui,sans-serif;--vscode-foreground:#242933;--vscode-editor-background:white;--vscode-descriptionForeground:#555f6d;--vscode-button-background:#4158c9;--vscode-button-foreground:white;--vscode-button-secondaryBackground:#e9edf3;--vscode-button-secondaryForeground:#263247;--vscode-focusBorder:#526ee8;--vscode-input-background:white;--vscode-input-foreground:#242933;--vscode-textCodeBlock-background:#eef1f5;--vscode-errorForeground:#b71935}</style>`;
  const safeClient = uiClient.replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html><html lang="${options.locale}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${uiStyles}</style>${themeStyle}</head><body data-guitardsl-surface="chord"><div id="chord-root"></div><script>${safeClient}</script><script>
(() => {
  const listeners = new Set();
  let state;
  const port = { owner:'web', send:message => parent.postMessage({channel:'${CHANNEL}',message},'*'),
    subscribe:listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getState:() => state, setState:value => { state = value; } };
  window.addEventListener('message', event => { if (event.source !== parent || !event.data || event.data.channel !== '${CHANNEL}') return;
    const message = event.data.message; if (message && message.type === 'setSnapshot') state = message.snapshot;
    for (const listener of listeners) listener(message); });
  window.GuitarDslUI.mountSurface(document.getElementById('chord-root'), 'chord', port);
})();
</script></body></html>`;
  frame.srcdoc = html;
  dialog.append(frame);
  document.body.append(dialog);

  const editingText = () => session.line === undefined ? labels.editingNew : labels.editingExisting(session.line + 1);
  let saving = false;
  let disposed = false;
  let surfaceEpoch: string | undefined;
  let pendingSurfaceEpoch: string | undefined;
  let pendingSurfaceChallenge: string | undefined;
  const retiredSurfaceEpochs = new Set<string>();
  let challenge: string | undefined;
  let ready = false;
  let attemptId: string | undefined;
  let revision = 0;
  let applied: { attemptId: string; identity: { surface: 'chord'; documentUri: string; documentVersion: number; sessionGeneration: number } } | undefined;
  let actionSource: typeof applied;
  const pendingActionAttempts = new Set<string>();
  let draftRevision = 0;
  let selectedRoot: string | undefined;
  let selectedSuffix: string | undefined;
  let status: { text: string; error: boolean } | undefined;
  const documentUri = options.documentUri ?? 'web:chord-editor';
  const documentVersion = Number.isSafeInteger(options.documentVersion) ? options.documentVersion! : 0;
  const identity = { surface: 'chord' as const, documentUri, documentVersion, sessionGeneration: 1 };
  const makeSnapshot = () => {
    const parsed = parseChordName(session.state.name);
    selectedRoot ??= parsed ? NOTE_NAMES[parsed.rootPc] : PRESET_ROOTS[0];
    selectedSuffix ??= parsed && PRESET_QUALITIES.some(item => item.suffix === parsed.suffix) ? parsed.suffix : '';
    const built = buildChordLine(session.state, session.instrument);
    const voicing = { frets: session.state.frets, baseFret: session.state.windowBase, fingers: session.state.fingers, barres: session.state.barres };
    return {
      surface: 'chord', identity, locale: options.locale,
      labels: { title: labels.panelTitle, presets: labels.presets, root: labels.root, quality: labels.quality,
        name: labels.name, label: labels.label, labelPlaceholder: labels.labelPlaceholder, baseFret: labels.baseFret,
        toolFret: labels.toolFret, toolFinger: labels.toolFinger, toolBarre: labels.toolBarre,
        help_fret: labels.help_fret, help_finger: labels.help_finger, help_barre: labels.help_barre,
        fingerNone: labels.fingerNone, clear: labels.clear, detected: labels.detected, dslLine: labels.dslLine,
        preview: labels.preview, noPresets: labels.noPresets,
        save: labels.save, saveAsNew: labels.saveAsNew, close: labels.close },
      state: session.state, draftRevision, presetRoots: PRESET_ROOTS,
      presetQualities: PRESET_QUALITIES.map(item => ({ suffix: item.suffix, label: item.label })),
      presetRoot: selectedRoot, presetSuffix: selectedSuffix,
      presetItems: getPresetVoicings(selectedRoot, selectedSuffix, session.instrument).map(item => ({
        state: stateFromVoicing(session.state.name, session.state.label, item),
        frets: formatFrets(item.frets), svg: diagramSvg(item, 1)
      })),
      previewSvg: diagramSvg(voicing, 2), chordLine: built.ok ? built.line : '',
      candidates: detectChordNames(session.state.frets, 8, session.instrument).map(item => item.name),
      ...(status ? { status } : {}), editingText: editingText(),
      surfaceEpoch: '', attemptId: '', revision
    };
  };
  const postToFrame = (message: Record<string, unknown>): void => frame.contentWindow?.postMessage({ channel: CHANNEL, message }, '*');
  const publish = (): void => {
    if (!surfaceEpoch) return;
    if (attemptId) pendingActionAttempts.add(attemptId);
    const invalidationRevision = ++revision;
    postToFrame({ type: 'invalidateSnapshot', surface: 'chord', surfaceEpoch, identity, revision: invalidationRevision });
    if (!ready) return;
    attemptId = crypto.randomUUID();
    const snapshot = { ...makeSnapshot(), surfaceEpoch, attemptId, revision: ++revision };
    applied = undefined;
    postToFrame({ type: 'setSnapshot', surface: 'chord', surfaceEpoch, attemptId, identity, snapshot });
  };
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== frame.contentWindow || !event.data || event.data.channel !== CHANNEL) return;
    const message = event.data.message as Record<string, unknown> | undefined;
    if (!message || disposed) return;
    if (message.type === 'surfaceReady' && message.surface === 'chord' && typeof message.surfaceEpoch === 'string') {
      const readyEpoch = message.surfaceEpoch;
      if (readyEpoch !== surfaceEpoch && readyEpoch === pendingSurfaceEpoch
        && message.challenge === pendingSurfaceChallenge && pendingSurfaceChallenge) {
        if (surfaceEpoch) retiredSurfaceEpochs.add(surfaceEpoch);
        surfaceEpoch = readyEpoch;
        pendingSurfaceEpoch = undefined;
        pendingSurfaceChallenge = undefined;
        ready = false;
        applied = undefined;
        actionSource = undefined;
        pendingActionAttempts.clear();
        challenge = undefined;
        ready = true;
        publish();
      } else if (readyEpoch !== surfaceEpoch) {
        if (retiredSurfaceEpochs.has(readyEpoch)) return;
        if (pendingSurfaceEpoch !== readyEpoch) {
          pendingSurfaceEpoch = readyEpoch;
          pendingSurfaceChallenge = crypto.randomUUID();
        }
        postToFrame({ type: 'requestReady', surface: 'chord', surfaceEpoch: readyEpoch, challenge: pendingSurfaceChallenge });
      } else if (message.challenge === challenge && challenge) {
        ready = true; challenge = undefined; publish();
      }
      return;
    }
    if (message.type === 'snapshotApplied' && message.surfaceEpoch === surfaceEpoch
      && message.attemptId === attemptId && message.revision === revision && sameChordIdentity(message.identity, identity)) {
      applied = { attemptId: message.attemptId as string, identity };
      actionSource = applied;
      pendingActionAttempts.clear();
      return;
    }
    const allowedActionAttempt = [applied?.attemptId, attemptId, actionSource?.attemptId].includes(String(message.attemptId))
      || pendingActionAttempts.has(String(message.attemptId));
    if (message.type !== 'action' || message.surfaceEpoch !== surfaceEpoch || !allowedActionAttempt
      || !sameChordIdentity(message.identity, identity)
      || !message.action || typeof message.action !== 'object') return;
    const action = message.action as Record<string, unknown>;
    const payload = action.payload && typeof action.payload === 'object' ? action.payload as Record<string, unknown> : {};
    const mutatesDraft = action.command === 'chord.change' || action.command === 'chord.applyPreset' || action.command === 'chord.presets';
    const savesDraft = action.command === 'chord.save' || action.command === 'chord.saveAsNew';
    if (!Number.isSafeInteger(payload.draftRevision)) return;
    const actionDraftRevision = payload.draftRevision as number;
    if ((mutatesDraft && actionDraftRevision <= draftRevision)
      || (!mutatesDraft && !savesDraft && actionDraftRevision !== draftRevision)) return;
    if (savesDraft) {
      const latestState = sanitizeState(payload.state);
      if (!latestState || actionDraftRevision < draftRevision
        || actionDraftRevision === draftRevision && !sameChordState(latestState, session.state)) return;
      session.state = latestState;
      draftRevision = actionDraftRevision;
    } else if (mutatesDraft) draftRevision = actionDraftRevision;
    if (action.command === 'chord.change') {
      const field = payload.field;
      const value = payload.value;
      const next = { ...session.state, frets: [...session.state.frets], fingers: [...session.state.fingers] };
      if ((field === 'name' || field === 'label') && typeof value === 'string') next[field] = value;
      else if (field === 'state' && value && typeof value === 'object') {
        const updated = sanitizeState(value);
        if (!updated) return;
        session.state = updated;
        publish();
        return;
      }
      else if ((field === 'fret' || field === 'finger') && value && typeof value === 'object') {
        const item = value as Record<string, unknown>;
        if (!Number.isSafeInteger(item.string) || (item.string as number) < 0 || (item.string as number) >= STRING_COUNT) return;
        const index = item.string as number;
        if (field === 'fret') next.frets[index] = item.fret === 'x' ? 'x' : Number.isInteger(Number(item.fret)) && Number(item.fret) >= 0 ? Number(item.fret) : 0;
        else next.fingers[index] = ['1', '2', '3', '4', 'T'].includes(String(item.finger))
          ? String(item.finger) as ChordEditorState['fingers'][number] : null;
      } else return;
      session.state = sanitizeState(next)!;
      publish();
      return;
    }
    if (action.command === 'chord.applyPreset') {
      const next = sanitizeState(payload.state); if (next) { session.state = next; publish(); } return;
    }
    if (action.command === 'chord.presets' && typeof payload.root === 'string' && typeof payload.suffix === 'string') {
      selectedRoot = payload.root; selectedSuffix = payload.suffix; session.state = { ...session.state, name: selectedRoot + selectedSuffix }; publish(); return;
    }
    if (action.command === 'chord.close') { dialog.close(); return; }
    if ((action.command === 'chord.save' || action.command === 'chord.saveAsNew') && !saving) {
      saving = true;
      void (async () => {
        try {
          const built = buildChordLine(session.state, session.instrument);
          if (!built.ok) throw new Error(formatChordDefinitionError(built.error, built.detail, options.locale));
          const plan = planChordSave(originalSource, built.line, built.definition, session.line, action.command === 'chord.saveAsNew');
          if (plan.kind === 'duplicate') throw new Error(labels.duplicate(plan.key));
          const nextSource = applyPlan(originalSource, plan);
          if (!await options.apply(nextSource, originalSource)) throw new Error('Source changed. Reopen the chord editor before saving.');
          status = { text: labels.saved(built.definition.name), error: false }; publish();
          dialog.close();
        } catch (error) {
          status = { text: error instanceof Error ? error.message : String(error), error: true }; publish();
        } finally { saving = false; }
      })();
    }
  };
  const cleanup = (): void => { disposed = true; window.removeEventListener('message', onMessage); dialog.remove(); };
  window.addEventListener('message', onMessage);
  dialog.addEventListener('close', cleanup, { once: true });
  dialog.addEventListener('cancel', cleanup, { once: true });
  dialog.showModal();
}

function sameChordIdentity(value: unknown, identity: { surface: 'chord'; documentUri: string; documentVersion: number; sessionGeneration: number }): boolean {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return candidate.surface === identity.surface && candidate.documentUri === identity.documentUri
    && candidate.documentVersion === identity.documentVersion && candidate.sessionGeneration === identity.sessionGeneration;
}

function sameChordState(left: ChordEditorState, right: ChordEditorState): boolean {
  return left.name === right.name && left.label === right.label && left.windowBase === right.windowBase
    && left.frets.length === right.frets.length && left.frets.every((fret, index) => fret === right.frets[index])
    && left.fingers.length === right.fingers.length && left.fingers.every((finger, index) => finger === right.fingers[index])
    && left.barres.length === right.barres.length && left.barres.every((barre, index) => {
      const other = right.barres[index];
      return barre.fret === other.fret && barre.from === other.from && barre.to === other.to;
    });
}
