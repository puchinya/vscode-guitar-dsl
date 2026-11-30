import { documentIdentityKey, type DocumentIdentity, type DocumentSnapshot, type StorageKind } from '@guitardsl/document';
import { createCorrelationId, type LogOperationContext, type SafeErrorCode } from '@guitardsl/logging';
import { getWorkspaceLogger } from '../logging/workspaceLogger';

const DATABASE_NAME = 'guitardsl-workspace';
const DATABASE_VERSION = 1;
const DOCUMENTS = 'documents';
const DRAFTS = 'drafts';
const SETTINGS = 'settings';
const SESSIONS = 'sessions';

export interface StoredDocument {
  identity: DocumentIdentity;
  /** Stable Drive permission ID; never an access token or email address. */
  accountId?: string;
  name: string;
  source: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  driveVersion?: string;
  driveModifiedTime?: string;
  driveRevisionId?: string;
  driveEtag?: string;
  driveFolderId?: string;
  pendingDriveFileId?: string;
  pendingDriveFolderId?: string;
}

export interface PersistenceBase { revision: number; source: string }
export interface PersistedDraftBaseline extends PersistenceBase { kind: 'saved' | 'draft' }
interface DraftRecord extends DocumentSnapshot { key: string; updatedAt: number }
interface KeyValueRecord<T = unknown> { key: string; value: T }

function identityKey(identity: DocumentIdentity, accountId?: string): string {
  return documentIdentityKey(identity, accountId);
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new DOMException('IndexedDB request failed', 'UnknownError'));
  });
}

let storageOperationNumber = 0;

function transactionDone(
  transaction: IDBTransaction,
  operation: 'storage.read' | 'storage.write' | 'storage.clear' = transaction.mode === 'readonly' ? 'storage.read' : 'storage.write',
  logContext?: LogOperationContext
): Promise<void> {
  const completion = new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      const error = transaction.error;
      // Explicit aborts are used for optimistic-concurrency rejection and stale
      // operation guards. They are expected control flow, not storage failures.
      if (error && error.name !== 'AbortError') {
        const code: SafeErrorCode = error.name === 'QuotaExceededError' ? 'quota'
          : error.name === 'NotSupportedError' || error.name === 'InvalidStateError' ? 'storage-unavailable'
            : 'transaction-aborted';
        try {
          getWorkspaceLogger().emit({ event: 'storage.failure', level: 'WARN', operation, outcome: 'failure', code,
            ...(logContext ? logContext : { correlationId: createCorrelationId(), operationNumber: ++storageOperationNumber }) });
        } catch { /* Logging must not interfere with storage failure handling. */ }
      }
      reject(error ?? new DOMException('IndexedDB transaction failed', 'UnknownError'));
    };
    transaction.oncomplete = () => { settled = true; resolve(); };
    transaction.onabort = fail;
    transaction.onerror = fail;
  });
  // Request promises may reject before their callers await this completion promise.
  // Attach a handler now so an IndexedDB abort cannot become unhandled.
  void completion.catch(() => undefined);
  return completion;
}

let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!('indexedDB' in globalThis)) return Promise.reject(new DOMException('IndexedDB is unavailable', 'NotSupportedError'));
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOCUMENTS)) {
          const documents = db.createObjectStore(DOCUMENTS, { keyPath: 'key' });
          documents.createIndex('storage', 'identity.storage');
          documents.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(SESSIONS)) db.createObjectStore(SESSIONS, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => {
        databasePromise = undefined;
        reject(request.error ?? new DOMException('Could not open local storage', 'UnknownError'));
      };
      request.onblocked = () => {
        databasePromise = undefined;
        reject(new DOMException('Local storage upgrade is blocked by another tab', 'InvalidStateError'));
      };
    });
  }
  return databasePromise;
}

function record(document: StoredDocument): StoredDocument & { key: string } {
  return { ...document, key: identityKey(document.identity, document.accountId) };
}

