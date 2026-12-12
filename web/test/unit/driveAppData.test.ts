import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleOAuth } from '../../src/auth/googleOAuth';
import {
  DEFAULT_DRIVE_APPDATA_STATE, DRIVE_APPDATA_FILE_NAME, DRIVE_APPDATA_MIME_TYPE,
  DriveAppDataError, DriveAppDataReadbackError, DriveAppDataStore, DriveAppDataUnknownOutcomeTracker,
  validateDriveAppDataState, validatePendingDriveAppData,
  type DriveAppDataFile, type DriveAppDataState
} from '../../src/storage/driveAppData';

const file = (id: string, version = '1', createdTime = '2026-01-01T00:00:00Z'): DriveAppDataFile => ({
  id, name: DRIVE_APPDATA_FILE_NAME, mimeType: DRIVE_APPDATA_MIME_TYPE, createdTime, version, modifiedTime: `time-${version}`
});
const state: DriveAppDataState = {
  ...DEFAULT_DRIVE_APPDATA_STATE,
  selectedFolderId: 'folder-1', folderPrompt: 'completed', openDriveFileIds: ['score-1'],
  activeDriveFileId: 'score-1', recentDriveFileIds: ['score-1']
};
const auth = { tokenForRequest: () => 'test-token' } as unknown as GoogleOAuth;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

test('appData state validates the exact schema and bounds unique file references', () => {
  const normalized = validateDriveAppDataState({
    ...state,
    openDriveFileIds: [...Array.from({ length: 35 }, (_, index) => `id-${index}`), 'id-1'],
    recentDriveFileIds: [...Array.from({ length: 55 }, (_, index) => `recent-${index}`)]
  });
  assert.equal(normalized.openDriveFileIds.length, 30);
  assert.equal(normalized.openDriveFileIds.filter(id => id === 'id-1').length, 1);
  assert.equal(normalized.recentDriveFileIds.length, 50);
  assert.throws(() => validateDriveAppDataState({ ...state, accessToken: 'never-allowed' }), error =>
    error instanceof DriveAppDataError && error.code === 'invalid-state');
  assert.throws(() => validateDriveAppDataState({ ...state, schemaVersion: 2 }), error =>
    error instanceof DriveAppDataError && error.code === 'unsupported-version');
  assert.throws(() => validateDriveAppDataState({ ...state, openDriveFileIds: [3] }), error =>
    error instanceof DriveAppDataError && error.code === 'invalid-state');
});

test('pending Drive metadata is account-bound and rejects source, credentials, and unknown fields', () => {
  const pending = { schemaVersion: 1, accountId: 'account-a', state, updatedAt: 1 };
  assert.deepEqual(validatePendingDriveAppData(pending, 'account-a'), pending);
  for (const value of [
    { ...pending, accountId: 'account-b' },
    { ...pending, accessToken: 'secret' },
    { ...pending, source: 'title: secret' },
    { ...pending, state: { ...state, draft: 'title: secret' } },
    { ...pending, updatedAt: Number.NaN }
  ]) {
    assert.throws(() => validatePendingDriveAppData(value, 'account-a'), error =>
      error instanceof DriveAppDataError && error.code === 'invalid-state');
  }
});

test('pending Drive metadata accepts the strict v2 recovery schema and rejects invalid comparison and notice fields', () => {
  const pending = {
    schemaVersion: 2, accountId: 'account-a', state, confirmedBaseline: null, lastPossiblySent: state,
    firstUnsyncedAt: 2, lastNotifiedCause: 'network' as const, updatedAt: 3
  };
  assert.deepEqual(validatePendingDriveAppData(pending, 'account-a'), pending);
  for (const value of [
    { ...pending, comparison: 'private state' },
    { ...pending, lastNotifiedCause: 'private error' },
    { ...pending, firstUnsyncedAt: Number.NaN },
    { ...pending, confirmedBaseline: { ...state, token: 'secret' } },
    { ...pending, accountId: 'account-b' }
  ]) {
    assert.throws(() => validatePendingDriveAppData(value, 'account-a'), error =>
      error instanceof DriveAppDataError && error.code === 'invalid-state');
  }
});

test('a stale unknown appData completion cannot replace the current account owner', () => {
  const tracker = new DriveAppDataUnknownOutcomeTracker<object>();
  const driveA = {};
  const driveB = {};
  const accountA = { accountId: 'account-a', drive: driveA, generation: 3 };
  const accountB = { accountId: 'account-b', drive: driveB, generation: 5 };

  tracker.markIfCurrent(accountA, accountA);
  assert.equal(tracker.has(accountA), true);
  tracker.markIfCurrent(accountB, accountB);
  assert.equal(tracker.has(accountB), true);

  tracker.markIfCurrent(accountA, accountB);
  assert.equal(tracker.has(accountB), true);
  assert.equal(tracker.has(accountA), false);
  tracker.clearIfOwner(accountA);
  assert.equal(tracker.has(accountB), true);
});

