import type { DocumentIdentity, StorageKind } from '@guitardsl/document';
import type { PwaUpdateSnapshot } from '../pwa/registerPwa';
import type { InspectorSnapshot, InspectorIdentity, SurfaceAction } from '@guitardsl/ui/vue/model/protocol';
import type { LearningCatalog, ReadonlyDeep } from '@guitardsl/learning';

export type WorkspaceViewMode = 'source' | 'split' | 'score';
export type WorkspaceLocale = 'en' | 'ja';
export type WorkspaceTheme = 'system' | 'light' | 'dark';

export interface WorkspaceTabSnapshot {
  key: string;
  identity: Readonly<DocumentIdentity>;
  accountId?: string;
  name: string;
  source: string;
  revision: number;
  saveStatus: 'local-saved' | 'drive-saved' | 'saving' | 'draft' | 'error';
}

export interface WorkspaceFileSnapshot {
  identity: Readonly<DocumentIdentity>;
  accountId?: string;
  name: string;
  revision: number;
  selected: boolean;
  updatedAt?: number;
  localDraft?: boolean;
}

export interface DriveLibraryEntrySnapshot extends WorkspaceFileSnapshot {
  kind: 'folder' | 'score';
  parentId: string;
  depth: number;
  expanded: boolean;
  loading: boolean;
  error?: string;
}

export interface WorkspaceDiagnosticSnapshot {
  severity: 'error' | 'warning' | 'info';
  message: string;
  file: string;
  line: number;
  column: number;
  from: number;
  to: number;
}

export interface WorkspaceMenuItemSnapshot {
  id: string;
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  href?: string;
}

export interface WorkspaceMenuSnapshot {
  id: string;
  label: string;
  items: readonly WorkspaceMenuItemSnapshot[];
  invokerId?: string;
  position?: { left: number; top: number };
}

export interface WorkspaceContextMenuRequest {
  target: HTMLElement;
  clientX: number;
  clientY: number;
  keyboard: boolean;
}

export interface WorkspaceViewSnapshot {
  ready: boolean;
  tabs: readonly WorkspaceTabSnapshot[];
  activeKey: string | null;
  activeStorage: StorageKind;
  locale: WorkspaceLocale;
  theme: WorkspaceTheme;
  viewMode: WorkspaceViewMode;
  explorerOpen: boolean;
  inspectorOpen: boolean;
  rightDockVisible: boolean;
  problemsOpen: boolean;
  bottomToolWindow: 'problems' | 'developerLog';
  showDeveloperLog: boolean;
  explorerAutoHidden: boolean;
  inspectorAutoHidden: boolean;
  localExpanded: boolean;
  driveExpanded: boolean;
  explorerWidth: number;
  inspectorWidth: number;
  problemsHeight: number;
  splitRatio: number;
  welcomeOpen: boolean;
  welcomeActive: boolean;
  welcomeSuppressed: boolean;
  rightDockPane: 'inspector' | 'tutorial';
  tutorial?: import('@guitardsl/ui/tutorial/protocol').TutorialSnapshot;
  aboutOpen: boolean;
  localFiles: readonly WorkspaceFileSnapshot[];
  driveFiles: readonly WorkspaceFileSnapshot[];
  driveEntries: readonly DriveLibraryEntrySnapshot[];
  diagnostics: readonly WorkspaceDiagnosticSnapshot[];
  menu?: Readonly<WorkspaceMenuSnapshot>;
  online: boolean;
  driveStatus: 'connected' | 'connecting' | 'reauth' | 'offline' | 'disconnected';
  driveGeneration: number;
  driveAccountId?: string;
  driveAccountLabel?: string;
  driveFolderName?: string;
  driveFolderId?: string;
  driveScopeNote?: string;
  driveOverwriteWarning?: string;
  storageStatus?: string;
  cursorPosition?: string;
  previewStatus?: string;
  previewFailed: boolean;
  inspector?: InspectorSnapshot;
  driveBusy: boolean;
  saveDisabled: boolean;
  pwa: Readonly<PwaUpdateSnapshot>;
  message?: { text: string; kind: 'info' | 'warning' | 'error' };
}

