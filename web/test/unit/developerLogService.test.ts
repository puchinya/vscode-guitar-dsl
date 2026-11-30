import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LogRecord } from '@guitardsl/logging';
import type { AppendResult, ClearRequest, ClearResult, DeveloperLogDatabase, DeveloperLogDatabaseState } from '../../src/logging/developerLogDatabase';
import { createDeveloperLogService, LOG_QUEUE_LIMIT } from '../../src/logging/developerLogService';

class MemoryLogDatabase implements DeveloperLogDatabase {
  generation = 0;
  clearId?: string;
  clearBoundary?: number;
  nextSequence = 1;
  records: LogRecord[] = [];
  failAppend = false;
  failClear = false;
  failClearAfterGate = false;
  failMetadata = false;
  failLoad = false;
  appendCalls = 0;
  metadataCalls = 0;
  contentLoads = 0;
  metadataGate?: Promise<void>;
  metadataBlock?: Promise<void>;
  metadataBlockStarted?: () => void;
  appendGate?: { started(): void; wait: Promise<void> };
  clearGate?: { started(): void; wait: Promise<void> };
  clearBeforeCommitGate?: { started(): void; wait: Promise<void> };

  async metadata(): Promise<Pick<DeveloperLogDatabaseState, 'generation' | 'count' | 'latestSequence' | 'clearId' | 'clearBoundary'>> {
    this.metadataCalls += 1;
    if (this.failMetadata) {
      this.failMetadata = false;
      throw new DOMException('fixture metadata failure', 'UnknownError');
    }
    const gate = this.metadataGate;
    if (gate) { this.metadataGate = undefined; await gate; }
    if (this.metadataBlock) {
      this.metadataBlockStarted?.();
      await this.metadataBlock;
    }
    return { generation: this.generation, clearId: this.clearId, clearBoundary: this.clearBoundary,
      count: this.records.length, latestSequence: this.nextSequence - 1 };
  }

  async load(limit: number): Promise<DeveloperLogDatabaseState> {
    this.contentLoads += 1;
    if (this.failLoad) {
      this.failLoad = false;
      throw new DOMException('fixture content-load failure', 'UnknownError');
    }
    const records = this.records.slice(-limit);
    return { generation: this.generation, clearId: this.clearId, clearBoundary: this.clearBoundary,
      count: this.records.length, latestSequence: this.nextSequence - 1, records };
  }

  async loadAfter(sequence: number, limit: number): Promise<DeveloperLogDatabaseState> {
    const records = this.records.filter(record => (record.sequence ?? 0) > sequence).slice(0, limit);
    return { generation: this.generation, clearId: this.clearId, clearBoundary: this.clearBoundary, count: this.records.length,
      latestSequence: records.at(-1)?.sequence ?? sequence, records };
  }

  async append(generation: number, records: readonly LogRecord[]): Promise<AppendResult> {
    this.appendCalls += 1;
    const gate = this.appendGate;
    if (gate) { this.appendGate = undefined; gate.started(); await gate.wait; }
    if (generation !== this.generation) return { kind: 'stale', generation: this.generation, clearId: this.clearId, clearBoundary: this.clearBoundary };
    if (this.failAppend) throw new DOMException('fixture storage failure', 'UnknownError');
    const sequences: number[] = [];
    for (const record of records) {
      const sequence = this.nextSequence++;
      sequences.push(sequence);
      this.records.push({ ...record, sequence });
    }
    if (this.records.length > 10_000) this.records = this.records.slice(-10_000);
    return { kind: 'committed', generation: this.generation, latestSequence: this.nextSequence - 1,
      count: this.records.length, sequences };
  }