test('appData GET retries transient failures at most twice and does not retry unauthorized responses', async () => {
  let transientCalls = 0;
  const retrying = new DriveAppDataStore(auth, async () => {
    transientCalls += 1;
    return transientCalls === 1 ? new Response('', { status: 503 }) : json({ files: [] });
  });
  assert.equal(await retrying.load(), undefined);
  assert.equal(transientCalls, 2);

  let unauthorizedCalls = 0;
  const unauthorized = new DriveAppDataStore(auth, async () => {
    unauthorizedCalls += 1;
    return new Response('', { status: 401 });
  });
  await assert.rejects(unauthorized.load(), error => error instanceof DriveAppDataError
    && error.code === 'permission' && error.status === 401);
  assert.equal(unauthorizedCalls, 1);
});

test('appData discovery paginates exact appDataFolder and trashed=false filters and picks the oldest duplicate', async () => {
  const originalFetch = globalThis.fetch;
  const calls: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input)); calls.push(url);
    if (url.pathname.endsWith('/files') && url.searchParams.get('alt') !== 'media') {
      assert.equal(url.searchParams.get('spaces'), 'appDataFolder');
      assert.match(url.searchParams.get('q') ?? '', /name='guitardsl-state-v1\.json' and trashed=false/);
      return calls.filter(item => item.pathname.endsWith('/files') && !item.searchParams.has('alt')).length === 1
        ? json({ nextPageToken: 'next', files: [file('newer', '2', '2026-02-01T00:00:00Z')] })
        : json({ files: [file('older', '1', '2026-01-01T00:00:00Z'), { ...file('wrong-mime'), mimeType: 'text/plain' }] });
    }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(state));
    return json(file('older'));
  };
  try {
    const snapshot = await new DriveAppDataStore(auth).load();
    assert.equal(snapshot?.file.id, 'older');
    assert.equal(snapshot?.duplicateCount, 2);
    assert.equal(calls[0].searchParams.get('pageToken'), null);
    assert.equal(calls[1].searchParams.get('pageToken'), 'next');
  } finally { globalThis.fetch = originalFetch; }
});

test('first missing appData state is created once in appDataFolder and read back', async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: URL; method: string; body?: BodyInit | null }[] = [];
  const order: string[] = [];
  let created = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body });
    if (method === 'POST') order.push('post');
    if (url.pathname.endsWith('/files') && method === 'GET') return json({ files: created ? [file('state-1')] : [] });
    if (url.pathname.endsWith('/files') && method === 'POST') {
      created = true;
      const body = String(await new Response(init?.body).text());
      assert.match(body, /"parents":\["appDataFolder"\]/);
      assert.match(body, /guitardsl-state-v1\.json/);
      assert.match(body, /application\/json/);
      return json({ id: 'state-1' });
    }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(state));
    return json(file('state-1'));
  };
  try {
    const snapshot = await new DriveAppDataStore(auth).loadOrCreate(state, false, undefined, undefined, {
      beforeCreate: async () => { order.push('pending'); },
      beforePost: async () => { order.push('before-post'); }
    });
    assert.equal(snapshot.file.id, 'state-1');
    assert.deepEqual(order, ['pending', 'before-post', 'post']);
    assert.equal(calls.filter(call => call.method === 'POST').length, 1);
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('initial appData POST send hook runs at the request boundary and refusal clears only its attempt', async () => {
  let posts = 0;
  let rejectedStatus: number | undefined;
  const store = new DriveAppDataStore(auth, async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/files') && init?.method === 'POST') { posts += 1; return json({}, 403); }
    return json({ files: [] });
  });
  await assert.rejects(store.loadOrCreate(state, true, undefined, undefined, {
    beforeCreate: async () => {},
    beforePost: async () => {},
    onPostRejected: async status => { rejectedStatus = status; }
  }), error => error instanceof DriveAppDataError && error.code === 'permission' && error.status === 403);
  assert.equal(posts, 1);
  assert.equal(rejectedStatus, 403);

  let blockedPosts = 0;
  const blockedStore = new DriveAppDataStore(auth, async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/files') && init?.method === 'POST') blockedPosts += 1;
    return json({ files: [] });
  });
  await assert.rejects(blockedStore.loadOrCreate(state, true, undefined, undefined, {
    beforePost: async () => { throw new Error('pending journal unavailable'); }
  }), /pending journal unavailable/);
  assert.equal(blockedPosts, 0);
});

