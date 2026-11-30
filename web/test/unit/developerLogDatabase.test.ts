import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeveloperLogger } from '@guitardsl/logging';
import { configureWorkspaceLogger } from '../../src/logging/workspaceLogger';
import { createDeveloperLogDatabase } from '../../src/logging/developerLogDatabase';
import { createDeveloperLogService } from '../../src/logging/developerLogService';

type RequestLike = {
  result: unknown;
  error: DOMException | null;
  onsuccess: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
};

function createQuotaFailingFactory(): IDBFactory {
  const database = {
    objectStoreNames: { contains: (_name: string) => true },
    onversionchange: null as ((event: IDBVersionChangeEvent) => void) | null,
    close() {},
    createObjectStore() { return {}; },
    transaction() {
      const transaction = {
        error: null as DOMException | null,
        mode: 'readwrite',
        oncomplete: null as ((event: Event) => void) | null,
        onabort: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
        abort() {
          transaction.error = new DOMException('Transaction aborted', 'AbortError');
          transaction.onabort?.(new Event('abort'));
        },
        objectStore(name: string) {
          const request = <T>(result: T, error?: DOMException): IDBRequest<T> => {
            const item: RequestLike = { result, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (error) {
                item.error = error;
                item.onerror?.(new Event('error'));
                transaction.error = error;
                transaction.onerror?.(new Event('error'));
                transaction.onabort?.(new Event('abort'));
              } else item.onsuccess?.(new Event('success'));
            });
            return item as unknown as IDBRequest<T>;
          };
          return {
            get(key: string) { return request(name === 'meta' && key === 'clear-generation' ? { key, value: 0 } : undefined); },
            count() { return request(0); },
            openCursor() { return request(null); },
            add() { return request(undefined, new DOMException('Storage quota exceeded', 'QuotaExceededError')); },
            getAllKeys() { return request([]); },
            clear() { return request(undefined); },
            put() { return request(undefined); },
            delete() { return request(undefined); }
          } as unknown as IDBObjectStore;
        }
      };
      setTimeout(() => transaction.oncomplete?.(new Event('complete')), 10);
      return transaction as unknown as IDBTransaction;
    }
  } as unknown as IDBDatabase;
  return {
    open() {
      const request: Record<string, unknown> = { result: database, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        (request.onupgradeneeded as ((event: Event) => void) | null)?.(new Event('upgradeneeded'));
        (request.onsuccess as ((event: Event) => void) | null)?.(new Event('success'));
      });
      return request as unknown as IDBOpenDBRequest;
    }
  } as unknown as IDBFactory;
}

