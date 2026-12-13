import * as vscode from 'vscode';
import { parseGuitarDsl, type ParsedScore } from '@guitardsl/core/compiler';
import { getMessages, getScoreSettingsEditorMessages, type SupportedLocale } from '../i18n';
import { buildScoreAnalysis } from '@guitardsl/core/scoreAnalysis';
import { buildScoreProperties, planScorePropertyEdit, SCORE_PROPERTY_DEFINITIONS, type ScorePropertyEditRequest } from '@guitardsl/core/scoreProperties';
import { renderSurfaceShell, VSCodeSurfaceHost } from '../adapters/vscodeSurface';
import type { InspectorContext, InspectorPresentation } from './inspectorController';
import type { InspectorSnapshot, InspectorIdentity, SurfaceAction } from '@guitardsl/ui/vue/model/protocol';

/** Internal E2E probe for the resolved production view; not used by runtime behavior. */
export const inspectorViewTestProbe: {
  resolvedView?: vscode.WebviewView;
  ready?: boolean;
  isCurrentSnapshotApplied?: () => boolean;
  getContext?: () => InspectorContext;
  getGeneration?: () => number;
  dispatchMessage?: (message: unknown) => boolean | Promise<boolean>;
} = {};

export class GuitarDslInspectorView implements vscode.WebviewViewProvider, InspectorPresentation {
  private view: vscode.WebviewView | undefined;
  private viewReady = false;
  private viewSubscriptions: vscode.Disposable[] = [];
  private getContext: () => InspectorContext = () => ({ kind: 'empty' });
  private getProgressionTabAvailable: () => boolean = () => false;
  private disposed = false;
  private generation = 0;
  private handleMessage: (message: unknown) => boolean | Promise<boolean> = () => false;
  private noteGeneration: (generation: number) => void = () => {};
  private onViewDisposed: () => void = () => {};
  private surfaceHost: VSCodeSurfaceHost | undefined;
  private activeTab: InspectorSnapshot['activeTab'] = 'document';
  private lastPostedContext: InspectorContext | undefined;
  private propertyError: { uri: string; version: number; id: string; message: string } | undefined;
  private shellInitialized = false;

  constructor(private readonly locale: SupportedLocale, private readonly extensionUri: vscode.Uri) {}

