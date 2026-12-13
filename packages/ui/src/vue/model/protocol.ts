export type SurfaceKind = 'preview' | 'inspector' | 'chord';
export type InspectorTabId = 'document' | 'variables' | 'settings' | 'progression' | 'analysis';

export interface PreviewIdentity {
  readonly surface: 'preview';
  readonly documentUri: string;
  readonly documentVersion: number;
  readonly previewGeneration: number;
}

export interface InspectorIdentity {
  readonly surface: 'inspector';
  readonly documentUri: string;
  readonly documentVersion: number;
  readonly inspectorGeneration: number;
  readonly sessionGeneration?: number;
}

export interface ChordIdentity {
  readonly surface: 'chord';
  readonly documentUri: string;
  readonly documentVersion: number;
  readonly sessionGeneration: number;
}

export type SurfaceIdentity = PreviewIdentity | InspectorIdentity | ChordIdentity;

/** Persisted Preview controls retained from the pre-Vue webview UI. */
export interface PreviewPreferences {
  readonly currentMode: 'single' | 'spread' | 'web';
  readonly countInEnabled: boolean;
  readonly metronomeEnabled: boolean;
  readonly practiceSpeed: number;
  readonly followEnabled: boolean;
  readonly guideMelodyVisible: boolean;
  readonly guideDiagramsVisible: boolean;
  readonly guideCollapsed: boolean;
  readonly guideGrid: 'auto' | '4' | '8' | '16';
  readonly guideCompactStartOccurrence: number;
}

export interface SurfaceSnapshotBase {
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly attemptId: string;
  readonly identity: SurfaceIdentity;
  readonly revision: number;
  readonly labels?: Readonly<Record<string, string>>;
}

export interface PreviewPageModel {
  readonly key: string;
  /** Trusted SVG emitted by the core renderer. */
  readonly svg: string;
}

export interface ProgressionPreviewPresentation {
  readonly sessionGeneration: number;
  readonly candidateId: string;
  readonly side: 'A' | 'B';
  readonly mode: 'normal';
  readonly canEdit: false;
}

export interface PreviewSnapshot extends SurfaceSnapshotBase {
  readonly surface: 'preview';
  readonly identity: PreviewIdentity;
  readonly locale: 'ja' | 'en';
  readonly title: string;
  readonly pages: readonly PreviewPageModel[];
  readonly continuousSvg?: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly pageSize: string;
  readonly orientation: 'portrait' | 'landscape';
  readonly mode: 'normal' | 'edit' | 'practice';
  readonly canEdit: boolean;
  readonly visualBindings?: readonly Record<string, unknown>[];
  readonly dimensions?: Readonly<Record<string, number>>;
  readonly capo?: Readonly<Record<string, unknown>>;
  readonly beginner?: Readonly<Record<string, unknown>>;
  readonly playback?: Readonly<Record<string, unknown>>;
  readonly practiceGuide?: Readonly<Record<string, unknown>>;
  readonly restoreHints?: Readonly<Record<string, unknown>>;
  readonly progressionPresentation?: ProgressionPreviewPresentation;
  readonly preferences?: Partial<PreviewPreferences>;
}

export interface InspectorPropertySnapshot {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly defaultValue: string;
  readonly defined: boolean;
  readonly control: 'text' | 'number' | 'select' | 'checkbox';
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly readOnly?: boolean;
  readonly invalid?: boolean;
  readonly error?: string;
}

export interface InspectorAnalysisMetricSnapshot {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly reason?: string;
}

export interface InspectorAnalysisGroupSnapshot {
  readonly id: string;
  readonly label: string;
  readonly metrics?: readonly InspectorAnalysisMetricSnapshot[];
  readonly frequencies?: readonly { readonly key: string; readonly name: string; readonly count: number }[];
  readonly sections?: readonly { readonly name: string; readonly startMeasure: number; readonly endMeasure: number }[];
  readonly playability?: { readonly score: number; readonly level: string; readonly recommendedCapo?: number };
  readonly reason?: string;
}