function normalizedLocalName(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

export const indexedDb = {
  async listDocuments(storage: StorageKind, accountId?: string): Promise<StoredDocument[]> {
    const db = await openDatabase();
    const tx = db.transaction(DOCUMENTS, 'readonly');
    const done = transactionDone(tx);
    const rows = await idbRequest<(StoredDocument & { key: string })[]>(tx.objectStore(DOCUMENTS).index('storage').getAll(storage));
    await done;
    return rows.filter(row => storage !== 'drive' || row.accountId === accountId)
      .sort((a, b) => b.updatedAt - a.updatedAt).map(({ key: _key, ...row }) => row);
  },

  async getDocument(identity: DocumentIdentity, accountId?: string): Promise<StoredDocument | undefined> {
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readonly');
    const done = transactionDone(tx);
    const key = identityKey(identity, accountId);
    const [saved, draft] = await Promise.all([
      idbRequest<StoredDocument & { key: string } | undefined>(tx.objectStore(DOCUMENTS).get(key)),
      idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key))
    ]);
    await done;
    if (!saved) return undefined;
    const { key: _key, ...base } = saved;
    return draft && draft.revision >= base.revision
      ? { ...base, source: draft.source, revision: draft.revision, updatedAt: Math.max(base.updatedAt, draft.updatedAt) }
      : base;
  },

  async getSavedDocument(identity: DocumentIdentity, accountId?: string, logContext?: LogOperationContext): Promise<StoredDocument | undefined> {
    const db = await openDatabase();
    const tx = db.transaction(DOCUMENTS, 'readonly');
    const done = transactionDone(tx, 'storage.read', logContext);
    const row = await idbRequest<StoredDocument & { key: string } | undefined>(tx.objectStore(DOCUMENTS).get(identityKey(identity, accountId)));
    await done;
    if (!row) return undefined;
    const { key: _key, ...document } = row;
    return document;
  },

  async getDraft(identity: DocumentIdentity, accountId?: string, logContext?: LogOperationContext): Promise<DocumentSnapshot | undefined> {
    const db = await openDatabase();
    const tx = db.transaction(DRAFTS, 'readonly');
    const done = transactionDone(tx, 'storage.read', logContext);
    const draft = await idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(identityKey(identity, accountId)));
    await done;
    if (!draft) return undefined;
    const { key: _key, updatedAt: _updatedAt, ...snapshot } = draft;
    return snapshot;
  },

  async getDraftBaseline(identity: DocumentIdentity, accountId?: string): Promise<PersistedDraftBaseline | undefined> {
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readonly');
    const done = transactionDone(tx);
    const key = identityKey(identity, accountId);
    const [saved, draft] = await Promise.all([
      idbRequest<StoredDocument & { key: string } | undefined>(tx.objectStore(DOCUMENTS).get(key)),
      idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key))
    ]);
    await done;
    if (!saved) return undefined;
    const useDraft = Boolean(draft && draft.revision >= saved.revision);
    const current = useDraft ? draft! : saved;
    return { revision: current.revision, source: current.source, kind: useDraft ? 'draft' : 'saved' };
  },

  async createLocal(name: string, source: string): Promise<StoredDocument> {
    const now = Date.now();
    const document: StoredDocument = {
      identity: { storage: 'local', fileId: crypto.randomUUID() },
      name: name.trim() || 'Untitled.guitardsl', source, revision: 0, createdAt: now, updatedAt: now
    };
    const db = await openDatabase();
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(DOCUMENTS).add(record(document));
    await done;
    return document;
  },

  async saveDraft(snapshot: DocumentSnapshot, accountId?: string, expected?: PersistenceBase, logContext?: LogOperationContext): Promise<boolean> {
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    const key = identityKey(snapshot.identity, accountId);
    const store = tx.objectStore(DOCUMENTS);
    const row = await idbRequest<StoredDocument & { key: string } | undefined>(store.get(key));
    if (!row) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    const existingDraft = await idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key));
    // CAS against the latest committed document OR draft, not merely its edit revision.
    // Separate browser tabs can independently reach the same (or a larger) edit revision.
    const current = existingDraft && existingDraft.revision >= row.revision ? existingDraft : row;
    if (expected && (current.revision !== expected.revision || current.source !== expected.source)
      || snapshot.revision < current.revision
      || snapshot.revision === current.revision && snapshot.source !== current.source) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    tx.objectStore(DRAFTS).put({ ...snapshot, key, updatedAt: Date.now() } satisfies DraftRecord);
    await done;
    return true;
  },

  async commitLocal(snapshot: DocumentSnapshot, name?: string, expected?: PersistenceBase, logContext?: LogOperationContext): Promise<StoredDocument | undefined> {
    if (snapshot.identity.storage !== 'local') return undefined;
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    const key = identityKey(snapshot.identity);
    const store = tx.objectStore(DOCUMENTS);
    const saved = await idbRequest<StoredDocument & { key: string } | undefined>(store.get(key));
    const draft = await idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key));
    const current = draft && saved && draft.revision >= saved.revision ? draft : saved;
    if (!saved || !current || expected && (current.revision !== expected.revision || current.source !== expected.source)
      || snapshot.revision < current.revision
      || snapshot.revision === current.revision && snapshot.source !== current.source) {
      tx.abort();
      await done.catch(() => undefined);
      return undefined;
    }
    const updated: StoredDocument = {
      ...saved, name: name?.trim() || saved.name, source: snapshot.source,
      revision: snapshot.revision, updatedAt: Date.now()
    };
    store.put(record(updated));
    tx.objectStore(DRAFTS).delete(key);
    await done;
    return updated;
  },

  async upsertDriveDocument(document: StoredDocument, shouldContinue: () => boolean = () => true, logContext?: LogOperationContext): Promise<boolean> {
    if (document.identity.storage !== 'drive') throw new TypeError('Drive documents must use Drive identity');
    if (!shouldContinue()) return false;
    const db = await openDatabase();
    if (!shouldContinue()) return false;
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    await idbRequest<StoredDocument & { key: string } | undefined>(
      tx.objectStore(DOCUMENTS).get(identityKey(document.identity, document.accountId))
    );
    if (!shouldContinue()) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    tx.objectStore(DOCUMENTS).put(record(document));
    await done;
    return shouldContinue();
  },

  async updateDriveDocumentMetadata(
    identity: DocumentIdentity, accountId: string,
    metadata: Pick<StoredDocument, 'name' | 'driveVersion' | 'driveModifiedTime' | 'driveRevisionId' | 'driveFolderId'>
  ): Promise<boolean> {
    if (identity.storage !== 'drive') throw new TypeError('Drive metadata requires Drive identity');
    const db = await openDatabase();
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore(DOCUMENTS);
    const key = identityKey(identity, accountId);
    const current = await idbRequest<StoredDocument & { key: string } | undefined>(store.get(key));
    if (!current) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    store.put({ ...current, ...metadata, driveEtag: undefined, updatedAt: Date.now() });
    await done;
    return true;
  },

  async completeLocalMove(snapshot: DocumentSnapshot, expectedName: string, remote: StoredDocument, logContext?: LogOperationContext): Promise<boolean> {
    if (snapshot.identity.storage !== 'local' || remote.identity.storage !== 'drive') {
      throw new TypeError('A local document and verified Drive document are required');
    }
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    const localKey = identityKey(snapshot.identity);
    const documents = tx.objectStore(DOCUMENTS);
    const local = await idbRequest<StoredDocument & { key: string } | undefined>(documents.get(localKey));
    const draft = await idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(localKey));
    if (!local || local.name !== expectedName || local.revision !== snapshot.revision || local.source !== snapshot.source
      || draft && (draft.revision !== snapshot.revision || draft.source !== snapshot.source)) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    documents.put(record(remote));
    documents.delete(localKey);
    tx.objectStore(DRAFTS).delete(localKey);
    await done;
    return true;
  },

  async commitDriveDocument(
    document: StoredDocument, snapshot: DocumentSnapshot, preserveNewerDraft = false,
    shouldCommit: () => boolean = () => true, logContext?: LogOperationContext
  ): Promise<boolean> {
    if (document.identity.storage !== 'drive' || snapshot.identity.storage !== 'drive'
      || !sameIdentity(document.identity, snapshot.identity)) throw new TypeError('Drive document identities do not match');
    if (!shouldCommit()) return false;
    const db = await openDatabase();
    if (!shouldCommit()) return false;
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    const key = identityKey(document.identity, document.accountId);
    const current = await idbRequest<StoredDocument & { key: string } | undefined>(tx.objectStore(DOCUMENTS).get(key));
    const draft = await idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key));
    if (!shouldCommit()) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    const newerDraft = !!draft && (draft.revision > snapshot.revision
      || draft.revision === snapshot.revision && draft.source !== snapshot.source);
    if ((newerDraft && !preserveNewerDraft) || current && current.revision > snapshot.revision) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    tx.objectStore(DOCUMENTS).put(record(document));
    if (!newerDraft) tx.objectStore(DRAFTS).delete(key);
    await done;
    return shouldCommit();
  },

  async deleteDocument(identity: DocumentIdentity, accountId?: string): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx);
    const key = identityKey(identity, accountId);
    tx.objectStore(DOCUMENTS).delete(key);
    tx.objectStore(DRAFTS).delete(key);
    await done;
  },

  async duplicateLocal(identity: DocumentIdentity, expected: PersistenceBase): Promise<StoredDocument | undefined> {
    if (identity.storage !== 'local') throw new TypeError('Only local documents can be duplicated here');
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx);
    const key = identityKey(identity);
    const documents = tx.objectStore(DOCUMENTS);
    const [saved, draft, localRows] = await Promise.all([
      idbRequest<StoredDocument & { key: string } | undefined>(documents.get(key)),
      idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key)),
      idbRequest<(StoredDocument & { key: string })[]>(documents.index('storage').getAll('local'))
    ]);
    if (!saved) {
      tx.abort();
      await done.catch(() => undefined);
      return undefined;
    }
    const currentSource = draft && draft.revision >= saved.revision ? draft.source : saved.source;
    const currentRevision = draft && draft.revision >= saved.revision ? draft.revision : saved.revision;
    if (currentRevision !== expected.revision || currentSource !== expected.source) {
      tx.abort();
      await done.catch(() => undefined);
      return undefined;
    }

    const originalName = saved.name;
    const extensionMatch = originalName.match(/(\.(?:guitardsl|gdsl))$/iu);
    const extension = extensionMatch?.[1] ?? '';
    const stem = extension ? originalName.slice(0, -extension.length) : originalName;
    const usedNames = new Set(localRows.map(row => normalizedLocalName(row.name)));
    let suffix = 1;
    let name = '';
    do { name = `${stem}(${suffix++})${extension}`; }
    while (usedNames.has(normalizedLocalName(name)));

    const now = Date.now();
    const duplicate: StoredDocument = {
      identity: { storage: 'local', fileId: crypto.randomUUID() },
      name, source: expected.source, revision: 0, createdAt: now, updatedAt: now
    };
    documents.add(record(duplicate));
    await done;
    return duplicate;
  },

  async getValue<T>(storeName: typeof SETTINGS | typeof SESSIONS, key: string): Promise<T | undefined> {
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const row = await idbRequest<KeyValueRecord<T> | undefined>(tx.objectStore(storeName).get(key));
    await done;
    return row?.value;
  },

  async setValue<T>(storeName: typeof SETTINGS | typeof SESSIONS, key: string, value: T): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(storeName).put({ key, value } satisfies KeyValueRecord<T>);
    await done;
  },

  async updateValue<T>(
    storeName: typeof SETTINGS | typeof SESSIONS, key: string,
    update: (current: T | undefined) => T | undefined
  ): Promise<T | undefined> {
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    const done = transactionDone(tx);
    try {
      const store = tx.objectStore(storeName);
      const current = await idbRequest<KeyValueRecord<T> | undefined>(store.get(key));
      const next = update(current?.value);
      if (next === undefined) store.delete(key);
      else store.put({ key, value: next } satisfies KeyValueRecord<T>);
      await done;
      return next;
    } catch (error) {
      try { tx.abort(); } catch { /* The transaction may already have completed. */ }
      await done.catch(() => undefined);
      throw error;
    }
  },

  async deleteValue(storeName: typeof SETTINGS | typeof SESSIONS, key: string): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(storeName, 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(storeName).delete(key);
    await done;
  },

  async renameLocal(identity: DocumentIdentity, name: string, expected?: PersistenceBase): Promise<boolean> {
    if (identity.storage !== 'local') throw new TypeError('Only local documents can be renamed here');
    const db = await openDatabase();
    const tx = db.transaction([DOCUMENTS, DRAFTS], 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore(DOCUMENTS);
    const key = identityKey(identity);
    const [row, draft] = await Promise.all([
      idbRequest<StoredDocument & { key: string } | undefined>(store.get(key)),
      idbRequest<DraftRecord | undefined>(tx.objectStore(DRAFTS).get(key))
    ]);
    if (!row) {
      tx.abort();
      await done.catch(() => undefined);
      throw new DOMException('Document was deleted', 'NotFoundError');
    }
    const currentSource = draft && draft.revision >= row.revision ? draft.source : row.source;
    const currentRevision = draft && draft.revision >= row.revision ? draft.revision : row.revision;
    if (expected && (currentRevision !== expected.revision || currentSource !== expected.source)) {
      tx.abort();
      await done.catch(() => undefined);
      return false;
    }
    store.put({ ...row, name: name.trim() || row.name, updatedAt: Date.now() });
    await done;
    return true;
  },

  async setPendingDriveFile(identity: DocumentIdentity, driveFileId: string, folderId: string, logContext?: LogOperationContext): Promise<void> {
    if (identity.storage !== 'local') throw new TypeError('Only local documents can be transferred');
    const db = await openDatabase();
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    const done = transactionDone(tx, 'storage.write', logContext);
    const store = tx.objectStore(DOCUMENTS);
    const key = identityKey(identity);
    const row = await idbRequest<StoredDocument & { key: string } | undefined>(store.get(key));
    if (!row) {
      tx.abort();
      await done.catch(() => undefined);
      throw new DOMException('Document was deleted', 'NotFoundError');
    }
    store.put({ ...row, pendingDriveFileId: driveFileId, pendingDriveFolderId: folderId });
    await done;
  }
};

export function keyForDocument(identity: DocumentIdentity): string {
  return identityKey(identity);
}

function sameIdentity(a: DocumentIdentity, b: DocumentIdentity): boolean {
  return a.storage === b.storage && a.fileId === b.fileId;
}
