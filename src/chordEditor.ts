// Chord diagram editor panel (webview) and its entry points: command, CodeLens, preview click.

import * as vscode from 'vscode';
import { ChordDefinitionError, STRING_COUNT, chordKey, formatFrets, isChordDefinitionLine, isValidChordLabel, isValidChordName, parseChordDefinition, splitChordKey } from './chordDefinition';
import { NOTE_NAMES, detectChordNames, parseChordName } from './chordDetect';
import { ChordEditorState, buildChordLine, createEditorSession, planChordSave, stateFromVoicing } from './chordEditorModel';
import { PRESET_QUALITIES, PRESET_ROOTS, getPresetVoicings } from './chordPresets';
import { parseGuitarDsl } from './compiler';
import { parseCapoValue } from './capo';
import { ChordEditorMessages, SupportedLocale, formatChordDefinitionError, getChordEditorMessages } from './i18n';
import { DIAGRAM_FINGER_UNIT_HEIGHT, DIAGRAM_UNIT_HEIGHT, DIAGRAM_UNIT_WIDTH, renderChordDiagramSvg } from './render/chordDiagram';
import { renderSurfaceShell, VSCodeSurfaceHost } from './adapters/vscodeSurface';
import type { ChordIdentity, ChordSnapshot, SurfaceAction } from '@guitardsl/ui/vue/model/protocol';
import { createInstrumentModel, InstrumentModel } from './instrumentModel';

export const EDIT_CHORD_COMMAND = 'guitardsl.editChordDiagram';

function diagramSvg(voicing: Parameters<typeof renderChordDiagramSvg>[0], scale: number): string {
  const h = DIAGRAM_UNIT_HEIGHT + DIAGRAM_FINGER_UNIT_HEIGHT;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DIAGRAM_UNIT_WIDTH * scale}" height="${h * scale}" viewBox="0 0 ${DIAGRAM_UNIT_WIDTH} ${h}" font-family="sans-serif">${renderChordDiagramSvg(voicing)}</svg>`;
}