  setContextProvider(
    getContext: () => InspectorContext,
    handleMessage: (message: unknown) => boolean | Promise<boolean> = () => false,
    noteGeneration: (generation: number) => void = () => {},
    onViewDisposed: () => void = () => {},
    getProgressionTabAvailable: () => boolean = () => false
  ): void {
    this.getContext = getContext;
    inspectorViewTestProbe.getContext = getContext;
    inspectorViewTestProbe.isCurrentSnapshotApplied = () => this.isCurrentSnapshotApplied();
    this.handleMessage = handleMessage;
    inspectorViewTestProbe.getGeneration = () => this.generation;
    inspectorViewTestProbe.dispatchMessage = message => this.handleMessage(message);
    this.noteGeneration = noteGeneration;
    this.onViewDisposed = onViewDisposed;
    this.getProgressionTabAvailable = getProgressionTabAvailable;
    this.noteGeneration(this.generation);
    this.render();
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    if (this.disposed) return;
    if (this.view) this.releaseView(this.view);
    this.view = webviewView;
    this.viewReady = false;
    this.shellInitialized = false;
    inspectorViewTestProbe.resolvedView = webviewView;
    inspectorViewTestProbe.ready = false;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media', 'ui'), vscode.Uri.joinPath(this.extensionUri, 'media', 'fonts')]
    };
    this.surfaceHost = new VSCodeSurfaceHost('inspector', webviewView.webview, message => {
      void this.handleSurfaceAction(message.identity as InspectorIdentity, message.action);
    });
    this.viewSubscriptions = [
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) this.render();
      }),
      webviewView.webview.onDidReceiveMessage(message => {
        if (isSurfaceMessage(message)) {
          this.surfaceHost?.handle(message);
          if ((message as { type?: unknown }).type === 'snapshotApplied') {
            this.viewReady = true;
            inspectorViewTestProbe.ready = true;
          }
          return;
        }
        void this.handleMessage(message);
      }),
      webviewView.onDidDispose(() => this.releaseView(webviewView))
    ];
    this.render();
  }

  contextChanged(): void {
    if (this.disposed) return;
    this.generation++;
    this.noteGeneration(this.generation);
    if (this.view?.visible) this.postCurrentContext();
  }

  show(preserveFocus: boolean): boolean {
    if (!this.view) return false;
    this.view.show(preserveFocus);
    if (!this.viewReady) this.surfaceHost?.retry();
    return true;
  }

  async postMessage(message: unknown): Promise<boolean> {
    if (!this.view || this.disposed) return false;
    return this.view.webview.postMessage(message);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.view) this.releaseView(this.view);
    if (inspectorViewTestProbe.getGeneration) inspectorViewTestProbe.getGeneration = undefined;
    if (inspectorViewTestProbe.dispatchMessage) inspectorViewTestProbe.dispatchMessage = undefined;
    if (inspectorViewTestProbe.isCurrentSnapshotApplied) inspectorViewTestProbe.isCurrentSnapshotApplied = undefined;
  }

  private render(): void {
    if (!this.view || this.disposed) return;
    if (!this.shellInitialized) {
      const shell = renderSurfaceShell(this.view.webview, this.extensionUri, 'inspector');
      this.view.webview.html = shell;
      this.shellInitialized = true;
    }
    this.postCurrentContext();
  }

  private replayCurrentContext(): void {
    if (!this.view || this.disposed) return;
    this.generation++;
    this.noteGeneration(this.generation);
    this.postCurrentContext();
  }

  private postCurrentContext(): void {
    if (!this.view || this.disposed) return;
    const context = this.getContext();
    if (context.kind === 'document' && this.lastPostedContext
      && this.lastPostedContext.kind !== 'document' && this.lastPostedContext.kind !== 'empty') {
      this.activeTab = 'document';
    }
    this.lastPostedContext = context;
    const messages = getMessages(this.locale);
    const uri = context.kind === 'empty' ? '' : context.uri;
    const version = context.kind === 'empty' ? -1 : context.version;
    const identity: InspectorIdentity = {
      surface: 'inspector', documentUri: uri, documentVersion: version,
      inspectorGeneration: this.generation,
      ...(context.kind !== 'empty' && context.kind !== 'document' ? { sessionGeneration: context.sessionGeneration } : {})
    };
    const status = context.kind === 'document' ? messages.inspectorDocumentStatus
      : context.kind === 'progression' ? messages.uiProgressionTitle
        : context.kind === 'variables' ? (this.locale === 'ja' ? 'パターン' : 'Patterns')
          : context.kind === 'settings' ? context.status : messages.inspectorEmptyStatus;
    const description = context.kind === 'document' ? messages.inspectorDocumentDescription
      : context.kind === 'progression' ? messages.uiProgressionDescription
        : context.kind === 'variables' ? messages.inspectorVariablesDescription
          : context.kind === 'settings' ? context.description : messages.inspectorEmptyDescription;
    const availableTabs: InspectorSnapshot['availableTabs'] = ['document', 'variables', 'settings', 'progression', 'analysis'];
    const disabledTabs: NonNullable<InspectorSnapshot['disabledTabs']> = [
      ...(context.kind === 'empty' ? ['document', 'variables', 'settings', 'analysis'] as const : []),
      ...(!this.getProgressionTabAvailable() && context.kind !== 'progression' ? ['progression'] as const : [])
    ];
    this.activeTab = context.kind === 'variables' ? 'variables' : context.kind === 'settings' ? 'settings'
      : context.kind === 'progression' ? 'progression' : context.kind === 'empty' ? 'document' : this.activeTab;
    const sourceDocument = context.kind === 'document'
      ? vscode.workspace.textDocuments.find(item => item.uri.toString() === context.uri && item.version === context.version)
      : undefined;
    const source = sourceDocument?.getText() ?? '';
    const parsedScore = sourceDocument ? parseGuitarDsl(source) : undefined;
    const snapshotContext = context.kind === 'document' && this.activeTab === 'analysis'
      ? makeAnalysisSnapshot(parsedScore ?? parseGuitarDsl(source), source, status, description, this.locale)
      : makeContextSnapshot(context, status, description, this.locale, sourceDocument, parsedScore, this.propertyError);
    const snapshot = {
      surface: 'inspector', identity, locale: this.locale, activeTab: this.activeTab, availableTabs, disabledTabs,
      context: snapshotContext, labels: inspectorLabels(messages, this.locale),
      surfaceEpoch: '', attemptId: '', revision: this.generation
    } satisfies InspectorSnapshot;
    this.surfaceHost?.set({ surface: 'inspector', identity, content: snapshot as unknown as Record<string, unknown> });
  }

  private isCurrentSnapshotApplied(): boolean {
    const context = this.getContext();
    const identity: InspectorIdentity = {
      surface: 'inspector',
      documentUri: context.kind === 'empty' ? '' : context.uri,
      documentVersion: context.kind === 'empty' ? -1 : context.version,
      inspectorGeneration: this.generation,
      ...(context.kind !== 'empty' && context.kind !== 'document' ? { sessionGeneration: context.sessionGeneration } : {})
    };
    return this.surfaceHost?.isApplied(identity) ?? false;
  }

  private async handleSurfaceAction(identity: InspectorIdentity, action: SurfaceAction): Promise<void> {
    const context = this.getContext();
    const uri = context.kind === 'empty' ? '' : context.uri;
    const version = context.kind === 'empty' ? -1 : context.version;
    if (identity.documentUri !== uri || identity.documentVersion !== version
      || identity.inspectorGeneration !== this.generation) return;
    const sessionGeneration = context.kind === 'empty' || context.kind === 'document' ? undefined : context.sessionGeneration;
    if (identity.sessionGeneration !== sessionGeneration) return;
    const base = { generation: this.generation, documentUri: uri, documentVersion: version,
      sessionUri: uri, sessionVersion: version, ...(sessionGeneration === undefined ? {} : { sessionGeneration }) };
    const payload = action.payload ?? {};
    if (action.command === 'inspector.draftState' && context.kind === 'variables'
      && payload.kind === 'variables' && Number.isSafeInteger(payload.stateRevision)
      && typeof payload.dirty === 'boolean') {
      await this.handleMessage({ ...base, revision: context.revision, command: 'variablesFormDraftState',
        stateRevision: payload.stateRevision, dirty: payload.dirty });
      return;
    }
    if (action.command === 'inspector.tab' && typeof payload.tab === 'string'
      && ['document', 'variables', 'settings', 'progression', 'analysis'].includes(payload.tab)) {
      const accepted = await this.handleMessage({ ...base, command: 'inspectorSelectTab', tab: payload.tab });
      if (accepted) this.activeTab = payload.tab as InspectorSnapshot['activeTab'];
      this.postCurrentContext();
      return;
    }
    if (action.command === 'properties.commit') {
      const request = payload.request as ScorePropertyEditRequest | undefined;
      if (context.kind !== 'document' || this.activeTab !== 'document' || !request
        || !SCORE_PROPERTY_DEFINITIONS.some(definition => definition.id === request.key)
        || (request.kind !== 'set' && request.kind !== 'reset')
        || (request.kind === 'set' && typeof request.value !== 'string')) return;
      if (typeof payload.expectedValue !== 'string' || typeof payload.expectedDefined !== 'boolean') return;
      const document = vscode.workspace.textDocuments.find(item => item.uri.toString() === uri);
      if (!document || document.version !== version) return;
      const source = document.getText();
      const score = parseGuitarDsl(source);
      const expectedProperty = buildScoreProperties(source, score).find(item => item.id === request.key);
      if (!expectedProperty || expectedProperty.value !== payload.expectedValue || expectedProperty.defined !== payload.expectedDefined) {
        this.propertyError = { uri, version, id: request.key, message: this.locale === 'ja' ? 'ソースが更新されたため、もう一度入力してください。' : 'The source changed; edit this value again.' };
        this.postCurrentContext();
        return;
      }
      const expectedSource = source;
      const result = planScorePropertyEdit(source, score, request);
      if (!result.ok) {
        this.propertyError = { uri, version, id: request.key, message: scorePropertyErrorMessage(result.code, this.locale) };
        this.postCurrentContext();
        return;
      }
      if (result.resultingSource === source) {
        this.propertyError = undefined;
        return;
      }
      if (document.version !== version || document.getText() !== expectedSource) return;
      let prefix = 0;
      while (prefix < source.length && prefix < result.resultingSource.length && source[prefix] === result.resultingSource[prefix]) prefix++;
      let suffix = 0;
      while (suffix < source.length - prefix && suffix < result.resultingSource.length - prefix
        && source[source.length - 1 - suffix] === result.resultingSource[result.resultingSource.length - 1 - suffix]) suffix++;
      const workspaceEdit = new vscode.WorkspaceEdit();
      workspaceEdit.replace(document.uri,
        new vscode.Range(document.positionAt(prefix), document.positionAt(source.length - suffix)),
        result.resultingSource.slice(prefix, result.resultingSource.length - suffix));
      this.propertyError = undefined;
      const applied = await vscode.workspace.applyEdit(workspaceEdit);
      if (!applied) {
        this.propertyError = { uri, version, id: request.key, message: this.locale === 'ja' ? '変更を文書へ適用できませんでした。' : 'The edit could not be applied to the document.' };
        this.postCurrentContext();
      }
      return;
    }
    if (action.command === 'properties.openCapo' && context.kind === 'document'
      && (this.activeTab === 'document' || this.activeTab === 'analysis')) {
      await this.handleMessage({ ...base, command: 'inspectorSelectTab', tab: 'settings' });
      return;
    }
    if (action.command === 'variables.apply' && context.kind === 'variables') {
      const draft = variablesDraftFromOperation(payload.operation);
      if (!draft) return;
      const draftRevision = context.draftRevision + 1;
      await this.handleMessage({ ...base, revision: context.revision, draftRevision, draft, command: 'variablesDraft' });
      await this.handleMessage({ ...base, revision: context.revision, draftRevision, command: 'variablesApply' });
      return;
    }
    let message: Record<string, unknown> | undefined;
    if (action.command.startsWith('variables.') && context.kind === 'variables') {
      const variablesCommand: Record<string, string> = {
        'variables.apply': 'variablesApply', 'variables.cancel': 'variablesCancel',
        'variables.jump': 'variablesJump', 'variables.select': 'variablesSelect'
      };
      const command = variablesCommand[action.command];
      if (command) message = { ...base, revision: context.revision, draftRevision: payload.draftRevision,
        ...payload, command };
    } else if (action.command.startsWith('settings.') && context.kind === 'settings') {
      const setting = action.command.slice('settings.'.length);
      const commands: Record<string, string> = {
        section: 'settingsSelectSection', capo: 'settingsSelectCapo', beginnerCapo: 'settingsSelectBeginnerCapo',
        barrePolicy: 'settingsSetBarrePolicy', semitones: 'settingsSetSemitones', capoMode: 'settingsSetTransposeCapoMode',
        apply: 'settingsApply', cancel: 'settingsCancel'
      };
      const command = commands[setting];
      const section = context.section;
      if (command) message = { ...base, revision: context.revision, section, command,
        ...(setting === 'section' ? { nextSection: payload.value } : {}),
        ...(setting === 'capo' ? { capo: payload.value } : {}),
        ...(setting === 'beginnerCapo' ? { capo: payload.value } : {}),
        ...(setting === 'barrePolicy' ? { policy: payload.value } : {}),
        ...(setting === 'semitones' ? { semitones: payload.value } : {}),
        ...(setting === 'capoMode' ? { mode: payload.value, capo: payload.capo } : {}) };
    } else if (action.command.startsWith('progression.') && context.kind === 'progression') {
      const commands: Record<string, string> = {
        bars: 'progressionSetBars', operation: 'progressionSetOperation', select: 'progressionCandidateChanged',
        auditionMode: 'progressionAuditionModeChanged', speed: 'progressionSpeedChanged', side: 'progressionSideChanged',
        play: 'progressionPlay', stop: 'progressionStop', apply: 'progressionApply', cancel: 'progressionDismiss'
      };
      const command = commands[action.command.slice('progression.'.length)];
      if (command) message = { ...base, sessionGeneration, command,
        selectedCandidateId: context.selectedCandidateId,
        ...(action.command === 'progression.play' ? {
          requestId: payload.requestId, userGesture: payload.userGesture, audioReady: payload.audioReady
        } : {}),
        ...(action.command.endsWith('.bars') ? { bars: payload.value } : {}),
        ...(action.command.endsWith('.operation') ? { operation: payload.value } : {}),
        ...(action.command.endsWith('.select') ? { candidateId: payload.id, selectedCandidateId: payload.id } : {}),
        ...(action.command.endsWith('.auditionMode') ? { mode: payload.value } : {}),
        ...(action.command.endsWith('.speed') ? { speed: payload.value } : {}),
        ...(action.command.endsWith('.side') ? { side: payload.value } : {}) };
    }
    if (!message) return;
    await this.handleMessage(message);
    if (action.command === 'inspector.tab') this.postCurrentContext();
  }

  private releaseView(view: vscode.WebviewView): void {
    if (this.view !== view) return;
    this.view = undefined;
    this.shellInitialized = false;
    this.surfaceHost?.dispose();
    this.surfaceHost = undefined;
    this.viewReady = false;
    this.onViewDisposed();
    if (inspectorViewTestProbe.resolvedView === view) {
      inspectorViewTestProbe.resolvedView = undefined;
      inspectorViewTestProbe.ready = false;
    }
    const subscriptions = this.viewSubscriptions;
    this.viewSubscriptions = [];
    for (const subscription of subscriptions) subscription.dispose();
  }
}

