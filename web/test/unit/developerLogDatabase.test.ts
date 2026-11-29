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