  async clear(request: ClearRequest = {}): Promise<ClearResult> {
    if (this.failClear) {
      this.failClear = false;
      throw new DOMException('fixture Clear failure', 'AbortError');
    }
    const beforeCommit = this.clearBeforeCommitGate;
    if (beforeCommit) {
      this.clearBeforeCommitGate = undefined;
      beforeCommit.started();
      if (request.signal) {
        await Promise.race([beforeCommit.wait, new Promise<never>((_resolve, reject) => {
          if (request.signal?.aborted) reject(request.signal.reason);
          else request.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true });
        })]);
      } else await beforeCommit.wait;
    }
    if (this.failClearAfterGate) {
      this.failClearAfterGate = false;
      throw new DOMException('fixture Clear failure after waiting', 'AbortError');
    }
    if (request.signal?.aborted) throw request.signal.reason;
    this.generation += 1;
    this.records = [];
    this.clearId = request.clearId ?? `memory-clear-${this.generation}`;
    this.clearBoundary = request.clearBoundary ?? Date.now();
    const result = { generation: this.generation, clearId: this.clearId, clearBoundary: this.clearBoundary };
    const gate = this.clearGate;
    if (gate) { this.clearGate = undefined; gate.started(); await gate.wait; }
    return result;
  }
}

class TestBroadcastChannel {
  static instances: TestBroadcastChannel[] = [];
  onmessage: ((this: BroadcastChannel, event: MessageEvent) => unknown) | null = null;
  constructor(_name: string) { TestBroadcastChannel.instances.push(this); }
  postMessage(_message: unknown): void {}
  close(): void {}
  dispatch(data: unknown): void { this.onmessage?.call(this as unknown as BroadcastChannel, { data } as MessageEvent); }
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('caps the uncommitted queue and flushes safe rows without blocking emit', async () => {
  const database = new MemoryLogDatabase();
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    for (let index = 0; index < LOG_QUEUE_LIMIT + 1; index += 1) {
      service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: index });
    }
    assert.equal(service.snapshot().queuedCount, LOG_QUEUE_LIMIT);
    assert.equal(service.snapshot().droppedCount, 1);
    assert.equal(await service.flush(), true);
    assert.equal(database.records.length, LOG_QUEUE_LIMIT);
    assert.equal(service.snapshot().committedCount, LOG_QUEUE_LIMIT);
  } finally { service.dispose(); }
});

test('discards a tab-local pre-Clear batch after another tab advances the generation', async () => {
  const database = new MemoryLogDatabase();
  const first = createDeveloperLogService(database);
  const second = createDeveloperLogService(database);
  try {
    await Promise.all([first.start(), second.start()]);
    second.logger.emit({ event: 'drive.connect.result', level: 'INFO', operation: 'oauth.connect', outcome: 'success' });
    assert.equal(await first.clear(), true);
    assert.equal(await second.flush(), true);
    await second.refresh();
    assert.equal(database.records.length, 0);
    assert.equal(second.snapshot().droppedCount, 1);
  } finally { first.dispose(); second.dispose(); }
});

test('keeps a new-generation row after a remote Clear and never mixes it with the old queued batch', async () => {
  const database = new MemoryLogDatabase();
  const first = createDeveloperLogService(database);
  const second = createDeveloperLogService(database);
  try {
    await Promise.all([first.start(), second.start()]);
    second.logger.emit({ event: 'drive.connect.result', level: 'INFO', operation: 'oauth.connect', outcome: 'success' });
    assert.equal(await first.clear(), true);
    await second.refresh();
    second.logger.emit({ event: 'drive.picker.result', level: 'INFO', operation: 'picker.open', outcome: 'cancelled' });
    assert.equal(await second.flush(), true);
    assert.equal(database.records.length, 1);
    assert.equal(database.records[0].event, 'drive.picker.result');
    assert.equal(database.records[0].sequence, 1);
    assert.equal(second.snapshot().droppedCount, 1);
  } finally { first.dispose(); second.dispose(); }
});

test('buffers startup logs until the initial generation is known, then persists them', async () => {
  const database = new MemoryLogDatabase();
  const initialization = deferred();
  database.metadataGate = initialization.promise;
  const service = createDeveloperLogService(database);
  try {
    const started = service.start();
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    assert.equal(service.snapshot().queuedCount, 1);
    assert.equal(service.snapshot().droppedCount, 0);
    initialization.resolve();
    await started;
    assert.equal(await service.flush(), true);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
  } finally { service.dispose(); }
});

test('persists startup logs when a prior session already advanced the Clear generation', async () => {
  const database = new MemoryLogDatabase();
  database.generation = 2;
  database.clearId = 'previous-session-clear';
  database.clearBoundary = 50;
  const service = createDeveloperLogService(database, { now: () => 100 });
  try {
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    await service.start();
    assert.equal(await service.flush(), true);
    assert.equal(database.generation, 2);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
  } finally { service.dispose(); }
});

