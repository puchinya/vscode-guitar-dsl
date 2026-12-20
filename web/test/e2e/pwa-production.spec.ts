import { chromium, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function readSettingsValue(page: import('@playwright/test').Page, key: string): Promise<unknown> {
  return page.evaluate(key => new Promise<unknown>(resolve => {
    const opening = indexedDB.open('guitardsl-workspace');
    opening.onerror = () => resolve(undefined);
    opening.onsuccess = () => {
      const db = opening.result;
      const request = db.transaction('settings', 'readonly').objectStore('settings').get(key) as IDBRequest<{ value?: unknown } | undefined>;
      request.onsuccess = () => { resolve(request.result?.value); db.close(); };
      request.onerror = () => { resolve(undefined); db.close(); };
    };
  }), key);
}

async function hasDraftSource(page: import('@playwright/test').Page, fragment: string): Promise<boolean> {
  return page.evaluate(fragment => new Promise<boolean>(resolve => {
    const opening = indexedDB.open('guitardsl-workspace');
    opening.onerror = () => resolve(false);
    opening.onsuccess = () => {
      const db = opening.result;
      const request = db.transaction('drafts', 'readonly').objectStore('drafts').getAll() as IDBRequest<Array<{ source?: string }>>;
      request.onsuccess = () => { resolve(request.result.some(row => row.source?.includes(fragment))); db.close(); };
      request.onerror = () => { resolve(false); db.close(); };
    };
  }), fragment);
}

test('production PWA precaches offline authoring and gates updates on draft, IME, Drive, and appData safety', async ({ page }) => {
  let driveVersion = 1;
  let appDataVersion = 1;
  let appDataPatchCount = 0;
  const myDriveRootId = 'my-drive-root-a';
  let driveSource = 'title: Drive saved\n';
  let driveListFallback: unknown[] = [{ id: 'drive-song', name: 'Drive Song.guitardsl', mimeType: 'text/plain',
    version: '1', modifiedTime: 't1', headRevisionId: 'r1', parents: ['folder-account-a'] }];
  let appDataState: {
    schemaVersion: 1; selectedFolderId: string | null; folderPrompt: 'unasked' | 'deferred' | 'completed';
    openDriveFileIds: string[]; activeDriveFileId: string | null; recentDriveFileIds: string[];
  } = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-song'], activeDriveFileId: 'drive-song', recentDriveFileIds: ['drive-song']
  };
  let holdDrivePatch = false;
  let holdAppDataPatch = false;
  let drivePatchCount = 0;
  let startDrivePatch!: () => void;
  let releaseDrivePatch!: () => void;
  let startAppDataPatch!: () => void;
  let releaseAppDataPatch!: () => void;
  type DriveListPlan = { files?: unknown[]; status?: number; gate?: Promise<void>; started?: () => void };
  const driveListPlans: DriveListPlan[] = [];
  const drivePatchStarted = new Promise<void>(resolve => { startDrivePatch = resolve; });
  const appDataPatchStarted = new Promise<void>(resolve => { startAppDataPatch = resolve; });
  const drivePatchGate = new Promise<void>(resolve => { releaseDrivePatch = resolve; });
  const appDataPatchGate = new Promise<void>(resolve => { releaseAppDataPatch = resolve; });
  const apiHeaders = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  await page.addInitScript(() => {
    (window as unknown as { google: unknown }).google = {
      accounts: { oauth2: {
        initTokenClient: (options: { callback(result: { access_token: string; expires_in: number; scope: string }): void }) => ({
          requestAccessToken: () => options.callback({
            access_token: 'pwa-test-token', expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata'
          })
        }),
        hasGrantedAllScopes: (_response: unknown, ..._scopes: string[]) => true,
        revoke: (_token: string, callback?: () => void) => callback?.()
      } }
    };
  });
  await page.addInitScript(() => {
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'drafts' && localStorage.getItem('__guitardslFailDraftWrites') === 'true') {
        throw new DOMException('Simulated draft quota failure', 'QuotaExceededError');
      }
      return originalPut.apply(this, args);
    };
  });
  await page.addInitScript(() => {
    type ClipboardWindow = Window & { __guitardslResolveClipboardRead?: (text: string) => void };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () => new Promise<string>(resolve => {
          (window as ClipboardWindow).__guitardslResolveClipboardRead = resolve;
        }),
        writeText: async () => undefined
      }
    });
  });
  await page.route('https://www.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (value: unknown) => route.fulfill({ headers: apiHeaders, json: value });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: apiHeaders });
    if (url.pathname === '/drive/v3/about') {
      return json({ user: { permissionId: 'account-a', emailAddress: 'account-a@example.test' } });
    }
    if (url.pathname === '/drive/v3/files/root') {
      return route.fulfill({ status: 404, headers: apiHeaders, json: { error: 'My Drive root metadata is unavailable under drive.file' } });
    }
    if (url.pathname === '/drive/v3/files' && url.searchParams.get('spaces') === 'appDataFolder') {
      return json({ files: [{ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` }] });
    }
    if (url.pathname === '/drive/v3/files') {
      if (url.searchParams.get('q')?.includes("name='GuitarDSL'")) {
        return json({ files: [{ id: 'folder-account-a', name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
          parents: [myDriveRootId], appProperties: { guitardslLibraryRoot: '1' } }] });
      }
      const plan = driveListPlans.shift();
      plan?.started?.();
      if (plan?.gate) await plan.gate;
      if (plan?.status) return route.fulfill({ status: plan.status, headers: apiHeaders, json: { error: { code: plan.status, message: 'stale list result' } } });
      return json({ files: plan?.files ?? driveListFallback });
    }
    if (url.pathname === '/drive/v3/files/app-state-account-a') {
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers: apiHeaders, body: JSON.stringify(appDataState) });
      return json({ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` });
    }
    if (url.pathname === '/drive/v3/files/folder-account-a') {
      return json({ id: 'folder-account-a', name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
        trashed: false, parents: [myDriveRootId], appProperties: { guitardslLibraryRoot: '1' } });
    }
    if (url.pathname === '/drive/v3/files/drive-song') {
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers: apiHeaders, body: driveSource });
      return json({ id: 'drive-song', name: 'Drive Song.guitardsl', mimeType: 'text/plain',
        version: String(driveVersion), modifiedTime: `t${driveVersion}`, headRevisionId: `r${driveVersion}`, parents: ['folder-account-a'] });
    }
    if (url.pathname === '/upload/drive/v3/files/drive-song' && request.method() === 'PATCH') {
      drivePatchCount += 1;
      if (holdDrivePatch) {
        startDrivePatch();
        await drivePatchGate;
      }
      driveSource = request.postData() ?? '';
      driveVersion += 1;
      return json({ id: 'drive-song', name: 'Drive Song.guitardsl', mimeType: 'text/plain',
        version: String(driveVersion), modifiedTime: `t${driveVersion}`, headRevisionId: `r${driveVersion}`, parents: ['folder-account-a'] });
    }
    if (url.pathname === '/upload/drive/v3/files/app-state-account-a' && request.method() === 'PATCH') {
      appDataPatchCount += 1;
      if (holdAppDataPatch) {
        startAppDataPatch();
        await appDataPatchGate;
      }
      appDataState = JSON.parse(request.postData() ?? '{}') as typeof appDataState;
      appDataVersion += 1;
      return json({ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` });
    }
    return route.fulfill({ status: 404, headers: apiHeaders, json: { error: 'unhandled test Drive request' } });
  });
  await page.goto('/');
  await expect(page.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
  await expect(page.getByRole('main', { name: 'GuitarDSL' })).not.toHaveAttribute('aria-busy', 'true');
  const suppressWelcome = page.getByRole('checkbox', { name: 'Do not show this page again' });
  await suppressWelcome.click();
  await expect(suppressWelcome).toBeChecked();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'GuitarDSL source editor' })).toBeVisible();

  const manifest = await page.evaluate(async () => {
    const response = await fetch('/manifest.webmanifest');
    return response.json() as Promise<{ id: string; start_url: string; scope: string; display: string; icons: Array<{ src: string; sizes: string }> }>;
  });
  expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
  expect(manifest.icons.map(icon => `${icon.sizes}:${icon.src}`)).toEqual(expect.arrayContaining([
    '192x192:/pwa-192x192.png', '512x512:/pwa-512x512.png', '512x512:/pwa-512x512-maskable.png'
  ]));

  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const cachedUrls = await page.evaluate(async () => {
    const keys = await caches.keys();
    const entries = await Promise.all(keys.map(async key => (await caches.open(key)).keys()));
    return entries.flat().map(request => request.url);
  });
  const origin = new URL(page.url()).origin;
  expect(cachedUrls.every(url => new URL(url).origin === origin)).toBe(true);
  expect(cachedUrls.some(url => /NotoSansJP-Regular.*\.ttf$/u.test(url))).toBe(true);
  expect(cachedUrls.some(url => /NotoSansJP-Bold.*\.ttf$/u.test(url))).toBe(true);
  expect(cachedUrls.some(url => /\/assets\/src-[^/]+\.js$/u.test(new URL(url).pathname))).toBe(true);
  expect(cachedUrls.some(url => /googleapis|accounts\.google|oauth2|Authorization/iu.test(url))).toBe(false);

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await page.context().setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
  await expect(page.locator('#connect-drive')).toBeDisabled();
  await expect(page.locator('#drive-connection-row')).toHaveAttribute('data-state', 'offline');
  await expect(page.locator('#drive-connect-inline')).toHaveCount(0);
  await expect(page.locator('#drive-state-label')).toHaveText('Offline');

  const newLocalDocument = page.waitForEvent('dialog').then(dialog => dialog.accept('Offline recovery.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await newLocalDocument;
  await expect(page.locator('#open-tabs [role="tab"]')).toHaveCount(2);
  const offlineSource = 'title: Offline PDF\n\n[Verse]\nAm | F | C | G |\n';
  await editor.fill(offlineSource);
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  const download = await downloadPromise;
  const pdfPath = await download.path();
  expect(pdfPath).toBeTruthy();
  const pdf = (await readFile(pdfPath!)).toString('latin1');
  expect(pdf.slice(0, 5)).toBe('%PDF-');
  expect(Number(pdf.match(/\/Count\s+(\d+)/u)?.[1] ?? 0)).toBeGreaterThan(0);

  await page.context().setOffline(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.cm-content')).toContainText('Offline PDF');

  await page.evaluate(async () => {
    await fetch('/__test/enable-update', { method: 'POST' });
    await (await navigator.serviceWorker.ready).update();
  });
  await expect(page.locator('.pwa-update-prompt')).toBeVisible();
  const updateNotice = page.locator('.pwa-update-prompt');
  await expect(updateNotice).toHaveAttribute('role', 'region');
  await expect(updateNotice).toHaveAttribute('aria-live', 'polite');
  expect(await updateNotice.getAttribute('aria-modal')).toBeNull();
  await editor.focus();
  await expect(editor).toBeFocused();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);

  const clipboardBaseline = 'title: Deferred clipboard edit\n\n[Verse]\nAm | F | C | G |\n';
  await editor.press('Control+A');
  await page.keyboard.insertText(clipboardBaseline);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const renderedClipboardBaseline = await page.locator('.cm-content').innerText();
  const draftsBeforeClipboard = await page.evaluate(() => new Promise<string[]>(resolve => {
    const open = indexedDB.open('guitardsl-workspace');
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('drafts', 'readonly').objectStore('drafts').getAll() as IDBRequest<Array<{ identity?: { fileId?: string }; revision: number; source: string }>>;
      request.onsuccess = () => {
        resolve(request.result.map(row => `${row.identity?.fileId ?? ''}:${row.revision}:${row.source}`).sort());
        db.close();
      };
      request.onerror = () => { resolve([]); db.close(); };
    };
  }));
  await editor.press('Control+A');
  await page.locator('#menu-edit-trigger').click();
  await page.getByRole('menuitem', { name: /^Paste/u }).click();
  await page.waitForFunction(() => typeof (window as Window & { __guitardslResolveClipboardRead?: unknown }).__guitardslResolveClipboardRead === 'function');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.pwa-update-blocked')).toContainText('workspace operations');
  const activeWorkerBeforeClipboard = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
  expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  await page.evaluate(() => (window as Window & { __guitardslResolveClipboardRead?: (text: string) => void })
    .__guitardslResolveClipboardRead?.('MUST NOT BE PASTED'));
  await expect(page.getByText(/clipboard edit was deferred/i)).toBeVisible();
  expect(await page.locator('.cm-content').innerText()).toBe(renderedClipboardBaseline);
  const draftsAfterClipboard = await page.evaluate(() => new Promise<string[]>(resolve => {
    const open = indexedDB.open('guitardsl-workspace');
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('drafts', 'readonly').objectStore('drafts').getAll() as IDBRequest<Array<{ identity?: { fileId?: string }; revision: number; source: string }>>;
      request.onsuccess = () => {
        resolve(request.result.map(row => `${row.identity?.fileId ?? ''}:${row.revision}:${row.source}`).sort());
        db.close();
      };
      request.onerror = () => { resolve([]); db.close(); };
    };
  }));
  expect(draftsAfterClipboard).toEqual(draftsBeforeClipboard);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(activeWorkerBeforeClipboard);

  const updatedSource = 'title: Offline draft after update\n\n[Verse]\nC | G | Am | F |\n';
  await page.evaluate(() => localStorage.setItem('__guitardslFailDraftWrites', 'true'));
  await editor.fill(updatedSource);
  await expect(page.locator('.cm-content')).toContainText('Offline draft after update');
  const activeWorkerBeforeGate = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.pwa-update-blocked')).toContainText('draft could not be saved locally');
  expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(activeWorkerBeforeGate);

  await page.evaluate(() => localStorage.removeItem('__guitardslFailDraftWrites'));
  await page.locator('.cm-editor').evaluate(element => element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '編集中' })));
  await expect(page.locator('.pwa-update-prompt')).toContainText('undo history');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.pwa-update-blocked')).toContainText('composition');
  const waitingBeforeSafeUpdate = await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting));
  expect(waitingBeforeSafeUpdate).toBe(true);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(activeWorkerBeforeGate);

  await page.locator('.cm-editor').evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '編集中' })));

  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Drive Song.guitardsl' })).toBeVisible();
  await expect(page.locator('.file-item[data-file-id="drive-song"]')).toBeVisible();

  let releaseStale401!: () => void;
  let startStale401!: () => void;
  let startNewRows!: () => void;
  const stale401Gate = new Promise<void>(resolve => { releaseStale401 = resolve; });
  const stale401Started = new Promise<void>(resolve => { startStale401 = resolve; });
  const newRowsStarted = new Promise<void>(resolve => { startNewRows = resolve; });
  driveListPlans.push({ status: 401, gate: stale401Gate, started: startStale401 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await stale401Started;
  driveListFallback = [{ id: 'latest-list-401', name: 'Latest 401 race.guitardsl', mimeType: 'text/plain', version: '1', modifiedTime: 't1', parents: ['folder-account-a'] }];
  driveListPlans.push({ files: driveListFallback, started: startNewRows });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await newRowsStarted;
  await expect(page.locator('.file-item[data-file-id="latest-list-401"]')).toBeVisible();
  releaseStale401();
  await expect(page.locator('#drive-state-label')).toHaveText('Connected');
  await expect(page.locator('.file-item[data-file-id="latest-list-401"]')).toBeVisible();

  let releaseStaleRows!: () => void;
  let startStaleRows!: () => void;
  let startCurrentRows!: () => void;
  const staleRowsGate = new Promise<void>(resolve => { releaseStaleRows = resolve; });
  const staleRowsStarted = new Promise<void>(resolve => { startStaleRows = resolve; });
  const currentRowsStarted = new Promise<void>(resolve => { startCurrentRows = resolve; });
  driveListFallback = [{ id: 'current-list-rows', name: 'Current rows.guitardsl', mimeType: 'text/plain', version: '1', modifiedTime: 't1', parents: ['folder-account-a'] }];
  driveListPlans.push({ files: [{ id: 'stale-list-rows', name: 'Stale rows.guitardsl', mimeType: 'text/plain', version: '1', modifiedTime: 't1', parents: ['folder-account-a'] }], gate: staleRowsGate, started: startStaleRows });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await staleRowsStarted;
  driveListPlans.push({ files: driveListFallback, started: startCurrentRows });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await currentRowsStarted;
  await expect(page.locator('.file-item[data-file-id="current-list-rows"]')).toBeVisible();
  releaseStaleRows();
  await expect(page.locator('.file-item[data-file-id="stale-list-rows"]')).toHaveCount(0);
  await expect(page.locator('.file-item[data-file-id="current-list-rows"]')).toBeVisible();
  driveListFallback = [{ id: 'drive-song', name: 'Drive Song.guitardsl', mimeType: 'text/plain',
    version: String(driveVersion), modifiedTime: `t${driveVersion}`, headRevisionId: `r${driveVersion}`, parents: ['folder-account-a'] }];
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('.file-item[data-file-id="drive-song"]')).toBeVisible();

  await editor.fill('title: Drive update gate\n');
  holdDrivePatch = true;
  await page.locator('#save-document').click();
  await drivePatchStarted;
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('.pwa-update-blocked')).toContainText('current workspace operations to finish');
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(activeWorkerBeforeGate);
  expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  releaseDrivePatch();
  holdDrivePatch = false;
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');

  holdAppDataPatch = true;
  const localTab = page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Offline recovery.guitardsl' });
  const driveTab = page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Drive Song.guitardsl' });
  const driveDraftDuringGate = 'title: Drive draft during appData wait\n';
  await editor.fill(driveDraftDuringGate);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await localTab.click();
  await appDataPatchStarted;
  await driveTab.click();
  await expect(page.locator('.cm-content')).toContainText('Drive draft during appData wait');
  const drivePatchesBeforeGate = drivePatchCount;
  const reload = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  const sourceBeforeRejectedInput = await page.locator('.cm-content').innerText();
  const editorAcceptedFocus = await page.locator('.cm-content').evaluate(element => {
    (element as HTMLElement).focus();
    return document.activeElement === element;
  });
  expect(editorAcceptedFocus).toBe(false);
  await page.keyboard.insertText('must stay blocked');
  expect(await page.locator('.cm-content').innerText()).toBe(sourceBeforeRejectedInput);
  await page.locator('#save-document').evaluate(element => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  expect(drivePatchCount).toBe(drivePatchesBeforeGate);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)).toBe(activeWorkerBeforeGate);
  releaseAppDataPatch();
  holdAppDataPatch = false;
  await expect.poll(() => appDataPatchCount).toBe(2);
  expect(appDataState.activeDriveFileId).toBe('drive-song');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await reload;
  const driveDraftPersisted = await page.evaluate(() => new Promise<boolean>(resolve => {
    const request = indexedDB.open('guitardsl-workspace');
    request.onerror = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('drafts', 'readonly');
      const read = transaction.objectStore('drafts').getAll() as IDBRequest<Array<{ source: string }>>;
      read.onsuccess = () => {
        resolve(read.result.some(draft => draft.source.includes('Drive draft during appData wait')));
        db.close();
      };
      read.onerror = () => { resolve(false); db.close(); };
    };
  }));
  expect(driveDraftPersisted).toBe(true);
  expect(drivePatchCount).toBe(drivePatchesBeforeGate);
  await page.locator('#open-tabs').getByRole('tab', { name: 'Offline recovery.guitardsl' }).click();
  await expect(page.locator('.cm-content')).toContainText('Offline draft after update');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
});

test('production PWA cancels update preparation until a remote appData restore completes', async ({ page }) => {
  await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  const myDriveRootId = 'my-drive-root-a';
  let appDataVersion = 1;
  let appDataPatchCount = 0;
  let appDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-song'], activeDriveFileId: 'drive-song', recentDriveFileIds: ['drive-song']
  };
  let appDataRemoteAfterPatch: typeof appDataState | undefined;
  let holdAppDataPatch = false;
  let failRemoteRestore = true;
  let remoteLibraryRootIsCurrent = false;
  let remoteLibraryRootUnavailable = false;
  let remoteFolderListingRequested = false;
  let holdRemoteFolderListing = false;
  let startRemoteFolderListing!: () => void;
  let releaseRemoteFolderListing!: () => void;
  const remoteFolderListingStarted = new Promise<void>(resolve => { startRemoteFolderListing = resolve; });
  const remoteFolderListingGate = new Promise<void>(resolve => { releaseRemoteFolderListing = resolve; });
  let startAppDataPatch!: () => void;
  let releaseAppDataPatch!: () => void;
  let appDataPatchStarted!: Promise<void>;
  let appDataPatchGate!: Promise<void>;
  const armAppDataPatch = () => {
    appDataPatchStarted = new Promise<void>(resolve => { startAppDataPatch = resolve; });
    appDataPatchGate = new Promise<void>(resolve => { releaseAppDataPatch = resolve; });
  };
  armAppDataPatch();
  let driveSource = 'title: Saved to Drive\n';
  const apiHeaders = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  await page.addInitScript(() => {
    (window as unknown as { google: unknown }).google = {
      accounts: { oauth2: {
        initTokenClient: (options: { callback(result: { access_token: string; expires_in: number; scope: string }): void }) => ({
          requestAccessToken: () => options.callback({
            access_token: 'pwa-remote-restore-test-token', expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata'
          })
        }),
        hasGrantedAllScopes: (_response: unknown, ..._scopes: string[]) => true,
        revoke: (_token: string, callback?: () => void) => callback?.()
      } }
    };
  });
  await page.route('https://www.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (value: unknown) => route.fulfill({ headers: apiHeaders, json: value });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: apiHeaders });
    if (url.pathname === '/drive/v3/about') return json({ user: { permissionId: 'account-a', emailAddress: 'account-a@example.test' } });
    if (url.pathname === '/drive/v3/files/root') {
      return route.fulfill({ status: 404, headers: apiHeaders, json: { error: 'My Drive root metadata is unavailable under drive.file' } });
    }
    if (url.pathname === '/drive/v3/files' && url.searchParams.get('spaces') === 'appDataFolder') {
      return json({ files: [{ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` }] });
    }
    if (url.pathname === '/drive/v3/files' && url.searchParams.get('q')?.includes("name='GuitarDSL'")) {
      if (remoteLibraryRootUnavailable) return json({ files: [] });
      const id = remoteLibraryRootIsCurrent ? 'folder-remote' : 'folder-account-a';
      return json({ files: [{ id, name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
        parents: [myDriveRootId], appProperties: { guitardslLibraryRoot: '1' } }] });
    }
    if (url.pathname === '/drive/v3/files/app-state-account-a') {
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers: apiHeaders, body: JSON.stringify(appDataState) });
      return json({ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` });
    }
    if (url.pathname === '/drive/v3/files/folder-account-a' || url.pathname === '/drive/v3/files/folder-remote') {
      const id = url.pathname.endsWith('/folder-remote') ? 'folder-remote' : 'folder-account-a';
      return json({ id, name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
        trashed: false, parents: [myDriveRootId], appProperties: { guitardslLibraryRoot: '1' } });
    }
    if (url.pathname === '/drive/v3/files/drive-song' || url.pathname === '/drive/v3/files/remote-song') {
      const remote = url.pathname.endsWith('/remote-song');
      if (remote && failRemoteRestore) {
        return route.fulfill({ status: 404, headers: apiHeaders, json: { error: 'The selected remote score is temporarily unavailable' } });
      }
      const source = remote ? 'title: Remote Drive score\n' : driveSource;
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers: apiHeaders, body: source });
      const id = remote ? 'remote-song' : 'drive-song';
      const name = remote ? 'Remote Song.guitardsl' : 'Drive Song.guitardsl';
      return json({ id, name, mimeType: 'text/plain', version: '1', modifiedTime: 't1',
        headRevisionId: 'r1', parents: [remote ? 'folder-remote' : 'folder-account-a'] });
    }
    if (url.pathname === '/drive/v3/files' && !url.searchParams.get('spaces')) {
      const query = url.searchParams.get('q') ?? '';
      if (query.includes("'folder-remote' in parents")) {
        remoteFolderListingRequested = true;
        if (holdRemoteFolderListing) {
          holdRemoteFolderListing = false;
          startRemoteFolderListing();
          await remoteFolderListingGate;
        }
        return json({ files: [{ id: 'remote-song', name: 'Remote Song.guitardsl', mimeType: 'text/plain', version: '1', modifiedTime: 't1', parents: ['folder-remote'] }] });
      }
      return json({ files: [{ id: 'drive-song', name: 'Drive Song.guitardsl', mimeType: 'text/plain', version: '1', modifiedTime: 't1', parents: ['folder-account-a'] }] });
    }
    if (url.pathname === '/upload/drive/v3/files/app-state-account-a' && request.method() === 'PATCH') {
      appDataPatchCount += 1;
      if (holdAppDataPatch) {
        startAppDataPatch();
        await appDataPatchGate;
      }
      appDataState = JSON.parse(request.postData() ?? '{}') as typeof appDataState;
      appDataVersion += 1;
      if (appDataRemoteAfterPatch) {
        appDataState = appDataRemoteAfterPatch;
        appDataRemoteAfterPatch = undefined;
        remoteLibraryRootIsCurrent = true;
        appDataVersion += 1;
      }
      return json({ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` });
    }
    return route.fulfill({ status: 404, headers: apiHeaders, json: { error: 'unhandled test Drive request' } });
  });

  await page.goto('/');
  await expect(page.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const driveTab = page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Drive Song.guitardsl' });
  await expect(driveTab).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const draft = 'title: Keep this Drive draft after failed remote restore\n';
  await editor.fill(draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await page.evaluate(async () => {
    await fetch('/__test/enable-update', { method: 'POST' });
    await (await navigator.serviceWorker.ready).update();
  });
  await expect(page.locator('.pwa-update-prompt')).toBeVisible();
  holdAppDataPatch = true;
  await page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Untitled.guitardsl' }).click();
  await appDataPatchStarted;
  await driveTab.click();
  appDataRemoteAfterPatch = {
    schemaVersion: 1, selectedFolderId: 'folder-remote', folderPrompt: 'completed',
    openDriveFileIds: ['remote-song'], activeDriveFileId: 'remote-song', recentDriveFileIds: ['remote-song']
  };
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  releaseAppDataPatch();
  holdAppDataPatch = false;
  // A different readback remains unknown until its stable reread can authorize the existing choice.
  await expect(page.getByRole('dialog')).toContainText('Choose which settings to use.', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Reload remote', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.locator('.pwa-update-blocked')).toContainText('could not be restored');
  await expect(page.locator('#saved-state')).toContainText('could not be synchronized');
  const pendingAfterFailedRestore = await readSettingsValue(page, 'pending-drive-state:account-a') as { state?: typeof appDataState } | undefined;
  expect(pendingAfterFailedRestore?.state?.activeDriveFileId).toBe('drive-song');
  expect(await hasDraftSource(page, 'Keep this Drive draft after failed remote restore')).toBe(true);
  expect(appDataPatchCount).toBe(1);

  failRemoteRestore = false;
  appDataState = { ...appDataState, folderPrompt: 'deferred' };
  appDataVersion += 1;
  holdRemoteFolderListing = true;
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('Choose which settings to use.', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Reload remote', exact: true }).click();
  await remoteFolderListingStarted;
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  const pendingDuringRestore = await readSettingsValue(page, 'pending-drive-state:account-a') as { state?: typeof appDataState } | undefined;
  expect(pendingDuringRestore?.state).toBeTruthy();
  await expect(page.locator('#saved-state')).toContainText('sync pending');
  releaseRemoteFolderListing();
  await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
  await expect(page.locator('.pwa-update-blocked')).toContainText('Drive settings were restored');
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Remote Song.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.file-item[data-file-id="remote-song"]')).toBeVisible();
  expect(remoteFolderListingRequested).toBe(true);
  await expect(page.locator('.file-item[data-file-id="drive-song"]')).toHaveCount(0);
  await expect.poll(() => readSettingsValue(page, 'pending-drive-state:account-a')).toBeUndefined();
  expect(appDataPatchCount).toBe(1);
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  expect(await hasDraftSource(page, 'Keep this Drive draft after failed remote restore')).toBe(true);

  const rootlessUnaskedState = {
    schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  holdAppDataPatch = true;
  armAppDataPatch();
  await page.locator('#open-tabs').getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  await appDataPatchStarted;
  await page.locator('#open-tabs').getByRole('tab', { name: 'Remote Song.guitardsl' }).click();
  appDataRemoteAfterPatch = rootlessUnaskedState;
  remoteLibraryRootUnavailable = true;
  const patchCountBeforeRootlessRestore = appDataPatchCount;
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  releaseAppDataPatch();
  holdAppDataPatch = false;
  await expect(page.getByRole('dialog')).toContainText('Choose which settings to use.', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Reload remote', exact: true }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await setup.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(setup).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.locator('.pwa-update-blocked')).toContainText('Drive settings were restored');
  await expect.poll(() => readSettingsValue(page, 'pending-drive-state:account-a')).toBeUndefined();
  expect(appDataState).toEqual(rootlessUnaskedState);
  expect(appDataPatchCount).toBe(patchCountBeforeRootlessRestore);
  await expect(page.locator('.drive-library-entry')).toHaveCount(0);
  expect(await hasDraftSource(page, 'Keep this Drive draft after failed remote restore')).toBe(true);

  const updateReload = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await updateReload;
  expect(await hasDraftSource(page, 'Keep this Drive draft after failed remote restore')).toBe(true);
});

test('a timed-out reload resumes the latest Preview without another edit and can retry', async ({ page }) => {
  test.setTimeout(60_000);
  await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const target = window as any;
    target.__issue230Drop = { lease: false, stop: false, leases: 0, stops: 0 };
    window.addEventListener('message', event => {
      if (event.source !== document.querySelector<HTMLIFrameElement>('#score-frame')?.contentWindow
        || event.data?.channel !== 'guitardsl-preview') return;
      const gate = target.__issue230Drop;
      if (gate.lease && event.data.message?.command === 'progressionAudioLeaseStateAcknowledged') {
        gate.leases++; event.stopImmediatePropagation();
      } else if (gate.stop && event.data.message?.command === 'previewReloadStopAcknowledged') {
        gate.stops++; event.stopImmediatePropagation();
      }
    }, true);
  });
  try {
    await page.goto('/');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
    const preview = page.frameLocator('#score-frame');
    await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
    await page.evaluate(() => {
      const target = window as any;
      target.__issue230OldController = navigator.serviceWorker.controller;
      target.__issue230Drop.lease = true;
      target.__issue230Drop.stop = true;
    });
    await page.getByRole('textbox', { name: 'GuitarDSL source editor' })
      .fill('title: Recover without editing\n\n[Verse]\nC | G | Am | F |\n');
    await expect.poll(() => page.evaluate(() => (window as any).__issue230Drop.leases)).toBeGreaterThan(0);
    await page.evaluate(async () => {
      await fetch('/__test/enable-update', { method: 'POST' });
      await (await navigator.serviceWorker.ready).update();
    });
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__issue230Drop.stops)).toBeGreaterThan(0);
    await expect(page.locator('.pwa-update-blocked')).toContainText('did not confirm', { timeout: 10_000 });
    expect(await page.evaluate(async () => ({
      sameController: navigator.serviceWorker.controller === (window as any).__issue230OldController,
      waiting: (await navigator.serviceWorker.ready).waiting?.state
    }))).toEqual({ sameController: true, waiting: 'installed' });
    await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
    await page.evaluate(() => { const gate = (window as any).__issue230Drop; gate.lease = false; gate.stop = false; });
    await expect(preview.locator('.spread-sheet')).toContainText('Recover without editing');
    await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
    const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await navigation;
    await expect(page.locator('.cm-content')).toContainText('Recover without editing');
  } finally {
    await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  }
});