function createHeldClearFactory(holdOpen = false): {
  factory: IDBFactory;
  writesQueued: Promise<void>;
  releaseCommit(): void;
  resolveOpen(): void;
  snapshot(): { generation: number; logsCleared: boolean; transactionCount: number };
} {
  let generation = 0;
  let logsCleared = false;
  let transactionCount = 0;
  let openRequest: Record<string, unknown> | undefined;
  let aborted = false;
  let finished = false;
  let pendingGeneration: Record<string, unknown> | undefined;
  let writesQueuedResolve!: () => void;
  const writesQueued = new Promise<void>(resolve => { writesQueuedResolve = resolve; });
  let transactionRef: {
    error: DOMException | null;
    mode: string;
    oncomplete: ((event: Event) => void) | null;
    onabort: ((event: Event) => void) | null;
    onerror: ((event: Event) => void) | null;
    abort(): void;
    objectStore(name: string): IDBObjectStore;
  } | undefined;
  const database = {
    objectStoreNames: { contains: (_name: string) => true },
    onversionchange: null as ((event: IDBVersionChangeEvent) => void) | null,
    close() {},
    createObjectStore() { return {}; },
    transaction() {
      transactionCount += 1;
      aborted = false;
      finished = false;
      let logsClearQueued = false;
      const request = <T>(result: T): IDBRequest<T> => {
        const item: RequestLike = { result, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => item.onsuccess?.(new Event('success')));
        return item as unknown as IDBRequest<T>;
      };
      transactionRef = {
        error: null,
        mode: 'readwrite',
        oncomplete: null,
        onabort: null,
        onerror: null,
        abort() {
          if (finished) throw new DOMException('Transaction is already complete', 'InvalidStateError');
          aborted = true;
          finished = true;
          transactionRef!.error = new DOMException('Transaction aborted', 'AbortError');
          queueMicrotask(() => transactionRef!.onabort?.(new Event('abort')));
        },
        objectStore(name: string) {
          return {
            get(_key: string) { return request(name === 'meta' ? { key: 'clear-generation', value: generation } : undefined); },
            clear() { logsClearQueued = true; return request(undefined); },
            put(value: Record<string, unknown>) {
              pendingGeneration = value;
              if (logsClearQueued) writesQueuedResolve();
              return request(undefined);
            }
          } as unknown as IDBObjectStore;
        }
      };
      return transactionRef as unknown as IDBTransaction;
    }
  } as unknown as IDBDatabase;
  const factory = {
    open() {
      openRequest = { result: database, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      if (!holdOpen) resolveOpen();
      return openRequest as unknown as IDBOpenDBRequest;
    }
  } as unknown as IDBFactory;
  const resolveOpen = (): void => {
    if (!openRequest) return;
    queueMicrotask(() => {
      (openRequest?.onupgradeneeded as ((event: Event) => void) | null)?.(new Event('upgradeneeded'));
      (openRequest?.onsuccess as ((event: Event) => void) | null)?.(new Event('success'));
    });
  };
  return {
    factory,
    writesQueued,
    resolveOpen,
    releaseCommit() {
      if (finished || aborted || !pendingGeneration || !transactionRef) return;
      generation = Number(pendingGeneration.value) || generation;
      logsCleared = true;
      finished = true;
      transactionRef.oncomplete?.(new Event('complete'));
    },
    snapshot: () => ({ generation, logsCleared, transactionCount })
  };
}

test('handles an actual IndexedDB request quota error without an unhandled transaction rejection', async () => {
  const service = createDeveloperLogService(createDeveloperLogDatabase(createQuotaFailingFactory()));
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  configureWorkspaceLogger({ ...service.logger, flush: timeoutMs => service.flush(timeoutMs) });
  try {
    await service.start();
    service.setVisible(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    service.logger.emit({ event: 'drive.http.result', level: 'WARN', operation: 'http.request', method: 'PATCH', status: 200, outcome: 'success' });
    assert.equal(await service.flush(), false);
    assert.equal(service.snapshot().persistenceAvailable, false);
    assert.equal(service.snapshot().lastErrorCode, 'transaction-aborted');
    assert.equal(service.snapshot().droppedCount, 1);
    const queuedAfterStorageFailure = service.snapshot().queuedCount;
    service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.resume', outcome: 'success' });
    assert.equal(service.snapshot().queuedCount, queuedAfterStorageFailure + 1);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(unhandled, []);
  } finally {
    service.dispose();
    process.off('unhandledRejection', onUnhandled);
    configureWorkspaceLogger({ ...createDeveloperLogger(() => {}), flush: async () => true });
  }
});

test('aborting a pending Clear transaction prevents a later destructive commit', async () => {
  const held = createHeldClearFactory();
  const database = createDeveloperLogDatabase(held.factory);
  const controller = new AbortController();
  const clearing = database.clear({ clearId: 'clear-test', clearBoundary: 10, signal: controller.signal });
  await held.writesQueued;
  controller.abort(new DOMException('test timeout', 'TimeoutError'));
  await assert.rejects(clearing, /aborted|timeout/i);
  held.releaseCommit();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(held.snapshot(), { generation: 0, logsCleared: false, transactionCount: 1 });
});

test('aborting before IndexedDB opens prevents a late Clear transaction from starting', async () => {
  const held = createHeldClearFactory(true);
  const database = createDeveloperLogDatabase(held.factory);
  const controller = new AbortController();
  const clearing = database.clear({ clearId: 'clear-before-open', clearBoundary: 10, signal: controller.signal });
  controller.abort(new DOMException('test timeout', 'TimeoutError'));
  await assert.rejects(clearing, /timeout/i);
  held.resolveOpen();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(held.snapshot().transactionCount, 0);
  assert.equal(held.snapshot().logsCleared, false);
});