export type WorkspaceCommand =
  | { type: 'lifecycle.pagehide'; persisted: boolean }
  | { type: 'lifecycle.pageshow'; persisted: boolean }
  | { type: 'preview.safe-reload' }
  | { type: 'document.create' }
  | { type: 'document.open-local'; identity: Readonly<DocumentIdentity> }
  | { type: 'document.open-drive'; identity: Readonly<DocumentIdentity>; accountId: string; driveGeneration: number }
  | { type: 'document.activate'; key: string }
  | { type: 'document.close'; key: string }
  | { type: 'document.save' }
  | { type: 'document.export-pdf' }
  | { type: 'document.import-local' }
  | { type: 'storage.set-active'; storage: StorageKind }
  | { type: 'view.set-mode'; mode: WorkspaceViewMode }
  | { type: 'panel.toggle'; panel: 'explorer' | 'inspector' | 'problems' }
  | { type: 'panel.set-open'; panel: 'explorer' | 'inspector' | 'problems'; open: boolean }
  | { type: 'panel.select-right'; pane: 'inspector' | 'tutorial'; mode: 'show' | 'toggle' }
  | { type: 'panel.select-bottom'; pane: 'problems' | 'developerLog' }
  | { type: 'welcome.open' }
  | { type: 'welcome.close' }
  | { type: 'welcome.set-suppressed'; suppressed: boolean }
  | { type: 'tutorial.open'; lessonId?: string }
  | { type: 'tutorial.action'; action: import('@guitardsl/ui/tutorial/protocol').TutorialAction }
  | { type: 'tutorial.example'; action: 'copy'|'open'|'snippet'; id: string }
  | { type: 'about.open' }
  | { type: 'about.close' }
  | { type: 'layout.reset' }
  | { type: 'drive.connect'; source?: 'welcome' }
  | { type: 'drive.open-picker' }
  | { type: 'drive.create-folder' }
  | { type: 'drive.library.import'; accountId: string; driveGeneration: number; targetFolderId: string }
  | { type: 'drive.library.create-score'; accountId: string; driveGeneration: number; targetFolderId: string }
  | { type: 'drive.library.create-folder'; accountId: string; driveGeneration: number; targetFolderId: string }
  | { type: 'drive.library.toggle-folder'; accountId: string; driveGeneration: number; folderId: string }
  | { type: 'drive.library.refresh'; accountId: string; driveGeneration: number; folderId: string }
  | { type: 'drive.library.rename'; accountId: string; driveGeneration: number; itemId: string; kind: 'folder' | 'score'; parentId: string }
  | { type: 'drive.library.duplicate'; accountId: string; driveGeneration: number; itemId: string; parentId: string }
  | { type: 'drive.library.move'; accountId: string; driveGeneration: number; itemId: string; parentId: string }
  | { type: 'drive.library.trash'; accountId: string; driveGeneration: number; itemId: string; parentId: string }
  | { type: 'drive.library.open-web'; accountId: string; driveGeneration: number; itemId: string; kind: 'folder' | 'score'; webViewLink?: string }
  | { type: 'settings.set-locale'; locale: WorkspaceLocale }
  | { type: 'settings.set-theme'; theme: WorkspaceTheme }
  | { type: 'settings.set-show-developer-log'; enabled: boolean }
  | { type: 'pwa.update' }
  | { type: 'pwa.later' }
  | { type: 'menu.open'; menu: 'file' | 'edit' | 'view' | 'help' | 'drive' | 'drive-root' | 'settings' | 'explorer' | 'inspector' }
  | { type: 'menu.close' }
  | { type: 'menu.activate'; itemId: string }
  | { type: 'learning.open'; topicId?: string }
  | { type: 'learning.open-example'; id: string }
  | { type: 'learning.audio'; action: import('@guitardsl/ui/learningAudioHost').LearningAudioAction }
  | { type: 'help.open' }
  | { type: 'diagnostic.activate'; index: number }
  | { type: 'message.dismiss' }
  | { type: 'explorer.toggle-expanded'; storage: 'local' | 'drive' }
  | { type: 'splitter.event'; splitter: 'explorer' | 'center' | 'inspector' | 'problems'; phase: 'start' | 'move' | 'end' | 'cancel' | 'reset' | 'keyboard'; pointerId?: number; clientX?: number; clientY?: number; key?: string; shiftKey?: boolean };

export interface WebWorkspaceController {
  getLearningCatalog(): ReadonlyDeep<LearningCatalog>;
  snapshot(): Readonly<WorkspaceViewSnapshot>;
  subscribe(callback: (snapshot: Readonly<WorkspaceViewSnapshot>) => void): () => void;
  dispatch(command: WorkspaceCommand): void | Promise<void>;
  start(): Promise<void>;
  prepareForReload(): Promise<{ ok: true } | { ok: false; reason: string }>;
  dispose(): void;
}

export interface WorkspaceHostBindings {
  mountSourceEditor(container: HTMLElement): void;
  mountScoreFrame(frame: HTMLIFrameElement): void;
  dispatchInspectorAction(action: SurfaceAction, identity: InspectorIdentity): void;
  requestContextMenu(request: WorkspaceContextMenuRequest): void;
}
