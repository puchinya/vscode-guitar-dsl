import type { DocumentIdentity } from '@guitardsl/document';
import { createCorrelationId, type DeveloperLogger, type LogOperationContext, type SafeOperation } from '@guitardsl/logging';
import { GoogleOAuth, loadGooglePicker } from '../auth/googleOAuth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
const APP_ID = VITE_ENV.VITE_GOOGLE_APP_ID;
const API_KEY = VITE_ENV.VITE_GOOGLE_API_KEY;

export interface DriveFile {
  id: string;
  name: string;
  version: string;
  modifiedTime: string;
  headRevisionId?: string;
  parents?: string[];
  mimeType?: string;
  trashed?: boolean;
  etag?: string;
  appProperties?: Record<string, string>;
  webViewLink?: string;
  capabilities?: { canCopy?: boolean; canRename?: boolean; canMoveItemWithinDrive?: boolean; canTrash?: boolean };
}

export type DriveSaveResult =
  | { kind: 'saved'; file: DriveFile; readback: { file: DriveFile; source: string; etag?: string } }
  | { kind: 'conflict'; latest: DriveFile }
  | { kind: 'unknown'; status?: number; latest?: { file: DriveFile; source: string; etag?: string } }
  | { kind: 'unavailable'; message: string };

export interface DriveUpdateOptions {
  shouldContinue?: () => boolean;
  logContext?: LogOperationContext;
}

function operationContext(context?: LogOperationContext): LogOperationContext {
  return context ?? { correlationId: createCorrelationId() };
}

function assertDriveOperationCurrent(shouldContinue: () => boolean): void {
  if (!shouldContinue()) throw new DOMException('Drive operation was cancelled.', 'AbortError');
}

export class DriveApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'DriveApiError'; }
}

class DriveSnapshotChangedError extends Error {
  constructor() {
    super('Google Drive file metadata changed while its content was being read.');
    this.name = 'DriveSnapshotChangedError';
  }
}

function sameDriveSnapshot(left: DriveFile, right: DriveFile): boolean {
  const leftParents = [...(left.parents ?? [])].sort();
  const rightParents = [...(right.parents ?? [])].sort();
  return left.id === right.id && left.name === right.name && left.mimeType === right.mimeType
    && left.version === right.version && left.modifiedTime === right.modifiedTime
    && left.headRevisionId === right.headRevisionId && left.trashed === right.trashed
    && JSON.stringify(leftParents) === JSON.stringify(rightParents);
}

export interface DrivePickerSelection { id: string; name: string; mimeType?: string }

interface PickerApi {
  ViewId: { FOLDERS: string; DOCS: string };
  DocsView: new (view?: string) => { setIncludeFolders(value: boolean): unknown; setSelectFolderEnabled(value: boolean): unknown; setMimeTypes(value: string): unknown };
  Feature: { NAV_HIDDEN: string; MULTISELECT_ENABLED: string };
  Action: { PICKED: string; CANCEL: string };
  Response: { ACTION: string; DOCUMENTS: string };
  PickerBuilder: new () => {
    addView(view: unknown): unknown; setDeveloperKey(key: string): unknown; setAppId(id: string): unknown;
    setOAuthToken(token: string): unknown; setOrigin(origin: string): unknown;
    enableFeature(feature: string): unknown; setCallback(callback: (data: Record<string, unknown>) => void): unknown;
    build(): { setVisible(value: boolean): void };
  };
}

function pickerApi(): PickerApi | undefined {
  return (window as Window & { google?: { picker?: PickerApi } }).google?.picker;
}

function isGuitarDslName(name: string): boolean { return /\.(guitardsl|gdsl)$/i.test(name); }

export function isSupportedDriveMimeType(mimeType: string | undefined): boolean {
  return mimeType === 'text/plain' || mimeType === 'application/octet-stream';
}

export class GoogleDriveApi {
  constructor(private readonly auth: GoogleOAuth, private readonly logger?: DeveloperLogger) {}