test('treats a legacy generation-only metadata entry as the current startup baseline', async () => {
  const database = new MemoryLogDatabase();
  database.generation = 1;
  const service = createDeveloperLogService(database, { now: () => 100 });
  try {
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    await service.start();
    assert.equal(await service.flush(), true);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
  } finally { service.dispose(); }
});

test('reconciles queued records after same-generation metadata recovery', async () => {
  for (const generation of [0, 1]) {
    for (const visible of [false, true]) {
      const database = new MemoryLogDatabase();
      database.generation = generation;
      const service = createDeveloperLogService(database, { retryDelayMs: 60_000 });
      try {
        await service.start();
        if (visible) {
          service.setVisible(true);
          await service.refresh();
          database.failLoad = true;
        } else database.failMetadata = true;

        await service.refresh();
        assert.equal(service.snapshot().persistenceAvailable, false);
        service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 1 });
        assert.equal(service.snapshot().queuedCount, 1);

        await service.refresh();
        assert.equal(service.snapshot().persistenceAvailable, true);
        service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });
        assert.equal(await service.flush(), true);
        assert.equal(service.snapshot().queuedCount, 0);
        assert.deepEqual(database.records.map(record => record.operationNumber), [1, 2]);
      } finally { service.dispose(); }
    }
  }
});

test('uses the persisted Clear boundary when its startup notification arrives after metadata', async () => {
  const database = new MemoryLogDatabase();
  const initialization = deferred();
  database.metadataGate = initialization.promise;
  let clock = 100;
  const service = createDeveloperLogService(database, { now: () => clock });
  try {
    const started = service.start();
    service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success' });
    database.generation = 1;
    database.clearId = 'remote-clear-1';
    database.clearBoundary = 100.5;
    database.records = [];
    clock = 101;
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    initialization.resolve();
    await started;
    assert.equal(service.snapshot().droppedCount, 1);
    assert.equal(await service.flush(), true);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
  } finally { service.dispose(); }
});

test('drops pre-Clear initialization records and preserves only records emitted after Clear', async () => {
  const database = new MemoryLogDatabase();
  const initialization = deferred();
  database.metadataGate = initialization.promise;
  const service = createDeveloperLogService(database);
  try {
    const started = service.start();
    service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success' });
    assert.equal(service.snapshot().queuedCount, 1);
    assert.equal(service.snapshot().droppedCount, 0);
    assert.equal(await service.clear(), true);
    assert.equal(service.snapshot().droppedCount, 1);
    initialization.resolve();
    await started;
    service.logger.emit({ event: 'drive.picker.result', level: 'INFO', operation: 'picker.cancel', outcome: 'cancelled' });
    assert.equal(await service.flush(), true);
    assert.equal(database.generation, 1);
    assert.equal(database.records.length, 1);
    assert.equal(database.records[0].event, 'drive.picker.result');
    assert.equal(database.records[0].sequence, 1);
    assert.equal(service.snapshot().droppedCount, 1);
  } finally { service.dispose(); }
});

test('times out a stuck log initialization, keeps a bounded buffer, and recovers without reload', async () => {
  const database = new MemoryLogDatabase();
  const initialization = deferred();
  database.metadataGate = initialization.promise;
  const service = createDeveloperLogService(database, { storageTimeoutMs: 20, retryDelayMs: 60_000 });
  try {
    await service.start();
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    assert.equal(service.snapshot().queuedCount, 1);
    assert.equal(service.snapshot().persistenceAvailable, false);
    await service.refresh();
    assert.equal(service.snapshot().persistenceAvailable, true);
    assert.equal(await service.flush(), true);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
    initialization.resolve();
  } finally { service.dispose(); }
});

