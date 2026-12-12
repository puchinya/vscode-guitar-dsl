import type { GoogleOAuth } from '../auth/googleOAuth';
import { createCorrelationId, SAFE_ERROR_CODES, type DeveloperLogger, type LogOperationContext, type SafeErrorCode } from '@guitardsl/logging';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const APPDATA_REQUEST_TIMEOUT_MS = 15_000;
export const DRIVE_APPDATA_FILE_NAME = 'guitardsl-state-v1.json';
export const DRIVE_APPDATA_MIME_TYPE = 'application/json';

export type FolderPromptState = 'unasked' | 'deferred' | 'completed';

export interface DriveAppDataState {
  schemaVersion: 1;
  selectedFolderId: string | null;
  folderPrompt: FolderPromptState;
  openDriveFileIds: string[];
  activeDriveFileId: string | null;
  recentDriveFileIds: string[];
}

export interface DriveAppDataFile {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
  version: string;
  modifiedTime: string;
}

export interface DriveAppDataSnapshot {
  file: DriveAppDataFile;
  state: DriveAppDataState;
  duplicateCount: number;
}

export interface PendingDriveAppDataV1 {
  schemaVersion: 1;
  accountId: string;
  state: DriveAppDataState;
  updatedAt: number;
}

export interface PendingDriveAppDataV2 {
  schemaVersion: 2;
  accountId: string;
  state: DriveAppDataState;
  confirmedBaseline: DriveAppDataState | null;
  lastPossiblySent: DriveAppDataState | null;
  firstUnsyncedAt: number;
  lastNotifiedCause: SafeErrorCode | null;
  updatedAt: number;
}

export type PendingDriveAppData = PendingDriveAppDataV1 | PendingDriveAppDataV2;

export type DriveAppDataErrorCode =
  | 'http' | 'permission' | 'network' | 'timeout' | 'invalid-json' | 'invalid-state'
  | 'unsupported-version' | 'conflict' | 'unknown-outcome';

export class DriveAppDataError extends Error {
  constructor(readonly code: DriveAppDataErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = 'DriveAppDataError';
  }
}

export class DriveAppDataReadbackError extends Error {
  readonly writeOutcomeUnknown = true;

  constructor(readonly readError: unknown) {
    const detail = readError instanceof Error ? readError.message : 'the readback failed';
    super(`The Drive app state write may have completed, but readback failed: ${detail}`);
    this.name = 'DriveAppDataReadbackError';
  }
}

export interface DriveAppDataSessionScope<TDrive extends object> {
  accountId: string;
  drive: TDrive;
  generation: number;
}

export class DriveAppDataUnknownOutcomeTracker<TDrive extends object> {
  private owner: DriveAppDataSessionScope<TDrive> | undefined;

  has(scope: DriveAppDataSessionScope<TDrive> | undefined): boolean {
    return Boolean(scope && this.owner && this.sameScope(this.owner, scope));
  }

  markIfCurrent(completed: DriveAppDataSessionScope<TDrive>, current: DriveAppDataSessionScope<TDrive> | undefined): void {
    if (current && this.sameScope(completed, current)) this.owner = { ...completed };
  }

  clearIfOwner(scope: DriveAppDataSessionScope<TDrive>): void {
    if (this.has(scope)) this.owner = undefined;
  }

  reset(): void {
    this.owner = undefined;
  }

  private sameScope(left: DriveAppDataSessionScope<TDrive>, right: DriveAppDataSessionScope<TDrive>): boolean {
    return left.accountId === right.accountId && left.drive === right.drive && left.generation === right.generation;
  }
}

export type DriveAppDataSaveResult =
  | { kind: 'saved'; snapshot: DriveAppDataSnapshot }
  | { kind: 'conflict'; latest: DriveAppDataSnapshot };

export interface DriveAppDataUpdateOptions {
  shouldContinue?: () => boolean;
  beforePatch?: () => Promise<void>;
  onPatchStart?: () => void;
  onPatchSettled?: () => void;
  onPatchRejected?: (status: number) => Promise<void>;
  logContext?: LogOperationContext;
}

export interface DriveAppDataCreateOptions {
  beforeCreate?: () => Promise<void>;
  beforePost?: () => Promise<void>;
  onPostRejected?: (status: number) => Promise<void>;
}