/** Keeps only well-formed state from the webview (it is re-validated by buildChordLine). */
function sanitizeState(raw: any): ChordEditorState | null {
  if (!raw || !Array.isArray(raw.frets) || raw.frets.length !== STRING_COUNT) return null;
  const frets = raw.frets.map((f: any) => (f === 'x' ? 'x' : Number.isInteger(f) && f >= 0 ? f : 0));
  const fingers = Array.isArray(raw.fingers) && raw.fingers.length === STRING_COUNT
    ? raw.fingers.map((f: any) => (['1', '2', '3', '4', 'T'].includes(f) ? f : null))
    : new Array(STRING_COUNT).fill(null);
  const barres = Array.isArray(raw.barres)
    ? raw.barres.filter((b: any) => b && Number.isInteger(b.fret) && Number.isInteger(b.from) && Number.isInteger(b.to))
      .map((b: any) => ({ fret: b.fret, from: b.from, to: b.to }))
    : [];
  const windowBase = Number.isInteger(raw.windowBase) && raw.windowBase >= 1 ? raw.windowBase : 1;
  return { name: String(raw.name ?? ''), label: String(raw.label ?? ''), frets, fingers, barres, windowBase };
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

export class ChordEditorPanel {
  private static current: ChordEditorPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly m: ChordEditorMessages;
  private uri!: vscode.Uri;
  private line: number | undefined;
  private initialState!: ChordEditorState;
  private instrument: InstrumentModel = createInstrumentModel();
  private surfaceHost: VSCodeSurfaceHost;
  private sessionGeneration = 0;
  private documentVersion = -1;
  private originalSource = '';
  private originalDefinitionLine: string | undefined;
  private presetRoot: string | undefined;
  private presetSuffix: string | undefined;
  private status: { text: string; error: boolean } | undefined;
  private saving = false;
  private draftRevision = 0;
  private disposed = false;

  static show(extensionUri: vscode.Uri, doc: vscode.TextDocument, key: string, locale: SupportedLocale): void {
    if (!ChordEditorPanel.current) {
      ChordEditorPanel.current = new ChordEditorPanel(extensionUri, locale);
    }
    ChordEditorPanel.current.load(doc, key);
  }

  private constructor(extensionUri: vscode.Uri, private readonly locale: SupportedLocale) {
    this.m = getChordEditorMessages(locale);
    const mediaRoot = vscode.Uri.joinPath(extensionUri, 'media');
    this.panel = vscode.window.createWebviewPanel('guitardslChordEditor', this.m.panelTitle, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [mediaRoot]
    });
    this.surfaceHost = new VSCodeSurfaceHost('chord', this.panel.webview, message => {
      void this.handleSurfaceAction(message.identity as ChordIdentity, message.action);
    });
    this.panel.webview.html = renderSurfaceShell(this.panel.webview, extensionUri, 'chord');
    this.panel.webview.onDidReceiveMessage(msg => {
      if (isSurfaceMessage(msg)) this.surfaceHost.handle(msg);
      else void this.onMessage(msg);
    });
    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.surfaceHost.dispose();
      ChordEditorPanel.current = undefined;
    });
  }

  private load(doc: vscode.TextDocument, key: string): void {
    const session = createEditorSession(doc.getText(), key);
    this.instrument = session.instrument;
    this.uri = doc.uri;
    this.documentVersion = doc.version;
    this.originalSource = doc.getText();
    this.sessionGeneration++;
    this.line = session.line;
    this.originalDefinitionLine = this.line === undefined ? undefined : doc.lineAt(this.line).text;
    this.initialState = session.state;
    this.draftRevision = 0;
    this.presetRoot = undefined;
    this.presetSuffix = undefined;
    this.status = undefined;
    this.panel.title = `${this.m.panelTitle}: ${key}`;
    this.panel.reveal();
    this.postLoad();
  }

  private editingText(): string {
    return this.line === undefined ? this.m.editingNew : this.m.editingExisting(this.line + 1);
  }

  private postLoad(): void {
    const parsed = parseChordName(this.initialState.name);
    this.presetRoot ??= parsed ? NOTE_NAMES[parsed.rootPc] : PRESET_ROOTS[0];
    this.presetSuffix ??= parsed && PRESET_QUALITIES.some(q => q.suffix === parsed.suffix) ? parsed.suffix : '';
    this.publishSnapshot();
  }

  private async onMessage(msg: any): Promise<void> {
    if (msg.command === 'ready') {
      this.postLoad();
    } else if (msg.command === 'change') {
      const state = sanitizeState(msg.state);
      if (state) this.postPreview(state);
    } else if (msg.command === 'presets') {
      this.postPresets(String(msg.root), String(msg.suffix));
    } else if (msg.command === 'save') {
      const state = sanitizeState(msg.state);
      if (state) await this.save(state, msg.asNew === true, this.sessionGeneration);
    } else if (msg.command === 'close') {
      this.panel.dispose();
    }
  }

  private postPreview(state: ChordEditorState): void {
    this.initialState = state;
    this.publishSnapshot();
  }

  private postPresets(root: string, suffix: string): void {
    const name = root + suffix;
    this.presetRoot = root;
    this.presetSuffix = suffix;
    this.initialState = { ...this.initialState, name };
    this.publishSnapshot();
  }

  private async handleSurfaceAction(identity: ChordIdentity, action: SurfaceAction): Promise<void> {
    if (identity.documentUri !== this.uri.toString() || identity.documentVersion !== this.documentVersion
      || identity.sessionGeneration !== this.sessionGeneration || this.saving) return;
    const payload = action.payload ?? {};
    const draftRevision = payload.draftRevision;
    const mutatesDraft = action.command === 'chord.change' || action.command === 'chord.applyPreset' || action.command === 'chord.presets';
    const savesDraft = action.command === 'chord.save' || action.command === 'chord.saveAsNew';
    if (!Number.isSafeInteger(draftRevision)) return;
    const actionDraftRevision = draftRevision as number;
    if ((mutatesDraft && actionDraftRevision <= this.draftRevision)
      || (!mutatesDraft && !savesDraft && actionDraftRevision !== this.draftRevision)) return;
    if (savesDraft) {
      const latestState = sanitizeState(payload.state);
      if (!latestState || actionDraftRevision < this.draftRevision
        || actionDraftRevision === this.draftRevision && !sameChordState(latestState, this.initialState)) return;
      this.initialState = latestState;
      this.draftRevision = actionDraftRevision;
    } else if (mutatesDraft) this.draftRevision = actionDraftRevision;
    if (action.command === 'chord.change') {
      const field = payload.field;
      const value = payload.value;
      const next = { ...this.initialState, frets: [...this.initialState.frets], fingers: [...this.initialState.fingers] };
      if ((field === 'name' || field === 'label') && typeof value === 'string') next[field] = value;
      else if (field === 'state' && value && typeof value === 'object') {
        const state = sanitizeState(value);
        if (!state) return;
        this.postPreview(state);
        return;
      }
      else if ((field === 'fret' || field === 'finger') && value && typeof value === 'object') {
        const item = value as Record<string, unknown>;
        if (!Number.isSafeInteger(item.string) || (item.string as number) < 0 || (item.string as number) >= STRING_COUNT) return;
        const string = item.string as number;
        if (field === 'fret') next.frets[string] = item.fret === 'x' ? 'x' : Number.isInteger(Number(item.fret)) && Number(item.fret) >= 0 ? Number(item.fret) : 0;
        else next.fingers[string] = ['1', '2', '3', '4', 'T'].includes(String(item.finger))
          ? String(item.finger) as ChordEditorState['fingers'][number] : null;
      } else return;
      this.postPreview(next);
    } else if (action.command === 'chord.applyPreset') {
      const state = sanitizeState(payload.state);
      if (state) this.postPreview(state);
    } else if (action.command === 'chord.presets' && typeof payload.root === 'string' && typeof payload.suffix === 'string') {
      this.postPresets(payload.root, payload.suffix);
    } else if (action.command === 'chord.save') await this.save(this.initialState, false, identity.sessionGeneration);
    else if (action.command === 'chord.saveAsNew') await this.save(this.initialState, true, identity.sessionGeneration);
    else if (action.command === 'chord.close') this.panel.dispose();
  }

  private publishSnapshot(): void {
    const parsed = parseChordName(this.initialState.name);
    const root = this.presetRoot ?? (parsed ? NOTE_NAMES[parsed.rootPc] : PRESET_ROOTS[0]);
    const suffix = this.presetSuffix ?? (parsed && PRESET_QUALITIES.some(q => q.suffix === parsed.suffix) ? parsed.suffix : '');
    const built = buildChordLine(this.initialState, this.instrument);
    const voicing = { frets: this.initialState.frets, baseFret: this.initialState.windowBase, fingers: this.initialState.fingers, barres: this.initialState.barres };
    const identity: ChordIdentity = { surface: 'chord', documentUri: this.uri.toString(),
      documentVersion: this.documentVersion, sessionGeneration: this.sessionGeneration };
    const snapshot = {
      surface: 'chord', identity, locale: this.locale,
      labels: { title: this.m.panelTitle, presets: this.m.presets, root: this.m.root, quality: this.m.quality,
        name: this.m.name, label: this.m.label, labelPlaceholder: this.m.labelPlaceholder, baseFret: this.m.baseFret,
        toolFret: this.m.toolFret, toolFinger: this.m.toolFinger, toolBarre: this.m.toolBarre,
        help_fret: this.m.help_fret, help_finger: this.m.help_finger, help_barre: this.m.help_barre,
        fingerNone: this.m.fingerNone, clear: this.m.clear, detected: this.m.detected, dslLine: this.m.dslLine,
        preview: this.m.preview, noPresets: this.m.noPresets,
        save: this.m.save, saveAsNew: this.m.saveAsNew, close: this.m.close },
      state: this.initialState, presetRoots: PRESET_ROOTS,
      draftRevision: this.draftRevision,
      presetQualities: PRESET_QUALITIES.map(item => ({ suffix: item.suffix, label: item.label })),
      presetRoot: root, presetSuffix: suffix,
      presetItems: getPresetVoicings(root, suffix, this.instrument).map(item => ({
        state: stateFromVoicing(this.initialState.name, this.initialState.label, item),
        frets: formatFrets(item.frets), svg: diagramSvg(item, 1)
      })),
      previewSvg: diagramSvg(voicing, 2), chordLine: built.ok ? built.line : '',
      candidates: detectChordNames(this.initialState.frets, 8, this.instrument).map(item => item.name),
      ...(this.status ? { status: this.status } : {}), editingText: this.editingText(),
      surfaceEpoch: '', attemptId: '', revision: this.sessionGeneration
    } satisfies ChordSnapshot;
    this.surfaceHost.set({ surface: 'chord', identity, content: snapshot as unknown as Record<string, unknown> });
  }

  private async save(state: ChordEditorState, asNew: boolean, sessionGeneration: number): Promise<void> {
    if (this.saving || sessionGeneration !== this.sessionGeneration) return;
    this.saving = true;
    const uri = this.uri;
    const line = this.line;
    const expectedSessionGeneration = this.sessionGeneration;
    const result = await applyChordSave(uri, state, line, asNew, {
      documentVersion: this.documentVersion,
      source: this.originalSource,
      line,
      definitionLine: this.originalDefinitionLine,
      isSessionCurrent: () => !this.disposed && this.sessionGeneration === expectedSessionGeneration && this.uri === uri
    });
    if (sessionGeneration !== this.sessionGeneration || uri !== this.uri || this.disposed) { this.saving = false; return; }
    if (!result.ok) {
      const text = result.error === 'duplicate' ? this.m.duplicate(result.detail)
        : result.error === 'stale' ? (this.locale === 'ja' ? '編集対象の文書またはコードが変更されています。コード図エディターを開き直してください。'
          : 'The target document or chord definition changed. Reopen the chord editor before saving.')
          : formatChordDefinitionError(result.error, result.detail, this.locale);
      this.postStatus(text, true);
      this.saving = false;
      return;
    }
    if (result.applied) {
      this.line = result.line;
      this.documentVersion = result.documentVersion ?? this.documentVersion;
      this.originalSource = result.source ?? this.originalSource;
      this.originalDefinitionLine = result.line === undefined ? undefined : this.originalSource.split(/\r?\n/u)[result.line];
      this.panel.title = `${this.m.panelTitle}: ${result.key}`;
      this.postStatus(this.m.saved(result.key), false);
    }
    this.saving = false;
  }

  private postStatus(text: string, error: boolean): void {
    this.status = { text, error };
    this.publishSnapshot();
  }
}