test('a timed out initial appData POST is read back once and never repeated', async () => {
  const originalFetch = globalThis.fetch;
  let posts = 0;
  let lists = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/files') && init?.method === 'POST') { posts += 1; return new Response('', { status: 408 }); }
    if (url.pathname.endsWith('/files')) { lists += 1; return json({ files: [] }); }
    return json(file('unreachable'));
  };
  try {
    await assert.rejects(new DriveAppDataStore(auth).loadOrCreate(state), error => error instanceof DriveAppDataError && error.code === 'unknown-outcome');
    assert.equal(posts, 1);
    assert.equal(lists, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('uncertain initial create reconciles with one list and never repeats POST', async () => {
  const originalFetch = globalThis.fetch;
  let posts = 0; let lists = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/files') && init?.method === 'POST') { posts += 1; throw new TypeError('network lost'); }
    if (url.pathname.endsWith('/files')) { lists += 1; return json({ files: lists > 1 ? [file('created-before-timeout')] : [] }); }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(state));
    return json(file('created-before-timeout'));
  };
  try {
    const snapshot = await new DriveAppDataStore(auth).loadOrCreate(state);
    assert.equal(snapshot.file.id, 'created-before-timeout');
    assert.equal(posts, 1);
    assert.equal(lists, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('normal appData updates PATCH the same file and require matching readback', async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: URL; method: string }[] = [];
  let version = '1'; let remoteState = state;
  const next = { ...state, openDriveFileIds: ['score-1', 'score-2'], recentDriveFileIds: ['score-2', 'score-1'] };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); const method = init?.method ?? 'GET'; calls.push({ url, method });
    if (method === 'PATCH') { remoteState = JSON.parse(String(init?.body)) as DriveAppDataState; version = '2'; return json(file('state-1', version)); }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(remoteState));
    return json(file('state-1', version));
  };
  try {
    const baseline = { file: file('state-1'), state, duplicateCount: 1 };
    const result = await new DriveAppDataStore(auth).update(baseline, next);
    assert.equal(result.kind, 'saved');
    assert.equal(result.snapshot.file.id, 'state-1');
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);
    assert.match(calls.find(call => call.method === 'PATCH')!.url.href, /upload\/drive\/v3\/files\/state-1\?uploadType=media/);
    assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('PATCH send evidence hooks run only after preflight and can block the request', async () => {
  let preflightCalls = 0;
  let beforePatchCalls = 0;
  let patchCalls = 0;
  const store = new DriveAppDataStore(auth, async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') { patchCalls += 1; return json(file('state-1', '2')); }
    preflightCalls += 1;
    return json(file('state-1'), preflightCalls <= 3 ? 503 : 200);
  });
  await assert.rejects(store.update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' }, {
    beforePatch: async () => { beforePatchCalls += 1; }
  }), error => error instanceof DriveAppDataError && error.status === 503);
  assert.equal(preflightCalls, 3);
  assert.equal(beforePatchCalls, 0);
  assert.equal(patchCalls, 0);

  const blocked = new DriveAppDataStore(auth, async (_input, init) => {
    if (init?.method === 'PATCH') patchCalls += 1;
    return json(file('state-1'));
  });
  await assert.rejects(blocked.update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' }, {
    beforePatch: async () => { throw new Error('pending journal unavailable'); }
  }), /pending journal unavailable/);
  assert.equal(patchCalls, 0);
});

test('only definitive PATCH refusals clear the attempt send evidence', async () => {
  for (const patchStatus of [400, 401, 403, 412, 429, 500]) {
    let patchCalls = 0;
    const rejectedStatuses: number[] = [];
    let settled = false;
    const store = new DriveAppDataStore(auth, async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === 'PATCH') { patchCalls += 1; return json({}, patchStatus); }
      if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(state));
      return json(file('state-1'));
    });
    const options = {
      beforePatch: async () => {},
      onPatchRejected: async (status: number) => { rejectedStatuses.push(status); },
      onPatchSettled: () => { settled = true; }
    };
    const operation = store.update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' }, options);
    if (patchStatus === 412) {
      assert.equal((await operation).kind, 'conflict');
    } else {
      await assert.rejects(operation, error => error instanceof DriveAppDataError);
    }
    assert.equal(patchCalls, 1);
    assert.deepEqual(rejectedStatuses, patchStatus === 400 || patchStatus === 401 || patchStatus === 403 || patchStatus === 412
      ? [patchStatus] : []);
    assert.equal(settled, patchStatus === 400 || patchStatus === 401 || patchStatus === 403 || patchStatus === 412);
  }
});