function operationContext(context?: LogOperationContext): LogOperationContext {
  return context ?? { correlationId: createCorrelationId() };
}

function assertCanContinue(shouldContinue: () => boolean): void {
  if (!shouldContinue()) throw new DOMException('Drive app state operation was cancelled.', 'AbortError');
}

const STATE_KEYS = [
  'schemaVersion', 'selectedFolderId', 'folderPrompt', 'openDriveFileIds', 'activeDriveFileId', 'recentDriveFileIds'
] as const;

export const DEFAULT_DRIVE_APPDATA_STATE: DriveAppDataState = {
  schemaVersion: 1,
  selectedFolderId: null,
  folderPrompt: 'unasked',
  openDriveFileIds: [],
  activeDriveFileId: null,
  recentDriveFileIds: []
};

function uniqueIds(value: unknown, limit: number, field: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.length === 0)) {
    throw new DriveAppDataError('invalid-state', `Drive app state field ${field} is invalid.`);
  }
  return [...new Set(value as string[])].slice(0, limit);
}

export function validateDriveAppDataState(value: unknown): DriveAppDataState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new DriveAppDataError('invalid-state', 'Drive app state must be an object.');
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    throw new DriveAppDataError('unsupported-version', 'This Drive app state version is not supported.');
  }
  if (Object.keys(record).length !== STATE_KEYS.length || STATE_KEYS.some(key => !Object.hasOwn(record, key))) {
    throw new DriveAppDataError('invalid-state', 'Drive app state contains missing or unknown fields.');
  }
  if (record.selectedFolderId !== null && (typeof record.selectedFolderId !== 'string' || !record.selectedFolderId)) {
    throw new DriveAppDataError('invalid-state', 'Drive app state selectedFolderId is invalid.');
  }
  if (record.activeDriveFileId !== null && (typeof record.activeDriveFileId !== 'string' || !record.activeDriveFileId)) {
    throw new DriveAppDataError('invalid-state', 'Drive app state activeDriveFileId is invalid.');
  }
  if (record.folderPrompt !== 'unasked' && record.folderPrompt !== 'deferred' && record.folderPrompt !== 'completed') {
    throw new DriveAppDataError('invalid-state', 'Drive app state folderPrompt is invalid.');
  }
  return {
    schemaVersion: 1,
    selectedFolderId: record.selectedFolderId as string | null,
    folderPrompt: record.folderPrompt,
    openDriveFileIds: uniqueIds(record.openDriveFileIds, 30, 'openDriveFileIds'),
    activeDriveFileId: record.activeDriveFileId as string | null,
    recentDriveFileIds: uniqueIds(record.recentDriveFileIds, 50, 'recentDriveFileIds')
  };
}

export function validatePendingDriveAppData(value: unknown, expectedAccountId: string): PendingDriveAppData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new DriveAppDataError('invalid-state', 'Pending Drive metadata must be an object.');
  }
  const record = value as Record<string, unknown>;
  const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (record.accountId !== expectedAccountId || !timestamp(record.updatedAt)) {
    throw new DriveAppDataError('invalid-state', 'Pending Drive metadata is invalid or belongs to another account.');
  }
  if (record.schemaVersion === 1) {
    const keys = ['schemaVersion', 'accountId', 'state', 'updatedAt'];
    if (Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key))) {
      throw new DriveAppDataError('invalid-state', 'Pending Drive metadata is invalid or belongs to another account.');
    }
    return { schemaVersion: 1, accountId: expectedAccountId, state: validateDriveAppDataState(record.state), updatedAt: record.updatedAt };
  }
  const keys = ['schemaVersion', 'accountId', 'state', 'confirmedBaseline', 'lastPossiblySent', 'firstUnsyncedAt', 'lastNotifiedCause', 'updatedAt'];
  if (record.schemaVersion !== 2 || Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key))
    || !timestamp(record.firstUnsyncedAt)
    || record.lastNotifiedCause !== null && !SAFE_ERROR_CODES.includes(record.lastNotifiedCause as SafeErrorCode)
    || record.confirmedBaseline !== null && (!record.confirmedBaseline || typeof record.confirmedBaseline !== 'object')
    || record.lastPossiblySent !== null && (!record.lastPossiblySent || typeof record.lastPossiblySent !== 'object')) {
    throw new DriveAppDataError('invalid-state', 'Pending Drive metadata is invalid or belongs to another account.');
  }
  return {
    schemaVersion: 2,
    accountId: expectedAccountId,
    state: validateDriveAppDataState(record.state),
    confirmedBaseline: record.confirmedBaseline === null ? null : validateDriveAppDataState(record.confirmedBaseline),
    lastPossiblySent: record.lastPossiblySent === null ? null : validateDriveAppDataState(record.lastPossiblySent),
    firstUnsyncedAt: record.firstUnsyncedAt,
    lastNotifiedCause: record.lastNotifiedCause as SafeErrorCode | null,
    updatedAt: record.updatedAt
  };
}