function isReadyMessage(message: unknown): message is { command: 'ready' } {
  return typeof message === 'object'
    && message !== null
    && 'command' in message
    && message.command === 'ready';
}

function variablesDraftFromOperation(value: unknown): { name: string; value: string; operation: string; reference: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const operation = value as Record<string, unknown>;
  if (operation.kind === 'add' && typeof operation.name === 'string' && typeof operation.value === 'string') {
    return { name: operation.name, value: operation.value, operation: 'add', reference: '' };
  }
  if (operation.kind === 'editGlobal' && typeof operation.name === 'string' && typeof operation.value === 'string') {
    return { name: operation.name, value: operation.value, operation: 'editGlobal', reference: '' };
  }
  if ((operation.kind === 'rename' || operation.kind === 'clone')
    && typeof operation.name === 'string' && typeof operation.newName === 'string') {
    return { name: operation.newName, value: '', operation: operation.kind, reference: '' };
  }
  if (operation.kind === 'deleteUnused' && typeof operation.name === 'string') {
    return { name: operation.name, value: '', operation: 'deleteUnused', reference: '' };
  }
  if (operation.kind === 'detachLocal' && typeof operation.name === 'string'
    && typeof operation.line === 'number' && Number.isSafeInteger(operation.line)
    && typeof operation.startCol === 'number' && Number.isSafeInteger(operation.startCol)
    && typeof operation.endCol === 'number' && Number.isSafeInteger(operation.endCol)
    && (operation.value === undefined || typeof operation.value === 'string')) {
    return { name: operation.name, value: typeof operation.value === 'string' ? operation.value : '',
      operation: 'detachLocal', reference: [operation.line, operation.startCol, operation.endCol].join(':') };
  }
  return undefined;
}

