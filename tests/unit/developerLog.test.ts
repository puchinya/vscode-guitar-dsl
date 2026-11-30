import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { createSafeLogRecord, createDeveloperLogger, serializeLogRecord, MAX_LOG_RECORD_CHARACTERS } from '@guitardsl/logging';

describe('Developer Log event boundary', () => {
it('uses fixed categories and ignores unapproved content fields', () => {
  let record: ReturnType<typeof createSafeLogRecord>;
  const logger = createDeveloperLogger(value => { record = value; }, { sessionId: '123e4567-e89b-12d3-a456-426614174000', now: () => 1_700_000_000_000 });
  logger.emit({
    event: 'drive.http.result', level: 'INFO', operation: 'file.read', method: 'GET', status: 200,
    durationMs: 18, retries: 0, outcome: 'success', correlationId: '123e4567-e89b-12d3-a456-426614174001',
    ...({ message: 'Bearer SECRET_TOKEN', url: 'https://example.test/?email=private@example.test', responseBody: 'score text' } as object)
  } as Parameters<typeof logger.emit>[0]);

  assert.equal(record!.category, 'DriveHTTP');
  assert.equal(record!.sessionId, '123e4567-e89b-12d3-a456-426614174000');
  assert.equal(record!.correlationId, '123e4567-e89b-12d3-a456-426614174001');
  const serialized = JSON.stringify(record);
  for (const privateValue of ['SECRET_TOKEN', 'private@example.test', 'score text', 'https://example.test']) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.equal(serializeLogRecord(record!).includes('\n'), false);
});

it('rejects unsafe fields and keeps each rendered record within the limit', () => {
  assert.equal(createSafeLogRecord({ event: 'app.started', level: 'INFO', operation: 'app.start' }, 'access-token-value'), undefined);
  assert.equal(createSafeLogRecord({ event: 'drive.http.result', level: 'INFO', operation: 'file.read', method: 'GET', status: 900 }, '123e4567-e89b-12d3-a456-426614174000'), undefined);
  const record = createSafeLogRecord({
    event: 'drive.http.result', level: 'INFO', operation: 'file.read', method: 'GET', status: 200,
    outcome: 'success', correlationId: '123e4567-e89b-12d3-a456-426614174001'
  }, '123e4567-e89b-12d3-a456-426614174000', 1_700_000_000_000);
  assert.ok(record);
  assert.ok(serializeLogRecord(record).length <= MAX_LOG_RECORD_CHARACTERS);
});
});