function serializedState(state: DriveAppDataState): string {
  return JSON.stringify(validateDriveAppDataState(state));
}

function canonicalFile(files: DriveAppDataFile[]): DriveAppDataFile | undefined {
  return [...files].sort((a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id))[0];
}

function sameFileVersion(left: DriveAppDataFile, right: DriveAppDataFile): boolean {
  return left.id === right.id && left.name === right.name && left.mimeType === right.mimeType
    && left.createdTime === right.createdTime && left.version === right.version && left.modifiedTime === right.modifiedTime;
}

export class DriveAppDataStore {
  constructor(
    private readonly auth: Pick<GoogleOAuth, 'tokenForRequest'>,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly logger?: DeveloperLogger
  ) {}

  async load(shouldContinue: () => boolean = () => true, logContext?: LogOperationContext): Promise<DriveAppDataSnapshot | undefined> {
    const context = operationContext(logContext);
    assertCanContinue(shouldContinue);
    const token = this.auth.tokenForRequest();
    const files = await this.listStateFiles(token, shouldContinue, context);
    assertCanContinue(shouldContinue);
    const selected = canonicalFile(files);
    if (!selected) return undefined;
    const snapshot = await this.readFile(selected.id, token, files.length, shouldContinue, context);
    assertCanContinue(shouldContinue);
    return snapshot;
  }

  async loadOrCreate(
    initial: DriveAppDataState, knownMissing = false, shouldContinue: () => boolean = () => true,
    logContext?: LogOperationContext, createOptions: DriveAppDataCreateOptions = {}
  ): Promise<DriveAppDataSnapshot> {
    const context = operationContext(logContext);
    assertCanContinue(shouldContinue);
    const normalized = validateDriveAppDataState(initial);
    const existing = knownMissing ? undefined : await this.load(shouldContinue, context);
    if (existing) return existing;
    assertCanContinue(shouldContinue);
    await createOptions.beforeCreate?.();
    assertCanContinue(shouldContinue);
    return this.createInitial(normalized, shouldContinue, context, createOptions);
  }

  async readFile(
    fileId: string, token = this.auth.tokenForRequest(), duplicateCount = 1,
    shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<DriveAppDataSnapshot> {
    const context = operationContext(logContext);
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assertCanContinue(shouldContinue);
      const attemptContext = { ...context, readAttempt: attempt };
      this.logger?.emit({ ...attemptContext, event: 'drive.appdata.result', level: 'DEBUG', operation: 'appdata.read',
        outcome: 'started', retries: attempt, readAttempt: attempt });
      try {
        const snapshot = await this.readFileOnce(fileId, token, duplicateCount, shouldContinue, attemptContext);
        this.logger?.emit({ ...attemptContext, event: 'drive.appdata.result', level: 'INFO', operation: 'appdata.read',
          outcome: 'success', retries: attempt, readAttempt: attempt });
        return snapshot;
      } catch (error) {
        lastError = error;
        const retryReason = stableReadRetryReason(error);
        const willRetry = retryReason !== undefined && attempt < 2;
        this.logger?.emit({ ...attemptContext, event: 'drive.appdata.result', level: willRetry ? 'DEBUG' : 'WARN', operation: 'appdata.read',
          outcome: willRetry ? 'retry' : 'failure', stage: willRetry ? 'decision' : 'compare', retries: attempt + (willRetry ? 1 : 0),
          readAttempt: attempt, ...(willRetry ? { retryReason } : {}),
          ...(error instanceof DriveAppDataError && error.status !== undefined ? { status: error.status } : {}),
        });
        if (!willRetry) throw error;
        await waitForRetry(attempt === 0 ? 250 : 500, shouldContinue);
      }
    }
    throw lastError;
  }

