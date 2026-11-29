import {
  createDeveloperLogger, LOG_CATEGORIES, LOG_LEVELS, type DeveloperLogger, type LogCategory, type LogLevel, type LogRecord
} from '@guitardsl/logging';
import { createDeveloperLogDatabase, type AppendResult, type DeveloperLogDatabase } from './developerLogDatabase';

export const LOG_QUEUE_LIMIT = 1_000;
export const LOG_RETENTION_LIMIT = 10_000;
const DISPLAY_LIMIT = 10_000;
const BATCH_LIMIT = 100;
const CHANGE_DEBOUNCE_MS = 40;
const STORAGE_TIMEOUT_MS = 5_000;

interface QueuedRecord { generation?: number; bufferEpoch: number; record: LogRecord }
export interface DeveloperLogServiceOptions {
  storageTimeoutMs?: number;
  retryDelayMs?: number;
}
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
  setVisible(visible: boolean): void;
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

function withStorageTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout = 0;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = globalThis.setTimeout(() => reject(new DOMException('Developer Log storage timed out', 'TimeoutError')), timeoutMs);
  });
  return Promise.race([operation, deadline]).finally(() => globalThis.clearTimeout(timeout));
}

export function createDeveloperLogService(database?: DeveloperLogDatabase, options: DeveloperLogServiceOptions = {}): DeveloperLogService {
  const storage = database ?? (typeof indexedDB === 'undefined' ? undefined : createDeveloperLogDatabase());
  const storageTimeoutMs = Math.max(1, options.storageTimeoutMs ?? STORAGE_TIMEOUT_MS);
  const retryDelayMs = Math.max(1, options.retryDelayMs ?? 5_000);
  let state: Readonly<DeveloperLogSnapshot> = emptySnapshot;
  let generation = 0;
  let latestSequence = 0;
  let loadedSequence = 0;
  let bufferEpoch = 0;
  let recordsLoaded = false;
  let visible = false;
  let queue: QueuedRecord[] = [];
  let timer = 0;
  let changeTimer = 0;
  let generationRetryTimer = 0;
  let retryNotBefore = 0;
  let pumpPromise: Promise<void> | undefined;
  let started = false;
  let generationReady = false;
  let clearing = false;
  let clearPromise: Promise<boolean> | undefined;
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

  const updateQueueView = (): void => publish({ queuedCount: queue.length });
  const announce = (sequence: number, cleared = false): void => {
    try { channel?.postMessage({ type: cleared ? 'clear' : 'changed', generation, sequence }); } catch { /* Cross-tab refresh is best effort. */ }
  };

  const bindBufferedRecords = (epoch: number, nextGeneration: number): void => {
    queue = queue.map(item => item.generation === undefined && item.bufferEpoch === epoch
      ? { ...item, generation: nextGeneration } : item);
  };

  const discardBeforeGeneration = (nextGeneration: number): number => {
    const retained = queue.filter(item => item.generation !== undefined && item.generation >= nextGeneration);
    const dropped = queue.length - retained.length;
    queue = retained;
    if (dropped) publish({ droppedCount: state.droppedCount + dropped });
    return dropped;
  };

  const adoptGeneration = (nextGeneration: number, count = 0, sequence = 0): boolean => {
    if (nextGeneration < generation) return false;
    if (nextGeneration === generation) {
      latestSequence = Math.max(latestSequence, sequence);
      publish({ committedCount: count, persistenceAvailable: true, lastErrorCode: undefined });
      return false;
    }
    bufferEpoch += 1;
    generation = nextGeneration;
    latestSequence = sequence;
    loadedSequence = 0;
    generationReady = true;
    recordsLoaded = false;
    discardBeforeGeneration(nextGeneration);
    publish({ records: [], committedCount: count, persistenceAvailable: true, lastErrorCode: undefined, queuedCount: queue.length });
    return true;
  };

  const loadContents = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    const requestEpoch = bufferEpoch;
    try {
      const loaded = await withStorageTimeout(storage.load(DISPLAY_LIMIT), storageTimeoutMs);
      if (requestGeneration !== refreshGeneration || disposed || loaded.generation < generation) return;
      const changed = adoptGeneration(loaded.generation, loaded.count, loaded.latestSequence);
      if (loaded.generation !== generation) return;
      if (requestEpoch === bufferEpoch) bindBufferedRecords(requestEpoch, loaded.generation);
      generationReady = true;
      generation = loaded.generation;
      latestSequence = loaded.latestSequence;
      loadedSequence = loaded.latestSequence;
      recordsLoaded = true;
      publish({ records: loaded.records, committedCount: loaded.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      if (changed && queue.length) schedule();
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      refreshGeneration += 1;
      generationReady = false;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      scheduleGenerationRetry();
    }
  };

  const loadMetadata = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    const requestEpoch = bufferEpoch;
    try {
      const metadata = await withStorageTimeout(storage.metadata(), storageTimeoutMs);
      if (requestGeneration !== refreshGeneration || disposed || metadata.generation < generation) return;
      const changed = adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence);
      generation = metadata.generation;
      latestSequence = metadata.latestSequence;
      if (requestEpoch === bufferEpoch) bindBufferedRecords(requestEpoch, metadata.generation);
      generationReady = true;
      publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      if (visible && (changed || !recordsLoaded)) await loadContents();
      else if (queue.length) schedule();
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      // Invalidate a timed-out request so a late success cannot overwrite a newer
      // Clear or retry result. The bounded queue is retained for recovery.
      refreshGeneration += 1;
      generationReady = false;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      scheduleGenerationRetry();
    }
  };

  const refresh = async (): Promise<void> => {
    if (!storage || disposed) return;
    if (visible) await loadContents();
    else await loadMetadata();
  };

  function scheduleGenerationRetry(): void {
    retryNotBefore = Date.now() + retryDelayMs;
    if (started && !suspended && !generationRetryTimer) {
      generationRetryTimer = globalThis.setTimeout(() => {
        generationRetryTimer = 0;
        void refresh().then(() => schedule());
      }, retryDelayMs);
    }
  }

  const schedule = (immediate = false): void => {
    if (disposed || suspended || clearing || !queue.length || queue.some(item => item.generation === undefined)
      || timer || pumpPromise || !started || !generationReady) return;
    const delay = Math.max(immediate ? 0 : 100, retryNotBefore - Date.now());
    timer = globalThis.setTimeout(() => {
      timer = 0;
      void pump();
    }, delay);
  };

  const refreshChanges = async (): Promise<void> => {
    if (!storage || disposed || !visible || !recordsLoaded) return;
    const requestGeneration = ++refreshGeneration;
    try {
      const changes = await withStorageTimeout(storage.loadAfter(loadedSequence, DISPLAY_LIMIT), storageTimeoutMs);
      if (requestGeneration !== refreshGeneration || disposed || changes.generation < generation) return;
      if (changes.generation > generation) {
        adoptGeneration(changes.generation, changes.count, changes.latestSequence);
        if (visible) await loadContents();
        return;
      }
      latestSequence = Math.max(latestSequence, changes.latestSequence);
      const missing = changes.latestSequence - loadedSequence > changes.records.length;
      if (missing) { await loadContents(); return; }
      if (changes.records.length) {
        const additions = changes.records.filter(record => (record.sequence ?? 0) > loadedSequence);
        const records = [...state.records, ...additions].slice(-DISPLAY_LIMIT);
        loadedSequence = additions.at(-1)?.sequence ?? loadedSequence;
        publish({ records, committedCount: changes.count, persistenceAvailable: true, lastErrorCode: undefined });
      } else {
        publish({ committedCount: changes.count, persistenceAvailable: true, lastErrorCode: undefined });
      }
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      refreshGeneration += 1;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      scheduleGenerationRetry();
    }
  };

  const scheduleChangeRefresh = (): void => {
    if (changeTimer || disposed) return;
    changeTimer = globalThis.setTimeout(() => {
      changeTimer = 0;
      if (visible && !recordsLoaded) void loadContents();
      else if (visible) void refreshChanges();
      else void loadMetadata();
    }, CHANGE_DEBOUNCE_MS);
  };

  const pump = (): Promise<void> => {
    if (pumpPromise) return pumpPromise;
    if (!queue.length || suspended || disposed || clearing || !started || !generationReady) return Promise.resolve();
    if (!storage) {
      const dropped = queue.length;
      queue = [];
      publish({ queuedCount: 0, droppedCount: state.droppedCount + dropped, persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      return Promise.resolve();
    }
    const batchGeneration = queue[0].generation;
    if (batchGeneration === undefined) return Promise.resolve();
    const batch: QueuedRecord[] = [];
    const retained: QueuedRecord[] = [];
    for (const item of queue) {
      if (item.generation === batchGeneration && batch.length < BATCH_LIMIT) batch.push(item);
      else retained.push(item);
    }
    queue = retained;
    updateQueueView();
    pumpPromise = (async () => {
      try {
        const result: AppendResult = await storage.append(batchGeneration, batch.map(item => item.record));
        if (result.kind === 'stale') {
          const changed = adoptGeneration(result.generation, state.committedCount, latestSequence);
          publish({ droppedCount: state.droppedCount + batch.length, lastErrorCode: 'generation-mismatch' });
          if (changed && visible) await loadContents();
        } else if (result.generation < generation) {
          // A Clear notification may arrive before an earlier append resolves.
          // The clear wins; never let its old completion repopulate the pane.
          publish({ droppedCount: state.droppedCount + batch.length, lastErrorCode: 'generation-mismatch' });
        } else {
          generation = result.generation;
          retryNotBefore = 0;
          const firstSequence = result.sequences[0];
          const contiguous = firstSequence === loadedSequence + 1;
          latestSequence = Math.max(latestSequence, result.latestSequence);
          publish({ committedCount: result.count, persistenceAvailable: true, lastErrorCode: undefined });
          if (visible && recordsLoaded && contiguous) {
            const appended = batch.map((item, index) => ({ ...item.record, sequence: result.sequences[index] }));
            loadedSequence = result.latestSequence;
            publish({ records: [...state.records, ...appended].slice(-DISPLAY_LIMIT) });
          } else if (visible && recordsLoaded) {
            await refreshChanges();
          }
          if (result.generation === generation) announce(result.latestSequence);
        }
      } catch {
        retryNotBefore = Date.now() + retryDelayMs;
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
    queue.push(generationReady && !clearing
      ? { generation, bufferEpoch, record }
      : { bufferEpoch, record });
    updateQueueView();
    schedule(record.level === 'ERROR');
  });

  const performClear = async (): Promise<boolean> => {
    if (!storage || disposed) return false;
    refreshGeneration += 1;
    const queuedBeforeClear = queue;
    queue = [];
    const clearEpoch = ++bufferEpoch;
    const generationBeforeClear = generation;
    if (timer) { globalThis.clearTimeout(timer); timer = 0; }
    if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
    clearing = true;
    generationReady = false;
    updateQueueView();

    const finishCommittedClear = (committedGeneration: number, countDropped: number): void => {
      bindBufferedRecords(clearEpoch, committedGeneration);
      if (committedGeneration > generation) adoptGeneration(committedGeneration, 0, 0);
      else {
        latestSequence = 0;
        loadedSequence = 0;
        recordsLoaded = false;
      }
      generation = Math.max(generation, committedGeneration);
      generationReady = true;
      latestSequence = 0;
      loadedSequence = 0;
      recordsLoaded = visible;
      const retained = queue.filter(item => item.generation === generation);
      const droppedAfterClear = queue.length - retained.length;
      queue = retained;
      publish({ records: [], committedCount: 0, queuedCount: queue.length,
        droppedCount: state.droppedCount + countDropped + droppedAfterClear,
        persistenceAvailable: true, lastErrorCode: undefined });
      announce(0, true);
    };

    try {
      const clearedGeneration = await withStorageTimeout(storage.clear(), storageTimeoutMs);
      if (clearedGeneration <= generationBeforeClear && generation <= generationBeforeClear) {
        throw new DOMException('Clear did not advance the committed generation', 'UnknownError');
      }
      finishCommittedClear(Math.max(generation, clearedGeneration), queuedBeforeClear.length);
      return true;
    } catch {
      try {
        const metadata = await withStorageTimeout(storage.metadata(), storageTimeoutMs);
        if (metadata.generation > generationBeforeClear) {
          finishCommittedClear(metadata.generation, queuedBeforeClear.length);
          if (visible) await loadContents();
          else publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: undefined });
          return true;
        }
        if (metadata.generation === generationBeforeClear && bufferEpoch === clearEpoch) {
          generation = metadata.generation;
          generationReady = true;
          bindBufferedRecords(clearEpoch, metadata.generation);
          const restorable = queuedBeforeClear.filter(item => item.generation === metadata.generation);
          const dropped = queuedBeforeClear.length - restorable.length;
          queue = [...restorable, ...queue];
          latestSequence = Math.max(latestSequence, metadata.latestSequence);
          if (visible) await loadContents();
          else publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
          publish({ droppedCount: state.droppedCount + dropped, persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
          updateQueueView();
          return false;
        }

        if (metadata.generation > generation) adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence);
        generationReady = metadata.generation >= generation;
        if (visible && generationReady) await loadContents();
        else if (generationReady) publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
        const dropped = queuedBeforeClear.length + queue.filter(item => item.generation === undefined).length;
        queue = queue.filter(item => item.generation !== undefined && item.generation >= generation);
        publish({ droppedCount: state.droppedCount + dropped, queuedCount: queue.length,
          persistenceAvailable: generationReady, lastErrorCode: 'transaction-aborted' });
        return false;
      } catch {
        const dropped = queuedBeforeClear.length;
        queue = queue.filter(item => item.generation === undefined && item.bufferEpoch === clearEpoch);
        generationReady = false;
        recordsLoaded = false;
        loadedSequence = 0;
        publish({ records: [], droppedCount: state.droppedCount + dropped,
          persistenceAvailable: false, lastErrorCode: 'transaction-aborted' });
        scheduleGenerationRetry();
        return false;
      }
    } finally {
      clearing = false;
      updateQueueView();
      if (queue.length) schedule();
    }
  };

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
            if (!message || !Number.isInteger(message.generation)) return;
            if (message.generation! > generation) {
              refreshGeneration += 1;
              adoptGeneration(message.generation!, message.type === 'clear' ? 0 : state.committedCount,
                message.type === 'clear' ? 0 : (message.sequence ?? 0));
            } else if (message.type === 'clear' && message.generation === generation) {
              recordsLoaded = false;
              loadedSequence = 0;
              latestSequence = 0;
              publish({ records: [] });
            } else if (message.type === 'changed' && message.generation === generation) {
              latestSequence = Math.max(latestSequence, message.sequence ?? 0);
            }
            if (message.type === 'changed' || message.type === 'clear') scheduleChangeRefresh();
          };
        } catch { channel = undefined; }
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
      if (!storage) {
        generationReady = true;
        bindBufferedRecords(bufferEpoch, generation);
      }
      else await refresh();
      if (queue.length) schedule();
    },
    setVisible(nextVisible) {
      if (disposed || visible === nextVisible) return;
      visible = nextVisible;
      if (visible) void loadContents();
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
    clear() {
      if (clearPromise) return clearPromise;
      const current = Promise.resolve().then(performClear);
      clearPromise = current;
      void current.finally(() => { if (clearPromise === current) clearPromise = undefined; }).catch(() => undefined);
      return current;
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
      if (changeTimer) globalThis.clearTimeout(changeTimer);
      changeTimer = 0;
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
      if (changeTimer) globalThis.clearTimeout(changeTimer);
      changeTimer = 0;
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