test('a BFCache-interrupted PWA update cannot activate or cancel a newer attempt', async ({ page }) => {
  test.setTimeout(60_000);
  await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const target = window as any;
    target.__issue230Stops = [];
    target.__issue230Hold = true;
    target.__issue230Activations = 0;
    const post = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function(...args: Parameters<ServiceWorker['postMessage']>) {
      if ((args[0] as { type?: string })?.type === 'SKIP_WAITING') target.__issue230Activations++;
      return post.apply(this, args);
    };
    window.addEventListener('message', event => {
      if (target.__issue230Hold && event.source === document.querySelector<HTMLIFrameElement>('#score-frame')?.contentWindow
        && event.data?.channel === 'guitardsl-preview' && event.data.message?.command === 'previewReloadStopAcknowledged') {
        target.__issue230Stops.push(event.data);
        event.stopImmediatePropagation();
      }
    }, true);
  });
  try {
    await page.goto('/');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
    await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
    await page.evaluate(async () => {
      await fetch('/__test/enable-update', { method: 'POST' });
      await (await navigator.serviceWorker.ready).update();
    });
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__issue230Stops.length)).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
    await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
    const oldCount = await page.evaluate(() => (window as any).__issue230Stops.length as number);
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__issue230Stops.length)).toBeGreaterThan(oldCount);
    const stops = await page.evaluate(() => {
      const target = window as any;
      target.__issue230Hold = false;
      return target.__issue230Stops as Array<{ channel: string; message: Record<string, unknown> }>;
    });
    await page.frameLocator('#score-frame').locator('body').evaluate((_body, message) => window.parent.postMessage(message, '*'), stops[0]);
    await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(await page.evaluate(() => (window as any).__issue230Activations)).toBe(0);
    const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await page.frameLocator('#score-frame').locator('body').evaluate((_body, message) => window.parent.postMessage(message, '*'), stops.at(-1));
    await navigation;
    await expect(page.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
  } finally {
    await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  }
});