  private async readFileOnce(
    fileId: string, token: string, duplicateCount: number, shouldContinue: () => boolean, context: LogOperationContext
  ): Promise<DriveAppDataSnapshot> {
    assertCanContinue(shouldContinue);
    const before = await this.getMetadata(fileId, token, shouldContinue, context, false);
    this.assertStateFile(before);
    const response = await this.fetchRequest(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    }, shouldContinue, context, false);
    if (!response.ok) {
      const code = response.status === 401 || response.status === 403 ? 'permission' : 'http';
      throw new DriveAppDataError(code, `Google Drive app state content request failed (${response.status}).`, response.status);
    }
    const source = await response.text();
    let value: unknown;
    try { value = JSON.parse(source); }
    catch { throw new DriveAppDataError('invalid-json', 'The Drive app state file is not valid JSON.'); }
    const state = validateDriveAppDataState(value);
    const after = await this.getMetadata(fileId, token, shouldContinue, context, false);
    this.assertStateFile(after);
    if (!sameFileVersion(before, after)) {
      throw new DriveAppDataError('unknown-outcome', 'Drive app state changed while it was being read; the version could not be verified.');
    }
    return { file: after, state, duplicateCount };
  }

  async update(
    snapshot: DriveAppDataSnapshot, nextState: DriveAppDataState, options: DriveAppDataUpdateOptions = {}
  ): Promise<DriveAppDataSaveResult> {
    const normalized = validateDriveAppDataState(nextState);
    const shouldContinue = options.shouldContinue ?? (() => true);
    const context = operationContext(options.logContext);
    assertCanContinue(shouldContinue);
    const token = this.auth.tokenForRequest();
    const latestMetadata = await this.getMetadata(snapshot.file.id, token, shouldContinue, context);
    assertCanContinue(shouldContinue);
    this.assertStateFile(latestMetadata);
    if (latestMetadata.id !== snapshot.file.id) {
      throw new DriveAppDataError('invalid-state', 'The selected Drive app state file identity changed.');
    }
    let updateSnapshot = snapshot;
    if (!sameFileVersion(latestMetadata, snapshot.file)) {
      let latest = await this.readFile(snapshot.file.id, token, snapshot.duplicateCount, shouldContinue, context);
      if (serializedState(latest.state) === serializedState(normalized)) return { kind: 'saved', snapshot: latest };
      if (serializedState(latest.state) !== serializedState(snapshot.state)) return { kind: 'conflict', latest };

      // A metadata-only change can be rebased, but the version used for PATCH must
      // still be the one whose content was just compared with the baseline.
      let confirmed = await this.getMetadata(snapshot.file.id, token, shouldContinue, context);
      this.assertStateFile(confirmed);
      if (confirmed.id !== snapshot.file.id) throw new DriveAppDataError('invalid-state', 'The selected Drive app state file identity changed.');
      if (!sameFileVersion(confirmed, latest.file)) {
        latest = await this.readFile(snapshot.file.id, token, snapshot.duplicateCount, shouldContinue, context);
        if (serializedState(latest.state) === serializedState(normalized)) return { kind: 'saved', snapshot: latest };
        if (serializedState(latest.state) !== serializedState(snapshot.state)) return { kind: 'conflict', latest };
        confirmed = await this.getMetadata(snapshot.file.id, token, shouldContinue, context);
        this.assertStateFile(confirmed);
        if (confirmed.id !== snapshot.file.id) throw new DriveAppDataError('invalid-state', 'The selected Drive app state file identity changed.');
        if (!sameFileVersion(confirmed, latest.file)) {
          throw new DriveAppDataError('unknown-outcome', 'Drive app state kept changing during revalidation; it was not updated.');
        }
      }
      updateSnapshot = latest;
    }

    let response: Response;
    await options.beforePatch?.();
    assertCanContinue(shouldContinue);
    options.onPatchStart?.();
    try {
      response = await this.fetchRequest(`${UPLOAD_API}/files/${encodeURIComponent(snapshot.file.id)}?uploadType=media&fields=id,name,mimeType,createdTime,version,modifiedTime`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': `${DRIVE_APPDATA_MIME_TYPE}; charset=UTF-8` },
        body: serializedState(normalized)
      }, shouldContinue, context);
    } catch {
      if (!shouldContinue()) throw new DOMException('Drive app state update belongs to an older session.', 'AbortError');
      return this.reconcileUncertainUpdate(snapshot, normalized, token, shouldContinue, context);
    }
    const definitivelyRejected = response.status === 412
      || !response.ok && response.status < 500 && response.status !== 408 && response.status !== 429;
    if (definitivelyRejected) {
      await options.onPatchRejected?.(response.status);
      options.onPatchSettled?.();
    }
    assertCanContinue(shouldContinue);
    if (response.status === 412) {
      const latest = await this.readFile(snapshot.file.id, token, snapshot.duplicateCount, shouldContinue, context);
      return serializedState(latest.state) === serializedState(normalized)
        ? { kind: 'saved', snapshot: latest }
        : { kind: 'conflict', latest };
    }
    if (response.status === 401 || response.status === 403) {
      throw new DriveAppDataError('permission', `Google Drive denied app state access (${response.status}).`, response.status);
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      return this.reconcileUncertainUpdate(updateSnapshot, normalized, token, shouldContinue, context);
    }
    if (!response.ok) throw new DriveAppDataError('http', `Google Drive app state update failed (${response.status}).`, response.status);
    try { await response.json(); }
    catch { return this.reconcileUncertainUpdate(updateSnapshot, normalized, token, shouldContinue, context); }

    let readback: DriveAppDataSnapshot;
    try { readback = await this.readFile(updateSnapshot.file.id, token, updateSnapshot.duplicateCount, shouldContinue, context); }
    catch (error) { throw new DriveAppDataReadbackError(error); }
    if (serializedState(readback.state) !== serializedState(normalized)) {
      throw new DriveAppDataError('unknown-outcome', 'Drive app state readback did not match; the update was not retried.');
    }
    return { kind: 'saved', snapshot: readback };
  }

  private async reconcileUncertainUpdate(
    baseline: DriveAppDataSnapshot, desired: DriveAppDataState, token: string, shouldContinue: () => boolean,
    logContext: LogOperationContext
  ): Promise<DriveAppDataSaveResult> {
    let latest: DriveAppDataSnapshot;
    try { latest = await this.readFile(baseline.file.id, token, baseline.duplicateCount, shouldContinue, logContext); }
    catch (error) { throw new DriveAppDataReadbackError(error); }
    if (serializedState(latest.state) === serializedState(desired)) return { kind: 'saved', snapshot: latest };
    throw new DriveAppDataError('unknown-outcome', 'Drive app state was not confirmed after the update; the pending state was kept and no retry was sent.');
  }

  private async createInitial(
    initial: DriveAppDataState, shouldContinue: () => boolean, logContext: LogOperationContext,
    createOptions: DriveAppDataCreateOptions
  ): Promise<DriveAppDataSnapshot> {
    assertCanContinue(shouldContinue);
    const token = this.auth.tokenForRequest();
    const boundary = `guitardsl-appdata-${crypto.randomUUID()}`;
    const metadata = { name: DRIVE_APPDATA_FILE_NAME, mimeType: DRIVE_APPDATA_MIME_TYPE, parents: ['appDataFolder'] };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${DRIVE_APPDATA_MIME_TYPE}; charset=UTF-8\r\n\r\n`, serializedState(initial),
      `\r\n--${boundary}--`
    ]);
    let response: Response;
    await createOptions.beforePost?.();
    assertCanContinue(shouldContinue);
    try {
      response = await this.fetchRequest(`${UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,createdTime,version,modifiedTime`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
        body
      }, shouldContinue, logContext);
    } catch {
      if (!shouldContinue()) throw new DOMException('Drive app state creation was cancelled.', 'AbortError');
      return this.reconcileUncertainCreate(initial, shouldContinue, logContext);
    }
    assertCanContinue(shouldContinue);
    const definitivelyRejected = !response.ok && response.status < 500 && response.status !== 408 && response.status !== 429;
    if (definitivelyRejected) await createOptions.onPostRejected?.(response.status);
    if (response.status === 401 || response.status === 403) {
      throw new DriveAppDataError('permission', `Google Drive denied app state creation (${response.status}).`, response.status);
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) return this.reconcileUncertainCreate(initial, shouldContinue, logContext);
    if (!response.ok) throw new DriveAppDataError('http', `Google Drive app state creation failed (${response.status}).`, response.status);
    let created: { id?: string };
    try { created = await response.json() as { id?: string }; }
    catch { return this.reconcileUncertainCreate(initial, shouldContinue, logContext); }
    if (!created.id) return this.reconcileUncertainCreate(initial, shouldContinue, logContext);
    let readback: DriveAppDataSnapshot;
    try { readback = await this.readFile(created.id, token, 1, shouldContinue, logContext); }
    catch (error) { throw new DriveAppDataReadbackError(error); }
    if (serializedState(readback.state) !== serializedState(initial)) {
      throw new DriveAppDataError('unknown-outcome', 'The initial Drive app state readback did not match.');
    }
    return readback;
  }

  private async reconcileUncertainCreate(
    initial: DriveAppDataState, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<DriveAppDataSnapshot> {
    let found: DriveAppDataSnapshot | undefined;
    try {
      found = await this.load(shouldContinue, logContext);
    } catch (error) {
      throw new DriveAppDataReadbackError(error);
    }
    if (!found) throw new DriveAppDataError('unknown-outcome', 'The initial Drive app state creation is unconfirmed; it was not retried.');
    if (serializedState(found.state) !== serializedState(initial)) {
      throw new DriveAppDataError('conflict', 'A Drive app state file appeared during initial creation.');
    }
    return found;
  }

  private async listStateFiles(
    token: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<DriveAppDataFile[]> {
    const files: DriveAppDataFile[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        spaces: 'appDataFolder',
        q: `name='${DRIVE_APPDATA_FILE_NAME}' and trashed=false`,
        pageSize: '100',
        fields: 'nextPageToken,files(id,name,mimeType,createdTime,version,modifiedTime)'
      });
      if (pageToken) params.set('pageToken', pageToken);
      const page = await this.jsonRequest<{ files?: DriveAppDataFile[]; nextPageToken?: string }>(
        `${DRIVE_API}/files?${params}`, token, shouldContinue, logContext
      );
      files.push(...(page.files ?? []).filter(file => file.name === DRIVE_APPDATA_FILE_NAME && file.mimeType === DRIVE_APPDATA_MIME_TYPE));
      if (page.nextPageToken && seen.has(page.nextPageToken)) throw new DriveAppDataError('http', 'Google Drive repeated an app state pagination token.');
      if (page.nextPageToken) seen.add(page.nextPageToken);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  private async getMetadata(
    fileId: string, token: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext,
    retryGet = true
  ): Promise<DriveAppDataFile> {
    return this.jsonRequest<DriveAppDataFile>(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,createdTime,version,modifiedTime`,
      token, shouldContinue, logContext, retryGet
    );
  }

  private assertStateFile(file: DriveAppDataFile): void {
    if (file.name !== DRIVE_APPDATA_FILE_NAME || file.mimeType !== DRIVE_APPDATA_MIME_TYPE) {
      throw new DriveAppDataError('invalid-state', 'The selected Drive app state file has unexpected metadata.');
    }
  }

  private async jsonRequest<T>(
    url: string, token: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext,
    retryGet = true
  ): Promise<T> {
    const response = await this.fetchRequest(url, { headers: { Authorization: `Bearer ${token}` } }, shouldContinue, logContext, retryGet);
    if (!response.ok) {
      const code = response.status === 401 || response.status === 403 ? 'permission' : 'http';
      throw new DriveAppDataError(code, `Google Drive app state request failed (${response.status}).`, response.status);
    }
    try { return await response.json() as T; }
    catch { throw new DriveAppDataError('invalid-json', 'Google Drive returned invalid app state metadata.'); }
  }

  private async fetchRequest(
    url: string, init: RequestInit, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext,
    retryGet = true
  ): Promise<Response> {
    assertCanContinue(shouldContinue);
    const method = (String(init.method ?? 'GET').toUpperCase() === 'PATCH' ? 'PATCH'
      : String(init.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET') as 'GET' | 'POST' | 'PATCH';
    const operation = method === 'GET' ? 'appdata.read' as const : 'appdata.write' as const;
    const context = operationContext(logContext);
    const { correlationId, generation, operationNumber } = context;
    for (let retry = 0; retry < (method === 'GET' && retryGet ? 3 : 1); retry += 1) {
      assertCanContinue(shouldContinue);
      const startedAt = Date.now();
      const retries = context.readAttempt ?? retry;
      this.logger?.emit({ event: 'drive.http.result', level: 'DEBUG', operation, method, outcome: 'started', retries,
        readAttempt: context.readAttempt, correlationId, generation, operationNumber });
      this.logger?.emit({ event: 'drive.appdata.result', level: 'DEBUG', operation, method, outcome: 'started', retries,
        readAttempt: context.readAttempt, correlationId, generation, operationNumber });
      let response: Response | undefined;
      let failure: unknown;
      let timedOut = false;
      const controller = new AbortController();
      const externalSignal = init.signal;
      const abortFromCaller = (): void => controller.abort(externalSignal?.reason);
      if (externalSignal?.aborted) abortFromCaller();
      else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
      const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, APPDATA_REQUEST_TIMEOUT_MS);
      try { response = await this.fetcher(url, { ...init, signal: controller.signal }); }
      catch (error) { failure = error; }
      finally {
        clearTimeout(timeout);
        externalSignal?.removeEventListener('abort', abortFromCaller);
      }
      const stillCurrent = shouldContinue();
      const aborted = failure instanceof DOMException && failure.name === 'AbortError' && !timedOut;
      const retryableStatus = response !== undefined && (response.status === 408 || response.status === 429 || response.status >= 500);
      const retryableNetwork = failure !== undefined && !aborted && !timedOut;
      const shouldRetry = method === 'GET' && retryGet && retry < 2 && stillCurrent
        && (retryableStatus || retryableNetwork || timedOut);
      const resultFields = { level: !stillCurrent || aborted ? 'DEBUG' as const : response?.ok ? 'INFO' as const : 'WARN' as const,
        operation, method, status: response?.status ?? 0, durationMs: Math.min(3_600_000, Date.now() - startedAt), retries,
        readAttempt: context.readAttempt,
        outcome: !stillCurrent ? 'stale' as const : aborted ? 'cancelled' as const : response?.ok ? 'success' as const : 'failure' as const,
        ...(!stillCurrent ? { code: 'generation-mismatch' as const } : aborted ? { code: 'aborted' as const }
          : timedOut ? { code: 'timeout' as const } : retryableNetwork ? { code: 'network' as const }
            : response && !response.ok ? { code: response.status === 408 ? 'timeout' as const : response.status === 429 ? 'quota' as const : response.status >= 500 ? 'http-5xx' as const : 'http-4xx' as const } : {}),
        correlationId, generation, operationNumber };
      this.logger?.emit({ event: 'drive.http.result', ...resultFields });
      this.logger?.emit({ event: 'drive.appdata.result', ...resultFields });
      if (!stillCurrent) throw new DOMException('Drive app state response belongs to an older session.', 'AbortError');
      if (aborted) throw failure;
      if (shouldRetry) {
        await waitForRetry(retry === 0 ? 250 : 500, shouldContinue);
        continue;
      }
      if (failure !== undefined) throw new DriveAppDataError(timedOut ? 'timeout' : 'network', 'Google Drive app state is unavailable.');
      return response!;
    }
    throw new DriveAppDataError('network', 'Google Drive app state is unavailable.');
  }
}

function isRetryableStableReadError(error: unknown): boolean {
  if (!(error instanceof DriveAppDataError)) return false;
  if (error.code === 'network' || error.code === 'timeout' || error.code === 'unknown-outcome') return true;
  return error.code === 'http' && (error.status === 408 || error.status === 429 || (error.status ?? 0) >= 500);
}

function stableReadRetryReason(error: unknown): 'http-failure' | 'version-drift' | undefined {
  if (error instanceof DriveAppDataError && error.code === 'unknown-outcome') return 'version-drift';
  return isRetryableStableReadError(error) ? 'http-failure' : undefined;
}

async function waitForRetry(delayMs: number, shouldContinue: () => boolean): Promise<void> {
  const until = Date.now() + delayMs;
  while (Date.now() < until) {
    assertCanContinue(shouldContinue);
    await new Promise(resolve => setTimeout(resolve, Math.min(25, until - Date.now())));
  }
  assertCanContinue(shouldContinue);
}