function isSurfaceMessage(message: unknown): message is Record<string, unknown> {
  return !!message && typeof message === 'object' && (message as Record<string, unknown>).surface === 'inspector'
    && ['surfaceReady', 'snapshotApplied', 'action'].includes(String((message as Record<string, unknown>).type));
}

function scorePropertyErrorMessage(code: string, locale: SupportedLocale): string {
  const ja = locale === 'ja';
  switch (code) {
    case 'invalidValue': return ja ? '入力値が無効です。対応する形式を確認してください。' : 'Invalid value. Check the supported format.';
    case 'invalidProperty': return ja ? 'この項目は直接編集できません。' : 'This property cannot be edited directly.';
    case 'duplicateHeader': return ja ? '同じ項目のヘッダーが複数あります。ソースで整理してください。' : 'Multiple headers define this property. Resolve them in the source.';
    case 'headerInsideBody': return ja ? '対象のヘッダーが楽譜本文内にあります。ソースで修正してください。' : 'The matching header is inside the score body. Fix it in the source.';
    case 'postconditionFailed': return ja ? '変更後の値を確認できませんでした。ソースを確認してください。' : 'The edited value could not be verified. Check the source.';
    case 'staleSource': return ja ? '文書が更新されたため変更を適用できませんでした。' : 'The document changed before the edit could be applied.';
    default: return ja ? '変更を適用できませんでした。' : 'The change could not be applied.';
  }
}

