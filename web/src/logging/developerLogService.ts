import {
  createDeveloperLogger, LOG_CATEGORIES, LOG_LEVELS, type DeveloperLogger, type LogCategory, type LogLevel, type LogRecord
} from '@guitardsl/logging';
import { createDeveloperLogDatabase, type AppendResult, type DeveloperLogDatabase } from './developerLogDatabase';

export const LOG_QUEUE_LIMIT = 1_000;
export const LOG_RETENTION_LIMIT = 10_000;
const DISPLAY_LIMIT = 10_000;
const BATCH_LIMIT = 100;

interface QueuedRecord { generation?: number; record: LogRecord }
export interface DeveloperLogSnapshot {
  records: readonly LogRecord[];
  committedCount: number;
  queuedCount: number;
  droppedCount: number;
  persistenceAvailable: boolean;
  lastErrorCode?: 'storage-unavailable' | 'transaction-aborted' | 'generation-mismatch';
}

export interface DeveloperLogService {
  readonly logger: DeveloperLogger;
  snapshot(): Readonly<DeveloperLogSnapshot>;
  subscribe(callback: (snapshot: Readonly<DeveloperLogSnapshot>) => void): () => void;
  start(): Promise<void>;
  refresh(): Promise<void>;
  flush(timeoutMs?: number): Promise<boolean>;
  clear(): Promise<boolean>;
  exportAll(): Promise<readonly LogRecord[]>;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

const emptySnapshot: Readonly<DeveloperLogSnapshot> = Object.freeze({
  records: [], committedCount: 0, queuedCount: 0, droppedCount: 0, persistenceAvailable: true
});

export function createDeveloperLogService(database?: DeveloperLogDatabase): DeveloperLogService {
  const storage = database ?? (typeof indexedDB === 'undefined' ? undefined : createDeveloperLogDatabase());
  let state: Readonly<DeveloperLogSnapshot> = emptySnapshot;
  let generation = 0;
  let queue: QueuedRecord[] = [];
  let timer = 0;
  let generationRetryTimer = 0;
  let retryNotBefore = 0;
  let pumpPromise: Promise<void> | undefined;
  let started = false;
  let generationReady = false;
  let refreshGeneration = 0;
  let suspended = false;
  let disposed = false;
  let channel: BroadcastChannel | undefined;
  const listeners = new Set<(snapshot: Readonly<DeveloperLogSnapshot>) => void>();

  const publish = (patch: Partial<DeveloperLogSnapshot>): void => {
    state = Object.freeze({ ...state, ...patch, records: patch.records ? [...patch.records] : state.records });
    for (const listener of listeners) {
      try { listener(state); } catch { /* A view subscriber cannot interrupt log collection. */ }
    }
  };

  const announce = (sequence: number, cleared = false): void => {
    try { channel?.postMessage({ type: cleared ? 'clear' : 'changed', generation, sequence }); } catch { /* Cross-tab refresh is best effort. */ }
  };

  const refresh = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    try {
      const loaded = await storage.load(DISPLAY_LIMIT);
      if (requestGeneration !== refreshGeneration || disposed) return;
      generation = loaded.generation;
      generationReady = true;
      queue = queue.map(item => item.generation === undefined ? { ...item, generation } : item);
      publish({ records: loaded.records, committedCount: loaded.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      generationReady = false;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      retryNotBefore = Date.now() + 5_000;
      if (started && !suspended && !generationRetryTimer) {
        generationRetryTimer = globalThis.setTimeout(() => {
          generationRetryTimer = 0;
          void refresh().then(() => schedule());
        }, 5_000);
      }
    }
  };

  const updateQueueView = (): void => publish({ queuedCount: queue.length });
  const schedule = (immediate = false): void => {
    if (disposed || suspended || !queue.length || timer || pumpPromise || !started || !generationReady) return;
    const delay = Math.max(immediate ? 0 : 100, retryNotBefore - Date.now());
    timer = globalThis.setTimeout(() => {
      timer = 0;
      void pump();
    }, delay);
  };

  const pump = (): Promise<void> => {
    if (pumpPromise) return pumpPromise;
    if (!queue.length || suspended || disposed || !started || !generationReady) return Promise.resolve();
    if (!storage) {
      const dropped = queue.length;
      queue = [];
      publish({ queuedCount: 0, droppedCount: state.droppedCount + dropped, persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      return Promise.resolve();
    }
    const batch = queue.splice(0, BATCH_LIMIT);
    updateQueueView();
    const batchGeneration = batch[0]?.generation ?? generation;
    pumpPromise = (async () => {
      try {
        const result: AppendResult = await storage.append(batchGeneration, batch.map(item => item.record));
        if (result.kind === 'stale') {
          generation = result.generation;
          publish({ droppedCount: state.droppedCount + batch.length, lastErrorCode: 'generation-mismatch' });
          await refresh();
          publish({ lastErrorCode: 'generation-mismatch' });
        } else {
          generation = result.generation;
          retryNotBefore = 0;
          publish({ committedCount: result.count, persistenceAvailable: true, lastErrorCode: undefined });
          announce(result.latestSequence);
          await refresh();
        }
      } catch {
        retryNotBefore = Date.now() + 5_000;
        publish({ droppedCount: state.droppedCount + batch.length, persistenceAvailable: false, lastErrorCode: 'transaction-aborted' });
      } finally {
        pumpPromise = undefined;
        updateQueueView();
        if (queue.length && !suspended && !disposed) schedule();
      }
    })();
    return pumpPromise;
  };

  const logger = createDeveloperLogger(record => {
    if (disposed) return;
    if (queue.length >= LOG_QUEUE_LIMIT) {
      queue.shift();
      publish({ droppedCount: state.droppedCount + 1 });
    }
    queue.push({ generation: generationReady ? generation : undefined, record });
    updateQueueView();
    schedule(record.level === 'ERROR');
  });

  const service: DeveloperLogService = {
    logger,
    snapshot: () => state,
    subscribe(callback) {
      listeners.add(callback);
      callback(state);
      return () => listeners.delete(callback);
    },
    async start() {
      if (started || disposed) return;
      started = true;
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          channel = new BroadcastChannel('guitardsl-developer-logs-v1');
          channel.onmessage = event => {
            const message = event.data as { type?: string; generation?: number; sequence?: number } | undefined;
            if (message?.type === 'changed' || message?.type === 'clear') void refresh();
          };
        } catch { channel = undefined; }
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
      await refresh();
      if (!storage) generationReady = true;
      if (queue.length) schedule();
    },
    refresh,
    async flush(timeoutMs = 1_500) {
      if (disposed) return true;
      if (suspended) return false;
      if (!queue.length && !pumpPromise) return true;
      if (timer) { globalThis.clearTimeout(timer); timer = 0; }
      const flushWork = (async (): Promise<boolean> => {
        while (!disposed && !suspended && (queue.length > 0 || pumpPromise)) {
          if (!generationReady) return false;
          if (pumpPromise) await pumpPromise;
          else {
            const queuedBefore = queue.length;
            await pump();
            if (queue.length === queuedBefore && !pumpPromise) return false;
          }
          if (!state.persistenceAvailable) return false;
        }
        return true;
      })();
      let timeout = 0;
      const timedOut = new Promise<boolean>(resolve => {
        timeout = globalThis.setTimeout(() => resolve(false), Math.max(0, timeoutMs));
      });
      const result = await Promise.race([flushWork.catch(() => false), timedOut]);
      globalThis.clearTimeout(timeout);
      return result;
    },
    async clear() {
      if (!storage || disposed) return false;
      refreshGeneration += 1;
      queue = [];
      if (timer) { globalThis.clearTimeout(timer); timer = 0; }
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      updateQueueView();
      try {
        generation = await storage.clear();
        generationReady = true;
        publish({ records: [], committedCount: 0, persistenceAvailable: true, lastErrorCode: undefined });
        announce(0, true);
        return true;
      } catch {
        publish({ persistenceAvailable: false, lastErrorCode: 'transaction-aborted' });
        return false;
      }
    },
    async exportAll() {
      if (!storage) return [...state.records];
      const loaded = await storage.load(LOG_RETENTION_LIMIT);
      return loaded.records;
    },
    suspend() {
      suspended = true;
      if (timer) globalThis.clearTimeout(timer);
      timer = 0;
      if (generationRetryTimer) globalThis.clearTimeout(generationRetryTimer);
      generationRetryTimer = 0;
    },
    resume() {
      if (disposed) return;
      suspended = false;
      void refresh();
      if (queue.length) schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer) globalThis.clearTimeout(timer);
      timer = 0;
      if (generationRetryTimer) globalThis.clearTimeout(generationRetryTimer);
      generationRetryTimer = 0;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
      channel?.close();
      channel = undefined;
      listeners.clear();
      queue = [];
    }
  };

  function onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void refresh();
      if (queue.length) schedule();
    }
  }

  return service;
}

export const developerLogFilterOptions = { levels: LOG_LEVELS, categories: LOG_CATEGORIES } as const;
export type { LogCategory, LogLevel, LogRecord };