function isSurfaceMessage(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && (value as Record<string, unknown>).surface === 'chord'
    && ['surfaceReady', 'snapshotApplied', 'action'].includes(String((value as Record<string, unknown>).type));
}

export type ChordSaveResult =
  | { ok: true; applied: boolean; key: string; line?: number; documentVersion?: number; source?: string }
  | { ok: false; error: ChordDefinitionError | 'duplicate' | 'stale'; detail: string };

export interface ChordSaveExpectation {
  readonly documentVersion: number;
  readonly source: string;
  readonly line: number | undefined;
  readonly definitionLine: string | undefined;
  readonly isSessionCurrent: () => boolean;
}

/**
 * Writes the editor state into the document as a `chord` line (spec extension.md §4A.4) with an
 * undoable WorkspaceEdit. `editingLine` is the definition being edited, if any.
 */
export async function applyChordSave(
  uri: vscode.Uri,
  state: ChordEditorState,
  editingLine: number | undefined,
  asNew: boolean,
  expected?: ChordSaveExpectation
): Promise<ChordSaveResult> {
  const expectationMatches = (doc?: vscode.TextDocument): boolean => !expected
    || (expected.isSessionCurrent() && doc !== undefined && !doc.isClosed
      && doc.uri.toString() === uri.toString() && doc.version === expected.documentVersion
      && doc.getText() === expected.source
      && (expected.line === undefined
        ? expected.definitionLine === undefined
        : expected.line < doc.lineCount && doc.lineAt(expected.line).text === expected.definitionLine));
  if (expected && !expected.isSessionCurrent()) return { ok: false, error: 'stale', detail: 'session changed' };
  const doc = await vscode.workspace.openTextDocument(uri);
  if (expected && !expectationMatches(doc)) return { ok: false, error: 'stale', detail: 'source changed' };
  const score = parseGuitarDsl(doc.getText());
  const instrument = createInstrumentModel(score.tuning, parseCapoValue(score.capo) ?? 0);
  const built = buildChordLine(state, instrument);
  if (!built.ok) {
    return { ok: false, error: built.error, detail: built.detail };
  }
  // The document may have changed since the editor opened: re-check that the edited line is still a definition.
  const current = editingLine !== undefined && editingLine < doc.lineCount && isChordDefinitionLine(doc.lineAt(editingLine).text) ? editingLine : undefined;
  const plan = planChordSave(doc.getText(), built.line, built.definition, current, asNew);
  if (plan.kind === 'duplicate') {
    return { ok: false, error: 'duplicate', detail: plan.key };
  }

  const edit = new vscode.WorkspaceEdit();
  if (plan.kind === 'replace') {
    // Keep the line's indentation and end-of-line comment.
    const old = doc.lineAt(plan.line).text;
    const indent = old.match(/^\s*/)![0];
    const comment = old.match(/\s#.*$/)?.[0] ?? '';
    edit.replace(doc.uri, doc.lineAt(plan.line).range, indent + plan.text + comment);
  } else if (plan.line < doc.lineCount) {
    edit.insert(doc.uri, new vscode.Position(plan.line, 0), plan.text + '\n');
  } else {
    const last = doc.lineAt(doc.lineCount - 1);
    edit.insert(doc.uri, last.range.end, (last.text === '' ? '' : '\n') + plan.text + '\n');
  }
  const key = chordKey(built.definition.name, built.definition.label);
  if (expected && !expectationMatches(doc)) return { ok: false, error: 'stale', detail: 'source changed before apply' };
  if (!(await vscode.workspace.applyEdit(edit))) {
    return { ok: true, applied: false, key };
  }
  const updatedDoc = await vscode.workspace.openTextDocument(uri);
  const source = updatedDoc.getText();
  const updated = parseGuitarDsl(source);
  return { ok: true, applied: true, key,
    line: updated.chordDefinitions.find(d => chordKey(d.name, d.label) === key)?.line,
    ...(expected ? { documentVersion: updatedDoc.version, source } : {}) };
}

/** CodeLens "Edit Diagram" above every valid `chord` definition line. */
export class ChordDefinitionCodeLensProvider implements vscode.CodeLensProvider {
  constructor(private readonly m: ChordEditorMessages) {}

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const lenses: vscode.CodeLens[] = [];
    const score = parseGuitarDsl(doc.getText());
    const instrument = createInstrumentModel(score.tuning, parseCapoValue(score.capo) ?? 0);
    for (let i = 0; i < doc.lineCount; i++) {
      const text = doc.lineAt(i).text;
      if (!isChordDefinitionLine(text)) continue;
      const parsed = parseChordDefinition(text, instrument);
      if (!parsed.ok) continue;
      const key = chordKey(parsed.definition.name, parsed.definition.label);
      lenses.push(new vscode.CodeLens(doc.lineAt(i).range, {
        title: this.m.codeLens,
        command: EDIT_CHORD_COMMAND,
        arguments: [doc.uri, key]
      }));
    }
    return lenses;
  }
}