for (const scenario of ['split-idle', 'score-idle', 'playing', 'paused', 'count-in', 'source', 'source-unmounted', 'welcome', 'previous-score'] as const) {
  test(`production PWA updates safely with Preview in ${scenario}`, async ({ page }) => {
    await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
    await page.addInitScript((audioScenario: string) => {
      const record = (kind: string) => {
        if (window !== window.top || !sessionStorage.getItem('issue230-trace')) return;
        const events = JSON.parse(sessionStorage.getItem('issue230-trace') || '[]') as string[];
        events.push(kind);
        sessionStorage.setItem('issue230-trace', JSON.stringify(events));
      };
      if (window !== window.top) {
        const report = (kind: string) => window.parent.postMessage({ channel: 'issue230-audio', kind }, '*');
        class Param {
          value = 0;
          cancelScheduledValues() {}
          setValueAtTime(value: number) { this.value = value; }
          linearRampToValueAtTime(value: number) { this.value = value; }
        }
        class Gain {
          gain = new Param();
          connect() {}
          disconnect() {}
        }
        class Source {
          buffer?: { duration: number };
          frequency = new Param();
          type = 'sine';
          onended?: () => void;
          connect() {}
          disconnect() {}
          start() { report('node-started'); }
          stop() { this.onended?.(); }
        }
        class ObservedAudioContext {
          state = 'running';
          sampleRate = 48000;
          destination = {};
          private readonly started = performance.now();
          get currentTime() { return audioScenario === 'count-in' ? 0 : (performance.now() - this.started) / 1000; }
          constructor() { report('created'); }
          createGain() { return new Gain(); }
          createOscillator() { return new Source(); }
          createBufferSource() { return new Source(); }
          createBuffer(channels: number, length: number, sampleRate: number) {
            const data = Array.from({ length: channels }, () => new Float32Array(length));
            return { duration: length / sampleRate, sampleRate, length, numberOfChannels: channels,
              getChannelData: (index: number) => data[index]! };
          }
          async resume() { this.state = 'running'; }
          async suspend() { this.state = 'suspended'; }
          async close() { this.state = 'closed'; report('closed'); }
        }
        Object.defineProperty(window, 'AudioContext', { configurable: true, value: ObservedAudioContext });
        return;
      }
      if (sessionStorage.getItem('issue230-trace')) record('reload');
      window.addEventListener('message', event => {
        if (event.data?.channel === 'issue230-audio') record(event.data.kind);
        if (event.data?.channel === 'guitardsl-preview' && event.data.message?.command === 'previewReloadStopAcknowledged') {
          record(event.data.message.stopped ? 'stop-ack' : 'stop-failed');
        }
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => record('controller-changed'));
      const post = ServiceWorker.prototype.postMessage;
      ServiceWorker.prototype.postMessage = function(...args: Parameters<ServiceWorker['postMessage']>) {
        if ((args[0] as { type?: string } | undefined)?.type === 'SKIP_WAITING') record('activate');
        return post.apply(this, args);
      };
    }, scenario);
    try {
      await page.goto('/');
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
      await page.evaluate(() => sessionStorage.setItem('issue230-trace', '[]'));
      const source = 'title: Reload safety\n\n[Verse]\nAm | F | C | G | Am | F | C | G |\n';
      const preview = page.frameLocator('#score-frame');
      const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
      if (scenario !== 'welcome') {
        const created = page.waitForEvent('dialog').then(dialog => dialog.accept('Reload safety.guitardsl'));
        await page.locator('#new-score').click();
        await created;
        await editor.fill(source);
        await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
        await expect(preview.locator('.spread-sheet')).toContainText('Reload safety');
        await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
        await expect(preview.locator('#btn-play')).toBeEnabled();
        if (scenario === 'score-idle') await page.getByRole('button', { name: 'Score view', exact: true }).click();
        if (scenario === 'count-in') {
          const practice = preview.locator('[data-preview-ui-mode="practice"]');
          if (await practice.isVisible()) await practice.click();
          else await preview.locator('#preview-mode-select').selectOption('practice');
          await expect(preview.locator('body')).toHaveAttribute('data-preview-ui-mode', 'practice');
          await preview.locator('#playback-options-toggle').click();
          await preview.locator('#count-in-toggle').check();
          await preview.locator('#playback-options-toggle').click();
        }
        if (['playing', 'paused', 'count-in'].includes(scenario)) {
          await preview.locator('#btn-play').click();
          const trace = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('issue230-trace') || '[]') as string[]);
          await expect(preview.locator('[data-playback-transport]'), `Audio trace: ${JSON.stringify(await trace())}`)
            .toHaveAttribute('data-playback-transport', scenario === 'count-in' ? 'counting-in' : 'playing');
          await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('issue230-trace') || '[]') as string[]))
            .toContain('created');
          await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('issue230-trace') || '[]') as string[]))
            .toContain('node-started');
          if (scenario === 'paused') {
            await preview.locator('#btn-pause').click();
            await expect(preview.locator('[data-playback-transport]')).toHaveAttribute('data-playback-transport', 'paused');
          }
        }
        if (scenario === 'source' || scenario === 'source-unmounted' || scenario === 'previous-score') {
          await page.getByRole('button', { name: 'Source view', exact: true }).click();
          if (scenario === 'source-unmounted') {
            await expect.poll(async () => (await readSettingsValue(page, 'web-layout-v1') as { viewMode?: string } | undefined)?.viewMode).toBe('source');
            await page.reload();
            await expect(page.locator('.cm-content')).toContainText('Reload safety');
            await page.evaluate(() => sessionStorage.setItem('issue230-trace', '[]'));
          }
          if (scenario === 'previous-score' || scenario === 'source-unmounted') {
            const second = page.waitForEvent('dialog').then(dialog => dialog.accept('Hidden score.guitardsl'));
            await page.locator('#new-score').click();
            await second;
            await editor.fill(source.replace('Reload safety', 'Hidden score'));
            await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
          }
          if (scenario === 'source-unmounted') {
            await expect(preview.locator('body')).not.toHaveAttribute('data-preview-document-uri', /^local:/);
          }
        }
      }
      await page.evaluate(async () => {
        await fetch('/__test/enable-update', { method: 'POST' });
        await (await navigator.serviceWorker.ready).update();
      });
      await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeVisible();
      const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
      if (scenario === 'count-in') {
        await expect(preview.locator('[data-playback-transport]')).toHaveAttribute('data-playback-transport', 'counting-in');
      }
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await navigation;
      await expect.poll(() => page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return navigator.serviceWorker.controller === registration.active && navigator.serviceWorker.controller?.state === 'activated';
      })).toBe(true);
      if (scenario !== 'welcome') {
        await expect(page.locator('.cm-content')).toContainText(scenario === 'previous-score' || scenario === 'source-unmounted' ? 'Hidden score' : 'Reload safety');
        expect(await hasDraftSource(page, 'Reload safety')).toBe(true);
        if (scenario === 'previous-score' || scenario === 'source-unmounted') {
          expect(await hasDraftSource(page, 'Hidden score')).toBe(true);
          await expect(page.locator('#open-tabs [role="tab"]').filter({ hasText: 'Reload safety.guitardsl' })).toBeVisible();
        }
        if (scenario !== 'source' && scenario !== 'source-unmounted' && scenario !== 'previous-score') {
          await expect(page.frameLocator('#score-frame').locator('[data-playback-transport]'))
            .toHaveAttribute('data-playback-transport', 'stopped');
        }
      }
      const trace = await page.evaluate(() => JSON.parse(sessionStorage.getItem('issue230-trace') || '[]') as string[]);
      expect(trace.filter(item => item === 'stop-ack')).toHaveLength(1);
      expect(trace.filter(item => item === 'activate')).toHaveLength(1);
      expect(trace.filter(item => item === 'reload')).toHaveLength(1);
      expect(trace).toContain('controller-changed');
      expect(trace.indexOf('stop-ack')).toBeLessThan(trace.indexOf('activate'));
      if (['playing', 'paused', 'count-in'].includes(scenario)) {
        expect(trace.indexOf('closed')).toBeGreaterThan(trace.indexOf('created'));
        expect(trace.indexOf('closed')).toBeLessThan(trace.indexOf('stop-ack'));
      }
      expect(trace.slice(trace.indexOf('reload') + 1)).not.toContain('created');
    } finally {
      await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
    }
  });
}