test('recovers after a failed Clear without losing committed rows or stopping later writes', async () => {
  const database = new MemoryLogDatabase();
  database.records = [{ id: 'saved', timestamp: new Date(0).toISOString(), level: 'INFO', category: 'Workspace',
    event: 'workspace.operation.result', message: 'workspace.start', sessionId: 'test', operation: 'workspace.start',
    outcome: 'success', operationNumber: 1, sequence: 1 } as LogRecord];
  database.nextSequence = 2;
  database.failClear = true;
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    service.setVisible(true);
    await service.refresh();
    assert.equal(service.snapshot().records.length, 1);
    assert.equal(await service.clear(), false);
    assert.equal(database.generation, 0);
    assert.equal(database.records.length, 1);
    assert.equal(service.snapshot().records[0]?.id, 'saved');
    assert.equal(service.snapshot().persistenceAvailable, true);
    assert.equal(service.snapshot().lastErrorCode, 'transaction-aborted');
    service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success' });
    assert.equal(await service.flush(), true);
    assert.equal(database.records.length, 2);
    assert.deepEqual(service.snapshot().records.map(record => record.id), ['saved', database.records[1]?.id]);
  } finally { service.dispose(); }
});

test('keeps the combined queued and pre-Clear buffer within 1,000 rows after Clear aborts', async () => {
  const database = new MemoryLogDatabase();
  const clearStarted = deferred();
  const clearRelease = deferred();
  database.clearBeforeCommitGate = { started: clearStarted.resolve, wait: clearRelease.promise };
  let clock = 0;
  const service = createDeveloperLogService(database, { now: () => ++clock, storageTimeoutMs: 500, retryDelayMs: 1_000 });
  try {
    await service.start();
    service.suspend();
    for (let index = 0; index < LOG_QUEUE_LIMIT; index += 1) {
      service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: index });
    }
    const clearing = service.clear();
    await clearStarted.promise;
    service.resume();
    await service.refresh();
    assert.equal(await service.flush(), false);
    let maximumQueued = service.snapshot().queuedCount;
    for (let index = LOG_QUEUE_LIMIT; index < LOG_QUEUE_LIMIT * 2; index += 1) {
      service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: index });
      maximumQueued = Math.max(maximumQueued, service.snapshot().queuedCount);
    }
    assert.equal(maximumQueued, LOG_QUEUE_LIMIT);
    assert.equal(service.snapshot().droppedCount, LOG_QUEUE_LIMIT);
    assert.equal(await clearing, false);
    assert.equal(database.generation, 0);
    assert.equal(service.snapshot().queuedCount, LOG_QUEUE_LIMIT);
    clearRelease.resolve();
    service.resume();
    await service.refresh();
    assert.equal(await service.flush(5_000), true);
    assert.equal(database.records.length, LOG_QUEUE_LIMIT);
    assert.equal(database.records[0]?.operationNumber, LOG_QUEUE_LIMIT);
    assert.equal(database.records.at(-1)?.operationNumber, LOG_QUEUE_LIMIT * 2 - 1);
  } finally { clearRelease.resolve(); service.dispose(); }
});

test('does not report success when a different tab advances the generation during this Clear', async () => {
  const database = new MemoryLogDatabase();
  const clearStarted = deferred();
  const clearRelease = deferred();
  database.clearBeforeCommitGate = { started: clearStarted.resolve, wait: clearRelease.promise };
  database.failClearAfterGate = true;
  let clock = 100;
  const service = createDeveloperLogService(database, { now: () => clock });
  try {
    await service.start();
    service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success' });
    const clearing = service.clear();
    await clearStarted.promise;
    database.generation = 1;
    database.clearId = 'other-tab-clear';
    database.clearBoundary = 100.5;
    database.records = [];
    clearRelease.resolve();
    assert.equal(await clearing, false);
    assert.equal(service.snapshot().committedCount, 0);
    assert.equal(service.snapshot().droppedCount, 1);
    clock = 101;
    service.logger.emit({ event: 'app.started', level: 'INFO', operation: 'app.start', outcome: 'started' });
    assert.equal(await service.flush(), true);
    assert.deepEqual(database.records.map(record => record.event), ['app.started']);
  } finally { clearRelease.resolve(); service.dispose(); }
});

