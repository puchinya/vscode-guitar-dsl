import {
  createDeveloperLogger, LOG_CATEGORIES, LOG_LEVELS, type DeveloperLogger, type LogCategory, type LogLevel, type LogRecord
} from '@guitardsl/logging';
import { createDeveloperLogDatabase, type AppendResult, type DeveloperLogDatabase } from './developerLogDatabase';

export const LOG_QUEUE_LIMIT = 1_000;
export const LOG_RETENTION_LIMIT = 10_000;
const DISPLAY_LIMIT = 10_000;
const BATCH_LIMIT = 100;
const CHANGE_DEBOUNCE_MS = 40;

interface QueuedRecord { generation: number; record: LogRecord }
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

export function createDeveloperLogService(database?: DeveloperLogDatabase): DeveloperLogService {
  const storage = database ?? (typeof indexedDB === 'undefined' ? undefined : createDeveloperLogDatabase());
  let state: Readonly<DeveloperLogSnapshot> = emptySnapshot;
  let generation = 0;
  let latestSequence = 0;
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

  const discardBeforeGeneration = (nextGeneration: number): number => {
    const retained = queue.filter(item => item.generation >= nextGeneration);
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
    generation = nextGeneration;
    latestSequence = sequence;
    generationReady = true;
    recordsLoaded = false;
    discardBeforeGeneration(nextGeneration);
    publish({ records: [], committedCount: count, persistenceAvailable: true, lastErrorCode: undefined, queuedCount: queue.length });
    return true;
  };

  const loadContents = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    try {
      const loaded = await storage.load(DISPLAY_LIMIT);
      if (requestGeneration !== refreshGeneration || disposed || loaded.generation < generation) return;
      const changed = adoptGeneration(loaded.generation, loaded.count, loaded.latestSequence);
      if (loaded.generation !== generation) return;
      generationReady = true;
      generation = loaded.generation;
      latestSequence = loaded.latestSequence;
      recordsLoaded = true;
      publish({ records: loaded.records, committedCount: loaded.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      if (changed && queue.length) schedule();
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      generationReady = false;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      scheduleGenerationRetry();
    }
  };

  const loadMetadata = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    try {
      const metadata = await storage.metadata();
      if (requestGeneration !== refreshGeneration || disposed || metadata.generation < generation) return;
      const changed = adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence);
      generation = metadata.generation;
      latestSequence = metadata.latestSequence;
      generationReady = true;
      publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      if (visible && (changed || !recordsLoaded)) await loadContents();
      else if (queue.length) schedule();
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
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
    retryNotBefore = Date.now() + 5_000;
    if (started && !suspended && !generationRetryTimer) {
      generationRetryTimer = globalThis.setTimeout(() => {
        generationRetryTimer = 0;
        void refresh().then(() => schedule());
      }, 5_000);
    }
  }

  const schedule = (immediate = false): void => {
    if (disposed || suspended || clearing || !queue.length || timer || pumpPromise || !started || !generationReady) return;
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
      const changes = await storage.loadAfter(latestSequence, DISPLAY_LIMIT);
      if (requestGeneration !== refreshGeneration || disposed || changes.generation < generation) return;
      if (changes.generation > generation) {
        adoptGeneration(changes.generation, changes.count, changes.latestSequence);
        if (visible) await loadContents();
        return;
      }
      const missing = changes.latestSequence - latestSequence > changes.records.length;
      if (missing) { await loadContents(); return; }
      if (changes.records.length) {
        const records = [...state.records, ...changes.records].slice(-DISPLAY_LIMIT);
        latestSequence = changes.latestSequence;
        publish({ records, committedCount: changes.count, persistenceAvailable: true, lastErrorCode: undefined });
      } else {
        latestSequence = changes.latestSequence;
        publish({ committedCount: changes.count, persistenceAvailable: true, lastErrorCode: undefined });
      }
    } catch {
      if (requestGeneration !== refreshGeneration || disposed) return;
      publish({ persistenceAvailable: false, lastErrorCode: 'storage-unavailable' });
      scheduleGenerationRetry();
    }
  };

  const scheduleChangeRefresh = (): void => {
    if (changeTimer || disposed) return;
    changeTimer = globalThis.setTimeout(() => {
      changeTimer = 0;
      if (visible) void refreshChanges();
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
          const contiguous = firstSequence === latestSequence + 1;
          latestSequence = result.latestSequence;
          publish({ committedCount: result.count, persistenceAvailable: true, lastErrorCode: undefined });
          if (visible && recordsLoaded && contiguous) {
            const appended = batch.map((item, index) => ({ ...item.record, sequence: result.sequences[index] }));
            publish({ records: [...state.records, ...appended].slice(-DISPLAY_LIMIT) });
          } else if (visible && recordsLoaded) {
            await refreshChanges();
          }
          if (result.generation === generation) announce(result.latestSequence);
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
    if (!generationReady) {
      // A row emitted before initialization has no safe generation to attach.
      // Drop it instead of rebinding it to whichever generation loads later.
      publish({ droppedCount: state.droppedCount + 1 });
      return;
    }
    if (queue.length >= LOG_QUEUE_LIMIT) {
      queue.shift();
      publish({ droppedCount: state.droppedCount + 1 });
    }
    queue.push({ generation, record });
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
            if (!message || !Number.isInteger(message.generation)) return;
            if (message.generation! > generation) {
              refreshGeneration += 1;
              adoptGeneration(message.generation!, message.type === 'clear' ? 0 : state.committedCount,
                message.type === 'clear' ? 0 : (message.sequence ?? 0));
            }
            if (message.type === 'changed' || message.type === 'clear') scheduleChangeRefresh();
          };
        } catch { channel = undefined; }
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
      if (!storage) generationReady = true;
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
    async clear() {
      if (!storage || disposed) return false;
      refreshGeneration += 1;
      queue = [];
      if (timer) { globalThis.clearTimeout(timer); timer = 0; }
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      clearing = true;
      generation += 1;
      generationReady = true;
      latestSequence = 0;
      recordsLoaded = visible;
      publish({ records: [], committedCount: 0, queuedCount: 0, persistenceAvailable: false, lastErrorCode: undefined });
      try {
        const clearedGeneration = await storage.clear();
        if (clearedGeneration > generation) adoptGeneration(clearedGeneration, 0, 0);
        else generation = Math.max(generation, clearedGeneration);
        generationReady = true;
        publish({ committedCount: 0, persistenceAvailable: true, lastErrorCode: undefined });
        announce(0, true);
        return true;
      } catch {
        const dropped = queue.length;
        queue = [];
        publish({ droppedCount: state.droppedCount + dropped, persistenceAvailable: false, lastErrorCode: 'transaction-aborted' });
        generationReady = false;
        void loadMetadata();
        return false;
      } finally {
        clearing = false;
        updateQueueView();
        if (queue.length) schedule();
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