export type InspectorContextSnapshot =
  | { readonly kind: 'empty'; readonly status: string; readonly description: string }
  | { readonly kind: 'document'; readonly status: string; readonly description: string; readonly values: readonly { label: string; value: string }[]; readonly properties?: readonly InspectorPropertySnapshot[]; readonly fileName?: string; readonly saveLocation?: string; readonly actions?: readonly { id: string; label: string }[]; readonly error?: string }
  | { readonly kind: 'analysis'; readonly status: string; readonly description: string; readonly groups: readonly InspectorAnalysisGroupSnapshot[] }
  | { readonly kind: 'variables'; readonly status: string; readonly description: string; readonly variables: readonly VariableDefinitionSnapshot[]; readonly draftRevision: number; readonly selectedName?: string; readonly requiresReferenceChoice?: boolean; readonly referenceSelection?: string; readonly error?: string }
  | { readonly kind: 'settings'; readonly status: string; readonly description: string; readonly sections: readonly { id: string; label: string; fields: readonly { id: string; label: string; value: string | boolean; options?: readonly { value: string; label: string }[] }[] }[]; readonly details?: Readonly<Record<string, unknown>> }
  | { readonly kind: 'progression'; readonly status: string; readonly description: string; readonly bars: number; readonly operation: 'replace' | 'append'; readonly candidates: readonly { id: string; label: string; detail?: string }[]; readonly selectedCandidateId?: string; readonly auditionMode?: string; readonly side?: 'A' | 'B'; readonly speed?: number; readonly error?: string; readonly audioStatus?: string; readonly busy?: boolean };

export interface VariableReferenceSnapshot {
  readonly line: number;
  readonly startCol: number;
  readonly endCol: number;
  readonly kind: string;
  readonly via?: string;
  readonly ownerName?: string;
}

export interface VariableDefinitionSnapshot {
  readonly name: string;
  readonly value: string;
  readonly line: number;
  readonly nameStartCol: number;
  readonly nameEndCol: number;
  readonly valid: boolean;
  readonly duplicate?: boolean;
  readonly allowedContexts: readonly string[];
  readonly patternKind?: 'rhythm' | 'melody' | 'tab' | 'combined' | 'unknown';
  readonly usageCount: number;
  readonly directReferences?: readonly VariableReferenceSnapshot[];
  readonly references: readonly VariableReferenceSnapshot[];
}

export interface InspectorSnapshot extends SurfaceSnapshotBase {
  readonly surface: 'inspector';
  readonly identity: InspectorIdentity;
  readonly locale: 'ja' | 'en';
  readonly activeTab: InspectorTabId;
  readonly availableTabs: readonly InspectorTabId[];
  readonly disabledTabs?: readonly InspectorTabId[];
  /** Host-owned generation used to discard a local pattern draft after confirmation. */
  readonly draftResetGeneration?: number;
  readonly context: InspectorContextSnapshot;
}

export interface ChordEditorStateModel {
  readonly name: string;
  readonly label: string;
  readonly frets: readonly (number | 'x')[];
  readonly fingers: readonly (string | null)[];
  readonly barres: readonly { fret: number; from: number; to: number }[];
  readonly windowBase: number;
}

export interface ChordSnapshot extends SurfaceSnapshotBase {
  readonly surface: 'chord';
  readonly identity: ChordIdentity;
  readonly locale: 'ja' | 'en';
  readonly labels?: Readonly<Record<string, string>>;
  readonly state: ChordEditorStateModel;
  readonly draftRevision: number;
  readonly presetRoots: readonly string[];
  readonly presetQualities: readonly { suffix: string; label: string }[];
  readonly presetRoot?: string;
  readonly presetSuffix?: string;
  readonly presetItems: readonly { state: ChordEditorStateModel; svg: string; frets: string }[];
  readonly previewSvg: string;
  readonly chordLine: string;
  readonly candidates: readonly string[];
  readonly status?: { text: string; error: boolean };
  readonly editingText: string;
}

export type SurfaceSnapshot = PreviewSnapshot | InspectorSnapshot | ChordSnapshot;

