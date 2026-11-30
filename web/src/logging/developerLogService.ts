import {
  createDeveloperLogger, LOG_CATEGORIES, LOG_LEVELS, type DeveloperLogger, type LogCategory, type LogLevel, type LogRecord
} from '@guitardsl/logging';
import {
  createDeveloperLogDatabase, type AppendResult, type ClearResult, type DeveloperLogDatabase, type DeveloperLogMetadata
} from './developerLogDatabase';

export const LOG_QUEUE_LIMIT = 1_000;
export const LOG_RETENTION_LIMIT = 10_000;
const DISPLAY_LIMIT = 10_000;
const BATCH_LIMIT = 100;
const CHANGE_DEBOUNCE_MS = 40;
const STORAGE_TIMEOUT_MS = 5_000;

interface QueuedRecord { generation?: number; bufferEpoch: number; queuedAt: number; record: LogRecord }
export interface DeveloperLogServiceOptions {
  storageTimeoutMs?: number;
  retryDelayMs?: number;
  now?: () => number;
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

function eventClockNow(): number {
  const performance = globalThis.performance;
  if (performance && Number.isFinite(performance.timeOrigin)) return performance.timeOrigin + performance.now();
  return Date.now();
}

function monotonicNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function createClearId(): string {
  try { return globalThis.crypto.randomUUID(); }
  catch { return `clear-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

export function createDeveloperLogService(database?: DeveloperLogDatabase, options: DeveloperLogServiceOptions = {}): DeveloperLogService {
  const storage = database ?? (typeof indexedDB === 'undefined' ? undefined : createDeveloperLogDatabase());
  const storageTimeoutMs = Math.max(1, options.storageTimeoutMs ?? STORAGE_TIMEOUT_MS);
  const retryDelayMs = Math.max(1, options.retryDelayMs ?? 5_000);
  const now = options.now ?? eventClockNow;
  const serviceCreatedAt = now();
  let state: Readonly<DeveloperLogSnapshot> = emptySnapshot;
  let generation = 0;
  let clearId: string | undefined;
  let clearBoundary: number | undefined;
  let initialStorageStateLoaded = false;
  let latestSequence = 0;
  let loadedSequence = 0;
  let bufferEpoch = 0;
  let recordsLoaded = false;
  let visible = false;
  let queue: QueuedRecord[] = [];
  let clearingQueue: QueuedRecord[] = [];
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

  const updateQueueView = (): void => publish({ queuedCount: clearingQueue.length + queue.length });
  const announce = (sequence: number, cleared?: ClearResult): void => {
    try {
      channel?.postMessage(cleared
        ? { type: 'clear', generation: cleared.generation, sequence, clearId: cleared.clearId, clearBoundary: cleared.clearBoundary }
        : { type: 'changed', generation, sequence });
    } catch { /* Cross-tab refresh is best effort. */ }
  };

  const reconcilePending = (nextGeneration: number, boundary?: number, preserveUnknown = false): void => {
    const pending = [...clearingQueue, ...queue];
    clearingQueue = [];
    const retained: QueuedRecord[] = [];
    let dropped = 0;
    for (const item of pending) {
      if (boundary !== undefined) {
        if (item.queuedAt > boundary) retained.push({ ...item, generation: nextGeneration, bufferEpoch });
        else dropped += 1;
      } else if (item.generation === nextGeneration) retained.push(item);
      else if (item.generation === undefined && preserveUnknown) retained.push({ ...item, generation: nextGeneration, bufferEpoch });
      else dropped += 1;
    }
    queue = retained;
    if (dropped) publish({ droppedCount: state.droppedCount + dropped });
    updateQueueView();
  };

  const discardPendingBeforeEpoch = (epoch: number): void => {
    const pending = [...clearingQueue, ...queue];
    clearingQueue = [];
    queue = pending.filter(item => item.bufferEpoch >= epoch);
    const dropped = pending.length - queue.length;
    if (dropped) publish({ droppedCount: state.droppedCount + dropped });
    updateQueueView();
  };

  const adoptGeneration = (
    nextGeneration: number,
    count = 0,
    sequence = 0,
    marker: Pick<DeveloperLogMetadata, 'clearId' | 'clearBoundary'> = {},
    options: { initialBaseline?: boolean; forceReconcile?: boolean; ignoreBoundary?: boolean } = {}
  ): boolean => {
    if (nextGeneration < generation) return false;
    const changed = nextGeneration > generation;
    if (changed) {
      bufferEpoch += 1;
      generation = nextGeneration;
      latestSequence = sequence;
      loadedSequence = 0;
      generationReady = true;
      recordsLoaded = false;
    }
    if (typeof marker.clearId === 'string') clearId = marker.clearId;
    if (typeof marker.clearBoundary === 'number' && Number.isFinite(marker.clearBoundary)) clearBoundary = marker.clearBoundary;

    if (marker.clearBoundary !== undefined && Number.isFinite(marker.clearBoundary) && !options.ignoreBoundary) {
      reconcilePending(nextGeneration, marker.clearBoundary);
    } else if (options.initialBaseline || (changed && !options.initialBaseline) || options.forceReconcile) {
      reconcilePending(nextGeneration, undefined, options.initialBaseline === true || options.forceReconcile === true);
    }

    if (!changed) {
      latestSequence = Math.max(latestSequence, sequence);
      publish({ committedCount: count, persistenceAvailable: true, lastErrorCode: undefined });
      return false;
    }
    publish({ records: [], committedCount: count, persistenceAvailable: true, lastErrorCode: undefined, queuedCount: queue.length });
    return true;
  };

  const applyStorageMetadata = (metadata: DeveloperLogMetadata): boolean => {
    const initialBaseline = !initialStorageStateLoaded;
    const recoveringSameGeneration = !initialBaseline && !generationReady && metadata.generation === generation && !clearing;
    const changed = adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence, metadata, {
      initialBaseline,
      forceReconcile: recoveringSameGeneration,
      ignoreBoundary: initialBaseline && metadata.clearBoundary !== undefined && metadata.clearBoundary <= serviceCreatedAt
    });
    initialStorageStateLoaded = true;
    generation = metadata.generation;
    latestSequence = metadata.latestSequence;
    generationReady = true;
    return changed;
  };

  const loadContents = async (): Promise<void> => {
    if (!storage || disposed) return;
    const requestGeneration = ++refreshGeneration;
    try {
      const loaded = await withStorageTimeout(storage.load(DISPLAY_LIMIT), storageTimeoutMs);
      if (requestGeneration !== refreshGeneration || disposed || loaded.generation < generation) return;
      applyStorageMetadata(loaded);
      if (loaded.generation !== generation) return;
      generationReady = true;
      generation = loaded.generation;
      latestSequence = loaded.latestSequence;
      loadedSequence = loaded.latestSequence;
      recordsLoaded = true;
      publish({ records: loaded.records, committedCount: loaded.count, persistenceAvailable: true, lastErrorCode: undefined });
      if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
      if (queue.length) schedule();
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
    try {
      const metadata = await withStorageTimeout(storage.metadata(), storageTimeoutMs);
      if (requestGeneration !== refreshGeneration || disposed || metadata.generation < generation) return;
      const changed = applyStorageMetadata(metadata);
      generation = metadata.generation;
      latestSequence = metadata.latestSequence;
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
        adoptGeneration(changes.generation, changes.count, changes.latestSequence, changes);
        if (visible) await loadContents();
        return;
      }
      const recoveringSameGeneration = !generationReady && changes.generation === generation;
      if (changes.clearId !== clearId || changes.clearBoundary !== clearBoundary || recoveringSameGeneration) {
        adoptGeneration(changes.generation, changes.count, changes.latestSequence, changes, { forceReconcile: recoveringSameGeneration });
      }
      generationReady = true;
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
      if (queue.length) schedule();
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
          const changed = adoptGeneration(result.generation, state.committedCount, latestSequence, result);
          initialStorageStateLoaded = true;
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
    if (queue.length + clearingQueue.length >= LOG_QUEUE_LIMIT) {
      if (clearingQueue.length) clearingQueue.shift();
      else queue.shift();
      publish({ droppedCount: state.droppedCount + 1 });
    }
    queue.push({
      ...(generationReady && !clearing ? { generation } : {}),
      bufferEpoch,
      queuedAt: now(),
      record
    });
    updateQueueView();
    schedule(record.level === 'ERROR');
  });

  const performClear = async (): Promise<boolean> => {
    if (!storage || disposed) return false;
    const operationId = createClearId();
    const boundary = now();
    refreshGeneration += 1;
    clearingQueue = [...clearingQueue, ...queue];
    queue = [];
    const generationBeforeClear = generation;
    const clearIdBeforeClear = clearId;
    ++bufferEpoch;
    if (timer) { globalThis.clearTimeout(timer); timer = 0; }
    if (generationRetryTimer) { globalThis.clearTimeout(generationRetryTimer); generationRetryTimer = 0; }
    clearing = true;
    generationReady = false;
    updateQueueView();

    const finishCommittedClear = async (committed: ClearResult): Promise<void> => {
      initialStorageStateLoaded = true;
      adoptGeneration(committed.generation, 0, 0, committed);
      if (generation === committed.generation && clearId === committed.clearId) {
        generationReady = true;
        latestSequence = 0;
        loadedSequence = 0;
        recordsLoaded = visible;
        publish({ records: [], committedCount: 0, persistenceAvailable: true, lastErrorCode: undefined });
        announce(0, committed);
      } else if (visible) {
        await loadContents();
      }
    };

    const controller = new AbortController();
    const clearDeadline = monotonicNow() + storageTimeoutMs;
    const abortTimer = globalThis.setTimeout(() => {
      controller.abort(new DOMException('Developer Log Clear timed out', 'TimeoutError'));
    }, storageTimeoutMs);
    try {
      const result = await storage.clear({ clearId: operationId, clearBoundary: boundary, signal: controller.signal });
      if (result.clearId !== operationId) throw new DOMException('Clear result belongs to a different operation', 'UnknownError');
      await finishCommittedClear(result);
      return true;
    } catch {
      try {
        const metadata = await withStorageTimeout(storage.metadata(), Math.max(1, clearDeadline - monotonicNow()));
        if (metadata.clearId === operationId && metadata.clearBoundary !== undefined) {
          await finishCommittedClear({ generation: metadata.generation, clearId: operationId, clearBoundary: metadata.clearBoundary });
          return true;
        }
        if (metadata.generation < generation) {
          queue = [...clearingQueue, ...queue];
          clearingQueue = [];
          updateQueueView();
          if (visible) await loadContents();
          return false;
        }

        const anotherClearCommitted = metadata.generation > generationBeforeClear
          || (metadata.generation === generationBeforeClear && metadata.clearId !== clearIdBeforeClear);
        if (anotherClearCommitted) {
          adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence, metadata);
          initialStorageStateLoaded = true;
          if (visible) await loadContents();
          else publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
          return false;
        }

        const wasInitial = !initialStorageStateLoaded;
        adoptGeneration(metadata.generation, metadata.count, metadata.latestSequence, metadata, {
          forceReconcile: true,
          initialBaseline: wasInitial
        });
        initialStorageStateLoaded = true;
        generationReady = true;
        if (visible) await loadContents();
        else publish({ committedCount: metadata.count, persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
        publish({ persistenceAvailable: true, lastErrorCode: 'transaction-aborted' });
        return false;
      } catch {
        queue = [...clearingQueue, ...queue];
        clearingQueue = [];
        generationReady = false;
        publish({ persistenceAvailable: false, lastErrorCode: 'transaction-aborted' });
        updateQueueView();
        scheduleGenerationRetry();
        return false;
      }
    } finally {
      globalThis.clearTimeout(abortTimer);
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
            const message = event.data as {
              type?: string; generation?: number; sequence?: number; clearId?: string; clearBoundary?: number
            } | undefined;
            if (!message || !Number.isInteger(message.generation)) return;
            if (message.type === 'clear') {
              refreshGeneration += 1;
              const hasBoundary = Number.isFinite(message.clearBoundary);
              const duplicateClear = message.generation === generation
                && message.clearId !== undefined && message.clearId === clearId;
              if (!hasBoundary && !duplicateClear) ++bufferEpoch;
              adoptGeneration(message.generation!, 0, 0, {
                ...(message.clearId ? { clearId: message.clearId } : {}),
                ...(hasBoundary ? { clearBoundary: message.clearBoundary } : {})
              }, { forceReconcile: message.generation === generation && hasBoundary });
              if (!hasBoundary && !duplicateClear) discardPendingBeforeEpoch(bufferEpoch);
              generationReady = true;
              initialStorageStateLoaded = true;
              if (message.generation === generation) {
                recordsLoaded = false;
                loadedSequence = 0;
                latestSequence = 0;
                publish({ records: [] });
              }
            } else if (message.type === 'changed' && message.generation === generation) {
              latestSequence = Math.max(latestSequence, message.sequence ?? 0);
            } else if (message.type === 'changed' && message.generation! > generation) {
              // A generation in a changed message is only a hint. Re-read the
              // committed metadata before reconciling queued records so its
              // durable Clear boundary can distinguish pre- and post-Clear rows.
              refreshGeneration += 1;
              generationReady = false;
              initialStorageStateLoaded = true;
            }
            if (message.type === 'changed' || message.type === 'clear') scheduleChangeRefresh();
          };
        } catch { channel = undefined; }
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
      if (!storage) {
        generationReady = true;
        queue = queue.map(item => item.generation === undefined ? { ...item, generation, bufferEpoch } : item);
        updateQueueView();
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
      if (clearing || clearingQueue.length) return false;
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
      clearingQueue = [];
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
