import type { LogRecord } from '@guitardsl/logging';

const DATABASE_NAME = 'guitardsl-developer-logs';
const DATABASE_VERSION = 1;
const LOGS = 'logs';
const META = 'meta';
const GENERATION_KEY = 'clear-generation';

export interface DeveloperLogDatabaseState {
  generation: number;
  count: number;
  latestSequence: number;
  records: LogRecord[];
}

export type AppendResult = { kind: 'committed'; generation: number; latestSequence: number; count: number }
  | { kind: 'stale'; generation: number };

export interface DeveloperLogDatabase {
  load(limit: number): Promise<DeveloperLogDatabaseState>;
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
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new DOMException('Developer Log transaction failed', 'UnknownError'));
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
    async load(limit) {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readonly');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const [count, keys, meta, allRecords] = await Promise.all([
        requestResult(logStore.count()),
        requestResult(logStore.getAllKeys()),
        requestResult<{ key: string; value: number } | undefined>(transaction.objectStore(META).get(GENERATION_KEY)),
        requestResult<LogRecord[]>(logStore.getAll())
      ]);
      await done;
      const latestSequence = typeof keys.at(-1) === 'number' ? keys.at(-1) as number : 0;
      const records = allRecords.slice(-Math.max(0, limit)).map((record, index) => ({
        ...record,
        sequence: Number(keys[Math.max(0, keys.length - Math.max(0, limit)) + index]) || undefined
      }));
      return { generation: Number(meta?.value) || 0, count, latestSequence, records };
    },

    async append(generation, records) {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readwrite');
      const done = transactionDone(transaction);
      const logStore = transaction.objectStore(LOGS);
      const metaStore = transaction.objectStore(META);
      const meta = await requestResult<{ key: string; value: number } | undefined>(metaStore.get(GENERATION_KEY));
      const currentGeneration = Number(meta?.value) || 0;
      if (currentGeneration !== generation) {
        transaction.abort();
        await done.catch(() => undefined);
        return { kind: 'stale', generation: currentGeneration };
      }
      const sequenceRequests = records.map(record => requestResult<IDBValidKey>(logStore.add(record)));
      const countRequest = requestResult<number>(logStore.count());
      const [sequences, count] = await Promise.all([Promise.all(sequenceRequests), countRequest]);
      const latestSequence = Number(sequences.at(-1)) || 0;
      if (count > 10_000) {
        const keys = await requestResult<IDBValidKey[]>(logStore.getAllKeys());
        for (const key of keys.slice(0, count - 10_000)) logStore.delete(key);
      }
      await done;
      return { kind: 'committed', generation: currentGeneration, latestSequence, count: Math.min(count, 10_000) };
    },

    async clear() {
      const database = await open();
      const transaction = database.transaction([LOGS, META], 'readwrite');
      const done = transactionDone(transaction);
      const metaStore = transaction.objectStore(META);
      const meta = await requestResult<{ key: string; value: number } | undefined>(metaStore.get(GENERATION_KEY));
      const generation = (Number(meta?.value) || 0) + 1;
      transaction.objectStore(LOGS).clear();
      metaStore.put({ key: GENERATION_KEY, value: generation });
      await done;
      return generation;
    }
  };
}
