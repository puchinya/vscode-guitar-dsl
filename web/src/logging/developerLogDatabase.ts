import type { LogRecord } from '@guitardsl/logging';

const DATABASE_NAME = 'guitardsl-developer-logs';
const DATABASE_VERSION = 1;
const LOGS = 'logs';
const META = 'meta';
const GENERATION_KEY = 'clear-generation';

export interface DeveloperLogMetadata {
  generation: number;
  count: number;
  latestSequence: number;
}

export interface DeveloperLogDatabaseState extends DeveloperLogMetadata {
  records: LogRecord[];
}

export type AppendResult = { kind: 'committed'; generation: number; latestSequence: number; count: number; sequences: number[] }
  | { kind: 'stale'; generation: number };

export interface DeveloperLogDatabase {
  metadata(): Promise<DeveloperLogMetadata>;
  load(limit: number): Promise<DeveloperLogDatabaseState>;
  loadAfter(sequence: number, limit: number): Promise<DeveloperLogDatabaseState>;
  append(generation: number, records: readonly LogRecord[]): Promise<AppendResult>;
  clear(): Promise<number>;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new DOMException('Developer Log storage request failed', 'UnknownError'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  const completion = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new DOMException('Developer Log transaction failed', 'UnknownError'));
  });
  // Attach a rejection handler immediately. Request failures can otherwise bypass
  // the later `await completion` and leave this transaction rejection unhandled.
  void completion.catch(() => undefined);
  return completion;
}

async function settleRequests<T>(completion: Promise<void>, requests: readonly Promise<T>[]): Promise<T[]> {
  try {
    const values = await Promise.all(requests);
    await completion;
    return values;
  } catch (error) {
    await completion.catch(() => undefined);
    throw error;
  }
}

function cursorRows(
  store: IDBObjectStore, query: IDBValidKey | IDBKeyRange | null, direction: IDBCursorDirection, limit: number
): Promise<{ keys: IDBValidKey[]; records: LogRecord[] }> {
  return new Promise((resolve, reject) => {
    const keys: IDBValidKey[] = [];
    const records: LogRecord[] = [];
    const request = store.openCursor(query, direction);
    request.onerror = () => reject(request.error ?? new DOMException('Developer Log cursor failed', 'UnknownError'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || records.length >= limit) {
        if (direction === 'prev') { keys.reverse(); records.reverse(); }
        resolve({ keys, records });
        return;
      }
      keys.push(cursor.key);
      records.push(cursor.value as LogRecord);
      cursor.continue();
    };
  });
}

export function createDeveloperLogDatabase(factory: IDBFactory = indexedDB): DeveloperLogDatabase {
  let databasePromise: Promise<IDBDatabase> | undefined;

  const open = (): Promise<IDBDatabase> => {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(LOGS)) database.createObjectStore(LOGS, { autoIncrement: true });
          if (!database.objectStoreNames.contains(META)) database.createObjectStore(META, { keyPath: 'key' });
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => database.close();
          resolve(database);
        };
        request.onerror = () => {
          databasePromise = undefined;
          reject(request.error ?? new DOMException('Could not open Developer Log storage', 'UnknownError'));
        };
        request.onblocked = () => {
          databasePromise = undefined;
          reject(new DOMException('Developer Log database upgrade is blocked by another tab', 'InvalidStateError'));
        };
      });
    }
    return databasePromise;
  };

  return {
    async metadata() {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readonly');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const latestCursor = new Promise<IDBValidKey | undefined>((resolve, reject) => {
        const request = logStore.openCursor(null, 'prev');
        request.onerror = () => reject(request.error ?? new DOMException('Developer Log cursor failed', 'UnknownError'));
        request.onsuccess = () => resolve(request.result?.key);
      });
      const [[count, meta, latest]] = await settleRequests(done, [Promise.all([
        requestResult(logStore.count()),
        requestResult<{ key: string; value: number } | undefined>(transaction.objectStore(META).get(GENERATION_KEY)),
        latestCursor
      ] as const)]);
      return { generation: Number(meta?.value) || 0, count, latestSequence: typeof latest === 'number' ? latest : 0 };
    },

    async load(limit) {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readonly');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const [[count, meta, newest]] = await settleRequests(done, [Promise.all([
        requestResult(logStore.count()),
        requestResult<{ key: string; value: number } | undefined>(transaction.objectStore(META).get(GENERATION_KEY)),
        cursorRows(logStore, null, 'prev', Math.max(0, limit))
      ] as const)]);
      const records = newest.records.map((record, index) => ({ ...record, sequence: Number(newest.keys[index]) || undefined }));
      const latestSequence = typeof newest.keys.at(-1) === 'number' ? newest.keys.at(-1) as number : 0;
      return { generation: Number(meta?.value) || 0, count, latestSequence, records };
    },

    async loadAfter(sequence, limit) {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readonly');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const query = globalThis.IDBKeyRange.lowerBound(Math.max(0, sequence), true);
      const [[count, meta, changes]] = await settleRequests(done, [Promise.all([
        requestResult(logStore.count()),
        requestResult<{ key: string; value: number } | undefined>(transaction.objectStore(META).get(GENERATION_KEY)),
        cursorRows(logStore, query, 'next', Math.max(0, limit))
      ] as const)]);
      const records = changes.records.map((record, index) => ({ ...record, sequence: Number(changes.keys[index]) || undefined }));
      const latestSequence = typeof changes.keys.at(-1) === 'number' ? changes.keys.at(-1) as number : sequence;
      return { generation: Number(meta?.value) || 0, count, latestSequence, records };
    },

    async append(generation, records) {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readwrite');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const metaStore = transaction.objectStore(META);
      let meta: { key: string; value: number } | undefined;
      try { meta = await requestResult<{ key: string; value: number } | undefined>(metaStore.get(GENERATION_KEY)); }
      catch (error) { await done.catch(() => undefined); throw error; }
      const currentGeneration = Number(meta?.value) || 0;
      if (currentGeneration !== generation) {
        transaction.abort();
        await done.catch(() => undefined);
        return { kind: 'stale', generation: currentGeneration };
      }
      const sequenceRequests = records.map(record => requestResult<IDBValidKey>(logStore.add(record)));
      const countRequest = requestResult<number>(logStore.count());
      let sequenceResults: IDBValidKey[];
      let count: number;
      try {
        const results = await Promise.all([...sequenceRequests, countRequest]);
        sequenceResults = results.slice(0, sequenceRequests.length) as IDBValidKey[];
        count = results.at(-1) as number;
      } catch (error) { await done.catch(() => undefined); throw error; }
      const sequences = sequenceResults.map(Number);
      const latestSequence = Number(sequences.at(-1)) || 0;
      if (count > 10_000) {
        const keys = await requestResult<IDBValidKey[]>(logStore.getAllKeys());
        for (const key of keys.slice(0, count - 10_000)) logStore.delete(key);
      }
      await done;
      return { kind: 'committed', generation: currentGeneration, latestSequence, count: Math.min(count, 10_000), sequences };
    },

    async clear() {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readwrite');
      const done = transactionDone(transaction);
      const metaStore = transaction.objectStore(META);
      let meta: { key: string; value: number } | undefined;
      try { meta = await requestResult<{ key: string; value: number } | undefined>(metaStore.get(GENERATION_KEY)); }
      catch (error) { await done.catch(() => undefined); throw error; }
      const generation = (Number(meta?.value) || 0) + 1;
      transaction.objectStore(LOGS).clear();
      metaStore.put({ key: GENERATION_KEY, value: generation });
      await done;
      return generation;
    }
  };
}
