import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeveloperLogger, createSafeLogRecord, serializeLogRecord, type LogRecord } from '@guitardsl/logging';
import type { GoogleOAuth } from '../../src/auth/googleOAuth';
import { GoogleDriveApi } from '../../src/storage/googleDrive';
import { DriveAppDataStore } from '../../src/storage/driveAppData';

test('Drive file HTTP records share correlation IDs and omit private request and response data', async () => {
  const records: LogRecord[] = [];
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174010' });
  const api = new GoogleDriveApi({ tokenForRequest: () => 'private-access-token' } as unknown as GoogleOAuth, logger);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.searchParams.has('alt')) return new Response('private score source', { status: 200 });
    return new Response(JSON.stringify({
      id: 'private-drive-file-id', name: 'private-song.guitardsl', mimeType: 'text/plain', version: '1',
      modifiedTime: 'private-modified-time', parents: ['private-folder-id'], trashed: false
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const result = await api.getFile('private-drive-file-id');
    assert.equal(result.source, 'private score source');
  } finally { globalThis.fetch = originalFetch; }

  const privateValues = ['private-access-token', 'private-drive-file-id', 'private-song.guitardsl', 'private-folder-id', 'private score source', 'private-modified-time', 'Authorization'];
  const serialized = JSON.stringify(records);
  for (const value of privateValues) assert.equal(serialized.includes(value), false, value);
  assert.equal(records.length, 12);
  const groups = new Map<string, LogRecord[]>();
  for (const record of records) {
    assert.equal(record.sessionId, '123e4567-e89b-12d3-a456-426614174010');
    const group = groups.get(record.correlationId!) ?? [];
    group.push(record);
    groups.set(record.correlationId!, group);
  }
  assert.equal(groups.size, 1);
  for (const group of groups.values()) {
    assert.equal(group.length, 12);
    assert.equal(group.filter(record => record.category === 'DriveHTTP' && record.outcome === 'started').length, 3);
    assert.equal(group.filter(record => record.category === 'DriveHTTP' && record.outcome === 'success').length, 3);
    assert.equal(group.filter(record => record.category === 'DriveFiles' && record.outcome === 'started').length, 3);
    assert.equal(group.filter(record => record.category === 'DriveFiles' && record.outcome === 'success').length, 3);
  }
});

test('a caller Drive operation context propagates through metadata, content, and verified metadata', async () => {
  const records: LogRecord[] = [];
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174013' });
  const api = new GoogleDriveApi({ tokenForRequest: () => 'private-access-token' } as unknown as GoogleOAuth, logger);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.searchParams.has('alt')) return new Response('private score source', { status: 200 });
    return new Response(JSON.stringify({
      id: 'private-drive-file-id', name: 'private-song.guitardsl', mimeType: 'text/plain', version: '1',
      modifiedTime: 'private-time', parents: ['private-folder-id'], trashed: false
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const context = { correlationId: '123e4567-e89b-12d3-a456-426614174015', generation: 7, operationNumber: 42 };
  try { await api.getFile('private-drive-file-id', undefined, () => true, context); }
  finally { globalThis.fetch = originalFetch; }

  assert.equal(records.length, 12);
  assert.ok(records.every(record => record.correlationId === context.correlationId
    && record.generation === 7 && record.operationNumber === 42));
  assert.equal(JSON.stringify(records).includes('private-access-token'), false);
});

test('Drive appData communications use their own category and safe operation names', async () => {
  const records: LogRecord[] = [];
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174011' });
  const auth = { tokenForRequest: () => 'private-appdata-token' } as unknown as GoogleOAuth;
  const store = new DriveAppDataStore(auth, async () => new Response(JSON.stringify({ files: [] }), { status: 200 }), logger);
  assert.equal(await store.load(), undefined);
  assert.deepEqual(records.map(record => record.category), ['DriveHTTP', 'DriveAppData', 'DriveHTTP', 'DriveAppData']);
  assert.ok(records.every(record => record.operation === 'appdata.read'));
  assert.equal(JSON.stringify(records).includes('private-appdata-token'), false);
});

test('appData comparison and notice diagnostics accept only typed equality and state flags', () => {
  const sessionId = '123e4567-e89b-12d3-a456-426614174020';
  const record = createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.write',
    outcome: 'success', code: 'network', stage: 'compare', equalDesired: false, equalBaseline: true,
    equalLastPossiblySent: false, appDataChoice: 'local', pending: true, unknownOutcome: true,
    readAttempt: 1, retries: 2, retryReason: 'version-drift', correlationId: sessionId }, sessionId);
  assert.equal(record?.equalBaseline, true);
  assert.equal(record?.pending, true);
  assert.equal(record?.unknownOutcome, true);
  assert.equal(record?.appDataChoice, 'local');
  assert.equal(record?.readAttempt, 1);
  assert.equal(record?.retryReason, 'version-drift');
  assert.equal(record && serializeLogRecord(record).includes('equal_baseline=true'), true);
  assert.equal(record && serializeLogRecord(record).includes('appdata_choice=local'), true);
  assert.equal(record && serializeLogRecord(record).includes('read_attempt=1'), true);
  assert.equal(record && serializeLogRecord(record).includes('retry_reason=version-drift'), true);
  assert.equal(createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.write',
    stage: 'compare', equalDesired: 'private state' as unknown as boolean, correlationId: sessionId }, sessionId), undefined);
  assert.equal(createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.write',
    stage: 'private-file-id' as never, correlationId: sessionId }, sessionId), undefined);
  assert.equal(createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.restore',
    stage: 'selection', appDataChoice: 'account-a' as never, correlationId: sessionId }, sessionId), undefined);
  assert.equal(createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.read',
    readAttempt: 3, correlationId: sessionId }, sessionId), undefined);
  assert.equal(createSafeLogRecord({ event: 'drive.appdata.result', level: 'WARN', operation: 'appdata.read',
    retryReason: 'private-error' as never, correlationId: sessionId }, sessionId), undefined);
});