test('serializes an in-flight old append with Clear and preserves a new-generation row', async () => {
  const database = new MemoryLogDatabase();
  const appendStarted = deferred();
  const appendRelease = deferred();
  database.appendGate = { started: appendStarted.resolve, wait: appendRelease.promise };
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    service.logger.emit({ event: 'drive.http.result', level: 'INFO', operation: 'http.request', method: 'PATCH', status: 200, outcome: 'success' });
    const oldFlush = service.flush();
    await appendStarted.promise;
    assert.equal(await service.clear(), true);
    service.logger.emit({ event: 'drive.file.result', level: 'INFO', operation: 'file.update', outcome: 'success' });
    appendRelease.resolve();
    assert.equal(await oldFlush, false);
    assert.equal(service.snapshot().queuedCount, 1);
    assert.equal(await service.flush(), true);
    assert.equal(database.generation, 1);
    assert.equal(database.records.length, 1);
    assert.equal(database.records[0].event, 'drive.file.result');
    assert.equal(database.records[0].sequence, 1);
    assert.equal(service.snapshot().droppedCount, 1);
  } finally { service.dispose(); }
});

test('does not move back to an older generation when a remote Clear wins a local Clear race', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  const clearStarted = deferred();
  const clearRelease = deferred();
  database.clearGate = { started: clearStarted.resolve, wait: clearRelease.promise };
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    const clearing = service.clear();
    await clearStarted.promise;
    database.generation = 2;
    database.records = [];
    TestBroadcastChannel.instances[0].dispatch({ type: 'clear', generation: 2, sequence: 0 });
    clearRelease.resolve();
    assert.equal(await clearing, true);
    service.logger.emit({ event: 'drive.file.result', level: 'INFO', operation: 'file.update', outcome: 'success' });
    assert.equal(await service.flush(), true);
    assert.equal(database.generation, 2);
    assert.equal(database.records.length, 1);
    assert.equal(database.records[0].operation, 'file.update');
  } finally {
    service.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('loads intervening tab rows when its own later append completes before the change notification', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  database.records = [{ id: 'row-1', timestamp: new Date(0).toISOString(), level: 'INFO', category: 'Workspace',
    event: 'workspace.operation.result', message: 'workspace.start', sessionId: 'test', operation: 'workspace.start',
    outcome: 'success', operationNumber: 1, sequence: 1 } as LogRecord];
  database.nextSequence = 2;
  const remote = createDeveloperLogService(database);
  const visible = createDeveloperLogService(database);
  try {
    await Promise.all([remote.start(), visible.start()]);
    visible.setVisible(true);
    await visible.refresh();
    remote.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });
    assert.equal(await remote.flush(), true);
    visible.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 3 });
    assert.equal(await visible.flush(), true);
    TestBroadcastChannel.instances[1].dispatch({ type: 'changed', generation: 0, sequence: 3 });
    await new Promise(resolve => globalThis.setTimeout(resolve, 60));
    assert.deepEqual(visible.snapshot().records.map(record => record.sequence), [1, 2, 3]);
  } finally {
    remote.dispose(); visible.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('reloads a visible log pane after another tab clears it and appends a new-generation row', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  database.records = [{ id: 'old', timestamp: new Date(0).toISOString(), level: 'INFO', category: 'Workspace',
    event: 'workspace.operation.result', message: 'workspace.start', sessionId: 'test', operation: 'workspace.start',
    outcome: 'success', operationNumber: 1, sequence: 1 } as LogRecord];
  database.nextSequence = 2;
  const remote = createDeveloperLogService(database);
  const visible = createDeveloperLogService(database);
  try {
    await Promise.all([remote.start(), visible.start()]);
    visible.setVisible(true);
    await visible.refresh();
    assert.deepEqual(visible.snapshot().records.map(record => record.id), ['old']);
    assert.equal(await remote.clear(), true);
    remote.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });
    assert.equal(await remote.flush(), true);
    TestBroadcastChannel.instances[1].dispatch({ type: 'clear', generation: 1, sequence: 0 });
    await new Promise(resolve => globalThis.setTimeout(resolve, 60));
    assert.equal(visible.snapshot().committedCount, 1);
    assert.equal(visible.snapshot().records.length, 1);
    assert.equal(visible.snapshot().records[0]?.operationNumber, 2);
  } finally {
    remote.dispose(); visible.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('waits for durable Clear metadata when a changed-generation notice arrives first', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  const clearer = createDeveloperLogService(database, { now: () => 20 });
  let laggingClock = 10;
  const lagging = createDeveloperLogService(database, { now: () => laggingClock, retryDelayMs: 60_000 });
  const writer = createDeveloperLogService(database, { now: () => 21 });
  try {
    await Promise.all([clearer.start(), lagging.start()]);
    lagging.setVisible(true);
    await lagging.refresh();
    lagging.suspend();
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 1 });

    assert.equal(await clearer.clear(), true);
    laggingClock = 21;
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });

    await writer.start();
    writer.logger.emit({ event: 'drive.file.result', level: 'INFO', operation: 'file.update', outcome: 'success' });
    assert.equal(await writer.flush(), true);

    const laggingChannel = TestBroadcastChannel.instances[1];
    laggingChannel.dispatch({ type: 'changed', generation: 1, sequence: 1 });
    await new Promise(resolve => globalThis.setTimeout(resolve, 80));
    assert.equal(lagging.snapshot().queuedCount, 1);
    assert.equal(lagging.snapshot().droppedCount, 1);
    assert.deepEqual(database.records.map(record => record.operation ?? record.event), ['file.update']);

    laggingChannel.dispatch({ type: 'clear', generation: 1, sequence: 0,
      clearId: database.clearId, clearBoundary: database.clearBoundary });
    await new Promise(resolve => globalThis.setTimeout(resolve, 80));
    assert.equal(lagging.snapshot().queuedCount, 1);
    assert.equal(lagging.snapshot().droppedCount, 1);

    lagging.resume();
    await lagging.refresh();
    assert.equal(await lagging.flush(), true);
    assert.deepEqual(database.records.map(record => record.operationNumber ?? record.operation), ['file.update', 2]);
    assert.equal(new Set(database.records.map(record => record.sequence)).size, 2);
  } finally {
    clearer.dispose(); lagging.dispose(); writer.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('holds queued appends until a changed-generation hint is reconciled with durable metadata', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  const clearer = createDeveloperLogService(database, { now: () => 20 });
  let laggingClock = 10;
  const lagging = createDeveloperLogService(database, { now: () => laggingClock, retryDelayMs: 60_000 });
  const writer = createDeveloperLogService(database, { now: () => 21 });
  const metadataStarted = deferred();
  const metadataRelease = deferred();
  try {
    await Promise.all([clearer.start(), lagging.start()]);
    lagging.suspend();
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 1 });

    assert.equal(await clearer.clear(), true);
    laggingClock = 21;
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });

    await writer.start();
    writer.logger.emit({ event: 'drive.file.result', level: 'INFO', operation: 'file.update', outcome: 'success' });
    assert.equal(await writer.flush(), true);

    database.metadataBlock = metadataRelease.promise;
    database.metadataBlockStarted = metadataStarted.resolve;
    TestBroadcastChannel.instances[1].dispatch({ type: 'changed', generation: 1, sequence: 1 });
    await metadataStarted.promise;

    lagging.resume();
    await new Promise(resolve => globalThis.setTimeout(resolve, 130));
    assert.equal(database.appendCalls, 1);
    assert.equal(lagging.snapshot().queuedCount, 2);
    assert.equal(lagging.snapshot().droppedCount, 0);

    database.metadataBlock = undefined;
    database.metadataBlockStarted = undefined;
    metadataRelease.resolve();
    await lagging.refresh();
    lagging.suspend();
    assert.equal(lagging.snapshot().queuedCount, 1);
    assert.equal(lagging.snapshot().droppedCount, 1);
    assert.deepEqual(database.records.map(record => record.operation), ['file.update']);

    lagging.resume();
    assert.equal(await lagging.flush(), true);
    assert.deepEqual(database.records.map(record => record.operationNumber ?? record.operation), ['file.update', 2]);
  } finally {
    metadataRelease.resolve();
    clearer.dispose(); lagging.dispose(); writer.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('preserves post-Clear startup logs when changed-generation arrives during initial metadata load', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: TestBroadcastChannel });
  TestBroadcastChannel.instances = [];
  const database = new MemoryLogDatabase();
  const clearer = createDeveloperLogService(database, { now: () => 20 });
  let laggingClock = 10;
  const lagging = createDeveloperLogService(database, { now: () => laggingClock, retryDelayMs: 60_000 });
  const writer = createDeveloperLogService(database, { now: () => 21 });
  const initialization = deferred();
  try {
    await clearer.start();
    database.metadataGate = initialization.promise;
    const starting = lagging.start();
    lagging.suspend();
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 1 });

    assert.equal(await clearer.clear(), true);
    laggingClock = 21;
    lagging.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 2 });

    await writer.start();
    writer.logger.emit({ event: 'drive.file.result', level: 'INFO', operation: 'file.update', outcome: 'success' });
    assert.equal(await writer.flush(), true);

    const laggingChannel = TestBroadcastChannel.instances[1];
    laggingChannel.dispatch({ type: 'changed', generation: 1, sequence: 1 });
    await new Promise(resolve => globalThis.setTimeout(resolve, 80));
    assert.equal(lagging.snapshot().queuedCount, 1);
    assert.equal(lagging.snapshot().droppedCount, 1);

    laggingChannel.dispatch({ type: 'clear', generation: 1, sequence: 0,
      clearId: database.clearId, clearBoundary: database.clearBoundary });
    await new Promise(resolve => globalThis.setTimeout(resolve, 80));
    assert.equal(lagging.snapshot().queuedCount, 1);
    assert.equal(lagging.snapshot().droppedCount, 1);

    initialization.resolve();
    await starting;
    lagging.resume();
    await lagging.refresh();
    assert.equal(await lagging.flush(), true);
    assert.deepEqual(database.records.map(record => record.operationNumber ?? record.operation), ['file.update', 2]);
    assert.equal(new Set(database.records.map(record => record.sequence)).size, 2);
  } finally {
    initialization.resolve();
    clearer.dispose(); lagging.dispose(); writer.dispose();
    if (originalDescriptor) Object.defineProperty(globalThis, 'BroadcastChannel', originalDescriptor);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('does not reload all rows for hidden appends and loads the latest rows on activation', async () => {
  const database = new MemoryLogDatabase();
  database.records = Array.from({ length: 10_000 }, (_, index) => ({
    id: `row-${index}`, timestamp: new Date(index).toISOString(), level: 'INFO', category: 'Workspace',
    event: 'workspace.operation.result', message: 'workspace.start', sessionId: 'test-session',
    operation: 'workspace.start', outcome: 'success', operationNumber: index, sequence: index + 1
  } as LogRecord));
  database.nextSequence = 10_001;
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    for (let batch = 0; batch < 4; batch += 1) {
      for (let index = 0; index < 100; index += 1) {
        service.logger.emit({ event: 'workspace.operation.result', level: 'INFO', operation: 'workspace.start', outcome: 'success', operationNumber: 10_000 + batch * 100 + index });
      }
      assert.equal(await service.flush(), true);
    }
    assert.equal(database.contentLoads, 0);
    service.setVisible(true);
    await new Promise(resolve => globalThis.setTimeout(resolve, 0));
    assert.equal(database.contentLoads, 1);
    assert.equal(service.snapshot().records.length, 10_000);
    assert.equal(service.snapshot().records.at(-1)?.operationNumber, 10_399);
  } finally { service.dispose(); }
});