test('uncertain appData writes retain readback permission status separately from write certainty', async () => {
  for (const patchStatus of [200, 500]) for (const readStatus of [401, 403]) {
    let patches = 0;
    let mediaReads = 0;
    const store = new DriveAppDataStore(auth, async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === 'PATCH') {
        patches += 1;
        return patchStatus === 500 ? json({}, 500) : json(file('state-1', '2'));
      }
      if (url.searchParams.get('alt') === 'media') {
        mediaReads += 1;
        return new Response('', { status: readStatus });
      }
      return json(file('state-1', '1'));
    });
    await assert.rejects(store.update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' }), error =>
      error instanceof DriveAppDataReadbackError && error.writeOutcomeUnknown
        && error.readError instanceof DriveAppDataError && error.readError.code === 'permission'
        && error.readError.status === readStatus);
    assert.equal(patches, 1);
    assert.equal(mediaReads, 1);
  }
});

test('stable appData reads share three attempts across version drift and transient HTTP failures', async () => {
  let metadataReads = 0;
  let mediaReads = 0;
  const store = new DriveAppDataStore(auth, async input => {
    const url = new URL(String(input));
    if (url.searchParams.get('alt') === 'media') {
      mediaReads += 1;
      return mediaReads === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify(state));
    }
    metadataReads += 1;
    const version = metadataReads <= 2 ? '1' : '2';
    return json(file('state-1', version));
  });
  const result = await store.readFile('state-1');
  assert.deepEqual(result.state, state);
  assert.equal(metadataReads, 5);
  assert.equal(mediaReads, 3);
});

test('stable appData retries each transient GET failure only between sequences and preserves its final cause', async () => {
  for (const failure of [
    { name: '429', status: 429, code: 'http' as const, timeout: false },
    { name: '503', status: 503, code: 'http' as const, timeout: false },
    { name: 'timeout', status: undefined, code: 'timeout' as const, timeout: true }
  ]) {
    const originalSetTimeout = globalThis.setTimeout;
    const originalDateNow = Date.now;
    let virtualNow = originalDateNow();
    const backoffSegments: number[] = [];
    let pendingBackoff = 0;
    let timeoutCalls = 0;
    let requests = 0;
    Date.now = () => virtualNow;
    globalThis.setTimeout = ((handler: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      const delayMs = Number(delay ?? 0);
      if (delayMs === 15_000) {
        timeoutCalls += 1;
        if (pendingBackoff > 0) {
          backoffSegments.push(pendingBackoff);
          pendingBackoff = 0;
        }
      } else if (delayMs > 0 && delayMs <= 25) {
        pendingBackoff += delayMs;
      }
      return originalSetTimeout(() => {
        virtualNow += delayMs;
        handler(...args);
      }, 0);
    }) as typeof globalThis.setTimeout;

    try {
      const store = new DriveAppDataStore(auth, async (_input, init) => {
        requests += 1;
        if (failure.timeout) {
          if (init?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
          await new Promise<never>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true });
          });
        }
        return new Response('', { status: failure.status });
      });

      await assert.rejects(store.readFile('state-1'), error => {
        assert.ok(error instanceof DriveAppDataError);
        assert.equal(error.code, failure.code);
        assert.equal(error.status, failure.status);
        return true;
      });
      assert.equal(requests, 3, `${failure.name} should fail once in each stable-read sequence`);
      assert.equal(timeoutCalls, 3, `${failure.name} should make one GET per sequence`);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      Date.now = originalDateNow;
    }

    if (pendingBackoff > 0) backoffSegments.push(pendingBackoff);
    assert.deepEqual(backoffSegments, [250, 500], `${failure.name} should use only the shared 250ms/500ms backoff`);
  }
});

test('a stale appData read stops during the shared retry wait', async () => {
  let current = true;
  let calls = 0;
  const store = new DriveAppDataStore(auth, async () => {
    calls += 1;
    current = false;
    return new Response('', { status: 503 });
  });
  await assert.rejects(store.readFile('state-1', 'test-token', 1, () => current), error =>
    error instanceof DOMException && error.name === 'AbortError');
  assert.equal(calls, 1);
});

test('a late appData PATCH response is rejected as stale without starting an uncertain-outcome readback', async () => {
  let current = true;
  const calls: string[] = [];
  const store = new DriveAppDataStore(auth, async (_input, init) => {
    const method = init?.method ?? 'GET';
    calls.push(method);
    if (method === 'PATCH') {
      current = false;
      return json(file('state-1', '2'));
    }
    return json(file('state-1'));
  });
  await assert.rejects(store.update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' }, {
    shouldContinue: () => current
  }), error => error instanceof DOMException && error.name === 'AbortError');
  assert.deepEqual(calls, ['GET', 'PATCH']);
});