test('stable appData read logs HTTP and version-drift retries with the sequence attempt and shared correlation', async () => {
  const records: LogRecord[] = [];
  const correlationId = '123e4567-e89b-12d3-a456-426614174024';
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174025' });
  const file = { id: 'private-state-file', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
    createdTime: 'private-time', version: '1', modifiedTime: 'private-time' };
  const state = { schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked', openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: [] };
  let metadataReads = 0;
  let mediaReads = 0;
  const store = new DriveAppDataStore(
    { tokenForRequest: () => 'private-appdata-token' } as unknown as GoogleOAuth,
    async input => {
      const url = new URL(String(input));
      if (url.searchParams.get('alt') === 'media') {
        mediaReads += 1;
        return new Response(JSON.stringify(state), { status: 200 });
      }
      metadataReads += 1;
      if (metadataReads === 1) return new Response('{}', { status: 503 });
      const version = metadataReads === 2 ? '1' : '2';
      return new Response(JSON.stringify({ ...file, version, modifiedTime: `time-${version}` }), { status: 200 });
    }, logger
  );

  assert.equal((await store.readFile(file.id, undefined, 1, undefined, { correlationId }))?.state.schemaVersion, 1);
  const decisions = records.filter(record => record.event === 'drive.appdata.result' && record.outcome === 'retry');
  assert.deepEqual(decisions.map(record => ({ readAttempt: record.readAttempt, retries: record.retries, retryReason: record.retryReason })), [
    { readAttempt: 0, retries: 1, retryReason: 'http-failure' },
    { readAttempt: 1, retries: 2, retryReason: 'version-drift' }
  ]);
  const requestStarts = records.filter(record => record.event === 'drive.http.result' && record.operation === 'appdata.read'
    && record.outcome === 'started');
  assert.deepEqual(requestStarts.reduce<Record<number, number>>((counts, record) => {
    counts[record.readAttempt!] = (counts[record.readAttempt!] ?? 0) + 1;
    return counts;
  }, {}), { 0: 1, 1: 3, 2: 3 });
  assert.ok(requestStarts.every(record => record.retries === record.readAttempt));
  assert.ok(records.every(record => record.correlationId === correlationId));
  assert.equal(metadataReads, 5);
  assert.equal(mediaReads, 2);
  for (const privateValue of ['private-appdata-token', 'private-state-file', 'guitardsl-state-v1.json', 'private-time']) {
    assert.equal(JSON.stringify(records).includes(privateValue), false, privateValue);
  }
});

test('appData read shares its runtime correlation ID with all HTTP and readback requests', async () => {
  const records: LogRecord[] = [];
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174014' });
  const file = { id: 'private-state-file', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
    createdTime: 'private-time', version: '1', modifiedTime: 'private-time' };
  const state = { schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked', openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: [] };
  const store = new DriveAppDataStore(
    { tokenForRequest: () => 'private-appdata-token' } as unknown as GoogleOAuth,
    async input => {
      const url = new URL(String(input));
      if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(state), { status: 200 });
      if (url.searchParams.has('q')) return new Response(JSON.stringify({ files: [file] }), { status: 200 });
      return new Response(JSON.stringify(file), { status: 200 });
    }, logger
  );
  assert.equal((await store.load())?.file.id, 'private-state-file');
  assert.equal(new Set(records.map(record => record.correlationId)).size, 1);
  assert.equal(records.filter(record => record.category === 'DriveHTTP' && record.outcome === 'started').length, 4);
  assert.equal(records.filter(record => record.category === 'DriveAppData' && record.outcome === 'success').length, 5);
  const serialized = JSON.stringify(records);
  for (const privateValue of ['private-appdata-token', 'private-state-file', 'guitardsl-state-v1.json', 'private-time']) {
    assert.equal(serialized.includes(privateValue), false, privateValue);
  }
});

test('Drive appData records an HTTP status and stale-generation reason when a response arrives late', async () => {
  const records: LogRecord[] = [];
  const logger = createDeveloperLogger(record => records.push(record), { sessionId: '123e4567-e89b-12d3-a456-426614174012' });
  let current = true;
  const store = new DriveAppDataStore(
    { tokenForRequest: () => 'private-appdata-token' } as unknown as GoogleOAuth,
    async () => { current = false; return new Response(JSON.stringify({ files: [] }), { status: 200 }); }, logger
  );
  await assert.rejects(store.load(() => current), { name: 'AbortError' });

  const serialized = JSON.stringify(records);
  assert.equal(serialized.includes('private-appdata-token'), false);
  assert.equal(records.length, 4);
  const correlationIds = new Set(records.map(record => record.correlationId));
  assert.equal(correlationIds.size, 1);
  assert.ok(records.some(record => record.category === 'DriveHTTP' && record.outcome === 'stale'
    && record.status === 200 && record.code === 'generation-mismatch'));
  assert.ok(records.some(record => record.category === 'DriveAppData' && record.outcome === 'stale'
    && record.status === 200 && record.code === 'generation-mismatch'));
});