/** Quick pick of defined keys, used-but-undefined keys and "New…"; returns the chosen key. */
export async function pickChordKey(doc: vscode.TextDocument, m: ChordEditorMessages): Promise<string | undefined> {
  const score = parseGuitarDsl(doc.getText());
  const defined = score.chordDefinitions.map(d => chordKey(d.name, d.label));
  const used = score.usedChords.filter(k => !defined.includes(k));
  type Item = vscode.QuickPickItem & { key?: string };
  const items: Item[] = [];
  if (defined.length > 0) {
    items.push({ label: m.pickDefined, kind: vscode.QuickPickItemKind.Separator });
    score.chordDefinitions.forEach(d => items.push({ label: chordKey(d.name, d.label), description: formatFrets(d.frets), key: chordKey(d.name, d.label) }));
  }
  if (used.length > 0) {
    items.push({ label: m.pickUsed, kind: vscode.QuickPickItemKind.Separator });
    used.forEach(k => items.push({ label: k, key: k }));
  }
  items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: `$(add) ${m.pickNew}` });

  const picked = await vscode.window.showQuickPick(items, { placeHolder: m.pickPlaceholder });
  if (!picked) return undefined;
  if (picked.key) return picked.key;
  return vscode.window.showInputBox({
    prompt: m.newNamePrompt,
    validateInput: value => (isValidChordKey(value.trim()) ? undefined : m.invalidName)
  }).then(v => v?.trim() || undefined);
}

export function isValidChordKey(key: string): boolean {
  const { name, label } = splitChordKey(key);
  return isValidChordName(name) && (label === undefined || isValidChordLabel(label));
}
