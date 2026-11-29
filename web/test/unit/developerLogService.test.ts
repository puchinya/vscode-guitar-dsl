import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LogRecord } from '@guitardsl/logging';
import type { AppendResult, DeveloperLogDatabase, DeveloperLogDatabaseState } from '../../src/logging/developerLogDatabase';
import { createDeveloperLogService, LOG_QUEUE_LIMIT } from '../../src/logging/developerLogService';

class MemoryLogDatabase implements DeveloperLogDatabase {
  generation = 0;
  nextSequence = 1;
  records: LogRecord[] = [];
  failAppend = false;

  async load(limit: number): Promise<DeveloperLogDatabaseState> {
    const records = this.records.slice(-limit);
    return { generation: this.generation, count: this.records.length, latestSequence: this.nextSequence - 1, records };
  }

  async append(generation: number, records: readonly LogRecord[]): Promise<AppendResult> {
    if (generation !== this.generation) return { kind: 'stale', generation: this.generation };
    if (this.failAppend) throw new DOMException('fixture storage failure', 'UnknownError');
    for (const record of records) this.records.push({ ...record, sequence: this.nextSequence++ });
    if (this.records.length > 10_000) this.records = this.records.slice(-10_000);
    return { kind: 'committed', generation: this.generation, latestSequence: this.nextSequence - 1, count: this.records.length };
  }

  async clear(): Promise<number> {
    this.generation += 1;
    this.records = [];
    return this.generation;
  }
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