function makeContextSnapshot(
  context: InspectorContext,
  status: string,
  description: string,
  locale: SupportedLocale,
  sourceDocument?: vscode.TextDocument,
  parsedScore?: ParsedScore,
  propertyError?: { uri: string; version: number; id: string; message: string }
): InspectorSnapshot['context'] {
  const messages = getMessages(locale);
  const settingsMessages = getScoreSettingsEditorMessages(locale);
  if (context.kind === 'empty') return { kind: 'empty', status, description };
  if (context.kind === 'document') {
    const source = sourceDocument?.getText() ?? '';
    const propertyLabels = propertyLabelMap(locale);
    return {
      kind: 'document', status, description, values: [],
      properties: buildScoreProperties(source, parsedScore ?? parseGuitarDsl(source)).map(property => ({
        ...property, label: propertyLabels[`property.${property.id}`] ?? property.id,
        options: property.options?.map(value => ({ value, label: propertyOptionLabel(property.id, value, locale) })),
        ...(propertyError?.uri === context.uri && propertyError.version === context.version && propertyError.id === property.id
          ? { error: propertyError.message } : property.invalid ? { error: propertyLabels.propertyValidationError } : {})
      })),
      fileName: sourceDocument?.uri.path.split('/').filter(Boolean).pop() ?? '—',
      saveLocation: sourceDocument ? sourceDocument.uri.scheme === 'file'
        ? vscode.workspace.asRelativePath(sourceDocument.uri, false) : sourceDocument.uri.scheme : '—'
    };
  }
  if (context.kind === 'variables') return {
    kind: 'variables', status, description, draftRevision: context.draftRevision,
    ...(context.selectedName ? { selectedName: context.selectedName } : {}),
    ...(context.requiresReferenceChoice ? { requiresReferenceChoice: true } : {}),
    ...(context.referenceSelection ? { referenceSelection: context.referenceSelection } : {}),
    ...(context.error ? { error: context.error } : {}),
    variables: context.definitions.map(item => ({
      name: item.name, value: item.value, line: item.line, nameStartCol: item.nameStartCol, nameEndCol: item.nameEndCol,
      valid: item.valid, duplicate: item.duplicate, allowedContexts: item.allowedContexts,
      patternKind: classifyPatternKind(item.allowedContexts),
      usageCount: item.usageLocations.length,
      directReferences: item.directReferences.map(reference => ({ line: reference.line, startCol: reference.startCol,
        endCol: reference.endCol, kind: reference.kind, ...(reference.via ? { via: reference.via } : {}),
        ...(reference.ownerName ? { ownerName: reference.ownerName } : {}) })),
      references: item.usageLocations.map(reference => ({ line: reference.line, startCol: reference.startCol,
        endCol: reference.endCol, kind: reference.kind, ...(reference.via ? { via: reference.via } : {}),
        ...(reference.ownerName ? { ownerName: reference.ownerName } : {}) }))
    }))
  };
  if (context.kind === 'progression') return {
    kind: 'progression', status, description, bars: context.target.bars, operation: context.target.operation,
    candidates: context.candidates.map(candidate => ({ id: candidate.id,
      label: candidate.chords.join(' → '), detail: [candidate.scoreText, candidate.rationale].filter(Boolean).join(' · ') })),
    selectedCandidateId: context.selectedCandidateId, auditionMode: context.auditionMode, side: context.side,
    speed: context.auditionSpeed, error: context.error, audioStatus: context.loading ? messages.uiProgressionAudioStarting : messages.uiProgressionAudioStopped,
    busy: context.loading
  };

  const model = (context.model && typeof context.model === 'object' ? context.model : {}) as Record<string, unknown>;
  const sectionOptions = context.sections.map(section => ({ value: section.id, label: section.title }));
  const fields: { id: string; label: string; value: string | boolean; options?: readonly { value: string; label: string }[] }[] = [
    { id: 'section', label: settingsMessages.panelTitle, value: context.section, options: sectionOptions }
  ];
  const candidates = Array.isArray(model.candidates) ? model.candidates as Array<Record<string, unknown>> : [];
  if (context.section === 'capo') fields.push({ id: 'capo', label: settingsMessages.selectedCapo,
    value: String(model.selectedCapo ?? 0) });
  else if (context.section === 'beginner') {
    fields.push({ id: 'barrePolicy', label: settingsMessages.barreChords, value: String(model.barrePolicy ?? 'forbid'),
      options: [{ value: 'allow', label: settingsMessages.barreAllow }, { value: 'forbid', label: settingsMessages.barreForbid }] });
    fields.push({ id: 'beginnerCapo', label: settingsMessages.capo, value: model.selectedCapo === null ? 'auto' : String(model.selectedCapo ?? 'auto'),
      options: [{ value: 'auto', label: settingsMessages.capoAuto }, ...candidates.map(candidate => ({
        value: String(candidate.capo), label: `${candidate.capo}${candidate.supported ? '' : ` — ${settingsMessages.unsupported}`}`
      }))] });
  } else {
    const range = Array.isArray(model.semitoneRange) ? model.semitoneRange as number[] : [-12, 12];
    fields.push({ id: 'semitones', label: settingsMessages.semitones, value: String(model.semitones ?? 0), options: Array.from(
      { length: Math.max(0, range[1] - range[0] + 1) }, (_, index) => range[0] + index
    ).map(value => ({ value: String(value), label: `${value > 0 ? '+' : ''}${value}` })) });
    const keyOptions = Array.isArray(model.keyOptions) ? model.keyOptions as Array<{ semitones: number; key: string }> : [];
    if (keyOptions.length) fields.push({ id: 'targetKey', label: settingsMessages.targetKey, value: String(model.semitones ?? 0),
      options: keyOptions.map(option => ({ value: String(option.semitones), label: `${option.key} (${option.semitones > 0 ? '+' : ''}${option.semitones})` })) });
    fields.push({ id: 'capoMode', label: settingsMessages.capoPolicy, value: String(model.capoMode ?? 'keep'),
      options: [{ value: 'keep', label: settingsMessages.capoKeep }, { value: 'recommended', label: settingsMessages.capoRecommended },
        { value: 'explicit', label: settingsMessages.capoExplicit }] });
    fields.push({ id: 'capo', label: settingsMessages.targetCapo, value: String(model.explicitCapo ?? 0), options: Array.from(
      { length: 13 }, (_, value) => ({ value: String(value), label: String(value) })
    ) });
  }
  return { kind: 'settings', status, description, sections: [{ id: context.section, label: context.sections.find(section => section.id === context.section)?.title ?? context.section, fields }],
    details: { ...model, candidates } };
}