test('production PWA cold-starts offline from the same persistent browser profile', async () => {
  await fetch('http://127.0.0.1:4179/__test/reset-update', { method: 'POST' });
  const userDataDir = await mkdtemp(join(tmpdir(), 'guitardsl-pwa-profile-'));
  let context = await chromium.launchPersistentContext(userDataDir, {
    headless: true, viewport: { width: 1280, height: 800 }
  });
  try {
    const firstPage = await context.newPage();
    await firstPage.goto('http://127.0.0.1:4179/');
    await expect(firstPage.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
    await expect(firstPage.getByRole('main', { name: 'GuitarDSL' })).not.toHaveAttribute('aria-busy', 'true');
    const suppressWelcome = firstPage.getByRole('checkbox', { name: 'Do not show this page again' });
    await suppressWelcome.click();
    await expect(suppressWelcome).toBeChecked();
    await firstPage.evaluate(async () => { await navigator.serviceWorker.ready; });
    await firstPage.reload();
    await expect.poll(() => firstPage.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(firstPage.locator('#app')).not.toHaveAttribute('aria-busy', 'true');

    const createDialog = firstPage.waitForEvent('dialog').then(dialog => dialog.accept('Persistent cold start.guitardsl'));
    await firstPage.locator('#new-score').click();
    await createDialog;
    await expect(firstPage.locator('#open-tabs').getByRole('tab', { name: 'Persistent cold start.guitardsl' })).toHaveAttribute('aria-selected', 'true');
    const originalSource = 'title: Persistent cold start\n\n[Verse]\nAm | F | C | G |\n';
    const editor = firstPage.getByRole('textbox', { name: 'GuitarDSL source editor' });
    await editor.fill(originalSource);
    await expect(firstPage.locator('#saved-state')).toHaveText('Local draft saved');
    await firstPage.locator('#settings-button').click();
    await firstPage.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
    await expect(firstPage.locator('html')).toHaveAttribute('lang', 'ja');
    await expect.poll(() => firstPage.evaluate(() => new Promise<string | undefined>((resolve, reject) => {
      const opening = indexedDB.open('guitardsl-workspace', 1);
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        const request = db.transaction('settings', 'readonly').objectStore('settings').get('web-preferences');
        request.onsuccess = () => { db.close(); resolve(request.result?.value?.locale); };
        request.onerror = () => { db.close(); reject(request.error); };
      };
    }))).toBe('ja');
    await expect(firstPage.locator('#saved-state')).toHaveText('下書きを保存済み');
    await context.close();

    context = await chromium.launchPersistentContext(userDataDir, {
      headless: true, locale: 'en-US', viewport: { width: 1280, height: 800 }
    });
    await context.setOffline(true);
    const coldPage = await context.newPage();
    await coldPage.goto('http://127.0.0.1:4179/', { waitUntil: 'domcontentloaded' });
    await expect(coldPage.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
    await expect.poll(() => coldPage.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(coldPage.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(coldPage.locator('#menu-file-trigger')).toHaveText('ファイル');
    await expect(coldPage.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
    const coldEditor = coldPage.locator('.cm-content');
    await expect(coldEditor).toContainText('Persistent cold start');

    const offlineSource = `${originalSource}C | G | Am | F |\n`;
    await coldEditor.fill(offlineSource);
    await expect(coldPage.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
    await expect(coldPage.locator('#saved-state')).toHaveText('下書きを保存済み');
    const downloadPromise = coldPage.waitForEvent('download');
    await coldPage.locator('#download-pdf').click();
    const download = await downloadPromise;
    const pdfPath = await download.path();
    expect(pdfPath).toBeTruthy();
    const pdf = (await readFile(pdfPath!)).toString('latin1');
    expect(pdf.slice(0, 5)).toBe('%PDF-');
    expect(Number(pdf.match(/\/Count\s+(\d+)/u)?.[1] ?? 0)).toBeGreaterThan(0);

    await coldPage.locator('#settings-button').click();
    await coldPage.getByRole('menuitemradio', { name: 'Language: English' }).click();
    await expect(coldPage.locator('html')).toHaveAttribute('lang', 'en');
    await expect(coldPage.locator('#menu-file-trigger')).toHaveText('File');
    await coldPage.reload();
    await expect(coldPage.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
    await expect(coldPage.locator('html')).toHaveAttribute('lang', 'en');
    await expect(coldPage.locator('#open-tabs').getByRole('tab', { name: 'Persistent cold start.guitardsl' })).toBeVisible();
    await expect(coldPage.locator('#saved-state')).toHaveText('Local draft saved');
  } finally {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
});


test('Learning Center opens a bundled score after an offline reload', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.goto('/#learning/example/wind-compass-score');
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Learning Center' })).toBeVisible();
  await expect(page.locator('.learning-score svg').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('searchbox').fill('ストローク');
  await expect(page.locator('.learning-content li a').first()).toBeVisible();
  await page.getByRole('button', { name:'Close', exact:true }).click();
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name:'Tutorial', exact:true }).click();
  await page.getByRole('combobox', { name:'Course', exact:true }).selectOption('rhythm-foundations');
  await expect(page.getByRole('heading', { name:'Read the Stroke Markers' })).toBeVisible();
  await page.getByRole('region', { name:'Stroke Practice Starter', exact:true }).getByRole('button', { name:'Open example', exact:true }).click();
  await page.getByRole('combobox', { name:'Step', exact:true }).selectOption('practice-solution');
  await expect(page.getByRole('region', { name:'Stroke Practice Solution', exact:true })).toBeVisible();
  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  if (!await page.getByRole('region', { name:'Stroke Practice Solution', exact:true }).isVisible()) {
    await page.locator('#toggle-tutorial').click();
  }
  await expect(page.getByRole('region', { name:'Stroke Practice Solution', exact:true })).toBeVisible();
  await expect(page.getByRole('button', { name:'Check', exact:true })).toHaveCount(0);
});