export interface SurfaceAction {
  readonly command: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface SurfaceReadyMessage {
  readonly type: 'surfaceReady';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly challenge?: string;
}

export interface RequestReadyMessage {
  readonly type: 'requestReady';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly challenge: string;
}

export interface SetSnapshotMessage {
  readonly type: 'setSnapshot';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly attemptId: string;
  readonly identity: SurfaceIdentity;
  readonly snapshot: SurfaceSnapshot;
}

export interface InvalidateSnapshotMessage {
  readonly type: 'invalidateSnapshot';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly identity: SurfaceIdentity;
  /** Highest snapshot revision invalidated by this host message. */
  readonly revision: number;
}

export interface SnapshotAppliedMessage {
  readonly type: 'snapshotApplied';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly attemptId: string;
  readonly identity: SurfaceIdentity;
  readonly revision: number;
}

export interface SurfaceActionMessage {
  readonly type: 'action';
  readonly surface: SurfaceKind;
  readonly surfaceEpoch: string;
  readonly attemptId: string;
  readonly identity: SurfaceIdentity;
  readonly action: SurfaceAction;
}

export type SurfaceHostMessage = RequestReadyMessage | SetSnapshotMessage | InvalidateSnapshotMessage;
export type SurfaceClientMessage = SurfaceReadyMessage | SnapshotAppliedMessage | SurfaceActionMessage;

export interface SurfacePort {
  readonly owner?: 'vscode' | 'web';
  send(message: SurfaceClientMessage): void | Promise<void>;
  subscribe(listener: (message: SurfaceHostMessage) => void): () => void;
  getState(): SurfaceSnapshot | undefined;
  setState(snapshot: SurfaceSnapshot): void;
  getPreferences?(): Partial<PreviewPreferences> | undefined;
  setPreferences?(preferences: PreviewPreferences): void;
  invalidateState?(identity: SurfaceIdentity, revision: number): void;
}

export function isSurfaceHostMessage(value: unknown, surface: SurfaceKind, epoch: string): value is SurfaceHostMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  if (message.surface !== surface || message.surfaceEpoch !== epoch || typeof message.type !== 'string') return false;
  if (message.type === 'requestReady') return typeof message.challenge === 'string' && message.challenge.length > 0;
  if (message.type === 'invalidateSnapshot') return isSurfaceIdentity(message.identity, surface)
    && Number.isSafeInteger(message.revision) && Number(message.revision) >= 0;
  if (message.type !== 'setSnapshot' || typeof message.attemptId !== 'string' || !message.attemptId) return false;
  return isSurfaceIdentity(message.identity, surface)
    && isSurfaceSnapshot(message.snapshot, surface, epoch)
    && message.snapshot.attemptId === message.attemptId
    && sameSurfaceIdentity(message.identity, message.snapshot.identity);
}

export function sameSurfaceIdentity(left: SurfaceIdentity, right: SurfaceIdentity): boolean {
  if (left.surface !== right.surface || left.documentUri !== right.documentUri || left.documentVersion !== right.documentVersion) return false;
  if (left.surface === 'preview' && right.surface === 'preview') return left.previewGeneration === right.previewGeneration;
  if (left.surface === 'inspector' && right.surface === 'inspector') return left.inspectorGeneration === right.inspectorGeneration && left.sessionGeneration === right.sessionGeneration;
  if (left.surface === 'chord' && right.surface === 'chord') return left.sessionGeneration === right.sessionGeneration;
  return false;
}

export function isSurfaceIdentity(value: unknown, surface?: SurfaceKind): value is SurfaceIdentity {
  if (!value || typeof value !== 'object') return false;
  const identity = value as Record<string, unknown>;
  if (surface && identity.surface !== surface) return false;
  if (typeof identity.surface !== 'string' || typeof identity.documentUri !== 'string' || !Number.isSafeInteger(identity.documentVersion)) return false;
  if (identity.surface === 'preview') return Number.isSafeInteger(identity.previewGeneration);
  if (identity.surface === 'inspector') return Number.isSafeInteger(identity.inspectorGeneration)
    && (identity.sessionGeneration === undefined || Number.isSafeInteger(identity.sessionGeneration));
  if (identity.surface === 'chord') return Number.isSafeInteger(identity.sessionGeneration);
  return false;
}

export function isSurfaceSnapshot(value: unknown, surface?: SurfaceKind, epoch?: string): value is SurfaceSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Record<string, unknown>;
  const progressionPresentation = snapshot.progressionPresentation;
  const hasValidProgressionPresentation = progressionPresentation === undefined
    || Boolean(progressionPresentation && typeof progressionPresentation === 'object'
      && Number.isSafeInteger((progressionPresentation as Record<string, unknown>).sessionGeneration)
      && Number((progressionPresentation as Record<string, unknown>).sessionGeneration) > 0
      && typeof (progressionPresentation as Record<string, unknown>).candidateId === 'string'
      && (progressionPresentation as Record<string, unknown>).candidateId !== ''
      && ['A', 'B'].includes(String((progressionPresentation as Record<string, unknown>).side))
      && (progressionPresentation as Record<string, unknown>).mode === 'normal'
      && (progressionPresentation as Record<string, unknown>).canEdit === false);
  return typeof snapshot.surface === 'string'
    && (!surface || snapshot.surface === surface)
    && typeof snapshot.surfaceEpoch === 'string'
    && (!epoch || snapshot.surfaceEpoch === epoch)
    && typeof snapshot.attemptId === 'string'
    && Number.isSafeInteger(snapshot.revision)
    && Number(snapshot.revision) >= 0
    && isSurfaceIdentity(snapshot.identity, snapshot.surface as SurfaceKind)
    && snapshot.surface === snapshot.identity.surface
    && (snapshot.surface !== 'chord' || (Number.isSafeInteger(snapshot.draftRevision) && Number(snapshot.draftRevision) >= 0))
    && (snapshot.surface !== 'preview' || hasValidProgressionPresentation);
}