function makeAnalysisSnapshot(score: ParsedScore, source: string, status: string, description: string, locale: SupportedLocale): InspectorSnapshot['context'] {
  const result = buildScoreAnalysis(score, source);
  const ja = locale === 'ja';
  const metricLabels: Record<string, string> = {
    notationMeasures: ja ? '記譜小節数' : 'Notation measures',
    performanceMeasures: ja ? '演奏小節数' : 'Performance measures',
    chordTypes: ja ? '使用コード種類数' : 'Chord types',
    duration: ja ? '演奏時間' : 'Duration'
  };
  return {
    kind: 'analysis',
    status: ja ? '分析' : 'Analysis',
    description,
    groups: [
      { id: 'metrics', label: ja ? '統計情報' : 'Statistics', metrics: result.metrics.map(metric => ({ ...metric, ...(metric.reason ? { reason: analysisReasonLabel(metric.reason, locale) } : {}), label: metricLabels[metric.id] ?? metric.id })) },
      { id: 'playability', label: ja ? '弾きやすさ' : 'Playability',
        ...(result.playability ? { playability: result.playability } : {}), ...(result.playabilityReason ? { reason: analysisReasonLabel(result.playabilityReason, locale) } : {}) },
      { id: 'frequency', label: ja ? 'コード使用頻度（記譜上）' : 'Chord frequency (notation)',
        frequencies: result.chordFrequencies.map(item => ({ key: item.key, name: item.label ? `${item.name}@${item.label}` : item.name, count: item.count })) },
      { id: 'sections', label: ja ? '楽曲構成' : 'Song structure', sections: result.sections }
    ]
  };
}