test('reports persistence failure and drops the failed batch instead of throwing', async () => {
  const database = new MemoryLogDatabase();
  database.failAppend = true;
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    service.logger.emit({ event: 'drive.http.result', level: 'ERROR', operation: 'file.read', method: 'GET', status: 0, outcome: 'failure', code: 'network' });
    assert.equal(await service.flush(), false);
    assert.equal(service.snapshot().queuedCount, 0);
    assert.equal(service.snapshot().droppedCount, 1);
    assert.equal(service.snapshot().persistenceAvailable, false);
  } finally { service.dispose(); }
});

test('keeps only the latest 10,000 rows after 100,000 writes', async () => {
  const database = new MemoryLogDatabase();
  const service = createDeveloperLogService(database);
  try {
    await service.start();
    for (let batch = 0; batch < 100; batch += 1) {
      for (let index = 0; index < 1_000; index += 1) {
        service.logger.emit({ event: 'workspace.operation.result', level: 'TRACE', operation: 'workspace.start', outcome: 'success', operationNumber: batch * 1_000 + index });
      }
      assert.equal(await service.flush(), true);
    }
    assert.equal(database.records.length, 10_000);
    assert.equal(database.records[0].operationNumber, 90_000);
    assert.equal(database.records.at(-1)?.operationNumber, 99_999);
  } finally { service.dispose(); }
});