test('a version conflict is returned before PATCH and includes the current state', async () => {
  const originalFetch = globalThis.fetch;
  let patches = 0;
  const latest = { ...state, folderPrompt: 'deferred' as const };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') patches += 1;
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(latest));
    return json(file('state-1', '2'));
  };
  try {
    const result = await new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'completed' });
    assert.equal(result.kind, 'conflict');
    assert.equal(result.latest.state.folderPrompt, 'deferred');
    assert.equal(patches, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('an appData metadata-only version change rebases the baseline and performs one verified PATCH', async () => {
  const originalFetch = globalThis.fetch;
  let version = '2';
  let remoteState = state;
  let patches = 0;
  const next = { ...state, folderPrompt: 'deferred' as const };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') {
      patches += 1;
      remoteState = JSON.parse(String(init.body)) as DriveAppDataState;
      version = '3';
      return json(file('state-1', version));
    }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(remoteState));
    return json(file('state-1', version));
  };
  try {
    const result = await new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, next);
    assert.equal(result.kind, 'saved');
    assert.equal(result.snapshot.state.folderPrompt, 'deferred');
    assert.equal(patches, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('an appData version change already containing the desired state is saved without PATCH', async () => {
  const originalFetch = globalThis.fetch;
  let patches = 0;
  const desired = { ...state, folderPrompt: 'deferred' as const };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') patches += 1;
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(desired));
    return json(file('state-1', '2'));
  };
  try {
    const result = await new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, desired);
    assert.equal(result.kind, 'saved');
    assert.equal(result.snapshot.state.folderPrompt, 'deferred');
    assert.equal(patches, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('an appData read that spans metadata versions retries the read until it is stable', async () => {
  const originalFetch = globalThis.fetch;
  let metadataReads = 0;
  let patches = 0;
  let remoteState = state;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') { patches += 1; remoteState = { ...state, folderPrompt: 'deferred' }; return json({ id: 'state-1' }); }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(remoteState));
    metadataReads += 1;
    return json(file('state-1', metadataReads < 3 ? '2' : '3'));
  };
  try {
    const result = await new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'deferred' });
    assert.equal(result.kind, 'saved');
    assert.equal(result.snapshot.state.folderPrompt, 'deferred');
    assert.equal(patches, 1);
    assert.ok(metadataReads >= 7);
  } finally { globalThis.fetch = originalFetch; }
});

test('a lost PATCH response is reconciled once and is never automatically resent', async () => {
  const originalFetch = globalThis.fetch;
  let patches = 0; let remoteState = state;
  const next = { ...state, openDriveFileIds: ['score-1', 'score-2'] };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') { patches += 1; remoteState = JSON.parse(String(init.body)) as DriveAppDataState; return json({}, 500); }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(remoteState));
    return json(file('state-1', patches ? '2' : '1'));
  };
  try {
    const result = await new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, next);
    assert.equal(result.kind, 'saved');
    assert.equal(patches, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('an uncertain appData update with a different readback stays unknown instead of opening a conflict', async () => {
  const originalFetch = globalThis.fetch;
  let patches = 0;
  const remoteState = { ...state, folderPrompt: 'deferred' as const };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'PATCH') { patches += 1; return json({}, 500); }
    if (url.searchParams.get('alt') === 'media') return new Response(JSON.stringify(remoteState));
    return json(file('state-1', patches ? '2' : '1'));
  };
  try {
    await assert.rejects(new DriveAppDataStore(auth).update({ file: file('state-1'), state, duplicateCount: 1 }, { ...state, folderPrompt: 'completed' }), error =>
      error instanceof DriveAppDataError && error.code === 'unknown-outcome');
    assert.equal(patches, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('malformed and unknown remote state is not replaced with a new file', async () => {
  const originalFetch = globalThis.fetch;
  let posts = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/files') && init?.method === 'POST') { posts += 1; return json({ id: 'unexpected' }); }
    if (url.pathname.endsWith('/files')) return json({ files: [file('existing')] });
    if (url.searchParams.get('alt') === 'media') return new Response('{broken');
    return json(file('existing'));
  };
  try {
    await assert.rejects(new DriveAppDataStore(auth).loadOrCreate(state), error =>
      error instanceof DriveAppDataError && error.code === 'invalid-json');
    assert.equal(posts, 0);
  } finally { globalThis.fetch = originalFetch; }
});