function analysisReasonLabel(reason: string, locale: SupportedLocale): string {
  if (locale !== 'ja') return reason;
  return ({
    'Invalid play order': '再生順序が無効です',
    'Tempo cannot be resolved': 'テンポを解決できません',
    'No chords are used.': 'コードがありません',
    'The score or capo is invalid.': '譜面またはカポの指定が無効です'
  } as Record<string, string>)[reason] ?? reason;
}

function classifyPatternKind(contexts: readonly string[]): 'rhythm' | 'melody' | 'tab' | 'combined' | 'unknown' {
  const known = new Set(['measure', 'rhythm', 'melody', 'tab']);
  if (contexts.length === 0 || contexts.some(value => !known.has(value))) return 'unknown';
  const normalized = new Set(contexts.map(value => value === 'measure' ? 'rhythm' : value));
  if (normalized.size > 1) return 'combined';
  const value = [...normalized][0];
  return value === 'rhythm' || value === 'melody' || value === 'tab' ? value : 'unknown';
}

function propertyLabelMap(locale: SupportedLocale): Record<string, string> {
  const ja = locale === 'ja';
  return {
    propertySong: ja ? '楽曲情報' : 'Song information',
    propertyMusic: ja ? '音楽設定' : 'Music settings',
    propertyLayout: ja ? '楽譜レイアウト' : 'Score layout',
    propertyFonts: ja ? 'フォントサイズ' : 'Font sizes',
    propertyFile: ja ? 'ファイル情報' : 'File information',
    'property.title': ja ? '曲名' : 'Title', 'property.artist': ja ? 'アーティスト' : 'Artist',
    'property.memo': ja ? 'メモ' : 'Memo', 'property.key': ja ? 'キー（冒頭）' : 'Key (opening)',
    'property.bpm': ja ? 'テンポ（BPM）' : 'Tempo (BPM)', 'property.time': ja ? '拍子（冒頭）' : 'Meter (opening)',
    'property.feel': ja ? 'フィール' : 'Feel', 'property.pickup': ja ? '弱起' : 'Pickup',
    'property.capo': ja ? 'カポ' : 'Capo', 'property.tuning': ja ? 'チューニング' : 'Tuning',
    'property.measures_per_row': ja ? '段あたり小節数' : 'Measures per row',
    'property.show_rhythm': ja ? 'リズム譜表' : 'Rhythm staff',
    'property.style_font_size': ja ? '本文' : 'Body', 'property.style_title_size': ja ? 'タイトル' : 'Title',
    'property.style_chord_size': ja ? 'コード' : 'Chord', 'property.style_lyric_size': ja ? '歌詞' : 'Lyrics',
    'property.style_section_size': ja ? 'セクション' : 'Section',
    propertyShow: ja ? '表示' : 'Show', propertyCustom: ja ? 'カスタム…' : 'Custom…',
    propertyUnspecified: ja ? '指定なし' : 'Unspecified', propertyReset: ja ? '指定を解除' : 'Reset',
    propertyDefault: ja ? '既定値' : 'Default value',
    propertyValidationError: ja ? '入力値が無効です。対応する形式を確認してください。' : 'Invalid value. Check the supported format.',
    propertyTransform: ja ? '変換' : 'Transform', propertyOpenTransform: ja ? '変換を開く' : 'Open Transform',
    propertyFileName: ja ? 'ファイル名' : 'File name', propertySaveLocation: ja ? '保存場所' : 'Save location',
    analysisStatistics: ja ? '統計情報' : 'Statistics', analysisPlayability: ja ? '弾きやすさ' : 'Playability',
    analysisChordFrequency: ja ? 'コード使用頻度（記譜上）' : 'Chord frequency (notation)',
    analysisSongStructure: ja ? '楽曲構成' : 'Song structure',
    analysisRecommendedCapo: ja ? '推奨カポ' : 'Recommended capo',
    analysisOpenTransform: ja ? 'カポ変換を開く' : 'Open capo transform',
    analysisUnavailable: ja ? '算出できません' : 'Unavailable',
    analysisNoChords: ja ? 'コードがありません' : 'No chords are used',
    analysisNoSections: ja ? '明示されたセクションはありません' : 'No explicit sections',
    'playability.veryEasy': ja ? 'とても簡単' : 'Very easy',
    'playability.easy': ja ? '簡単' : 'Easy', 'playability.moderate': ja ? '普通' : 'Moderate',
    'playability.hard': ja ? '難しい' : 'Hard', 'playability.veryHard': ja ? 'とても難しい' : 'Very hard',
    patternName: ja ? '名前' : 'Name', patternType: ja ? '種類' : 'Type', patternUse: ja ? '使用' : 'Use',
    'patternKind.rhythm': ja ? 'リズム' : 'Rhythm', 'patternKind.melody': ja ? 'メロディ' : 'Melody',
    'patternKind.tab': 'TAB', 'patternKind.combined': ja ? '複合' : 'Combined', 'patternKind.unknown': ja ? '不明' : 'Unknown'
  };
}