  private safeOperation(url: string, method: string): SafeOperation {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const appData = parsed.searchParams.get('spaces') === 'appData';
    if (path.endsWith('/about')) return 'oauth.account-lookup';
    if (path.endsWith('/files')) {
      if (appData) return method === 'GET' ? 'appdata.read' : 'appdata.write';
      if (method === 'GET') return 'file.list';
      return 'file.create';
    }
    if (path.includes(':copy')) return 'file.duplicate';
    if (/\/files\/[^/]+:export$/u.test(path)) return 'file.read';
    if (/\/files\/[^/]+$/u.test(path)) {
      if (method === 'GET') return 'file.read';
      if (method === 'DELETE') return 'file.delete';
      if (method === 'PATCH' && (parsed.searchParams.has('addParents') || parsed.searchParams.has('removeParents'))) return 'file.move';
      if (method === 'PATCH' || method === 'PUT') return 'file.update';
    }
    return 'http.request';
  }

  private async fetchResponse(
    url: string, init: RequestInit, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<Response> {
    assertDriveOperationCurrent(shouldContinue);
    const method = String(init.method ?? 'GET').toUpperCase();
    const safeMethod = (['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const).find(candidate => candidate === method) ?? 'GET';
    const operation = this.safeOperation(url, method);
    const detailedEvent = operation.startsWith('file.') ? 'drive.file.result' as const
      : operation.startsWith('appdata.') ? 'drive.appdata.result' as const : undefined;
    const context = operationContext(logContext);
    const { correlationId, generation, operationNumber } = context;
    const startedAt = Date.now();
    const attributes = { operation, method: safeMethod, outcome: 'started' as const, correlationId, generation, operationNumber };
    this.logger?.emit({ event: 'drive.http.result', level: 'DEBUG', ...attributes });
    if (detailedEvent) this.logger?.emit({ event: detailedEvent, level: 'DEBUG', ...attributes });
    let response: Response;
    try { response = await fetch(url, init); }
    catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      const result = { level: aborted ? 'DEBUG' as const : 'WARN' as const, operation, method: safeMethod, status: 0,
        durationMs: Math.min(3_600_000, Date.now() - startedAt), retries: 0, outcome: aborted ? 'cancelled' as const : 'failure' as const,
        code: aborted ? 'aborted' as const : 'network' as const, correlationId, generation, operationNumber };
      this.logger?.emit({ event: 'drive.http.result', ...result });
      if (detailedEvent) this.logger?.emit({ event: detailedEvent, ...result });
      throw error;
    }
    const status = response.status;
    const stillCurrent = shouldContinue();
    const result = {
      level: !stillCurrent ? 'WARN' as const : response.ok ? 'INFO' as const : 'WARN' as const,
      operation, method: safeMethod, status, durationMs: Math.min(3_600_000, Date.now() - startedAt), retries: 0,
      outcome: !stillCurrent ? 'stale' as const : response.ok ? 'success' as const : 'failure' as const,
      ...(!stillCurrent ? { code: 'generation-mismatch' as const }
        : !response.ok ? { code: status === 429 ? 'quota' as const : status >= 500 ? 'http-5xx' as const : 'http-4xx' as const } : {}),
      correlationId, generation, operationNumber
    };
    this.logger?.emit({ event: 'drive.http.result', ...result });
    if (detailedEvent) this.logger?.emit({ event: detailedEvent, ...result });
    if (!stillCurrent) throw new DOMException('Drive result belongs to an older session.', 'AbortError');
    return response;
  }

  private async request<T>(
    path: string, init: RequestInit = {}, token = this.auth.tokenForRequest(),
    shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<T> {
    assertDriveOperationCurrent(shouldContinue);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (!headers.has('Content-Type') && init.body && !(init.body instanceof Blob)) headers.set('Content-Type', 'application/json');
    const response = await this.fetchResponse(`${DRIVE_API}${path}`, { ...init, headers }, shouldContinue, logContext);
    assertDriveOperationCurrent(shouldContinue);
    if (!response.ok) throw new DriveApiError(response.status, `Google Drive request failed (${response.status}).`);
    return response.status === 204 ? undefined as T : await response.json() as T;
  }

  async getFolder(folderId: string, token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext): Promise<DriveFile> {
    return this.request<DriveFile>(
      `/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed,parents,appProperties,webViewLink,version,modifiedTime`,
      {}, token, shouldContinue, logContext
    );
  }

  async isWithinFolder(file: DriveFile, ancestorFolderId: string, token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext): Promise<boolean> {
    let parentId = file.parents?.[0];
    const visited = new Set<string>();
    for (let depth = 0; parentId && depth < 100; depth += 1) {
      assertDriveOperationCurrent(shouldContinue);
      if (parentId === ancestorFolderId) return true;
      if (visited.has(parentId)) return false;
      visited.add(parentId);
      const parent = await this.getFolder(parentId, token, shouldContinue, logContext);
      if (parent.trashed || parent.mimeType !== 'application/vnd.google-apps.folder') return false;
      parentId = parent.parents?.[0];
    }
    return false;
  }

  private async listAllByQuery(
    query: string, fileFields: string, token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: query, pageSize: '100', fields: `nextPageToken,files(${fileFields})`
      });
      if (pageToken) params.set('pageToken', pageToken);
      const page = await this.request<{ files?: DriveFile[]; nextPageToken?: string }>(`/files?${params}`, {}, token, shouldContinue, logContext);
      files.push(...(page.files ?? []));
      if (page.nextPageToken && seen.has(page.nextPageToken)) throw new Error('Drive returned a repeated pagination token.');
      if (page.nextPageToken) seen.add(page.nextPageToken);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  async createLibraryRoot(logContext?: LogOperationContext): Promise<DriveFile> {
    const context = operationContext(logContext);
    const created = await this.request<DriveFile>('/files?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime', {
      method: 'POST', body: JSON.stringify({
        name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
        appProperties: { guitardslLibraryRoot: '1' }
      })
    }, undefined, () => true, context);
    const readback = await this.getFolder(created.id, undefined, () => true, context);
    const listed = (await this.findAccessibleFolders('GuitarDSL', undefined, () => true, context)).find(folder => folder.id === created.id);
    if (readback.name !== 'GuitarDSL' || readback.mimeType !== 'application/vnd.google-apps.folder'
      || readback.trashed || !listed || readback.parents?.length !== 1
      || listed.parents?.length !== 1 || readback.parents[0] !== listed.parents[0]
      || readback.appProperties?.guitardslLibraryRoot !== '1'
      || listed.appProperties?.guitardslLibraryRoot !== '1') {
      throw new Error('Google Drive did not confirm the new GuitarDSL library root.');
    }
    return readback;
  }

  async markLibraryRoot(folder: DriveFile, logContext?: LogOperationContext): Promise<DriveFile> {
    const context = operationContext(logContext);
    const listed = (await this.findAccessibleFolders('GuitarDSL', undefined, () => true, context)).find(candidate => candidate.id === folder.id);
    if (folder.mimeType !== 'application/vnd.google-apps.folder' || folder.name !== 'GuitarDSL'
      || folder.parents?.length !== 1 || !listed || listed.parents?.length !== 1
      || folder.parents[0] !== listed.parents[0] || folder.trashed) {
      throw new Error('Only the top-level My Drive GuitarDSL folder can be used as the library root.');
    }
    if (folder.appProperties?.guitardslLibraryRoot === '1') {
      const readback = await this.getFolder(folder.id, undefined, () => true, context);
      const confirmed = (await this.findAccessibleFolders('GuitarDSL', undefined, () => true, context)).find(candidate => candidate.id === folder.id);
      if (readback.id !== folder.id || readback.name !== 'GuitarDSL'
        || readback.mimeType !== 'application/vnd.google-apps.folder' || readback.trashed
        || readback.parents?.length !== 1 || !confirmed || confirmed.parents?.length !== 1
        || readback.parents[0] !== confirmed.parents[0] || readback.appProperties?.guitardslLibraryRoot !== '1'
        || confirmed.appProperties?.guitardslLibraryRoot !== '1') {
        throw new Error('Google Drive did not confirm the GuitarDSL library marker.');
      }
      return readback;
    }
    const marked = await this.request<DriveFile>(`/files/${encodeURIComponent(folder.id)}?fields=id,name,mimeType,trashed,parents,appProperties,webViewLink,version,modifiedTime`, {
      method: 'PATCH', body: JSON.stringify({
        appProperties: { ...folder.appProperties, guitardslLibraryRoot: '1' }
      })
    }, undefined, () => true, context);
    const readback = await this.getFolder(folder.id, undefined, () => true, context);
    const confirmed = (await this.findAccessibleFolders('GuitarDSL', undefined, () => true, context)).find(candidate => candidate.id === folder.id);
    if (marked.id !== folder.id || readback.id !== folder.id || readback.name !== 'GuitarDSL'
      || readback.mimeType !== 'application/vnd.google-apps.folder' || readback.trashed
      || readback.parents?.length !== 1 || !confirmed || confirmed.parents?.length !== 1
      || readback.parents[0] !== confirmed.parents[0] || readback.appProperties?.guitardslLibraryRoot !== '1'
      || confirmed.appProperties?.guitardslLibraryRoot !== '1') {
      throw new Error('Google Drive did not confirm the GuitarDSL library marker.');
    }
    return readback;
  }

  async listFiles(folderId: string, logContext?: LogOperationContext): Promise<DriveFile[]> {
    return (await this.listChildren(folderId, logContext)).filter(file => file.mimeType !== 'application/vnd.google-apps.folder');
  }

  async listChildren(folderId: string, logContext?: LogOperationContext): Promise<DriveFile[]> {
    const context = operationContext(logContext);
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    const seen = new Set<string>();
    do {
      const params = new URLSearchParams({
        q: `'${folderId.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' in parents and trashed=false`,
        pageSize: '100', orderBy: 'name_natural',
        fields: 'nextPageToken,files(id,name,mimeType,version,modifiedTime,headRevisionId,parents,trashed,appProperties,webViewLink,capabilities(canCopy,canRename,canMoveItemWithinDrive,canTrash))'
      });
      if (pageToken) params.set('pageToken', pageToken);
      const page = await this.request<{ files?: DriveFile[]; nextPageToken?: string }>(`/files?${params}`, {}, undefined, () => true, context);
      files.push(...(page.files ?? []).filter(file => !file.trashed
        && (file.mimeType === 'application/vnd.google-apps.folder'
          || (isGuitarDslName(file.name) && isSupportedDriveMimeType(file.mimeType)))));
      if (page.nextPageToken && seen.has(page.nextPageToken)) throw new Error('Drive returned a repeated pagination token.');
      if (page.nextPageToken) seen.add(page.nextPageToken);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  async findAccessibleFolders(
    name = 'GuitarDSL', token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<DriveFile[]> {
    const context = operationContext(logContext);
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const query = `name='${escape(name)}' and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false`;
    return (await this.listAllByQuery(
      query, 'id,name,mimeType,version,modifiedTime,parents,trashed,appProperties,webViewLink', token, shouldContinue, context
    ))
      .filter(file => file.name === name && file.mimeType === 'application/vnd.google-apps.folder'
        && file.parents?.length === 1 && !file.trashed);
  }

  async isCanonicalLibraryRoot(
    folder: DriveFile, token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<boolean> {
    if (folder.name !== 'GuitarDSL' || folder.mimeType !== 'application/vnd.google-apps.folder'
      || folder.trashed || folder.parents?.length !== 1) return false;
    const listed = (await this.findAccessibleFolders('GuitarDSL', token, shouldContinue, logContext)).find(candidate => candidate.id === folder.id);
    return Boolean(listed && listed.parents?.length === 1 && listed.parents[0] === folder.parents[0]);
  }

  async createChildFolder(parentId: string, name: string, operationId?: string, logContext?: LogOperationContext): Promise<DriveFile> {
    return this.request<DriveFile>('/files?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime', {
      method: 'POST', body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId],
        ...(operationId ? { appProperties: { guitardslFolderOperation: operationId } } : {}) })
    }, undefined, () => true, logContext);
  }

  async findFolderByOperation(parentId: string, operationId: string, logContext?: LogOperationContext): Promise<DriveFile | undefined> {
    const context = operationContext(logContext);
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const query = `'${escape(parentId)}' in parents and trashed=false and appProperties has { key='guitardslFolderOperation' and value='${escape(operationId)}' }`;
    const files = await this.listAllByQuery(query, 'id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime', undefined, () => true, context);
    return files.find(file => file.parents?.includes(parentId)
      && file.mimeType === 'application/vnd.google-apps.folder' && !file.trashed
      && file.appProperties?.guitardslFolderOperation === operationId);
  }

  async renameItem(file: DriveFile, name: string, logContext?: LogOperationContext): Promise<DriveFile> {
    const context = operationContext(logContext);
    const updated = await this.request<DriveFile>(`/files/${encodeURIComponent(file.id)}?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime`, {
      method: 'PATCH', body: JSON.stringify({ name })
    }, undefined, () => true, context);
    const readback = await this.request<DriveFile>(`/files/${encodeURIComponent(file.id)}?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime`, {}, undefined, () => true, context);
    if (updated.id !== file.id || readback.id !== file.id || readback.name !== name || readback.mimeType !== file.mimeType
      || (file.parents ?? []).some(parent => !readback.parents?.includes(parent))) {
      throw new Error('Google Drive did not confirm the item rename.');
    }
    return readback;
  }

  async copyFile(fileId: string, targetFolderId: string, name: string, operationId?: string, logContext?: LogOperationContext): Promise<DriveFile> {
    return this.request<DriveFile>(`/files/${encodeURIComponent(fileId)}/copy?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime,headRevisionId`, {
      method: 'POST', body: JSON.stringify({
        name, parents: [targetFolderId], ...(operationId ? { appProperties: { guitardslImportOperation: operationId } } : {})
      })
    }, undefined, () => true, logContext);
  }

  async findImportByOperation(folderId: string, operationId: string, logContext?: LogOperationContext): Promise<DriveFile | undefined> {
    const context = operationContext(logContext);
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const query = `'${escape(folderId)}' in parents and trashed=false and appProperties has { key='guitardslImportOperation' and value='${escape(operationId)}' }`;
    const files = await this.listAllByQuery(query, 'id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime,headRevisionId', undefined, () => true, context);
    return files.find(file => file.parents?.includes(folderId) && file.appProperties?.guitardslImportOperation === operationId);
  }

  async moveFile(file: DriveFile, targetFolderId: string, sourceParentId: string, logContext?: LogOperationContext): Promise<DriveFile> {
    const context = operationContext(logContext);
    const params = new URLSearchParams({ addParents: targetFolderId, removeParents: sourceParentId,
      fields: 'id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime,headRevisionId' });
    const updated = await this.request<DriveFile>(`/files/${encodeURIComponent(file.id)}?${params}`, { method: 'PATCH' }, undefined, () => true, context);
    const readback = await this.getMetadata(file.id, context);
    if (updated.id !== file.id || readback.id !== file.id || !readback.parents?.includes(targetFolderId)
      || readback.parents.includes(sourceParentId)) throw new Error('Google Drive did not confirm the file move.');
    return readback;
  }

  async trashFile(file: DriveFile, logContext?: LogOperationContext): Promise<DriveFile> {
    const context = operationContext(logContext);
    const updated = await this.request<DriveFile>(`/files/${encodeURIComponent(file.id)}?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink,version,modifiedTime`, {
      method: 'PATCH', body: JSON.stringify({ trashed: true })
    }, undefined, () => true, context);
    const readback = await this.getMetadata(file.id, context);
    if (updated.id !== file.id || readback.id !== file.id || !readback.trashed) {
      throw new Error('Google Drive did not confirm moving the score to trash.');
    }
    return readback;
  }

  async getMetadata(fileId: string, logContext?: LogOperationContext): Promise<DriveFile> {
    return this.request<DriveFile>(`/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,version,modifiedTime,headRevisionId,parents,trashed,appProperties,webViewLink,capabilities(canCopy,canRename,canMoveItemWithinDrive,canTrash)`, {}, undefined, () => true, logContext);
  }

  async getFile(
    fileId: string, token = this.auth.tokenForRequest(), shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<{ file: DriveFile; source: string; etag?: string }> {
    const context = operationContext(logContext);
    const metadataPath = `/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,version,modifiedTime,headRevisionId,parents,trashed,appProperties,webViewLink,capabilities(canCopy,canRename,canMoveItemWithinDrive,canTrash)`;
    const metadata = await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, context);
    assertDriveOperationCurrent(shouldContinue);
    const headers = new Headers({ Authorization: `Bearer ${token}` });
    const response = await this.fetchResponse(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers }, shouldContinue, context);
    assertDriveOperationCurrent(shouldContinue);
    if (!response.ok) throw new DriveApiError(response.status, `Google Drive download failed (${response.status}).`);
    const source = await response.text();
    assertDriveOperationCurrent(shouldContinue);
    const confirmed = await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, context);
    if (!sameDriveSnapshot(metadata, confirmed)) throw new DriveSnapshotChangedError();
    return { file: confirmed, source, etag: response.headers.get('ETag') ?? undefined };
  }

  async findMoveUpload(folderId: string, localFileId: string, logContext?: LogOperationContext): Promise<DriveFile | undefined> {
    const context = operationContext(logContext);
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const query = `'${escape(folderId)}' in parents and trashed=false and appProperties has { key='guitardslLocalId' and value='${escape(localFileId)}' }`;
    const files = await this.listAllByQuery(query, 'id,name,mimeType,version,modifiedTime,headRevisionId,parents,appProperties', undefined, () => true, context);
    return files.find(file => file.parents?.includes(folderId) && isGuitarDslName(file.name));
  }

  async createFile(
    folderId: string, name: string, source: string, localFileId?: string, logContext?: LogOperationContext
  ): Promise<DriveFile> {
    const context = operationContext(logContext);
    const token = this.auth.tokenForRequest();
    const boundary = `guitardsl-${crypto.randomUUID()}`;
    const metadata = {
      name, mimeType: 'text/plain', parents: [folderId],
      ...(localFileId ? { appProperties: { guitardslLocalId: localFileId } } : {})
    };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n`, source,
      `\r\n--${boundary}--`
    ]);
    const response = await this.fetchResponse(`${UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,version,modifiedTime,parents,appProperties`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body
    }, () => true, context);
    if (!response.ok) throw new DriveApiError(response.status, `Google Drive upload failed (${response.status}).`);
    return await response.json() as DriveFile;
  }

  async updateFile(
    file: DriveFile, source: string, expectedSource: string, libraryRootId: string,
    options: DriveUpdateOptions = {}
  ): Promise<DriveSaveResult> {
    const logContext = operationContext(options.logContext);
    const token = this.auth.tokenForRequest();
    const shouldContinue = options.shouldContinue ?? (() => true);
    if (!libraryRootId) return { kind: 'unavailable', message: 'The GuitarDSL library folder has not been confirmed.' };
    const metadataPath = `/files/${encodeURIComponent(file.id)}?fields=id,name,mimeType,version,modifiedTime,headRevisionId,parents,trashed,appProperties`;
    const readStable = async () => {
      try { return await this.getFile(file.id, token, shouldContinue, logContext); }
      catch (error) {
        if (error instanceof DriveSnapshotChangedError) return undefined;
        throw error;
      }
    };
    const validateLibraryRoot = async (): Promise<boolean> => {
      const root = await this.getFolder(libraryRootId, token, shouldContinue, logContext);
      return root.id === libraryRootId && await this.isCanonicalLibraryRoot(root, token, shouldContinue, logContext);
    };
    const validateTarget = async (latest: DriveFile): Promise<DriveSaveResult | undefined> => {
      if (latest.id !== file.id || latest.trashed || !isSupportedDriveMimeType(latest.mimeType)) {
        return { kind: 'unavailable', message: 'This Google Drive file is no longer an available GuitarDSL score.' };
      }
      if (!await validateLibraryRoot() || !await this.isWithinFolder(latest, libraryRootId, token, shouldContinue, logContext)) {
        return { kind: 'unavailable', message: 'This Google Drive score is no longer inside the GuitarDSL library.' };
      }
      return undefined;
    };

    let latest = await readStable();
    if (!latest) return { kind: 'unknown' };
    const unavailable = await validateTarget(latest.file);
    if (unavailable) return unavailable;
    if (latest.source === source) return { kind: 'saved', file: latest.file, readback: latest };
    if (latest.source !== expectedSource) return { kind: 'conflict', latest: latest.file };

    // The baseline still owns the content, so a metadata-only change can be
    // rebased. Recheck that the version whose content was compared is current.
    let current = await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, logContext);
    if (!sameDriveSnapshot(latest.file, current)) {
      latest = await readStable();
      if (!latest) return { kind: 'unknown' };
      const latestUnavailable = await validateTarget(latest.file);
      if (latestUnavailable) return latestUnavailable;
      if (latest.source === source) return { kind: 'saved', file: latest.file, readback: latest };
      if (latest.source !== expectedSource) return { kind: 'conflict', latest: latest.file };
      current = await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, logContext);
      if (!sameDriveSnapshot(latest.file, current)) return { kind: 'unknown', latest };
    } else {
      current = latest.file;
    }

    current = await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, logContext);
    if (!sameDriveSnapshot(latest.file, current)) return { kind: 'unknown', latest };
    const latestUnavailable = await validateTarget(latest.file);
    if (latestUnavailable) return latestUnavailable;

    let response: Response;
    try {
      assertDriveOperationCurrent(shouldContinue);
      response = await this.fetchResponse(`${UPLOAD_API}/files/${encodeURIComponent(file.id)}?uploadType=media&fields=id,name,mimeType,version,modifiedTime,parents,appProperties`, {
        method: 'PATCH', headers: {
          Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain; charset=UTF-8',
          // Use the ETag from the same stable read as the content comparison,
          // never the possibly stale baseline ETag after a metadata rebase.
          ...(latest.etag ? { 'If-Match': latest.etag } : {})
        }, body: source
      }, shouldContinue, logContext);
    } catch {
      if (!shouldContinue()) return { kind: 'unknown' };
      const readback = await this.readAfterUncertainWrite(file.id, token, shouldContinue, logContext);
      if (readback?.source === source) return { kind: 'saved', file: readback.file, readback };
      return { kind: 'unknown', ...(readback ? { latest: readback } : {}) };
    }
    if (!shouldContinue()) return { kind: 'unknown' };

    if (response.status === 412) {
      const readback = await readStable();
      if (readback?.source === source) return { kind: 'saved', file: readback.file, readback };
      return { kind: 'conflict', latest: readback?.file ?? await this.request<DriveFile>(metadataPath, {}, token, shouldContinue, logContext) };
    }
    if ([401, 403, 429].includes(response.status) || response.status >= 500) {
      // These responses may not reveal whether Drive applied the media update. Observe once;
      // callers retain the draft and must never retry this PATCH automatically.
      const uncertainLatest = shouldContinue() ? await this.readAfterUncertainWrite(file.id, token, shouldContinue, logContext) : undefined;
      return { kind: 'unknown', status: response.status, ...(uncertainLatest ? { latest: uncertainLatest } : {}) };
    }
    if (!response.ok) throw new DriveApiError(response.status, `Google Drive save failed (${response.status}).`);

    try { await response.json() as DriveFile; }
    catch {
      const readback = await this.readAfterUncertainWrite(file.id, token, shouldContinue, logContext);
      if (readback?.source === source) return { kind: 'saved', file: readback.file, readback };
      return { kind: 'unknown', ...(readback ? { latest: readback } : {}) };
    }
    const readback = shouldContinue() ? await this.readAfterUncertainWrite(file.id, token, shouldContinue, logContext) : undefined;
    if (readback?.source === source) return { kind: 'saved', file: readback.file, readback };
    return { kind: 'unknown', ...(readback ? { latest: readback } : {}) };
  }

  private async readAfterUncertainWrite(
    fileId: string, token?: string, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<{ file: DriveFile; source: string; etag?: string } | undefined> {
    try { return await this.getFile(fileId, token, shouldContinue, logContext); }
    catch { return undefined; }
  }

  async pickFile(logContext?: LogOperationContext): Promise<DrivePickerSelection | undefined> {
    const context = operationContext(logContext);
    const { correlationId, generation, operationNumber } = context;
    const startedAt = Date.now();
    this.logger?.emit({ event: 'drive.picker.result', level: 'INFO', operation: 'picker.open', outcome: 'started', ...context });
    const finish = (outcome: 'success' | 'cancelled' | 'failure', count = 0, code?: 'network' | 'unknown') => {
      this.logger?.emit({ event: 'drive.picker.result', level: outcome === 'success' ? 'INFO' : outcome === 'cancelled' ? 'DEBUG' : 'WARN',
        operation: outcome === 'cancelled' ? 'picker.cancel' : outcome === 'success' ? 'picker.select' : 'picker.open', outcome,
        count, durationMs: Math.min(3_600_000, Date.now() - startedAt), ...(code ? { code } : {}), correlationId, generation, operationNumber });
    };
    try {
    const token = this.auth.tokenForRequest();
    if (!APP_ID || !API_KEY) throw new Error('Google Drive Picker is not configured for this deployment.');
    await loadGooglePicker();
    const picker = pickerApi();
    if (!picker) throw new Error('Google Picker is unavailable.');
    const view = new picker.DocsView(picker.ViewId.DOCS);
    view.setMimeTypes('text/plain,application/octet-stream');
    return new Promise((resolve, reject) => {
      try {
        const builder = new picker.PickerBuilder();
        builder.addView(view);
        builder.setDeveloperKey(API_KEY);
        builder.setAppId(APP_ID);
        builder.setOAuthToken(token);
        builder.setOrigin(window.location.origin);
        builder.enableFeature(picker.Feature.NAV_HIDDEN);
        builder.setCallback(data => {
          const action = data[picker.Response.ACTION];
          if (action === picker.Action.CANCEL) { finish('cancelled'); resolve(undefined); }
          else if (action === picker.Action.PICKED) {
            const item = (data[picker.Response.DOCUMENTS] as DrivePickerSelection[] | undefined)?.[0];
            finish(item ? 'success' : 'cancelled', item ? 1 : 0);
            resolve(item);
          }
        });
        builder.build().setVisible(true);
      } catch (error) { finish('failure', 0, 'unknown'); reject(error); }
    });
    } catch (error) { finish('failure', 0, 'network'); throw error; }
  }

  async pickFiles(logContext?: LogOperationContext): Promise<DrivePickerSelection[] | undefined> {
    const context = operationContext(logContext);
    const { correlationId, generation, operationNumber } = context;
    const startedAt = Date.now();
    this.logger?.emit({ event: 'drive.picker.result', level: 'INFO', operation: 'picker.open', outcome: 'started', ...context });
    const finish = (outcome: 'success' | 'cancelled' | 'failure', count = 0, code?: 'network' | 'unknown') => {
      this.logger?.emit({ event: 'drive.picker.result', level: outcome === 'success' ? 'INFO' : outcome === 'cancelled' ? 'DEBUG' : 'WARN',
        operation: outcome === 'cancelled' ? 'picker.cancel' : outcome === 'success' ? 'picker.select' : 'picker.open', outcome,
        count, durationMs: Math.min(3_600_000, Date.now() - startedAt), ...(code ? { code } : {}), correlationId, generation, operationNumber });
    };
    try {
    const token = this.auth.tokenForRequest();
    if (!APP_ID || !API_KEY) throw new Error('Google Drive Picker is not configured for this deployment.');
    await loadGooglePicker();
    const picker = pickerApi();
    if (!picker) throw new Error('Google Picker is unavailable.');
    const view = new picker.DocsView(picker.ViewId.DOCS);
    view.setIncludeFolders(false);
    view.setSelectFolderEnabled(false);
    view.setMimeTypes('text/plain,application/octet-stream');
    return new Promise((resolve, reject) => {
      try {
        const builder = new picker.PickerBuilder();
        builder.addView(view);
        builder.setDeveloperKey(API_KEY);
        builder.setAppId(APP_ID);
        builder.setOAuthToken(token);
        builder.setOrigin(window.location.origin);
        builder.enableFeature(picker.Feature.NAV_HIDDEN);
        builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
        builder.setCallback(data => {
          const action = data[picker.Response.ACTION];
          if (action === picker.Action.CANCEL) { finish('cancelled'); resolve(undefined); }
          else if (action === picker.Action.PICKED) {
            const items = data[picker.Response.DOCUMENTS] as DrivePickerSelection[] | undefined;
            finish(items?.length ? 'success' : 'cancelled', items?.length ?? 0);
            resolve(items ?? []);
          }
        });
        builder.build().setVisible(true);
      } catch (error) { finish('failure', 0, 'unknown'); reject(error); }
    });
    } catch (error) { finish('failure', 0, 'network'); throw error; }
  }
}

export function driveIdentity(fileId: string): DocumentIdentity { return { storage: 'drive', fileId }; }
export function isSupportedDriveFile(name: string): boolean { return isGuitarDslName(name); }