function propertyOptionLabel(id: string, value: string, locale: SupportedLocale): string {
  const ja = locale === 'ja';
  if (id === 'feel') return ({ straight: ja ? 'ストレート' : 'Straight', swing: 'Swing', shuffle: 'Shuffle' } as Record<string, string>)[value] ?? value;
  if (id === 'pickup' && value === '') return ja ? 'なし' : 'None';
  if (id === 'tuning') return value;
  return value;
}

function inspectorLabels(messages: ReturnType<typeof getMessages>, locale: SupportedLocale): Readonly<Record<string, string>> {
  const settings = getScoreSettingsEditorMessages(locale);
  const ja = locale === 'ja';
  return {
    ...propertyLabelMap(locale),
    document: ja ? 'プロパティ' : 'Properties', variables: ja ? 'パターン' : 'Patterns',
    settings: ja ? '変換' : 'Transform', progression: ja ? 'コード進行' : 'Progression', analysis: ja ? '分析' : 'Analysis',
    documentCompact: ja ? '属性' : 'Props', variablesCompact: ja ? 'パターン' : 'Patterns',
    settingsCompact: ja ? '変換' : 'Xform', progressionCompact: ja ? '進行' : 'Chords', analysisCompact: ja ? '分析' : 'Analysis',
    heading: messages.inspectorHeading, inspectorTablistLabel: messages.inspectorTablistLabel,
    progressionTitle: messages.uiProgressionTitle, lengthPrompt: messages.progressionLengthPrompt,
    lengthFour: messages.progressionLengthFour, lengthEight: messages.progressionLengthEight,
    lengthSixteen: messages.progressionLengthSixteen, candidates: messages.progressionCandidatePrompt,
    repeatNotice: messages.uiProgressionRepeatNotice, chord: messages.uiProgressionChord,
    barsLabel: messages.uiProgressionBars, melody: messages.uiProgressionWithMelody,
    song: messages.uiProgressionFullSong, sideA: messages.uiProgressionSideA,
    sideB: messages.uiProgressionSideB,
    apply: locale === 'ja' ? '適用' : 'Apply', applyToDsl: messages.uiProgressionApply,
    cancel: locale === 'ja' ? 'キャンセル' : 'Cancel', name: messages.inspectorVariableName,
    value: messages.inspectorVariableValue, usage: messages.inspectorVariableUsage,
    variablesDirect: messages.inspectorVariableDirect, variablesIndirect: messages.inspectorVariableIndirect,
    variablesContexts: messages.inspectorVariableContexts,
    jump: messages.inspectorVariableJump, noVariables: messages.inspectorVariableChoose,
    bars: messages.uiProgressionBars, operation: messages.progressionOperationPrompt,
    replace: messages.progressionReplace, append: messages.progressionAppend,
    auditionMode: messages.uiProgressionAuditionMode, speed: messages.uiProgressionSpeed,
    side: locale === 'ja' ? '比較' : 'Side', audition: messages.uiProgressionAudition,
    play: messages.uiProgressionAudition, stop: messages.uiStop,
    audioStarting: messages.uiProgressionAudioStarting, audioPlaying: messages.uiProgressionAudioPlaying,
    audioStopped: messages.uiProgressionAudioStopped, audioUnavailable: messages.uiProgressionAudioUnavailable,
    settingsApply: settings.apply, settingsClose: settings.close,
    settingsCurrentCapo: settings.currentCapo, settingsSelectedCapo: settings.selectedCapo,
    settingsRecommendedCapo: settings.recommendedCapo, settingsCurrentVocabulary: settings.currentVocabulary,
    settingsTargetVocabulary: settings.targetVocabulary, settingsUnresolvedChords: settings.unresolvedChords,
    settingsCandidates: settings.selectable, settingsBeginnerNote: settings.beginnerNote,
    settingsTransposeNote: settings.transposeNote, settingsCurrentKey: settings.currentKey,
    settingsTargetKey: settings.targetKey, settingsCurrentPlayability: settings.currentPlayability,
    settingsTargetPlayability: settings.targetPlayability, settingsColCapoChord: settings.colCapoChord,
    settingsColCapo: settings.colCapo, settingsColScore: settings.colScore, settingsColLevel: settings.colLevel,
    settingsColStatus: settings.colStatus, settingsSubstituted: settings.substituted,
    settingsPanelTitle: settings.panelTitle, settingsBarreChords: settings.barreChords,
    settingsBarreAllow: settings.barreAllow, settingsBarreForbid: settings.barreForbid,
    settingsCapoAuto: settings.capoAuto, settingsCapoKeep: settings.capoKeep,
    settingsCapoRecommended: settings.capoRecommended, settingsCapoExplicit: settings.capoExplicit,
    settingsCapoPolicy: settings.capoPolicy, settingsSemitones: settings.semitones,
    settingsApplyConfirm: settings.confirmApply
  };
}
