import { expect, test, type Dialog, type Page, type Request } from '@playwright/test';
import { planBeginnerTransform } from '@guitardsl/core/beginnerMode';
import { planCapoTransform } from '@guitardsl/core/capo';
import { getLearningCatalog } from '@guitardsl/learning';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const DEFAULT_CAPTURE_SOURCE = 'title: Cloud song\n\n[Verse]\nC | G | Am | F |\n';
const PRODUCT_INTRO_URL = process.env.VITE_GUITARDSL_PRODUCT_INTRO_URL ?? 'https://www.guitardsl.app/';
const REQUIRED_DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';

test('Issue 232 renders independent measure and TAB lyrics in Preview', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const examples = [
    ['rhythm', '| C 4.d 4.d 4.d 4.d "Morning light" | G "Open sky" |'],
    ['tab', '| C | G |\ntab: | 6f0/1 "Morning light" | 1f3/1 "Open sky" |'],
    ['mixed', 'show_rhythm: true\n| C 4.d 4.d 4.d 4.d "Rhythm" |\ntab: | 6f0/1 "Tab" |'],
    ['syllables', '| C | G |\ntab: | 6f0/1 "Hidden" | 1f3/1 "Open sky" |\nlyr: la']
  ] as const;
  for (const [name, source] of examples) {
    await editor.fill('title: Measure lyrics\nkey: C\n' + source);
    const svg = preview.locator('.spread-sheet svg').first();
    await expect(svg).toBeVisible();
    const expected = name === 'rhythm' ? svg.locator('text').filter({ hasText: 'Morning light' }) : svg.locator('.tab-measure-lyric');
    if (name === 'syllables') {
      await expect(expected).toHaveCount(1);
      await expect(svg.locator('.tab-lyric').filter({ hasText: 'la' })).toHaveCount(1);
    } else {
      await expect(expected.filter({ hasText: name === 'mixed' ? 'Tab' : 'Morning light' }).first()).toBeVisible();
    }
    if (process.env.GUITARDSL_ISSUE_232_EVIDENCE && browserName === 'chromium') {
      await editor.press('Escape');
      const dir = resolve(process.env.GUITARDSL_ISSUE_232_EVIDENCE);
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: resolve(dir, 'web-' + name + '.png') });
    }
  }
});

interface DriveSeed {
  accountId: string;
  fileId: string;
  name: string;
  source: string;
  draftSource?: string;
  version?: string;
  folderId?: string;
}

interface TestAppDataState {
  schemaVersion: 1;
  selectedFolderId: string | null;
  folderPrompt: 'unasked' | 'deferred' | 'completed';
  openDriveFileIds: string[];
  activeDriveFileId: string | null;
  recentDriveFileIds: string[];
}
const mockedDriveAppData = new WeakMap<Page, Map<string, TestAppDataState | null>>();
const mockedDriveSeeds = new WeakMap<Page, Map<string, DriveSeed>>();

// Keep the pre-existing workspace tests focused on score editing. The dedicated Welcome test
// uses ?welcome=1 to exercise the real first-start preference (missing means show Welcome).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (new URL(location.href).searchParams.has('welcome')) return;
    const nativeOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name: string, version?: number): IDBOpenDBRequest {
      const request = nativeOpen.call(this, name, version);
      if (name === 'guitardsl-workspace') request.addEventListener('success', () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains('settings')) return;
          const transaction = db.transaction('settings', 'readwrite');
          transaction.objectStore('settings').put({ key: 'web-welcome-v1', value: { suppressOnStartup: true } });
        } catch { /* The app will report actual storage failures through its normal UI. */ }
      }, { once: true });
      return request;
    };
  });
});

async function readEditorSource(page: Page): Promise<string> {
  return page.evaluate(() => (window as Window & { __guitarDslReadSource?: () => string }).__guitarDslReadSource?.() ?? '');
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const location = message.location();
    const text = message.text();
    const fontAsset = /\/media\/fonts\/NotoSansJP-(?:Regular|Bold)\.ttf(?:[?#][^\s]*)?/;
    const knownOpaqueOriginFontNoise = text.includes("from origin 'null' has been blocked by CORS policy") && fontAsset.test(text);
    const knownOpaqueFontLoadNoise = text === 'Failed to load resource: net::ERR_FAILED' && fontAsset.test(location.url);
    if (knownOpaqueOriginFontNoise || knownOpaqueFontLoadNoise) return;
    errors.push(`${location.url || '<host>'}: ${text}`);
  });
  return errors;
}

async function assertWelcomeLinks(page: Page, locale: 'en' | 'ja') {
  const labels = locale === 'en'
    ? ['Help', 'Terms of Service', 'Licenses (MIT/OSS)', 'Privacy Policy', 'Source code (GitHub)']
    : ['ヘルプ', '利用規約', 'ライセンス（MIT/OSS）', 'プライバシーポリシー', 'ソースコード（GitHub）'];
  const links = page.getByRole('navigation', { name: locale === 'en' ? 'Links' : 'リンク', exact: true });
  await expect(links).toBeVisible();
  await expect(links.locator('li')).toHaveCount(5);
  await expect(links.locator('li')).toHaveText(labels);
  await expect(links.getByRole('button')).toHaveCount(1);
  await expect(links.getByRole('link')).toHaveCount(4);
  const language = locale;
  const anchors = await links.getByRole('link').all();
  const targets = await Promise.all(anchors.map(async anchor => ({
    href: await anchor.getAttribute('href'),
    target: await anchor.getAttribute('target'),
    rel: await anchor.getAttribute('rel')
  })));
  expect(targets).toEqual([
    { href: `/terms/${language}/`, target: '_blank', rel: 'noopener noreferrer' },
    { href: `/licenses/${language}/`, target: '_blank', rel: 'noopener noreferrer' },
    { href: `/privacy/${language}/`, target: '_blank', rel: 'noopener noreferrer' },
    { href: 'https://github.com/puchinya/vscode-guitar-dsl', target: '_blank', rel: 'noopener noreferrer' }
  ]);
  for (const legalLink of targets.slice(0, 3)) {
    expect(new URL(legalLink.href!, page.url()).origin).toBe(new URL(page.url()).origin);
  }
  return links;
}

test('keeps unsupported frame-ancestors out of meta CSP and retains the Preview sandbox', async ({ page }) => {
  const ignoredDirectiveWarnings: string[] = [];
  const unloadWarnings: string[] = [];
  page.on('console', message => {
    if (/Content Security Policy directive ['"]frame-ancestors['"] is ignored/i.test(message.text())) {
      ignoredDirectiveWarnings.push(message.text());
    }
    if (/unload.*(?:not allowed|deprecated|disallow)|(?:not allowed|deprecated).*unload/i.test(message.text())) {
      unloadWarnings.push(message.text());
    }
  });
  await page.goto('/');

  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toBeTruthy();
  expect(policy).not.toMatch(/(?:^|;)\s*frame-ancestors\b/i);
  for (const directive of [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https://www.googleapis.com https://accounts.google.com https://oauth2.googleapis.com",
    'frame-src https://*.google.com https://accounts.google.com',
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'self'"
  ]) expect(policy).toContain(directive);

  await expect(page.locator('#score-frame')).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  expect(ignoredDirectiveWarnings).toEqual([]);
  expect(unloadWarnings).toEqual([]);
});

test('shows and persists the non-document Welcome tab without mutating the restored score', async ({ page }, testInfo) => {
  const googleRequests: string[] = [];
  page.on('request', request => { if (/googleapis\.com|accounts\.google\.com/.test(request.url())) googleRequests.push(request.url()); });
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/?welcome=1');
  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('.welcome-actions button')).toHaveCount(3);
  await expect(page.locator('.welcome-page > .welcome-content > .welcome-hero')).toBeVisible();
  await expect(page.locator('.welcome-page .welcome-footer')).toBeVisible();
  await expect(page.locator('.welcome-about, .welcome-eyebrow, .welcome-grid, .welcome-divider')).toHaveCount(0);
  const welcomeLinks = await assertWelcomeLinks(page, 'en');
  await expect(page.locator('.welcome-columns')).toHaveCSS('display', 'grid');
  const flatSurfaceStyles = await page.locator('.welcome-columns, .welcome-start-column, .welcome-links, .welcome-links button, .welcome-links a').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return { borderWidth: style.borderWidth, borderRadius: style.borderRadius, background: style.backgroundColor, boxShadow: style.boxShadow };
  }));
  for (const style of flatSurfaceStyles) {
    expect(style.borderWidth).toBe('0px');
    expect(style.borderRadius).toBe('0px');
    expect(style.background).toBe('rgba(0, 0, 0, 0)');
    expect(style.boxShadow).toBe('none');
  }
  await expect(page.getByRole('button', { name: 'Create New Score' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect and Use Google Drive' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Tutorial' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import file' })).toHaveCount(0);
  await expect(page.locator('#source-pane')).toBeHidden();
  await expect(page.locator('#inspector-tabs-host')).toBeAttached();
  await expect(page.locator('#inspector-content')).toBeAttached();
  const actionStyles = await page.locator('.welcome-actions button').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return { borderStyle: style.borderStyle, borderWidth: style.borderWidth, background: style.backgroundColor,
      boxShadow: style.boxShadow, borderRadius: style.borderRadius, width: element.getBoundingClientRect().width };
  }));
  for (const style of actionStyles) {
    expect(style.borderStyle).toBe('none');
    expect(style.borderWidth).toBe('0px');
    expect(style.background).toBe('rgba(0, 0, 0, 0)');
    expect(style.boxShadow).toBe('none');
    expect(style.borderRadius).toBe('0px');
    expect(style.width).toBeLessThan(400);
  }
  expect(new Set(actionStyles.map(style => style.width)).size).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Create New Score' }).hover();
  await expect.poll(() => page.getByRole('button', { name: 'Create New Score' }).evaluate(element => getComputedStyle(element.querySelector('span')!).textDecorationLine)).toBe('underline');
  const keyboardFocusedAction = page.getByRole('button', { name: 'Connect and Use Google Drive' });
  if (testInfo.project.name !== 'webkit') {
    await page.getByRole('button', { name: 'Create New Score' }).focus();
    await page.keyboard.press('Tab');
    await expect(keyboardFocusedAction).toBeFocused();
    const focusOutline = await keyboardFocusedAction.evaluate(element => ({ style: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }));
    expect(focusOutline).toEqual({ style: 'solid', width: '2px' });
    await page.getByRole('button', { name: 'Start Tutorial' }).focus();
    await page.keyboard.press('Tab');
    const helpLink = welcomeLinks.getByRole('button', { name: 'Help', exact: true });
    await expect(helpLink).toBeFocused();
    const helpFocusOutline = await helpLink.evaluate(element => ({ style: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }));
    expect(helpFocusOutline).toEqual({ style: 'solid', width: '2px' });
    await page.keyboard.press('Tab');
    const termsLink = welcomeLinks.getByRole('link', { name: 'Terms of Service', exact: true });
    await expect(termsLink).toBeFocused();
    const termsFocusOutline = await termsLink.evaluate(element => ({ style: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }));
    expect(termsFocusOutline).toEqual({ style: 'solid', width: '2px' });
  } else {
    // WebKit follows the host's macOS setting for tabbing through buttons. Verify focus styling
    // in Chromium/Firefox and retain WebKit's layout/state checks without assuming that setting.
    await keyboardFocusedAction.focus();
    await expect(keyboardFocusedAction).toBeFocused();
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.screenshot({ path: testInfo.outputPath('welcome-en.png'), fullPage: true });
  await page.context().setOffline(true);
  await expect(page.getByRole('region', { name: 'Welcome to GuitarDSL' }).getByText('Google Drive is unavailable offline', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect and Use Google Drive' })).toHaveCount(0);
  await page.context().setOffline(false);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const originalSource = await readEditorSource(page);
  expect(originalSource).toContain('title: My song');
  await expect(page.getByRole('checkbox', { name: 'Do not show this page again' })).not.toBeChecked();

  await page.getByRole('checkbox', { name: 'Do not show this page again' }).click();
  await expect(page.getByRole('checkbox', { name: 'Do not show this page again' })).toBeChecked();
  await page.reload();
  await expect(welcomeTab).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, originalSource);

  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Welcome', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'Do not show this page again' }).click();
  await expect(page.getByRole('checkbox', { name: 'Do not show this page again' })).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, originalSource);
  expect(googleRequests).toEqual([]);
});

test('returns to Welcome after closing the final score and to the empty workspace after closing Welcome', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');

  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(scoreTab).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#open-tabs')).toHaveAttribute('role', 'tablist');
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);
  await expect(scoreTab.locator('xpath=..').locator('.tab-save-state')).toHaveAttribute('data-state', /local-saved|draft/);

  await scoreTab.focus();
  await page.keyboard.press('Enter');
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();

  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Welcome to GuitarDSL' })).toBeVisible();
  await expect(page.locator('.split-view')).toBeHidden();
  await expect(page.locator('#open-tabs [role="tab"]')).toHaveCount(1);
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);

  await page.getByRole('button', { name: 'Close Welcome', exact: true }).click();
  await expect(page.locator('#open-tabs [role="tab"]')).toHaveCount(0);
  await expect(page.locator('.tabs')).toHaveClass(/tabs-empty/);
  await expect(page.locator('.split-view')).toBeHidden();
  await expect(page.locator('#source-pane')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Welcome to GuitarDSL' })).toBeHidden();
});

test('closing Welcome restores the selected document and its rendered Preview', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');

  await page.getByRole('button', { name: 'Close Welcome', exact: true }).click();
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.split-view')).toBeVisible();
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);
});

test('closing Welcome invalidates a delayed viewport capture', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const previewBody = page.frameLocator('#score-frame').locator('body');
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  const tab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision));
  await holdPreviewMessage(page, 'previewViewportStateCheckAcknowledged');

  await page.locator('#menu-help-trigger').click();
  await page.locator('#help-menu').getByRole('menuitem', { name: 'Welcome', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewMessageHeld?: boolean;
  }).__issue196PreviewMessageHeld)).toBe(true);
  await page.getByRole('button', { name: 'Close Welcome', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveCount(0);

  await releasePreviewMessage(page);
  await expect(page.getByRole('region', { name: 'Welcome to GuitarDSL' })).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('a delayed view-mode response after BFCache suspension cannot change mode or persist layout', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return Boolean(await indexedDb.getValue('settings', 'web-layout-v1'));
  })).toBe(true);
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const original = indexedDb.setValue.bind(indexedDb);
    const target = window as Window & { __issue196LayoutWriteCount?: number };
    target.__issue196LayoutWriteCount = 0;
    indexedDb.setValue = async (...args) => {
      if (args[0] === 'settings' && args[1] === 'web-layout-v1') {
        target.__issue196LayoutWriteCount = (target.__issue196LayoutWriteCount ?? 0) + 1;
      }
      return original(...args);
    };
  });
  await page.waitForTimeout(350);
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  await holdPreviewMessage(page, 'previewViewportStateCheckAcknowledged');
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#view-source')?.click();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewMessageHeld?: boolean;
  }).__issue196PreviewMessageHeld)).toBe(true);
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  await page.waitForTimeout(300);
  const suspendedWrites = await page.evaluate(() => (window as Window & {
    __issue196LayoutWriteCount?: number;
  }).__issue196LayoutWriteCount ?? 0);

  await releasePreviewMessage(page);
  await page.waitForTimeout(350);
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  expect(await page.evaluate(() => (window as Window & {
    __issue196LayoutWriteCount?: number;
  }).__issue196LayoutWriteCount ?? 0)).toBe(suspendedWrites);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
});

test('Welcome document switches reuse a current Preview and report no unexpected console errors', async ({ page }, testInfo) => {
  const runtimeErrors: string[] = [];
  const consoleErrors = collectConsoleErrors(page);
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');

  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  const previewSvg = preview.locator('.spread-sheet svg').first();
  await scoreTab.click();
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  await expect(previewSvg).toBeAttached();
  await page.evaluate(() => {
    (window as Window & { __previewFrameForIssue196?: Element | null }).__previewFrameForIssue196 = document.querySelector('#score-frame');
  });

  await welcomeTab.click();
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  if (process.env.GUITARDSL_ISSUE_196_CAPTURE === '1') {
    await page.screenshot({ path: testInfo.outputPath('issue-196-welcome-selected.png'), fullPage: true });
  }
  const generation = async () => Number(await previewBody.getAttribute('data-preview-generation'));
  const initialGeneration = await generation();
  await scoreTab.click();
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(generation).toBe(initialGeneration);
  await expect(previewSvg).toBeVisible();
  if (process.env.GUITARDSL_ISSUE_196_CAPTURE === '1') {
    await page.screenshot({ path: testInfo.outputPath('issue-196-score-preview-restored.png'), fullPage: true });
  }

  for (let cycle = 0; cycle < 2; cycle += 1) {
    const beforeWelcome = await generation();
    await welcomeTab.click();
    await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
    await expect.poll(generation).toBe(beforeWelcome);
    await scoreTab.click();
    await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
    await expect.poll(generation).toBe(beforeWelcome);
    await expect(previewSvg).toBeVisible();
  }

  await page.getByRole('button', { name: 'Score view', exact: true }).click();
  const beforeScoreResume = await generation();
  await welcomeTab.click();
  await scoreTab.click();
  await expect.poll(generation).toBe(beforeScoreResume);
  await expect(previewSvg).toBeVisible();

  await page.getByRole('button', { name: 'Source view', exact: true }).click();
  await expect(page.locator('#score-pane')).toBeHidden();
  const beforeSourceResume = await generation();
  await welcomeTab.click();
  await scoreTab.click();
  await expect.poll(generation).toBe(beforeSourceResume);
  await page.getByRole('button', { name: 'Split view', exact: true }).click();
  await expect.poll(generation).toBe(beforeSourceResume);
  await expect(previewSvg).toBeVisible();

  const dimensions = await Promise.all([
    page.locator('#score-frame').evaluate(element => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }),
    previewSvg.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    })
  ]);
  for (const size of dimensions) {
    expect(size.width).toBeGreaterThan(0);
    expect(size.height).toBeGreaterThan(0);
  }
  const renderedIdentity = await previewBody.evaluate(element => ({
    uri: element.getAttribute('data-preview-document-uri'),
    version: element.getAttribute('data-preview-document-version')
  }));
  const document = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ identity: { storage: string; fileId: string }; revision: number }>;
  }).__guitarDslReadTabs?.()[0]);
  expect(document).toBeTruthy();
  expect(renderedIdentity.uri).toBe(`local:${document!.identity.fileId}`);
  expect(renderedIdentity.version).toBe(String(document!.revision));
  expect(await page.evaluate(() => (window as Window & { __previewFrameForIssue196?: Element | null }).__previewFrameForIssue196
    === document.querySelector('#score-frame'))).toBe(true);
  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

test('Welcome return preserves a current Preview edit draft, scroll, and playback state', async ({ page }) => {
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1600, height: 600 });
  await page.goto('/?welcome=1');

  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = `key: C\n\n[Verse]\n${Array.from({ length: 48 }, () => 'C | G | Am | F |').join('\n')}\n`;
  await editor.fill(source);

  const revision = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ revision: number }>;
  }).__guitarDslReadTabs?.()[0]?.revision ?? -1);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(revision));
  await preview.locator('#preview-mode-select').selectOption('edit');
  await expect(previewBody).toHaveAttribute('data-preview-ui-mode', 'edit');
  const target = preview.locator('#preview-edit-target');
  const chord = target.locator('option').filter({ hasText: 'chord · C' }).first();
  await target.selectOption(await chord.getAttribute('value') ?? '');
  const editValue = preview.locator('#preview-edit-value');
  const pendingDraft = 'unapplied preview draft';
  await editValue.fill(pendingDraft);

  const scrollBefore = await previewBody.evaluate(body => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    return window.scrollY;
  });
  expect(scrollBefore).toBeGreaterThan(0);
  await recordAudioTimeline(page);
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(async () => (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length).toBeGreaterThan(0);
  const generationBefore = await previewBody.getAttribute('data-preview-generation');

  await welcomeTab.click();
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await scoreTab.click();
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-generation', generationBefore ?? '');
  await expect(editValue).toHaveValue(pendingDraft);
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(() => previewBody.evaluate((_body, expected) => Math.abs(window.scrollY - expected) <= 1, scrollBefore))
    .toBe(true);
  await expectEditorSource(page, source);
});

test('closing the document represented by the Preview stops playback and clears it', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);
  const runtimeErrors: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill(`[Verse]\n${Array.from({ length: 8 }, () => 'C | G | Am | F |').join('\n')}\n`);

  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  const revision = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ revision: number }>;
  }).__guitarDslReadTabs?.()[0]?.revision ?? -1);
  expect(revision).toBeGreaterThan(0);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(revision));
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await page.evaluate(() => {
    const target = window as Window & { __issue196PreviewCloseStopAcknowledged?: boolean };
    target.__issue196PreviewCloseStopAcknowledged = false;
    const frame = document.querySelector<HTMLIFrameElement>('#score-frame');
    window.addEventListener('message', event => {
      const envelope = event.data as {
        channel?: string;
        message?: { command?: string; workspaceLockIds?: string[] }
      } | null;
      const data = envelope?.channel === 'guitardsl-preview' ? envelope.message : undefined;
      if (event.source === frame?.contentWindow && data?.command === 'progressionAudioLeaseStateAcknowledged'
        && data.workspaceLockIds?.some(id => id.startsWith('workspace-close-'))) {
        target.__issue196PreviewCloseStopAcknowledged = true;
      }
    });
  });

  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewCloseStopAcknowledged?: boolean;
  }).__issue196PreviewCloseStopAcknowledged)).toBe(true);
  await expect(page.frameLocator('#score-frame').locator('#btn-play')).toHaveCount(0);
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg')).toHaveCount(0);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', '');
  await expect(previewBody).toContainText('No score');
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).not.toContain('data-preview-document-uri');
  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

test('sandboxed Preview keeps one Vue root and stops old playback before the next snapshot can play', async ({ page }, testInfo) => {
  const consoleErrors = collectConsoleErrors(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await installFakeAudio(page);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await page.evaluate(() => {
    const target = window as Window & { __issue189AudioEvents?: Array<{ kind: string; id: string }> };
    target.__issue189AudioEvents = [];
    window.addEventListener('message', event => {
      if (event.source === window || event.data?.channel !== 'guitardsl-test-audio') return;
      const data = event.data as { kind: string; id: string };
      target.__issue189AudioEvents?.push({ kind: data.kind, id: data.id });
    });
  });
  const readAudioEvents = () => page.evaluate(() =>
    (window as Window & { __issue189AudioEvents?: Array<{ kind: string; id: string }> }).__issue189AudioEvents ?? []);
  const waitForCurrentPreviewToSettle = async () => {
    try {
      await expect.poll(async () => {
        const tab = await readFirstWorkspaceTab(page);
        const identity = await previewBody.evaluate(body => ({
          version: body.dataset.previewDocumentVersion,
          ready: body.dataset.previewInteractionsReady
        }));
        return Boolean(tab && identity.version === String(tab.revision) && identity.ready === 'true');
      }).toBe(true);
    } catch (error) {
      const [delivery, frame] = await Promise.all([
        readPreviewDeliveryTestState(page),
        previewBody.evaluate(body => ({ ...body.dataset, html: body.ownerDocument.documentElement.outerHTML.slice(0, 700),
          readyState: body.ownerDocument.readyState,
          mountSurface: typeof (body.ownerDocument.defaultView as Window & { GuitarDslUI?: { mountSurface?: unknown } }).GuitarDslUI?.mountSurface }))
      ]);
      throw new Error(`${String(error)}; Preview delivery=${JSON.stringify(delivery)}; frame=${JSON.stringify(frame)}; console=${JSON.stringify(consoleErrors)}`);
    }
    const tab = await readFirstWorkspaceTab(page);
    const generation = await previewBody.getAttribute('data-preview-generation');
    // Let the 250 ms source render debounce and the frame-ready handshake finish before playback starts.
    await page.waitForTimeout(350);
    await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision));
    await expect(previewBody).toHaveAttribute('data-preview-generation', generation ?? '');
    await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  };
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const firstSource = `title: Preview playback before redraw\n\n[Verse]\n${Array.from({ length: 8 }, () => 'C | G | Am | F |').join('\n')}\n`;
  await editor.fill(firstSource);
  await waitForCurrentPreviewToSettle();
  const pageCount = await preview.locator('.spread-sheet svg.sheet-svg').count();
  expect(pageCount).toBeGreaterThan(1);
  await preview.locator('.spread-sheet svg.sheet-svg').nth(1).evaluate(svg => {
    (window as Window & { __issue203UnchangedPage?: SVGSVGElement }).__issue203UnchangedPage = svg;
  });
  const firstPageOnlyEdit = firstSource.replace('C | G | Am | F |', 'D | G | Am | F |');
  await editor.fill(firstPageOnlyEdit);
  await waitForCurrentPreviewToSettle();
  expect(await preview.locator('.spread-sheet svg.sheet-svg').nth(1).evaluate(svg =>
    (window as Window & { __issue203UnchangedPage?: SVGSVGElement }).__issue203UnchangedPage === svg))
    .toBe(true);
  const playbackPresentation = await preview.locator('.playback-control-btn').evaluateAll(buttons => ({
    viewportWidth: buttons[0]?.ownerDocument.documentElement.clientWidth ?? 0,
    toolbarBackground: getComputedStyle(buttons[0]!.closest('.toolbar-container')!).backgroundColor,
    buttons: buttons.map(button => {
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      const glyphRect = button.firstElementChild?.getBoundingClientRect();
      return { id: button.id, background: style.backgroundColor, width: rect.width, height: rect.height,
        fontSize: style.fontSize, paddingLeft: style.paddingLeft, paddingRight: style.paddingRight,
        iconWidth: glyphRect?.width, iconHeight: glyphRect?.height, disabled: (button as HTMLButtonElement).disabled,
        iconText: button.firstElementChild?.textContent?.trim() };
    })
  }));
  expect(playbackPresentation.toolbarBackground).toBe('rgb(255, 255, 255)');
  expect(playbackPresentation.buttons.map(button => button.id)).toEqual(['btn-play', 'btn-pause', 'btn-stop']);
  expect(playbackPresentation.buttons.map(button => button.iconText)).toEqual(['▶', 'Ⅱ', '■']);
  for (const button of playbackPresentation.buttons) {
    expect(button.background).toBe('rgb(242, 243, 246)');
    expect(button.height).toBe(30);
    expect(button.fontSize).toBe(playbackPresentation.viewportWidth <= 440 ? '11px' : '12px');
    if (playbackPresentation.viewportWidth <= 360) expect(button.width).toBe(28);
    else if (playbackPresentation.viewportWidth <= 440) expect(button.width).toBe(30);
    else expect(button.paddingLeft).toBe(button.paddingRight);
  }
  if (testInfo.project.name === 'chromium' && playbackPresentation.viewportWidth > 440) {
    for (const button of playbackPresentation.buttons) {
      expect(button.iconWidth).toBeGreaterThan(0);
      expect(button.iconHeight).toBe(14);
      expect(button.width).toBeCloseTo(button.iconWidth + Number.parseFloat(button.paddingLeft)
        + Number.parseFloat(button.paddingRight) + 2, 2);
    }
  }
  const playbackMarkup = await preview.locator('body').evaluate(body => body.innerHTML.slice(0, 2200));
  expect(await preview.locator('#btn-play').count(), playbackMarkup).toBe(1);
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await preview.locator('#preview-root').evaluate(root => {
    const doc = root.ownerDocument;
    const win = doc.defaultView as Window & { __issue203PreviewTrace?: { root: Element; documentOpenCount: number; sampling: boolean; frames: boolean[] } };
    const trace = { root, documentOpenCount: 0, sampling: true, frames: [] as boolean[] };
    win.__issue203PreviewTrace = trace;
    const originalOpen = doc.open.bind(doc);
    Object.defineProperty(doc, 'open', { configurable: true, value: () => { trace.documentOpenCount += 1; return originalOpen(); } });
    const sample = () => {
      if (!trace.sampling) return;
      trace.frames.push(Boolean(root.querySelector('.sheet-pages-wrapper svg.sheet-svg')));
      win.requestAnimationFrame(sample);
    };
    win.requestAnimationFrame(sample);
  });
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(async () => (await readAudioEvents()).filter(event => event.kind === 'created').length).toBe(1);
  const firstAudioEvents = await readAudioEvents();
  const firstVoices = firstAudioEvents.filter(event => event.kind === 'oscillator-started').map(event => event.id);

  const firstVersion = Number(await previewBody.getAttribute('data-preview-document-version'));
  const secondSource = `title: Preview playback after redraw\n\n[Verse]\n${Array.from({ length: 8 }, () => 'D | A | Bm | G |').join('\n')}\n`;
  await editor.fill(secondSource);
  await expect.poll(async () => Number(await previewBody.getAttribute('data-preview-document-version'))).toBeGreaterThan(firstVersion);
  await waitForCurrentPreviewToSettle();
  await editor.press('Escape');
  await expect.poll(async () => (await readAudioEvents()).filter(event => event.kind === 'oscillator-stopped').length)
    .toBeGreaterThanOrEqual(firstVoices.length);
  const frameStability = await preview.locator('#preview-root').evaluate(root => {
    const win = root.ownerDocument.defaultView as Window & { __issue203PreviewTrace?: { root: Element; documentOpenCount: number; sampling: boolean; frames: boolean[] } };
    const trace = win.__issue203PreviewTrace;
    if (!trace) return undefined;
    trace.sampling = false;
    return { sameRoot: trace.root === root, documentOpenCount: trace.documentOpenCount, frames: [...trace.frames] };
  });
  expect(frameStability?.sameRoot).toBe(true);
  expect(frameStability?.documentOpenCount).toBe(0);
  expect(frameStability?.frames.length).toBeGreaterThan(2);
  expect(frameStability?.frames.every(Boolean)).toBe(true);
  await testInfo.attach('issue-203-frame-trace.json', { body: Buffer.from(JSON.stringify(frameStability, null, 2)), contentType: 'application/json' });
  if (testInfo.project.name === 'chromium') {
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-203');
    await mkdir(evidenceDir, { recursive: true });
    await page.mouse.move(1595, 895);
    const screenshot = await page.screenshot();
    await writeFile(resolve(evidenceDir, 'preview-web-chromium-current-1600x900.png'), screenshot);
    await writeFile(resolve(evidenceDir, 'preview-frame-trace.json'), JSON.stringify(frameStability, null, 2) + '\n');
    await writeFile(resolve(evidenceDir, 'preview-control-geometry.json'), JSON.stringify({
      viewport: { width: 1600, height: 900 },
      previewFrameWidth: await page.locator('#score-frame').evaluate(frame => frame.getBoundingClientRect().width),
      buttons: playbackPresentation.buttons
    }, null, 2) + '\n');
    await testInfo.attach('issue-203-preview-web-chromium-current-1600x900.png', { body: screenshot, contentType: 'image/png' });
  }
  await testInfo.attach('issue-203-frame-trace.json', { body: Buffer.from(JSON.stringify(frameStability, null, 2)), contentType: 'application/json' });
  await expect(preview.locator('#btn-play')).toBeEnabled();

  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(async () => (await readAudioEvents()).filter(event => event.kind === 'oscillator-started').length)
    .toBeGreaterThan(firstVoices.length);
  await expect.poll(async () => (await readAudioEvents()).filter(event => event.kind === 'created').length).toBe(1);
  const events = await readAudioEvents();
  const createdIds = events.filter(event => event.kind === 'created').map(event => event.id);
  expect(new Set(createdIds).size).toBe(1);
  const stoppedIds = new Set(events.filter(event => event.kind === 'oscillator-stopped').map(event => event.id));
  expect(firstVoices.every(id => stoppedIds.has(id))).toBe(true);
  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});

test('Issue #208 Preview playback overlay and preferences survive Web host reload', async ({ page }, testInfo) => {
  const consoleErrors = collectConsoleErrors(page);
  const runtimeErrors: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?welcome=1');
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const source = `title: Issue 208 Preview compatibility\n\n[Verse]\n${Array.from({ length: 8 }, () => 'C | G | Am | F |').join('\n')}\n`;
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(source);
  await waitForInitialPreviewToSettle(page);
  await expect(preview.locator('.playback-highlight')).toHaveCount(0);
  await expect(preview.locator('.playback-playhead')).toHaveCount(0);

  await preview.locator('#view-export-toggle').click();
  await preview.locator('#view-export-panel [data-mode="web"]').click();
  await expect(previewBody).toHaveAttribute('data-display-mode', 'web');
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(preview.locator('.web-score-container .playback-highlight')).toHaveCount(1);
  await expect(preview.locator('.web-score-container .playback-playhead')).toHaveCount(1);
  await expect(preview.locator('.sheet-pages-wrapper .playback-highlight')).toHaveCount(0);
  await expect(preview.locator('.sheet-pages-wrapper .playback-playhead')).toHaveCount(0);

  await preview.locator('#preview-root').evaluate(root => {
    const win = root.ownerDocument.defaultView as Window & {
      __issue208OverlayTrace?: { sampling: boolean; frames: Array<{ atMs: number; x: number | null }> };
    };
    const trace = { sampling: true, frames: [] as Array<{ atMs: number; x: number | null }> };
    win.__issue208OverlayTrace = trace;
    const sample = () => {
      if (!trace.sampling) return;
      const line = root.querySelector<SVGLineElement>('.web-score-container .playback-playhead');
      trace.frames.push({ atMs: performance.now(), x: line ? Number(line.getAttribute('x1')) : null });
      win.requestAnimationFrame(sample);
    };
    win.requestAnimationFrame(sample);
  });
  for (const seconds of [0.08, 0.16, 0.24, 0.32, 0.4]) {
    await page.locator('#score-frame').evaluate((frame, currentTime) => {
      frame.contentWindow?.postMessage({ channel: 'guitardsl-test-audio-clock', currentTime }, '*');
    }, seconds);
    await page.waitForTimeout(50);
  }
  const overlayTrace = await preview.locator('#preview-root').evaluate(root => {
    const win = root.ownerDocument.defaultView as Window & {
      __issue208OverlayTrace?: { sampling: boolean; frames: Array<{ atMs: number; x: number | null }> };
    };
    const trace = win.__issue208OverlayTrace;
    if (!trace) return [];
    trace.sampling = false;
    return trace.frames;
  });
  expect(overlayTrace.length).toBeGreaterThan(5);
  expect(new Set(overlayTrace.map(frame => frame.x).filter((x): x is number => x !== null)).size).toBeGreaterThan(2);
  await testInfo.attach('issue-208-preview-overlay-frames.json', { body: Buffer.from(JSON.stringify(overlayTrace, null, 2)), contentType: 'application/json' });

  await preview.locator('#btn-pause').click();
  const pausedX = await preview.locator('.web-score-container .playback-playhead').getAttribute('x1');
  await page.waitForTimeout(80);
  await expect(preview.locator('.web-score-container .playback-playhead')).toHaveAttribute('x1', pausedX ?? '');
  const seek = preview.locator('#playback-seek');
  await seek.evaluate(element => {
    const input = element as HTMLInputElement;
    input.value = String(Math.min(0.75, Number(input.max) / 2));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(() => preview.locator('.web-score-container .playback-playhead').getAttribute('x1'))
    .not.toBe(pausedX);
  if (testInfo.project.name === 'chromium') {
    const evidence = await preview.locator('#preview-root').screenshot();
    const scoreEvidence = await preview.locator('.web-score-container').screenshot();
    const frameEvidence = await page.locator('#score-frame').screenshot();
    await testInfo.attach('issue-208-preview-playback-overlay-web.png', { body: evidence, contentType: 'image/png' });
    await testInfo.attach('issue-208-preview-playback-overlay-score-web.png', { body: scoreEvidence, contentType: 'image/png' });
    await testInfo.attach('issue-208-preview-playback-overlay-frame-viewport.png', { body: frameEvidence, contentType: 'image/png' });
    const trace = await preview.locator('#preview-root').evaluate(root => {
      const win = root.ownerDocument.defaultView;
      const score = root.querySelector('.web-score-container') as HTMLElement | null;
      const svg = score?.querySelector('svg');
      const firstText = svg?.querySelector('text');
      const line = root.querySelector<SVGLineElement>('.web-score-container .playback-playhead');
      const rect = root.querySelector<SVGRectElement>('.web-score-container .playback-highlight');
      return { viewport: { width: win?.innerWidth, height: win?.innerHeight }, scrollTop: win?.scrollY,
        scoreBounds: score?.getBoundingClientRect().toJSON(), svgBounds: svg?.getBoundingClientRect().toJSON(),
        firstText: firstText ? { text: firstText.textContent, bounds: firstText.getBoundingClientRect().toJSON() } : null,
        svgViewBox: svg?.getAttribute('viewBox'),
        displayMode: document.body.dataset.displayMode, visibleOverlayCount: root.querySelectorAll('.web-score-container .playback-highlight, .web-score-container .playback-playhead').length,
        line: line ? ['x1', 'x2', 'y1', 'y2', 'stroke', 'stroke-width'].map(key => [key, line.getAttribute(key)]) : [],
        lineBounds: line?.getBoundingClientRect().toJSON(),
        rectBounds: rect?.getBoundingClientRect().toJSON(),
        rect: rect ? ['x', 'y', 'width', 'height', 'fill', 'fill-opacity'].map(key => [key, rect.getAttribute(key)]) : [] };
    });
    await testInfo.attach('issue-208-preview-overlay-geometry.json', { body: Buffer.from(JSON.stringify(trace, null, 2)), contentType: 'application/json' });
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-208');
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(resolve(evidenceDir, 'preview-web-chromium.png'), evidence);
    await writeFile(resolve(evidenceDir, 'preview-web-chromium-score.png'), scoreEvidence);
    await writeFile(resolve(evidenceDir, 'preview-web-chromium-frame-viewport.png'), frameEvidence);
    await writeFile(resolve(evidenceDir, 'preview-web-overlay-frames.json'), JSON.stringify(overlayTrace, null, 2) + '\n');
    await writeFile(resolve(evidenceDir, 'preview-web-overlay-geometry.json'), JSON.stringify(trace, null, 2) + '\n');
  }

  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await preview.locator('#btn-stop').click();
  await expect(preview.locator('.playback-highlight')).toHaveCount(0);
  await expect(preview.locator('.playback-playhead')).toHaveCount(0);
  await preview.locator('#preview-mode-select').selectOption('practice');
  await expect(previewBody).toHaveAttribute('data-preview-ui-mode', 'practice');
  const guide = preview.locator('#practice-guide-panel');
  await expect(guide).toBeVisible();
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('1–4/32');
  await expect(preview.locator('#practice-guide-compact-next')).toBeEnabled();
  await preview.locator('#playback-seek').evaluate(element => {
    const input = element as HTMLInputElement;
    input.value = '0.4';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(preview.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await expect(preview.locator('.practice-guide-compact-measure.is-current')).toHaveCount(1);
  if (testInfo.project.name === 'chromium') {
    const guideFrame = await page.locator('#score-frame').screenshot();
    const guideTrace = await guide.evaluate(panel => ({
      range: panel.querySelector('#practice-guide-compact-range')?.textContent?.trim(),
      grid: panel.getAttribute('data-guide-grid'),
      panel: panel.getBoundingClientRect().toJSON(),
      currentMeasures: panel.querySelectorAll('.practice-guide-compact-measure.is-current').length,
      visiblePlayheads: panel.querySelectorAll('.practice-guide-compact-playhead:not([hidden])').length,
      playheadX: panel.querySelector('.practice-guide-compact-playhead:not([hidden])')?.getAttribute('x1')
    }));
    await testInfo.attach('issue-208-practice-guide-playing-web.png', { body: guideFrame, contentType: 'image/png' });
    await testInfo.attach('issue-208-practice-guide-geometry.json', { body: Buffer.from(JSON.stringify(guideTrace, null, 2)), contentType: 'application/json' });
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-208');
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(resolve(evidenceDir, 'preview-web-practice-guide-playing.png'), guideFrame);
    await writeFile(resolve(evidenceDir, 'preview-web-practice-guide-geometry.json'), JSON.stringify(guideTrace, null, 2) + '\n');
  }
  await preview.locator('#btn-pause').click();
  await preview.locator('#practice-speed').selectOption('75');
  await preview.locator('#practice-guide-grid').selectOption('8');
  await preview.locator('#practice-guide-melody-toggle').click();
  await preview.locator('#practice-guide-diagrams-toggle').click();
  await preview.locator('#practice-follow').click();
  await expect(preview.locator('#practice-follow')).toHaveAttribute('aria-pressed', 'false');
  await preview.locator('#practice-guide-compact-next').click();
  await preview.locator('#practice-guide-collapse').click();
  await preview.locator('#playback-options-toggle').click();
  await preview.locator('#count-in-toggle').check();
  await preview.locator('#metronome-toggle').check();
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getValue<{ previewPreferences?: Record<string, unknown> }>('settings', 'web-preferences'))?.previewPreferences;
  })).toMatchObject({ currentMode: 'web', countInEnabled: true, metronomeEnabled: true, practiceSpeed: 75,
    guideCollapsed: true, guideGrid: '8', guideMelodyVisible: false, guideDiagramsVisible: false,
    guideCompactStartOccurrence: 2, followEnabled: false });

  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await scoreTab.click();
  await waitForInitialPreviewToSettle(page);
  await expect(previewBody).toHaveAttribute('data-preview-ui-mode', 'normal');
  await expect(previewBody).toHaveAttribute('data-display-mode', 'web');
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  await expect(preview.locator('#playback-seek')).toHaveValue('0');
  await expect(preview.locator('.playback-highlight, .playback-playhead')).toHaveCount(0);
  await preview.locator('#preview-mode-select').selectOption('practice');
  await expect(preview.locator('#practice-speed')).toHaveValue('75');
  await expect(preview.locator('#practice-guide-grid')).toHaveValue('8');
  await expect(preview.locator('#practice-guide-melody-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(preview.locator('#practice-guide-diagrams-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(preview.locator('#practice-guide-collapse')).toHaveAttribute('aria-expanded', 'false');
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('3–6/32');
  await expect(preview.locator('#practice-follow')).toHaveAttribute('aria-pressed', 'false');
  await preview.locator('#playback-options-toggle').click();
  await expect(preview.locator('#count-in-toggle')).toBeChecked();
  await expect(preview.locator('#metronome-toggle')).toBeChecked();
  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

test('Issue #208 transport controls and Guide reprojection follow explicit state in Web Preview', async ({ page }, testInfo) => {
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await waitForInitialPreviewToSettle(page);
  const source = ['title: Issue 208 Guide transport', '', '[Verse]', ...Array.from({ length: 8 }, () => 'C | G | Am | F |')].join('\n') + '\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(source);
  await waitForInitialPreviewToSettle(page);
  const preview = page.frameLocator('#score-frame');
  await preview.locator('#preview-mode-select').selectOption('practice');
  const playback = await preview.locator('#playback-data').evaluate(element => JSON.parse(element.textContent || '{}') as {
    durationSeconds: number;
    labels: Record<string, string>;
    occurrences: Array<{ occurrenceIndex: number; startSeconds: number }>;
  });
  expect(playback.occurrences).toHaveLength(32);
  const seekTo = async (position: number): Promise<void> => preview.locator('#playback-seek').evaluate((element, value) => {
    const input = element as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, position);
  const guide = preview.locator('#practice-guide-panel');
  await seekTo(playback.occurrences[6]!.startSeconds);
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('7–10/32');
  await expect(guide.locator('.practice-guide-compact-measure.is-current')).toHaveAttribute('data-guide-occurrence-index', '6');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);

  await preview.locator('#playback-options-toggle').click();
  await preview.locator('#count-in-toggle').check();
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(preview.locator('#btn-play')).toBeDisabled();
  await expect(preview.locator('#btn-stop')).toBeEnabled();
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-counting-in', 'true');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await page.locator('#score-frame').evaluate((frame, currentTime) => {
    frame.contentWindow?.postMessage({ channel: 'guitardsl-test-audio-clock', currentTime }, '*');
  }, 10);
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-counting-in', 'false');
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-playback-transport', 'playing');
  await expect(preview.locator('#btn-play')).toBeDisabled();

  await preview.locator('#btn-pause').click();
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-playback-transport', 'paused');
  await expect(preview.locator('#btn-stop')).toBeEnabled();
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('#btn-play')).toHaveAttribute('aria-label', playback.labels.resume!);
  await seekTo(playback.occurrences[4]!.startSeconds);
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('5–8/32');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await expect(preview.locator('#btn-play')).toHaveAttribute('aria-label', playback.labels.resume!);
  await preview.locator('#practice-guide-grid').selectOption('8');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await preview.locator('#view-export-toggle').click();
  await preview.locator('#view-export-panel [data-mode="web"]').click();
  await expect(preview.locator('body')).toHaveAttribute('data-display-mode', 'web');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await preview.locator('#btn-stop').click();
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-playback-transport', 'stopped');
  await expect(preview.locator('#btn-stop')).toBeDisabled();
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(0);
  await expect(preview.locator('.playback-highlight, .playback-playhead')).toHaveCount(0);
  if (!(await preview.locator('#count-in-toggle').isVisible())) await preview.locator('#playback-options-toggle').click();
  await preview.locator('#count-in-toggle').uncheck();

  await seekTo(playback.durationSeconds - 0.2);
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(preview.locator('.toolbar-transport')).toHaveAttribute('data-counting-in', 'false');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  await page.locator('#score-frame').evaluate((frame, currentTime) => {
    frame.contentWindow?.postMessage({ channel: 'guitardsl-test-audio-clock', currentTime }, '*');
  }, playback.durationSeconds + 100);
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  await expect(preview.locator('#btn-stop')).toBeEnabled();
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('#btn-play')).toHaveAttribute('aria-label', playback.labels.play!);
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('29–32/32');
  await expect(guide.locator('.practice-guide-compact-measure.is-current')).toHaveAttribute('data-guide-occurrence-index', '31');
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  if (testInfo.project.name === 'chromium') {
    const screenshot = await guide.screenshot();
    const geometry = await guide.evaluate(panel => ({
      range: panel.querySelector('#practice-guide-compact-range')?.textContent?.trim(),
      currentOccurrence: panel.querySelector('.practice-guide-compact-measure.is-current')?.getAttribute('data-guide-occurrence-index'),
      playheadX: panel.querySelector('.practice-guide-compact-playhead:not([hidden])')?.getAttribute('x1'),
      playheadCount: panel.querySelectorAll('.practice-guide-compact-playhead:not([hidden])').length
    }));
    await testInfo.attach('issue-208-practice-guide-natural-end-web.png', { body: screenshot, contentType: 'image/png' });
    await testInfo.attach('issue-208-practice-guide-natural-end-geometry.json', { body: Buffer.from(JSON.stringify(geometry, null, 2)), contentType: 'application/json' });
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-208');
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(resolve(evidenceDir, 'preview-web-practice-guide-natural-end.png'), screenshot);
    await writeFile(resolve(evidenceDir, 'preview-web-practice-guide-natural-end-geometry.json'), JSON.stringify(geometry, null, 2) + '\n');
  }
  await preview.locator('#btn-stop').click();
  await expect(preview.locator('#btn-stop')).toBeDisabled();
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(0);
  await expect(guide.locator('.practice-guide-compact-measure.is-current')).toHaveAttribute('data-guide-occurrence-index', '0');
  await expect(preview.locator('#practice-guide-compact-range')).toHaveText('1–4/32');
  await expect(preview.locator('.playback-highlight, .playback-playhead')).toHaveCount(0);
});

test('Issue #208 Practice Guide keeps SVG nodes stable and projects seeks without a bank fade in Web Preview', async ({ page }) => {
  test.setTimeout(60_000);
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = ['title: Issue 208 stable Guide SVG', '', '[Verse]', ...Array.from({ length: 8 }, () => 'C | G | Am | F |')].join('\n') + '\n';
  await editor.fill(source);
  await waitForInitialPreviewToSettle(page);
  const preview = page.frameLocator('#score-frame');
  await preview.locator('#preview-mode-select').selectOption('practice');
  const playback = await preview.locator('#playback-data').evaluate(element => JSON.parse(element.textContent || '{}') as {
    occurrences: Array<{ occurrenceIndex: number; startSeconds: number }>;
  });
  expect(playback.occurrences).toHaveLength(32);
  const guide = preview.locator('#practice-guide-panel');
  // Capture the outgoing bank while it exists, even if a slow runner polls after the fade.
  await guide.evaluate(panel => {
    const win = panel.ownerDocument.defaultView as Window & { __issue208FadedOccurrences?: Set<string> };
    const faded = new Set<string>();
    win.__issue208FadedOccurrences = faded;
    const record = () => {
      const occurrence = panel.querySelector('#practice-guide-pair-page')?.getAttribute('data-guide-occurrence-index');
      if (occurrence && panel.querySelector('.practice-guide-bank-content[aria-hidden="true"]')) faded.add(occurrence);
    };
    new MutationObserver(record).observe(panel, { subtree: true, childList: true, attributes: true });
    record();
  });
  const seekTo = async (position: number): Promise<void> => preview.locator('#playback-seek').evaluate((element, value) => {
    const input = element as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, position);
  const advanceClock = async (currentTime: number): Promise<void> => {
    await page.locator('#score-frame').evaluate((frame, value) => {
      frame.contentWindow?.postMessage({ channel: 'guitardsl-test-audio-clock', currentTime: value }, '*');
    }, currentTime);
    await page.waitForTimeout(24);
  };
  await seekTo(playback.occurrences[0]!.startSeconds + 0.05);
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(guide.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await guide.evaluate(panel => {
    const card = panel.querySelector('.practice-guide-compact-measure.is-current')!;
    const svg = card.querySelector('.practice-guide-compact-svg')!;
    const playhead = svg.querySelector('.practice-guide-compact-playhead')!;
    const win = panel.ownerDocument.defaultView as Window & { __issue208GuideNodes?: { card: Element; svg: Element; playhead: Element; x: string } };
    win.__issue208GuideNodes = { card, svg, playhead, x: playhead.getAttribute('x1')! };
  });
  const initialX = await guide.evaluate(panel => {
    const win = panel.ownerDocument.defaultView as Window & { __issue208GuideNodes?: { x: string } };
    return Number(win.__issue208GuideNodes?.x);
  });
  const positionXs: number[] = [];
  for (const currentTime of [0.1, 0.25, 0.4]) {
    await advanceClock(currentTime);
    const sample = await guide.evaluate(panel => {
      const win = panel.ownerDocument.defaultView as Window & { __issue208GuideNodes?: { card: Element; svg: Element; playhead: Element } };
      const refs = win.__issue208GuideNodes!;
      const card = panel.querySelector('.practice-guide-compact-measure.is-current');
      const svg = card?.querySelector('.practice-guide-compact-svg');
      const playhead = svg?.querySelector('.practice-guide-compact-playhead');
      return { sameCard: card === refs.card, sameSvg: svg === refs.svg, samePlayhead: playhead === refs.playhead,
        x: Number(playhead?.getAttribute('x1')) };
    });
    expect(sample, 'playback ticks update the existing card, SVG and playhead nodes').toMatchObject({
      sameCard: true, sameSvg: true, samePlayhead: true
    });
    positionXs.push(sample.x);
  }
  expect(new Set([initialX, ...positionXs]).size).toBeGreaterThan(2);

  const waitForFade = async (occurrenceIndex: number): Promise<void> => {
    await expect.poll(async () => Number(await guide.locator('#practice-guide-pair-page').getAttribute('data-guide-occurrence-index')),
      { timeout: 5000 }).toBe(occurrenceIndex);
    await expect.poll(async () => guide.evaluate(panel => {
      const win = panel.ownerDocument.defaultView as Window & { __issue208FadedOccurrences?: Set<string> };
      return [...(win.__issue208FadedOccurrences ?? [])];
    }), { timeout: 5000 }).toContain(String(occurrenceIndex));
  };
  const clearOutgoing = async (occurrenceIndex: number): Promise<void> => {
    await expect.poll(async () => Number(await guide.locator('#practice-guide-pair-page').getAttribute('data-guide-occurrence-index')),
      { timeout: 5000 }).toBe(occurrenceIndex);
    await expect(guide.locator('.practice-guide-bank-content[aria-hidden="true"]')).toHaveCount(0);
    await expect(guide.locator('.practice-guide-bank-content')).toHaveCount(2);
  };
  let audioTime = 0.4;
  for (const target of [1, 2]) {
    const targetTime = playback.occurrences[target]!.startSeconds + 0.05;
    while (audioTime < targetTime - playback.occurrences[0]!.startSeconds) {
      audioTime = Math.min(targetTime - playback.occurrences[0]!.startSeconds, audioTime + 0.08);
      await advanceClock(audioTime);
    }
    if (target === 2) await waitForFade(target);
    else await expect.poll(async () => Number(await guide.locator('#practice-guide-pair-page').getAttribute('data-guide-occurrence-index'))).toBe(target);
  }
  await seekTo(playback.occurrences[3]!.startSeconds + 0.05);
  await clearOutgoing(3);
  await expect(guide.locator('.practice-guide-compact-measure.is-current')).toHaveAttribute('data-guide-occurrence-index', '3');

  const secondFadeTarget = playback.occurrences[4]!.startSeconds + 0.05;
  const nextAudioTime = audioTime + secondFadeTarget - (playback.occurrences[3]!.startSeconds + 0.05);
  audioTime = playback.occurrences[2]!.startSeconds + 0.05;
  while (audioTime < nextAudioTime) {
    audioTime = Math.min(nextAudioTime, audioTime + 0.08);
    await advanceClock(audioTime);
  }
  await waitForFade(4);
  await seekTo(playback.occurrences[6]!.startSeconds + 0.05);
  await clearOutgoing(6);
  await expect(guide.locator('#practice-guide-compact-range')).toHaveText('7–10/32');
  expect(await readEditorSource(page)).toBe(source);
});

test('Issue #208 preserves repeated occurrence selection and commits Practice loops atomically in Web Preview', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const sourceFor = (named: boolean): string => [
    'title: Issue 208 occurrence loops',
    'time: 4/4',
    ...(named ? ['[Verse]'] : []),
    '|: C | G | [1.] Am :| [2.] F ||',
    'mel: | c4/1 | d4/1 | e4/1 | f4/1 |'
  ].join('\n');
  const setLoopMode = async (mode: string): Promise<void> => {
    await preview.locator('#practice-loop').selectOption(mode);
  };
  const readLoopState = async () => preview.locator('#practice-loop').evaluate(element => {
    const loop = element as HTMLSelectElement;
    return { mode: loop.value, selectedOccurrenceIndex: loop.dataset.selectedOccurrenceIndex,
      selectedScoreSeconds: Number(loop.dataset.selectedScoreSeconds), startSeconds: Number(loop.dataset.loopStartSeconds),
      endSeconds: loop.dataset.loopEndSeconds === '' ? undefined : Number(loop.dataset.loopEndSeconds),
      abStartOccurrenceIndex: loop.dataset.abStartOccurrenceIndex, abEndOccurrenceIndex: loop.dataset.abEndOccurrenceIndex };
  });
  await editor.fill(sourceFor(false));
  await waitForInitialPreviewToSettle(page);
  await preview.locator('#preview-mode-select').selectOption('practice');
  const playback = JSON.parse((await preview.locator('#playback-data').textContent()) || '{}') as {
    occurrences: Array<{ occurrenceIndex: number; measureIndex: number; startSeconds: number; durationSeconds: number; sectionName?: string }>;
  };
  const firstRepeated = playback.occurrences.find(item => playback.occurrences.filter(other => other.measureIndex === item.measureIndex).length > 1)!;
  const target = playback.occurrences.find(item => item.measureIndex === firstRepeated.measureIndex
    && item.occurrenceIndex > firstRepeated.occurrenceIndex)!;
  expect(target).toBeDefined();
  expect(target.sectionName ?? '').toBe('');
  await preview.locator(`.practice-guide-compact-measure[data-guide-occurrence-index="${target.occurrenceIndex}"]`).click();
  const loop = preview.locator('#practice-loop');
  await expect(loop).toHaveAttribute('data-selected-occurrence-index', String(target.occurrenceIndex));
  await expect(loop).toHaveAttribute('data-selected-score-seconds', String(target.startSeconds));

  await setLoopMode('measure');
  let loopState = await readLoopState();
  expect(loopState).toMatchObject({ mode: 'measure', selectedOccurrenceIndex: String(target.occurrenceIndex),
    startSeconds: target.startSeconds, endSeconds: target.startSeconds + target.durationSeconds });
  await expect.poll(() => preview.locator('#playback-seek').inputValue()).toBe(String(target.startSeconds));
  await expect(preview.locator(`.practice-guide-compact-measure.is-current[data-guide-occurrence-index="${target.occurrenceIndex}"]`)).toHaveCount(1);

  await preview.locator(`.sheet-pages-wrapper [data-measure-index="${target.measureIndex}"]`).first().evaluate(element => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect(loop).toHaveAttribute('data-selected-occurrence-index', String(target.occurrenceIndex));
  await expect(loop).toHaveAttribute('data-loop-start-seconds', String(target.startSeconds));
  await setLoopMode('section');
  await expect(loop).toHaveValue('measure');
  await expect(loop).toHaveAttribute('data-selected-occurrence-index', String(target.occurrenceIndex));
  await expect(loop).toHaveAttribute('data-loop-start-seconds', String(target.startSeconds));
  await setLoopMode('ab');
  await expect(loop).toHaveValue('measure');
  await expect(loop).toHaveAttribute('data-loop-end-seconds', String(target.startSeconds + target.durationSeconds));

  await preview.locator('#practice-set-a').click();
  const middle = target.startSeconds + target.durationSeconds / 2;
  await preview.locator('#playback-seek').evaluate((element, value) => {
    const input = element as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, middle);
  await preview.locator('#practice-set-b').click();
  await expect(loop).toHaveValue('ab');
  await expect(loop).toHaveAttribute('data-ab-start-occurrence-index', String(target.occurrenceIndex));
  await expect(loop).toHaveAttribute('data-ab-end-occurrence-index', String(target.occurrenceIndex));
  await setLoopMode('measure');
  loopState = await readLoopState();
  expect(loopState).toMatchObject({ mode: 'measure', startSeconds: target.startSeconds,
    endSeconds: target.startSeconds + target.durationSeconds, abStartOccurrenceIndex: '', abEndOccurrenceIndex: '' });

  await editor.fill(sourceFor(true));
  await waitForInitialPreviewToSettle(page);
  const namedPlayback = JSON.parse((await preview.locator('#playback-data').textContent()) || '{}') as typeof playback;
  const namedTarget = namedPlayback.occurrences.find(item => item.measureIndex === target.measureIndex
    && item.occurrenceIndex > 0)!;
  expect(namedTarget.sectionName).toBe('Verse');
  await preview.locator(`.practice-guide-compact-measure[data-guide-occurrence-index="${namedTarget.occurrenceIndex}"]`).click();
  await setLoopMode('section');
  loopState = await readLoopState();
  expect(loopState.mode).toBe('section');
  expect(loopState.startSeconds).toBeLessThanOrEqual(namedTarget.startSeconds);
  expect(loopState.endSeconds).toBeGreaterThan(namedTarget.startSeconds + namedTarget.durationSeconds - 0.001);
  await preview.locator('#practice-set-a').click();
  await preview.locator('#playback-seek').evaluate((element, value) => {
    const input = element as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, namedTarget.startSeconds + namedTarget.durationSeconds / 2);
  await preview.locator('#practice-set-b').click();
  await expect(loop).toHaveValue('ab');
  await setLoopMode('section');
  loopState = await readLoopState();
  expect(loopState.mode).toBe('section');
  expect(loopState.abStartOccurrenceIndex).toBe('');
  expect(loopState.abEndOccurrenceIndex).toBe('');
});

test('sandboxed Preview keeps unchanged page nodes and rejects delayed invalidated snapshots', async ({ page }) => {
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const previewBody = page.frameLocator('#score-frame').locator('body');
  const source = `title: Stable page nodes\n\n[Verse]\n${Array.from({ length: 12 }, () => 'C | G | Am | F |').join('\n')}\n`;
  await editor.fill(source);
  await expect.poll(async () => {
    const tab = await readFirstWorkspaceTab(page);
    const identity = await previewBody.evaluate(body => ({ version: body.dataset.previewDocumentVersion, ready: body.dataset.previewInteractionsReady }));
    return Boolean(tab && identity.version === String(tab.revision) && identity.ready === 'true');
  }).toBe(true);
  const originalMode = await previewBody.getAttribute('data-preview-ui-mode');
  const duplicateSnapshotData = await previewBody.evaluate(body => ({
    identity: {
      surface: 'preview' as const, documentUri: body.dataset.previewDocumentUri!,
      documentVersion: Number(body.dataset.previewDocumentVersion),
      previewGeneration: Number(body.dataset.previewGeneration)
    }, surfaceEpoch: body.dataset.previewSurfaceEpoch!, attemptId: body.dataset.previewAttemptId!,
    revision: Number(body.dataset.previewRevision)
  }));
  await page.locator('#score-frame').evaluate((frame, data) => {
    const snapshot = { surface: 'preview', ...data, mode: 'edit',
      pages: [{ key: 'page-0', svg: '<svg class="sheet-svg" data-conflict="true"></svg>' }] };
    frame.contentWindow!.postMessage({ channel: 'guitardsl-preview-host', message: {
      type: 'setSnapshot', surface: 'preview', surfaceEpoch: snapshot.surfaceEpoch,
      attemptId: snapshot.attemptId, identity: snapshot.identity, snapshot
    } }, '*');
  }, duplicateSnapshotData);
  await expect(previewBody).toHaveAttribute('data-preview-ui-mode', originalMode ?? 'normal');
  const svgCount = await page.frameLocator('#score-frame').locator('.spread-sheet svg.sheet-svg').count();
  expect(svgCount).toBeGreaterThan(1);
  await page.frameLocator('#score-frame').locator('.spread-sheet svg.sheet-svg').nth(1).evaluate(svg => {
    (window as Window & { __issue203StablePage?: SVGSVGElement }).__issue203StablePage = svg;
  });
  await previewBody.evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & {
      __issue203SharedSnapshotGate?: { armed: boolean; attemptId?: string; release: () => void; promise: Promise<void> };
      __guitarDslHoldSharedSnapshotApply?: (snapshot: { attemptId: string }) => Promise<void> | undefined;
    };
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const gate = { armed: true, release, promise };
    child.__issue203SharedSnapshotGate = gate;
    child.__guitarDslHoldSharedSnapshotApply = snapshot => {
      if (!gate.armed) return undefined;
      gate.armed = false;
      gate.attemptId = snapshot.attemptId;
      return gate.promise;
    };
  });
  await editor.fill(source.replace('C | G | Am | F |', 'D | G | Am | F |'));
  await expect.poll(() => previewBody.evaluate(body => Boolean((body.ownerDocument.defaultView as Window & {
    __issue203SharedSnapshotGate?: { attemptId?: string }
  }).__issue203SharedSnapshotGate?.attemptId))).toBe(true);
  const heldAttempt = await previewBody.evaluate(body => (body.ownerDocument.defaultView as Window & {
    __issue203SharedSnapshotGate?: { attemptId?: string }
  }).__issue203SharedSnapshotGate?.attemptId);
  await editor.fill(source.replace('C | G | Am | F |', 'E | G | Am | F |'));
  await expect.poll(async () => {
    const tab = await readFirstWorkspaceTab(page);
    const identity = await previewBody.evaluate(body => ({ version: body.dataset.previewDocumentVersion, ready: body.dataset.previewInteractionsReady }));
    return Boolean(tab && identity.version === String(tab.revision) && identity.ready === 'true');
  }).toBe(true);
  const currentAttempt = await previewBody.getAttribute('data-preview-attempt-id');
  expect(currentAttempt).not.toBe(heldAttempt);
  const siblingPageState = await page.frameLocator('#score-frame').locator('.spread-sheet svg.sheet-svg').nth(1).evaluate(svg => {
    const previous = (window as Window & { __issue203StablePage?: SVGSVGElement }).__issue203StablePage;
    return { sameNode: previous === svg, wasConnected: previous?.isConnected,
      sameMarkup: previous?.outerHTML === svg.outerHTML, oldLength: previous?.outerHTML.length, newLength: svg.outerHTML.length,
      oldStart: previous?.outerHTML.slice(0, 260), newStart: svg.outerHTML.slice(0, 260) };
  });
  expect(siblingPageState.sameNode, JSON.stringify(siblingPageState)).toBe(true);
  await previewBody.evaluate(body => {
    const gate = (body.ownerDocument.defaultView as Window & { __issue203SharedSnapshotGate?: { release: () => void } }).__issue203SharedSnapshotGate;
    gate?.release();
  });
  await page.waitForTimeout(50);
  expect(await previewBody.getAttribute('data-preview-attempt-id')).toBe(currentAttempt);
  const currentRevision = Number(await previewBody.getAttribute('data-preview-revision'));
  await page.locator('#score-frame').evaluate((frame, data) => {
    frame.contentWindow!.postMessage({ channel: 'guitardsl-preview-host', message: {
      type: 'invalidateSnapshot', surface: 'preview', surfaceEpoch: data.surfaceEpoch,
      identity: data.identity, revision: data.revision
    } }, '*');
  }, { surfaceEpoch: duplicateSnapshotData.surfaceEpoch, identity: duplicateSnapshotData.identity,
    revision: duplicateSnapshotData.revision });
  await page.waitForTimeout(50);
  expect(Number(await previewBody.getAttribute('data-preview-revision'))).toBe(currentRevision);
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
});

test('shared Preview spread wrappers preserve the legacy SVG layout pixel-for-pixel', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  const source = `title: Stable page layout\n\n[Verse]\n${Array.from({ length: 12 }, () => 'C | G | Am | F |').join('\n')}\n`;
  await editor.fill(source);
  await expect.poll(async () => {
    const tab = await readFirstWorkspaceTab(page);
    const identity = await previewBody.evaluate(body => ({ version: body.dataset.previewDocumentVersion,
      ready: body.dataset.previewInteractionsReady }));
    return Boolean(tab && identity.version === String(tab.revision) && identity.ready === 'true');
  }).toBe(true);
  await previewBody.evaluate(body => { body.dataset.displayMode = 'spread'; });
  const pages = preview.locator('.spread-sheet svg.sheet-svg');
  expect(await pages.count()).toBeGreaterThan(1);
  const spread = preview.locator('.spread-sheet').first();
  const wrappedGeometry = await spread.locator('svg.sheet-svg').evaluateAll(svgs => svgs.map(svg => {
    const rect = svg.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  const frameBounds = await page.locator('#score-frame').boundingBox();
  expect(frameBounds).not.toBeNull();
  const screenshotClip = { x: frameBounds!.x, y: frameBounds!.y, width: frameBounds!.width, height: frameBounds!.height };
  const wrappedImage = await page.screenshot({ clip: screenshotClip, animations: 'disabled' });
  await spread.evaluate(sheet => {
    for (const wrapper of [...sheet.querySelectorAll('.spread-page')]) wrapper.replaceWith(...wrapper.childNodes);
  });
  const legacyGeometry = await spread.locator('svg.sheet-svg').evaluateAll(svgs => svgs.map(svg => {
    const rect = svg.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  const legacyImage = await page.screenshot({ clip: screenshotClip, animations: 'disabled' });
  const pixelIdentical = wrappedImage.equals(legacyImage);
  expect(legacyGeometry).toEqual(wrappedGeometry);
  expect(pixelIdentical).toBe(true);
  const evidence = { viewport: { width: 1600, height: 900 },
    comparison: 'Vue keyed page wrappers vs prior direct SVG children', pixelIdentical,
    svgGeometry: wrappedGeometry };
  await testInfo.attach('issue-203-spread-layout-comparison.json', {
    body: Buffer.from(JSON.stringify(evidence, null, 2)), contentType: 'application/json'
  });
  if (testInfo.project.name === 'chromium') {
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-203');
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(resolve(evidenceDir, 'preview-spread-wrapper-comparison-1600x900.png'), wrappedImage);
    await writeFile(resolve(evidenceDir, 'preview-layout-comparison.json'), JSON.stringify(evidence, null, 2) + '\n');
  }
});

test('synchronizes queued Preview generations with both Inspector audio lease orderings', async ({ page }) => {
  test.setTimeout(30_000);
  await installFakeAudio(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const baseSource = 'key: C\n\n[Verse]\nC | G | Am | F |\n';
  const initialVersion = Number(await previewBody.getAttribute('data-preview-document-version'));
  await editor.fill(baseSource);
  await expect.poll(async () => Number(await previewBody.getAttribute('data-preview-document-version')))
    .toBeGreaterThan(initialVersion);
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await recordAudioTimeline(page);

  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(async () => (await readAudioTimeline(page)).some(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview')).toBe(true);

  let currentTab = await readFirstWorkspaceTab(page);
  const firstSource = 'title: Held Ready A\n\nkey: C\n\n[Verse]\nD | A | Bm | G |\n';
  const firstReadyGate = await installPreviewReadyGate(page, currentTab!.revision + 1);
  await editor.fill(firstSource);
  const firstHeldIdentity = await waitForPreviewReadyGate(page, firstReadyGate);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.inFlight?.previewGeneration)
    .toBe(firstHeldIdentity.previewGeneration);

  currentTab = await readFirstWorkspaceTab(page);
  const secondSource = 'title: Queued Ready B\n\nkey: C\n\n[Verse]\nE | B | C#m | A |\n';
  const secondReadyGate = await installPreviewReadyGate(page, currentTab!.revision + 1);
  await editor.fill(secondSource);
  const secondTab = await readFirstWorkspaceTab(page);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.pending?.documentVersion)
    .toBe(secondTab!.revision);

  await page.getByRole('tab', { name: 'Progression' }).click();
  await expect(page.locator('#candidate-list li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();
  const audioStatus = page.locator('#progression-audio-status');
  await expect(audioStatus).toHaveText('Audition playing.');
  const firstLease = await readPreviewDeliveryTestState(page);
  expect(firstLease?.activeLeaseId).toBeTruthy();
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();

  await releasePreviewReadyGate(page, firstReadyGate);
  const secondHeldIdentity = await waitForPreviewReadyGate(page, secondReadyGate);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(secondHeldIdentity.documentVersion));
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  const previewStartsBeforeSync = (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length;
  await previewBody.evaluate(body => {
    body.ownerDocument.defaultView?.dispatchEvent(new MessageEvent('message', {
      data: { command: 'playbackAction', action: 'togglePlayPause' }
    }));
  });
  await page.waitForTimeout(50);
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview').length)
    .toBe(previewStartsBeforeSync);

  await releasePreviewReadyGate(page, secondReadyGate);
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  await page.locator('#progression-stop').click();
  await expect(audioStatus).toHaveText('Audition stopped.');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();

  await page.getByRole('button', { name: 'Audition' }).click();
  await expect(audioStatus).toHaveText('Audition playing.');
  const secondLease = await readPreviewDeliveryTestState(page);
  expect(secondLease?.activeLeaseId).toBeTruthy();
  currentTab = await readFirstWorkspaceTab(page);
  const thirdReadyGate = await installPreviewReadyGate(page, currentTab!.revision, true);
  await preview.locator('#view-export-toggle').focus();
  await preview.locator('#view-export-toggle').press('Enter');
  await preview.locator('#select-page-size').selectOption('A3');
  const thirdHeldIdentity = await waitForPreviewReadyGate(page, thirdReadyGate);
  const thirdPlaybackData = await preview.locator('#playback-data').textContent();
  expect(JSON.parse(thirdPlaybackData ?? '{}').progressionAudioLeaseId).toBe(secondLease?.activeLeaseId);
  await releasePreviewReadyGate(page, thirdReadyGate);
  await expect(previewBody).toHaveAttribute('data-preview-generation', String(thirdHeldIdentity.previewGeneration));
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');

  // The shared Preview keeps the open toolbar disclosure through a same-document layout snapshot.
  await expect(preview.locator('#view-export-panel')).toBeVisible();
  await preview.locator('#orientation-landscape').focus();
  await preview.locator('#orientation-landscape').press('Enter');
  let latestQueuedRender: PreviewDeliveryTestState | undefined;
  let latestQueuedGeneration = thirdHeldIdentity.previewGeneration;
  await expect.poll(async () => {
    latestQueuedRender = await readPreviewDeliveryTestState(page);
    const latest = latestQueuedRender?.pending ?? latestQueuedRender?.inFlight ?? latestQueuedRender?.acknowledged;
    latestQueuedGeneration = latest?.previewGeneration ?? thirdHeldIdentity.previewGeneration;
    return latestQueuedGeneration > thirdHeldIdentity.previewGeneration;
  }, { timeout: 5_000 }).toBe(true);
  expect(latestQueuedGeneration).toBeGreaterThan(thirdHeldIdentity.previewGeneration);

  await page.locator('#progression-stop').click();
  await expect(audioStatus).toHaveText('Audition stopped.');
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(currentTab!.revision));
  expect(await previewBody.getAttribute('data-preview-generation'),
    `Queued Preview delivery after Stop: ${JSON.stringify(await readPreviewDeliveryTestState(page))}`)
    .toBe(String(latestQueuedGeneration));
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  const latestPlaybackData = await preview.locator('#playback-data').textContent();
  expect(JSON.parse(latestPlaybackData ?? '{}').progressionAudioLeaseId).toBe(secondLease?.activeLeaseId);
  await expect(preview.locator('#btn-play')).toBeEnabled();

  assertPreviewAndInspectorAudioNeverOverlap(await readAudioTimeline(page));
});

test('recovers a delayed Preview Ready without accepting stale generations or wedging close', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const originalSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  const initialHistoryLength = await page.evaluate(() => history.length);
  const oldIdentity = await previewBody.evaluate(body => ({
    documentUri: body.dataset.previewDocumentUri ?? '',
    documentVersion: Number(body.dataset.previewDocumentVersion),
    previewGeneration: Number(body.dataset.previewGeneration)
  }));

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  let tab = await readFirstWorkspaceTab(page);
  const heldSource = 'title: Delayed Ready A\n\n[Verse]\nD | A | Bm | G |\n';
  const firstGate = await installPreviewReadyGate(page, tab!.revision + 1);
  await editor.fill(heldSource);
  const firstIdentity = await waitForPreviewReadyGate(page, firstGate);
  const firstAttempt = await page.evaluate(id => {
    const gate = (window as Window & { __issue189ReadyGates?: Array<PreviewReadyGate> }).__issue189ReadyGates?.find(item => item.id === id);
    return { attemptId: gate?.attemptId ?? '', revision: gate?.revision ?? -1 };
  }, firstGate);
  tab = await readFirstWorkspaceTab(page);
  const latestSource = 'title: Latest desired Ready B\n\n[Verse]\nE | B | C#m | A |\n';
  const secondGate = await installPreviewReadyGate(page, tab!.revision + 1);
  await editor.fill(latestSource);
  const latestTab = await readFirstWorkspaceTab(page);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.inFlight?.documentVersion)
    .toBe(latestTab!.revision);

  await postPreviewReadyFromFrame(page, oldIdentity);
  expect((await readPreviewDeliveryTestState(page))?.inFlight?.documentVersion).toBe(latestTab!.revision);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.readyRecoveryRequestCount ?? 0, { timeout: 5_000 })
    .toBeGreaterThan(0);
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(false);

  await releasePreviewReadyGate(page, firstGate);
  const latestIdentity = await waitForPreviewReadyGate(page, secondGate);
  await postPreviewReadyFromFrame(page, firstIdentity, firstAttempt.attemptId, firstAttempt.revision);
  const stateWhileLatestReadyHeld = await readPreviewDeliveryTestState(page);
  expect(stateWhileLatestReadyHeld?.inFlight).toEqual(latestIdentity);
  expect(stateWhileLatestReadyHeld?.acknowledged).toEqual(oldIdentity);

  await releasePreviewReadyGate(page, secondGate);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(latestTab!.revision));
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return state?.acknowledged?.previewGeneration === latestIdentity.previewGeneration && !state.inFlight;
  }).toBe(true);
  await postPreviewReadyFromFrame(page, firstIdentity);
  expect((await readPreviewDeliveryTestState(page))?.acknowledged).toEqual(latestIdentity);
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(false);

  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', '');
  await expect(previewBody).toHaveAttribute('data-preview-document-version', '-1');
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return Boolean(state?.acknowledged && state.acknowledged.documentUri === ''
      && state.acknowledged.documentVersion === -1 && !state.inFlight);
  }).toBe(true);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(false);
});

test('keeps BFCache audio locks independent through suspend, unlock, and the next Preview', async ({ page }) => {
  test.setTimeout(30_000);
  await installFakeAudio(page);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  await editor.fill('title: BFCache lock A\n\n[Verse]\nC | G | Am | F |\n');
  const initialTab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(initialTab!.revision));
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await recordAudioTimeline(page);
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect.poll(async () => (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length).toBeGreaterThan(0);
  const previewBootstrapHtml = await page.locator('#score-frame').getAttribute('srcdoc');
  const startsBeforeLock = (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length;
  await previewBody.evaluate(body => {
    const win = window as Window & {
      __guitarDslHoldAudioSuspend?: boolean;
      __guitarDslFakeAudioContext?: { state: AudioContextState };
    };
    win.__guitarDslHoldAudioSuspend = true;
    if (win.__guitarDslFakeAudioContext) win.__guitarDslFakeAudioContext.state = 'running';
  });

  await previewBody.evaluate(body => body.ownerDocument.defaultView?.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect.poll(() => previewBody.evaluate(body => (body.ownerDocument.defaultView as Window & {
    __guitarDslAudioSuspendCalls?: number;
  }).__guitarDslAudioSuspendCalls ?? 0)).toBeGreaterThan(0);
  const audioSuspendState = await previewBody.evaluate(body => {
    const win = body.ownerDocument.defaultView as Window & {
      __guitarDslAudioSuspendPending?: boolean;
      __guitarDslAudioSuspendCalls?: number;
      __guitarDslAudioSuspendLastState?: string;
      __guitarDslAudioSuspendLastHold?: boolean;
    };
    return { pending: win.__guitarDslAudioSuspendPending, calls: win.__guitarDslAudioSuspendCalls,
      state: win.__guitarDslAudioSuspendLastState, held: win.__guitarDslAudioSuspendLastHold };
  });
  expect(audioSuspendState.pending,
    `BFCache suspend diagnostic: ${JSON.stringify(audioSuspendState)}; audio=${JSON.stringify(await readAudioTimeline(page))}`)
    .toBe(true);
  const heldStopState = await readPreviewDeliveryTestState(page);
  expect(heldStopState?.leaseAcknowledged?.revision,
    `BFCache Stop ACK must remain pending while AudioContext.suspend() is held: ${JSON.stringify(heldStopState)}`)
    .not.toBe(heldStopState?.leaseRevision);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(previewBootstrapHtml);
  await previewBody.evaluate(body => body.ownerDocument.defaultView?.dispatchEvent(new MessageEvent('message', {
    data: { command: 'playbackAction', action: 'togglePlayPause' }
  })));
  await page.waitForTimeout(50);
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview'))
    .toHaveLength(startsBeforeLock);
  await previewBody.evaluate(() => (window as Window & { __guitarDslReleaseAudioSuspend?: () => void }).__guitarDslReleaseAudioSuspend?.());
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.leaseAcknowledged?.workspaceLockIds.length ?? 0)
    .toBe(1);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  await previewBody.evaluate(body => body.ownerDocument.defaultView?.dispatchEvent(new MessageEvent('message', {
    data: { command: 'playbackAction', action: 'togglePlayPause' }
  })));
  await page.waitForTimeout(50);
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview'))
    .toHaveLength(startsBeforeLock);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return state?.leaseAcknowledged?.workspaceLockIds.length === 0
      && state.leaseAcknowledged?.revision === state.leaseRevision;
  }).toBe(true);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview'))
    .toHaveLength(startsBeforeLock);

  const tab = await readFirstWorkspaceTab(page);
  const heldGate = await installPreviewReadyGate(page, tab!.revision + 1);
  await editor.fill('title: BFCache lock B\n\n[Verse]\nD | A | Bm | G |\n');
  const heldIdentity = await waitForPreviewReadyGate(page, heldGate);
  await releasePreviewReadyGate(page, heldGate);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(heldIdentity.documentVersion));
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return state?.acknowledged?.previewGeneration === heldIdentity.previewGeneration && !state.inFlight
      && state.leaseAcknowledged?.workspaceLockIds.length === 0;
  }).toBe(true);
  await editor.fill('title: BFCache lock C\n\n[Verse]\nE | B | C#m | A |\n');
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
});

test('reconciles a settled Preview when BFCache restores the bootstrap while Source view is hidden', async ({ page }) => {
  test.setTimeout(30_000);
  await installFakeAudio(page);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: BFCache bootstrap restore\n\n[Verse]\nC | G | Am | F |\n';
  await editor.fill(source);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  await expect(preview.locator('.spread-sheet svg').first()).toBeAttached();
  const tab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision));
  await recordAudioTimeline(page);
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  const startsBeforeRestore = (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length;
  const settled = await readPreviewDeliveryTestState(page);
  expect(settled?.acknowledged?.documentVersion).toBe(tab!.revision);
  expect(settled?.inFlight).toBeUndefined();
  expect(settled?.pending).toBeUndefined();
  expect(settled?.activeLeaseId).toBeUndefined();
  const initialAttemptSequence = settled!.attemptSequence;
  const initialAttemptId = settled?.acknowledgedAttemptId;
  const bootstrapSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  expect(bootstrapSrcdoc).toBeTruthy();
  const initialHistoryLength = await page.evaluate(() => history.length);
  const appUrl = page.url();
  const mainFrame = page.mainFrame();
  const previewFrame = page.frames().find(frame => frame.parentFrame() === mainFrame);
  expect(previewFrame).toBeTruthy();
  let mainNavigations = 0;
  let previewNavigations = 0;
  page.on('framenavigated', frame => {
    if (frame === mainFrame) mainNavigations += 1;
    else if (frame === previewFrame) previewNavigations += 1;
  });

  await page.locator('#view-source').click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.leaseAcknowledged?.workspaceLockIds.length)
    .toBe(1);

  await preview.locator('body').evaluate(body => {
    body.replaceChildren();
    body.dataset.previewDocumentUri = '';
    body.dataset.previewDocumentVersion = '-1';
    body.dataset.previewGeneration = '-1';
    body.removeAttribute('data-preview-attempt-id');
  });
  await postPreviewReadyFromFrame(page, { documentUri: '', documentVersion: -1, previewGeneration: -1 });
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return state?.acknowledged?.documentUri === '' && state.acknowledged.documentVersion === -1
      && state.acknowledged.previewGeneration === -1 && !state.inFlight;
  }).toBe(true);
  const bootstrapState = await readPreviewDeliveryTestState(page);
  expect(bootstrapState?.pending).toBeUndefined();
  expect(bootstrapState?.desired).toBeUndefined();
  expect(bootstrapState?.renderedKey).toBeUndefined();
  expect(bootstrapState?.desiredKey).toBeUndefined();
  expect(bootstrapState?.attemptSequence).toBe(initialAttemptSequence);
  expect(bootstrapState?.activeLeaseId).toBeUndefined();
  const previewNavigationsAtBootstrap = previewNavigations;
  await expect(preview.locator('.spread-sheet svg')).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  await expect(preview.locator('.spread-sheet svg')).toHaveCount(0);

  await page.locator('#view-score').click();
  await expect(page.locator('#workspace')).toHaveClass(/view-score/);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision));
  await expect(preview.locator('.spread-sheet svg').first()).toBeAttached();
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return state?.acknowledged?.documentVersion === tab!.revision && !state.inFlight && !state.pending
      && state.attemptSequence === initialAttemptSequence + 1;
  }).toBe(true);
  const restored = await readPreviewDeliveryTestState(page);
  expect(restored?.acknowledgedAttemptId).toBeTruthy();
  expect(restored?.acknowledgedAttemptId).not.toBe(initialAttemptId);
  expect(restored?.renderedKey).toBe(restored?.desiredKey);
  expect(restored?.activeLeaseId).toBeUndefined();
  expect(restored?.leaseAcknowledged?.workspaceLockIds).toEqual([]);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  expect((await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview')).toHaveLength(startsBeforeRestore);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(bootstrapSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  expect(page.url()).toBe(appUrl);
  expect(mainNavigations).toBe(0);
  expect(previewNavigations).toBe(previewNavigationsAtBootstrap);
});

test('fails closed after a lost lease-state ACK, then retries with a fresh attempt and rejects stale acknowledgements', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const originalSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  const initialHistoryLength = await page.evaluate(() => history.length);
  const initialState = await readPreviewDeliveryTestState(page);

  await setPreviewAckDrop(page, true);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  let tab = await readFirstWorkspaceTab(page);
  await editor.fill('title: Lost lease ACK A\n\n[Verse]\nD | A | Bm | G |\n');
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.inFlightAttemptId).toBeTruthy();
  const firstState = await readPreviewDeliveryTestState(page);
  const staleAttemptId = firstState!.inFlightAttemptId!;
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.failed, { timeout: 12_000 }).toBe(true);
  const failedState = await readPreviewDeliveryTestState(page);
  expect(failedState?.desiredKey).toBe(tab!.key);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  await expect(page.locator('#preview-state')).toHaveText('Preview failed');
  await expect(page.locator('#preview-safe-reload')).toBeVisible();

  await setPreviewAckDrop(page, false);
  tab = await readFirstWorkspaceTab(page);
  const retryGate = await installPreviewReadyGate(page, tab!.revision + 1, true);
  await editor.fill('title: Lost lease ACK retry\n\n[Verse]\nE | B | C#m | A |\n');
  const retryIdentity = await waitForPreviewReadyGate(page, retryGate);
  const retryState = await readPreviewDeliveryTestState(page);
  expect(retryState?.inFlightAttemptId).toBeTruthy();
  expect(retryState?.inFlightAttemptId).not.toBe(staleAttemptId);
  await postPreviewLeaseStateAcknowledgementFromFrame(page, {
    identity: retryIdentity,
    attemptId: staleAttemptId,
    revision: retryState!.leaseRevision,
    workspaceLockIds: []
  });
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(true);
  await releasePreviewReadyGate(page, retryGate);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return !state?.failed && state.acknowledgedAttemptId === retryState?.inFlightAttemptId;
  }).toBe(true);
});

test('retries after permanent Ready loss without adding history and preserves one Back/Forward', async ({ page }) => {
  test.setTimeout(30_000);
  await page.route('https://history.example/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Previous page</title></head><body>Previous page</body></html>'
  }));
  await page.goto('https://history.example/prior');
  await expect(page).toHaveTitle('Previous page');
  await page.goto('/');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const originalSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  const initialHistoryLength = await page.evaluate(() => history.length);
  await setPreviewReadyDrop(page, true);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  let tab = await readFirstWorkspaceTab(page);
  await editor.fill('title: Permanent Ready loss\n\n[Verse]\nD | A | Bm | G |\n');
  const failedAttempt = await readPreviewDeliveryTestState(page);
  const staleAttemptId = failedAttempt?.inFlightAttemptId;
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.failed, { timeout: 12_000 }).toBe(true);
  const failure = await readPreviewDeliveryTestState(page);
  expect(failure?.desired).toBeTruthy();
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  await expect(page.locator('#preview-state')).toHaveText('Preview failed');
  await expect(page.locator('#preview-safe-reload')).toBeVisible();
  await postPreviewReadyFromFrame(page, failure!.desired!, 'stale-attempt-after-failure');
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(true);

  await setPreviewReadyDrop(page, false);
  tab = await readFirstWorkspaceTab(page);
  const retryGate = await installPreviewReadyGate(page, tab!.revision + 1, true);
  await editor.fill('title: Permanent Ready recovery\n\n[Verse]\nE | B | C#m | A |\n');
  const retryIdentity = await waitForPreviewReadyGate(page, retryGate);
  const retryState = await readPreviewDeliveryTestState(page);
  expect(retryState?.inFlightAttemptId).toBeTruthy();
  expect(retryState?.inFlightAttemptId).not.toBe(staleAttemptId);
  await postPreviewReadyFromFrame(page, retryIdentity, staleAttemptId ?? 'stale-attempt');
  expect((await readPreviewDeliveryTestState(page))?.failed).toBe(true);
  await releasePreviewReadyGate(page, retryGate);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  await expect.poll(async () => {
    const state = await readPreviewDeliveryTestState(page);
    return !state?.failed && state.acknowledgedAttemptId === retryState?.inFlightAttemptId;
  }).toBe(true);
  const recoveredState = await readPreviewDeliveryTestState(page);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  const appUrl = page.url();
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL('https://history.example/prior', { timeout: 5_000 });
  await expect(page).toHaveTitle('Previous page');
  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(appUrl, { timeout: 5_000 });
  await expectEditorSource(page, 'title: Permanent Ready recovery\n\n[Verse]\nE | B | C#m | A |\n');
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute(
    'data-preview-document-version', String(tab!.revision + 1)
  );
});

test('replays the same Preview attempt after exactly one snapshotApplied acknowledgement is lost', async ({ page }) => {
  test.setTimeout(15_000);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const initialSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  const initialHistoryLength = await page.evaluate(() => history.length);
  const initialState = await readPreviewDeliveryTestState(page);
  await page.evaluate(() => {
    const target = window as Window & {
      __guitarDslDropPreviewSnapshotApplied?: (identity: PreviewReadyIdentity, attemptId: string) => boolean;
      __issue203DroppedSnapshotApplied?: { identity: PreviewReadyIdentity; attemptId: string };
    };
    let dropped = false;
    target.__guitarDslDropPreviewSnapshotApplied = (identity, attemptId) => {
      if (dropped) return false;
      dropped = true;
      target.__issue203DroppedSnapshotApplied = { identity, attemptId };
      return true;
    };
  });

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const tab = await readFirstWorkspaceTab(page);
  await editor.fill('title: Lost one Preview ACK\n\n[Verse]\nD | A | Bm | G |\n');
  await expect.poll(() => page.evaluate(() => Boolean((window as Window & {
    __issue203DroppedSnapshotApplied?: { attemptId: string }
  }).__issue203DroppedSnapshotApplied?.attemptId))).toBe(true);
  const dropped = await page.evaluate(() => (window as Window & {
    __issue203DroppedSnapshotApplied?: { identity: PreviewReadyIdentity; attemptId: string }
  }).__issue203DroppedSnapshotApplied);
  const duringRecovery = await readPreviewDeliveryTestState(page);
  expect(dropped?.attemptId).toBe(duringRecovery?.inFlightAttemptId);
  expect(duringRecovery?.inFlight).toEqual(dropped?.identity);

  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.acknowledgedAttemptId,
    { timeout: 6_000 }).toBe(dropped!.attemptId);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision + 1));
  const recovered = await readPreviewDeliveryTestState(page);
  expect(recovered?.inFlight).toBeUndefined();
  expect(recovered?.attemptSequence).toBe(duringRecovery?.attemptSequence);
  expect(recovered?.readyRecoveryRequestCount).toBeGreaterThan(initialState?.readyRecoveryRequestCount ?? 0);
  expect(recovered?.surfaceEpoch).toBe(initialState?.surfaceEpoch);
  expect(recovered?.failed).toBe(false);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(initialSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  await expectEditorSource(page, 'title: Lost one Preview ACK\n\n[Verse]\nD | A | Bm | G |\n');
});

test('reloads the retained draft with a dedicated stop ACK despite a missing document lease ACK', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/?welcome=1');
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const originalSrcdoc = await page.locator('#score-frame').getAttribute('srcdoc');
  const initialHistoryLength = await page.evaluate(() => history.length);
  const initialTab = await readFirstWorkspaceTab(page);
  let mainNavigations = 0;
  const mainFrame = page.mainFrame();
  page.on('framenavigated', frame => { if (frame === mainFrame) mainNavigations += 1; });

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.leaseAcknowledged?.workspaceLockIds.length ?? 0)
    .toBe(1);
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await setPreviewAckDrop(page, true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('title: Committed frame ACK loss\n\n[Verse]\nE | B | C#m | A |\n');
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.failed, { timeout: 8_000 }).toBe(true);
  const failedState = await readPreviewDeliveryTestState(page);
  expect(failedState?.pending?.documentVersion).toBe(initialTab!.revision + 1);
  expect(failedState?.leaseAcknowledged?.revision).not.toBe(failedState?.leaseRevision);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).toBe(originalSrcdoc);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
  await expectEditorSource(page, 'title: Committed frame ACK loss\n\n[Verse]\nE | B | C#m | A |\n');
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'false');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-play')).toBeDisabled();
  await expect(page.locator('#preview-state')).toHaveText('Preview failed');
  await expect(page.locator('#preview-safe-reload')).toBeVisible();

  expect(mainNavigations).toBe(0);
  const reloaded = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await page.locator('#preview-safe-reload').click();
  await reloaded;
  await page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true }).click();
  await expectEditorSource(page, 'title: Committed frame ACK loss\n\n[Verse]\nE | B | C#m | A |\n');
  const restoredTab = await readFirstWorkspaceTab(page);
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute(
    'data-preview-document-version', String(restoredTab!.revision)
  );
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(page.frameLocator('#score-frame').locator('#btn-play')).toBeEnabled();
  await expect(page.locator('#preview-state')).toHaveText('Preview ready');
  await expect(page.locator('#preview-safe-reload')).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(initialHistoryLength);
});

test('invalidates an in-flight Preview owner when its tab closes in Source-only mode', async ({ page }) => {
  test.setTimeout(30_000);
  await page.addInitScript(() => { window.prompt = () => 'Second'; });
  await installFakeAudio(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await firstTab.click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await editor.fill('title: Remaining score\n\n[Verse]\nC | G | Am | F |\n');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  const remainingUri = await previewBody.getAttribute('data-preview-document-uri');
  const remainingTab = await readFirstWorkspaceTab(page);

  await page.getByRole('button', { name: 'New score', exact: true }).click();
  const closingTab = page.getByRole('tab', { name: 'Second.guitardsl', exact: true });
  await expect(closingTab).toHaveAttribute('aria-selected', 'true');
  await editor.fill('title: Closing score\n\n[Verse]\nD | A | Bm | G |\n');
  await expect(previewBody).not.toHaveAttribute('data-preview-document-uri', remainingUri ?? '');
  const closingTabState = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number }>;
  }).__guitarDslReadTabs?.().find(tab => tab.source.includes('title: Closing score')));
  await expect(previewBody).toHaveAttribute('data-progression-audio-synchronized', 'true');
  await recordAudioTimeline(page);

  const gate = await installPreviewReadyGate(page, closingTabState!.revision + 1);
  await editor.fill('title: Closing score pending\n\n[Verse]\nE | B | C#m | A |\n');
  const closingIdentity = await waitForPreviewReadyGate(page, gate);
  const startsBeforeClose = (await readAudioTimeline(page)).filter(event =>
    event.kind === 'oscillator-started' && event.scope === 'preview').length;
  await previewBody.evaluate(body => body.ownerDocument.defaultView?.dispatchEvent(new MessageEvent('message', {
    data: { command: 'playbackAction', action: 'togglePlayPause' }
  })));
  await page.waitForTimeout(50);
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview'))
    .toHaveLength(startsBeforeClose);
  await page.getByRole('button', { name: 'Source view', exact: true }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  await page.getByRole('button', { name: 'Close Second.guitardsl', exact: true }).click();
  await expect(closingTab).toHaveCount(0);
  await expect(firstTab).toHaveAttribute('aria-selected', 'true');
  let state = await readPreviewDeliveryTestState(page);
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.desiredKey).toBe(remainingTab!.key);
  state = await readPreviewDeliveryTestState(page);
  expect(state?.desiredKey).toBe(remainingTab!.key);
  expect(state?.desiredKey).not.toBe(closingTabState!.key);
  expect(state?.inFlight?.documentUri).not.toBe(closingIdentity.documentUri);
  expect(state?.pending?.documentUri).not.toBe(closingIdentity.documentUri);
  expect(state?.desired?.documentUri).not.toBe(closingIdentity.documentUri);
  expect(state?.renderedKey).not.toBe(closingTabState!.key);
  await releasePreviewReadyGate(page, gate);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', remainingUri ?? '');
  await expect.poll(async () => {
    state = await readPreviewDeliveryTestState(page);
    return state?.renderedKey === remainingTab!.key && state.desiredKey === remainingTab!.key
      && !state.inFlight && !state.pending;
  }).toBe(true);
  await expect(previewBody).not.toHaveAttribute('data-preview-document-uri', closingIdentity.documentUri);
  expect((await readAudioTimeline(page)).filter(event => event.kind === 'oscillator-started' && event.scope === 'preview'))
    .toHaveLength(startsBeforeClose);
  expect(state?.activeLeaseId).toBeUndefined();
});

test('Preview redraws preserve top-level Back and Forward and restore the edited document', async ({ page }, testInfo) => {
  const beforeUnloadDialogs: string[] = [];
  const historyWarnings: Array<{
    text: string;
    url: string;
    location: { url: string; lineNumber: number; columnNumber: number };
  }> = [];
  page.on('dialog', async dialog => {
    beforeUnloadDialogs.push(dialog.type());
    await dialog.accept();
  });
  page.on('console', message => {
    if (/Session History Item Has Been Marked Skippable/i.test(message.text())) {
      const location = message.location();
      historyWarnings.push({ text: message.text(), url: page.url(), location });
    }
  });
  await page.route('https://history.example/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Previous page</title></head><body>Previous page</body></html>'
  }));
  await page.goto('https://history.example/prior');
  await expect(page).toHaveTitle('Previous page');
  await page.goto('/');

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const previewBody = page.frameLocator('#score-frame').locator('body');
  const sources = [
    `title: History redraw one\n\n[Verse]\nC | G | Am | F |\n`,
    `title: History redraw two\n\n[Verse]\nD | A | Bm | G |\n`,
    `title: History redraw final\n\n[Verse]\nF | C | Dm | Bb |\n`
  ];
  for (const source of sources) {
    const priorVersion = Number(await previewBody.getAttribute('data-preview-document-version'));
    await editor.fill(source);
    await expect.poll(async () => Number(await previewBody.getAttribute('data-preview-document-version'))).toBeGreaterThan(priorVersion);
    await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  }
  const finalSource = sources.at(-1)!;
  await expectEditorSource(page, finalSource);
  const readyResponseCount = await page.evaluate(() => new Promise<number>(resolve => {
    const frame = document.querySelector<HTMLIFrameElement>('#score-frame');
    let count = 0;
    const onMessage = (event: MessageEvent) => {
      const envelope = event.data as { channel?: string; message?: { command?: string } } | undefined;
      if (event.source === frame?.contentWindow && envelope?.channel === 'guitardsl-preview'
        && envelope.message?.command === 'previewDocumentReady') count += 1;
    };
    window.addEventListener('message', onMessage);
    frame?.contentWindow?.postMessage({ channel: 'guitardsl-preview-host', command: 'requestReady' }, '*');
    window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve(count);
    }, 100);
  }));
  expect(readyResponseCount).toBe(1);
  const appUrl = page.url();
  const historyLengthBeforeBack = await page.evaluate(() => history.length);
  expect(historyLengthBeforeBack).toBeGreaterThanOrEqual(2);

  await page.evaluate(() => history.back());
  await page.waitForTimeout(250);
  const firstBackState = {
    url: page.url(),
    historyLength: await page.evaluate(() => history.length),
    frames: page.frames().map(frame => frame.url()),
    beforeUnloadDialogs: [...beforeUnloadDialogs],
    historyWarnings: [...historyWarnings]
  };
  await testInfo.attach('issue-189-first-back-state.json', {
    body: Buffer.from(JSON.stringify({ historyLengthBeforeBack, ...firstBackState }, null, 2)),
    contentType: 'application/json'
  });
  await expect(page).toHaveURL('https://history.example/prior', { timeout: 5_000 });
  await expect(page).toHaveTitle('Previous page');
  expect(beforeUnloadDialogs).toEqual([]);
  const backUrl = page.url();

  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(appUrl, { timeout: 5_000 });
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expectEditorSource(page, finalSource);
  const navigationType = await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type ?? 'unknown');
  await testInfo.attach('issue-189-history-diagnostics.json', {
    body: Buffer.from(JSON.stringify({ appUrl, backUrl, forwardUrl: page.url(), navigationType, beforeUnloadDialogs, historyWarnings }, null, 2)),
    contentType: 'application/json'
  });
});

test('closing a Preview owner in Source-only mode reconciles the remaining score immediately', async ({ page }) => {
  await page.addInitScript(() => { window.prompt = () => 'Second'; });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await firstTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('title: First score\n\n[Verse]\nC | G | Am | F |\n');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  const firstPreviewUri = await previewBody.getAttribute('data-preview-document-uri');

  await page.getByRole('button', { name: 'New score', exact: true }).click();
  const secondTab = page.getByRole('tab', { name: 'Second.guitardsl', exact: true });
  await expect(secondTab).toHaveAttribute('aria-selected', 'true');
  await editor.fill('title: Second score\n\n[Verse]\nD | A | Bm | G |\n');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', /^local:/);
  const secondPreviewUri = await previewBody.getAttribute('data-preview-document-uri');
  expect(secondPreviewUri).not.toBe(firstPreviewUri);

  await firstTab.click();
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', firstPreviewUri ?? '');
  await page.getByRole('button', { name: 'Source view', exact: true }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect(firstTab).toHaveCount(0);
  await expect(secondTab).toHaveAttribute('aria-selected', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', secondPreviewUri ?? '');
  await expect.poll(() => preview.locator('.spread-sheet svg').count()).toBeGreaterThan(0);
  expect(await page.locator('#score-frame').getAttribute('srcdoc')).not.toContain(firstPreviewUri);

  const secondWorkspaceTab = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ identity: { storage: 'local' | 'drive'; fileId: string }; revision: number }>;
  }).__guitarDslReadTabs?.().find(tab => tab.identity.storage === 'local'));
  expect(secondWorkspaceTab).toBeDefined();
  await page.getByRole('button', { name: 'Split view', exact: true }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', secondPreviewUri ?? '');
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(secondWorkspaceTab?.revision));
  await expect(preview.locator('.spread-sheet svg').first()).toBeVisible();
});

test('a close persists edits made while Preview stop and the final draft write are pending', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('[Verse]\nC | G | Am | F |\n');
  const initialTab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(initialTab?.revision));
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');

  const tab = await readFirstWorkspaceTab(page);
  expect(tab).toBeDefined();
  const firstEdit = '[Verse]\nDm | G | C | A7 |\n';
  const latestEdit = 'title: Latest close edit\n\n[Verse]\nEm | Am | D | G |\n';
  await holdPreviewStopAcknowledgement(page);
  await gateDraftWritesOnDemand(page);
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewStopHeld?: boolean;
  }).__issue196PreviewStopHeld)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196CloseStopAcknowledged?: boolean;
  }).__issue196CloseStopAcknowledged)).toBe(true);
  await expect(scoreTab).toBeVisible();

  await page.evaluate((source: string) => {
    const target = window as Window & {
      __issue196DraftGateArmed?: boolean;
      __guitarDslReplaceSource?: (value: string) => boolean;
    };
    if (!target.__guitarDslReplaceSource?.(source)) throw new Error('Could not apply the edit while Preview stop was pending.');
    target.__issue196DraftGateArmed = true;
  }, firstEdit);
  await releasePreviewStopAcknowledgement(page);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196DraftWriteHeld?: boolean;
  }).__issue196DraftWriteHeld)).toBe(true);

  await page.evaluate((source: string) => {
    const target = window as Window & {
      __guitarDslReplaceSource?: (value: string) => boolean;
      __issue196ReleaseDraftWrite?: () => void;
    };
    if (!target.__guitarDslReplaceSource?.(source)) throw new Error('Could not apply the latest edit while the draft write was pending.');
    target.__issue196ReleaseDraftWrite?.();
  }, latestEdit);
  await expect(scoreTab).toHaveCount(0);
  const persistedDraft = await readDraftForTab(page, tab!.identity, tab!.accountId);
  expect(persistedDraft?.source).toBe(latestEdit);
});

test('an IME composition during post-stop persistence keeps the score tab open', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('[Verse]\nC | G | Am | F |\n');
  const initialTab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(initialTab?.revision));
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');

  await holdPreviewStopAcknowledgement(page);
  await gateDraftWritesOnDemand(page);
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewStopHeld?: boolean;
  }).__issue196PreviewStopHeld)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196CloseStopAcknowledged?: boolean;
  }).__issue196CloseStopAcknowledged)).toBe(true);
  await expect(scoreTab).toBeVisible();
  await page.evaluate(() => {
    (window as Window & { __issue196DraftGateArmed?: boolean }).__issue196DraftGateArmed = true;
  });
  await releasePreviewStopAcknowledgement(page);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196DraftWriteHeld?: boolean;
  }).__issue196DraftWriteHeld)).toBe(true);

  await page.evaluate(() => {
    const editor = document.querySelector<HTMLElement>('.cm-content');
    editor?.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    (window as Window & { __issue196ReleaseDraftWrite?: () => void }).__issue196ReleaseDraftWrite?.();
  });
  await expect(page.locator('#app-message')).toContainText('Finish the current text composition before switching documents.');
  await expect(scoreTab).toBeVisible();
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196DraftWriteHeld?: boolean;
  }).__issue196DraftWriteHeld)).toBe(true);
  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
});

test('a local delete is cancelled if IME starts while Preview stop is pending', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await waitForInitialPreviewToSettle(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('[Verse]\nC | G | Am | F |\n');
  const tab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab?.revision));
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');

  const localFile = page.locator('#file-items .file-item').filter({ hasText: 'Untitled.guitardsl' });
  await localFile.click({ button: 'right' });
  await holdPreviewStopAcknowledgement(page);
  const confirmation = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await confirmation;
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewStopHeld?: boolean;
  }).__issue196PreviewStopHeld)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196CloseStopAcknowledged?: boolean;
  }).__issue196CloseStopAcknowledged)).toBe(true);

  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })));
  await releasePreviewStopAcknowledgement(page);
  await expect(page.locator('#app-message')).toContainText('Finish the current text composition before switching documents.');
  await expect(scoreTab).toBeVisible();
  await expect(localFile).toBeVisible();
  const remainingDocument = await page.evaluate(async identity => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getDocument(identity);
  }, tab!.identity);
  expect(remainingDocument).toBeDefined();
  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
});

test('Reset layout reveals the latest Preview revision deferred in Source-only mode', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await page.getByRole('button', { name: 'Close Welcome', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await expect(preview.locator('.spread-sheet svg').first()).toBeVisible();

  await page.getByRole('button', { name: 'Source view', exact: true }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  const latestSource = 'title: Reset layout latest\n\n[Verse]\nEm | C | G | D |\n';
  await editor.fill(latestSource);
  await expectEditorSource(page, latestSource);
  const latestTab = await readFirstWorkspaceTab(page);
  expect(latestTab).toBeDefined();
  await page.waitForTimeout(350);
  await expect(previewBody).not.toHaveAttribute('data-preview-document-version', String(latestTab?.revision));

  page.once('dialog', dialog => dialog.accept());
  await page.locator('#menu-view-trigger').click();
  await page.locator('#view-menu').getByRole('menuitem', { name: /Reset layout/u }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(latestTab?.revision));
  await expect(preview.locator('.spread-sheet svg').first()).toBeVisible();
});

test('closing multiple tabs keeps the selected view and falls back to the left neighbor', async ({ page }) => {
  const names = ['First', 'Second', 'Third'];
  await page.addInitScript((initialNames: string[]) => {
    const queue = [...initialNames];
    window.prompt = () => queue.shift() ?? null;
  }, names);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');

  await page.getByRole('button', { name: 'New score', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'First.guitardsl', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New score', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New score', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Third.guitardsl', exact: true })).toBeVisible();
  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  await welcomeTab.click();

  const tabLabels = (await page.locator('#open-tabs [role="tab"]').allTextContents()).map(label => label.trim());
  const secondIndex = tabLabels.indexOf('Second.guitardsl');
  expect(secondIndex).toBeGreaterThan(0);
  const leftNeighborName = tabLabels[secondIndex - 1]!;
  const secondTab = page.getByRole('tab', { name: 'Second.guitardsl', exact: true });
  await secondTab.click();
  await page.getByRole('button', { name: 'Close Second.guitardsl', exact: true }).click();
  const leftNeighbor = page.getByRole('tab', { name: leftNeighborName, exact: true });
  await expect(leftNeighbor).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Close Third.guitardsl', exact: true }).click();
  await expect(leftNeighbor).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);

  await welcomeTab.click();
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Close First.guitardsl', exact: true }).click();
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);
});

test('an async close cannot steal a later Welcome selection', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  await holdDraftSave(page);
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await page.waitForFunction(() => (window as Window & { __draftSaveStarted?: boolean }).__draftSaveStarted === true);

  await welcomeTab.click();
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => (window as Window & { __releaseDraftSave?: () => void }).__releaseDraftSave?.());
  await expect(scoreTab).toHaveCount(0);
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.split-view')).toBeHidden();
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);
});

test('IME composition keeps the selected document open when close is requested', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  const welcomeTab = page.getByRole('tab', { name: 'Welcome', exact: true });
  const scoreTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await scoreTab.click();
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })));
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect(scoreTab).toBeVisible();
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  await expect(welcomeTab).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveCount(1);

  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
});

test('renders the flat Welcome in both locales and themes without narrow-screen overflow', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?welcome=1');
  await waitForWorkspaceReady(page);
  const chooseSetting = async (name: string) => {
    await page.locator('#settings-button').click();
    await expect(page.locator('#settings-menu')).toBeVisible();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
  };

  for (const locale of ['en', 'ja'] as const) {
    await chooseSetting(locale === 'en' ? 'Language: English' : 'Language: 日本語');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await assertWelcomeLinks(page, locale);
      await expect(page.locator('.welcome-columns')).toHaveCSS('display', 'grid');
    for (const theme of ['light', 'dark'] as const) {
      const themeLabel = locale === 'en'
        ? (theme === 'light' ? 'Theme: Light' : 'Theme: Dark')
        : (theme === 'light' ? 'テーマ: ライト' : 'テーマ: ダーク');
      await chooseSetting(themeLabel);
      await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', theme);
      const screenshotLocale = locale;
      const screenshotTheme = theme;
      await page.screenshot({ path: testInfo.outputPath(`welcome-${screenshotLocale}-${screenshotTheme}.png`), fullPage: true });
    }
  }

  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('.welcome-hero, .welcome-actions, .welcome-storage, .welcome-footer')).toHaveCount(4);
  }
});

test('Welcome create and tutorial actions dispatch their existing commands', async ({ page }) => {
  await page.goto('/?welcome=1');
  await page.evaluate(() => { window.prompt = () => 'Welcome action score'; });
  await page.getByRole('button', { name: 'Create New Score' }).click();
  await expect(page.getByRole('tab', { name: 'Welcome action score.guitardsl', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Welcome', exact: true }).click();
  await page.getByRole('button', { name: 'Start Tutorial' }).click();
  await expect(page.locator('#right-dock-tutorial')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Read the title, credit, and bars' })).toBeVisible();
});

test('Welcome Links open the existing Help flow and preserve the active locale in legal URLs', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.goto('/?welcome=1');
  const englishLinks = await assertWelcomeLinks(page, 'en');
  const source = await readEditorSource(page);
  await englishLinks.getByRole('button', { name: 'Help', exact: true }).click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await expect(center).toBeVisible();
  const popupPromise = page.waitForEvent('popup');
  await center.getByRole('button', { name: 'Markdown Help' }).click();
  const helpWindow = await popupPromise;
  await expect(helpWindow.locator('h1')).toContainText('GuitarDSL Help');
  await expect(helpWindow.locator('nav a')).toHaveCount(5);
  expect(await readEditorSource(page)).toBe(source);
  await helpWindow.close();

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await assertWelcomeLinks(page, 'ja');
});

test('defaults Welcome to visible when its stored preference has an invalid value', async ({ page }) => {
  await page.goto('/?welcome=invalid');
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'web-welcome-v1', { suppressOnStartup: 'yes' });
  });
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('checkbox', { name: 'Do not show this page again' })).not.toBeChecked();
});
test('keeps Japanese Welcome and Tutorial usable at a mobile viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?welcome=1');
  await waitForWorkspaceReady(page);
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('.welcome-hero')).toBeVisible();
  const welcomeLinks = await assertWelcomeLinks(page, 'ja');
  await expect(page.locator('.welcome-columns')).toHaveCSS('display', 'block');
  const mobileFlow = await page.evaluate(() => {
    const storage = document.querySelector('.welcome-storage')!.getBoundingClientRect();
    const links = document.querySelector('.welcome-links')!.getBoundingClientRect();
    const footer = document.querySelector('.welcome-footer')!.getBoundingClientRect();
    return { storageBottom: storage.bottom, linksTop: links.top, linksBottom: links.bottom, footerTop: footer.top };
  });
  expect(mobileFlow.linksTop).toBeGreaterThanOrEqual(mobileFlow.storageBottom);
  expect(mobileFlow.footerTop).toBeGreaterThanOrEqual(mobileFlow.linksBottom);
  await expect(welcomeLinks.getByRole('link').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('welcome-ja-mobile.png') });
  await welcomeLinks.scrollIntoViewIfNeeded();
  await page.locator('.welcome-page').evaluate(element => { element.scrollTop = element.scrollHeight; });
  await page.screenshot({ path: testInfo.outputPath('welcome-ja-mobile-links.png') });

  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const layout = await indexedDb.getValue<Record<string, unknown>>('settings', 'web-layout-v1') ?? {};
    await indexedDb.setValue('settings', 'web-layout-v1', { ...layout, inspectorOpen: false });
  });
  await page.reload();

  await page.getByRole('button', { name: 'チュートリアルを開始', exact: true }).click();
  await expect(page.locator('#right-dock-tutorial')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.inspector')).toBeVisible();
  const mobileDockWidth = await page.locator('.inspector').evaluate(element => element.getBoundingClientRect().width);
  expect(mobileDockWidth).toBeGreaterThan(280);
  await expect(page.getByRole('heading', { name: 'チュートリアル' })).toBeVisible();
  await expect(page.getByRole('combobox', {name:'コース', exact:true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('tutorial-ja-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#toggle-tutorial')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'チュートリアル' })).toBeHidden();
  const inspectorPreferenceAfterEscape = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getValue<{ inspectorOpen?: boolean }>('settings', 'web-layout-v1'))?.inspectorOpen;
  });
  expect(inspectorPreferenceAfterEscape).toBe(false);
  await page.locator('#toggle-tutorial').click();
  await expect(page.getByRole('heading', { name: 'チュートリアル' })).toBeVisible();
  await page.reload();
  await expect(page.locator('#right-dock-tutorial')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'チュートリアル' })).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.inspector')).toBeHidden();
});

test('Escape closes a mobile About dialog before the Tutorial drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await waitForWorkspaceReady(page);

  await page.locator('#toggle-tutorial').click();
  await expect(page.getByRole('heading', { name: 'Tutorial' })).toBeVisible();
  const helpTrigger = page.locator('#menu-help-trigger');
  await helpTrigger.click();
  const helpMenu = page.locator('#help-menu');
  await expect(helpMenu).toBeVisible();
  await page.keyboard.press('End');
  await expect(helpMenu.getByRole('menuitem', { name: 'About GuitarDSL' })).toBeFocused();
  await page.keyboard.press('Enter');

  const about = page.getByRole('dialog', { name: 'About GuitarDSL' });
  await expect(about).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tutorial' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(about).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Tutorial' })).toBeVisible();
  await expect(helpTrigger).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Tutorial' })).toBeHidden();
  await expect(page.locator('#toggle-tutorial')).toBeFocused();
});

test('Connect from Welcome stays on the page without opening Picker or listing score files', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], { appDataState: null });
  const scoreListQueries: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname !== '/drive/v3/files' || url.searchParams.get('spaces') === 'appDataFolder') return;
    const query = url.searchParams.get('q') ?? '';
    if (!query.includes("name='GuitarDSL'") || !query.includes("'root' in parents")) scoreListQueries.push(query);
  });
  await page.goto('/?welcome=1');
  await page.getByRole('button', { name: 'Connect and Use Google Drive' }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await setup.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Google Drive connected')).toBeVisible();
  await expect(page.getByText('Manage Google Drive scores from Explorer.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect and Use Google Drive' })).toHaveCount(0);
  await expect(page.locator('#drive-file-items .drive-library-entry')).toHaveCount(0);
  expect(drive.visibleFolderCreateCount).toBe(0);
  expect(scoreListQueries).toEqual([]);
  expect(await page.evaluate(() => (window as Window & { __pickerOpened?: boolean }).__pickerOpened)).not.toBe(true);
});

test('Connect from Welcome reconciles a pending Drive import without opening Picker or a score', async ({ page }) => {
  const operationId = 'welcome-pending-import';
  const copiedFileId = 'welcome-recovered-copy';
  const sourceText = 'title: Recovered from Welcome\n';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: {
      schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
      openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
    },
    driveFiles: [{
      id: copiedFileId, name: 'Recovered from Welcome.guitardsl', version: '1', modifiedTime: 't1',
      mimeType: 'text/plain', parents: ['folder-account-a'], appProperties: { guitardslImportOperation: operationId }
    }],
    remoteFiles: {
      'welcome-original-source': { name: 'Original.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' },
      [copiedFileId]: { name: 'Recovered from Welcome.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' }
    }
  });
  await page.goto('/?welcome=1');
  await page.evaluate(async operation => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'pending-drive-imports:account-a', [{
      operationId: operation, sourceId: 'welcome-original-source', targetFolderId: 'folder-account-a',
      name: 'Recovered from Welcome.guitardsl'
    }]);
  }, operationId);

  await page.getByRole('button', { name: 'Connect and Use Google Drive' }).click();
  await expect(page.getByRole('tab', { name: 'Welcome', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#app-message')).toContainText('Confirmed previous copies');
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  })).toBeUndefined();
  await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).toHaveText('Welcome');
  expect(drive.copySourceIds).toEqual([]);
  expect(drive.operationMarkerSearchCount).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as Window & { __pickerOpened?: boolean }).__pickerOpened)).not.toBe(true);
});

test('Issue #217 tutorial visual evidence', async ({ page }) => {
  test.skip(process.env.GUITARDSL_E2E_CAPTURE_217 !== '1','Opt-in evidence capture');
  await mkdir(resolve(process.cwd(),'../docs/status/evidence/issue-217'),{recursive:true});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem',{name:'Tutorial',exact:true}).click();
  for (const theme of ['Light','Dark'] as const) {
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('menuitemradio',{name:'Theme: '+theme}).click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-theme',theme.toLowerCase());
    await page.screenshot({path:resolve(process.cwd(),'../docs/status/evidence/issue-217/web-tutorial-en-'+theme.toLowerCase()+'.png')});
  }
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('#toggle-tutorial')).toBeVisible();
  if (!await page.locator('.tutorial-panel').isVisible()) await page.locator('#toggle-tutorial').click();
  await expect(page.locator('.tutorial-panel')).toBeVisible();
  await page.screenshot({path:resolve(process.cwd(),'../docs/status/evidence/issue-217/web-tutorial-en-narrow.png')});
});

for (const locale of ['en', 'ja'] as const) {
  test(`Issue #218 opens all tutorial help and exports the worked score in ${locale}`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const ja = locale === 'ja';
    const local = (jp: string, en: string) => ja ? jp : en;
    const catalog = getLearningCatalog();
    const courses = catalog.courses.filter(course => course.id !== 'momiji-capstone');
    expect(courses.map(course => course.lessonIds.length)).toEqual([3, 5, 4, 4, 4]);
    if (process.env.GUITARDSL_E2E_CAPTURE_218 === '1') await page.setViewportSize({ width: 1500, height: 960 });
    await page.goto('/');
    if (ja) {
      await page.locator('#settings-button').click();
      await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    }
    await page.locator('#menu-help-trigger').click();
    await page.getByRole('menuitem', { name: local('チュートリアル', 'Tutorial'), exact: true }).click();
    const tutorial = page.locator('.tutorial-panel');
    const courseSelect = tutorial.getByRole('combobox', { name: local('コース', 'Course'), exact: true });
    const lessonSelect = tutorial.getByRole('combobox', { name: local('レッスン', 'Lesson'), exact: true });
    const stepSelect = tutorial.getByRole('combobox', { name: local('ステップ', 'Step'), exact: true });
    const references = tutorial.locator('.tutorial-step section').filter({
      has: page.getByRole('heading', { name: local('関連リファレンス', 'Related reference'), exact: true })
    });

    for (const course of courses) {
      await courseSelect.selectOption(course.id);
      await expect(lessonSelect.locator('option')).toHaveCount(course.lessonIds.length);
      for (const id of course.lessonIds) {
        const lesson = catalog.lessons.find(entry => entry.id === id)!;
        const [intro, hint, solution] = lesson.steps;
        await lessonSelect.selectOption(id);
        await expect(lessonSelect.locator('option:checked')).toHaveText(lesson.title[locale]);
        await expect(tutorial.getByRole('heading', { name: intro.title[locale], exact: true })).toBeVisible();
        await expect(tutorial.getByText(local(`目安 ${lesson.minutes} 分`, `About ${lesson.minutes} min`), { exact: true })).toBeVisible();
        await expect(tutorial.locator('.learning-score svg').first()).toBeVisible();
        const referenceTitles = lesson.topicIds.map(topicId => catalog.topics.find(topic => topic.id === topicId)!.title[locale]);
        await expect(references.getByRole('button')).toHaveText(referenceTitles);
        await expect(tutorial.getByRole('button', { name: local('判定', 'Check'), exact: true })).toHaveCount(0);

        await stepSelect.selectOption(hint.id);
        await expect(tutorial.getByRole('heading', { name: hint.title[locale], exact: true })).toBeVisible();
        await expect(tutorial.locator('.learning-markdown')).not.toBeEmpty();
        await stepSelect.selectOption(solution.id);
        await expect(tutorial.getByRole('heading', { name: solution.title[locale], exact: true })).toBeVisible();
        await expect(tutorial.locator('.learning-score svg')).toBeVisible();
      }
    }

    const layout = catalog.lessons.find(lesson => lesson.id === 'layout-pdf')!;
    await stepSelect.selectOption(layout.steps[0].id);
    const worked = catalog.examples.find(example => example.id === 'layout-pdf-example')!;
    const workedScore = tutorial.getByRole('region', { name: worked.title[locale], exact: true });
    const originalTab = await page.locator('#open-tabs [role="tab"][aria-selected="true"]').textContent();
    await workedScore.getByRole('button', { name: local('例を開く', 'Open example'), exact: true }).click();
    await expect.poll(() => readEditorSource(page)).toBe(worked.source);
    await expect(page.locator('#open-tabs [role="tab"][aria-selected="true"]')).not.toHaveText(originalTab ?? '');
    await page.locator('#menu-file-trigger').click();
    const pdfDownload = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: local('PDF をダウンロード', 'Download PDF'), exact: true }).click();
    const pdfPath = await (await pdfDownload).path();
    expect(pdfPath).toBeTruthy();
    const pdf = await readFile(pdfPath!, 'latin1');
    expect(pdf.slice(0, 5)).toBe('%PDF-');
    expect(Number(pdf.match(/\/Count\s+(\d+)/u)?.[1])).toBe(2);
    if (process.env.GUITARDSL_E2E_CAPTURE_218 === '1') {
      const evidence = resolve(process.cwd(), '../docs/status/evidence/issue-218');
      await mkdir(evidence, { recursive: true });
      await tutorial.getByText(local(`目安 ${layout.minutes} 分`, `About ${layout.minutes} min`), { exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(evidence, `web-tutorial-${locale}.png`) });
    }
    const firstLayoutReference = catalog.topics.find(topic => topic.id === layout.topicIds[0])!;
    await references.getByRole('button', { name: firstLayoutReference.title[locale], exact: true }).click();
    const center = page.getByRole('dialog', { name: local('学習センター', 'Learning Center') });
    await expect(center.getByRole('heading', { name: firstLayoutReference.title[locale], level: 1, exact: true })).toBeVisible();
    await testInfo.attach('worked-score-pdf', { path: pdfPath!, contentType: 'application/pdf' });
  });
}

test('Issue #218 keeps a practice copy when tutorial progress is reset', async ({ page }) => {
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Tutorial', exact: true }).click();
  await page.getByRole('combobox', { name: 'Course', exact: true }).selectOption('rhythm-foundations');
  const tutorial = page.locator('.tutorial-panel');
  const starter = tutorial.getByRole('region', { name: 'Stroke Practice Starter', exact: true });
  await starter.getByRole('button', { name: 'Open example', exact: true }).click();
  const original = await readFile(new URL('../../../docs/tutorials/fixtures/stroke-basics-starter.guitardsl', import.meta.url), 'utf8');
  await expect.poll(() => readEditorSource(page)).toBe(original);
  const edited = original.replace('4.d 4.d', '4.d 4.u');
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(edited);
  await tutorial.getByRole('combobox', { name: 'Step', exact: true }).selectOption('practice-solution');
  await expect(tutorial.getByRole('region', { name: 'Stroke Practice Solution', exact: true })).toBeVisible();
  await tutorial.getByRole('button', { name: 'Reset lesson', exact: true }).click();
  await tutorial.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(starter).toBeVisible();
  await expect.poll(() => readEditorSource(page)).toBe(edited);
});

test('Issue #217 opens the catalog tutorial and persists independent lesson completion', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Tutorial', exact: true }).click();
  await expect(page.locator('#right-dock-tutorial')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('combobox', {name:'Course',exact:true}).selectOption('momiji-capstone');
  await expect(page.getByRole('heading', { name: 'Prepare a score' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('tutorial-en.png'), fullPage: true });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('combobox', {name:'Step',exact:true})).toHaveValue('set-song-details');
  await page.reload();
  await expect(page.getByRole('combobox', {name:'Step',exact:true})).toHaveValue('set-song-details');
  await page.getByRole('combobox', {name:'Step',exact:true}).selectOption('check-save-a');
  await expect(page.getByText('Completed', {exact:true})).toHaveCount(0);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.getByText('Completed', {exact:true})).toBeVisible();
  await page.getByRole('combobox', {name:'Lesson',exact:true}).selectOption('momiji-b');
  await expect(page.getByText('Completed', {exact:true})).toHaveCount(0);
  await page.getByRole('combobox', {name:'Step',exact:true}).selectOption('check-save-b');
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.getByText('Completed', {exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Reset lesson',exact:true}).click();
  await page.getByRole('button', {name:'Cancel',exact:true}).click();
  await expect(page.getByText('Completed', {exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Reset lesson',exact:true}).click();
  await page.getByRole('button', {name:'Confirm',exact:true}).click();
  await expect(page.getByText('Completed', {exact:true})).toHaveCount(0);
  await page.getByRole('combobox', {name:'Lesson',exact:true}).selectOption('momiji-a');
  await expect(page.getByText('Completed', {exact:true})).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
});

test('Issue #217 copies all five tutorial snippets with exact source grouping', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { (window as Window & { __tutorialClipboardText?: string }).__tutorialClipboardText = text; } }
    });
  });
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Tutorial', exact: true }).click();
  await page.getByRole('combobox', {name:'Course',exact:true}).selectOption('momiji-capstone');
  const chordFixture = (await readFile(new URL('../../../docs/tutorials/momiji-4-4-no-melody.guitardsl', import.meta.url), 'utf8')).replace(/\r\n?/gu, '\n');
  const melodyFixture = (await readFile(new URL('../../../docs/tutorials/momiji-4-4-with-melody.guitardsl', import.meta.url), 'utf8')).replace(/\r\n?/gu, '\n');
  const split = (f:string) => { const [header,body=''] = f.split('\n\n[Verse 1]\n'); return {header, groups:body.trimEnd().split('\n\n')}; };
  const a=split(chordFixture), b=split(melodyFixture);
  const groups=a.groups.map(g=>g.replace(/ "[^"]*"/gu,''));
  const cases: Array<[string,string]> = [
    ['add-chords-strumming', a.header+'\n\n[Verse 1]\n'+groups.join('\n\n')],
    ['add-lyrics-first-half',a.groups.slice(0,2).join('\n\n')],
    ['add-lyrics-second-half',a.groups.slice(2,4).join('\n\n')],
    ['add-melody-first-half',b.header+'\n\n[Verse 1]\n'+[...b.groups.slice(0,2),...b.groups.slice(4,6)].join('\n\n')],
    ['add-melody-second-half',[...b.groups.slice(2,4),...b.groups.slice(6,8)].join('\n\n')]
  ];
  for (const [id,expected] of cases) {
    if (id==='add-melody-first-half') await page.getByRole('combobox', {name:'Lesson',exact:true}).selectOption('momiji-b');
    await page.getByRole('combobox', {name:'Step',exact:true}).selectOption(id);
    expect(await page.locator('.tutorial-step pre code').textContent()).toBe(expected);
    await page.getByRole('button', {name:'Copy',exact:true}).click();
    await expect.poll(() => page.evaluate(() => (window as Window & {__tutorialClipboardText?:string}).__tutorialClipboardText)).toBe(expected);
  }
});

test('Issue #217 keeps the last saved tutorial step when progress cannot be written', async ({ page }) => {
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem', { name: 'Tutorial', exact: true }).click();
  const tutorial = page.locator('.tutorial-panel');
  const step = tutorial.getByRole('combobox', { name: 'Step', exact: true });
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const original = indexedDb.setValue.bind(indexedDb);
    let fail = true;
    indexedDb.setValue = async (store, key, value) => {
      if (fail && store === 'settings' && key === 'web-tutorial-v2') {
        fail = false;
        throw Error('test write failure');
      }
      await original(store, key, value);
    };
  });
  await tutorial.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(tutorial.getByRole('alert')).toContainText('Could not load or save progress.');
  await expect(step).toHaveValue('practice');
  await tutorial.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(tutorial.getByRole('alert')).toHaveCount(0);
  await expect(step).toHaveValue('practice-hint');
});

test('Issue #217 stops tutorial audio before opening Learning Center and preserves the screen on failure', async ({page}) => {
  await installFakeAudio(page);
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem',{name:'Tutorial',exact:true}).click();
  const tutorial=page.locator('.tutorial-panel');
  const workedScore=tutorial.getByRole('region',{name:'First Score Worked Score',exact:true});
  await workedScore.getByRole('button',{name:'Play',exact:true}).click();
  await expect(workedScore.getByRole('button',{name:'Stop',exact:true})).toHaveCount(2);
  await page.evaluate(()=>{(window as Window & {__guitarDslFailAudioSuspend?:boolean}).__guitarDslFailAudioSuspend=true;});
  await page.locator('#help-button').click();
  await expect(page.getByText('Could not stop playback.',{exact:true})).toBeVisible({timeout:8000});
  await expect(tutorial).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Learning Center'})).toHaveCount(0);
  await page.evaluate(()=>{(window as Window & {__guitarDslFailAudioSuspend?:boolean}).__guitarDslFailAudioSuspend=false;});
  await page.locator('#help-button').click();
  const center=page.getByRole('dialog',{name:'Learning Center'});
  await expect(center).toBeVisible();
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  await center.getByRole('region',{name:'Stroke Practice Starter'}).getByRole('button',{name:'Play',exact:true}).click();
  await expect(center.getByRole('region',{name:'Stroke Practice Starter'}).getByRole('button',{name:'Stop',exact:true})).toHaveCount(2);
});

test('Issue #217 blocks tutorial playback while Learning Center recents are loading', async ({page}) => {
  await installFakeAudio(page);
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem',{name:'Tutorial',exact:true}).click();
  await page.evaluate(async () => {
    const {indexedDb}=await import('/src/storage/indexedDb.ts');
    const original=indexedDb.getValue.bind(indexedDb) as <T>(store:'settings'|'sessions',key:string)=>Promise<T|undefined>;
    const state=window as Window & {__learningReadStarted?:boolean;__releaseLearningRead?:()=>void;__audioStarts?:number};
    state.__audioStarts=0;
    window.addEventListener('message',e=>{if(e.data?.channel==='guitardsl-test-audio' && e.data.kind==='oscillator-started') state.__audioStarts!++;});
    indexedDb.getValue=async <T>(store:'settings'|'sessions',key:string) => {
      if (store==='settings' && key==='learning-recent-v1') {
        await new Promise<void>(resolve=>{state.__releaseLearningRead=resolve;state.__learningReadStarted=true;});
      }
      return original<T>(store,key);
    };
  });
  const tutorial=page.locator('.tutorial-panel');
  await page.locator('#help-button').click();
  await expect.poll(()=>page.evaluate(()=>(window as Window & {__learningReadStarted?:boolean}).__learningReadStarted)).toBe(true);
  await expect(tutorial).toBeVisible();
  const workedScore=tutorial.getByRole('region',{name:'First Score Worked Score',exact:true});
  await workedScore.getByRole('button',{name:'Play',exact:true}).click();
  await expect(workedScore.getByRole('button',{name:'Stop',exact:true})).toHaveCount(1);
  expect(await page.evaluate(()=>(window as Window & {__audioStarts?:number}).__audioStarts)).toBe(0);
  await page.evaluate(()=>(window as Window & {__releaseLearningRead?:()=>void}).__releaseLearningRead?.());
  const center=page.getByRole('dialog',{name:'Learning Center'});
  await expect(center).toBeVisible();
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  const example=center.getByRole('region',{name:'Stroke Practice Starter'});
  await example.getByRole('button',{name:'Play',exact:true}).click();
  await expect(example.getByRole('button',{name:'Stop',exact:true})).toHaveCount(2);
});

test('Issue #217 blocks playback until a tutorial step change is saved', async ({page}) => {
  await installFakeAudio(page);
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem',{name:'Tutorial',exact:true}).click();
  await page.getByRole('combobox',{name:'Course',exact:true}).selectOption('momiji-capstone');
  await expect(page.locator('.tutorial-panel').getByText('Step 1 / 6')).toBeVisible();
  await page.getByRole('combobox',{name:'Step',exact:true}).selectOption('check-save-a');
  await expect(page.locator('.tutorial-panel').getByText('Step 6 / 6')).toBeVisible();
  await page.evaluate(async () => {
    const {indexedDb}=await import('/src/storage/indexedDb.ts');
    const original=indexedDb.setValue.bind(indexedDb) as <T>(store:'settings'|'sessions',key:string,value:T)=>Promise<void>;
    const state=window as Window & {__stepWriteStarted?:boolean;__releaseStepWrite?:()=>void};
    indexedDb.setValue=async <T>(store:'settings'|'sessions',key:string,value:T) => {
      if (store==='settings' && key==='web-tutorial-v2') {
        await new Promise<void>(resolve=>{state.__releaseStepWrite=resolve;state.__stepWriteStarted=true;});
      }
      await original(store,key,value);
    };
  });
  const tutorial=page.locator('.tutorial-panel');
  await tutorial.getByRole('button',{name:'Back',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as Window & {__stepWriteStarted?:boolean}).__stepWriteStarted)).toBe(true);
  await tutorial.getByRole('button',{name:'Play',exact:true}).first().click();
  await expect(tutorial.getByRole('button',{name:'Stop',exact:true})).toHaveCount(1);
  await page.evaluate(()=>(window as Window & {__releaseStepWrite?:()=>void}).__releaseStepWrite?.());
  await expect(tutorial.getByText('Step 5 / 6')).toBeVisible();
});

for (const close of ['escape','menu'] as const) test(`Issue #217 mobile ${close} waits for tutorial audio with desktop dock preference open`, async ({page}) => {
  await installFakeAudio(page);
  await page.goto('/');
  await page.locator('#menu-help-trigger').click();
  await page.getByRole('menuitem',{name:'Tutorial',exact:true}).click();
  await expect(page.locator('.tutorial-panel')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await page.locator('#toggle-tutorial').click();
  const tutorial=page.locator('.tutorial-panel');
  await expect(tutorial).toBeVisible();
  const workedScore=tutorial.getByRole('region',{name:'First Score Worked Score',exact:true});
  await workedScore.getByRole('button',{name:'Play',exact:true}).click();
  await expect(workedScore.getByRole('button',{name:'Stop',exact:true})).toHaveCount(2);
  await page.evaluate(()=>{(window as Window & {__guitarDslHoldAudioSuspend?:boolean}).__guitarDslHoldAudioSuspend=true;});
  if (close==='escape') await page.keyboard.press('Escape');
  else {
    await page.locator('#menu-view-trigger').click();
    await page.getByRole('menuitemradio',{name:'Toggle Inspector'}).click();
  }
  await expect.poll(()=>page.evaluate(()=>(window as Window & {__guitarDslAudioSuspendPending?:boolean}).__guitarDslAudioSuspendPending)).toBe(true);
  await expect(tutorial).toBeVisible();
  await page.evaluate(()=>(window as Window & {__guitarDslReleaseAudioSuspend?:()=>void}).__guitarDslReleaseAudioSuspend?.());
  await expect(tutorial).toBeHidden();
  await page.locator('#toggle-tutorial').click();
  await expect(tutorial).toBeVisible();
  await expect(workedScore.getByRole('button',{name:'Play',exact:true})).toBeVisible();
});

test('serves all legal routes as static bilingual pages with a no-script English fallback', async ({ page }) => {
  for (const pageName of ['licenses', 'privacy', 'terms']) {
    for (const locale of ['en', 'ja']) {
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        const response = await page.goto(`/${pageName}/${locale}/`);
        expect(response?.status()).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('article h1')).toBeVisible();
        await expect(page.locator('script')).toHaveCount(0);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://guitardsl.app/${pageName}/${locale}/`);
        const alternates = await page.locator('link[rel="alternate"]').evaluateAll(links => links.map(link => ({
          locale: link.getAttribute('hreflang'), href: link.getAttribute('href')
        })));
        expect(alternates).toEqual([
          { locale: 'en', href: `https://guitardsl.app/${pageName}/en/` },
          { locale: 'ja', href: `https://guitardsl.app/${pageName}/ja/` },
          { locale: 'x-default', href: `https://guitardsl.app/${pageName}/` }
        ]);
        const languageHrefs = await page.locator('header nav a').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
        expect(languageHrefs).toEqual([`/${pageName}/en/`, `/${pageName}/ja/`]);
        const relatedPages = ['licenses', 'privacy', 'terms'].filter(name => name !== pageName);
        const footerHrefs = await page.locator('footer nav a').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
        expect(footerHrefs).toEqual(['/', ...relatedPages.map(name => `/${name}/${locale}/`), 'mailto:support@guitardsl.app']);
        const currentOrigin = new URL(page.url()).origin;
        for (const href of [...languageHrefs, ...footerHrefs.slice(0, 3)]) {
          expect(new URL(href!, page.url()).origin).toBe(currentOrigin);
        }
        const dimensions = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        }));
        expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
      }
    }
    const baseUrl = new URL(`/${pageName}/`, page.url()).toString();
    expect((await page.request.get(baseUrl)).status()).toBe(200);
    await page.goto(baseUrl);
    await expect(page.locator('article h1')).toBeVisible();
  }

  const browser = page.context().browser();
  if (!browser) throw new Error('Playwright browser is unavailable');
  const japaneseContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4179', locale: 'ja-JP' });
  try {
    const japanesePage = await japaneseContext.newPage();
    await japanesePage.goto('/privacy/');
    await expect(japanesePage).toHaveURL(/\/privacy\/ja\/$/);
    await japanesePage.goto('/terms/en/');
    await expect(japanesePage).toHaveURL(/\/terms\/en\/$/);
    const originalOrigin = new URL(japanesePage.url()).origin;
    await japanesePage.locator('header nav a[lang="ja"]').click();
    await expect(japanesePage).toHaveURL(/\/terms\/ja\/$/);
    expect(new URL(japanesePage.url()).origin).toBe(originalOrigin);
    await japanesePage.locator('footer nav a[href="/licenses/ja/"]').click();
    await expect(japanesePage).toHaveURL(/\/licenses\/ja\/$/);
    expect(new URL(japanesePage.url()).origin).toBe(originalOrigin);
  } finally { await japaneseContext.close(); }

  const noScriptContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4179', locale: 'ja-JP', javaScriptEnabled: false });
  try {
    const noScriptPage = await noScriptContext.newPage();
    await noScriptPage.goto('/privacy/');
    await expect(noScriptPage).toHaveURL(/\/privacy\/$/);
    await expect(noScriptPage.locator('article')).toContainText('Privacy Policy');
    await expect(noScriptPage.locator('article')).toContainText('Google Drive is optional');
    await expect(noScriptPage.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://guitardsl.app/privacy/');
    const originalOrigin = new URL(noScriptPage.url()).origin;
    const baseLanguageHrefs = await noScriptPage.locator('header nav a').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
    expect(baseLanguageHrefs).toEqual(['/privacy/en/', '/privacy/ja/']);
    const baseFooterHrefs = await noScriptPage.locator('footer nav a').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
    expect(baseFooterHrefs).toEqual(['/', '/licenses/en/', '/terms/en/', 'mailto:support@guitardsl.app']);
    await noScriptPage.locator('header nav a[lang="ja"]').click();
    await expect(noScriptPage).toHaveURL(/\/privacy\/ja\/$/);
    expect(new URL(noScriptPage.url()).origin).toBe(originalOrigin);
  } finally { await noScriptContext.close(); }
});

async function expectEditorSource(page: Page, expected: string | RegExp): Promise<void> {
  if (typeof expected === 'string') await expect.poll(() => readEditorSource(page)).toBe(expected);
  else await expect.poll(() => readEditorSource(page)).toMatch(expected);
}

async function waitForWorkspaceReady(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const target = window as Window & { __guitarDslReadSource?: () => string };
    return typeof target.__guitarDslReadSource === 'function'
      && !(document.querySelector('.app-shell') as HTMLElement | null)?.inert;
  });
}

async function seedPendingDriveAppData(page: Page, state: TestAppDataState): Promise<void> {
  await page.evaluate(async pendingState => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'pending-drive-state:account-a', {
      schemaVersion: 1, accountId: 'account-a', state: pendingState, updatedAt: Date.now()
    });
  }, state);
}

async function installDeferredClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const target = window as Window & {
      __clipboardHoldRead?: boolean; __clipboardHoldWrite?: boolean;
      __clipboardReadStarted?: boolean; __clipboardWriteStarted?: boolean;
      __clipboardValue?: string; __clipboardWritten?: string;
      __releaseClipboardRead?: () => void; __releaseClipboardWrite?: () => void;
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        target.__clipboardWritten = text;
        if (!target.__clipboardHoldWrite) return;
        target.__clipboardWriteStarted = true;
        await new Promise<void>(resolve => { target.__releaseClipboardWrite = resolve; });
        target.__clipboardWriteStarted = false;
      },
      readText: async () => {
        if (target.__clipboardHoldRead) {
          target.__clipboardReadStarted = true;
          await new Promise<void>(resolve => { target.__releaseClipboardRead = resolve; });
          target.__clipboardReadStarted = false;
        }
        return target.__clipboardValue ?? 'pasted text';
      }
    } });
  });
}

async function performAccountAction(page: Page, timeout = 5000): Promise<void> {
  const control = page.locator('#connect-drive');
  const state = await control.getAttribute('data-state');
  const title = await control.getAttribute('title');
  const hasSession = state === 'connected' || state === 'connecting' && title !== 'Connecting…' && title !== '接続中…';
  const dialogMessages: string[] = [];
  const handleDialog = async (dialog: Dialog) => {
    dialogMessages.push(dialog.message());
    await dialog.accept();
  };
  if (hasSession) page.on('dialog', handleDialog);
  const action = hasSession ? 'Disconnect' : state === 'reauth' ? 'Reconnect Drive' : 'Connect to Google Drive';
  try {
    await control.click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
    if (hasSession) await expect(control).toHaveAttribute('data-state', 'disconnected', { timeout });
    else {
      await expect(control).toHaveAttribute('data-connected', 'true', { timeout });
      await expect(control).toHaveAttribute('data-state', 'connected', { timeout });
    }
  } finally {
    if (hasSession) page.off('dialog', handleDialog);
  }
  expect(dialogMessages.every(message => message.includes('Disconnect anyway?'))).toBe(true);
}

async function connectAndOpenDriveScore(page: Page, fileId: string, name: string): Promise<void> {
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator(`.drive-library-entry[data-file-id="${fileId}"]`).click();
  await expect(page.getByRole('tab', { name })).toBeVisible();
}

async function reconnectDriveKeepingLocalSettings(page: Page, timeout = 15000): Promise<void> {
  const control = page.locator('#connect-drive');
  await control.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const conflictTitle = page.getByRole('heading', { name: 'Review Google Drive settings' });
  await expect.poll(async () => await conflictTitle.isVisible() || await control.getAttribute('data-connected') === 'true', { timeout }).toBe(true);
  if (await conflictTitle.isVisible()) {
    await page.getByRole('dialog').getByRole('button', { name: 'Keep this device’s settings', exact: true }).click();
  }
  await expect(control).toHaveAttribute('data-connected', 'true', { timeout });
}

async function acceptPendingDisconnect(page: Page): Promise<string> {
  const dialogPromise = page.waitForEvent('dialog').then(async dialog => {
    const message = dialog.message();
    await dialog.accept();
    return message;
  });
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Disconnect', exact: true }).click();
  return dialogPromise;
}

function parseMockedAppData(body: string): TestAppDataState | undefined {
  return [...body.matchAll(/\{[^{}]*\}/gu)].map(match => match[0]).map(value => {
    try { return JSON.parse(value) as TestAppDataState; } catch { return undefined; }
  }).find(value => value?.schemaVersion === 1 && Array.isArray(value.openDriveFileIds));
}

function mockedRequestBody(request: Request): string {
  return request.postData() ?? request.postDataBuffer()?.toString('utf8') ?? '';
}

interface DriveBrowserMockOptions {
  pickerSelection?: { id: string; name: string; mimeType?: string };
  pickerSelections?: Array<{ id: string; name: string; mimeType?: string }>;
  holdPickerSelection?: boolean;
  holdFileReadId?: string;
  missingFileIds?: string[];
  forbiddenFileIds?: string[];
  forbiddenFileIdsOnce?: string[];
  remoteFiles?: Record<string, { name: string; source: string; version: string; mimeType?: string }>;
  copySourceOverrides?: Record<string, string>;
  copyMimeType?: string;
  folders?: Record<string, string>;
  rootFolders?: Record<string, { id?: string; marked?: boolean } | null>;
  rootCreateUnknownOnce?: boolean;
  holdRootCreate?: boolean;
  holdAuthorization?: boolean;
  cancelAuthorization?: boolean;
  copyReadbackFailures?: number;
  driveFiles?: Array<{ id: string; name: string; version: string; modifiedTime: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string>; trashed?: boolean; webViewLink?: string }>;
  unauthorizedList?: boolean;
  unauthorizedListAccountId?: string;
  unauthorizedListAfterCount?: number;
  holdDriveListAccountId?: string;
  holdDriveListAfterCount?: number;
  appDataState?: TestAppDataState | null;
  appDataStates?: Record<string, TestAppDataState | null>;
  grantedScopes?: string;
  failAppDataListCount?: number;
  failAppDataPatchCount?: number;
  appDataPatchFailureStatus?: number;
  duplicateAppData?: boolean;
  holdAppDataPatch?: boolean;
  holdAppDataCreate?: boolean;
  appDataPatchMode?: 'unapplied-500' | 'applied-readback-failure';
  appDataUnappliedPatchCount?: number;
  appDataReadbackFailureCount?: number;
  appDataReadbackFailureStatus?: number;
  holdScorePatch?: boolean;
}

async function installDriveBrowserMock(page: Page, accountSequence: string[], options: DriveBrowserMockOptions = {}): Promise<{
  patchCalls: { fileId: string; source: string }[];
  appDataPatchCalls: TestAppDataState[];
  mediaAccountIds: string[];
  get appDataState(): TestAppDataState | null;
  getAppDataState(accountId: string): TestAppDataState | null;
  setAppDataState(accountId: string, value: TestAppDataState): void;
  appDataPatchStarted: Promise<void>;
  releaseAppDataPatch(): void;
  appDataCreateStarted: Promise<void>;
  releaseAppDataCreate(): void;
  get appDataCreateCount(): number;
  get appDataMetadataFailureRemaining(): number;
  failNextAppDataMetadataReads(count: number, status?: number): void;
  failAppDataMetadataReadsAfter(successfulReads: number, count: number, status?: number): void;
  appDataMetadataReadStarted: Promise<void>;
  armAppDataMetadataRead(): void;
  releaseAppDataMetadataRead(): void;
  scorePatchStarted: Promise<void>;
  releaseScorePatch(): void;
  get scorePatchAccountIds(): string[];
  get scoreFileReadAccounts(): Array<{ fileId: string; accountId: string; media: boolean }>;
  get visibleFolderCreateCount(): number;
  get childFolderCreateParents(): string[];
  get scoreCreateCount(): number;
  get rootMarkerPatchIds(): string[];
  get copySourceIds(): string[];
  get copyFileIds(): string[];
  get metadataReadIds(): string[];
  get operationMarkerSearchCount(): number;
  moveFolderOutside(folderId: string): void;
  trashFolder(folderId: string): void;
  fileReadStarted: Promise<void>;
  releaseFileRead(): void;
  get fileReadCount(): number;
  rootCreateStarted: Promise<void>;
  releaseRootCreate(): void;
  driveListStarted: Promise<void>;
  releaseDriveList(): void;
  armDriveListFailureAfterCurrentCount(): void;
  get driveFileListCount(): number;
  get driveFileListPendingCount(): number;
}> {
  const initialStates = Object.fromEntries(accountSequence.map(accountId => [accountId,
    options.appDataStates && Object.hasOwn(options.appDataStates, accountId) ? options.appDataStates[accountId]
      : options.appDataState === undefined ? {
        schemaVersion: 1 as const, selectedFolderId: `folder-${accountId}`, folderPrompt: 'completed' as const,
        openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
      } : options.appDataState]));
  const appDataStates = new Map<string, TestAppDataState | null>(Object.entries(initialStates));
  const rootFolders = new Map<string, { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; appProperties: Record<string, string> }>();
  const myDriveRootId = (accountId: string) => `my-drive-root-${accountId}`;
  for (const accountId of accountSequence) {
    const configured = options.rootFolders && Object.hasOwn(options.rootFolders, accountId) ? options.rootFolders[accountId] : undefined;
    const exists = configured === undefined ? appDataStates.get(accountId) !== null : configured !== null;
    if (!exists) continue;
    rootFolders.set(accountId, {
      id: configured?.id ?? `folder-${accountId}`, name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
      parents: [myDriveRootId(accountId)], trashed: false, appProperties: configured?.marked === false ? {} : { guitardslLibraryRoot: '1' }
    });
  }
  mockedDriveAppData.set(page, appDataStates);
  mockedDriveSeeds.set(page, new Map());
  await page.addInitScript((config: {
    accounts: string[]; pickerSelection?: { id: string; name: string; mimeType?: string };
    pickerSelections?: Array<{ id: string; name: string; mimeType?: string }>;
    holdPickerSelection?: boolean; holdAuthorization?: boolean; cancelAuthorization?: boolean; grantedScopes: string;
  }) => {
    let accounts = config.accounts;
    try {
      const override = sessionStorage.getItem('__guitarDslAccountSequence');
      if (override) {
        const parsed = JSON.parse(override) as unknown;
        if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) accounts = parsed;
      }
    } catch { /* use the configured account sequence */ }
    const tokens = [...accounts];
    const target = window as Window & { __oauthRequestCount?: number; __releaseOAuth?: () => void };
    let holdAuthorization = config.holdAuthorization ?? false;
    const google: Record<string, unknown> = {
      accounts: {
        oauth2: {
          initTokenClient: (tokenOptions: { callback: (result: { access_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }) => void }) => ({
            requestAccessToken: () => {
              target.__oauthRequestCount = (target.__oauthRequestCount ?? 0) + 1;
              const response = config.cancelAuthorization
                ? { error: 'access_denied', error_description: 'Authorization cancelled.' }
                : { access_token: `test-token-${tokens.shift() ?? accounts.at(-1) ?? 'account-a'}`, expires_in: 3600, scope: config.grantedScopes };
              if (holdAuthorization) {
                holdAuthorization = false;
                target.__releaseOAuth = () => tokenOptions.callback(response);
              } else tokenOptions.callback(response);
            }
          }),
          hasGrantedAllScopes: (response: { scope: string }, ...scopes: string[]) => {
            const granted = new Set(response.scope.split(/\s+/u));
            return scopes.every(scope => granted.has(scope));
          },
          revoke: (_token: string, callback?: () => void) => callback?.()
        }
      }
    };
    if (config.pickerSelection || config.pickerSelections?.length) {
      const actionKey = 'action';
      const documentsKey = 'documents';
      class DocsView {
        constructor(_view?: string) {}
        setIncludeFolders(_value: boolean): void {}
        setSelectFolderEnabled(_value: boolean): void {}
        setMimeTypes(_value: string): void {}
      }
      class PickerBuilder {
        private callback?: (data: Record<string, unknown>) => void;
        addView(_view: unknown): this { return this; }
        setDeveloperKey(_value: string): this { return this; }
        setAppId(_value: string): this { return this; }
        setOAuthToken(_value: string): this { return this; }
        setOrigin(_value: string): this { return this; }
        enableFeature(_value: string): this { return this; }
        setCallback(callback: (data: Record<string, unknown>) => void): this { this.callback = callback; return this; }
        build(): { setVisible(value: boolean): void } {
          const callback = this.callback;
          return { setVisible: visible => {
            if (!visible) return;
            const complete = () => {
              const selections = config.pickerSelections ?? (config.pickerSelection ? [config.pickerSelection] : []);
              callback?.({ [actionKey]: 'picked', [documentsKey]: selections.map(selection => ({ mimeType: 'text/plain', ...selection })) });
            };
            const target = window as unknown as { __pickerOpened?: boolean; __releasePickerSelection?: () => void };
            target.__pickerOpened = true;
            if (config.holdPickerSelection) target.__releasePickerSelection = complete;
            else complete();
          } };
        }
      }
      google.picker = {
        ViewId: { FOLDERS: 'folders', DOCS: 'docs' }, DocsView,
        Feature: { NAV_HIDDEN: 'nav-hidden', MULTISELECT_ENABLED: 'multi-select' },
        Action: { PICKED: 'picked', CANCEL: 'cancel' },
        Response: { ACTION: actionKey, DOCUMENTS: documentsKey }, PickerBuilder
      };
      (window as unknown as { gapi: unknown }).gapi = { load: (_name: string, callbacks: { callback(): void }) => callbacks.callback() };
    }
    (window as unknown as { google: unknown }).google = google;
  }, {
    accounts: accountSequence, pickerSelection: options.pickerSelection, pickerSelections: options.pickerSelections,
    holdPickerSelection: options.holdPickerSelection, holdAuthorization: options.holdAuthorization,
    cancelAuthorization: options.cancelAuthorization,
    grantedScopes: options.grantedScopes ?? REQUIRED_DRIVE_SCOPES
  });
  const patchCalls: { fileId: string; source: string }[] = [];
  const appDataPatchCalls: TestAppDataState[] = [];
  const mediaAccountIds: string[] = [];
  let appDataState = initialStates[accountSequence[0] ?? 'account-a'] ?? null;
  let appDataVersion = 1;
  let appDataCreateCount = 0;
  let appDataListFailureCount = options.failAppDataListCount ?? 0;
  let appDataPatchFailureCount = options.failAppDataPatchCount ?? 0;
  let appDataMetadataFailureCount = 0;
  let appDataMetadataFailureStatus = 503;
  let appDataMetadataFailureSkipCount = 0;
  let appDataUnappliedPatchCount = options.appDataUnappliedPatchCount ?? (options.appDataPatchMode === 'unapplied-500' ? 1 : 0);
  let appDataFileReadFailureCount = 0;
  let appDataReadbackFailureArmed = true;
  let releaseAppDataCreate!: () => void;
  const appDataCreateGate = new Promise<void>(resolve => { releaseAppDataCreate = resolve; });
  let startAppDataCreate!: () => void;
  const appDataCreateStarted = new Promise<void>(resolve => { startAppDataCreate = resolve; });
  let holdAppDataMetadataRead = false;
  let startAppDataMetadataRead!: () => void;
  const appDataMetadataReadStarted = new Promise<void>(resolve => { startAppDataMetadataRead = resolve; });
  let releaseAppDataMetadataRead!: () => void;
  const appDataMetadataReadGate = new Promise<void>(resolve => { releaseAppDataMetadataRead = resolve; });
  let startAppDataPatch!: () => void;
  const appDataPatchStarted = new Promise<void>(resolve => { startAppDataPatch = resolve; });
  let releaseAppDataPatch!: () => void;
  const appDataPatchGate = new Promise<void>(resolve => { releaseAppDataPatch = resolve; });
  let startScorePatch!: () => void;
  const scorePatchStarted = new Promise<void>(resolve => { startScorePatch = resolve; });
  let releaseScorePatch!: () => void;
  const scorePatchGate = new Promise<void>(resolve => { releaseScorePatch = resolve; });
  let visibleFolderCreateCount = 0;
  const childFolderCreateParents: string[] = [];
  const scoreCreateBodies: string[] = [];
  let rootCreateUnknownOnce = options.rootCreateUnknownOnce ?? false;
  let holdRootCreate = options.holdRootCreate ?? false;
  let startRootCreate!: () => void;
  const rootCreateStarted = new Promise<void>(resolve => { startRootCreate = resolve; });
  let releaseRootCreate!: () => void;
  const rootCreateGate = new Promise<void>(resolve => { releaseRootCreate = resolve; });
  let copyReadbackFailures = options.copyReadbackFailures ?? 0;
  let holdDriveListAfterCount = options.holdDriveListAfterCount ?? 0;
  let unauthorizedListAfterCount = options.unauthorizedListAfterCount ?? 0;
  let driveListFailureArmed = false;
  const rootMarkerPatchIds: string[] = [];
  const copySourceIds: string[] = [];
  const copyFileIds: string[] = [];
  const metadataReadIds: string[] = [];
  const scorePatchAccountIds: string[] = [];
  const scoreFileReadAccounts: Array<{ fileId: string; accountId: string; media: boolean }> = [];
  let operationMarkerSearchCount = 0;
  let startFileRead!: () => void;
  const fileReadStarted = new Promise<void>(resolve => { startFileRead = resolve; });
  let releaseFileRead!: () => void;
  const fileReadGate = new Promise<void>(resolve => { releaseFileRead = resolve; });
  let fileReadCount = 0;
  let driveFileListCount = 0;
  let driveFileListPendingCount = 0;
  let heldFileRead = false;
  const forbiddenFileIdsSeen = new Set<string>();
  let startDriveList!: () => void;
  const driveListStarted = new Promise<void>(resolve => { startDriveList = resolve; });
  let releaseDriveList!: () => void;
  const driveListGate = new Promise<void>(resolve => { releaseDriveList = resolve; });
  await page.route('https://www.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const token = request.headers().authorization?.replace(/^Bearer test-token-/u, '');
    const accountId = token || 'account-a';
    if (url.pathname === '/drive/v3/files/root') {
      return route.fulfill({ status: 404, headers, json: { error: 'My Drive root metadata is unavailable under drive.file' } });
    }
    if (url.pathname === '/drive/v3/about') {
      return route.fulfill({ headers, json: { user: { permissionId: accountId, emailAddress: `${accountId}@example.test` } } });
    }
    if (url.pathname === '/drive/v3/files') {
      const isDriveFileList = request.method() === 'GET' && url.searchParams.get('spaces') !== 'appDataFolder';
      if (isDriveFileList) {
        driveFileListCount += 1;
        driveFileListPendingCount += 1;
      }
      try {
        const query = url.searchParams.get('q') ?? '';
        if (query.includes("key='guitardslImportOperation'")) operationMarkerSearchCount += 1;
        if (url.searchParams.get('spaces') === 'appDataFolder') {
          if (appDataListFailureCount > 0) {
            appDataListFailureCount -= 1;
            return await route.fulfill({ status: 403, headers, json: { error: 'simulated appData permission failure' } });
          }
          appDataState = mockedDriveAppData.get(page)?.get(accountId) ?? null;
          const files = appDataState ? [{ id: `app-state-${accountId}`, name: 'guitardsl-state-v1.json', mimeType: 'application/json',
            createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` },
          ...(options.duplicateAppData ? [{ id: `app-state-${accountId}-duplicate`, name: 'guitardsl-state-v1.json', mimeType: 'application/json',
            createdTime: '2026-01-02T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` }] : [])] : [];
          return await route.fulfill({ headers, json: { files } });
        }
        const isLibraryRootQuery = query.includes("name='GuitarDSL'") && query.includes("'root' in parents");
        if (driveListFailureArmed && options.holdDriveListAccountId === accountId && !isLibraryRootQuery
          && driveFileListCount > holdDriveListAfterCount) {
          startDriveList();
          await driveListGate;
        }
        if (options.unauthorizedList || driveListFailureArmed && options.unauthorizedListAccountId === accountId && !isLibraryRootQuery
          && driveFileListCount > unauthorizedListAfterCount) {
          return await route.fulfill({ status: 401, headers, json: { error: 'expired test token' } });
        }
        if (isLibraryRootQuery) {
          const root = rootFolders.get(accountId);
          const visibleRoot = root && !root.trashed && root.parents.includes(myDriveRootId(accountId)) ? [root] : [];
          return await route.fulfill({ headers, json: { files: visibleRoot } });
        }
        if (request.method() === 'POST') {
          const body = request.postDataJSON() as { name?: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> };
          const isLibraryRoot = body.name === 'GuitarDSL' && body.parents === undefined;
          if (isLibraryRoot && holdRootCreate) {
            holdRootCreate = false;
            startRootCreate();
            await rootCreateGate;
          }
          const id = isLibraryRoot ? `folder-${accountId}` : `drive-folder-${crypto.randomUUID()}`;
          const created = { id, name: body.name ?? 'New folder', mimeType: body.mimeType ?? 'application/vnd.google-apps.folder',
            parents: isLibraryRoot ? [myDriveRootId(accountId)] : body.parents ?? [],
            trashed: false, appProperties: body.appProperties ?? {} };
          if (created.name === 'GuitarDSL' && created.parents.includes(myDriveRootId(accountId))) {
            visibleFolderCreateCount += 1;
            rootFolders.set(accountId, created);
            if (rootCreateUnknownOnce) {
              rootCreateUnknownOnce = false;
              return await route.fulfill({ status: 500, headers, json: { error: 'simulated unknown root-create outcome' } });
            }
          } else {
            if (created.mimeType === 'application/vnd.google-apps.folder') childFolderCreateParents.push(...created.parents);
            (options.driveFiles ?? (options.driveFiles = [])).push({ ...created, version: '1', modifiedTime: 'folder-created' });
          }
          return await route.fulfill({ headers, json: created });
        }
        const parent = query.match(/^'([^']+)' in parents/u)?.[1];
        const files = (options.driveFiles ?? []).filter(file => !file.trashed && (!parent || file.parents?.includes(parent)));
        return await route.fulfill({ headers, json: { files } });
      } finally {
        if (isDriveFileList) driveFileListPendingCount -= 1;
      }
    }
    if (/^\/drive\/v3\/files\/folder-[^/]+$/u.test(url.pathname)) {
      const id = url.pathname.split('/').at(-1)!;
      const root = [...rootFolders.values()].find(folder => folder.id === id);
      const child = (options.driveFiles ?? []).find(file => file.id === id);
      if (root) {
        if (request.method() === 'PATCH') {
          const body = request.postDataJSON() as { appProperties?: Record<string, string>; name?: string; trashed?: boolean };
          if (body.appProperties) {
            root.appProperties = body.appProperties;
            rootMarkerPatchIds.push(id);
          }
          if (body.name !== undefined) root.name = body.name;
          if (body.trashed !== undefined) root.trashed = body.trashed;
        }
        return route.fulfill({ headers, json: root });
      }
      if (child) return route.fulfill({ headers, json: child });
      if (options.folders?.[id]) return route.fulfill({ headers, json: { id, name: options.folders[id], mimeType: 'application/vnd.google-apps.folder', parents: [myDriveRootId(accountId)], trashed: false, appProperties: {} } });
      return route.fulfill({ status: 404, headers, json: { error: 'simulated missing Drive folder' } });
    }
    if (url.pathname === `/drive/v3/files/${myDriveRootId(accountId)}`) {
      return route.fulfill({ headers, json: { id: myDriveRootId(accountId), name: 'My Drive', mimeType: 'application/vnd.google-apps.folder', parents: [] } });
    }
    if (/^\/drive\/v3\/files\/app-state-[^/]+$/u.test(url.pathname)) {
      if (!url.searchParams.has('alt') && holdAppDataMetadataRead) {
        holdAppDataMetadataRead = false;
        startAppDataMetadataRead();
        await appDataMetadataReadGate;
      }
      if (!url.searchParams.has('alt') && appDataFileReadFailureCount > 0) {
        appDataFileReadFailureCount -= 1;
        return route.fulfill({ status: options.appDataReadbackFailureStatus ?? 500, headers, json: { error: 'simulated appData readback failure' } });
      }
      if (!url.searchParams.has('alt') && appDataMetadataFailureSkipCount > 0) {
        appDataMetadataFailureSkipCount -= 1;
      } else if (!url.searchParams.has('alt') && appDataMetadataFailureCount > 0) {
        appDataMetadataFailureCount -= 1;
        return route.fulfill({ status: appDataMetadataFailureStatus, headers, json: { error: 'simulated appData metadata failure' } });
      }
      appDataState = mockedDriveAppData.get(page)?.get(accountId) ?? null;
      const metadata = { id: url.pathname.split('/').at(-1), name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` };
      return url.searchParams.get('alt') === 'media'
        ? route.fulfill({ headers, body: JSON.stringify(appDataState) })
        : route.fulfill({ headers, json: metadata });
    }
    if (url.pathname.startsWith('/drive/v3/files/')) {
      const copyPath = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/copy$/u);
      if (copyPath && request.method() === 'POST') {
        const sourceId = decodeURIComponent(copyPath[1]!);
        copySourceIds.push(sourceId);
        const body = request.postDataJSON() as { name?: string; parents?: string[]; appProperties?: Record<string, string> };
        const operationId = body.appProperties?.guitardslImportOperation;
        const fileId = `drive-copy-${operationId ?? crypto.randomUUID()}`;
        copyFileIds.push(fileId);
        const copy = { id: fileId, name: body.name ?? 'Copy.guitardsl', mimeType: options.copyMimeType ?? 'text/plain', version: '1', modifiedTime: 'copy-created',
          parents: body.parents ?? [], appProperties: body.appProperties ?? {}, trashed: false };
        (options.driveFiles ?? (options.driveFiles = [])).push(copy);
        if (options.remoteFiles) options.remoteFiles[fileId] = {
          name: copy.name, source: options.copySourceOverrides?.[sourceId] ?? options.remoteFiles[sourceId]?.source ?? `title: ${sourceId}\n`,
          version: '1', mimeType: copy.mimeType
        };
        return route.fulfill({ headers, json: copy });
      }
      const fileId = decodeURIComponent(url.pathname.split('/').at(-1) ?? '');
      if (url.searchParams.get('alt') !== 'media') metadataReadIds.push(fileId);
      scoreFileReadAccounts.push({ fileId, accountId, media: url.searchParams.get('alt') === 'media' });
      const existingRoot = [...rootFolders.values()].find(folder => folder.id === fileId);
      const driveRecord = (options.driveFiles ?? []).find(file => file.id === fileId);
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON() as { name?: string; trashed?: boolean; appProperties?: Record<string, string> };
        const root = existingRoot;
        const record = root ?? driveRecord;
        if (record) {
          if (body.name !== undefined) record.name = body.name;
          if (body.trashed !== undefined) record.trashed = body.trashed;
          if (body.appProperties !== undefined) {
            record.appProperties = body.appProperties;
            if (root) rootMarkerPatchIds.push(fileId);
          }
          const addParent = url.searchParams.get('addParents');
          const removeParent = url.searchParams.get('removeParents');
          if (addParent || removeParent) {
            record.parents = [...new Set([...(record.parents ?? []).filter(parent => parent !== removeParent), ...(addParent ? [addParent] : [])])];
          }
          if (body.name !== undefined && options.remoteFiles?.[fileId]) options.remoteFiles[fileId].name = body.name;
        }
        return route.fulfill({ headers, json: record ?? { id: fileId, name: body.name ?? fileId, mimeType: 'application/vnd.google-apps.folder', parents: ['root'], ...body } });
      }
      const remote = options.remoteFiles?.[fileId];
      const seeded = mockedDriveSeeds.get(page)?.get(fileId);
      if (url.searchParams.get('alt') !== 'media' && options.forbiddenFileIds?.includes(fileId)) {
        return route.fulfill({ status: 403, headers, json: { error: 'simulated Drive file permission denial' } });
      }
      if (url.searchParams.get('alt') !== 'media' && options.forbiddenFileIdsOnce?.includes(fileId)
        && !forbiddenFileIdsSeen.has(fileId)) {
        forbiddenFileIdsSeen.add(fileId);
        return route.fulfill({ status: 403, headers, json: { error: 'simulated first read permission denial' } });
      }
      if (url.searchParams.get('alt') !== 'media' && options.missingFileIds?.includes(fileId)) {
        return route.fulfill({ status: 404, headers, json: { error: 'simulated missing Drive file' } });
      }
      if (url.searchParams.get('alt') !== 'media' && copyFileIds.includes(fileId) && copyReadbackFailures > 0) {
        copyReadbackFailures -= 1;
        return route.fulfill({ status: 404, headers, json: { error: 'simulated copy readback failure' } });
      }
      const version = remote?.version ?? seeded?.version ?? '1';
      if (url.searchParams.get('alt') !== 'media') {
        fileReadCount += 1;
        if (fileId === options.holdFileReadId && !heldFileRead) {
          heldFileRead = true;
          startFileRead();
          await fileReadGate;
        }
      }
      if (url.searchParams.get('alt') === 'media') {
        mediaAccountIds.push(accountId);
        return route.fulfill({ headers, body: remote?.source ?? seeded?.source ?? `title: ${fileId}\n` });
      }
      return route.fulfill({ headers, json: {
        ...(existingRoot ?? driveRecord ?? {}), id: fileId,
        name: remote?.name ?? seeded?.name ?? driveRecord?.name ?? existingRoot?.name ?? `${fileId}.guitardsl`,
        mimeType: remote?.mimeType ?? driveRecord?.mimeType ?? existingRoot?.mimeType ?? 'text/plain',
        version, modifiedTime: `t${version}`, headRevisionId: `r${version}`,
        parents: driveRecord?.parents ?? existingRoot?.parents ?? [seeded?.folderId ?? `folder-${accountId}`]
      } });
    }
    if (url.pathname.startsWith('/upload/drive/v3/files')) {
      if (request.method() === 'PATCH') {
        const fileId = url.pathname.split('/').at(-1) ?? '';
        if (fileId.startsWith('app-state-')) {
          const candidate = parseMockedAppData(request.postData() ?? '');
          if (candidate) {
            appDataPatchCalls.push(candidate);
            if (options.holdAppDataPatch) {
              startAppDataPatch();
              await appDataPatchGate;
            }
            if (appDataUnappliedPatchCount > 0) {
              appDataUnappliedPatchCount -= 1;
              return route.fulfill({ status: 500, headers, json: { error: 'simulated unapplied appData PATCH' } });
            }
            if (appDataPatchFailureCount > 0) {
              appDataPatchFailureCount -= 1;
              return route.fulfill({ status: options.appDataPatchFailureStatus ?? 400, headers, json: { error: 'simulated appData PATCH failure' } });
            }
            appDataState = candidate;
            mockedDriveAppData.get(page)?.set(accountId, appDataState);
          }
          appDataVersion += 1;
          if (options.appDataPatchMode === 'applied-readback-failure' && appDataReadbackFailureArmed) {
            appDataFileReadFailureCount = options.appDataReadbackFailureCount ?? 3;
            appDataReadbackFailureArmed = false;
          }
          return route.fulfill({ headers, json: { id: fileId, name: 'guitardsl-state-v1.json', mimeType: 'application/json',
            createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` } });
        }
        patchCalls.push({ fileId, source: request.postData() ?? '' });
        scorePatchAccountIds.push(accountId);
        const remoteScore = options.remoteFiles?.[fileId];
        if (remoteScore) {
          remoteScore.source = request.postData() ?? remoteScore.source;
          remoteScore.version = String(Number(remoteScore.version) + 1);
        }
        const driveRecord = options.driveFiles?.find(file => file.id === fileId);
        if (driveRecord && remoteScore) {
          driveRecord.version = remoteScore.version;
          driveRecord.modifiedTime = `t${remoteScore.version}`;
        }
        startScorePatch();
        if (options.holdScorePatch) await scorePatchGate;
        return route.fulfill({ headers, json: {
          id: fileId, name: remoteScore?.name ?? driveRecord?.name ?? `${fileId}.guitardsl`,
          mimeType: remoteScore?.mimeType ?? driveRecord?.mimeType ?? 'text/plain',
          version: remoteScore?.version ?? driveRecord?.version ?? '2',
          modifiedTime: remoteScore ? `t${remoteScore.version}` : driveRecord?.modifiedTime ?? 't2',
          headRevisionId: `r${remoteScore?.version ?? driveRecord?.version ?? '2'}`,
          parents: driveRecord?.parents ?? [`folder-${accountId}`]
        } });
      }
      if (request.method() === 'POST' && url.searchParams.get('uploadType') === 'multipart') {
        const body = mockedRequestBody(request);
        const candidate = parseMockedAppData(body);
        const requestedFields = url.searchParams.get('fields') ?? '';
        if (candidate || body.includes('guitardsl-state-v1.json') || !requestedFields.includes('parents')) {
          appDataCreateCount += 1;
          const appDataCandidate = candidate ?? (options.appDataState === null ? {
              schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked', openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
            } satisfies TestAppDataState : undefined);
          if (!appDataCandidate) throw new Error('The appData create request did not include a valid state JSON part.');
          startAppDataCreate();
          if (options.holdAppDataCreate) await appDataCreateGate;
          appDataState = appDataCandidate;
          mockedDriveAppData.get(page)?.set(accountId, appDataState);
          const fileId = `app-state-${accountId}`;
          return route.fulfill({ headers, json: { id: fileId, name: 'guitardsl-state-v1.json', mimeType: 'application/json',
            createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` } });
        }
        const remote = options.remoteFiles?.['created-drive-copy'];
        const fileList = options.driveFiles ?? (options.driveFiles = []);
        scoreCreateBodies.push(body);
        if (!fileList.some(file => file.id === 'created-drive-copy')) fileList.push({
          id: 'created-drive-copy', name: remote?.name ?? 'Song (local copy).guitardsl', version: remote?.version ?? '1',
          modifiedTime: '2026-11-17T00:00:00.000Z', mimeType: 'text/plain', parents: [`folder-${accountId}`]
        });
        return route.fulfill({ headers, json: {
          id: 'created-drive-copy', name: remote?.name ?? 'Song (local copy).guitardsl', version: remote?.version ?? '1',
          modifiedTime: 't-copy', headRevisionId: 'r-copy', parents: [`folder-${accountId}`]
        } });
      }
      return route.fulfill({ headers, json: {
        id: 'created-drive-copy', name: 'Song (local copy).guitardsl', version: '1', modifiedTime: 't-copy',
        headRevisionId: 'r-copy', parents: [`folder-${accountId}`]
      } });
    }
    return route.fulfill({ status: 404, headers, json: { error: 'unhandled test Drive request' } });
  });
  return { patchCalls, appDataPatchCalls, mediaAccountIds,
    get appDataState() { return mockedDriveAppData.get(page)?.get(accountSequence[0] ?? 'account-a') ?? null; },
    getAppDataState: accountId => mockedDriveAppData.get(page)?.get(accountId) ?? null,
    setAppDataState: (accountId, value) => {
      mockedDriveAppData.get(page)?.set(accountId, value);
      appDataVersion += 1;
    },
    appDataPatchStarted, releaseAppDataPatch,
    appDataCreateStarted, releaseAppDataCreate,
    get appDataCreateCount() { return appDataCreateCount; },
    get appDataMetadataFailureRemaining() { return appDataMetadataFailureCount; },
    failNextAppDataMetadataReads(count, status = 503) {
      appDataMetadataFailureSkipCount = 0;
      appDataMetadataFailureCount = count;
      appDataMetadataFailureStatus = status;
    },
    failAppDataMetadataReadsAfter(successfulReads, count, status = 503) {
      appDataMetadataFailureSkipCount = successfulReads;
      appDataMetadataFailureCount = count;
      appDataMetadataFailureStatus = status;
    },
    appDataMetadataReadStarted,
    armAppDataMetadataRead() { holdAppDataMetadataRead = true; },
    releaseAppDataMetadataRead,
    scorePatchStarted, releaseScorePatch,
    get scorePatchAccountIds() { return [...scorePatchAccountIds]; },
    get scoreFileReadAccounts() { return [...scoreFileReadAccounts]; },
    get visibleFolderCreateCount() { return visibleFolderCreateCount; },
    get childFolderCreateParents() { return [...childFolderCreateParents]; },
    get scoreCreateCount() { return scoreCreateBodies.length; },
    get rootMarkerPatchIds() { return [...rootMarkerPatchIds]; },
    get copySourceIds() { return [...copySourceIds]; },
    get copyFileIds() { return [...copyFileIds]; },
    get metadataReadIds() { return [...metadataReadIds]; },
    get operationMarkerSearchCount() { return operationMarkerSearchCount; },
    moveFolderOutside(folderId) {
      const root = [...rootFolders.values()].find(folder => folder.id === folderId);
      if (root) root.parents = ['outside-folder'];
      const child = (options.driveFiles ?? []).find(file => file.id === folderId);
      if (child) child.parents = ['outside-folder'];
    },
    trashFolder(folderId) {
      const root = [...rootFolders.values()].find(folder => folder.id === folderId);
      if (root) root.trashed = true;
      const child = (options.driveFiles ?? []).find(file => file.id === folderId);
      if (child) child.trashed = true;
    },
    fileReadStarted, releaseFileRead, get fileReadCount() { return fileReadCount; },
    rootCreateStarted, releaseRootCreate,
    driveListStarted, releaseDriveList,
    armDriveListFailureAfterCurrentCount() {
      holdDriveListAfterCount = driveFileListCount;
      unauthorizedListAfterCount = driveFileListCount;
      driveListFailureArmed = true;
    },
    get driveFileListCount() { return driveFileListCount; },
    get driveFileListPendingCount() { return driveFileListPendingCount; } };
}

async function installStatefulDriveSaveMock(
  page: Page,
  options: { holdPatch?: boolean; holdTrash?: boolean; patchStatus?: number; readbackMismatch?: boolean; includeMoveTarget?: boolean } = {}
): Promise<{
  patchCalls: { fileId: string; source: string }[];
  metadataPatchCalls: { fileId: string; body: Record<string, unknown> }[];
  copyCalls: { sourceId: string; source: string; version: string }[];
  moveCalls: { fileId: string; addParents: string | null; removeParents: string | null }[];
  patchStarted: Promise<void>;
  releasePatch(): void;
  trashStarted: Promise<void>;
  releaseTrash(): void;
  advanceVersion(source?: string): void;
  setMoveTargetState(state: { parents?: string[]; trashed?: boolean }): void;
  get createCount(): number;
}> {
  mockedDriveAppData.set(page, new Map([['account-a', {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  }]]));
  await page.addInitScript(() => {
    (window as unknown as { google: unknown }).google = {
      accounts: { oauth2: { initTokenClient: (value: { callback(result: { access_token: string; expires_in: number; scope: string }): void }) => ({
        requestAccessToken: () => value.callback({ access_token: 'test-token-account-a', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata' }),
        revoke: (_token: string, callback?: () => void) => callback?.()
      }), hasGrantedAllScopes: (response: { scope: string }, ...scopes: string[]) => scopes.every(scope => response.scope.split(/\s+/u).includes(scope)) } }
    };
  });
  let remoteSource = 'title: Drive saved\n';
  let remoteName = 'Song.guitardsl';
  let trashed = false;
  let version = 1;
  let appDataVersion = 1;
  let createCount = 0;
  let moveTarget = { parents: ['folder-account-a'], trashed: false };
  let copySource = '';
  let copyVersion = '1';
  let copyOperationId = '';
  const patchCalls: { fileId: string; source: string }[] = [];
  const metadataPatchCalls: { fileId: string; body: Record<string, unknown> }[] = [];
  const copyCalls: { sourceId: string; source: string; version: string }[] = [];
  const moveCalls: { fileId: string; addParents: string | null; removeParents: string | null }[] = [];
  let startPatch!: () => void;
  const patchStarted = new Promise<void>(resolve => { startPatch = resolve; });
  let releasePatch!: () => void;
  const patchGate = new Promise<void>(resolve => { releasePatch = resolve; });
  let startTrash!: () => void;
  const trashStarted = new Promise<void>(resolve => { startTrash = resolve; });
  let releaseTrash!: () => void;
  const trashGate = new Promise<void>(resolve => { releaseTrash = resolve; });
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  await page.route('https://www.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/drive/v3/about') {
      return route.fulfill({ headers, json: { user: { permissionId: 'account-a', emailAddress: 'account-a@example.test' } } });
    }
    if (url.pathname === '/drive/v3/files/root') {
      return route.fulfill({ status: 404, headers, json: { error: 'My Drive root metadata is unavailable under drive.file' } });
    }
    if (url.pathname === '/drive/v3/files') {
      if (url.searchParams.get('spaces') === 'appDataFolder') {
        return route.fulfill({ headers, json: { files: [{ id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
          createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` }] } });
      }
      const query = url.searchParams.get('q') ?? '';
      if (query.includes("name='GuitarDSL'") && query.includes("'root' in parents")) {
        return route.fulfill({ headers, json: { files: [{ id: 'folder-account-a', name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder',
          parents: ['my-drive-root-account-a'], appProperties: { guitardslLibraryRoot: '1' }, trashed: false }] } });
      }
      if (request.method() === 'POST') createCount += 1;
      const files: { id: string; name: string; mimeType: string; version: string; modifiedTime: string; headRevisionId?: string; parents: string[]; appProperties?: Record<string, string>; trashed: boolean }[] = [{ id: 'drive-save', name: remoteName, mimeType: 'text/plain',
        version: String(version), modifiedTime: `t${version}`, headRevisionId: `r${version}`, parents: ['folder-account-a'], trashed }];
      if (options.includeMoveTarget) files.push({ id: 'move-target', name: 'Target', mimeType: 'application/vnd.google-apps.folder',
        version: '1', modifiedTime: 'folder1', parents: moveTarget.parents, trashed: moveTarget.trashed });
      if (copySource) files.push({ id: 'drive-save-copy', name: 'Song (copy).guitardsl', mimeType: 'text/plain',
        version: copyVersion, modifiedTime: `copy-${copyVersion}`, headRevisionId: `copy-r${copyVersion}`, parents: ['folder-account-a'],
        appProperties: { guitardslImportOperation: copyOperationId }, trashed: false });
      return route.fulfill({ headers, json: { files } });
    }
    if (url.pathname === '/drive/v3/files/app-state-account-a') {
      const metadata = { id: 'app-state-account-a', name: 'guitardsl-state-v1.json', mimeType: 'application/json',
        createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` };
      const appData = mockedDriveAppData.get(page)?.get('account-a');
      return url.searchParams.get('alt') === 'media'
        ? route.fulfill({ headers, body: JSON.stringify(appData) })
        : route.fulfill({ headers, json: metadata });
    }
    if (url.pathname === '/drive/v3/files/folder-account-a') {
      return route.fulfill({ headers, json: { id: 'folder-account-a', name: 'GuitarDSL', mimeType: 'application/vnd.google-apps.folder', parents: ['my-drive-root-account-a'], appProperties: { guitardslLibraryRoot: '1' }, trashed: false } });
    }
    if (url.pathname === '/drive/v3/files/move-target') {
      return route.fulfill({ headers, json: { id: 'move-target', name: 'Target', mimeType: 'application/vnd.google-apps.folder',
        version: '1', modifiedTime: 'folder1', parents: moveTarget.parents, trashed: moveTarget.trashed } });
    }
    if (url.pathname === '/drive/v3/files/outside-folder') {
      return route.fulfill({ headers, json: { id: 'outside-folder', name: 'Outside', mimeType: 'application/vnd.google-apps.folder', parents: [], trashed: false } });
    }
    const copyPath = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/copy$/u);
    if (copyPath && request.method() === 'POST') {
      const body = request.postDataJSON() as { name?: string; parents?: string[]; appProperties?: Record<string, string> };
      copySource = remoteSource;
      copyVersion = String(version);
      copyOperationId = body.appProperties?.guitardslImportOperation ?? '';
      copyCalls.push({ sourceId: decodeURIComponent(copyPath[1]!), source: copySource, version: copyVersion });
      return route.fulfill({ headers, json: { id: 'drive-save-copy', name: body.name, mimeType: 'text/plain',
        version: copyVersion, modifiedTime: `copy-${copyVersion}`, headRevisionId: `copy-r${copyVersion}`,
        parents: body.parents ?? [], appProperties: { guitardslImportOperation: copyOperationId }, trashed: false } });
    }
    if (url.pathname === '/drive/v3/files/drive-save-copy') {
      const metadata = { id: 'drive-save-copy', name: 'Song (copy).guitardsl', mimeType: 'text/plain',
        version: copyVersion, modifiedTime: `copy-${copyVersion}`, headRevisionId: `copy-r${copyVersion}`, parents: ['folder-account-a'],
        appProperties: { guitardslImportOperation: copyOperationId }, trashed: false };
      return url.searchParams.get('alt') === 'media'
        ? route.fulfill({ headers, body: copySource })
        : route.fulfill({ headers, json: metadata });
    }
    if (url.pathname === '/drive/v3/files/drive-save') {
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON() as Record<string, unknown>;
        metadataPatchCalls.push({ fileId: 'drive-save', body });
        const addParents = url.searchParams.get('addParents');
        const removeParents = url.searchParams.get('removeParents');
        if (addParents || removeParents) moveCalls.push({ fileId: 'drive-save', addParents, removeParents });
        if (typeof body.name === 'string') remoteName = body.name;
        if (typeof body.trashed === 'boolean') {
          trashed = body.trashed;
          if (body.trashed) {
            startTrash();
            if (options.holdTrash) await trashGate;
          }
        }
        version += 1;
        return route.fulfill({ headers, json: {
          id: 'drive-save', name: remoteName, mimeType: 'text/plain', version: String(version),
          modifiedTime: `t${version}`, headRevisionId: `r${version}`, parents: ['folder-account-a'], trashed
        } });
      }
      const metadata = {
        id: 'drive-save', name: remoteName, mimeType: 'text/plain', version: String(version),
        modifiedTime: `t${version}`, headRevisionId: `r${version}`, parents: ['folder-account-a']
      };
        return url.searchParams.get('alt') === 'media'
        ? route.fulfill({ headers, body: remoteSource })
          : route.fulfill({ headers, json: { ...metadata, trashed } });
    }
    if (url.pathname.startsWith('/upload/drive/v3/files')) {
      if (request.method() === 'POST') {
        createCount += 1;
        return route.fulfill({ headers, json: { id: 'unexpected-create', name: 'copy.guitardsl', version: '1', modifiedTime: 'tc' } });
      }
      if (request.method() === 'PATCH') {
        const fileId = url.pathname.split('/').at(-1) ?? '';
        if (fileId === 'app-state-account-a') {
          const body = request.postData() ?? '';
          const candidate = [...body.matchAll(/\{[^{}]*\}/gu)].map(match => match[0]).map(value => {
            try { return JSON.parse(value) as TestAppDataState; } catch { return undefined; }
          }).find(value => value?.schemaVersion === 1 && Array.isArray(value.openDriveFileIds));
          if (candidate) mockedDriveAppData.get(page)?.set('account-a', candidate);
          appDataVersion += 1;
          return route.fulfill({ headers, json: { id: fileId, name: 'guitardsl-state-v1.json', mimeType: 'application/json',
            createdTime: '2026-01-01T00:00:00.000Z', version: String(appDataVersion), modifiedTime: `app-${appDataVersion}` } });
        }
        patchCalls.push({ fileId, source: request.postData() ?? '' });
        startPatch();
        if (options.holdPatch) await patchGate;
        if (options.patchStatus) return route.fulfill({ status: options.patchStatus, headers, body: 'Drive save error' });
        if (!options.readbackMismatch) remoteSource = request.postData() ?? remoteSource;
        version += 1;
        return route.fulfill({ headers, json: {
          id: 'drive-save', name: remoteName, mimeType: 'text/plain', version: String(version),
          modifiedTime: `t${version}`, headRevisionId: `r${version}`, parents: ['folder-account-a']
        } });
      }
    }
    return route.fulfill({ status: 404, headers, json: { error: 'unhandled test Drive request' } });
  });
  return {
    patchCalls, metadataPatchCalls, copyCalls, moveCalls, patchStarted, releasePatch, trashStarted, releaseTrash,
    advanceVersion: source => { version += 1; if (source !== undefined) remoteSource = source; },
    setMoveTargetState: state => { moveTarget = { ...moveTarget, ...state }; },
    get createCount() { return createCount; }
  };
}

async function seedDriveSessions(page: Page, documents: DriveSeed[], options: {
  appDataState?: TestAppDataState | null;
  appDataStates?: Record<string, TestAppDataState | null>;
} = {}): Promise<void> {
  const driveSeeds = mockedDriveSeeds.get(page) ?? new Map<string, DriveSeed>();
  for (const seed of documents) driveSeeds.set(seed.fileId, seed);
  mockedDriveSeeds.set(page, driveSeeds);
  const appDataStates = new Map<string, TestAppDataState | null>();
  const driveTabs = new Map<string, string[]>();
  for (const seed of documents) {
    const tabs = driveTabs.get(seed.accountId) ?? [];
    tabs.push(seed.fileId);
    driveTabs.set(seed.accountId, tabs);
  }
  for (const [accountId, tabs] of driveTabs) {
    appDataStates.set(accountId, { schemaVersion: 1, selectedFolderId: `folder-${accountId}`, folderPrompt: 'completed',
      openDriveFileIds: tabs, activeDriveFileId: tabs[0] ?? null, recentDriveFileIds: tabs });
  }
  for (const [accountId, state] of Object.entries(options.appDataStates ?? {})) appDataStates.set(accountId, state);
  if (options.appDataState !== undefined) appDataStates.set(documents[0]?.accountId ?? 'account-a', options.appDataState);
  mockedDriveAppData.set(page, appDataStates);
  await page.evaluate(async (seeds: DriveSeed[]) => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    for (const seed of seeds) {
      const identity = { storage: 'drive' as const, fileId: seed.fileId };
      const row = {
        identity, accountId: seed.accountId, name: seed.name, source: seed.source, revision: 0,
        createdAt: 1, updatedAt: 1, driveVersion: seed.version ?? '1',
        driveModifiedTime: 't1', driveRevisionId: 'r1', driveFolderId: seed.folderId ?? `folder-${seed.accountId}`
      };
      await indexedDb.upsertDriveDocument(row);
      if (seed.draftSource !== undefined) {
        await indexedDb.saveDraft({ identity, revision: 1, source: seed.draftSource }, seed.accountId, { revision: 0, source: seed.source });
      }
    }
  }, documents);
}

async function holdDraftSave(page: Page, fail = false): Promise<void> {
  await page.evaluate(async (shouldFail: boolean) => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const original = indexedDb.saveDraft.bind(indexedDb);
    const target = window as unknown as { __draftSaveStarted?: boolean; __draftSaveSettled?: boolean; __releaseDraftSave?: () => void };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__draftSaveStarted = false;
    target.__draftSaveSettled = false;
    target.__releaseDraftSave = release;
    indexedDb.saveDraft = async (...args) => {
      target.__draftSaveStarted = true;
      if (shouldFail) {
        target.__draftSaveSettled = true;
        throw new DOMException('Injected quota failure', 'QuotaExceededError');
      }
      await gate;
      try { return await original(...args); }
      finally { target.__draftSaveSettled = true; }
    };
  }, fail);
}

async function holdPreviewMessage(page: Page, command: string, leasePrefix?: string): Promise<void> {
  await page.evaluate(({ expectedCommand, expectedLeasePrefix }) => {
    const target = window as Window & {
      __issue196PreviewMessageHeld?: boolean;
      __issue196HeldPreviewMessage?: { data: unknown; origin: string };
      __issue196RemovePreviewMessageHold?: () => void;
    };
    const frame = document.querySelector<HTMLIFrameElement>('#score-frame');
    target.__issue196PreviewMessageHeld = false;
    const hold = (event: MessageEvent) => {
      const envelope = event.data as { channel?: string; message?: { command?: string; leaseId?: string } } | null;
      const data = envelope?.channel === 'guitardsl-preview' ? envelope.message : undefined;
      if (event.source !== frame?.contentWindow || data?.command !== expectedCommand
        || expectedLeasePrefix && !data.leaseId?.startsWith(expectedLeasePrefix)) return;
      event.stopImmediatePropagation();
      target.__issue196HeldPreviewMessage = { data: event.data, origin: event.origin };
      target.__issue196PreviewMessageHeld = true;
      target.__issue196RemovePreviewMessageHold = () => window.removeEventListener('message', hold, true);
    };
    window.addEventListener('message', hold, true);
  }, { expectedCommand: command, expectedLeasePrefix: leasePrefix });
}

async function holdPreviewStopAcknowledgement(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as Window & {
      __issue196PreviewStopHeld?: boolean;
      __issue196ReleasePreviewStopAcknowledgement?: () => void;
      __issue196CloseStopAcknowledged?: boolean;
      __guitarDslHoldPreviewAudioStopAcknowledgement?: (leaseId: string) => Promise<void> | undefined;
    };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__issue196PreviewStopHeld = false;
    target.__issue196CloseStopAcknowledged = false;
    target.__issue196ReleasePreviewStopAcknowledgement = release;
    target.__guitarDslHoldPreviewAudioStopAcknowledgement = async leaseId => {
      if (!leaseId.startsWith('workspace-close-')) return;
      target.__issue196PreviewStopHeld = true;
      target.__issue196CloseStopAcknowledged = true;
      try { await gate; }
      finally { target.__guitarDslHoldPreviewAudioStopAcknowledgement = undefined; }
    };
  });
}

async function releasePreviewStopAcknowledgement(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as Window & {
      __issue196ReleasePreviewStopAcknowledgement?: () => void;
    };
    target.__issue196ReleasePreviewStopAcknowledgement?.();
  });
}

async function releasePreviewMessage(page: Page): Promise<void> {
  const held = await page.evaluate(() => {
    const target = window as Window & {
      __issue196HeldPreviewMessage?: { data: unknown; origin: string };
      __issue196RemovePreviewMessageHold?: () => void;
    };
    target.__issue196RemovePreviewMessageHold?.();
    return target.__issue196HeldPreviewMessage;
  });
  if (!held) throw new Error('No held Preview message was available to release.');
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, message: { data: unknown }) => {
    window.parent.postMessage(message.data, '*');
  }, held);
}

type ReloadMessageGate = { command?: string; allowMismatched?: boolean; observed: number;
  holdSurfaceChallenge?: boolean; heldSurface?: Record<string, unknown>;
  messages: Array<{ channel: string; message: Record<string, unknown> }> };
type ReloadTestWindow = Window & { __issue230Gate?: ReloadMessageGate; __issue230Result?: unknown };

async function installReloadMessageGate(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const target = window as ReloadTestWindow;
    const gate: ReloadMessageGate = { messages: [], observed: 0 };
    target.__issue230Gate = gate;
    // Reuse the module URL loaded by Vite, including its HMR timestamp.
    (window as any).__issue230Import = (path: string) => {
      const resource = performance.getEntriesByType('resource')
        .find(entry => new URL(entry.name).pathname === path);
      if (!resource) throw new Error(`Workspace module was not loaded: ${path}`);
      return import(/* @vite-ignore */ resource.name);
    };
    (window as Window & { __guitarDslObserveReloadStop?: (message: unknown) => void })
      .__guitarDslObserveReloadStop = message => {
        if ((message as { issue230Injected?: boolean }).issue230Injected) gate.observed++;
      };
    window.addEventListener('message', event => {
      if (event.source !== document.querySelector<HTMLIFrameElement>('#score-frame')?.contentWindow
        || event.data?.channel !== 'guitardsl-preview') return;
      if (gate.holdSurfaceChallenge && event.data.message?.type === 'surfaceReady' && event.data.message.challenge) {
        gate.heldSurface = event.data.message;
        event.stopImmediatePropagation();
        return;
      }
      if (!gate.command || event.data.message?.command !== gate.command) return;
      const expected = gate.messages[0]?.message;
      if (gate.allowMismatched && expected && ['surfaceEpoch', 'lockId', 'updatePreparationGeneration']
        .some(key => event.data.message[key] !== expected[key])) return;
      gate.messages.push(event.data);
      event.stopImmediatePropagation();
    }, true);
  });
}

test('reload stop is independent of an invalidated document lease and rejects stale acknowledgements', async ({ page }) => {
  await installReloadMessageGate(page);
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  await page.evaluate(() => { (window as ReloadTestWindow).__issue230Gate!.command = 'progressionAudioLeaseStateAcknowledged'; });
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' })
    .fill('title: Pending snapshot\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(() => page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.messages.length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    const gate = (window as ReloadTestWindow).__issue230Gate!;
    gate.command = 'previewReloadStopAcknowledged';
    gate.messages = [];
  });
  await page.evaluate(() => {
    const target = window as Window & { __issue230Result?: unknown };
    void (window as any).__issue230Import('/src/workspaceRuntime.ts').then(({ workspaceRuntimeController }: any) =>
      workspaceRuntimeController.prepareForReload()).then((result: unknown) => { target.__issue230Result = result; });
  });
  await expect.poll(() => page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.messages.length)).toBeGreaterThan(0);
  await page.evaluate(() => { (window as ReloadTestWindow).__issue230Gate!.allowMismatched = true; });
  const expected = await page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.messages[0]!.message);
  for (const [index, change] of [{ surfaceEpoch: 'stale' }, { lockId: 'stale' }, { updatePreparationGeneration: -1 }].entries()) {
    await page.frameLocator('#score-frame').locator('body').evaluate((_body, message) => {
      window.parent.postMessage({ channel: 'guitardsl-preview', message }, '*');
    }, { ...expected, ...change, issue230Injected: true });
    await expect.poll(() => page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.observed)).toBe(index + 1);
    expect(await page.evaluate(() => (window as ReloadTestWindow).__issue230Result)).toBeUndefined();
  }
  const held = await page.evaluate(() => {
    const gate = (window as ReloadTestWindow).__issue230Gate!;
    gate.command = undefined;
    return gate.messages[0]!;
  });
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, data) => window.parent.postMessage(data, '*'), held);
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue230Result?: unknown }).__issue230Result))
    .toMatchObject({ ok: true });
});

test('a failed reload stop releases the workspace and permits a new attempt', async ({ page }) => {
  await installReloadMessageGate(page);
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  await page.evaluate(() => { (window as ReloadTestWindow).__issue230Gate!.command = 'previewReloadStopAcknowledged'; });
  await page.evaluate(() => {
    const target = window as Window & { __issue230Result?: unknown };
    void (window as any).__issue230Import('/src/workspaceRuntime.ts').then(({ workspaceRuntimeController }: any) =>
      workspaceRuntimeController.prepareForReload()).then((result: unknown) => { target.__issue230Result = result; });
  });
  await expect.poll(() => page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.messages.length)).toBeGreaterThan(0);
  const held = await page.evaluate(() => {
    const gate = (window as ReloadTestWindow).__issue230Gate!;
    const held = gate.messages[0];
    if (!held) throw new Error('Missing stop acknowledgement');
    gate.command = undefined;
    return held;
  });
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, data) => {
    window.parent.postMessage({ ...data, message: { ...data.message, stopped: false } }, '*');
  }, held);
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue230Result?: unknown }).__issue230Result))
    .toMatchObject({ ok: false });
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  const retry = await page.evaluate(async () => {
    const { workspaceRuntimeController } = await (window as any).__issue230Import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.prepareForReload();
  });
  expect(retry).toMatchObject({ ok: true });
});

test('a new surface candidate invalidates the old reload proof until its challenge and stop complete', async ({ page }) => {
  await installReloadMessageGate(page);
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  await page.evaluate(async () => {
    const { getWorkspaceLogger } = await (window as any).__issue230Import('/src/logging/workspaceLogger.ts');
    const { prepareForReload, revalidateForActivation } = await (window as any).__issue230Import('/src/workspaceRuntime.ts');
    const target = window as any;
    const logger = getWorkspaceLogger();
    const flush = logger.flush.bind(logger);
    logger.flush = async (...args: Parameters<typeof flush>) => {
      target.__issue230FlushHeld = true;
      await new Promise<void>(resolve => { target.__issue230ReleaseFlush = resolve; });
      logger.flush = flush;
      return flush(...args);
    };
    const attempt = {};
    target.__issue230Attempt = attempt;
    target.__issue230Validate = () => revalidateForActivation(attempt);
    void prepareForReload(attempt).then(result => { target.__issue230Result = result; });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__issue230FlushHeld)).toBe(true);
  expect(await page.evaluate(() => (window as any).__issue230Validate())).toMatchObject({ ok: true });
  await page.evaluate(() => { (window as ReloadTestWindow).__issue230Gate!.holdSurfaceChallenge = true; });
  await page.frameLocator('#score-frame').locator('body').evaluate(body => {
    const root = body.querySelector('#preview-root')!;
    root.replaceWith(root.cloneNode(false));
  });
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('#score-frame')!;
    frame.contentWindow!.postMessage({ channel: 'guitardsl-preview-host', message: { type: 'requestReady',
      surface: 'preview', challenge: 'discover-new-root' } }, '*');
  });
  await expect.poll(() => page.evaluate(() => Boolean((window as ReloadTestWindow).__issue230Gate!.heldSurface))).toBe(true);
  expect(await page.evaluate(() => (window as any).__issue230Validate())).toMatchObject({ ok: false });
  await page.evaluate(() => { (window as any).__issue230ReleaseFlush(); });
  expect(await page.evaluate(() => (window as any).__issue230Result)).toBeUndefined();
  const challenge = await page.evaluate(() => {
    const gate = (window as ReloadTestWindow).__issue230Gate!;
    gate.holdSurfaceChallenge = false;
    gate.command = 'previewReloadStopAcknowledged';
    return gate.heldSurface;
  });
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, message) => {
    window.parent.postMessage({ channel: 'guitardsl-preview', message }, '*');
  }, challenge);
  await expect.poll(() => page.evaluate(() => (window as ReloadTestWindow).__issue230Gate!.messages.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__issue230Validate())).toMatchObject({ ok: false });
  const stop = await page.evaluate(() => {
    const gate = (window as ReloadTestWindow).__issue230Gate!;
    gate.command = undefined;
    return gate.messages[0]!;
  });
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, message) => window.parent.postMessage(message, '*'), stop);
  await expect.poll(() => page.evaluate(() => (window as any).__issue230Result)).toMatchObject({ ok: true });
  expect(await page.evaluate(() => (window as any).__issue230Validate())).toMatchObject({ ok: true });
});

test('BFCache cancellation and disposal cannot let an old reload attempt release a newer one', async ({ page }) => {
  await installReloadMessageGate(page);
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  await page.evaluate(async () => {
    const { getWorkspaceLogger } = await (window as any).__issue230Import('/src/logging/workspaceLogger.ts');
    const { prepareForReload } = await (window as any).__issue230Import('/src/workspaceRuntime.ts');
    const target = window as any;
    const logger = getWorkspaceLogger();
    const flush = logger.flush.bind(logger);
    logger.flush = async (...args: Parameters<typeof flush>) => {
      target.__issue230FlushHeld = true;
      await new Promise<void>(resolve => { target.__issue230ReleaseFlush = resolve; });
      logger.flush = flush;
      return flush(...args);
    };
    void prepareForReload({}).then((result: unknown) => { target.__issue230Old = result; });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__issue230FlushHeld)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await page.evaluate(async () => {
    (window as ReloadTestWindow).__issue230Gate!.command = 'previewReloadStopAcknowledged';
    const { prepareForReload } = await (window as any).__issue230Import('/src/workspaceRuntime.ts');
    void prepareForReload({}).then((result: unknown) => { (window as any).__issue230New = result; });
  });
  await expect.poll(() => page.evaluate(() => Boolean((window as ReloadTestWindow).__issue230Gate!.messages.length
    || (window as any).__issue230New))).toBe(true);
  expect(await page.evaluate(() => (window as any).__issue230New)).toBeUndefined();
  await page.evaluate(() => { (window as any).__issue230ReleaseFlush(); });
  await expect.poll(() => page.evaluate(() => (window as any).__issue230Old)).toMatchObject({ ok: false });
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(async () => {
    const { workspaceRuntimeController } = await (window as any).__issue230Import('/src/workspaceRuntime.ts');
    workspaceRuntimeController.dispose();
  });
  await expect.poll(() => page.evaluate(() => (window as any).__issue230New)).toMatchObject({ ok: false });
});

async function gateDraftWritesOnDemand(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const original = indexedDb.saveDraft.bind(indexedDb);
    const target = window as Window & {
      __issue196DraftGateArmed?: boolean;
      __issue196DraftWriteHeld?: boolean;
      __issue196ReleaseDraftWrite?: () => void;
    };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__issue196DraftGateArmed = false;
    target.__issue196DraftWriteHeld = false;
    target.__issue196ReleaseDraftWrite = release;
    indexedDb.saveDraft = async (...args) => {
      if (!target.__issue196DraftGateArmed) return original(...args);
      target.__issue196DraftWriteHeld = true;
      await gate;
      return original(...args);
    };
  });
}

async function readDraftForTab(page: Page, identity: WorkspaceTestTab['identity'], accountId?: string): Promise<{ source: string; revision: number } | undefined> {
  return page.evaluate(async ({ documentIdentity, ownerAccountId }) => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const draft = await indexedDb.getDraftBaseline(documentIdentity, ownerAccountId);
    return draft && { source: draft.source, revision: draft.revision };
  }, { documentIdentity: identity, ownerAccountId: accountId });
}

type WorkspaceTestTab = {
  key: string;
  identity: { storage: 'local' | 'drive'; fileId: string };
  accountId?: string;
  source: string;
  revision: number;
  persistedBase: { revision: number; source: string };
  saveStatus: string;
};

async function readFirstWorkspaceTab(page: Page): Promise<WorkspaceTestTab | undefined> {
  return page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => WorkspaceTestTab[]
  }).__guitarDslReadTabs?.()[0]);
}

async function waitForInitialPreviewToSettle(page: Page): Promise<void> {
  await expect.poll(async () => {
    const [tab, delivery] = await Promise.all([
      readFirstWorkspaceTab(page),
      readPreviewDeliveryTestState(page)
    ]);
    if (!tab || !delivery?.acknowledged) return false;
    const frame = await page.frameLocator('#score-frame').locator('body').evaluate(body => ({
      uri: body.dataset.previewDocumentUri,
      version: body.dataset.previewDocumentVersion,
      ready: body.dataset.previewInteractionsReady,
      synchronized: body.dataset.progressionAudioSynchronized,
      locked: body.dataset.progressionAudioLocked
    })).catch(() => undefined);
    const uri = `local:${tab.identity.fileId}`;
    return Boolean(frame && delivery.acknowledged.documentUri === uri
      && delivery.acknowledged.documentVersion === tab.revision
      && !delivery.inFlight && !delivery.pending
      && delivery.leaseAcknowledged?.identity.documentUri === uri
      && delivery.leaseAcknowledged.identity.documentVersion === tab.revision
      && delivery.leaseAcknowledged.revision === delivery.leaseRevision
      && delivery.leaseAcknowledged.workspaceLockIds.length === 0
      && !delivery.activeLeaseId
      && frame.uri === uri && frame.version === String(tab.revision) && frame.ready === 'true'
      && frame.synchronized === 'true' && frame.locked === 'false');
  }, { timeout: 10_000 }).toBe(true);
}

async function readFirstWorkspaceDocument(page: Page): Promise<{ source: string; revision: number } | undefined> {
  return page.evaluate(async () => {
    const tab = (window as Window & { __guitarDslReadTabs?: () => WorkspaceTestTab[] }).__guitarDslReadTabs?.()[0];
    if (!tab) return undefined;
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const document = await indexedDb.getDocument(tab.identity, tab.accountId);
    return document && { source: document.source, revision: document.revision };
  });
}

async function installOneShotDraftSaveGate(page: Page, mode: 'fail-now' | 'commit-then-hold' | 'fail-then-hold'): Promise<void> {
  await page.evaluate(async (gateMode: typeof mode) => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const target = window as Window & {
      __draftGateStarted?: boolean;
      __draftGateCommitted?: boolean;
      __draftGateSettled?: boolean;
      __releaseDraftGate?: () => void;
    };
    const original = indexedDb.saveDraft.bind(indexedDb);
    let intercepted = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__draftGateStarted = false;
    target.__draftGateCommitted = false;
    target.__draftGateSettled = false;
    target.__releaseDraftGate = release;
    indexedDb.saveDraft = async (...args) => {
      if (intercepted) return original(...args);
      intercepted = true;
      target.__draftGateStarted = true;
      if (gateMode === 'fail-now') {
        target.__draftGateSettled = true;
        throw new DOMException('Initial simulated draft failure', 'QuotaExceededError');
      }
      if (gateMode === 'commit-then-hold') {
        const saved = await original(...args);
        target.__draftGateCommitted = saved;
        await gate;
        target.__draftGateSettled = true;
        return saved;
      }
      await gate;
      target.__draftGateSettled = true;
      throw new DOMException('Stale scheduled write failed', 'QuotaExceededError');
    };
  }, mode);
}

async function roundTripBfCache(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
}

async function releaseDraftSaveGate(page: Page): Promise<void> {
  await page.evaluate(() => (window as Window & { __releaseDraftGate?: () => void }).__releaseDraftGate?.());
}

async function deferNextDraftBaselineRead(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const target = window as Window & {
      __draftBaselineReadStarted?: boolean;
      __draftBaselineReadSettled?: boolean;
      __releaseDraftBaselineRead?: () => void;
      __localListReads?: number;
    };
    const readBaseline = indexedDb.getDraftBaseline.bind(indexedDb);
    const listDocuments = indexedDb.listDocuments.bind(indexedDb);
    let deferred = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__draftBaselineReadStarted = false;
    target.__draftBaselineReadSettled = false;
    target.__releaseDraftBaselineRead = release;
    target.__localListReads = 0;
    indexedDb.getDraftBaseline = async (...args) => {
      const baseline = await readBaseline(...args);
      if (deferred) return baseline;
      deferred = true;
      target.__draftBaselineReadStarted = true;
      await gate;
      target.__draftBaselineReadSettled = true;
      return baseline;
    };
    indexedDb.listDocuments = async (...args) => {
      target.__localListReads = (target.__localListReads ?? 0) + 1;
      return listDocuments(...args);
    };
  });
}

async function releaseDraftBaselineRead(page: Page): Promise<void> {
  await page.evaluate(() => (window as Window & { __releaseDraftBaselineRead?: () => void }).__releaseDraftBaselineRead?.());
}

async function attemptReloadAndAcceptBeforeUnload(page: Page): Promise<string> {
  const dialogPromise = page.waitForEvent('dialog');
  const reloadPromise = page.reload({ waitUntil: 'domcontentloaded' }).catch(() => null);
  const dialog = await dialogPromise;
  const type = dialog.type();
  await dialog.accept();
  await reloadPromise;
  return type;
}

type PreviewReadyIdentity = { documentUri: string; documentVersion: number; previewGeneration: number };
type PreviewReadyGate = {
  id: number; expectedVersion: number; firstAttemptOnly?: boolean; attemptId?: string;
  identity?: PreviewReadyIdentity; revision?: number; released?: boolean
};
type PreviewDeliveryTestState = {
  acknowledged?: PreviewReadyIdentity;
  acknowledgedAttemptId?: string;
  inFlight?: PreviewReadyIdentity;
  inFlightAttemptId?: string;
  pending?: PreviewReadyIdentity;
  desired?: PreviewReadyIdentity;
  leaseRevision: number;
  leaseAcknowledged?: {
    identity: PreviewReadyIdentity; attemptId: string; revision: number; leaseId?: string; workspaceLockIds: string[]
  };
  activeLeaseId?: string;
  readyRecoveryRequestCount: number;
  attemptSequence: number;
  surfaceEpoch?: string;
  surfaceReady: boolean;
  readyChallenge?: string;
  inFlightRevision?: number;
  renderedKey?: string;
  desiredKey?: string;
  failed: boolean;
};

async function installPreviewReadyGate(page: Page, expectedVersion: number, firstAttemptOnly = false): Promise<number> {
  return page.evaluate(({ version, holdFirstAttempt }) => {
    const target = window as Window & {
      __issue189ReadyGateSequence?: number;
      __issue189ReadyGates?: Array<PreviewReadyGate & { release: () => void; promise: Promise<void> }>;
      __guitarDslHoldPreviewSnapshotApplied?: (identity: PreviewReadyIdentity, attemptId: string, revision: number) => Promise<void> | undefined;
    };
    const gateId = (target.__issue189ReadyGateSequence ?? 0) + 1;
    target.__issue189ReadyGateSequence = gateId;
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    target.__issue189ReadyGates ??= [];
    target.__issue189ReadyGates.push({ id: gateId, expectedVersion: version, firstAttemptOnly: holdFirstAttempt, release, promise });
    target.__guitarDslHoldPreviewSnapshotApplied = (identity, attemptId, revision) => {
      const gate = target.__issue189ReadyGates?.find(item => !item.released && item.expectedVersion === identity.documentVersion);
      if (!gate) return undefined;
      gate.attemptId ??= attemptId;
      if (gate.firstAttemptOnly && gate.attemptId !== attemptId) return undefined;
      gate.identity ??= identity;
      gate.revision ??= revision;
      return gate.promise;
    };
    return gateId;
  }, { version: expectedVersion, holdFirstAttempt: firstAttemptOnly });
}

async function waitForPreviewReadyGate(page: Page, gateId: number): Promise<PreviewReadyIdentity> {
  try {
    await expect.poll(() => page.evaluate(id => {
      const target = window as Window & { __issue189ReadyGates?: Array<PreviewReadyGate> };
      return target.__issue189ReadyGates?.find(item => item.id === id)?.identity ?? null;
    }, gateId), { timeout: 10_000 }).not.toBeNull();
  } catch (error) {
    const details = await page.evaluate(id => {
      const target = window as Window & {
        __issue189ReadyGates?: Array<PreviewReadyGate>;
        __guitarDslReadPreviewDeliveryState?: () => PreviewDeliveryTestState;
        __issue189DropPreviewReady?: boolean;
      };
      const gate = target.__issue189ReadyGates?.find(item => item.id === id);
      return {
        gate: gate && { expectedVersion: gate.expectedVersion, attemptId: gate.attemptId, identity: gate.identity },
        dropReady: target.__issue189DropPreviewReady,
        delivery: target.__guitarDslReadPreviewDeliveryState?.()
      };
    }, gateId);
    const frameBody = await page.frameLocator('#score-frame').locator('body').evaluate(body => ({ ...body.dataset }));
    throw new Error(`Preview Ready gate ${gateId} was not reached: ${JSON.stringify({ ...details, frameBody })}; ${String(error)}`);
  }
  return page.evaluate(id => {
    const target = window as Window & { __issue189ReadyGates?: Array<PreviewReadyGate> };
    return target.__issue189ReadyGates?.find(item => item.id === id)?.identity!;
  }, gateId);
}

async function releasePreviewReadyGate(page: Page, gateId: number): Promise<void> {
  await page.evaluate(id => {
    const target = window as Window & { __issue189ReadyGates?: Array<PreviewReadyGate & { release: () => void }> };
    const gate = target.__issue189ReadyGates?.find(item => item.id === id);
    if (gate) {
      gate.released = true;
      gate.release();
    }
  }, gateId);
}

async function readPreviewDeliveryTestState(page: Page): Promise<PreviewDeliveryTestState | undefined> {
  return page.evaluate(() => (window as Window & {
    __guitarDslReadPreviewDeliveryState?: () => PreviewDeliveryTestState;
  }).__guitarDslReadPreviewDeliveryState?.());
}

async function postPreviewReadyFromFrame(page: Page, identity: PreviewReadyIdentity, attemptId = '', revision?: number): Promise<void> {
  await page.frameLocator('#score-frame').locator('body').evaluate((body, payload) => {
    const typedIdentity = { surface: 'preview', ...payload.identity };
    window.parent.postMessage({ channel: 'guitardsl-preview', message: {
      type: 'snapshotApplied', surface: 'preview', surfaceEpoch: body.dataset.previewSurfaceEpoch,
      attemptId: payload.attemptId, identity: typedIdentity, revision: payload.revision ?? Number(body.dataset.previewRevision)
    } }, '*');
  }, { identity, attemptId, revision });
}

async function postPreviewLeaseStateAcknowledgementFromFrame(
  page: Page, state: { identity: PreviewReadyIdentity; attemptId: string; revision: number; leaseId?: string; workspaceLockIds: string[] }
): Promise<void> {
  await page.frameLocator('#score-frame').locator('body').evaluate((_body, ack) => {
    window.parent.postMessage({ channel: 'guitardsl-preview', message: {
      command: 'progressionAudioLeaseStateAcknowledged',
      leaseId: ack.leaseId ?? null,
      workspaceLockIds: ack.workspaceLockIds,
      leaseRevision: ack.revision,
      attemptId: ack.attemptId,
      ...ack.identity
    } }, '*');
  }, state);
}

async function setPreviewAckDrop(page: Page, drop: boolean): Promise<void> {
  await page.evaluate(value => {
    const target = window as Window & {
      __issue189DropPreviewLeaseAck?: boolean;
      __guitarDslDropPreviewLeaseStateAcknowledgement?: (message: Record<string, unknown>) => boolean;
    };
    target.__issue189DropPreviewLeaseAck = value;
    target.__guitarDslDropPreviewLeaseStateAcknowledgement = () => target.__issue189DropPreviewLeaseAck === true;
  }, drop);
}

async function setPreviewReadyDrop(page: Page, drop: boolean): Promise<void> {
  await page.evaluate(value => {
    const target = window as Window & {
      __issue189DropPreviewReady?: boolean;
      __guitarDslDropPreviewSnapshotApplied?: (identity: PreviewReadyIdentity, attemptId: string) => boolean;
    };
    target.__issue189DropPreviewReady = value;
    target.__guitarDslDropPreviewSnapshotApplied = () => target.__issue189DropPreviewReady === true;
  }, drop);
}

async function recordAudioTimeline(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as Window & { __issue189AudioTimeline?: Array<{
      kind: string; id: string; contextId?: string; scope?: 'host' | 'preview'
    }> };
    target.__issue189AudioTimeline = [];
    window.addEventListener('message', event => {
      if (event.data?.channel !== 'guitardsl-test-audio') return;
      const audio = event.data as { kind: string; id: string; contextId?: string; scope?: 'host' | 'preview' };
      target.__issue189AudioTimeline?.push({ kind: audio.kind, id: audio.id, contextId: audio.contextId, scope: audio.scope });
    });
  });
}

async function readAudioTimeline(page: Page): Promise<Array<{
  kind: string; id: string; contextId?: string; scope?: 'host' | 'preview'
}>> {
  return page.evaluate(() => (window as Window & {
    __issue189AudioTimeline?: Array<{ kind: string; id: string; contextId?: string; scope?: 'host' | 'preview' }>;
  }).__issue189AudioTimeline ?? []);
}

function assertPreviewAndInspectorAudioNeverOverlap(events: Array<{
  kind: string; id: string; contextId?: string; scope?: 'host' | 'preview'
}>): void {
  const active = { host: new Set<string>(), preview: new Set<string>() };
  for (const event of events) {
    const scope = event.scope;
    if (scope !== 'host' && scope !== 'preview') continue;
    if (event.kind === 'oscillator-started') active[scope].add(event.id);
    if (event.kind === 'oscillator-stopped') active[scope].delete(event.id);
    if (event.kind === 'closed') {
      for (const id of active[scope]) if (id.startsWith(`${event.id}-osc-`)) active[scope].delete(id);
    }
    expect(active.host.size > 0 && active.preview.size > 0, 'Inspector and Preview audio overlapped').toBe(false);
  }
}

async function installFakeAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let fakeAudioContextId = 0;
    const audioScope = window.parent === window ? 'host' : 'preview';
    const reportAudioEvent = (kind: string, id: string, contextId?: string): void => {
      window.parent.postMessage({ channel: 'guitardsl-test-audio', kind, id, contextId, scope: audioScope }, '*');
    };
    class FakeParam {
      value = 0;
      setValueAtTime(value: number, _when?: number): void { this.value = value; }
      linearRampToValueAtTime(value: number, _when?: number): void { this.value = value; }
      cancelScheduledValues(_when?: number): void {}
    }
    class FakeGain {
      gain = new FakeParam();
      connect(_destination?: unknown): void {}
      disconnect(): void {}
    }
    class FakeOscillator {
      type = 'sine';
      frequency = new FakeParam();
      onended: (() => void) | null = null;
      private readonly testId: string;
      private started = false;
      private stopped = false;
      constructor(private context: FakeAudioContext) { this.testId = context.nextOscillatorId(); }
      connect(_destination?: unknown): void {}
      disconnect(): void {}
      start(_when?: number): void {
        if (this.started || this.stopped) return;
        this.started = true;
        reportAudioEvent('oscillator-started', this.testId, this.context.id);
      }
      stop(when = 0): void {
        const finish = () => {
          if (this.started && !this.stopped) {
            this.stopped = true;
            reportAudioEvent('oscillator-stopped', this.testId, this.context.id);
          }
          this.onended?.();
        };
        const delay = Math.max(0, when - this.context.currentTime) * 1000;
        if (delay === 0) finish();
        else window.setTimeout(finish, delay);
      }
    }
    class FakeBufferSource {
      buffer: { numberOfChannels: number; length: number; sampleRate: number; duration: number; getChannelData: (index: number) => Float32Array } | null = null;
      onended: (() => void) | null = null;
      private readonly testId: string;
      private started = false;
      private stopped = false;
      private endTimer: number | undefined;
      constructor(private context: FakeAudioContext) { this.testId = context.nextOscillatorId(); }
      connect(_destination?: unknown): void {}
      disconnect(): void {}
      private finish(): void {
        if (this.endTimer !== undefined) { window.clearTimeout(this.endTimer); this.endTimer = undefined; }
        if (this.started && !this.stopped) {
          this.stopped = true;
          reportAudioEvent('oscillator-stopped', this.testId, this.context.id);
        }
        this.onended?.();
      }
      start(when = 0, offset = 0): void {
        if (this.started || this.stopped) return;
        this.started = true;
        reportAudioEvent('oscillator-started', this.testId, this.context.id);
        const dur = Math.max(0.01, (this.buffer?.duration ?? 0.05) - offset);
        const endDelay = Math.max(0, when - this.context.currentTime + dur) * 1000;
        this.endTimer = window.setTimeout(() => this.finish(), endDelay);
      }
      stop(when = 0): void {
        const delay = Math.max(0, when - this.context.currentTime) * 1000;
        if (delay === 0) this.finish();
        else {
          if (this.endTimer !== undefined) window.clearTimeout(this.endTimer);
          this.endTimer = window.setTimeout(() => this.finish(), delay);
        }
      }
    }
    class FakeAudioContext {
      private readonly testId = `${performance.timeOrigin}-${++fakeAudioContextId}`;
      private oscillatorId = 0;
      currentTime = 0;
      sampleRate = 48000;
      state: AudioContextState = 'running';
      destination = {};
      get id(): string { return this.testId; }
      nextOscillatorId(): string { return `${this.testId}-osc-${++this.oscillatorId}`; }
      constructor() {
        (window as Window & { __guitarDslFakeAudioContext?: FakeAudioContext }).__guitarDslFakeAudioContext = this;
        reportAudioEvent('created', this.testId);
      }
      createGain(): FakeGain { return new FakeGain(); }
      createOscillator(): FakeOscillator { return new FakeOscillator(this); }
      createBufferSource(): FakeBufferSource { return new FakeBufferSource(this); }
      createBuffer(channels: number, length: number, sampleRate = this.sampleRate) {
        const buffers = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length));
        return {
          numberOfChannels: buffers.length,
          length,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: (index: number) => buffers[index] ?? buffers[0]!
        };
      }
      resume(): Promise<void> { this.state = 'running'; return Promise.resolve(); }
      suspend(): Promise<void> {
        const target = window as Window & {
          __guitarDslFailAudioSuspend?: boolean;
          __guitarDslHoldAudioSuspend?: boolean;
          __guitarDslAudioSuspendPending?: boolean;
          __guitarDslAudioSuspendCalls?: number;
          __guitarDslAudioSuspendLastState?: string;
          __guitarDslAudioSuspendLastHold?: boolean;
          __guitarDslReleaseAudioSuspend?: () => void;
        };
        if (target.__guitarDslFailAudioSuspend) return Promise.reject(new Error('Test suspend failure'));
        const held = target.__guitarDslHoldAudioSuspend === true;
        target.__guitarDslAudioSuspendCalls = (target.__guitarDslAudioSuspendCalls ?? 0) + 1;
        target.__guitarDslAudioSuspendLastState = this.state;
        target.__guitarDslAudioSuspendLastHold = held;
        if (!held) {
          this.state = 'suspended';
          return Promise.resolve();
        }
        target.__guitarDslAudioSuspendPending = true;
        return new Promise(resolve => {
          target.__guitarDslReleaseAudioSuspend = () => {
            this.state = 'suspended';
            target.__guitarDslAudioSuspendPending = false;
            target.__guitarDslReleaseAudioSuspend = undefined;
            resolve();
          };
        });
      }
      close(): Promise<void> {
        this.state = 'closed';
        reportAudioEvent('closed', this.testId);
        return Promise.resolve();
      }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext });
    window.addEventListener('message', event => {
      const data = event.data as { channel?: string; currentTime?: number } | null;
      if (event.source !== window.parent || data?.channel !== 'guitardsl-test-audio-clock'
        || typeof data.currentTime !== 'number' || !Number.isFinite(data.currentTime)) return;
      const context = (window as Window & { __guitarDslFakeAudioContext?: FakeAudioContext }).__guitarDslFakeAudioContext;
      if (context && data.currentTime >= context.currentTime) context.currentTime = data.currentTime;
    });
  });
}

test('opens a local-first GuitarDSL workspace', async ({ page }) => {
  const captureIssue172 = process.env.GUITARDSL_CAPTURE_ISSUE172 === '1'
    && page.context().browser()?.browserType().name() === 'chromium';
  if (captureIssue172) await installDriveBrowserMock(page, ['account-a'], {
    appDataState: null,
    pickerSelection: { id: 'folder-account-a', name: 'GuitarDSL Songs' },
    remoteFiles: { 'drive-song': { name: 'Cloud Song.guitardsl', source: DEFAULT_CAPTURE_SOURCE, version: '1' } },
    driveFiles: [{ id: 'drive-song', name: 'Cloud Song.guitardsl', version: '1', modifiedTime: '2026-11-15T00:00:00.000Z', mimeType: 'text/plain', parents: ['folder-account-a'] }]
  });
  if (process.env.GUITARDSL_CAPTURE_ISSUE166 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    await page.setViewportSize({ width: 1600, height: 1000 });
  }
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.getByRole('main', { name: 'GuitarDSL' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'GuitarDSL source editor' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Patterns' })).toBeVisible();
  const inspectorTabs = page.locator('.shared-inspector-tabs');
  await expect(inspectorTabs.getByRole('tab')).toHaveCount(5);
  expect(await inspectorTabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'New score' })).toBeVisible();
  await expect(page.locator('#file-items').getByRole('button', { name: 'Untitled.guitardsl' })).toHaveCount(1);
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  if (process.env.GUITARDSL_CAPTURE_ISSUE166 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
    await page.getByRole('tab', { name: 'Progression' }).click();
    await expect(page.locator('#candidate-list li').first()).toBeVisible();
    const evidencePath = resolve(process.cwd(), '../docs/status/evidence/issue-166/web-spa-en-desktop.png');
    await mkdir(dirname(evidencePath), { recursive: true });
    await page.screenshot({ path: evidencePath, fullPage: false });
  }
  if (captureIssue172) {
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-172');
    await mkdir(evidenceDir, { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    const layouts: Record<string, unknown> = {};
    const capture = async (name: string): Promise<void> => {
      await page.screenshot({ path: resolve(evidenceDir, name), fullPage: false });
      layouts[name] = await page.evaluate(() => {
        const selectors = {
          header: '.topbar', accountAction: '#connect-drive', helpAction: '#help-button', settingsAction: '#settings-button',
          activityBar: '.activity-bar', explorer: '.file-list', explorerSplitter: '#explorer-splitter',
          explorerHeading: '.explorer-heading', explorerNewScore: '#new-score', explorerOptions: '#explorer-more',
          localRoot: '[data-storage-section="local"] .storage-root-row', localRootLabel: '#storage-local',
          localRootIcon: '[data-storage-section="local"] .root-icon',
          localActions: '#file-actions', localFile: '#file-items .file-item', activeLocalFile: '#file-items .file-item[aria-current="page"]',
          driveRoot: '[data-storage-section="drive"] .storage-root-row', driveRootLabel: '#storage-drive',
          driveRootIcon: '[data-storage-section="drive"] .root-icon', driveStatus: '#drive-status', driveConnect: '#drive-connect-inline',
          driveFolder: '#drive-file-items .drive-folder-row', driveActions: '#drive-file-actions', driveFile: '#drive-file-items .file-item',
          tabs: '.tabs', tabViewControls: '.view-mode-controls', viewSource: '#view-source',
          viewSplit: '#view-split', viewScore: '#view-score', source: '#source-pane', centerSplitter: '#center-splitter', score: '#score-pane',
          inspectorSplitter: '#inspector-splitter', inspector: '.inspector', inspectorOptions: '#inspector-more', problemsSplitter: '#problems-splitter',
          problems: '#problems-panel', problemsHeading: '.problems-heading', problemCounts: '#problem-counts', errorCount: '#error-count', warningCount: '#warning-count',
          problemColumns: '.problem-columns', closeProblems: '#close-problems',
          toolWindowBar: '.tool-window-bar', toolWindowInspector: '#toggle-inspector',
          toolWindowProblems: '#toggle-problems', status: '.statusbar'
        };
        const rects = Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
          const element = document.querySelector(selector);
          if (!element) return [name, null];
          const { x, y, width, height } = element.getBoundingClientRect();
          return [name, Object.fromEntries(Object.entries({ x, y, width, height }).map(([key, value]) => [key, Math.round(value * 100) / 100]))];
        }));
        const problemsColumns = Array.from(document.querySelector('.problem-row')?.children ?? []).map(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { className: (element as HTMLElement).className, x, y, width, height };
        });
        const problemHeadings = Array.from(document.querySelector('#problem-columns')?.children ?? []).map(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { label: element.textContent, x, y, width, height };
        });
        const topActions = ['#save-document', '#download-pdf', '#connect-drive', '#help-button', '#settings-button'].map(selector => {
          const element = document.querySelector(selector)!;
          const { x, y, width, height } = element.getBoundingClientRect();
          return { id: element.id, x, y, width, height };
        });
        const fileEntries = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).map(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const icon = element.querySelector<SVGSVGElement>('.web-icon');
          const iconRect = icon?.getBoundingClientRect();
          return { name: element.textContent?.trim(), x, y, width, height,
            icon: iconRect ? { x: iconRect.x, y: iconRect.y, width: iconRect.width, height: iconRect.height } : null,
            symbol: element.querySelector('use')?.getAttribute('href'), selected: element.getAttribute('aria-current') === 'page' };
        });
        const symbols = Object.fromEntries(['[data-storage-section="local"] .root-icon use', '[data-storage-section="drive"] .root-icon use', '#new-score use', '#explorer-more use',
          '#inspector-more use', '#close-problems use', '.problem-severity .web-icon use'].map(selector => [selector,
          Array.from(document.querySelectorAll(selector)).map(element => element.getAttribute('href'))]));
        const splitters = Array.from(document.querySelectorAll<HTMLElement>('[role="separator"]')).map(element => ({
          name: element.getAttribute('aria-label'), orientation: element.getAttribute('aria-orientation'),
          min: element.getAttribute('aria-valuemin'), max: element.getAttribute('aria-valuemax'), now: element.getAttribute('aria-valuenow')
        }));
        const modes = Array.from(document.querySelectorAll<HTMLButtonElement>('.view-mode-button')).map(button => ({
          label: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed')
        }));
        const headerControlStyles = Object.fromEntries(Array.from(document.querySelectorAll<HTMLButtonElement>('.top-actions .quiet-button')).map(button => {
          const style = getComputedStyle(button);
          return [button.id, { backgroundColor: style.backgroundColor, borderWidth: style.borderWidth }];
        }));
        const menu = document.querySelector<HTMLElement>('#context-menu:not([hidden]), #settings-menu:not([hidden]), #panel-menu:not([hidden]), #file-menu:not([hidden]), #edit-menu:not([hidden]), #view-menu:not([hidden])');
        const menuItems = menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).map(button => ({
          label: button.textContent, disabled: button.disabled,
          rect: (() => { const { x, y, width, height } = button.getBoundingClientRect(); return { x, y, width, height }; })()
        })) : [];
        return { viewport: { width: innerWidth, height: innerHeight }, rects, problemsColumns, problemHeadings, symbols, topActions,
          headerControlStyles, topbarPaddingRight: getComputedStyle(document.querySelector('.topbar')!).paddingRight,
          brandMarkFilter: getComputedStyle(document.querySelector('.brand-mark')!).filter,
          localFileEntries: fileEntries('#file-items .file-item'), driveFileEntries: fileEntries('#drive-file-items .file-item'),
          splitters, modes, menu: menu ? (() => { const { x, y, width, height } = menu.getBoundingClientRect(); return { x, y, width, height }; })() : null,
          menuItems,
          horizontalOverflow: document.documentElement.scrollWidth > innerWidth };
      });
    };
    const chooseSetting = async (locale: 'en' | 'ja', item: string): Promise<void> => {
      await page.getByRole('button', { name: locale === 'ja' ? '設定' : 'Settings', exact: true }).click();
      await page.getByRole('menuitemradio', { name: item }).click();
    };
    for (const locale of ['en', 'ja'] as const) {
      if (locale === 'ja') await chooseSetting('en', 'Language: 日本語');
      for (const theme of ['light', 'dark'] as const) {
        const setting = locale === 'ja' ? `テーマ: ${theme === 'light' ? 'ライト' : 'ダーク'}` : `Theme: ${theme === 'light' ? 'Light' : 'Dark'}`;
        await chooseSetting(locale, setting);
        await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', theme);
        const normalStyles = await page.locator('.top-actions .quiet-button').evaluateAll(buttons => buttons.map(button => {
          const style = getComputedStyle(button);
          return { backgroundColor: style.backgroundColor, borderWidth: style.borderWidth };
        }));
        expect(normalStyles.length).toBeGreaterThan(0);
        expect(normalStyles.every(style => style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.borderWidth === '0px')).toBe(true);
        expect(await page.locator('.topbar').evaluate(element => getComputedStyle(element).paddingRight)).toBe('12px');
        expect(await page.locator('.brand-mark').evaluate(element => getComputedStyle(element).filter))
          .toBe(theme === 'dark' ? 'brightness(0) invert(1)' : 'none');
        await capture(`desktop-1600x900-${locale}-${theme}.png`);
        const settings = page.locator('#settings-button');
        await settings.hover();
        await expect.poll(() => settings.evaluate(element => getComputedStyle(element).backgroundColor))
          .toBe(theme === 'dark' ? 'rgb(48, 54, 65)' : 'rgb(239, 241, 245)');
        await capture(`header-hover-${locale}-${theme}.png`);
        await settings.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(settings).toBeFocused();
        await expect.poll(() => settings.evaluate(element => getComputedStyle(element).backgroundColor))
          .toBe(theme === 'dark' ? 'rgb(48, 54, 65)' : 'rgb(239, 241, 245)');
        await capture(`header-focus-${locale}-${theme}.png`);
        await page.mouse.move(8, 880);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await capture('desktop-1280x800-ja-dark.png');
    await page.setViewportSize({ width: 1600, height: 900 });
    const namePrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Reference.guitardsl'));
    await page.locator('#new-score').click();
    await namePrompt;
    await expect(page.locator('#file-items .file-item')).toHaveCount(2);
    const editor = page.getByRole('textbox', { name: 'GuitarDSL ソースエディター' });
    await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
    await page.keyboard.press('Escape');
    await expect(page.locator('#diagnostics .problem-row').first()).toBeVisible();
    await page.locator('#connect-drive').click();
    await page.getByRole('menuitem', { name: 'Google Drive に接続', exact: true }).click();
    const folderPrompt = page.getByRole('dialog');
    await expect(folderPrompt).toBeVisible();
    await capture('drive-first-connect-ja.png');
    await folderPrompt.getByRole('button', { name: 'ライブラリを作成' }).click();
    await expect(page.locator('#drive-status')).toBeVisible();
    await page.locator('#storage-drive').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '新しい楽譜' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Google Driveで開く' })).toBeVisible();
    await expect(page.locator('#storage-drive')).toHaveText('ライブラリ');
    await expect(page.locator('#drive-file-items .file-item')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.locator('#app-message').evaluate(element => { (element as HTMLElement).hidden = true; });
    await expect(page.locator('#file-items .file-item[aria-current="page"]')).toHaveText('Reference.guitardsl');
    await expect(page.getByRole('tab', { name: 'パターン' })).toHaveAttribute('aria-selected', 'true');
    await capture('reference-state-1600x900-ja-dark.png');

    await page.setViewportSize({ width: 1280, height: 800 });

    await page.locator('#menu-file-trigger').click();
    await expect(page.locator('#file-menu')).toBeVisible();
    await capture('menu-file-ja.png');
    await page.keyboard.press('Escape');
    await page.locator('#menu-edit-trigger').click();
    await expect(page.locator('#edit-menu')).toBeVisible();
    await capture('menu-edit-ja.png');
    await page.keyboard.press('Escape');
    await page.locator('#menu-view-trigger').click();
    await expect(page.locator('#view-menu')).toBeVisible();
    await capture('menu-view-ja.png');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: '設定', exact: true }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await capture('menu-settings-ja.png');
    await page.keyboard.press('Escape');

    await page.locator('#explorer-more').click();
    await expect(page.locator('#panel-menu').getByRole('menuitem')).toHaveText(['ファイルを読み込む', 'Explorer を閉じる', 'Explorer の幅を初期値へ戻す（220px）']);
    await capture('menu-explorer-options-ja.png');
    await page.keyboard.press('Escape');
    await page.locator('#inspector-more').click();
    await expect(page.locator('#panel-menu').getByRole('menuitem')).toHaveText(['Inspector を閉じる', '幅を初期値へ戻す']);
    await capture('menu-inspector-options-ja.png');
    await page.keyboard.press('Escape');

    await page.locator('#storage-local').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '新しい楽譜' })).toBeVisible();
    await capture('menu-local-root-ja.png');
    await page.keyboard.press('Escape');

    await page.locator('#storage-drive').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '保存先フォルダーを選択…' })).toBeVisible();
    await capture('menu-drive-root-ja.png');
    await page.keyboard.press('Escape');

    const file = page.locator('#file-items .file-item').first();
    await expect(file).toBeVisible();
    await file.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await capture('menu-explorer-ja.png');
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'このタブを開く' })).toBeVisible();
    await capture('menu-tab-ja.png');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();

    const editorName = 'GuitarDSL ソースエディター';
    await page.getByRole('textbox', { name: editorName }).fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
    const problem = page.locator('#diagnostics .problem-row').first();
    await expect(problem).toBeVisible();
    await capture('problems-ja.png');
    await problem.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await capture('menu-problems-ja.png');
    await page.keyboard.press('Escape');

    const score = page.frameLocator('#score-frame').locator('.spread-sheet svg').first();
    await score.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'PDF をダウンロード' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'ソース位置へ移動' })).toBeDisabled();
    await capture('menu-preview-ja.png');
    await page.keyboard.press('Escape');

    await page.getByRole('textbox', { name: editorName }).fill('title: Preview context\n\n[Verse]\nC | G | Am | F |\n');
    await expect.poll(async () => {
      const revision = await page.evaluate(() => (window as Window & {
        __guitarDslReadTabs?: () => Array<{ revision: number }>;
      }).__guitarDslReadTabs?.()[0]?.revision);
      return await page.frameLocator('#score-frame').locator('body').getAttribute('data-preview-document-version') === String(revision);
    }).toBe(true);
    await page.frameLocator('#score-frame').locator('#preview-mode-select').selectOption('edit');
    const bound = page.frameLocator('#score-frame').locator('.spread-sheet [data-visual-binding]').first();
    await expect(bound).toBeVisible();
    await bound.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'ソース位置へ移動' })).toBeEnabled();
    await capture('menu-preview-binding-ja.png');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'ソース表示' }).click();
    await capture('source-only-ja-dark.png');
    await page.getByRole('button', { name: '譜面表示' }).click();
    await capture('score-only-ja-dark.png');
    await writeFile(resolve(evidenceDir, 'layout-domrect.json'), `${JSON.stringify(layouts, null, 2)}\n`, 'utf8');
  }
});

test('uses CodeMirror for source editing and GuitarDSL syntax highlighting', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: Song\n\n[Verse]\nC | G | Am | F | # comment\n';
  await editor.fill(source);

  const layer = page.locator('.cm-content');
  await expect(layer.locator('.gds-key')).toHaveText('title');
  await expect(layer.locator('.gds-section')).toHaveText('[Verse]');
  await expect(layer.locator('.gds-chord')).toHaveText(['C', 'G', 'Am', 'F']);
  await expect.poll(() => layer.locator('.gds-comment').allTextContents().then(parts => parts.join(''))).toBe('# comment');
  await expectEditorSource(page, source);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Theme: Light' }).click();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'light');
  const lightChordColor = await layer.locator('.gds-chord').first().evaluate(element => getComputedStyle(element).color);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Theme: Dark' }).click();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark');
  const darkChordColor = await layer.locator('.gds-chord').first().evaluate(element => getComputedStyle(element).color);
  expect(darkChordColor).not.toBe(lightChordColor);
  await editor.fill(Array.from({ length: 80 }, (_, index) => `[Verse${index}]\nC | G |\n`).join(''));
  await page.locator('.cm-scroller').evaluate(element => { element.scrollTop = 200; });
  await expect.poll(() => page.locator('.cm-scroller').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
});

test('resolves system theme and keeps Problems and document tabs readable', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const shell = page.locator('.app-shell');
  const problems = page.locator('#problems-panel');
  const activeTab = page.getByRole('tab', { name: 'Untitled.guitardsl' });

  await expect(shell).toHaveAttribute('data-theme', 'dark');
  await expect(activeTab).toBeVisible();
  expect(await problems.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(34, 37, 44)');
  expect(await activeTab.evaluate(element => getComputedStyle(element).color)).toBe('rgb(228, 231, 238)');

  const chooseTheme = async (label: string): Promise<void> => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('menuitemradio', { name: label }).click();
  };

  await chooseTheme('Theme: Light');
  await expect(shell).toHaveAttribute('data-theme', 'light');
  expect(await problems.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)');
  expect(await activeTab.evaluate(element => getComputedStyle(element).color)).toBe('rgb(37, 42, 51)');

  await chooseTheme('Theme: System');
  await expect(shell).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(shell).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(shell).toHaveAttribute('data-theme', 'dark');

  await chooseTheme('Theme: Dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(shell).toHaveAttribute('data-theme', 'dark');

  await page.emulateMedia({ colorScheme: 'dark' });
  await chooseTheme('Theme: System');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(shell).toHaveAttribute('data-theme', 'dark');
  if (process.env.GUITARDSL_CAPTURE_ISSUE172 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    await page.setViewportSize({ width: 1600, height: 900 });
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-172');
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, 'system-theme-dark-1600x900-ja.png'), fullPage: false });
  }
});

test('Header and Problems render the latest Controller view through the workspace store', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#drive-state-label')).toHaveText('Not connected');
  await expect(page.locator('#status-problems')).toHaveText('Errors 0 / Warnings 0');

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  const errors = page.locator('#error-count');
  const warnings = page.locator('#warning-count');
  await expect(errors).not.toHaveText('0');
  await expect(page.locator('#diagnostics .problem-row').first()).toBeVisible();
  await expect(page.locator('.problem-severity[data-severity="error"]').first()).toHaveText('error');
  await expect.poll(() => page.locator('#status-problems').textContent()).toMatch(/^Errors \d+ \/ Warnings \d+$/u);

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('#drive-state-label')).toHaveText('未接続');
  await expect(page.locator('#problems-title')).toHaveText('問題');
  await expect(page.locator('.problem-severity[data-severity="error"]').first()).toHaveText('error');
  await expect(page.locator('#status-problems')).toHaveText(`エラー ${await errors.textContent()} / 警告 ${await warnings.textContent()}`);

  await page.locator('#close-problems').click();
  await expect(page.locator('#problems-panel')).toBeHidden();
  await page.locator('#toggle-problems').click();
  await expect(page.locator('#problems-panel')).toBeVisible();
});

test('renders info diagnostics from a workspace snapshot with accessible severity in English and Japanese', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');

  await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/stores/workspaceStore.ts');
    const store = useWorkspaceStore();
    store.detach();
  });
  const installSeveritySnapshot = (locale: 'en' | 'ja') => page.evaluate(async (targetLocale: 'en' | 'ja') => {
    const { useWorkspaceStore } = await import('/src/stores/workspaceStore.ts');
    const store = useWorkspaceStore();
    const current = store.view;
    if (!current) throw new Error('The workspace snapshot is unavailable.');
    store.view = {
      ...current,
      locale: targetLocale,
      diagnostics: [
        { severity: 'error', message: 'Error snapshot diagnostic', file: 'snapshot.guitardsl', line: 1, column: 1, from: 0, to: 1 },
        { severity: 'warning', message: 'Warning snapshot diagnostic', file: 'snapshot.guitardsl', line: 2, column: 1, from: 2, to: 3 },
        { severity: 'info', message: 'Informational snapshot diagnostic', file: 'snapshot.guitardsl', line: 3, column: 1, from: 4, to: 5 }
      ]
    };
  }, locale);
  const assertSeverityRows = async (locale: 'en' | 'ja') => {
    await expect(page.locator('#diagnostics .problem-severity')).toHaveText(['error', 'warning', 'info']);
    const infoRow = page.getByRole('listitem').filter({
      has: page.locator('.problem-severity[data-severity="info"]')
    });
    await expect(infoRow).toHaveAttribute('role', 'listitem');
    await expect(infoRow.getByRole('button', { name: 'Informational snapshot diagnostic' })).toBeVisible();
    await expect(page.locator('#diagnostics')).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
  };

  await installSeveritySnapshot('en');
  await assertSeverityRows('en');
  await installSeveritySnapshot('ja');
  await assertSeverityRows('ja');
});

test('projects Controller locale into Vue I18n without disturbing source or undo history', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const captureScreenshots = process.env.GUITARDSL_CAPTURE_ISSUE181 === '1'
    && page.context().browser()?.browserType().name() === 'chromium';
  const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-181');
  const capture = async (name: string): Promise<void> => {
    if (!captureScreenshots) return;
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, name), fullPage: false });
  };

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const initialSource = await readEditorSource(page);
  const source = 'title: Locale test\n\n[Verse]\nC | G |\n';
  await editor.fill(source);
  await expectEditorSource(page, source);
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
  await capture('vue-i18n-en-1600x900.png');

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('#menu-file-trigger')).toHaveText('ファイル');
  await expect(page.locator('#save-document')).toHaveAttribute('aria-label', '保存');
  await expect(page.locator('#explorer-more')).toHaveAttribute('aria-label', 'エクスプローラーのオプション');
  await expect(page.locator('#problems-title')).toHaveText('問題');
  await expect(page.locator('#inspector-heading')).toHaveText('インスペクタ');
  await expect(page.locator('#toggle-inspector')).toHaveAttribute('title', 'Inspector の表示切替');
  await expect(page.locator('#status-cursor')).toHaveText(/^行 \d+, 列 \d+$/u);
  await capture('vue-i18n-ja-1600x900.png');
  await expectEditorSource(page, source);

  await page.locator('.cm-content').press('ControlOrMeta+z');
  await expectEditorSource(page, initialSource);

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#menu-file-trigger')).toHaveText('File');

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getValue<{ locale?: string }>('settings', 'web-preferences'))?.locale;
  })).toBe('ja');
  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('#menu-file-trigger')).toHaveText('ファイル');
});

test('preserves source, revision, selection, and undo in two tabs through locale changes', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  const readTabs = () => page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number }>;
  }).__guitarDslReadTabs?.() ?? []);
  const replaceSource = async (source: string) => {
    const changed = await page.evaluate(value => (window as Window & {
      __guitarDslReplaceSource?: (next: string) => boolean;
    }).__guitarDslReplaceSource?.(value) ?? false, source);
    expect(changed).toBe(true);
    await expectEditorSource(page, source);
  };
  const readSelection = () => page.evaluate(() => (window as Window & {
    __guitarDslReadSelection?: () => { from: number; to: number; head: number };
  }).__guitarDslReadSelection?.());
  const runUndo = () => page.evaluate(() => (window as Window & {
    __guitarDslUndo?: () => boolean;
  }).__guitarDslUndo?.() ?? false);
  const runRedo = () => page.evaluate(() => (window as Window & {
    __guitarDslRedo?: () => boolean;
  }).__guitarDslRedo?.() ?? false);
  const selectOneCharacter = async (offset: number) => {
    await page.evaluate(position => (window as Window & {
      __guitarDslSetCursor?: (cursor: number) => void;
    }).__guitarDslSetCursor?.(position), offset);
    await page.keyboard.press('Shift+ArrowRight');
    return readSelection();
  };
  const setLocale = async (locale: 'en' | 'ja') => {
    await page.locator('#settings-button').click();
    await page.getByRole('menuitemradio', {
      name: locale === 'ja' ? 'Language: 日本語' : 'Language: English'
    }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
  };

  const initialTabs = await readTabs();
  const firstKey = initialTabs[0]?.key;
  expect(firstKey).toBeTruthy();
  const firstBase = 'title: First base\n\n[Verse]\nC | G |\n';
  const firstEdited = 'title: First edited\n\n[Verse]\nC | G |\n';
  await replaceSource(firstBase);
  await page.waitForTimeout(600);
  await replaceSource(firstEdited);
  const firstSelection = await selectOneCharacter(firstEdited.indexOf('First'));
  expect(firstSelection?.to).toBeGreaterThan(firstSelection?.from ?? Number.MAX_SAFE_INTEGER);
  const firstState = (await readTabs()).find(tab => tab.key === firstKey);
  expect(firstState).toMatchObject({ source: firstEdited, revision: (initialTabs[0]?.revision ?? 0) + 2 });

  const createSecond = page.waitForEvent('dialog').then(dialog => dialog.accept('Second.guitardsl'));
  await page.locator('#new-score').click();
  await createSecond;
  const secondTab = page.getByRole('tab', { name: 'Second.guitardsl' });
  await expect(secondTab).toHaveAttribute('aria-selected', 'true');
  const secondKey = (await readTabs()).find(tab => tab.key !== firstKey)?.key;
  expect(secondKey).toBeTruthy();

  const secondBase = 'title: Second base\n\n[Chorus]\nF | C |\n';
  const secondEdited = 'title: Second edited\n\n[Chorus]\nF | C |\n';
  await replaceSource(secondBase);
  await page.waitForTimeout(600);
  await replaceSource(secondEdited);
  const secondSelection = await selectOneCharacter(secondEdited.indexOf('Second') + 1);
  expect(secondSelection?.to).toBeGreaterThan(secondSelection?.from ?? Number.MAX_SAFE_INTEGER);
  const secondState = (await readTabs()).find(tab => tab.key === secondKey);
  expect(secondState?.source).toBe(secondEdited);

  await page.evaluate(() => {
    const editor = document.querySelector('.editor-surface .cm-editor');
    if (!editor) throw new Error('The CodeMirror EditorView is unavailable.');
    (window as Window & { __issue181EditorRoot?: Element }).__issue181EditorRoot = editor;
  });
  const assertEditorViewRetained = async () => {
    expect(await page.evaluate(() => {
      const target = window as Window & { __issue181EditorRoot?: Element };
      return target.__issue181EditorRoot === document.querySelector('.editor-surface .cm-editor');
    })).toBe(true);
  };
  const assertTabStatesRetained = async () => {
    const currentTabs = await readTabs();
    expect(currentTabs.find(tab => tab.key === firstKey)).toMatchObject({
      source: firstEdited, revision: firstState!.revision
    });
    expect(currentTabs.find(tab => tab.key === secondKey)).toMatchObject({
      source: secondEdited, revision: secondState!.revision
    });
  };

  await setLocale('ja');
  await assertEditorViewRetained();
  await assertTabStatesRetained();
  expect(await readSelection()).toEqual(secondSelection);
  await setLocale('en');
  await assertEditorViewRetained();
  await assertTabStatesRetained();
  expect(await readSelection()).toEqual(secondSelection);

  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl' });
  await firstTab.click();
  await expectEditorSource(page, firstEdited);
  expect(await readSelection()).toEqual(firstSelection);
  await secondTab.click();
  await expectEditorSource(page, secondEdited);
  expect(await readSelection()).toEqual(secondSelection);

  expect(await runUndo()).toBe(true);
  await expectEditorSource(page, secondBase);
  await expect.poll(async () => (await readTabs()).find(tab => tab.key === secondKey)?.source).toBe(secondBase);
  expect((await readTabs()).find(tab => tab.key === firstKey)?.source).toBe(firstEdited);
  expect(await runRedo()).toBe(true);
  await expectEditorSource(page, secondEdited);

  await firstTab.click();
  await expectEditorSource(page, firstEdited);
  expect(await runUndo()).toBe(true);
  await expectEditorSource(page, firstBase);
  await expect.poll(async () => (await readTabs()).find(tab => tab.key === firstKey)?.source).toBe(firstBase);
  expect((await readTabs()).find(tab => tab.key === secondKey)?.source).toBe(secondEdited);
  expect(await runRedo()).toBe(true);
  await expectEditorSource(page, firstEdited);
});

test('uses the browser language by default and a saved locale after reload', async ({ page }) => {
  await page.goto('/');
  const appUrl = page.url();
  const browser = page.context().browser();
  if (!browser) throw new Error('The browser fixture is unavailable.');
  const context = await browser.newContext({ locale: 'ja-JP' });
  try {
    const localizedPage = await context.newPage();
    await localizedPage.goto(appUrl);
    await expect(localizedPage.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
    await expect(localizedPage.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(localizedPage.locator('#menu-file-trigger')).toHaveText('ファイル');

    await localizedPage.locator('#settings-button').click();
    await localizedPage.getByRole('menuitemradio', { name: 'Language: English' }).click();
    await expect(localizedPage.locator('html')).toHaveAttribute('lang', 'en');
    await expect.poll(() => localizedPage.evaluate(async () => {
      const { indexedDb } = await import('/src/storage/indexedDb.ts');
      return (await indexedDb.getValue<{ locale?: string }>('settings', 'web-preferences'))?.locale;
    })).toBe('en');
    await localizedPage.reload();
    await expect(localizedPage.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
    await expect(localizedPage.locator('html')).toHaveAttribute('lang', 'en');
    await expect(localizedPage.locator('#menu-file-trigger')).toHaveText('File');
  } finally {
    await context.close();
  }
});

test('Issue #178 workspace polish: panels, splitters, menus, Explorer localization, notices, and cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  const captureScreenshots = process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
    && page.context().browser()?.browserType().name() === 'chromium';
  const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';
  const capture = async (name: string): Promise<void> => {
    if (!captureScreenshots) return;
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, name), fullPage: false });
  };

  await expect(page.locator('#account-button')).toHaveCount(0);
  await expect(page.locator('#account-menu')).toHaveCount(0);
  await expect(page.locator('.grid-splitter')).toHaveCount(4);
  await expect(page.locator('#problems-panel')).toBeVisible();
  await expect(page.locator('#problems-splitter')).toBeVisible();
  await expect(page.locator('#tool-window-count')).toBeHidden();
  expect(await page.locator('#problems-panel').evaluate(element => getComputedStyle(element).borderTopWidth)).toBe('0px');
  expect(await page.locator('#activity-explorer').evaluate(element => getComputedStyle(element).boxShadow)).toBe('none');
  expect(await page.locator('#file-items .file-item[aria-current="page"]').evaluate(element => getComputedStyle(element).boxShadow)).toBe('none');
  expect(await page.locator('#toggle-problems').getAttribute('aria-expanded')).toBe('true');
  expect(await page.locator('#toggle-problems').evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  expect(await page.locator('#toggle-inspector').getAttribute('aria-pressed')).toBe('true');
  expect(await page.locator('#toggle-inspector').evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await capture('problems-open-zero-light.png');

  const center = page.locator('#center-splitter');
  const centerBefore = await center.getAttribute('aria-valuenow');
  const centerBox = await center.boundingBox();
  expect(centerBox).not.toBeNull();
  await page.mouse.move(centerBox!.x + centerBox!.width / 2, centerBox!.y + 48);
  await page.mouse.down();
  await page.mouse.move(centerBox!.x + centerBox!.width / 2 + 88, centerBox!.y + 48, { steps: 6 });
  await page.mouse.up();
  await expect(center).not.toHaveAttribute('aria-valuenow', centerBefore ?? '40');
  const centerAfter = await center.getAttribute('aria-valuenow');
  const sourceWidth = await page.locator('#source-pane').evaluate(element => element.getBoundingClientRect().width);
  const scoreWidth = await page.locator('#score-pane').evaluate(element => element.getBoundingClientRect().width);
  expect(sourceWidth).toBeGreaterThan(0);
  expect(scoreWidth).toBeGreaterThan(0);
  await page.waitForTimeout(350);
  await capture('center-splitter-dragged-light.png');
  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#center-splitter')).toHaveAttribute('aria-valuenow', centerAfter ?? '40');

  await page.locator('#close-problems').click();
  await expect(page.locator('#problems-panel')).toBeHidden();
  await expect(page.locator('#problems-splitter')).toBeHidden();
  await expect(page.locator('#toggle-problems')).toHaveAttribute('aria-expanded', 'false');
  await capture('problems-closed-light.png');

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  await expect(page.locator('#tool-window-count')).toBeVisible();
  const errorTotal = Number(await page.locator('#error-count').textContent());
  const warningTotal = Number(await page.locator('#warning-count').textContent());
  await expect(page.locator('#tool-window-count')).toHaveText(String(errorTotal + warningTotal));
  await page.locator('#toggle-problems').click();
  await expect(page.locator('#problems-panel')).toBeVisible();
  await capture('problems-open-positive-light.png');

  expect(await page.locator('.main-menu-bar').evaluate(element => getComputedStyle(element).columnGap)).toBe('4px');
  await page.locator('#menu-view-trigger').focus();
  await page.keyboard.press('ArrowDown');
  const viewMenu = page.locator('#view-menu');
  await expect(viewMenu).toBeVisible();
  await viewMenu.locator('button').first().hover();
  const menuRows = await viewMenu.locator('button').evaluateAll(buttons => buttons.map(button => ({
    height: button.getBoundingClientRect().height,
    highlighted: getComputedStyle(button).backgroundColor === 'rgb(238, 240, 255)',
    checked: button.getAttribute('aria-checked') === 'true'
  })));
  expect(menuRows.every(row => row.height === 32)).toBe(true);
  expect(menuRows.filter(row => row.highlighted)).toHaveLength(1);
  expect(menuRows.some(row => row.checked && row.highlighted)).toBe(false);
  await page.keyboard.press('Escape');

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Theme: Dark' }).click();
  await page.locator('#menu-file-trigger').click();
  const fileMenu = page.locator('#file-menu');
  await expect(fileMenu).toBeVisible();
  await expect(fileMenu.locator('button').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const saveItem = fileMenu.getByRole('menuitem', { name: /Save/u });
  await expect(saveItem).toBeFocused();
  expect(await saveItem.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(238, 240, 255)');
  expect(await saveItem.evaluate(element => getComputedStyle(element).color)).toBe('rgb(32, 36, 43)');
  expect(await saveItem.locator('kbd').evaluate(element => getComputedStyle(element).color)).toBe('rgb(77, 86, 100)');
  await capture('dark-menu-focused.png');
  await page.keyboard.press('Escape');

  const selectedFile = page.locator('#file-items .file-item[aria-current="page"]');
  await selectedFile.click({ button: 'right' });
  const contextMenu = page.locator('#context-menu');
  await expect(contextMenu).toBeVisible();
  await capture('context-menu-file.png');
  await page.keyboard.press('Escape');
  await selectedFile.focus();
  await page.keyboard.press('Shift+F10');
  await expect(contextMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(selectedFile).toBeFocused();

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('#files-heading')).toHaveText('エクスプローラー');
  await expect(page.locator('#activity-explorer')).toHaveAttribute('aria-label', 'エクスプローラーの表示切替');
  await page.locator('#explorer-more').click();
  await expect(page.locator('#panel-menu')).toHaveAttribute('aria-label', 'エクスプローラーのオプション');
  await page.keyboard.press('Escape');
  await capture('explorer-japanese.png');

  const filesBeforeCancel = await page.locator('#file-items .file-item').count();
  const tabsBeforeCancel = await page.locator('.tabs [role="tab"]').count();
  const cancelPrompt = page.waitForEvent('dialog').then(dialog => dialog.dismiss());
  await page.locator('#new-score').click();
  await cancelPrompt;
  await expect(page.locator('#file-items .file-item')).toHaveCount(filesBeforeCancel);
  await expect(page.locator('.tabs [role="tab"]')).toHaveCount(tabsBeforeCancel);
  await expect(page.locator('#app-message')).toHaveCount(0);

  const createPrompt = page.waitForEvent('dialog').then(dialog => {
    expect(dialog.message()).toBe('ファイル名（拡張子なし）');
    expect(dialog.defaultValue()).toBe('Untitled');
    return dialog.accept('Issue 178 demo');
  });
  await page.locator('#new-score').click();
  await createPrompt;
  await expect(page.getByRole('tab', { name: 'Issue 178 demo.guitardsl' })).toBeVisible();
  const snackbar = page.locator('#app-message');
  await expect(snackbar).toHaveText('ローカル楽譜を作成しました。');
  await expect(snackbar).toHaveAttribute('role', 'status');
  expect(await snackbar.evaluate(element => getComputedStyle(element).position)).toBe('fixed');
  expect(await snackbar.locator('button').count()).toBe(0);
  await capture('snackbar-ja.png');
  await page.waitForTimeout(2_000);
  const replacementPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Issue 178 replacement.gdsl'));
  await page.locator('#new-score').click();
  await replacementPrompt;
  await expect(page.getByRole('tab', { name: 'Issue 178 replacement.guitardsl' })).toBeVisible();
  await expect(page.locator('#file-items')).toContainText('Issue 178 replacement.guitardsl');
  await expect(page.locator('#file-items')).not.toContainText('Issue 178 replacement.gdsl');
  await expect(snackbar).toHaveText('ローカル楽譜を作成しました。');
  await page.waitForTimeout(2_000);
  await expect(snackbar).toBeVisible();
  await expect(snackbar).toHaveCount(0, { timeout: 3_000 });
});

test('center splitter hover matches the other splitters and the dark view separator is gray', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  const captureScreenshots = process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
    && page.context().browser()?.browserType().name() === 'chromium';
  const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';

  for (const theme of ['Light', 'Dark'] as const) {
    await page.locator('#settings-button').click();
    await page.getByRole('menuitemradio', { name: `Theme: ${theme}` }).click();
    const center = page.locator('#center-splitter');
    const explorer = page.locator('#explorer-splitter');
    await center.hover();
    const centerStyle = await center.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, outline: style.outline, outlineOffset: style.outlineOffset };
    });
    if (captureScreenshots) {
      await mkdir(evidenceDir, { recursive: true });
      await page.screenshot({ path: resolve(evidenceDir, `center-splitter-hover-${theme.toLowerCase()}.png`) });
    }
    await explorer.hover();
    const explorerStyle = await explorer.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, outline: style.outline, outlineOffset: style.outlineOffset };
    });
    expect(centerStyle).toEqual(explorerStyle);
    if (theme === 'Dark') {
      const separator = await page.locator('.view-mode-controls').evaluate(element => getComputedStyle(element).borderLeftColor);
      expect(separator).toBe('rgb(66, 70, 82)');
      if (captureScreenshots) {
        await page.locator('#center-splitter').hover();
        await page.screenshot({ path: resolve(evidenceDir, 'view-controls-divider-dark.png') });
      }
    }
  }
});

test('an empty editor workspace shows only its theme background and restores the selected mode', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await page.locator('#view-score').click();
  await expect(page.locator('#view-score')).toHaveAttribute('aria-pressed', 'true');
  for (const theme of ['Light', 'Dark'] as const) {
    await page.locator('#settings-button').click();
    await page.getByRole('menuitemradio', { name: `Theme: ${theme}` }).click();
    if (theme === 'Light') {
      await page.getByRole('button', { name: 'Close Untitled.guitardsl' }).click();
    }
    await expect(page.locator('.tabs')).toBeVisible();
    await expect(page.locator('.tabs').locator('*')).toHaveCount(0);
    await expect(page.locator('.tabs')).toHaveText('');
    const bottomBorderWidth = await page.locator('.tabs').evaluate(element => getComputedStyle(element).borderBottomWidth);
    expect(bottomBorderWidth).toBe('0px');
    const background = await page.locator('.tabs').evaluate(element => getComputedStyle(element).backgroundColor);
    expect(background).toBe('rgba(0, 0, 0, 0)');
    const workspaceBackground = await page.locator('.app-shell').evaluate(element => getComputedStyle(element).backgroundColor);
    expect(workspaceBackground).toBe(theme === 'Light' ? 'rgb(247, 248, 250)' : 'rgb(31, 34, 40)');
    await expect(page.locator('.split-view')).toBeHidden();
    await expect(page.locator('#source-pane')).toBeHidden();
    await expect(page.locator('#score-pane')).toBeHidden();
    if (process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
      && page.context().browser()?.browserType().name() === 'chromium') {
      const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';
      await mkdir(evidenceDir, { recursive: true });
      await page.screenshot({ path: resolve(evidenceDir, `empty-workspace-${theme.toLowerCase()}.png`) });
    }
  }

  await page.locator('#file-items .file-item').click();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.locator('#view-score')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#source-pane')).toBeHidden();
  await expect(page.locator('#score-pane')).toBeVisible();
  await expect(page.locator('#inspector-heading')).toHaveText('Inspector');
  await expect(page.locator('.inspector')).toHaveAttribute('aria-label', 'Inspector');
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('#inspector-heading')).toHaveText('インスペクタ');
  await expect(page.locator('.inspector')).toHaveAttribute('aria-label', 'インスペクタ');
  if (process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, 'inspector-title-japanese.png') });
  }
});

test('Google Drive menu owns the connected account identity and disconnect action', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await installDriveBrowserMock(page, ['ui18-account']);
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#account-button')).toHaveCount(0);
  await expect(page.locator('#account-menu')).toHaveCount(0);

  const driveButton = page.locator('#connect-drive');
  const driveMenu = page.locator('#drive-menu');
  await driveButton.click();
  await expect(driveMenu).toBeVisible();
  await expect(driveMenu.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(driveButton).toBeFocused();

  await driveButton.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await expect(driveButton).toHaveAttribute('data-state', 'connected');
  await driveButton.click();
  const accountItem = driveMenu.getByRole('menuitem', { name: 'Connected as ui18-account@example.test', exact: true });
  await expect(accountItem).toBeVisible();
  await expect(accountItem).toBeDisabled();
  await expect(driveMenu.getByRole('separator')).toHaveCount(1);
  await expect(driveMenu.getByRole('menuitem', { name: 'Disconnect', exact: true })).toBeEnabled();

  if (process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, 'drive-menu-account.png'), fullPage: false });
  }

  await page.keyboard.press('Escape');
  await expect(driveButton).toBeFocused();
  await performAccountAction(page);
  await expect(driveButton).toHaveAttribute('data-state', 'disconnected');
  await driveButton.click();
  await expect(driveMenu.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true })).toBeVisible();
  await expect(driveMenu.getByRole('menuitem', { name: /Connected as/u })).toHaveCount(0);
  await expect(driveMenu.getByRole('menuitem', { name: 'Disconnect', exact: true })).toHaveCount(0);
});

test('supports line numbers, search and replace, deterministic completion, and compiler lint', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'let riff = e4/8 g a g\n\ntitle: Song\n\n[Verse]\nC | G | Am | F |\n';
  await editor.fill(source);
  await expect(page.locator('.cm-lineNumbers .cm-gutterElement:visible').first()).toBeVisible();

  await editor.press('ControlOrMeta+f');
  const find = page.getByRole('textbox', { name: 'Find' });
  const replace = page.getByRole('textbox', { name: 'Replace' });
  await expect(find).toBeVisible();
  await find.fill('Song');
  await replace.fill('Track');
  await page.locator('.cm-search button[name="replaceAll"]').click();
  await expectEditorSource(page, source.replace('Song', 'Track'));
  await editor.press('ControlOrMeta+z');
  await expectEditorSource(page, source);
  const redoShortcut = await page.evaluate(() => /Mac/u.test(navigator.platform) ? 'Meta+Shift+z' : 'Control+y');
  await editor.press(redoShortcut);
  await expectEditorSource(page, source.replace('Song', 'Track'));
  await page.keyboard.press('Escape');

  await editor.fill('let riff = C | G |\n\n');
  await editor.press('ControlOrMeta+End');
  await editor.pressSequentially('$');
  const completion = page.locator('.cm-tooltip-autocomplete [role="option"]').filter({ hasText: '$riff' });
  await expect(completion).toBeVisible();
  await completion.click();
  await expectEditorSource(page, 'let riff = C | G |\n\n$riff');

  await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  await expect(page.locator('#diagnostics .problem-row').first()).toBeVisible();
  await expect(page.locator('.cm-lintRange-error').first()).toBeVisible();
});

test('renders the compact workspace geometry and preserves the Preview across view modes', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const geometry = await page.evaluate(() => {
    const rect = (selector: string) => {
      const bounds = document.querySelector(selector)!.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    };
    return {
      header: rect('.topbar'), activity: rect('.activity-bar'), explorer: rect('.file-list'),
      explorerSplitter: rect('#explorer-splitter'), tabs: rect('.tabs'), inspector: rect('.inspector'),
      source: rect('#source-pane'), viewControls: rect('.view-mode-controls'),
      localRoot: rect('[data-storage-section="local"] .storage-root-row'),
      driveRoot: rect('[data-storage-section="drive"] .storage-root-row'),
      problems: rect('#problems-panel'), toolWindow: rect('.tool-window-bar'),
      toolWindowInspector: rect('#toggle-inspector'), toolWindowProblems: rect('#toggle-problems'), status: rect('.statusbar'),
      account: rect('#connect-drive'), help: rect('#help-button'), settings: rect('#settings-button')
    };
  });
  expect(geometry.header.height).toBe(40);
  expect(geometry.activity.width).toBe(40);
  expect(geometry.explorer.width).toBe(220);
  expect(geometry.explorerSplitter.width).toBe(6);
  expect(geometry.tabs.height).toBe(36);
  expect(geometry.tabs.y).toBe(40);
  expect(geometry.source.y).toBe(76);
  expect(geometry.viewControls.y).toBe(40);
  expect(geometry.viewControls.height).toBe(35); // 36 px tab row minus the 1 px bottom border.
  expect(geometry.viewControls.x + geometry.viewControls.width).toBe(geometry.tabs.x + geometry.tabs.width);
  expect(geometry.localRoot.y).toBeLessThan(geometry.driveRoot.y);
  expect(geometry.account.x).toBeLessThan(geometry.help.x);
  expect(geometry.help.x).toBeLessThan(geometry.settings.x);
  await expect(page.locator('[data-storage-section]')).toHaveCount(2);
  await expect(page.locator('[data-storage-section="local"]')).toBeVisible();
  await expect(page.locator('[data-storage-section="drive"]')).toBeVisible();
  await expect(page.locator('.editor-workspace > .toolbar')).toHaveCount(0);
  expect(geometry.inspector.width).toBe(300);
  expect(geometry.problems.height).toBe(200);
  expect(geometry.toolWindow.width).toBe(36);
  expect(geometry.toolWindow.x).toBe(1564);
  expect(geometry.toolWindowInspector.x).toBeCloseTo(1568, 1);
  expect(geometry.toolWindowProblems.x).toBeLessThan(geometry.explorer.x);
  expect(geometry.toolWindowInspector.y).toBeLessThan(geometry.toolWindowProblems.y);
  await expect(page.locator('#toggle-inspector')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#toggle-inspector')).toHaveAttribute('title', 'Toggle Inspector');
  await expect(page.locator('#activity-bar #activity-inspector')).toHaveCount(0);
  expect(geometry.status.height).toBe(24);
  await expect(page.locator('.top-actions .web-icon')).toHaveCount(4);
  await expect(page.locator('.view-mode-button .web-icon')).toHaveCount(3);
  await expect(page.locator('#status-cursor')).toHaveText('Ln 1, Col 1');
  await expect(page.locator('#status-problems')).toContainText('Errors 0 / Warnings 0');
  await expect(page.locator('#locale-select, #theme-select')).toHaveCount(0);
  const frame = page.locator('#score-frame');
  await page.evaluate(() => {
    (window as Window & { __previewWindow?: Window | null }).__previewWindow = document.querySelector<HTMLIFrameElement>('#score-frame')!.contentWindow;
  });
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  const problemColumns = await page.locator('.problem-row').first().evaluate(element =>
    Array.from(element.children).map(child => {
      const bounds = child.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    }));
  expect(problemColumns).toHaveLength(4);
  expect(problemColumns[0].x).toBeLessThan(problemColumns[1].x);
  expect(problemColumns[1].x).toBeLessThan(problemColumns[2].x);
  expect(problemColumns[2].x).toBeLessThan(problemColumns[3].x);
  await page.getByRole('button', { name: 'Source view' }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  await expect(page.locator('#score-pane')).toBeHidden();
  await page.getByRole('button', { name: 'Score view' }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-score/);
  await page.getByRole('button', { name: 'Split view' }).click();
  await expect(page.locator('#workspace')).toHaveClass(/view-split/);
  expect(await frame.evaluate(element => (window.parent as Window & { __previewWindow?: Window | null }).__previewWindow === element.contentWindow)).toBe(true);
});

test('toggles Inspector from the right tool-window rail and restores its manual state', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  const inspectorToggle = page.locator('#toggle-inspector');
  await expect(inspectorToggle).toBeVisible();
  await expect(inspectorToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(inspectorToggle).toHaveAttribute('title', 'Toggle Inspector');
  await inspectorToggle.focus();
  await page.keyboard.press('Space');
  await expect(inspectorToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(inspectorToggle).toBeFocused();
  await expect(page.locator('#workspace')).toHaveClass(/inspector-closed/);
  await page.waitForFunction(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const preference = await indexedDb.getValue<{ inspectorOpen?: boolean }>('settings', 'web-layout-v1');
    return preference?.inspectorOpen === false;
  });

  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getValue<{ inspectorOpen?: boolean }>('settings', 'web-layout-v1'))?.inspectorOpen;
  })).toBe(false);
  await expect(inspectorToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#workspace')).toHaveClass(/inspector-closed/);
  await inspectorToggle.focus();
  await page.keyboard.press('Enter');
  await expect(inspectorToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#workspace')).not.toHaveClass(/inspector-closed/);
});

test('resizes all panes with keyboard and pointer and restores layout without editing source', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'GuitarDSL source editor' })).toBeVisible();
  const initialSource = await readEditorSource(page);
  const explorer = page.getByRole('separator', { name: 'Resize Explorer' });
  await explorer.focus();
  await page.keyboard.press('ArrowRight');
  await expect(explorer).toHaveAttribute('aria-valuenow', '230');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(explorer).toHaveAttribute('aria-valuenow', '280');
  await page.keyboard.press('Home');
  await expect(explorer).toHaveAttribute('aria-valuenow', '180');
  await page.keyboard.press('End');
  await expect(explorer).toHaveAttribute('aria-valuenow', '420');

  const inspector = page.getByRole('separator', { name: 'Resize Inspector' });
  await inspector.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(inspector).toHaveAttribute('aria-valuenow', '310');
  const center = page.getByRole('separator', { name: 'Resize source and score panes' });
  await center.focus();
  await page.keyboard.press('ArrowRight');
  expect(Number(await center.getAttribute('aria-valuenow'))).toBeGreaterThan(40);
  const problems = page.getByRole('separator', { name: 'Resize Problems' });
  await problems.focus();
  await page.keyboard.press('ArrowUp');
  await expect(problems).toHaveAttribute('aria-valuenow', '210');

  const explorerSplitter = page.locator('#explorer-splitter');
  await explorer.dblclick();
  await expect(explorer).toHaveAttribute('aria-valuenow', '220');
  const box = await explorerSplitter.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 2, box!.y + 10);
  await page.mouse.down();
  await page.mouse.move(box!.x + 22, box!.y + 10);
  await page.mouse.up();
  await expect(explorer).toHaveAttribute('aria-valuenow', '240');
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.getByRole('separator', { name: 'Resize Explorer' })).toHaveAttribute('aria-valuenow', '240');
  await expect(page.getByRole('separator', { name: 'Resize Inspector' })).toHaveAttribute('aria-valuenow', '310');
  await expect(page.getByRole('separator', { name: 'Resize Problems' })).toHaveAttribute('aria-valuenow', '210');
  await expectEditorSource(page, initialSource);
});

test('temporarily collapses side panels on narrow viewports without changing manual preferences', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.setViewportSize({ width: 500, height: 800 });
  await expect(page.locator('#workspace')).toHaveClass(/inspector-auto-hidden/);
  await expect(page.locator('#workspace')).toHaveClass(/explorer-auto-hidden/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.locator('#activity-explorer')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#toggle-inspector')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('#workspace')).not.toHaveClass(/inspector-auto-hidden/);
  await expect(page.locator('#workspace')).not.toHaveClass(/explorer-auto-hidden/);
});

test('opens Help, Settings, and host-owned context menus from workspace surfaces', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Help' }).click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await expect(center).toBeVisible();
  const popupPromise = page.waitForEvent('popup');
  await center.getByRole('button', { name: 'Markdown Help' }).click();
  const helpWindow = await popupPromise;
  await expect(helpWindow.locator('h1')).toContainText('GuitarDSL Help');
  await expect(helpWindow.locator('nav a')).toHaveCount(5);
  await helpWindow.close();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('menuitemradio', { name: 'Theme: Dark' }).click();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark');

  const file = page.locator('#file-items .file-item').first();
  await expect(file).toBeVisible();
  await file.click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(file).toBeFocused();

  const sourceBody = page.locator('.cm-content');
  await sourceBody.click({ button: 'right' });
  await expect(page.locator('#context-menu')).toBeHidden();
  await page.locator('.cm-gutters').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Line \d+/ })).toBeVisible();
  await page.keyboard.press('Escape');

  const previewScore = page.frameLocator('#score-frame').locator('.spread-sheet svg').first();
  await previewScore.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Go to source position' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Download PDF' })).toBeVisible();
});

test('captures the Help menu in both locales, themes, and desktop viewports', async ({ page }, testInfo) => {
  await page.goto('/');
  await waitForWorkspaceReady(page);

  for (const locale of ['en', 'ja'] as const) {
    if (locale === 'ja') {
      await page.locator('#settings-button').click();
      await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
    }

    for (const theme of ['light', 'dark'] as const) {
      await page.locator('#settings-button').click();
      const setting = locale === 'ja'
        ? `テーマ: ${theme === 'light' ? 'ライト' : 'ダーク'}`
        : `Theme: ${theme === 'light' ? 'Light' : 'Dark'}`;
      await page.getByRole('menuitemradio', { name: setting, exact: true }).click();
      await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', theme);

      for (const viewport of [{ width: 1600, height: 900 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(viewport);
        await page.locator('#menu-help-trigger').click();
        const menu = page.locator('#help-menu');
        await expect(menu).toBeVisible();
        await expect(menu.getByRole('menuitem')).toHaveCount(10);
        await page.screenshot({
          path: testInfo.outputPath(`help-menu-${locale}-${theme}-${viewport.width}x${viewport.height}.png`)
        });
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
      }
    }
  }
});

test('Help menu keeps its ordered actions, safe links, and versioned About dialog', async ({ page }) => {
  await page.goto('/');
  await waitForWorkspaceReady(page);
  const trigger = page.locator('#menu-help-trigger');
  await trigger.click();
  const menu = page.locator('#help-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Welcome', 'Tutorial', 'Product introduction', 'Learning Center', 'Help', 'Source code (GitHub)',
    'Licenses', 'Privacy Policy', 'Terms of Service', 'About GuitarDSL'
  ]);
  await expect(menu.getByRole('separator')).toHaveCount(2);

  const externalLinks = menu.locator('a[role="menuitem"]');
  const externalLinkAttributes = await externalLinks.evaluateAll(links => links.map(link => ({
    href: link.getAttribute('href'),
    target: link.getAttribute('target'),
    rel: link.getAttribute('rel')
  })));
  expect(externalLinkAttributes).toEqual([
    { href: PRODUCT_INTRO_URL, target: '_blank', rel: 'noopener noreferrer' },
    { href: 'https://github.com/puchinya/vscode-guitar-dsl', target: '_blank', rel: 'noopener noreferrer' },
    { href: '/licenses/', target: '_blank', rel: 'noopener noreferrer' },
    { href: '/privacy/', target: '_blank', rel: 'noopener noreferrer' },
    { href: '/terms/', target: '_blank', rel: 'noopener noreferrer' }
  ]);

  const currentOrigin = new URL(page.url()).origin;
  expect(externalLinkAttributes.slice(2).map(link => new URL(link.href!, page.url()).origin)).toEqual([
    currentOrigin, currentOrigin, currentOrigin
  ]);

  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  const originalSource = await readEditorSource(page);
  await page.context().route(url => url.href === PRODUCT_INTRO_URL, route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="en"><title>Product introduction test</title></html>'
  }));
  const popupPromise = page.context().waitForEvent('page');
  await menu.getByRole('menuitem', { name: 'Product introduction', exact: true }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(PRODUCT_INTRO_URL);
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  expect(await readEditorSource(page)).toBe(originalSource);
  await popup.close();

  await trigger.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'About GuitarDSL' })).toBeFocused();
  await page.keyboard.press('Enter');
  const about = page.getByRole('dialog', { name: 'About GuitarDSL' });
  await expect(about).toBeVisible();
  await expect(about).toContainText('GuitarDSL Web');
  const webPackage = JSON.parse(await readFile(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string };
  await expect(about).toContainText(webPackage.version);
  await page.keyboard.press('Escape');
  await expect(about).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
  await trigger.click();
  await expect(menu.getByRole('menuitem').nth(2)).toHaveText('GuitarDSLの紹介');
  await expect(menu.locator('a[role="menuitem"]').first()).toHaveAttribute('href', PRODUCT_INTRO_URL);
});

test('header menus keep their actions bound to the active editor and switch accessibly', async ({ page }) => {
  await page.goto('/');
  await expectEditorSource(page, /^title: My song/m);
  const triggers = page.locator('.main-menu-bar [role="menuitem"]');
  await expect(triggers).toHaveCount(4);
  await expect(triggers).toHaveText(['File', 'Edit', 'View', 'Help']);
  await expect(page.getByRole('menuitem', { name: 'Window', exact: true })).toHaveCount(0);

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = await readEditorSource(page);
  await page.locator('#menu-file-trigger').click();
  await expect(page.locator('#file-menu')).toBeVisible();
  const copyDownload = page.locator('#file-menu').getByRole('menuitem', { name: 'Download a copy' });
  const download = page.waitForEvent('download');
  await copyDownload.click();
  expect((await download).suggestedFilename()).toBe('Untitled.guitardsl');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, source);

  await page.locator('#menu-file-trigger').click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#edit-menu')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#view-menu')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#edit-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu-edit-trigger')).toBeFocused();

  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Replace…' }).click();
  await expect(page.locator('.cm-search input[name="replace"]')).toBeFocused();
  await expect(editor).toBeVisible();
  await expectEditorSource(page, source);
  await page.keyboard.press('Escape');

  await page.locator('#menu-view-trigger').click();
  await expect(page.locator('#view-menu').getByRole('menuitemradio', { name: 'Split view' })).toHaveAttribute('aria-checked', 'true');
  await page.locator('#view-menu').getByRole('menuitemradio', { name: 'Source view' }).click();
  await expect(page.locator('#view-source')).toHaveAttribute('aria-pressed', 'true');
  await expectEditorSource(page, source);
});

test('blocked Help popups expose a usable same-origin tab link', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'open', { configurable: true, value: () => null }); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Help' }).click();
  await expect(page.getByRole('dialog', { name: 'Learning Center' })).toBeVisible();
  await page.getByRole('button', { name: 'Markdown Help' }).click();
  await expect(page.locator('#help-dialog')).toBeVisible();
  await expect(page.locator('#help-popup-note')).toBeVisible();
  const link = page.getByRole('link', { name: 'Open Help in a new tab' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /^blob:/u);
  await expect(page.locator('#help-toc button')).toHaveCount(5);

  await page.locator('#close-help').click();
  await expect(page.locator('#help-dialog')).toBeHidden();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await page.locator('#help-button').click();
  await page.getByRole('button', { name: '既存のヘルプ' }).click();
  await expect(page.locator('#help-dialog')).toBeVisible();
  await expect(page.locator('#help-title')).toHaveText('ヘルプ');
  await expect(page.locator('#help-direct-link')).toHaveText('ヘルプを新しいタブで開く');
});

test('keeps a partial Google consent disconnected when account lookup would succeed and appData would be forbidden', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-partial'], {
    grantedScopes: 'https://www.googleapis.com/auth/drive.file', failAppDataListCount: 1
  });
  await page.goto('/');
  const connect = page.locator('#connect-drive');
  await connect.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive' }).click();
  await expect(connect).toHaveAttribute('data-connected', 'false');
  await expect(page.locator('#app-message')).toContainText('Both Google Drive permissions are required');
});

test('keeps one pending OAuth request and disables the Connect control', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], { holdAuthorization: true });
  await page.goto('/');
  const connect = page.locator('#connect-drive');
  await connect.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();

  await expect(connect).toHaveAttribute('data-state', 'connecting');
  await expect(connect).toBeDisabled();
  await expect.poll(() => page.evaluate(() => (window as Window & { __oauthRequestCount?: number }).__oauthRequestCount)).toBe(1);
  await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    await Promise.all([
      workspaceRuntimeController.dispatch({ type: 'drive.connect' }),
      workspaceRuntimeController.dispatch({ type: 'drive.connect' })
    ]);
  });
  expect(await page.evaluate(() => (window as Window & { __oauthRequestCount?: number }).__oauthRequestCount)).toBe(1);

  await page.evaluate(() => (window as Window & { __releaseOAuth?: () => void }).__releaseOAuth?.());
  await expect(connect).toHaveAttribute('data-connected', 'true');
  expect(await page.evaluate(() => (window as Window & { __oauthRequestCount?: number }).__oauthRequestCount)).toBe(1);
});

test('OAuth cancellation is recorded without displaying an error toast', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], { cancelAuthorization: true });
  await page.goto('/');
  const connect = page.locator('#connect-drive');
  await connect.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await expect(connect).toHaveAttribute('data-connected', 'false');
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
  const readLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  await expect.poll(async () => (await readLogs()).some(record => record.event === 'drive.connect.result'
    && record.stage === 'notification' && record.noticeDecision === 'cancelled' && record.noticeKind === 'none'
    && record.code === 'aborted')).toBe(true);
});

test('Drive file GET failures use typed notices and suppress repeated causes', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], {
    forbiddenFileIds: ['score-notice-denied'],
    driveFiles: [{ id: 'score-notice-denied', name: 'Denied.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-notice-denied': { name: 'Denied.guitardsl', source: 'title: Denied\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const entry = page.locator('.drive-library-entry[data-file-id="score-notice-denied"]');
  await expect(entry).toBeVisible();
  const logs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  page.once('dialog', dialog => { void dialog.dismiss(); });
  await entry.click();
  await expect(page.locator('#app-message[data-kind="error"]')).toBeVisible();
  await expect.poll(async () => (await logs()).some(record => record.event === 'drive.file.result'
    && record.operation === 'file.read' && record.stage === 'notification' && record.noticeDecision === 'displayed'
    && record.noticeKind === 'error-toast' && record.code === 'permission-denied' && record.status === 403)).toBe(true);
  page.once('dialog', dialog => { void dialog.dismiss(); });
  await entry.click();
  await expect.poll(async () => (await logs()).some(record => record.event === 'drive.file.result'
    && record.operation === 'file.read' && record.stage === 'notification' && record.noticeDecision === 'duplicate-cause'
    && record.code === 'permission-denied' && record.status === 403)).toBe(true);
  const notices = (await logs()).filter(record => record.event === 'drive.file.result'
    && record.operation === 'file.read' && record.stage === 'notification');
  expect(notices.filter(record => record.noticeDecision === 'displayed')).toHaveLength(1);
  expect(notices.filter(record => record.noticeDecision === 'duplicate-cause')).toHaveLength(1);
});

test('does not commit a delayed library-root creation into the next account', async ({ page }) => {
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: ['drive-b'], activeDriveFileId: 'drive-b', recentDriveFileIds: ['drive-b']
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    appDataState: null,
    appDataStates: { 'account-a': null, 'account-b': accountBState },
    rootFolders: { 'account-a': null, 'account-b': { id: 'folder-account-b' } },
    holdRootCreate: true,
    driveFiles: [{ id: 'drive-b', name: 'Account B song.guitardsl', version: '1', modifiedTime: 't1',
      mimeType: 'text/plain', parents: ['folder-account-b'] }],
    remoteFiles: { 'drive-b': { name: 'Account B song.guitardsl', source: 'title: Account B song\n', version: '1' } }
  });
  await page.goto('/');
  const connect = page.locator('#connect-drive');
  await connect.click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create library', exact: true }).click();
  await drive.rootCreateStarted;

  await expect(connect).toHaveAttribute('data-state', 'connecting');
  await expect(connect).toBeEnabled();
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'true');
  await page.locator('#storage-drive').click();
  await expect(page.locator('#drive-file-items .file-item[data-file-id="drive-b"]')).toBeVisible();
  await expect(page.locator('#connect-drive')).toHaveAttribute('title', 'account-b@example.test');

  drive.releaseRootCreate();
  await expect.poll(() => drive.getAppDataState('account-b')?.selectedFolderId).toBe('folder-account-b');
  await expect.poll(() => drive.getAppDataState('account-a')?.selectedFolderId ?? null).toBe(null);
  await expect(page.locator('#drive-file-items .file-item[data-file-id="drive-b"]')).toBeVisible();
  await expect(page.locator('#connect-drive')).toHaveAttribute('title', 'account-b@example.test');
});

test('a stale uncertain PATCH from account A cannot mark account B unknown', async ({ page }) => {
  const accountAState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    appDataStates: { 'account-a': accountAState, 'account-b': accountBState },
    appDataPatchMode: 'unapplied-500',
    driveFiles: [
      { id: 'score-account-a', name: 'Account A.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-account-b', name: 'Account B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-b'] }
    ],
    remoteFiles: {
      'score-account-a': { name: 'Account A.guitardsl', source: 'title: Account A\n', version: '1' },
      'score-account-b': { name: 'Account B.guitardsl', source: 'title: Account B\n', version: '1' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-account-a"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(async () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.some(record => record.event === 'drive.appdata.result'
      && record.operation === 'appdata.write' && record.outcome === 'failure');
  })).toBe(true);

  const disconnect = performAccountAction(page);
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote', exact: true }).click();
  await disconnect;
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('title', 'account-b@example.test');
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'connected');
  await expect(page.locator('.drive-library-entry[data-file-id="score-account-b"]')).toBeVisible();

  expect(await drive.getAppDataState('account-b')).toEqual(accountBState);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.snapshot().driveStatus;
  })).toBe('connected');
  expect(await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-b');
  })).toBeUndefined();

  await page.locator('.drive-library-entry[data-file-id="score-account-b"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect.poll(() => drive.getAppDataState('account-b')).not.toEqual(accountBState);
  await expect.poll(async () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-b');
  })).toBeUndefined();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('ignores a delayed Drive list failure from the previous account and keeps the current account state', async ({ page }) => {
  const accountAState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: ['drive-b'], activeDriveFileId: 'drive-b', recentDriveFileIds: ['drive-b']
  };
  const bSavedSource = 'title: Account B saved\n';
  const bDraftSource = 'title: Account B local draft\n';
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    appDataStates: { 'account-a': accountAState, 'account-b': accountBState },
    holdDriveListAccountId: 'account-a', holdDriveListAfterCount: 2,
    unauthorizedListAccountId: 'account-a', unauthorizedListAfterCount: 2,
    driveFiles: [{ id: 'drive-b', name: 'Account B song.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-b'] }],
    remoteFiles: { 'drive-b': { name: 'Account B song.guitardsl', source: bSavedSource, version: '1' } }
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-b', fileId: 'drive-b', name: 'Account B song.guitardsl', source: bSavedSource, draftSource: bDraftSource
  }], { appDataStates: { 'account-a': accountAState, 'account-b': accountBState } });
  await performAccountAction(page);
  drive.armDriveListFailureAfterCurrentCount();
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Refresh', exact: true }).click();
  await drive.driveListStarted;
  await performAccountAction(page);
  await performAccountAction(page);

  const accountBFile = page.locator('#drive-file-items .file-item[data-file-id="drive-b"]');
  await expect(accountBFile).toBeVisible();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('#drive-scope-note')).toBeVisible();
  await expect(page.locator('#drive-scope-note')).toContainText('files you open with this app or create here');
  await expect(page.locator('#drive-overwrite-note')).toBeVisible();
  await expect(page.locator('#drive-overwrite-note')).toContainText('may overwrite its changes');
  await expectEditorSource(page, bDraftSource);
  if (page.context().browser()?.browserType().name() === 'chromium') {
    await page.setViewportSize({ width: 1600, height: 900 });
    const evidencePath = resolve(process.cwd(), '../docs/status/evidence/issue-174/drive-connection-notices.png');
    await mkdir(dirname(evidencePath), { recursive: true });
    await page.screenshot({ path: evidencePath, fullPage: false });
  }

  const readAccountBDraft = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getDraft({ storage: 'drive', fileId: 'drive-b' }, 'account-b');
  });
  await expect.poll(readAccountBDraft).toMatchObject({ source: bDraftSource, revision: 1 });

  const oldAccountListResponse = page.waitForResponse(response => {
    const request = response.request();
    const url = new URL(request.url());
    return url.pathname === '/drive/v3/files'
      && url.searchParams.get('spaces') !== 'appDataFolder'
      && request.headers().authorization === 'Bearer test-token-account-a';
  });
  drive.releaseDriveList();
  expect((await oldAccountListResponse).status()).toBe(401);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  await expect(accountBFile).toBeVisible();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('#drive-scope-note')).toBeVisible();
  await expect(page.locator('#drive-overwrite-note')).toBeVisible();
  await expectEditorSource(page, bDraftSource);
  await expect.poll(readAccountBDraft).toMatchObject({ source: bDraftSource, revision: 1 });
});

test('rejects a delayed Drive open command from the previous account when file IDs overlap', async ({ page }) => {
  const accountAState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    appDataStates: { 'account-a': accountAState, 'account-b': accountBState },
    driveFiles: [{ id: 'shared-file', name: 'Shared song.guitardsl', version: '1', modifiedTime: 't1',
      mimeType: 'text/plain', parents: ['folder-account-a', 'folder-account-b'] }],
    remoteFiles: { 'shared-file': { name: 'Shared song.guitardsl', source: 'title: Account owned song\n', version: '1' } }
  });
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const localSource = 'title: Keep local source active\n';
  await editor.fill(localSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await performAccountAction(page);
  const accountAFile = page.locator('#drive-file-items .file-item[data-file-id="shared-file"]');
  await expect(accountAFile).toBeVisible();
  await expect(accountAFile).toHaveAttribute('data-account-id', 'account-a');
  const generationA = await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.snapshot().driveGeneration;
  });

  await performAccountAction(page);
  await performAccountAction(page);
  const accountBFile = page.locator('#drive-file-items .file-item[data-file-id="shared-file"]');
  await expect(accountBFile).toBeVisible();
  await expect(accountBFile).toHaveAttribute('data-account-id', 'account-b');
  const generationB = await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.snapshot().driveGeneration;
  });
  expect(generationB).toBeGreaterThan(generationA);
  const readsBeforeStaleCommand = drive.fileReadCount;

  await page.evaluate(async staleGeneration => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    await workspaceRuntimeController.dispatch({
      type: 'document.open-drive', identity: { storage: 'drive', fileId: 'shared-file' },
      accountId: 'account-a', driveGeneration: staleGeneration
    });
  }, generationA);

  await expectEditorSource(page, localSource);
  await expect(page.getByRole('tab', { name: 'Shared song.guitardsl' })).toHaveCount(0);
  expect(drive.fileReadCount).toBe(readsBeforeStaleCommand);
});

test('allows leaving an account when its initial appData list is forbidden', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a', 'account-b'], { failAppDataListCount: 1 });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  expect(await acceptPendingDisconnect(page)).toContain('not synchronized');
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
});

test('persists account-scoped pending metadata before the initial appData POST', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], { appDataState: null, holdAppDataCreate: true });
  await page.goto('/');
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive' }).click();
  await drive.appDataCreateStarted;

  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(pending).toMatchObject({ schemaVersion: 2, accountId: 'account-a', confirmedBaseline: null,
    lastPossiblySent: { schemaVersion: 1, folderPrompt: 'unasked' }, state: { schemaVersion: 1, folderPrompt: 'unasked' } });

  drive.releaseAppDataCreate();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await setup.getByRole('button', { name: 'Later' }).click();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect.poll(() => drive.appDataCreateCount).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  })).toBeUndefined();
});

test('first Drive sign-in offers library creation once and remembers Later without creating a folder', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], { appDataState: null });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive' }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await expect(setup.getByRole('button')).toHaveText(['Create library', 'Later']);
  const dialogTheme = () => setup.evaluate(element => {
    const style = getComputedStyle(element);
    const createButton = getComputedStyle(element.querySelector('button')!);
    return { colorScheme: style.colorScheme, backgroundColor: style.backgroundColor, color: style.color, createBackground: createButton.backgroundColor };
  });
  await expect.poll(dialogTheme).toEqual({
    colorScheme: 'dark', backgroundColor: 'rgb(36, 40, 48)', color: 'rgb(228, 231, 238)', createBackground: 'rgb(83, 100, 217)'
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(dialogTheme).toEqual({
    colorScheme: 'light', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(32, 36, 43)', createBackground: 'rgb(83, 100, 217)'
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(dialogTheme).toEqual({
    colorScheme: 'dark', backgroundColor: 'rgb(36, 40, 48)', color: 'rgb(228, 231, 238)', createBackground: 'rgb(83, 100, 217)'
  });
  await setup.getByRole('button', { name: 'Later' }).click();
  await expect(setup).toBeHidden();
  await expect.poll(() => drive.appDataState?.folderPrompt).toBe('deferred');
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'connected');
  expect(drive.appDataCreateCount).toBe(1);
  expect(drive.visibleFolderCreateCount).toBe(0);

  await performAccountAction(page);
  await performAccountAction(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(drive.appDataCreateCount).toBe(1);
  expect(drive.visibleFolderCreateCount).toBe(0);
});

test('reuses the canonical GuitarDSL root and ignores previous destination IDs', async ({ page }) => {
  const legacyState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'legacy-target-id', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    rootFolders: { 'account-a': { id: 'canonical-root', marked: false } },
    appDataState: legacyState,
    driveFiles: [
      { id: 'canonical-score', name: 'Library score.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['canonical-root'] },
      { id: 'legacy-score', name: 'Old destination score.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['legacy-target-id'] }
    ]
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'drive-folder:account-a', 'legacy-target-id');
    await indexedDb.setValue('sessions', 'workspace-drive:account-a', { folderId: 'legacy-target-id' });
  });
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await expect(page.locator('.drive-library-entry[data-file-id="canonical-score"]')).toBeVisible();
  await expect(page.locator('.drive-library-entry[data-file-id="legacy-score"]')).toHaveCount(0);
  await expect.poll(() => drive.getAppDataState('account-a')?.selectedFolderId).toBe('canonical-root');
  expect(drive.rootMarkerPatchIds).toEqual(['canonical-root']);
  expect(drive.visibleFolderCreateCount).toBe(0);
  expect(drive.copySourceIds).toEqual([]);
  const legacy = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      folder: await indexedDb.getValue<string>('settings', 'drive-folder:account-a'),
      session: await indexedDb.getValue<{ folderId: string }>('sessions', 'workspace-drive:account-a')
    };
  });
  expect(legacy).toEqual({ folder: 'legacy-target-id', session: { folderId: 'legacy-target-id' } });
});

test('does not adopt an arbitrary saved folder when no canonical root exists', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: {
      schemaVersion: 1, selectedFolderId: 'legacy-target-id', folderPrompt: 'deferred',
      openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
    },
    rootFolders: { 'account-a': null }
  });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => drive.visibleFolderCreateCount).toBe(0);
  await expect(page.locator('#storage-drive')).toBeVisible();
  expect(drive.getAppDataState('account-a')?.selectedFolderId).toBe('legacy-target-id');
});

test('creates one confirmed library root and reconciles an unknown create response without retrying', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: null, rootFolders: { 'account-a': null }, rootCreateUnknownOnce: true
  });
  await page.goto('/');
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  const captureIssue180 = process.env.GUITARDSL_CAPTURE_ISSUE180 === '1'
    && page.context().browser()?.browserType().name() === 'chromium';
  if (captureIssue180) {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-180');
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, 'library-setup-runtime.png'), fullPage: false });
  }
  await setup.getByRole('button', { name: 'Create library' }).click();
  await expect(setup).toBeHidden();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await page.locator('#storage-drive').click();
  await expect(page.locator('#drive-file-items')).toContainText('No scores or folders yet');
  if (captureIssue180) {
    await page.locator('#storage-drive').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-180');
    await page.screenshot({ path: resolve(evidenceDir, 'library-root-menu-runtime.png'), fullPage: false });
    await page.keyboard.press('Escape');
  }
  await expect.poll(() => drive.getAppDataState('account-a')?.selectedFolderId).toBe('folder-account-a');
  expect(drive.visibleFolderCreateCount).toBe(1);
  expect(drive.rootMarkerPatchIds).toEqual([]);
});

test('imports multiple selected scores as copies and leaves Picker sources unchanged', async ({ page }) => {
  const sources = {
    'source-one': { name: 'One.guitardsl', source: 'title: One source\n', version: '1' },
    'source-two': { name: 'Two.gdsl', source: 'title: Two source\n', version: '1' },
    'source-text': { name: 'Readme.txt', source: 'not a score\n', version: '1' },
    'source-doc': { name: 'Google doc.guitardsl', source: 'title: Google Doc\n', version: '1' }
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelections: [
      { id: 'source-one', name: 'One.guitardsl', mimeType: 'text/plain' },
      { id: 'source-two', name: 'Two.gdsl', mimeType: 'text/plain' },
      { id: 'source-text', name: 'Readme.txt', mimeType: 'text/plain' },
      { id: 'source-doc', name: 'Google doc.guitardsl', mimeType: 'application/vnd.google-apps.document' }
    ],
    remoteFiles: sources
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect(page.locator('#app-message')).toContainText('Import: 2 confirmed, 2 failed, 0 unconfirmed');
  await expect(page.locator('.drive-library-entry').filter({ hasText: 'One.guitardsl' })).toBeVisible();
  await expect(page.locator('.drive-library-entry').filter({ hasText: 'Two.gdsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'One.guitardsl' })).toHaveCount(0);
  expect(drive.copySourceIds).toEqual(['source-one', 'source-two']);
  expect(drive.patchCalls).toEqual([]);
  expect(sources['source-one']?.source).toBe('title: One source\n');
  expect(sources['source-two']?.source).toBe('title: Two source\n');
});

test('rejects Picker files whose MIME type is unsupported even when their score extension is allowed', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelections: [
      { id: 'picker-pdf', name: 'Picker PDF.guitardsl', mimeType: 'application/pdf' },
      { id: 'metadata-pdf', name: 'Metadata PDF.gdsl', mimeType: 'text/plain' }
    ],
    remoteFiles: {
      'picker-pdf': { name: 'Picker PDF.guitardsl', source: 'title: Picker PDF\n', version: '1', mimeType: 'application/pdf' },
      'metadata-pdf': { name: 'Metadata PDF.gdsl', source: 'title: Metadata PDF\n', version: '1', mimeType: 'application/pdf' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();

  await expect(page.locator('#app-message')).toContainText('Import: 0 confirmed, 2 failed, 0 unconfirmed');
  expect(drive.copySourceIds).toEqual([]);
  await expect(page.locator('.drive-library-entry[data-file-id="picker-pdf"]')).toHaveCount(0);
  await expect(page.locator('.drive-library-entry[data-file-id="metadata-pdf"]')).toHaveCount(0);
});

test('keeps an unsupported MIME copy unresolved without reporting success or copying again', async ({ page }) => {
  const sourceText = 'title: MIME source\n';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: { id: 'mime-source', name: 'MIME source.guitardsl', mimeType: 'text/plain' },
    remoteFiles: { 'mime-source': { name: 'MIME source.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' } },
    copyMimeType: 'application/pdf'
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect(page.locator('#app-message')).toContainText('Import: 0 confirmed, 0 failed, 1 unconfirmed');
  expect(drive.copySourceIds).toEqual(['mime-source']);

  const firstJournal = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ sourceSha256?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(firstJournal?.[0]?.sourceSha256).toMatch(/^[a-f\d]{64}$/u);
  expect(JSON.stringify(firstJournal)).not.toContain(sourceText);
  const copiedFileId = drive.copyFileIds[0]!;
  await expect(page.locator(`.drive-library-entry[data-file-id="${copiedFileId}"]`)).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await performAccountAction(page);
  await expect(page.locator('#app-message')).toContainText('remain unconfirmed');
  expect(drive.copySourceIds).toEqual(['mime-source']);
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  })).not.toBeUndefined();
});

test('revalidates a loaded library folder before creating folders or scores after it moves outside', async ({ page }) => {
  const folderId = 'folder-child-account-a';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [{ id: folderId, name: 'Band', version: '1', modifiedTime: 't1', mimeType: 'application/vnd.google-apps.folder', parents: ['folder-account-a'] }]
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const folder = page.locator(`.drive-library-entry[data-file-id="${folderId}"]`);
  await expect(folder).toBeVisible();

  drive.moveFolderOutside(folderId);
  const folderPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Must not be created'));
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New folder…', exact: true }).click();
  await folderPrompt;
  await expect(page.locator('#app-message')).toContainText('outside the GuitarDSL library');
  expect(drive.childFolderCreateParents).toEqual([]);

  const scorePrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Must not be created'));
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New score', exact: true }).click();
  await scorePrompt;
  await expect(page.locator('#app-message')).toContainText('outside the GuitarDSL library');
  expect(drive.scoreCreateCount).toBe(0);
  expect(drive.childFolderCreateParents).toEqual([]);
});

test('does not import after the library root moves while Google Picker is open', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: { id: 'picker-source', name: 'Picker source.guitardsl', mimeType: 'text/plain' },
    holdPickerSelection: true,
    remoteFiles: { 'picker-source': { name: 'Picker source.guitardsl', source: 'title: Picker source\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __pickerOpened?: boolean }).__pickerOpened)).toBe(true);

  drive.moveFolderOutside('folder-account-a');
  await page.evaluate(() => (window as unknown as { __releasePickerSelection?: () => void }).__releasePickerSelection?.());
  await expect(page.locator('#app-message')).toContainText('no longer a top-level My Drive folder');
  expect(drive.copySourceIds).toEqual([]);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  });
  expect(pending).toBeUndefined();
});

test('keeps an import journal across reloads until its copied Drive file can be read back', async ({ page }) => {
  const missingFileIds: string[] = [];
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: { id: 'reload-source', name: 'Reload source.guitardsl', mimeType: 'text/plain' },
    remoteFiles: { 'reload-source': { name: 'Reload source.guitardsl', source: 'title: Reload source\n', version: '1' } },
    copyReadbackFailures: 1,
    missingFileIds
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect(page.locator('#app-message')).toContainText('1 unconfirmed');
  expect(drive.copySourceIds).toEqual(['reload-source']);
  const copiedFileId = drive.copyFileIds[0]!;
  const firstJournal = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ kind: string; copiedFileId?: string; mayHaveSentCopy: boolean }>>(
      'settings', 'pending-drive-imports:account-a'
    );
  });
  expect(firstJournal).toEqual([expect.objectContaining({ kind: 'import', copiedFileId, mayHaveSentCopy: true })]);

  missingFileIds.push(copiedFileId);
  const beforeRecovery = drive.operationMarkerSearchCount;
  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await performAccountAction(page);
  await expect(page.locator('#app-message')).toContainText('remain unconfirmed');
  expect(drive.operationMarkerSearchCount).toBeGreaterThan(beforeRecovery);
  expect(drive.metadataReadIds.slice(-2)).toEqual([copiedFileId, copiedFileId]);
  const retained = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ copiedFileId?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(retained?.[0]?.copiedFileId).toBe(copiedFileId);
  expect(drive.copySourceIds).toEqual(['reload-source']);

  missingFileIds.splice(0, missingFileIds.length);
  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await performAccountAction(page);
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  })).toBeUndefined();
  expect(drive.copySourceIds).toEqual(['reload-source']);
});

test('does not confirm an import after its copied content differs before and after reload', async ({ page }) => {
  const sourceText = 'title: Original import\n';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: { id: 'changed-import-source', name: 'Changed import.guitardsl', mimeType: 'text/plain' },
    remoteFiles: { 'changed-import-source': { name: 'Changed import.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' } },
    copySourceOverrides: { 'changed-import-source': 'title: Altered copy\n' }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect(page.locator('#app-message')).toContainText('Import: 0 confirmed, 0 failed, 1 unconfirmed');
  expect(drive.copySourceIds).toEqual(['changed-import-source']);

  const firstJournal = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ sourceSha256?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(firstJournal?.[0]?.sourceSha256).toMatch(/^[a-f\d]{64}$/u);
  expect(JSON.stringify(firstJournal)).not.toContain(sourceText);

  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await performAccountAction(page);
  await expect(page.locator('#app-message')).toContainText('remain unconfirmed');
  const retained = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ sourceSha256?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(retained).toEqual(firstJournal);
  expect(drive.copySourceIds).toEqual(['changed-import-source']);
});

test('reconciles a legacy pending import record as possibly sent without copying again', async ({ page }) => {
  const operationId = 'legacy-operation';
  const copiedFileId = 'legacy-import-copy';
  const sourceText = 'title: Legacy import\n';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [{
      id: copiedFileId, name: 'Legacy import.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain',
      parents: ['folder-account-a'], appProperties: { guitardslImportOperation: operationId }
    }],
    remoteFiles: {
      'legacy-source': { name: 'Original legacy.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' },
      [copiedFileId]: { name: 'Legacy import.guitardsl', source: sourceText, version: '1', mimeType: 'text/plain' }
    }
  });
  await page.goto('/');
  await page.evaluate(async operation => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'pending-drive-imports:account-a', [{
      operationId: operation, sourceId: 'legacy-source', targetFolderId: 'folder-account-a', name: 'Legacy import.guitardsl'
    }]);
  }, operationId);
  await performAccountAction(page);
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  })).toBeUndefined();
  expect(drive.copySourceIds).toEqual([]);
  expect(drive.operationMarkerSearchCount).toBeGreaterThan(0);
});

test('keeps a legacy pending import unresolved when its source content cannot be compared', async ({ page }) => {
  const operationId = 'legacy-without-source-operation';
  const copiedFileId = 'legacy-without-source-copy';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [{
      id: copiedFileId, name: 'Legacy unknown.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain',
      parents: ['folder-account-a'], appProperties: { guitardslImportOperation: operationId }
    }],
    missingFileIds: ['legacy-source-unavailable']
  });
  await page.goto('/');
  await page.evaluate(async operation => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', 'pending-drive-imports:account-a', [{
      operationId: operation, sourceId: 'legacy-source-unavailable', targetFolderId: 'folder-account-a', name: 'Legacy unknown.guitardsl'
    }]);
  }, operationId);

  await performAccountAction(page);
  await expect(page.locator('#app-message')).toContainText('remain unconfirmed');
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ operationId: string; sourceSha256?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(pending).toHaveLength(1);
  expect(pending?.[0]).toMatchObject({ operationId });
  expect(pending?.[0]?.sourceSha256).toBeUndefined();
  expect(drive.copySourceIds).toEqual([]);
});

test('reconciles an unconfirmed duplicate by its known Drive ID without a second copy', async ({ page }) => {
  const sourceFile = {
    id: 'duplicate-source', name: 'Duplicate source.guitardsl', version: '1', modifiedTime: 't1',
    mimeType: 'text/plain', parents: ['folder-account-a']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [sourceFile],
    remoteFiles: { 'duplicate-source': { name: sourceFile.name, source: 'title: Duplicate source\n', version: '1' } },
    copyReadbackFailures: 1
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: sourceFile.id, name: sourceFile.name, source: 'title: Duplicate source\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const source = page.locator(`.drive-library-entry[data-file-id="${sourceFile.id}"]`);
  await expect(source).toBeVisible();
  await source.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.locator('#app-message')).toContainText('unconfirmed');
  expect(drive.copySourceIds).toEqual([sourceFile.id]);
  const copiedFileId = drive.copyFileIds[0]!;
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ kind: string; copiedFileId?: string; mayHaveSentCopy: boolean }>>(
      'settings', 'pending-drive-imports:account-a'
    );
  });
  expect(pending).toEqual([expect.objectContaining({ kind: 'duplicate', copiedFileId, mayHaveSentCopy: true })]);

  await source.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.locator('#app-message')).toContainText('previous duplicate was confirmed');
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  })).toBeUndefined();
  expect(drive.copySourceIds).toEqual([sourceFile.id]);
});

test('keeps a duplicate unresolved across reload when copied content does not match its saved digest', async ({ page }) => {
  const sourceText = 'title: Duplicate baseline\n';
  const sourceFile = {
    id: 'duplicate-changed-source', name: 'Duplicate changed.guitardsl', version: '1', modifiedTime: 't1',
    mimeType: 'text/plain', parents: ['folder-account-a']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [sourceFile],
    remoteFiles: { [sourceFile.id]: { name: sourceFile.name, source: sourceText, version: '1', mimeType: 'text/plain' } },
    copySourceOverrides: { [sourceFile.id]: 'title: Altered duplicate\n' }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const source = page.locator(`.drive-library-entry[data-file-id="${sourceFile.id}"]`);
  await expect(source).toBeVisible();
  await source.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.locator('#app-message')).toContainText('unconfirmed');
  expect(drive.copySourceIds).toEqual([sourceFile.id]);
  const firstJournal = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<Array<{ kind: string; sourceSha256?: string }>>('settings', 'pending-drive-imports:account-a');
  });
  expect(firstJournal).toEqual([expect.objectContaining({ kind: 'duplicate', sourceSha256: expect.stringMatching(/^[a-f\d]{64}$/u) })]);
  expect(JSON.stringify(firstJournal)).not.toContain(sourceText);

  await page.reload();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await performAccountAction(page, 15000);
  await expect(page.locator('#app-message')).toContainText('remain unconfirmed');
  const retained = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-imports:account-a');
  });
  expect(retained).toEqual(firstJournal);
  expect(drive.copySourceIds).toEqual([sourceFile.id]);
});

test('preserves the other pending Drive copy when tabs add and confirm journal entries concurrently', async ({ page }) => {
  await page.goto('/');
  const secondTab = await page.context().newPage();
  await secondTab.goto('/');
  const key = 'pending-drive-imports:parallel-account';
  type JournalEntry = { operationId: string; sourceId: string; targetFolderId: string; name: string; kind: 'import'; mayHaveSentCopy: boolean };
  await page.evaluate(async journalKey => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.setValue('settings', journalKey, []);
  }, key);
  await Promise.all([
    page.evaluate(async (input: { key: string; entry: JournalEntry }) => {
      const { indexedDb } = await import('/src/storage/indexedDb.ts');
      await indexedDb.updateValue<JournalEntry[]>('settings', input.key, current => [...(current ?? []), input.entry]);
    }, { key, entry: { operationId: 'tab-one-op', sourceId: 'source-one', targetFolderId: 'folder-account-a', name: 'One.guitardsl', kind: 'import', mayHaveSentCopy: true } }),
    secondTab.evaluate(async (input: { key: string; entry: JournalEntry }) => {
      const { indexedDb } = await import('/src/storage/indexedDb.ts');
      await indexedDb.updateValue<JournalEntry[]>('settings', input.key, current => [...(current ?? []), input.entry]);
    }, { key, entry: { operationId: 'tab-two-op', sourceId: 'source-two', targetFolderId: 'folder-account-a', name: 'Two.guitardsl', kind: 'import', mayHaveSentCopy: true } })
  ]);
  await page.evaluate(async journalKey => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.updateValue<JournalEntry[]>('settings', journalKey,
      current => (current ?? []).filter(entry => entry.operationId !== 'tab-one-op'));
  }, key);
  const journal = await secondTab.evaluate(async journalKey => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<JournalEntry[]>('settings', journalKey);
  }, key);
  expect(journal).toEqual([expect.objectContaining({ operationId: 'tab-two-op', mayHaveSentCopy: true })]);
  await secondTab.close();
});

test('a Picker recovery selection is imported as a library copy instead of opened from an old Drive session', async ({ page }) => {
  const selected = { id: 'picker-external', name: 'External score.guitardsl', mimeType: 'text/plain' };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: selected, missingFileIds: ['old-appdata-file'],
    remoteFiles: { 'picker-external': { name: selected.name, source: 'title: External source\n', version: '1' } }
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'old-appdata-file', name: 'Old external reference.guitardsl', source: 'title: Cached old source\n'
  }], { appDataState: {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['old-appdata-file'], activeDriveFileId: 'old-appdata-file', recentDriveFileIds: ['old-appdata-file']
  } });
  await waitForInitialPreviewToSettle(page);
  const dialogPromise = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.message()).toContain('not authorized for GuitarDSL');
    await dialog.accept();
  });
  await Promise.all([performAccountAction(page), dialogPromise]);
  await expect(page.locator('.drive-library-entry').filter({ hasText: selected.name })).toBeVisible();
  await expect(page.getByRole('tab', { name: selected.name })).toHaveCount(0);
  await expect(page.locator('#app-message')).toContainText('Import: 1 confirmed, 0 failed, 0 unconfirmed');
  expect(drive.copySourceIds).toEqual([selected.id]);
});

test('a Picker reauthorization of the same old external ID still copies it into the canonical library', async ({ page }) => {
  const externalId = 'old-external-reference';
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    pickerSelection: { id: externalId, name: 'External score.guitardsl', mimeType: 'text/plain' },
    forbiddenFileIdsOnce: [externalId],
    remoteFiles: { [externalId]: { name: 'External score.guitardsl', source: 'title: External source\n', version: '1' } },
    folders: { 'outside-folder': 'Shared scores' },
    driveFiles: [{ id: externalId, name: 'External score.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['outside-folder'] }]
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: externalId, name: 'External score.guitardsl', source: 'title: Cached old source\n'
  }], { appDataState: {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [externalId], activeDriveFileId: externalId, recentDriveFileIds: [externalId]
  } });
  await waitForInitialPreviewToSettle(page);
  const dialogPromise = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([performAccountAction(page), dialogPromise]);
  await expect(page.locator('.drive-library-entry').filter({ hasText: 'External score.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'External score.guitardsl' })).toHaveCount(0);
  expect(drive.copySourceIds).toEqual([externalId]);
});

test('loads nested physical folders on expansion and opens the clicked root, folder, or score in Drive', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [
      { id: 'band-folder', name: 'Band', version: '1', modifiedTime: 't1', mimeType: 'application/vnd.google-apps.folder', parents: ['folder-account-a'] },
      { id: 'live-folder', name: 'Live', version: '1', modifiedTime: 't1', mimeType: 'application/vnd.google-apps.folder', parents: ['band-folder'] },
      { id: 'nested-score', name: 'Live set.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['live-folder'] }
    ]
  });
  await page.addInitScript(() => {
    const target = window as Window & { __openedDriveUrls?: string[] };
    target.__openedDriveUrls = [];
    window.open = (url?: string | URL) => { target.__openedDriveUrls?.push(String(url)); return null; };
  });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const initialSource = await readEditorSource(page);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const band = page.locator('.drive-library-entry[data-file-id="band-folder"]');
  await expect(band).toBeVisible();
  await band.click();
  const live = page.locator('.drive-library-entry[data-file-id="live-folder"]');
  await expect(live).toBeVisible();
  await live.click();
  const score = page.locator('.drive-library-entry[data-file-id="nested-score"]');
  await expect(score).toBeVisible();

  for (const item of [page.locator('#storage-drive'), band, live, score]) {
    await item.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open in Google Drive', exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Open in Google Drive', exact: true }).click();
  }
  await expect.poll(() => page.evaluate(() => (window as Window & { __openedDriveUrls?: string[] }).__openedDriveUrls ?? [])).toEqual([
    'https://drive.google.com/drive/folders/folder-account-a',
    'https://drive.google.com/drive/folders/band-folder',
    'https://drive.google.com/drive/folders/live-folder',
    'https://drive.google.com/open?id=nested-score'
  ]);
  await expectEditorSource(page, initialSource);
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
});
test('cancels delayed Cut and Paste after tab changes or BFCache suspension and keeps Cut as one undo step', async ({ page }) => {
  await installDeferredClipboard(page);
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const firstSource = 'title: First tab\n\n[Verse]\nC | G | Am | F |\n';
  const secondSource = 'title: Second tab\n\n[Chorus]\nF | C | G | Am |\n';
  const selectAllShortcut = await page.evaluate(() => /Mac|iPhone|iPad/u.test(navigator.platform) ? 'Meta+A' : 'Control+A');
  await editor.fill(firstSource);
  await page.keyboard.press('Escape');
  await expectEditorSource(page, firstSource);
  const newName = page.waitForEvent('dialog').then(dialog => dialog.accept('Second.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await newName;
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await editor.fill(secondSource);
  await page.keyboard.press('Escape');
  await expectEditorSource(page, secondSource);
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ source: string }>
  }).__guitarDslReadTabs?.().at(-1)?.source)).toBe(secondSource);

  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  await expectEditorSource(page, firstSource);
  await editor.press(selectAllShortcut);
  await page.evaluate(() => {
    const target = window as Window & { __clipboardHoldWrite?: boolean; __clipboardWriteStarted?: boolean };
    target.__clipboardHoldWrite = true; target.__clipboardWriteStarted = false;
  });
  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Cut' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __clipboardWriteStarted?: boolean }).__clipboardWriteStarted)).toBe(true);
  await page.getByRole('tab', { name: 'Second.guitardsl' }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => (window as Window & { __releaseClipboardWrite?: () => void }).__releaseClipboardWrite?.());
  await expectEditorSource(page, secondSource);
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  await expectEditorSource(page, firstSource);

  await editor.press(selectAllShortcut);
  await page.evaluate(() => {
    const target = window as Window & { __clipboardHoldRead?: boolean; __clipboardReadStarted?: boolean };
    target.__clipboardHoldRead = true; target.__clipboardReadStarted = false;
  });
  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Paste' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __clipboardReadStarted?: boolean }).__clipboardReadStarted)).toBe(true);
  const firstRevisionBeforeBfCache = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ source: string; revision: number }>
  }).__guitarDslReadTabs?.().find(tab => tab.source.includes('title: First tab'))?.revision);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await page.evaluate(() => (window as Window & { __releaseClipboardRead?: () => void }).__releaseClipboardRead?.());
  await expect(page.getByText(/clipboard edit was deferred/i)).toBeVisible();
  await expectEditorSource(page, firstSource);
  expect(await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ source: string; revision: number }>
  }).__guitarDslReadTabs?.().find(tab => tab.source.includes('title: First tab'))?.revision)).toBe(firstRevisionBeforeBfCache);

  await editor.press(selectAllShortcut);
  await page.evaluate(() => {
    const target = window as Window & { __clipboardHoldRead?: boolean; __clipboardReadStarted?: boolean };
    target.__clipboardHoldRead = true; target.__clipboardReadStarted = false;
  });
  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Paste' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __clipboardReadStarted?: boolean }).__clipboardReadStarted)).toBe(true);
  await page.getByRole('tab', { name: 'Second.guitardsl' }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => (window as Window & { __releaseClipboardRead?: () => void }).__releaseClipboardRead?.());
  await expectEditorSource(page, secondSource);
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  await expectEditorSource(page, firstSource);

  await editor.press(selectAllShortcut);
  await page.evaluate(() => { (window as Window & { __clipboardHoldWrite?: boolean }).__clipboardHoldWrite = false; });
  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Cut' }).click();
  await expectEditorSource(page, '');
  await page.locator('#menu-edit-trigger').click();
  await page.locator('#edit-menu').getByRole('menuitem', { name: 'Undo' }).click();
  await expectEditorSource(page, firstSource);
  await page.getByRole('tab', { name: 'Second.guitardsl' }).click();
  await expectEditorSource(page, secondSource);
});

test('reconciles committed local draft baselines and ignores stale write results after BFCache restore', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expect.poll(() => readFirstWorkspaceTab(page)).toBeDefined();

  const source1 = 'title: BFCache draft one\n\n[Verse]\nC | G | Am | F |\n';
  await installOneShotDraftSaveGate(page, 'fail-now');
  await editor.fill(source1);
  await expect.poll(async () => (await readFirstWorkspaceTab(page))?.saveStatus).toBe('error');
  const beforeSave = await readFirstWorkspaceTab(page);
  expect(beforeSave).toBeDefined();
  expect(beforeSave?.persistedBase.source).not.toBe(source1);

  await installOneShotDraftSaveGate(page, 'commit-then-hold');
  await page.locator('#save-document').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateCommitted?: boolean }).__draftGateCommitted)).toBe(true);
  expect(await readFirstWorkspaceDocument(page)).toMatchObject({ source: source1, revision: beforeSave?.revision });
  await roundTripBfCache(page);
  const resumedAfterSave = await readFirstWorkspaceTab(page);
  expect(resumedAfterSave).toMatchObject({ source: source1, revision: beforeSave?.revision, persistedBase: { source: source1 }, saveStatus: 'draft' });
  await releaseDraftSaveGate(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateSettled?: boolean }).__draftGateSettled)).toBe(true);

  const source2 = 'title: BFCache draft two\n\n[Verse]\nD | A | Bm | G |\n';
  await editor.fill(source2);
  await expect.poll(async () => (await readFirstWorkspaceDocument(page))?.source).toBe(source2);
  await expect.poll(async () => (await readFirstWorkspaceTab(page))?.saveStatus).toBe('draft');

  const source3 = 'title: BFCache scheduled success\n\n[Verse]\nE | B | C#m | A |\n';
  await installOneShotDraftSaveGate(page, 'commit-then-hold');
  await editor.fill(source3);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateCommitted?: boolean }).__draftGateCommitted)).toBe(true);
  await roundTripBfCache(page);
  expect(await readFirstWorkspaceTab(page)).toMatchObject({ source: source3, persistedBase: { source: source3 }, saveStatus: 'draft' });
  await releaseDraftSaveGate(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateSettled?: boolean }).__draftGateSettled)).toBe(true);
  await expect.poll(async () => (await readFirstWorkspaceTab(page))?.saveStatus).toBe('draft');

  const source4 = 'title: BFCache scheduled retry\n\n[Verse]\nF | C | Dm | Bb |\n';
  await installOneShotDraftSaveGate(page, 'fail-then-hold');
  await editor.fill(source4);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateStarted?: boolean }).__draftGateStarted)).toBe(true);
  await roundTripBfCache(page);
  await releaseDraftSaveGate(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftGateSettled?: boolean }).__draftGateSettled)).toBe(true);
  await expect.poll(async () => (await readFirstWorkspaceDocument(page))?.source).toBe(source4);
  await expect.poll(async () => (await readFirstWorkspaceTab(page))?.saveStatus).toBe('draft');
  await expect(page.getByText('Stale scheduled write failed')).toHaveCount(0);

  await page.reload();
  await expectEditorSource(page, source4);
});

test('keeps the BFCache lock when another persisted pagehide interrupts draft reconciliation', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a']);
  await installFakeAudio(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await performAccountAction(page);
  await expect.poll(() => drive.driveFileListCount).toBeGreaterThan(0);
  await expect.poll(() => drive.driveFileListPendingCount).toBe(0);
  await page.waitForTimeout(100);
  await expect.poll(() => drive.driveFileListPendingCount).toBe(0);
  const driveListsBeforeSuspension = drive.driveFileListCount;
  await deferNextDraftBaselineRead(page);
  const preview = page.frameLocator('#score-frame');

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftBaselineReadStarted?: boolean }).__draftBaselineReadStarted)).toBe(true);

  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await releaseDraftBaselineRead(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftBaselineReadSettled?: boolean }).__draftBaselineReadSettled)).toBe(true);
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  expect(await page.evaluate(() => (window as Window & { __localListReads?: number }).__localListReads)).toBe(0);
  expect(drive.driveFileListCount).toBe(driveListsBeforeSuspension);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect.poll(() => page.evaluate(() => (window as Window & { __localListReads?: number }).__localListReads ?? 0)).toBeGreaterThan(0);
  await expect.poll(() => drive.driveFileListCount).toBeGreaterThan(driveListsBeforeSuspension);

  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: BFCache final resume\n\n[Verse]\nC | G | Am | F |\n';
  await editor.fill(source);
  await expect.poll(async () => (await readFirstWorkspaceDocument(page))?.source).toBe(source);
});

test('a non-persisted pagehide invalidates a pending BFCache draft reconciliation', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  await deferNextDraftBaselineRead(page);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftBaselineReadStarted?: boolean }).__draftBaselineReadStarted)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));

  await releaseDraftBaselineRead(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftBaselineReadSettled?: boolean }).__draftBaselineReadSettled)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  expect(await page.evaluate(() => (window as Window & { __localListReads?: number }).__localListReads)).toBe(0);
});

test('coalesces a user close with remote tab restoration while the Drive draft save is pending', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-shared'], activeDriveFileId: 'drive-shared', recentDriveFileIds: ['drive-shared']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'drive-shared', name: 'Shared.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'drive-shared': { name: 'Shared.guitardsl', source: 'title: Shared\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toBeVisible();
  const driveDraft = 'title: Preserve this Drive draft\n\n[Verse]\nAm | F |\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(driveDraft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await holdDraftSave(page);
  await page.locator('.tab-close[aria-label="Close Shared.guitardsl"]').click();
  await page.waitForFunction(() => (window as Window & { __draftSaveStarted?: boolean }).__draftSaveStarted === true);
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  drive.setAppDataState('account-a', { ...initial, openDriveFileIds: [], activeDriveFileId: null });

  // Select the local tab before changing remote state so the appData conflict
  // cannot race ahead of the user action and cover its target.
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote' }).click();
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toBeVisible();
  await expect(page.locator('#saved-state')).not.toContainText('Drive tabs could not be restored');
  await expect.poll(() => page.locator('#app-message').evaluateAll(nodes => nodes.map(node => node.textContent ?? '').join(' ')))
    .not.toContain('Could not preserve the draft while restoring Drive tabs');

  await page.evaluate(() => (window as Window & { __releaseDraftSave?: () => void }).__releaseDraftSave?.());
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const recovered = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const row = await indexedDb.getDocument({ storage: 'drive', fileId: 'drive-shared' }, 'account-a');
    return row?.source;
  });
  expect(recovered).toBe(driveDraft);
});

test('keeps an account A tab when its delayed restore close finishes after switching to account B', async ({ page }) => {
  const accountAState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-a'], activeDriveFileId: 'drive-a', recentDriveFileIds: ['drive-a']
  };
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: ['drive-b'], activeDriveFileId: 'drive-b', recentDriveFileIds: ['drive-b']
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-a', 'account-b'], {
    appDataStates: { 'account-a': accountAState, 'account-b': accountBState },
    driveFiles: [
      { id: 'drive-a', name: 'Account A song.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'drive-b', name: 'Account B song.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-b'] }
    ],
    remoteFiles: {
      'drive-a': { name: 'Account A song.guitardsl', source: 'title: Account A song\n', version: '1' },
      'drive-b': { name: 'Account B song.guitardsl', source: 'title: Account B song\n', version: '1' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  const accountATab = page.getByRole('tab', { name: 'Account A song.guitardsl' });
  await expect(accountATab).toBeVisible();
  const accountADraft = 'title: Account A recoverable draft\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(accountADraft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await performAccountAction(page);
  drive.setAppDataState('account-a', { ...accountAState, openDriveFileIds: [], activeDriveFileId: null });
  await holdDraftSave(page);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __oauthRequestCount?: number }).__oauthRequestCount)).toBe(2);
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftSaveStarted?: boolean }).__draftSaveStarted)).toBe(true);
  await expect(accountATab).toBeVisible();

  await performAccountAction(page);
  await performAccountAction(page);
  const accountBTab = page.getByRole('tab', { name: 'Account B song.guitardsl' });
  await expect(accountBTab).toBeVisible();
  await expect(accountBTab).toHaveAttribute('aria-selected', 'true');
  const tabsBeforeACompletes = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => WorkspaceTestTab[]
  }).__guitarDslReadTabs?.().map(({ identity, accountId, source, revision }) => ({ identity, accountId, source, revision })));
  const accountBStateBeforeACompletes = drive.getAppDataState('account-b');

  await page.evaluate(() => (window as Window & { __releaseDraftSave?: () => void }).__releaseDraftSave?.());
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftSaveSettled?: boolean }).__draftSaveSettled)).toBe(true);
  await expect(accountATab).toBeVisible();
  await expect(accountBTab).toHaveAttribute('aria-selected', 'true');
  const tabsAfterACompletes = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => WorkspaceTestTab[]
  }).__guitarDslReadTabs?.().map(({ identity, accountId, source, revision }) => ({ identity, accountId, source, revision })));
  expect(tabsAfterACompletes).toEqual(tabsBeforeACompletes);
  expect(drive.getAppDataState('account-b')).toEqual(accountBStateBeforeACompletes);
});

test('offline appData pending survives reload and syncs from its confirmed baseline', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-shared'], activeDriveFileId: 'drive-shared', recentDriveFileIds: ['drive-shared']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'drive-shared', name: 'Shared.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'drive-shared': { name: 'Shared.guitardsl', source: 'title: Shared\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toBeVisible();
  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.appDataState).toEqual(initial);
  const patchCountBeforeOffline = drive.appDataPatchCalls.length;

  await page.addInitScript(() => {
    if (sessionStorage.getItem('__issue186-drive-offline') === 'true') {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    }
  });
  await page.evaluate(() => {
    sessionStorage.setItem('__issue186-drive-offline', 'true');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
  });
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(async () => (await readPending() as { accountId?: string; state?: TestAppDataState } | undefined)?.accountId)
    .toBe('account-a');
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBeNull();
  const pendingBeforeReload = await readPending() as { state: TestAppDataState };
  expect(drive.appDataPatchCalls).toHaveLength(patchCountBeforeOffline);

  await page.reload();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'false');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expectEditorSource(page, /title: My song/u);
  await page.evaluate(() => {
    sessionStorage.removeItem('__issue186-drive-offline');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
  });
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();

  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect.poll(readPending).toBeUndefined();
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(drive.appDataPatchCalls).toHaveLength(patchCountBeforeOffline + 1);
  expect(drive.appDataState).toEqual(pendingBeforeReload.state);
});

test('remote unasked appData restores without a root and Later releases the sync queue', async ({ page }) => {
  const remote: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const pending: TestAppDataState = { ...remote, folderPrompt: 'deferred' };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: remote, rootFolders: { 'account-a': null }
  });
  await page.goto('/');
  await seedPendingDriveAppData(page, pending);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote' }).click();

  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await setup.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(setup).toHaveCount(0);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  })).toBeUndefined();
  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.appDataState).toEqual(remote);
  expect(drive.visibleFolderCreateCount).toBe(0);
  await expect(page.locator('#storage-drive')).toBeVisible();
});

test('remote Drive tabs fail closed when their library root is missing', async ({ page }) => {
  const remote: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: null, folderPrompt: 'deferred',
    openDriveFileIds: ['remote-score'], activeDriveFileId: 'remote-score', recentDriveFileIds: ['remote-score']
  };
  const pending: TestAppDataState = { ...remote, openDriveFileIds: [], activeDriveFileId: null };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: remote, rootFolders: { 'account-a': null }
  });
  await page.goto('/');
  const draft = 'title: Keep local draft on invalid remote library\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await seedPendingDriveAppData(page, pending);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote' }).click();

  await expect(page.locator('#saved-state')).toContainText('could not be synchronized');
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  expect((await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<{ state: TestAppDataState }>('settings', 'pending-drive-state:account-a');
  }))?.state).toEqual(pending);
  expect(await page.evaluate(async fragment => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const documents = await indexedDb.listDocuments('local');
    for (const document of documents) {
      if ((await indexedDb.getDraft(document.identity))?.source.includes(fragment)) return true;
    }
    return false;
  }, 'Keep local draft on invalid remote library')).toBe(true);
  expect(drive.visibleFolderCreateCount).toBe(0);
  expect(drive.appDataPatchCalls).toEqual([]);
  const readRestoreLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.correlationId && (record.operation === 'appdata.restore' || record.operation === 'file.list'));
  });
  await expect.poll(async () => {
    const logs = await readRestoreLogs();
    return logs.some(record => record.event === 'drive.appdata.result' && record.operation === 'appdata.restore'
        && record.outcome === 'failure')
      && logs.some(record => record.event === 'drive.http.result' && record.operation === 'file.list' && record.status === 200);
  }).toBe(true);
  const restoreLogs = await readRestoreLogs();
  const restoreResult = restoreLogs.find(record => record.event === 'drive.appdata.result'
    && record.operation === 'appdata.restore' && record.outcome === 'failure');
  const rootListRequest = restoreLogs.find(record => record.event === 'drive.http.result'
    && record.operation === 'file.list' && record.status === 200);
  expect(restoreResult?.correlationId).toBeTruthy();
  expect(restoreResult?.correlationId).toBe(rootListRequest?.correlationId);
});

test('remote deferred appData with no folder restores successfully without opening Drive tabs', async ({ page }) => {
  const remote: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: null, folderPrompt: 'deferred',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const pending: TestAppDataState = { ...remote, folderPrompt: 'unasked' };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: remote, rootFolders: { 'account-a': null }
  });
  await page.goto('/');
  await seedPendingDriveAppData(page, pending);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote' }).click();

  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  })).toBeUndefined();
  expect(drive.appDataState).toEqual(remote);
  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.visibleFolderCreateCount).toBe(0);
  await expect(page.locator('#storage-drive')).toBeVisible();
  await expect(page.locator('.drive-library-entry')).toHaveCount(0);
});

test('remote selected folder must match the verified canonical root', async ({ page }) => {
  const remote: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'stale-root-id', folderPrompt: 'deferred',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const pending: TestAppDataState = { ...remote, selectedFolderId: null };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: remote, rootFolders: { 'account-a': { id: 'verified-root-id' } }
  });
  await page.goto('/');
  await seedPendingDriveAppData(page, pending);
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Reload remote' }).click();

  await expect(page.locator('#saved-state')).toContainText('could not be synchronized');
  expect((await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue<{ state: TestAppDataState }>('settings', 'pending-drive-state:account-a');
  }))?.state).toEqual(pending);
  expect(drive.rootMarkerPatchIds).toEqual([]);
  expect(drive.appDataPatchCalls).toEqual([]);
});

test('local-only tab and draft changes do not PATCH unchanged Drive appData', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], { appDataState: initial });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');

  const create = page.waitForEvent('dialog').then(dialog => dialog.accept('Local-only.guitardsl'));
  await page.locator('#new-score').click();
  await create;
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Local-only edit\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.waitForTimeout(1_100);

  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.getAppDataState('account-a')).toEqual(initial);
});

test('rebases an appData metadata-only change and saves the latest desired state once', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-rebase', name: 'Rebase.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-rebase': { name: 'Rebase.guitardsl', source: 'title: Baseline\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-rebase"]').click();
  await expect(page.getByRole('tab', { name: 'Rebase.guitardsl' })).toBeVisible();

  // The remote JSON remains the confirmed baseline; only its metadata version advances.
  drive.setAppDataState('account-a', initial);
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => drive.getAppDataState('account-a')?.openDriveFileIds).toEqual(['score-rebase']);
  expect(drive.appDataPatchCalls[0]).toMatchObject({
    openDriveFileIds: ['score-rebase'], activeDriveFileId: 'score-rebase', recentDriveFileIds: ['score-rebase']
  });
});

test('a preflight 503 leaves send evidence empty and an online retry syncs without a conflict', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-preflight-online', name: 'Preflight online.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-preflight-online': { name: 'Preflight online.guitardsl', source: 'title: Preflight online\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  drive.failNextAppDataMetadataReads(3, 503);
  await page.locator('.drive-library-entry[data-file-id="score-preflight-online"]').click();
  await expect(page.getByRole('tab', { name: 'Preflight online.guitardsl' })).toBeVisible();
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBe('score-preflight-online');
  await expect.poll(() => drive.appDataMetadataFailureRemaining).toBe(0);
  expect(await readPending()).toMatchObject({ confirmedBaseline: initial, lastPossiblySent: null,
    state: { activeDriveFileId: 'score-preflight-online' } });
  expect(drive.getAppDataState('account-a')).toEqual(initial);
  expect(drive.appDataPatchCalls).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(readPending).toBeUndefined();
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[0]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a preflight 503 pending desired survives reload and reconnect without a conflict', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-preflight-reload', name: 'Preflight reload.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-preflight-reload': { name: 'Preflight reload.guitardsl', source: 'title: Preflight reload\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  drive.failNextAppDataMetadataReads(3, 503);
  await page.locator('.drive-library-entry[data-file-id="score-preflight-reload"]').click();
  await expect(page.getByRole('tab', { name: 'Preflight reload.guitardsl' })).toBeVisible();
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(() => drive.appDataMetadataFailureRemaining).toBe(0);
  expect(await readPending()).toMatchObject({ confirmedBaseline: initial, lastPossiblySent: null,
    state: { activeDriveFileId: 'score-preflight-reload' } });
  expect(drive.appDataPatchCalls).toEqual([]);

  await page.reload();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Preflight reload.guitardsl' })).toBeVisible();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(readPending).toBeUndefined();
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[0]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a preflight 401 leaves send evidence empty and reconnects safely', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-preflight-401', name: 'Preflight 401.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-preflight-401': { name: 'Preflight 401.guitardsl', source: 'title: Preflight 401\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  drive.failNextAppDataMetadataReads(1, 401);
  await page.locator('.drive-library-entry[data-file-id="score-preflight-401"]').click();
  await expect(page.getByRole('tab', { name: 'Preflight 401.guitardsl' })).toBeVisible();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'reauth');
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(await readPending()).toMatchObject({ confirmedBaseline: initial, lastPossiblySent: null,
    state: { activeDriveFileId: 'score-preflight-401' } });
  expect(drive.appDataPatchCalls).toEqual([]);

  await performAccountAction(page);
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(readPending).toBeUndefined();
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[0]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a definite PATCH 401 clears only its attempt evidence before reconnect', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-a'], {
    appDataState: initial, failAppDataPatchCount: 1, appDataPatchFailureStatus: 401,
    driveFiles: [{ id: 'score-patch-401', name: 'PATCH 401.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-patch-401': { name: 'PATCH 401.guitardsl', source: 'title: PATCH 401\n', version: '1' } }
  });
  await connectAndOpenDriveScore(page, 'score-patch-401', 'PATCH 401.guitardsl');
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'reauth');
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  const desired = drive.appDataPatchCalls[0]!;
  expect(await readPending()).toMatchObject({ confirmedBaseline: initial, lastPossiblySent: null, state: desired });
  expect(drive.getAppDataState('account-a')).toEqual(initial);

  await performAccountAction(page);
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect.poll(readPending).toBeUndefined();
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[1]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a failed beforePatch journal write sends no PATCH and leaves pending desired without send evidence', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-journal-failure', name: 'Journal failure.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-journal-failure': { name: 'Journal failure.guitardsl', source: 'title: Journal failure\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const originalSetValue = indexedDb.setValue.bind(indexedDb);
    Object.defineProperty(indexedDb, 'setValue', { configurable: true, value: async (storeName: string, key: string, value: unknown) => {
      if (storeName === 'settings' && key.startsWith('pending-drive-state:')
        && (value as { lastPossiblySent?: unknown } | undefined)?.lastPossiblySent !== null) {
        throw new Error('simulated send-evidence journal failure');
      }
      return originalSetValue(storeName as never, key, value);
    } });
  });
  await page.locator('.drive-library-entry[data-file-id="score-journal-failure"]').click();
  await expect(page.getByRole('tab', { name: 'Journal failure.guitardsl' })).toBeVisible();
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBe('score-journal-failure');
  expect(await readPending()).toMatchObject({ confirmedBaseline: initial, lastPossiblySent: null,
    state: { activeDriveFileId: 'score-journal-failure' } });
  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.getAppDataState('account-a')).toEqual(initial);
});

test('a failed newer C preflight keeps earlier possibly-sent B evidence until recovery', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['score-a'], activeDriveFileId: 'score-a', recentDriveFileIds: ['score-a']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, holdAppDataPatch: true, appDataPatchMode: 'applied-readback-failure', appDataReadbackFailureCount: 3,
    driveFiles: [
      { id: 'score-a', name: 'A.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-b', name: 'B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-c', name: 'C.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }
    ],
    remoteFiles: {
      'score-a': { name: 'A.guitardsl', source: 'title: A\n', version: '1' },
      'score-b': { name: 'B.guitardsl', source: 'title: B\n', version: '1' },
      'score-c': { name: 'C.guitardsl', source: 'title: C\n', version: '1' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.getByRole('tab', { name: 'A.guitardsl' }).click();
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-b"]').click();
  await drive.appDataPatchStarted;
  drive.armAppDataMetadataRead();
  drive.releaseAppDataPatch();
  await drive.appDataMetadataReadStarted;
  await page.locator('.drive-library-entry[data-file-id="score-c"]').click();
  await expect(page.getByRole('tab', { name: 'C.guitardsl' })).toBeVisible();
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBe('score-c');
  drive.failAppDataMetadataReadsAfter(2, 3, 503);
  drive.releaseAppDataMetadataRead();
  await expect.poll(() => drive.appDataMetadataFailureRemaining).toBe(0);
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBe('score-c');
  expect(await readPending()).toMatchObject({ lastPossiblySent: { activeDriveFileId: 'score-b' },
    state: { activeDriveFileId: 'score-c' } });
  expect(drive.appDataPatchCalls).toHaveLength(1);
  expect(drive.getAppDataState('account-a')).toMatchObject({ activeDriveFileId: 'score-b' });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect.poll(readPending).toBeUndefined();
  await expect.poll(() => drive.getAppDataState('account-a')).toMatchObject({ activeDriveFileId: 'score-c' });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('recognizes an appData update already present remotely without another PATCH', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const desired: TestAppDataState = {
    ...initial, openDriveFileIds: ['score-already-saved'], activeDriveFileId: 'score-already-saved',
    recentDriveFileIds: ['score-already-saved']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-already-saved', name: 'Already saved.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-already-saved': { name: 'Already saved.guitardsl', source: 'title: Saved\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-already-saved"]').click();
  await expect(page.getByRole('tab', { name: 'Already saved.guitardsl' })).toBeVisible();
  drive.setAppDataState('account-a', desired);

  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(desired);
  await page.waitForTimeout(1_100);
  expect(drive.appDataPatchCalls).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('keeps a real appData content conflict pending until the user chooses', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const remoteConflict: TestAppDataState = { ...initial, selectedFolderId: 'another-root' };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-conflict', name: 'Conflict.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-conflict': { name: 'Conflict.guitardsl', source: 'title: Saved\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-conflict"]').click();
  await expect(page.getByRole('tab', { name: 'Conflict.guitardsl' })).toBeVisible();
  drive.setAppDataState('account-a', remoteConflict);

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  expect(drive.appDataPatchCalls).toEqual([]);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(pending).toMatchObject({ schemaVersion: 2, accountId: 'account-a' });

  await dialog.getByRole('button', { name: 'Keep this device’s settings' }).click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(() => drive.getAppDataState('account-a')?.openDriveFileIds).toEqual(['score-conflict']);
  expect(drive.appDataPatchCalls[0]).toMatchObject({ openDriveFileIds: ['score-conflict'], activeDriveFileId: 'score-conflict' });

  const readAppDataWriteLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.category === 'DriveAppData' && record.operation === 'appdata.write');
  });
  await expect.poll(async () => {
    const logs = await readAppDataWriteLogs();
    return logs.some(record => record.stage === 'selection' && record.code === 'conflict'
      && record.appDataChoice === 'local')
      && logs.some(record => record.stage === 'recovery' && record.outcome === 'success');
  }).toBe(true);
  const appDataLogs = await readAppDataWriteLogs();
  const shown = appDataLogs.find(record => record.stage === 'notification' && record.noticeDecision === 'displayed'
    && record.code === 'conflict');
  const selection = appDataLogs.find(record => record.stage === 'selection' && record.code === 'conflict'
    && record.appDataChoice === 'local');
  const recovered = appDataLogs.find(record => record.stage === 'recovery' && record.outcome === 'success');
  expect(shown?.correlationId).toBeTruthy();
  expect(selection?.correlationId).toBe(shown?.correlationId);
  expect(recovered?.correlationId).toBe(shown?.correlationId);
  const correlatedLogs = JSON.stringify(appDataLogs.filter(record => record.correlationId === shown?.correlationId));
  for (const privateValue of ['account-a', 'folder-account-a', 'score-conflict']) {
    expect(correlatedLogs).not.toContain(privateValue);
  }
});

test('an applied intermediate appData PATCH with one failed readback advances only the latest state', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['score-a'], activeDriveFileId: 'score-a', recentDriveFileIds: ['score-a']
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, holdAppDataPatch: true, appDataPatchMode: 'applied-readback-failure', appDataReadbackFailureCount: 1,
    driveFiles: [
      { id: 'score-a', name: 'A.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-b', name: 'B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-c', name: 'C.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }
    ],
    remoteFiles: {
      'score-a': { name: 'A.guitardsl', source: 'title: A\n', version: '1' },
      'score-b': { name: 'B.guitardsl', source: 'title: B\n', version: '1' },
      'score-c': { name: 'C.guitardsl', source: 'title: C\n', version: '1' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'A.guitardsl' })).toBeVisible();
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-b"]').click();
  await expect(page.getByRole('tab', { name: 'B.guitardsl' })).toBeVisible();
  await drive.appDataPatchStarted;
  drive.armAppDataMetadataRead();
  drive.releaseAppDataPatch();
  await drive.appDataMetadataReadStarted;

  await page.locator('.drive-library-entry[data-file-id="score-c"]').click();
  await expect(page.getByRole('tab', { name: 'C.guitardsl' })).toBeVisible();
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(async () => (await readPending() as { state?: TestAppDataState } | undefined)?.state?.activeDriveFileId)
    .toBe('score-c');
  expect(await readPending()).toMatchObject({ lastPossiblySent: { openDriveFileIds: ['score-a', 'score-b'], activeDriveFileId: 'score-b' },
    state: { openDriveFileIds: ['score-a', 'score-b', 'score-c'], activeDriveFileId: 'score-c' } });
  drive.releaseAppDataMetadataRead();

  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => drive.getAppDataState('account-a')).toMatchObject({
    openDriveFileIds: ['score-a', 'score-b', 'score-c'], activeDriveFileId: 'score-c'
  });
  expect(drive.appDataPatchCalls[0]).toMatchObject({ openDriveFileIds: ['score-a', 'score-b'], activeDriveFileId: 'score-b' });
  expect(drive.appDataPatchCalls[1]).toMatchObject({ openDriveFileIds: ['score-a', 'score-b', 'score-c'], activeDriveFileId: 'score-c' });
  await expect.poll(readPending).toBeUndefined();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);

  const readAllLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  await expect.poll(async () => (await readAllLogs()).some(record => record.category === 'DriveAppData'
    && record.operation === 'appdata.write' && record.stage === 'recovery' && record.outcome === 'success')).toBe(true);
  const allLogs = await readAllLogs();
  const appDataLogs = allLogs.filter(record => record.category === 'DriveAppData');
  const recovery = appDataLogs.find(record => record.operation === 'appdata.write' && record.stage === 'recovery'
    && record.outcome === 'success' && record.correlationId);
  expect(recovery?.correlationId).toBeTruthy();
  expect(appDataLogs.some(record => record.operation === 'appdata.write' && record.outcome === 'started'
    && record.correlationId === recovery?.correlationId)).toBe(true);
  expect(allLogs.some(record => record.event === 'drive.http.result' && record.method === 'PATCH'
    && record.correlationId === recovery?.correlationId)).toBe(true);
  const correlatedLogs = JSON.stringify(allLogs.filter(record => record.correlationId === recovery?.correlationId));
  for (const privateValue of ['account-a', 'folder-account-a', 'score-a', 'score-b', 'score-c']) {
    expect(correlatedLogs).not.toContain(privateValue);
  }
});

test('a stale appData conflict keeps the confirmed baseline and asks before syncing the latest desired state', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const remoteX: TestAppDataState = { ...initial, selectedFolderId: 'remote-x' };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [
      { id: 'score-b', name: 'B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'score-c', name: 'C.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }
    ],
    remoteFiles: {
      'score-b': { name: 'B.guitardsl', source: 'title: B\n', version: '1' },
      'score-c': { name: 'C.guitardsl', source: 'title: C\n', version: '1' }
    }
  });
  await page.goto('/');
  await performAccountAction(page);
  drive.armAppDataMetadataRead();
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-b"]').click();
  await drive.appDataMetadataReadStarted;
  await page.locator('.drive-library-entry[data-file-id="score-c"]').click();
  await page.getByRole('tab', { name: 'B.guitardsl' }).click();
  drive.setAppDataState('account-a', remoteX);
  drive.releaseAppDataMetadataRead();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect(drive.appDataPatchCalls).toEqual([]);
  expect(drive.getAppDataState('account-a')).toEqual(remoteX);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(pending).toMatchObject({ state: {
    openDriveFileIds: ['score-b', 'score-c'], activeDriveFileId: 'score-b'
  } });
});

test('an unapplied appData 500 stays pending until an explicit local choice', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, appDataPatchMode: 'unapplied-500',
    driveFiles: [{ id: 'score-unknown-a', name: 'Unknown A.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-unknown-a': { name: 'Unknown A.guitardsl', source: 'title: A\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-unknown-a"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(initial);

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  expect(drive.appDataPatchCalls).toHaveLength(1);
  await conflict.getByRole('button', { name: 'Keep this device’s settings', exact: true }).click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[1]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(pending).toBeUndefined();
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
});

test('PWA update flushing does not resend an uncertain appData PATCH before local choice', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, appDataPatchMode: 'unapplied-500',
    driveFiles: [{ id: 'score-pwa-unknown', name: 'PWA unknown.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-pwa-unknown': { name: 'PWA unknown.guitardsl', source: 'title: PWA unknown\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-pwa-unknown"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);

  const preparation = page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.prepareForReload();
  });
  const conflict = page.getByRole('dialog');
  await expect(conflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  expect(drive.appDataPatchCalls).toHaveLength(1);
  await conflict.getByRole('button', { name: 'Keep this device’s settings', exact: true }).click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(drive.appDataPatchCalls[1]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => preparation).toMatchObject({ ok: true });
  expect(drive.appDataPatchCalls).toHaveLength(2);
});

test('an applied appData update with failed readback is confirmed later without a second PATCH', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, appDataPatchMode: 'applied-readback-failure',
    driveFiles: [{ id: 'score-unknown-b', name: 'Unknown B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-unknown-b': { name: 'Unknown B.guitardsl', source: 'title: B\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-unknown-b"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  const desired = drive.appDataPatchCalls[0]!;
  await expect.poll(() => drive.getAppDataState('account-a')).toEqual(desired);
  const readLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  await expect.poll(async () => (await readLogs()).some(record => record.event === 'drive.appdata.result'
    && record.operation === 'appdata.write' && record.outcome === 'unavailable')).toBe(true);

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  await expect.poll(readPending).toBeUndefined();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(drive.appDataPatchCalls).toHaveLength(1);
  expect(drive.getAppDataState('account-a')).toEqual(desired);
});

test('appData readback 401 keeps write uncertainty, auth state, status, and correlation', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, appDataPatchMode: 'applied-readback-failure',
    appDataReadbackFailureCount: 1, appDataReadbackFailureStatus: 401,
    driveFiles: [{ id: 'score-readback-401', name: 'Readback 401.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-readback-401': { name: 'Readback 401.guitardsl', source: 'title: Readback 401\n', version: '1' } }
  });
  await page.clock.install();
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-readback-401"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(async () => page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.snapshot().driveStatus;
  })).toBe('reauth');
  expect(drive.appDataPatchCalls).toHaveLength(1);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  const readLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  expect(pending).toMatchObject({ schemaVersion: 2, accountId: 'account-a', confirmedBaseline: initial,
    lastPossiblySent: drive.appDataPatchCalls[0], state: drive.appDataPatchCalls[0] });
  await expect.poll(async () => (await readLogs()).some(record => record.event === 'drive.http.result'
    && record.operation === 'appdata.read' && record.status === 401 && record.outcome === 'failure')).toBe(true);
  await expect.poll(async () => (await readLogs()).some(record => record.event === 'drive.appdata.result'
    && record.operation === 'appdata.write' && record.stage === 'notification' && record.noticeDecision === 'not-due'
    && record.code === 'expired')).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    return workspaceRuntimeController.snapshot().driveStatus;
  })).toBe('reauth');
  await page.clock.runFor(30_000);
  await page.clock.runFor(150);
  await expect.poll(async () => (await readLogs()).some(record => record.event === 'drive.appdata.result'
    && record.operation === 'appdata.write' && record.stage === 'notification' && record.noticeDecision === 'displayed'
    && record.noticeKind === 'warning-toast' && record.code === 'expired' && record.status === 401
    && record.pending === true && record.unknownOutcome === true)).toBe(true);
  const notice = (await readLogs()).find(record => record.event === 'drive.appdata.result'
    && record.operation === 'appdata.write' && record.stage === 'notification' && record.noticeDecision === 'displayed'
    && record.status === 401);
  expect(notice?.correlationId).toBeTruthy();
  expect((await readLogs()).some(record => record.event === 'drive.http.result'
    && record.operation === 'appdata.read' && record.status === 401
    && record.correlationId === notice?.correlationId)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(100);
  expect(drive.appDataPatchCalls).toHaveLength(1);
});

test('persists appData warning suppression across reload and logs each safe cause once per session', async ({ page }, testInfo) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, appDataPatchMode: 'unapplied-500', appDataUnappliedPatchCount: 2,
    driveFiles: [{ id: 'score-notice', name: 'Notice.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-notice': { name: 'Notice.guitardsl', source: 'title: Notice\n', version: '1' } }
  });
  await page.clock.install();
  await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: true }));
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-notice"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);

  const readPending = () => page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  const readAppDataLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  await expect.poll(async () => (await readPending() as { schemaVersion?: number } | undefined)?.schemaVersion).toBe(2);
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
  await page.clock.runFor(30_000);
  await expect(page.locator('#app-message[data-kind="warning"]')).toBeVisible();
  await page.locator('#app-message[data-kind="warning"]').screenshot({ path: testInfo.outputPath('appdata-warning.png') });
  await page.clock.runFor(150);
  const pendingBeforeReload = await readPending() as { firstUnsyncedAt: number; lastNotifiedCause: string };
  expect(pendingBeforeReload.lastNotifiedCause).toBe('unknown');
  await expect.poll(async () => (await readAppDataLogs()).some(record => record.event === 'drive.appdata.result'
    && record.stage === 'notification'
    && record.noticeDecision === 'displayed')).toBe(true);
  const firstLogs = await readAppDataLogs();
  const displayed = firstLogs.filter(record => record.event === 'drive.appdata.result'
    && record.stage === 'notification' && record.noticeDecision === 'displayed');
  expect(displayed).toHaveLength(1);
  const displayedCorrelation = displayed[0]?.correlationId;
  const displayedSessionId = displayed[0]?.sessionId;
  expect(displayedCorrelation).toBeTruthy();
  expect(displayedSessionId).toBeTruthy();
  expect(firstLogs.some(record => record.operation === 'appdata.write' && record.outcome === 'started'
    && record.correlationId === displayedCorrelation)).toBe(true);
  expect(firstLogs.some(record => record.event === 'drive.http.result' && record.correlationId === displayedCorrelation)).toBe(true);
  const correlatedLogs = JSON.stringify(firstLogs.filter(record => record.correlationId === displayedCorrelation));
  for (const privateValue of ['account-a', 'folder-account-a', 'score-notice', 'Notice.guitardsl']) {
    expect(correlatedLogs).not.toContain(privateValue);
  }

  await page.reload();
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'false');
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const reconnectConflict = page.getByRole('dialog');
  await expect(reconnectConflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  expect(drive.appDataPatchCalls).toHaveLength(1);
  await reconnectConflict.getByRole('button', { name: 'Keep this device’s settings', exact: true }).click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(2);
  await page.clock.runFor(5_000);
  const retryConflict = page.getByRole('dialog');
  await expect(retryConflict.getByRole('heading', { name: 'Review Google Drive settings' })).toBeVisible();
  const pendingAfterRetry = await readPending() as { firstUnsyncedAt: number; lastNotifiedCause: string };
  expect(pendingAfterRetry.firstUnsyncedAt).toBe(pendingBeforeReload.firstUnsyncedAt);
  expect(pendingAfterRetry.lastNotifiedCause).toBe(pendingBeforeReload.lastNotifiedCause);
  await retryConflict.getByRole('button', { name: 'Reload remote', exact: true }).click();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'connected');
  await expect.poll(async () => (await readAppDataLogs()).some(record => record.event === 'drive.appdata.result'
    && record.stage === 'notification'
    && record.noticeDecision === 'duplicate-cause')).toBe(true);
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
  expect(await readPending()).toBeUndefined();
  const allAppDataLogs = await readAppDataLogs();
  const allDisplayed = allAppDataLogs.filter(record => record.event === 'drive.appdata.result'
    && record.stage === 'notification' && record.noticeDecision === 'displayed'
    && (record.noticeKind === 'warning-toast' || record.noticeKind === 'error-toast'));
  const displayedCausesBySession = new Set(allDisplayed.map(record => `${record.sessionId}:${record.code}`));
  expect(displayedCausesBySession.size).toBe(allDisplayed.length);
  expect(allAppDataLogs.some(record => record.event === 'drive.appdata.result'
    && record.stage === 'notification' && record.noticeDecision === 'duplicate-cause'
    && record.sessionId !== displayedSessionId)).toBe(true);
});

test('an explicit appData choice shows a terminal failure immediately', async ({ page }) => {
  const remote: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: null, folderPrompt: 'unasked',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: remote, rootFolders: { 'account-a': null }, failAppDataPatchCount: 1
  });
  await page.goto('/');
  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByRole('heading', { name: 'Set up the GuitarDSL Library?' })).toBeVisible();
  await setup.getByRole('button', { name: 'Later', exact: true }).click();

  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect(page.locator('#app-message[data-kind="error"]')).toBeVisible();
  expect(drive.appDataPatchCalls).toHaveLength(1);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  }) as { schemaVersion: number; state: TestAppDataState; lastNotifiedCause: string };
  expect(pending).toMatchObject({ schemaVersion: 2, state: { folderPrompt: 'deferred' }, lastNotifiedCause: 'http-4xx' });
  const readLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  await expect.poll(async () => (await readLogs()).some(record => record.stage === 'notification'
    && record.noticeDecision === 'displayed' && record.code === 'http-4xx')).toBe(true);
  const logs = await readLogs();
  const notice = logs.find(record => record.stage === 'notification' && record.noticeDecision === 'displayed'
    && record.code === 'http-4xx');
  expect(notice?.correlationId).toBeTruthy();
  expect(logs.some(record => record.operation === 'appdata.write' && record.outcome === 'started'
    && record.correlationId === notice?.correlationId)).toBe(true);
});

test('duplicate Drive appData records one diagnostic without a user notice or deletion', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial, duplicateAppData: true,
    driveFiles: [{ id: 'score-duplicate', name: 'Duplicate.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-duplicate': { name: 'Duplicate.guitardsl', source: 'title: Duplicate\n', version: '1' } }
  });
  let appDataDeleteCount = 0;
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'DELETE' && url.pathname.includes('/drive/v3/files/app-state-')) appDataDeleteCount += 1;
  });
  const readLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  const duplicateWarnings = async () => (await readLogs()).filter(record => record.stage === 'decision'
    && record.code === 'conflict' && record.count === 2);
  await page.goto('/');
  await performAccountAction(page);
  await expect.poll(async () => (await duplicateWarnings()).length).toBe(1);
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-duplicate"]').click();
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(async () => (await duplicateWarnings()).length).toBe(1);
  await expect(page.locator('#app-message[data-kind="error"], #app-message[data-kind="warning"]')).toHaveCount(0);
  expect(drive.appDataCreateCount).toBe(0);
  expect(appDataDeleteCount).toBe(0);
});

test('an appData pending write released during BFCache cannot PATCH until the page resumes', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'score-lifecycle', name: 'Lifecycle.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'score-lifecycle': { name: 'Lifecycle.guitardsl', source: 'title: Lifecycle\n', version: '1' } }
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const target = window as Window & {
      __holdAppDataPendingWrite?: boolean; __appDataPendingWriteStarted?: boolean;
      __appDataPendingWriteSettled?: boolean; __releaseAppDataPendingWrite?: () => void;
    };
    const original = indexedDb.setValue.bind(indexedDb) as <T>(store: 'settings' | 'sessions', key: string, value: T) => Promise<void>;
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__holdAppDataPendingWrite = true;
    target.__appDataPendingWriteStarted = false;
    target.__appDataPendingWriteSettled = false;
    target.__releaseAppDataPendingWrite = release;
    indexedDb.setValue = async <T>(store: 'settings' | 'sessions', key: string, value: T) => {
      if (store === 'settings' && key === 'pending-drive-state:account-a' && !held && target.__holdAppDataPendingWrite) {
        held = true;
        target.__appDataPendingWriteStarted = true;
        await gate;
      }
      await original(store, key, value);
      if (held && key === 'pending-drive-state:account-a') target.__appDataPendingWriteSettled = true;
    };
  });
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="score-lifecycle"]').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __appDataPendingWriteStarted?: boolean }).__appDataPendingWriteStarted)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => (window as Window & { __releaseAppDataPendingWrite?: () => void }).__releaseAppDataPendingWrite?.());
  await expect.poll(() => page.evaluate(() => (window as Window & { __appDataPendingWriteSettled?: boolean }).__appDataPendingWriteSettled)).toBe(true);
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  expect(drive.appDataPatchCalls).toEqual([]);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect.poll(() => drive.appDataPatchCalls.length).toBe(1);
  await expect.poll(() => drive.getAppDataState('account-a')?.openDriveFileIds).toEqual(['score-lifecycle']);
  const pending = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getValue('settings', 'pending-drive-state:account-a');
  });
  expect(pending).toBeUndefined();
});

test('reopening Drive scores compares stable content with the saved baseline and draft', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const savedSource = 'title: Saved baseline\n';
  const draftSource = 'title: Local draft\n';
  const remoteConflict = 'title: Third-party edit\n';
  const remoteFiles = {
    'reopen-metadata': { name: 'Metadata.guitardsl', source: savedSource, version: '2' },
    'reopen-desired': { name: 'Desired.guitardsl', source: draftSource, version: '2' },
    'reopen-conflict': { name: 'Conflict.guitardsl', source: remoteConflict, version: '2' }
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: Object.entries(remoteFiles).map(([id, remote]) => ({
      id, name: remote.name, version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a']
    })),
    remoteFiles
  });
  await page.goto('/');
  await seedDriveSessions(page, Object.entries(remoteFiles).map(([fileId, remote]) => ({
    accountId: 'account-a', fileId, name: remote.name, source: savedSource, draftSource, version: '1'
  })), { appDataState: initial });
  await performAccountAction(page);
  await page.locator('#storage-drive').click();

  const readStored = (fileId: string) => page.evaluate(async id => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const identity = { storage: 'drive' as const, fileId: id };
    return {
      saved: await indexedDb.getSavedDocument(identity, 'account-a'),
      draft: await indexedDb.getDraft(identity, 'account-a')
    };
  }, fileId);

  await page.locator('.drive-library-entry[data-file-id="reopen-metadata"]').click();
  await expect(page.getByRole('tab', { name: 'Metadata.guitardsl' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await readStored('reopen-metadata')).toMatchObject({
    saved: { source: savedSource, driveVersion: '2', driveModifiedTime: 't2' },
    draft: { source: draftSource }
  });
  await expectEditorSource(page, draftSource);

  await page.locator('.drive-library-entry[data-file-id="reopen-desired"]').click();
  await expect(page.getByRole('tab', { name: 'Desired.guitardsl' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await readStored('reopen-desired')).toMatchObject({
    saved: { source: draftSource, driveVersion: '2', driveModifiedTime: 't2' }, draft: undefined
  });

  await page.locator('.drive-library-entry[data-file-id="reopen-conflict"]').click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Drive version conflict' })).toBeVisible();
  expect(await readStored('reopen-conflict')).toMatchObject({
    saved: { source: savedSource, driveVersion: '1' }, draft: { source: draftSource }
  });
  expect(drive.patchCalls).toEqual([]);
  expect(drive.scoreCreateCount).toBe(0);
  expect(remoteFiles['reopen-conflict'].source).toBe(remoteConflict);
});

test('a new Drive draft without a saved baseline opens the conflict choices', async ({ page }) => {
  const initial: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    appDataState: initial,
    driveFiles: [{ id: 'orphan-draft', name: 'Orphan.guitardsl', version: '2', modifiedTime: 't2', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'orphan-draft': { name: 'Orphan.guitardsl', source: 'title: Remote X\n', version: '2' } }
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'orphan-draft', name: 'Orphan.guitardsl',
    source: 'title: Old saved\n', draftSource: 'title: New local draft\n', version: '1'
  }], { appDataState: initial });
  await page.evaluate(async () => {
    const opening = indexedDB.open('guitardsl-workspace', 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const tx = db.transaction('documents', 'readwrite');
    const store = tx.objectStore('documents');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
    const request = store.getAll();
    request.onsuccess = () => {
      const rows = request.result as Array<{ key: string; identity: { fileId: string } }>;
      const row = rows.find(value => value.identity.fileId === 'orphan-draft');
      if (row) store.delete(row.key);
    };
    await done;
    db.close();
  });
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="orphan-draft"]').click();

  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Drive version conflict' })).toBeVisible();
  const stored = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const identity = { storage: 'drive' as const, fileId: 'orphan-draft' };
    return { saved: await indexedDb.getSavedDocument(identity, 'account-a'), draft: await indexedDb.getDraft(identity, 'account-a') };
  });
  expect(stored.saved).toBeUndefined();
  expect(stored.draft).toMatchObject({ source: 'title: New local draft\n' });
  expect(drive.patchCalls).toEqual([]);
  expect(drive.scoreCreateCount).toBe(0);
});

test('handles concurrent tab closes without dropping drafts while concurrent Drive opens share one tab', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], {
    driveFiles: [{ id: 'drive-shared', name: 'Shared.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'drive-shared': { name: 'Shared.guitardsl', source: 'title: Shared\n', version: '1' } }
  });
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const sources = [
    'title: First draft\n\n[Verse]\nC | G |\n',
    'title: Second draft\n\n[Verse]\nAm | F |\n',
    'title: Third draft\n\n[Verse]\nG | C |\n'
  ];
  await editor.fill(sources[0]!);
  await expectEditorSource(page, sources[0]!);
  const secondPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Second.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click(); await secondPrompt;
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await editor.fill(sources[1]!);
  await expectEditorSource(page, sources[1]!);
  const thirdPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Third.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click(); await thirdPrompt;
  await expect(page.getByRole('tab', { name: 'Third.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await editor.fill(sources[2]!);
  await expectEditorSource(page, sources[2]!);

  await holdDraftSave(page);
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.tab-close[aria-label="Close Untitled.guitardsl"]')?.click();
    document.querySelector<HTMLButtonElement>('.tab-close[aria-label="Close Second.guitardsl"]')?.click();
  });
  await page.waitForFunction(() => (window as Window & { __draftSaveStarted?: boolean }).__draftSaveStarted === true);
  await page.evaluate(() => (window as Window & { __releaseDraftSave?: () => void }).__releaseDraftSave?.());
  await expect(page.locator('#open-tabs').getByRole('tab')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Third.guitardsl' })).toBeVisible();
  const recoveredDrafts = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return Promise.all((await indexedDb.listDocuments('local')).map(async row => ({
      name: row.name, source: (await indexedDb.getDocument(row.identity))?.source
    })));
  });
  expect(recoveredDrafts.find(row => row.name === 'Untitled.guitardsl')?.source).toBe(sources[0]);
  expect(recoveredDrafts.find(row => row.name === 'Second.guitardsl')?.source).toBe(sources[1]);
  expect(recoveredDrafts.find(row => row.name === 'Third.guitardsl')?.source).toBe(sources[2]);

  await performAccountAction(page);
  await expect(page.locator('#drive-file-items .file-item').filter({ hasText: 'Shared.guitardsl' })).toBeVisible();
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const original = indexedDb.getSavedDocument.bind(indexedDb);
    const target = window as Window & { __savedDocumentReads?: number; __releaseSavedDocumentReads?: () => void };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__savedDocumentReads = 0;
    target.__releaseSavedDocumentReads = release;
    indexedDb.getSavedDocument = async (...args) => {
      target.__savedDocumentReads = (target.__savedDocumentReads ?? 0) + 1;
      await gate;
      return original(...args);
    };
  });
  await page.locator('#drive-file-items .file-item').filter({ hasText: 'Shared.guitardsl' }).evaluate(element => {
    (element as HTMLElement).click(); (element as HTMLElement).click();
  });
  await page.waitForFunction(() => (window as Window & { __savedDocumentReads?: number }).__savedDocumentReads !== undefined
    && (window as Window & { __savedDocumentReads?: number }).__savedDocumentReads! >= 2);
  await page.evaluate(() => (window as Window & { __releaseSavedDocumentReads?: () => void }).__releaseSavedDocumentReads?.());
  await expect(page.getByRole('tab', { name: 'Shared.guitardsl' })).toHaveCount(1);
});

test('shows both Explorer roots and opens root and tab menus from Shift+F10', async ({ page }) => {
  await page.goto('/');
  const localSection = page.locator('[data-storage-section="local"]');
  const driveSection = page.locator('[data-storage-section="drive"]');
  await expect(localSection).toBeVisible();
  await expect(driveSection).toBeVisible();
  await page.getByRole('button', { name: 'Collapse On this device' }).click();
  await expect(page.locator('#local-storage-content')).toBeHidden();
  await expect(driveSection).toBeVisible();
  await page.getByRole('button', { name: 'Expand On this device' }).click();
  await expect(page.locator('#local-storage-content')).toBeVisible();

  const localRoot = page.locator('#storage-local');
  await localRoot.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'New score' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Import file' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(localRoot).toBeFocused();

  const driveRoot = page.locator('#storage-drive');
  await driveRoot.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Connect to Google Drive' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(driveRoot).toBeFocused();

  const file = page.locator('#file-items .file-item').first();
  await file.click({ button: 'right' });
  await expect(page.locator('#context-menu').getByRole('menuitem')).toHaveText([
    'Open', 'Rename', 'Duplicate', 'Download', 'Download as PDF', 'Delete'
  ]);
  await page.keyboard.press('Escape');

  const tab = page.getByRole('tab', { name: 'Untitled.guitardsl' });
  await tab.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Open this tab' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Close', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Close other tabs' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Export source' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tab).toBeFocused();
});

test('opens Explorer and Inspector option menus with Shift+F10 and the Context Menu key', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  const workspace = page.locator('#workspace');
  const explorerOptions = page.locator('#explorer-more');
  const inspectorOptions = page.locator('#inspector-more');
  const menuItems = page.locator('#panel-menu').getByRole('menuitem');

  await page.locator('#explorer-splitter').focus();
  await page.keyboard.press('End');
  await expect(workspace).toHaveCSS('--explorer-width', '420px');
  await explorerOptions.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menuItems).toHaveText(['Import file', 'Close Explorer', 'Reset Explorer Width (220px)']);
  await expect(menuItems.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menuItems.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(workspace).toHaveCSS('--explorer-width', '220px');

  await explorerOptions.focus();
  await page.keyboard.press('ContextMenu');
  await expect(menuItems.first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(explorerOptions).toBeFocused();

  await explorerOptions.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(workspace).toHaveClass(/explorer-closed/u);
  await expect(page.locator('#activity-explorer')).toBeFocused();
  await page.locator('#activity-explorer').click();
  await expect(workspace).not.toHaveClass(/explorer-closed/u);

  await page.locator('#inspector-splitter').focus();
  await page.keyboard.press('End');
  await expect(workspace).not.toHaveCSS('--inspector-width', '300px');
  await inspectorOptions.focus();
  await page.keyboard.press('ContextMenu');
  await expect(menuItems).toHaveText(['Close Inspector', 'Reset width to default']);
  await expect(menuItems.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menuItems.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(workspace).toHaveCSS('--inspector-width', '300px');

  await inspectorOptions.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(workspace).toHaveClass(/inspector-closed/u);
  await expect(page.locator('#toggle-inspector')).toBeFocused();
  await page.locator('#toggle-inspector').click();
  await expect(workspace).not.toHaveClass(/inspector-closed/u);

  await inspectorOptions.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Escape');
  await expect(inspectorOptions).toBeFocused();
});

test('uses compact Explorer, Inspector, and Problems panel controls', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.locator('#files-heading')).toHaveText('EXPLORER');
  await expect(page.locator('[data-storage-section="local"] .root-icon use')).toHaveAttribute('href', '#ic-folder');
  await expect(page.locator('#drive-connection-row .drive-provider-icon')).toHaveAttribute('src', /google-drive-2026-color/u);
  await expect(page.locator('#drive-connection-row')).toContainText('Not connected');
  expect(await page.locator('#drive-connection-row').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(page.locator('.storage-root-label.selected')).toHaveCount(0);
  await expect(page.locator('#storage-local')).not.toHaveAttribute('aria-pressed', /.*/u);
  await expect(page.locator('#file-items .file-item[aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('#file-items .file-item .web-icon use').first()).toHaveAttribute('href', '#ic-file');

  await page.locator('[data-storage-expander="local"]').click();
  await expect(page.locator('#local-storage-content')).toBeHidden();
  await expect(page.locator('[data-storage-expander="local"] .web-icon use')).toHaveAttribute('href', '#ic-right');
  await page.locator('[data-storage-expander="local"]').click();
  await page.locator('[data-storage-expander="drive"]').click();
  await expect(page.locator('#drive-storage-content')).toBeHidden();
  await expect(page.locator('#drive-connection-row')).toBeVisible();
  await page.locator('[data-storage-expander="drive"]').click();

  await page.locator('#explorer-splitter').focus();
  await page.keyboard.press('End');
  await page.locator('#explorer-more').click();
  const explorerItems = page.locator('#panel-menu').getByRole('menuitem');
  await expect(explorerItems).toHaveText(['Import file', 'Close Explorer', 'Reset Explorer Width (220px)']);
  await page.getByRole('menuitem', { name: 'Reset Explorer Width (220px)' }).click();
  await expect(page.locator('#workspace')).toHaveCSS('--explorer-width', '220px');
  await page.locator('#explorer-more').click();
  await page.getByRole('menuitem', { name: 'Close Explorer' }).click();
  await expect(page.locator('#workspace')).toHaveClass(/explorer-closed/u);
  await page.locator('#activity-explorer').click();
  await expect(page.locator('#workspace')).not.toHaveClass(/explorer-closed/u);

  await page.locator('#inspector-splitter').focus();
  await page.keyboard.press('End');
  await page.locator('#inspector-more').click();
  await expect(page.locator('#panel-menu').getByRole('menuitem')).toHaveText(['Close Inspector', 'Reset width to default']);
  await page.getByRole('menuitem', { name: 'Reset width to default' }).click();
  await expect(page.locator('#workspace')).toHaveCSS('--inspector-width', '300px');
  await page.locator('#inspector-more').click();
  await page.getByRole('menuitem', { name: 'Close Inspector' }).click();
  await expect(page.locator('#workspace')).toHaveClass(/inspector-closed/u);
  await page.locator('#toggle-inspector').click();
  await expect(page.locator('#workspace')).not.toHaveClass(/inspector-closed/u);

  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  await expect(page.locator('#error-count')).not.toHaveText('0');
  await expect(page.locator('#warning-count')).toHaveText('0');
  await expect(page.locator('#problems-panel')).toHaveCSS('grid-row', '3');
  await expect(page.locator('#problem-columns')).toHaveText('SeverityFileLine:ColMessage');
  await expect(page.locator('.problem-severity .web-icon use').first()).toHaveAttribute('href', '#ic-error');
  expect(await page.locator('.problem-row').evaluate(element => getComputedStyle(element).gridTemplateColumns))
    .toBe(await page.locator('.problem-columns').evaluate(element => getComputedStyle(element).gridTemplateColumns));
  await expect(page.locator('.problem-row')).toHaveCSS('grid-template-columns', /^74px \d+(?:\.\d+)?px 72px \d+(?:\.\d+)?px$/u);
  await page.locator('#problems-splitter').focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#workspace')).toHaveCSS('--problems-height', '210px');
  await page.locator('#close-problems').click();
  await expect(page.locator('#workspace')).toHaveClass(/problems-collapsed/u);
  await page.locator('#toggle-problems').click();
  await expect(page.locator('#workspace')).not.toHaveClass(/problems-collapsed/u);
  await expect(page.locator('#workspace')).toHaveCSS('--problems-height', '210px');
});

for (const locale of ['en', 'ja'] as const) {
  test(`keeps the Drive connection row readable across auth states (${locale})`, async ({ page }) => {
    await installDriveBrowserMock(page, ['account-a'], {
      appDataState: { schemaVersion: 1, selectedFolderId: null, folderPrompt: 'deferred', openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: [] },
      pickerSelection: { id: 'folder-account-a', name: 'GuitarDSL' }, unauthorizedList: true
    });
    await page.goto('/');
    const copy = locale === 'ja'
      ? { language: 'Language: 日本語', settings: 'Settings', connectMenu: 'Google Drive に接続', disconnected: '未接続', connecting: '接続中…', reauth: '再接続', reconnectMenu: 'Drive に再接続', reauthDescription: 'Google Drive の再認証が必要です' }
      : { language: '', settings: '', connectMenu: 'Connect to Google Drive', disconnected: 'Not connected', connecting: 'Connecting…', reauth: 'Reconnect', reconnectMenu: 'Reconnect Drive', reauthDescription: 'Google Drive needs reauthorization' };
    if (locale === 'ja') {
      await page.getByRole('button', { name: copy.settings }).click();
      await page.getByRole('menuitemradio', { name: copy.language }).click();
      await page.getByRole('button', { name: '設定', exact: true }).click();
      await page.getByRole('menuitemradio', { name: 'テーマ: ライト' }).click();
      await expect(page.locator('#app')).toHaveAttribute('data-theme', 'light');
    }
    const driveRoot = page.locator('[data-storage-section="drive"] .storage-root-row');
    const localRootLabel = page.locator('#storage-local');
    const driveRootLabel = page.locator('#storage-drive');
    const connectionRow = page.locator('#drive-connection-row');
    const connect = page.locator('#drive-connect-inline');
    const expectRootHeight = async (): Promise<void> => { await expect(driveRoot).toHaveCSS('height', '32px'); };
    const expectStatusHeight = async (): Promise<void> => {
      await expect(connectionRow).toHaveCSS('height', '22px');
      expect(await connectionRow.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    };
    const expectConnectionAction = async (label: string): Promise<void> => {
      await expect(connect).toHaveText(label);
      await expect(connect).toHaveCSS('white-space', 'nowrap');
    };
    const expectRootsAligned = async (): Promise<void> => {
      await expect(localRootLabel).toHaveText(locale === 'ja' ? 'このデバイス' : 'On this device');
      await expect(driveRootLabel).toHaveText(locale === 'ja' ? 'ライブラリ' : 'Library');
      const metrics = await page.evaluate(() => {
        const localSection = document.querySelector<HTMLElement>('[data-storage-section="local"]')!;
        const driveSection = document.querySelector<HTMLElement>('[data-storage-section="drive"]')!;
        const localLabel = document.querySelector<HTMLElement>('#storage-local')!;
        const driveLabel = document.querySelector<HTMLElement>('#storage-drive')!;
        const localIcon = localSection.querySelector<HTMLElement>('.root-icon')!;
        const driveIcon = driveSection.querySelector<HTMLElement>('.root-icon')!;
        return {
          localHeight: localSection.querySelector('.storage-root-row')?.getBoundingClientRect().height,
          driveHeight: driveSection.querySelector('.storage-root-row')?.getBoundingClientRect().height,
          localIconLeft: localIcon.getBoundingClientRect().left,
          driveIconLeft: driveIcon.getBoundingClientRect().left,
          localLabelLeft: localLabel.getBoundingClientRect().left,
          driveLabelLeft: driveLabel.getBoundingClientRect().left,
          localLabelFits: localLabel.scrollWidth <= localLabel.clientWidth,
          driveLabelFits: driveLabel.scrollWidth <= driveLabel.clientWidth
        };
      });
      expect(metrics.localHeight).toBe(32);
      expect(metrics.driveHeight).toBe(32);
      expect(metrics.localIconLeft).toBe(metrics.driveIconLeft);
      expect(metrics.localLabelLeft).toBe(metrics.driveLabelLeft);
      expect(metrics.localLabelFits).toBe(true);
      expect(metrics.driveLabelFits).toBe(true);
    };
    const setExplorerWidth = async (width: number): Promise<void> => {
      await page.locator('#workspace').evaluate((element, value) => {
        element.style.setProperty('--explorer-width', `${value}px`);
      }, width);
      await expect(page.locator('#workspace')).toHaveCSS('--explorer-width', `${width}px`);
    };

    await expectRootHeight();
    await setExplorerWidth(220);
    await expect(driveRootLabel).toHaveText(locale === 'ja' ? 'ライブラリ' : 'Library');
    expect(await driveRootLabel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expectRootsAligned();
    await expectStatusHeight();
    await expectConnectionAction(copy.disconnected);
    await page.evaluate((connectingLabel: string) => {
      const target = window as Window & { __driveConnectingRootHeights?: number[] };
      const row = document.querySelector<HTMLElement>('#drive-connection-row')!;
      const heights = target.__driveConnectingRootHeights = [];
      new MutationObserver(() => {
        if (row.dataset.state === 'connecting' && row.textContent?.includes(connectingLabel)) {
          heights.push(row.getBoundingClientRect().height);
        }
      }).observe(row, { attributes: true, attributeFilter: ['data-state'] });
    }, copy.connecting);
    await page.locator('#connect-drive').click();
    await page.getByRole('menuitem', { name: copy.connectMenu }).click();
    await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'reauth');
    await expect(connect).toBeVisible();
    await expectConnectionAction(copy.reauth);
    await expectRootsAligned();
    await expectRootHeight();
    const connectingHeights = await page.evaluate(() => (window as Window & { __driveConnectingRootHeights?: number[] }).__driveConnectingRootHeights ?? []);
    expect(connectingHeights.length).toBeGreaterThan(0);
    expect(connectingHeights.every(height => Math.abs(height - 22) <= 1)).toBe(true);

    await page.locator('#storage-drive').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: copy.reconnectMenu })).toBeVisible();
    await expectRootsAligned();
    await page.keyboard.press('Escape');
    await expectRootHeight();
    expect((await connect.getAttribute('title'))?.startsWith(copy.reauthDescription)).toBe(true);
    await page.locator('[data-storage-expander="drive"]').click();
    await expect(page.locator('#drive-storage-content')).toBeHidden();
    await expect(connectionRow).toBeVisible();
    await expectRootsAligned();
    await expectStatusHeight();
    await page.locator('[data-storage-expander="drive"]').click();
    await expect(page.locator('#drive-storage-content')).toBeVisible();
    await expectRootsAligned();

    await setExplorerWidth(236);
    await expectRootsAligned();
    await expectStatusHeight();
    if (process.env.GUITARDSL_CAPTURE_ISSUE180 === '1' && locale === 'en'
      && page.context().browser()?.browserType().name() === 'chromium') {
      const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-180');
      await mkdir(evidenceDir, { recursive: true });
      await page.locator('.file-list').screenshot({ path: resolve(evidenceDir, 'library-connection-row-runtime.png') });
    }
  });
}

test('shows the connected Japanese Drive status in dark theme at 220px', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a']);
  await page.goto('/');
  await waitForInitialPreviewToSettle(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'テーマ: ダーク' }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#workspace').evaluate(element => element.style.setProperty('--explorer-width', '220px'));
  await expect(page.locator('#workspace')).toHaveCSS('--explorer-width', '220px');

  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Google Drive に接続' }).click();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'connected');
  const connectionRow = page.locator('#drive-connection-row');
  const rootLabel = page.locator('#storage-drive');
  await expect(rootLabel).toHaveText('ライブラリ');
  expect(await rootLabel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const rootRowsAligned = await page.evaluate(() => {
    const local = document.querySelector<HTMLElement>('[data-storage-section="local"]')!;
    const drive = document.querySelector<HTMLElement>('[data-storage-section="drive"]')!;
    const localLabel = local.querySelector<HTMLElement>('#storage-local')!;
    const driveLabel = drive.querySelector<HTMLElement>('#storage-drive')!;
    const localIcon = local.querySelector<HTMLElement>('.root-icon')!;
    const driveIcon = drive.querySelector<HTMLElement>('.root-icon')!;
    return {
      localHeight: local.querySelector('.storage-root-row')?.getBoundingClientRect().height,
      driveHeight: drive.querySelector('.storage-root-row')?.getBoundingClientRect().height,
      localIconLeft: localIcon.getBoundingClientRect().left,
      driveIconLeft: driveIcon.getBoundingClientRect().left,
      localLabelLeft: localLabel.getBoundingClientRect().left,
      driveLabelLeft: driveLabel.getBoundingClientRect().left,
      localLabelFits: localLabel.scrollWidth <= localLabel.clientWidth,
      driveLabelFits: driveLabel.scrollWidth <= driveLabel.clientWidth
    };
  });
  expect(rootRowsAligned.localHeight).toBe(32);
  expect(rootRowsAligned.driveHeight).toBe(32);
  expect(rootRowsAligned.localIconLeft).toBe(rootRowsAligned.driveIconLeft);
  expect(rootRowsAligned.localLabelLeft).toBe(rootRowsAligned.driveLabelLeft);
  expect(rootRowsAligned.localLabelFits).toBe(true);
  expect(rootRowsAligned.driveLabelFits).toBe(true);
  await expect(connectionRow).toContainText('Google Drive');
  await expect(connectionRow).toContainText('接続済み');
  await expect(connectionRow.locator('.drive-status-dot')).toBeVisible();
  await expect(connectionRow.locator('.drive-status-dot')).toHaveCSS('background-color', 'rgb(34, 160, 107)');
  await expect(connectionRow).toHaveCSS('height', '22px');
  expect(await connectionRow.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  if (process.env.GUITARDSL_CAPTURE_ISSUE180 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-180');
    await mkdir(evidenceDir, { recursive: true });
    await page.locator('.file-list').screenshot({ path: resolve(evidenceDir, 'library-connection-row-connected-ja-dark-220-runtime.png') });
  }
});

test('connects and reconnects from the Google Drive root menu', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a']);
  await page.addInitScript(() => {
    const target = window as Window & { __openedDriveUrls?: string[] };
    target.__openedDriveUrls = [];
    window.open = (url?: string | URL) => { target.__openedDriveUrls?.push(String(url)); return null; };
  });
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');
  const driveRoot = page.locator('#storage-drive');
  await driveRoot.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Connect to Google Drive' }).click();
  await expect(page.locator('#drive-status')).toBeVisible();
  await expect(page.locator('#drive-connection-row')).toContainText('Connected');

  await driveRoot.click({ button: 'right' });
  for (const label of ['New score', 'New folder…', 'Import from Google Drive…', 'Refresh', 'Open in Google Drive']) {
    await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
  }
  for (const removed of ['Choose destination folder…', 'Create GuitarDSL folder…', 'Open from Google Drive…']) {
    await expect(page.getByRole('menuitem', { name: removed, exact: true })).toHaveCount(0);
  }
  await page.getByRole('menuitem', { name: 'Open in Google Drive', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __openedDriveUrls?: string[] }).__openedDriveUrls ?? [])).toEqual([
    'https://drive.google.com/drive/folders/folder-account-a'
  ]);
  await expect(page.locator('.drive-link-fallback a')).toHaveAttribute('href', 'https://drive.google.com/drive/folders/folder-account-a');
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
});

test('selects only the active Explorer file across local and Drive identities', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a'], {
    remoteFiles: {
      'drive-one': { name: 'Cloud One.guitardsl', source: 'title: Cloud One\n', version: '1' },
      'drive-two': { name: 'Cloud Two.guitardsl', source: 'title: Cloud Two\n', version: '1' }
    },
    driveFiles: [
      { id: 'drive-one', name: 'Cloud One.guitardsl', version: '1', modifiedTime: '2026-11-15T00:00:00.000Z', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'drive-two', name: 'Cloud Two.guitardsl', version: '1', modifiedTime: '2026-11-15T00:00:00.000Z', mimeType: 'text/plain', parents: ['folder-account-a'] }
    ]
  });
  await page.goto('/');
  await expect(page.locator('#drive-status')).toBeHidden();
  await expect(page.locator('#drive-connect-inline')).toHaveText('Not connected');
  const prompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Second Local.guitardsl'));
  await page.locator('#new-score').click();
  await prompt;
  await expect(page.locator('#file-items .file-item[aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('#drive-file-items .file-item[aria-current="page"]')).toHaveCount(0);

  await performAccountAction(page);
  await expect(page.locator('#drive-status')).toBeVisible();
  await expect(page.locator('#drive-connect-inline')).toBeHidden();
  await page.locator('#storage-drive').click();
  await expect(page.locator('#drive-file-items .file-item')).toHaveCount(2);
  await expect(page.locator('#drive-file-items .file-item[aria-current="page"]')).toHaveCount(0);

  await page.locator('#drive-file-items .file-item').filter({ hasText: 'Cloud Two.guitardsl' }).click();
  await expect(page.getByRole('tab', { name: 'Cloud Two.guitardsl' })).toBeVisible();
  await expect(page.locator('#drive-file-items .file-item[aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('#drive-file-items .file-item[aria-current="page"]')).toHaveAttribute('data-file-id', 'drive-two');
  await expect(page.locator('#file-items .file-item[aria-current="page"]')).toHaveCount(0);

  const localFile = page.locator('#file-items .file-item').filter({ hasText: 'Second Local.guitardsl' });
  await localFile.click();
  await expect(localFile).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#drive-file-items .file-item[aria-current="page"]')).toHaveCount(0);
});

test('performs local file Explorer menu actions against the clicked file', async ({ page }) => {
  await page.goto('/');
  const initialSource = 'title: Menu target\n\n[Verse]\nC | G | Am | F |\n';
  await page.evaluate(async source => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    await indexedDb.createLocal('Menu target.guitardsl', source);
    await indexedDb.createLocal('Menu target(1).guitardsl', 'title: Existing collision\n');
    (window as Window & { __guitarDslRenderAll?: () => void }).__guitarDslRenderAll?.();
  }, initialSource);
  const target = page.locator('#file-items .file-item').filter({ hasText: 'Menu target.guitardsl' });
  await expect(target).toBeVisible();

  await target.click({ button: 'right' });
  await expect(page.locator('#context-menu').getByRole('menuitem')).toHaveText([
    'Open', 'Rename', 'Duplicate', 'Download', 'Download as PDF', 'Delete'
  ]);
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Menu target.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, initialSource);

  const targetSource = 'title: Updated target source\n\n[Verse]\nAm | F | C | G |\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(targetSource);
  await expectEditorSource(page, targetSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  const otherPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Other.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await otherPrompt;
  const otherTab = page.getByRole('tab', { name: 'Other.guitardsl' });
  await expect(otherTab).toBeVisible();
  await expect(otherTab).toHaveAttribute('aria-selected', 'true');
  const otherSource = 'title: Other active tab\n\n[Verse]\nG | C | F | Am |\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(otherSource);
  await expectEditorSource(page, otherSource);
  await page.getByRole('tab', { name: 'Menu target.guitardsl' }).click();
  await expectEditorSource(page, targetSource);
  await page.getByRole('tab', { name: 'Other.guitardsl' }).click();
  await expectEditorSource(page, otherSource);

  await target.click({ button: 'right' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const sourceDownload = await downloadPromise;
  expect(sourceDownload.suggestedFilename()).toBe('Menu target.guitardsl');
  expect(await readFile((await sourceDownload.path())!, 'utf8')).toBe(targetSource);

  await target.click({ button: 'right' });
  const pdfDownloadPromise = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as PDF', exact: true }).click();
  const pdfDownload = await pdfDownloadPromise;
  expect(pdfDownload.suggestedFilename()).toBe('Menu target.pdf');
  expect((await readFile((await pdfDownload.path())!)).subarray(0, 4).toString('ascii')).toBe('%PDF');
  expect(await page.evaluate(() => (window as Window & { __guitarDslReadLastPdfInput?: () => string }).__guitarDslReadLastPdfInput?.()))
    .toBe(targetSource);

  await target.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  const duplicate = page.locator('#file-items .file-item').filter({ hasText: 'Menu target(2).guitardsl' });
  await expect(duplicate).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Menu target(2).guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, targetSource);
  const duplicateData = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const row = (await indexedDb.listDocuments('local')).find(item => item.name === 'Menu target(2).guitardsl');
    return row ? (await indexedDb.getDocument(row.identity))?.source : undefined;
  });
  expect(duplicateData).toBe(targetSource);

  await page.getByRole('tab', { name: 'Menu target.guitardsl' }).click();
  await target.click({ button: 'right' });
  const cancelledRename = page.waitForEvent('dialog').then(dialog => dialog.dismiss());
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await cancelledRename;
  await expect(target).toBeVisible();

  await target.click({ button: 'right' });
  const emptyRename = page.waitForEvent('dialog').then(dialog => dialog.accept('   '));
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await emptyRename;
  await expect(target).toBeVisible();

  await target.click({ button: 'right' });
  const renamePrompt = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.defaultValue()).toBe('Menu target');
    await dialog.accept('Renamed target.gdsl');
  });
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await renamePrompt;
  const renamed = page.locator('#file-items .file-item').filter({ hasText: 'Renamed target.guitardsl' });
  await expect(renamed).toBeVisible();
  await expect(page.locator('#file-items .file-item').filter({ hasText: 'Renamed target.gdsl' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Renamed target.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Menu target.guitardsl' })).toHaveCount(0);
  if (process.env.GUITARDSL_CAPTURE_ISSUE178 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    const evidenceDir = '/private/tmp/vscode-guitar-dsl-issue-178';
    await page.getByRole('button', { name: 'Score view' }).click();
    await expect(page.locator('#workspace')).toHaveClass(/view-score/);
    await expect(page.locator('.cm-tooltip-autocomplete')).toBeHidden();
    await expect(page.locator('#app-message')).toHaveCount(0, { timeout: 5_000 });
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDir, 'rename-preserved-extension.png'), fullPage: true });
  }

  await renamed.click({ button: 'right' });
  const firstConfirmation = page.waitForEvent('dialog').then(async dialog => {
    const type = dialog.type();
    await dialog.dismiss();
    return type;
  });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  expect(await firstConfirmation).toBe('confirm');
  await expect(renamed).toBeVisible();

  await renamed.click({ button: 'right' });
  const secondConfirmation = page.waitForEvent('dialog').then(async dialog => {
    const type = dialog.type();
    await dialog.accept();
    return type;
  });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  expect(await secondConfirmation).toBe('confirm');
  await expect(renamed).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Renamed target.guitardsl' })).toHaveCount(0);
});

test('moves a local file to Google Drive only after verified upload', async ({ page }) => {
  const mockOptions: DriveBrowserMockOptions = { remoteFiles: {}, driveFiles: [] };
  await installDriveBrowserMock(page, ['move-menu-account'], mockOptions);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  const source = 'title: Move from local\n\n[Verse]\nC | G | Am | F |\n';
  const local = await page.evaluate(async sourceText => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const document = await indexedDb.createLocal('Move me.guitardsl', sourceText);
    (window as Window & { __guitarDslRenderAll?: () => void }).__guitarDslRenderAll?.();
    return document.identity;
  }, source);
  const localFile = page.locator('#file-items .file-item').filter({ hasText: 'Move me.guitardsl' });
  await expect(localFile).toBeVisible();
  await localFile.click({ button: 'right' });
  await expect(page.locator('#context-menu').getByRole('menuitem')).toHaveText([
    'Open', 'Rename', 'Duplicate', 'Download', 'Download as PDF', 'Delete'
  ]);
  await page.keyboard.press('Escape');

  await performAccountAction(page);
  mockOptions.remoteFiles!['created-drive-copy'] = { name: 'Move me.guitardsl', source, version: '1' };
  await localFile.click({ button: 'right' });
  await expect(page.locator('#context-menu').getByRole('menuitem')).toHaveText([
    'Open', 'Rename', 'Duplicate', 'Download', 'Download as PDF', 'Move to Google Drive', 'Delete'
  ]);
  if (test.info().project.name === 'chromium') {
    const screenshotPath = test.info().outputPath('local-file-context-menu.png');
    await expect(page.locator('#app-message')).toHaveCount(0, { timeout: 7000 });
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.screenshot({ path: screenshotPath, fullPage: true });
  }
  await page.getByRole('menuitem', { name: 'Move to Google Drive', exact: true }).click();
  await expect(localFile).toHaveCount(0);
  const driveFile = page.locator('#drive-file-items .file-item').filter({ hasText: 'Move me.guitardsl' });
  await expect(driveFile).toBeVisible();
  const result = await page.evaluate(async identity => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const docs = await indexedDb.listDocuments('drive', 'move-menu-account');
    return { local: await indexedDb.getDocument(identity), drive: docs.map(row => ({ name: row.name, source: row.source })) };
  }, local);
  expect(result.local).toBeUndefined();
  expect(result.drive).toContainEqual({ name: 'Move me.guitardsl', source });
});

test('uses Preview bindings only in Edit mode for source navigation and rejects a stale menu target', async ({ page }) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('title: Preview menu\n\n[Verse]\nC | G | Am | F |\n');
  const preview = page.frameLocator('#score-frame');
  await expect.poll(async () => {
    const revision = await page.evaluate(() => (window as Window & {
      __guitarDslReadTabs?: () => Array<{ revision: number }>;
    }).__guitarDslReadTabs?.()[0]?.revision);
    return await preview.locator('body').getAttribute('data-preview-document-version') === String(revision);
  }).toBe(true);
  await expect(preview.locator('.spread-sheet [data-visual-binding]')).toHaveCount(0);
  await preview.locator('#preview-mode-select').selectOption('edit');
  const boundElement = preview.locator('.spread-sheet [data-visual-binding]').first();
  await expect(boundElement).toBeVisible();

  await boundElement.click({ button: 'right' });
  const goToSource = page.getByRole('menuitem', { name: 'Go to source position' });
  await expect(goToSource).toBeEnabled();
  await goToSource.click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  const selectedRange = await page.evaluate(() => (window as Window & {
    __guitarDslReadSelection?: () => { from: number; to: number; head: number }
  }).__guitarDslReadSelection?.());
  expect(selectedRange).toBeTruthy();
  expect(selectedRange!.to).toBeGreaterThan(selectedRange!.from);

  await page.getByRole('button', { name: 'Split view' }).click();
  await preview.locator('#preview-mode-select').selectOption('normal');
  await expect(preview.locator('.spread-sheet [data-visual-binding]')).toHaveCount(0);
  await preview.locator('body').click({ button: 'right', position: { x: 2, y: 110 } });
  await expect(page.getByRole('menuitem', { name: 'Go to source position' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Download PDF' })).toBeVisible();
  await page.keyboard.press('Escape');

  await preview.locator('#preview-mode-select').selectOption('edit');
  await expect(boundElement).toBeVisible();
  await boundElement.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Go to source position' })).toBeEnabled();
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download PDF' }).click();
  expect((await pdfDownload).suggestedFilename()).toBe('Untitled.pdf');

  await boundElement.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Go to source position' })).toBeEnabled();
  const staleSelection = await page.evaluate(() => (window as Window & {
    __guitarDslReadSelection?: () => { from: number; to: number; head: number }
  }).__guitarDslReadSelection?.());
  await page.evaluate(() => {
    const testWindow = window as Window & {
      __guitarDslReadSource?: () => string;
      __guitarDslDispatchSourceEdit?: (source: string, userEvent?: string) => boolean;
    };
    const source = testWindow.__guitarDslReadSource?.() ?? '';
    testWindow.__guitarDslDispatchSourceEdit?.(source.replace('C | G', 'D | G'), 'input.replace');
    Array.from(document.querySelectorAll<HTMLButtonElement>('#context-menu button'))
      .find(button => button.textContent === 'Go to source position')?.click();
  });
  await expect(page.locator('#app-message')).toContainText('target changed');
  const selectionAfterStaleAction = await page.evaluate(() => (window as Window & {
    __guitarDslReadSelection?: () => { from: number; to: number; head: number }
  }).__guitarDslReadSelection?.());
  expect(selectionAfterStaleAction).toEqual(staleSelection);
});

test('applies a selected progression through the shared source-preserving planner', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await page.getByRole('tab', { name: 'Progression' }).click();
  const originalSource = await readEditorSource(page);
  await page.locator('#progression-side-a').click();
  await expect(page.locator('#progression-side-a')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#progression-side-b').click();
  await expect(page.locator('#progression-side-b')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#progression-audition-mode').selectOption('bars');
  await expect(page.locator('#progression-audition-mode')).toHaveValue('bars');
  await page.locator('#progression-cancel').click();
  await expectEditorSource(page, originalSource);

  await page.getByRole('tab', { name: 'Progression' }).click();
  await page.getByRole('button', { name: 'Replace target measures' }).click();
  const candidate = page.locator('#candidate-list li').first();
  await expect(candidate).toBeVisible();
  const candidateLabel = await candidate.locator('.candidate-chords').textContent();
  const proposedChords = candidateLabel?.split(' — ').at(-1)?.trim();
  expect(proposedChords).toBeTruthy();
  await page.getByRole('button', { name: 'Apply candidate…' }).click();
  await expectEditorSource(page, new RegExp(`\\[Verse\\][\\s\\S]*${proposedChords?.split(' | ').at(0)}`));
  await expectEditorSource(page, /key: C/);
});

test('uses the shared score-settings model to apply one transposition edit', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await page.getByRole('tab', { name: 'Transform' }).click();
  await page.getByRole('tab', { name: 'Transpose' }).click();
  await page.getByRole('combobox', { name: 'Shift (semitones)' }).selectOption('2');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Apply to DSL' }).click();
  await expectEditorSource(page, /key: D/);
  await expectEditorSource(page, /D \| A \| Bm \| G \|/);
});

test('applies the shared Capo section through the common settings renderer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'key: C\ncapo: 0\n\n[Verse]\nC | F | G | C |\n';
  await editor.fill(source);
  await page.getByRole('tab', { name: 'Transform' }).click();
  const candidate = page.locator('#settings-content .settings-candidate[data-inspector-key="2"]');
  await expect(candidate).toBeVisible();
  await candidate.click();
  await expect(page.getByRole('button', { name: 'Apply to DSL' })).toBeEnabled();

  const planned = planCapoTransform(source, 2);
  expect(planned.ok).toBe(true);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Apply to DSL' }).click();
  await expectEditorSource(page, planned.ok ? planned.text : source);
});

test('applies the shared Beginner section through the common settings renderer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'key: C\ncapo: 0\n\n[Verse]\nC | F |\n';
  await editor.fill(source);
  await page.getByRole('tab', { name: 'Transform' }).click();
  await page.locator('#settings-tabs [data-inspector-key="beginner"]').click();
  await expect(page.locator('#settings-content .settings-candidates')).toBeVisible();
  await expect(page.locator('#settings-content .settings-table tbody tr')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Apply to DSL' })).toBeEnabled();

  const planned = planBeginnerTransform(source, { barrePolicy: 'forbid' });
  expect(planned.ok).toBe(true);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Apply to DSL' }).click();
  await expectEditorSource(page, planned.ok ? planned.text : source);
});

test('restores the latest local draft and commits it on Save', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: Draft restored\n\ntempo: 104\n\n[Verse]\nAm | F | C | G |\n';
  await editor.fill(source);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  let promptedBeforeUnload = false;
  page.on('dialog', async dialog => {
    if (dialog.type() === 'beforeunload') promptedBeforeUnload = true;
    await dialog.accept();
  });
  await page.reload();
  expect(promptedBeforeUnload).toBe(false);
  await expectEditorSource(page, source);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#saved-state')).toHaveText('Saved locally');
  await expect(page.getByRole('button', { name: 'Draft restored.guitardsl' })).toHaveCount(0);
});

test('shows a browser confirmation before leaving while a local draft write is pending', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await holdDraftSave(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: Persist before leaving\n\n[Verse]\nAm | F |\n';
  await editor.fill(source);
  await page.waitForFunction(() => (window as unknown as { __draftSaveStarted?: boolean }).__draftSaveStarted === true);

  expect(await attemptReloadAndAcceptBeforeUnload(page)).toBe('beforeunload');
  const stayedOnPage = await page.evaluate(() => (window as unknown as { __draftSaveStarted?: boolean }).__draftSaveStarted === true);
  if (stayedOnPage) {
    await page.evaluate(() => (window as unknown as { __releaseDraftSave?: () => void }).__releaseDraftSave?.());
    await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
    await page.reload();
    await expectEditorSource(page, source);
  }
});

test('warns before leaving when IndexedDB draft persistence fails', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await holdDraftSave(page, true);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'title: Keep after storage failure\n';
  await editor.fill(source);
  await page.waitForFunction(() => (window as unknown as { __draftSaveStarted?: boolean }).__draftSaveStarted === true);
  await expect(page.locator('#saved-state')).toHaveText('Unsaved changes');

  expect(await attemptReloadAndAcceptBeforeUnload(page)).toBe('beforeunload');
  const stayedOnPage = await page.evaluate(() => (window as unknown as { __draftSaveStarted?: boolean }).__draftSaveStarted === true);
  if (stayedOnPage) {
    await expectEditorSource(page, source);
    await expect(page.locator('#saved-state')).toHaveText('Unsaved changes');
  }
});

test('drops a Drive read that finishes after switching accounts', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    holdFileReadId: 'account-a-private',
    remoteFiles: { 'account-a-private': { name: 'Account A private.guitardsl', source: 'title: Account A private source\n', version: '1' } },
    driveFiles: [{ id: 'account-a-private', name: 'Account A private.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }]
  });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const initialSource = await readEditorSource(page);
  const connect = page.locator('#connect-drive');
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'true');
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="account-a-private"]').click();
  await drive.fileReadStarted;

  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'true');
  drive.releaseFileRead();

  await expect(page.getByRole('tab', { name: 'Account A private.guitardsl' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Account A private.guitardsl' })).toHaveCount(0);
  await expectEditorSource(page, initialSource);
  expect(drive.mediaAccountIds).toEqual([]);
  expect(drive.scoreFileReadAccounts.filter(item => item.accountId === 'account-b')).toEqual([]);
  const cached = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      accountA: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'account-a-private' }, 'account-a'),
      accountADraft: await indexedDb.getDraft({ storage: 'drive', fileId: 'account-a-private' }, 'account-a'),
      accountB: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'account-a-private' }, 'account-b'),
      accountBDraft: await indexedDb.getDraft({ storage: 'drive', fileId: 'account-a-private' }, 'account-b'),
      accountBFiles: await indexedDb.listDocuments('drive', 'account-b')
    };
  });
  expect(cached.accountA).toBeUndefined();
  expect(cached.accountADraft).toBeUndefined();
  expect(cached.accountB).toBeUndefined();
  expect(cached.accountBDraft).toBeUndefined();
  expect(cached.accountBFiles).toEqual([]);
});

test('ignores a delayed IndexedDB draft read from account A during account B restore', async ({ page }) => {
  const accountAFirstState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-a-open'], activeDriveFileId: 'drive-a-open', recentDriveFileIds: ['drive-a-open']
  };
  const accountASecondState: TestAppDataState = {
    ...accountAFirstState,
    openDriveFileIds: ['drive-a-open', 'drive-a-delayed'], recentDriveFileIds: ['drive-a-open', 'drive-a-delayed']
  };
  const accountBState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-b', folderPrompt: 'completed',
    openDriveFileIds: ['drive-b'], activeDriveFileId: 'drive-b', recentDriveFileIds: ['drive-b']
  };
  const aOpenDraft = 'title: Account A open draft\n';
  const aDelayedDraft = 'title: Account A delayed draft\n';
  const bDraft = 'title: Account B draft\n';
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-a', 'account-b'], {
    appDataStates: { 'account-a': accountAFirstState, 'account-b': accountBState },
    driveFiles: [
      { id: 'drive-a-open', name: 'Account A open.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'drive-a-delayed', name: 'Account A delayed.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'drive-b', name: 'Account B song.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-b'] }
    ],
    remoteFiles: {
      'drive-a-open': { name: 'Account A open.guitardsl', source: 'title: Account A open\n', version: '1' },
      'drive-a-delayed': { name: 'Account A delayed.guitardsl', source: 'title: Account A delayed\n', version: '1' },
      'drive-b': { name: 'Account B song.guitardsl', source: 'title: Account B song\n', version: '1' }
    }
  });
  await page.goto('/');
  await seedDriveSessions(page, [
    { accountId: 'account-a', fileId: 'drive-a-open', name: 'Account A open.guitardsl', source: 'title: Account A open\n', draftSource: aOpenDraft },
    { accountId: 'account-a', fileId: 'drive-a-delayed', name: 'Account A delayed.guitardsl', source: 'title: Account A delayed\n', draftSource: aDelayedDraft },
    { accountId: 'account-b', fileId: 'drive-b', name: 'Account B song.guitardsl', source: 'title: Account B song\n', draftSource: bDraft }
  ], { appDataStates: { 'account-a': accountAFirstState, 'account-b': accountBState } });
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Account A open.guitardsl' })).toBeVisible();
  await expectEditorSource(page, aOpenDraft);

  await performAccountAction(page);
  drive.setAppDataState('account-a', accountASecondState);
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const target = window as Window & { __accountADraftReadStarted?: boolean; __releaseAccountADraftRead?: () => void };
    const originalGetDraft = indexedDb.getDraft.bind(indexedDb);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__releaseAccountADraftRead = release;
    indexedDb.getDraft = async (identity, accountId) => {
      if (accountId === 'account-a' && identity.fileId === 'drive-a-delayed') {
        target.__accountADraftReadStarted = true;
        await gate;
        target.__accountADraftReadStarted = false;
      }
      return originalGetDraft(identity, accountId);
    };
  });

  await page.locator('#connect-drive').click();
  await page.getByRole('menuitem', { name: 'Connect to Google Drive', exact: true }).click();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'connecting');
  await expect.poll(() => page.evaluate(() => (window as Window & { __accountADraftReadStarted?: boolean }).__accountADraftReadStarted)).toBe(true);
  await expect(page.getByRole('tab', { name: 'Account A open.guitardsl' })).toBeVisible();
  await performAccountAction(page);
  await performAccountAction(page);
  await expect(page.locator('#drive-file-items .file-item[data-file-id="drive-b"]')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account B song.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account A open.guitardsl' })).toBeVisible();
  await expectEditorSource(page, bDraft);

  await page.evaluate(() => (window as Window & { __releaseAccountADraftRead?: () => void }).__releaseAccountADraftRead?.());
  await expect.poll(() => page.evaluate(() => (window as Window & { __accountADraftReadStarted?: boolean }).__accountADraftReadStarted)).toBe(false);
  await expect(page.locator('#drive-file-items .file-item[data-file-id="drive-b"]')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account B song.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account A open.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account A delayed.guitardsl' })).toHaveCount(0);
  await expectEditorSource(page, bDraft);

  const drafts = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      aOpen: await indexedDb.getDraft({ storage: 'drive', fileId: 'drive-a-open' }, 'account-a'),
      aDelayed: await indexedDb.getDraft({ storage: 'drive', fileId: 'drive-a-delayed' }, 'account-a'),
      aDelayedUnderB: await indexedDb.getDraft({ storage: 'drive', fileId: 'drive-a-delayed' }, 'account-b'),
      b: await indexedDb.getDraft({ storage: 'drive', fileId: 'drive-b' }, 'account-b')
    };
  });
  expect(drafts.aOpen).toMatchObject({ source: aOpenDraft, revision: 1 });
  expect(drafts.aDelayed).toMatchObject({ source: aDelayedDraft, revision: 1 });
  expect(drafts.aDelayedUnderB).toBeUndefined();
  expect(drafts.b).toMatchObject({ source: bDraft, revision: 1 });
  expect(drive.getAppDataState('account-b')).toEqual(accountBState);
});

test('drops a Picker result returned after switching accounts without reading or caching it', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    pickerSelection: { id: 'picker-account-a-private', name: 'Picker account A private.guitardsl' },
    holdPickerSelection: true
  });
  await page.goto('/');
  const connect = page.locator('#connect-drive');
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'true');
  await page.locator('#storage-drive').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import from Google Drive…' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __pickerOpened?: boolean }).__pickerOpened)).toBe(true);

  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'false');
  await performAccountAction(page);
  await expect(connect).toHaveAttribute('data-connected', 'true');
  await page.evaluate(() => (window as unknown as { __releasePickerSelection?: () => void }).__releasePickerSelection?.());

  await expect(page.getByRole('tab', { name: 'Picker account A private.guitardsl' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Picker account A private.guitardsl' })).toHaveCount(0);
  await expect.poll(() => drive.fileReadCount).toBe(0);
  const cached = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      accountA: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'picker-account-a-private' }, 'account-a'),
      accountB: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'picker-account-a-private' }, 'account-b')
    };
  });
  expect(cached.accountA).toBeUndefined();
  expect(cached.accountB).toBeUndefined();
});

test('restores a Drive draft as a local draft, not as remotely saved', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a']);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-draft', name: 'Drive draft.guitardsl',
    source: 'title: Remote saved\n', draftSource: 'title: Local draft\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Drive draft.guitardsl' })).toBeVisible();
  await expectEditorSource(page, 'title: Local draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  let beforeUnloadType: string | undefined;
  const acceptBeforeUnload = async (dialog: Dialog) => {
    beforeUnloadType = dialog.type();
    await dialog.accept();
  };
  page.on('dialog', acceptBeforeUnload);
  await page.reload();
  page.off('dialog', acceptBeforeUnload);
  if (beforeUnloadType !== undefined) expect(beforeUnloadType).toBe('beforeunload');
  await waitForInitialPreviewToSettle(page);
  await reconnectDriveKeepingLocalSettings(page);
  await expect(page.getByRole('tab', { name: 'Drive draft.guitardsl' })).toBeVisible();
  await expectEditorSource(page, 'title: Local draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
});

test('opening a library score detects a known Drive conflict and preserves the saved baseline and draft', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a'], {
    remoteFiles: { 'picker-conflict': { name: 'Picker conflict.guitardsl', source: 'title: Remote v2\n', version: '2' } },
    driveFiles: [{ id: 'picker-conflict', name: 'Picker conflict.guitardsl', version: '2', modifiedTime: 't2', mimeType: 'text/plain', parents: ['folder-account-a'] }]
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'picker-conflict', name: 'Picker conflict.guitardsl',
    source: 'title: Remote v1\n', draftSource: 'title: Local draft from v1\n', version: '1'
  }], { appDataState: {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  } });
  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="picker-conflict"]').click();

  const conflict = page.getByRole('dialog');
  await expect(conflict).toBeVisible();
  await expect(conflict.getByRole('heading', { name: 'Drive version conflict' })).toBeVisible();
  const state = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const identity = { storage: 'drive' as const, fileId: 'picker-conflict' };
    return {
      saved: await indexedDb.getSavedDocument(identity, 'account-a'),
      draft: await indexedDb.getDraft(identity, 'account-a')
    };
  });
  expect(state.saved?.driveVersion).toBe('1');
  expect(state.saved?.source).toBe('title: Remote v1\n');
  expect(state.draft?.source).toBe('title: Local draft from v1\n');
  expect(drive.patchCalls).toHaveLength(0);
  await conflict.getByRole('button', { name: 'Cancel' }).click();
  await expect(conflict).toHaveCount(0);
});

test('Drive saves keep the same file, retain edits made during a save, and do not create save copies', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expect(page.locator('#drive-overwrite-note')).toBeVisible();
  if (process.env.GUITARDSL_CAPTURE_ISSUE166 === '1'
    && page.context().browser()?.browserType().name() === 'chromium') {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const evidencePath = resolve(process.cwd(), '../docs/status/evidence/issue-166/drive-save-warning.png');
    await mkdir(dirname(evidencePath), { recursive: true });
    await page.screenshot({ path: evidencePath, fullPage: false });
  }

  await editor.fill('title: Submitted version\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await drive.patchStarted;
  await editor.fill('title: Newer local draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  drive.releasePatch();
  await expectEditorSource(page, 'title: Newer local draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await editor.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  expect(drive.patchCalls.map(call => call.fileId)).toEqual(['drive-save', 'drive-save']);
  expect(drive.patchCalls.map(call => call.source)).toEqual(['title: Submitted version\n', 'title: Newer local draft\n']);
  expect(drive.createCount).toBe(0);
});

test('a Drive save suspended by BFCache does not read back or commit after its session ends', async ({ page }) => {
  const accountAState: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: [], activeDriveFileId: null, recentDriveFileIds: []
  };
  const remoteFiles = {
    'stale-save-a': { name: 'Stale save.guitardsl', source: 'title: Account A baseline\n', version: '1' }
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    holdScorePatch: true,
    appDataStates: { 'account-a': accountAState },
    driveFiles: [{ id: 'stale-save-a', name: 'Stale save.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles
  });
  await page.goto('/');
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  await page.locator('.drive-library-entry[data-file-id="stale-save-a"]').click();
  await expect(page.getByRole('tab', { name: 'Stale save.guitardsl' })).toBeVisible();
  const submitted = 'title: Account A submitted\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(submitted);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await drive.scorePatchStarted;
  expect(drive.scorePatchAccountIds).toEqual(['account-a']);

  const readsBeforeRelease = drive.scoreFileReadAccounts.length;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  drive.releaseScorePatch();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect.poll(() => page.evaluate(() => {
    const target = window as Window & { __guitarDslReadTabs?: () => Array<{ identity: { fileId: string }; saveStatus: string }> };
    return target.__guitarDslReadTabs?.().find(tab => tab.identity.fileId === 'stale-save-a')?.saveStatus;
  })).toBe('draft');
  expect(drive.scoreFileReadAccounts).toHaveLength(readsBeforeRelease);

  const stored = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const identity = { storage: 'drive' as const, fileId: 'stale-save-a' };
    return {
      savedA: await indexedDb.getSavedDocument(identity, 'account-a'),
      draftA: await indexedDb.getDraft(identity, 'account-a'),
      savedB: await indexedDb.getSavedDocument(identity, 'account-b')
    };
  });
  expect(stored.savedA).toMatchObject({ source: 'title: Account A baseline\n', driveVersion: '1' });
  expect(stored.draftA).toMatchObject({ source: submitted });
  expect(stored.savedB).toBeUndefined();
  expect(remoteFiles['stale-save-a'].source).toBe(submitted);
});

test('a metadata-only Drive version change rebases and saves without a false conflict dialog', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  const submitted = 'title: Local save after metadata drift\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(submitted);
  await drive.advanceVersion();

  await page.locator('#save-document').click();
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(drive.patchCalls).toEqual([{ fileId: 'drive-save', source: submitted }]);
  const saved = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a');
  });
  expect(saved).toMatchObject({ source: submitted, driveVersion: '3' });
  expect(drive.createCount).toBe(0);
});

test('a Drive save already present remotely is verified without another PATCH', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  const submitted = 'title: Already submitted remotely\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(submitted);
  drive.advanceVersion(submitted);

  await page.locator('#save-document').click();
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(drive.patchCalls).toEqual([]);
  const saved = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a');
  });
  expect(saved).toMatchObject({ source: submitted, driveVersion: '2' });
  expect(drive.createCount).toBe(0);
});

test('duplicates the latest Drive version after a pending save finishes', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  const submitted = 'title: Latest saved version\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(submitted);
  await page.locator('#save-document').click();
  await drive.patchStarted;

  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await page.waitForTimeout(100);
  expect(drive.copyCalls).toEqual([]);

  drive.releasePatch();
  await expect.poll(() => drive.copyCalls.length).toBe(1);
  await expect(page.locator('.drive-library-entry').filter({ hasText: 'Song (copy).guitardsl' })).toBeVisible();
  expect(drive.copyCalls).toEqual([{ sourceId: 'drive-save', source: submitted, version: '2' }]);
  expect(drive.patchCalls.map(call => call.source)).toEqual([submitted]);
  expect(drive.createCount).toBe(0);
});

test('revalidates the move target after a queued save when Drive moves that folder away', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true, includeMoveTarget: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Save before move\n');
  await page.locator('#save-document').click();
  await drive.patchStarted;

  const targetPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('2'));
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to folder…', exact: true }).click();
  await targetPrompt;
  await page.waitForTimeout(100);
  expect(drive.moveCalls).toEqual([]);
  drive.setMoveTargetState({ parents: ['outside-folder'] });
  drive.releasePatch();

  await expect.poll(() => drive.moveCalls.length).toBe(0);
  await expect(page.locator('#app-message')).toBeVisible();
  expect(drive.metadataPatchCalls).toEqual([]);
  expect(drive.patchCalls.map(call => call.source)).toEqual(['title: Save before move\n']);
});

test('serializes save and rename, refreshes the open tab, and still detects a later Drive conflict', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  const tab = page.getByRole('tab', { name: 'Song.guitardsl' });
  await expect(tab).toBeVisible();
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Saved before rename\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await drive.patchStarted;

  const renamePrompt = page.waitForEvent('dialog').then(dialog => dialog.accept('Renamed score'));
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Rename/u }).click();
  await renamePrompt;
  await page.waitForTimeout(150);
  expect(drive.metadataPatchCalls).toEqual([]);
  drive.releasePatch();

  const renamedTab = page.getByRole('tab', { name: 'Renamed score.guitardsl' });
  await expect(renamedTab).toBeVisible();
  await expect.poll(() => drive.metadataPatchCalls.length).toBe(1);
  expect(drive.metadataPatchCalls[0]?.body).toMatchObject({ name: 'Renamed score.guitardsl' });
  let local = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a');
  });
  expect(local).toMatchObject({ name: 'Renamed score.guitardsl', driveVersion: '3', source: 'title: Saved before rename\n' });

  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Save after rename\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  expect(drive.patchCalls.map(call => call.source)).toEqual(['title: Saved before rename\n', 'title: Save after rename\n']);

  await page.reload();
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Renamed score.guitardsl' })).toBeVisible();
  drive.advanceVersion('title: External Drive edit\n');
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Local edit after reload\n');
  await page.locator('#save-document').click();
  await expect(page.getByRole('heading', { name: 'Drive version conflict' })).toBeVisible();
  local = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a');
  });
  expect(local?.name).toBe('Renamed score.guitardsl');
  expect(drive.patchCalls).toHaveLength(2);
});

test('trashing a clean open Drive score preserves it as an editable local copy', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Clean source\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  const trashPrompt = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.message()).toContain('Save a local copy');
    await dialog.accept();
  });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click();
  await trashPrompt;

  await expect(page.getByRole('tab', { name: 'Song (local copy).guitardsl' })).toBeVisible();
  await expectEditorSource(page, 'title: Drive saved\n');
  expect(drive.metadataPatchCalls).toContainEqual({ fileId: 'drive-save', body: { trashed: true } });
  expect(drive.patchCalls).toEqual([]);
  const documents = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      drive: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a'),
      local: await indexedDb.listDocuments('local')
    };
  });
  expect(documents.drive).toBeUndefined();
  expect(documents.local).toContainEqual(expect.objectContaining({ name: 'Song (local copy).guitardsl', source: 'title: Drive saved\n' }));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Edit recovered copy\n');
  await page.locator('#save-document').click();
  await expect(page.locator('#saved-state')).toHaveText('Saved locally');
  expect(drive.patchCalls).toEqual([]);
});

test('trashing a dirty Drive score keeps the draft in a local copy', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Clean source\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  const draftSource = 'title: Keep this dirty draft\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(draftSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const trashPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click();
  await trashPrompt;

  await expect(page.getByRole('tab', { name: 'Song (local copy).guitardsl' })).toBeVisible();
  await expectEditorSource(page, draftSource);
  const local = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.listDocuments('local')).find(document => document.name === 'Song (local copy).guitardsl');
  });
  expect(local?.source).toBe(draftSource);
  expect(drive.patchCalls).toEqual([]);
  expect(drive.metadataPatchCalls).toContainEqual({ fileId: 'drive-save', body: { trashed: true } });
});

test('closing a Drive tab preserves its selected local copy when trash conversion wins the Preview stop race', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdTrash: true });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  const scoreTab = page.getByRole('tab', { name: 'Song.guitardsl', exact: true });
  await expect(scoreTab).toHaveAttribute('aria-selected', 'true');
  const previewBody = page.frameLocator('#score-frame').locator('body');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', 'drive:account-a:drive-save');
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');

  const initialDraft = 'title: Draft before conversion\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(initialDraft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const trashPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click();
  await trashPrompt;
  await drive.trashStarted;

  await holdPreviewStopAcknowledgement(page);
  await page.getByRole('button', { name: 'Close Song.guitardsl', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & {
    __issue196PreviewStopHeld?: boolean;
  }).__issue196PreviewStopHeld)).toBe(true);

  const latestDraft = 'title: Draft after local copy creation\n\n[Verse]\nC | G | Am | F |\n';
  await page.evaluate((source: string) => {
    const replace = (window as Window & { __guitarDslReplaceSource?: (value: string) => boolean }).__guitarDslReplaceSource;
    if (!replace?.(source)) throw new Error('Could not edit the score while Preview stop was pending.');
  }, latestDraft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  drive.releaseTrash();
  const readConvertedTab = () => page.evaluate((source: string) => (window as Window & {
    __guitarDslReadTabs?: () => Array<{
      identity: { storage: 'local' | 'drive'; fileId: string };
      accountId?: string;
      source: string;
    }>;
  }).__guitarDslReadTabs?.().find(tab => tab.identity.storage === 'local' && tab.source === source), latestDraft);
  await expect.poll(async () => (await readConvertedTab())?.identity.storage).toBe('local');
  const localTab = await readConvertedTab();
  expect(localTab?.identity.storage).toBe('local');
  const localCopyTab = page.getByRole('tab', { name: 'Song (local copy).guitardsl', exact: true });
  await expect(localCopyTab).toHaveAttribute('aria-selected', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', 'drive:account-a:drive-save');
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'false');
  await expect.poll(() => readDraftForTab(page, localTab!.identity, localTab!.accountId)).toEqual({
    source: latestDraft, revision: expect.any(Number)
  });

  await releasePreviewStopAcknowledgement(page);
  await expect(localCopyTab).toBeVisible();
  await expect(localCopyTab).toHaveAttribute('aria-selected', 'true');
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', `local:${localTab!.identity.fileId}`);
  await expect(previewBody.locator('.spread-sheet svg').first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Song.guitardsl', exact: true })).toHaveCount(0);
  await expect(previewBody).toHaveAttribute('data-preview-document-uri', `local:${localTab!.identity.fileId}`);
  expect((await readDraftForTab(page, localTab!.identity))?.source).toBe(latestDraft);
});

test('waits for an in-flight Drive save before trashing and prevents another save to the trashed ID', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await page.locator('#storage-drive').click();
  const row = page.locator('.drive-library-entry[data-file-id="drive-save"]');
  await expect(row).toBeVisible();
  const submitted = 'title: Submitted before trash\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(submitted);
  await page.locator('#save-document').click();
  await drive.patchStarted;
  const trashPrompt = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click();
  await trashPrompt;
  await page.waitForTimeout(150);
  expect(drive.metadataPatchCalls).toEqual([]);

  drive.releasePatch();
  await expect(page.getByRole('tab', { name: 'Song (local copy).guitardsl' })).toBeVisible();
  await expectEditorSource(page, submitted);
  await expect.poll(() => drive.metadataPatchCalls.length).toBe(1);
  await page.waitForTimeout(100);
  expect(drive.patchCalls.map(call => call.source)).toEqual([submitted]);
  expect(drive.metadataPatchCalls[0]?.body).toEqual({ trashed: true });
  const driveDocument = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-save' }, 'account-a');
  });
  expect(driveDocument).toBeUndefined();
});

test('an unconfirmed Drive save keeps its draft and never sends an automatic retry', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { patchStatus: 500 });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const draft = 'title: Keep this draft\n';
  await editor.fill(draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await expectEditorSource(page, draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await expect(page.locator('#app-message')).toContainText('no automatic retry');
  expect(drive.patchCalls).toHaveLength(1);
  expect(drive.createCount).toBe(0);
});

test('a Drive 401 keeps the draft and offers explicit reconnection without retrying the PATCH', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { patchStatus: 401 });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const draft = 'title: Preserve after unauthorized save\n';
  await editor.fill(draft);
  await page.locator('#save-document').click();

  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await expect(page.locator('#app-message')).toContainText('Reconnect Drive');
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-state', 'reauth');
  expect(drive.patchCalls).toHaveLength(1);
  expect(drive.createCount).toBe(0);

  await performAccountAction(page);
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expectEditorSource(page, draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  expect(drive.patchCalls).toHaveLength(1);
});

test('a Drive 403 keeps the draft and reports a permission problem without an auth reconnect loop', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { patchStatus: 403 });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const draft = 'title: Preserve after permission denial\n';
  await editor.fill(draft);
  await page.locator('#save-document').click();

  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await expect(page.locator('#app-message')).toContainText('access permissions');
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  expect(drive.patchCalls).toHaveLength(1);
  expect(drive.createCount).toBe(0);
});

test('a Drive readback mismatch keeps the local draft and reports the save as unconfirmed', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { readbackMismatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const draft = 'title: Keep after readback mismatch\n';
  await editor.fill(draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await expectEditorSource(page, draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await expect(page.locator('#app-message')).toContainText('Drive could not confirm the save');
  expect(drive.patchCalls).toHaveLength(1);
  expect(drive.createCount).toBe(0);
  const readSaveLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.correlationId && (record.operation === 'file.update' || record.method === 'PATCH'));
  });
  await expect.poll(async () => (await readSaveLogs()).some(record => record.event === 'drive.file.result' && record.outcome === 'failure')).toBe(true);
  const saveLogs = await readSaveLogs();
  const terminal = saveLogs.find(record => record.event === 'drive.file.result' && record.operation === 'file.update' && record.outcome === 'failure');
  const started = saveLogs.find(record => record.event === 'drive.file.result' && record.operation === 'file.update' && record.outcome === 'started');
  const successfulPatch = saveLogs.find(record => record.event === 'drive.http.result' && record.method === 'PATCH' && record.status === 200);
  expect(terminal?.correlationId).toBeTruthy();
  expect(terminal?.correlationId).toBe(started?.correlationId);
  expect(terminal?.correlationId).toBe(successfulPatch?.correlationId);
  expect(JSON.stringify(saveLogs)).not.toContain(draft);
  expect(JSON.stringify(saveLogs)).not.toContain('Bearer');
});

test('a failed Drive draft save has a correlated start and terminal result without sending HTTP', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page);
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('title: Fail before Drive request\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await holdDraftSave(page, true);
  await page.locator('#save-document').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __draftSaveStarted?: boolean }).__draftSaveStarted)).toBe(true);
  expect(drive.patchCalls).toHaveLength(0);
  const readSaveLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.event === 'drive.file.result' && record.operation === 'file.update');
  });
  await expect.poll(async () => {
    const records = await readSaveLogs();
    return records.some(record => record.outcome === 'started')
      && records.some(record => record.outcome === 'failure');
  }).toBe(true);
  const records = await readSaveLogs();
  const started = records.find(record => record.outcome === 'started');
  const terminal = records.find(record => record.outcome === 'failure');
  expect(started?.correlationId).toBeTruthy();
  expect(terminal?.correlationId).toBe(started?.correlationId);
  expect(terminal?.code).toBe('storage-unavailable');
});

test('a Drive save with no verified library root records a correlated blocked result', async ({ page }) => {
  const session: TestAppDataState = {
    schemaVersion: 1, selectedFolderId: 'folder-account-a', folderPrompt: 'completed',
    openDriveFileIds: ['drive-save'], activeDriveFileId: 'drive-save', recentDriveFileIds: ['drive-save']
  };
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-a'], {
    appDataState: session,
    driveFiles: [{ id: 'drive-save', name: 'Song.guitardsl', version: '1', modifiedTime: 't1',
      mimeType: 'text/plain', parents: ['folder-account-a'] }],
    remoteFiles: { 'drive-save': { name: 'Song.guitardsl', source: 'title: Drive saved\n', version: '1' } }
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n'
  }]);
  await performAccountAction(page);
  const tab = page.getByRole('tab', { name: 'Song.guitardsl' });
  await expect(tab).toBeVisible();
  await performAccountAction(page);

  // Remove the verified library between sessions while keeping the account's Drive tab open locally.
  await page.route('https://www.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const query = url.searchParams.get('q') ?? '';
    if (request.method() === 'GET' && url.pathname === '/drive/v3/files'
      && query.includes("name='GuitarDSL'") && query.includes("'root' in parents")) {
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { files: [] } });
    }
    if (request.method() === 'GET' && url.pathname === '/drive/v3/files/folder-account-a') {
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: { error: 'folder removed' } });
    }
    return route.fallback();
  });
  await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    void workspaceRuntimeController.dispatch({ type: 'drive.connect' });
  });
  const setup = page.getByRole('dialog');
  await expect(setup).toBeVisible();
  await setup.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(page.locator('#connect-drive')).toHaveAttribute('data-connected', 'true');
  await expect(tab).toBeVisible();

  await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    await workspaceRuntimeController.dispatch({ type: 'document.save' });
  });
  const readSaveLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.event === 'drive.file.result' && record.operation === 'file.update');
  });
  await expect.poll(async () => {
    const records = await readSaveLogs();
    return records.some(record => record.outcome === 'started')
      && records.some(record => record.outcome === 'blocked' && record.code === 'not-configured');
  }).toBe(true);
  const records = await readSaveLogs();
  const started = records.find(record => record.outcome === 'started');
  const terminal = records.find(record => record.outcome === 'blocked');
  expect(started?.correlationId).toBeTruthy();
  expect(terminal?.correlationId).toBe(started?.correlationId);
  expect(drive.patchCalls).toHaveLength(0);
});

test('a Drive save against a tab owned by another account records a correlated blocked result', async ({ page }) => {
  const drive = await installDriveBrowserMock(page, ['account-a', 'account-b'], {
    driveFiles: [
      { id: 'drive-a', name: 'Account A.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-a'] },
      { id: 'drive-b', name: 'Account B.guitardsl', version: '1', modifiedTime: 't1', mimeType: 'text/plain', parents: ['folder-account-b'] }
    ],
    remoteFiles: {
      'drive-a': { name: 'Account A.guitardsl', source: 'title: Account A\n', version: '1' },
      'drive-b': { name: 'Account B.guitardsl', source: 'title: Account B\n', version: '1' }
    }
  });
  await page.goto('/');
  await seedDriveSessions(page, [
    { accountId: 'account-a', fileId: 'drive-a', name: 'Account A.guitardsl', source: 'title: Account A\n' },
    { accountId: 'account-b', fileId: 'drive-b', name: 'Account B.guitardsl', source: 'title: Account B\n' }
  ]);
  await performAccountAction(page);
  await performAccountAction(page);
  await performAccountAction(page);
  const accountATab = page.getByRole('tab', { name: 'Account A.guitardsl' });
  await expect(accountATab).toBeVisible();
  await accountATab.click();
  await expect(page.locator('#save-document')).toBeDisabled();
  await page.evaluate(async () => {
    const { workspaceRuntimeController } = await import('/src/workspaceRuntime.ts');
    await workspaceRuntimeController.dispatch({ type: 'document.save' });
  });
  const readSaveLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.event === 'drive.file.result' && record.operation === 'file.update');
  });
  await expect.poll(async () => {
    const records = await readSaveLogs();
    return records.some(record => record.outcome === 'started')
      && records.some(record => record.outcome === 'blocked' && record.code === 'permission-denied');
  }).toBe(true);
  const records = await readSaveLogs();
  const started = records.find(record => record.outcome === 'started');
  const terminal = records.find(record => record.outcome === 'blocked');
  expect(started?.correlationId).toBeTruthy();
  expect(terminal?.correlationId).toBe(started?.correlationId);
  expect(drive.patchCalls).toHaveLength(0);
});

test('a local commit failure is logged as a failed Drive save after HTTP success', async ({ page }) => {
  const drive = await installStatefulDriveSaveMock(page, { holdPatch: true });
  await page.goto('/');
  await seedDriveSessions(page, [{ accountId: 'account-a', fileId: 'drive-save', name: 'Song.guitardsl', source: 'title: Drive saved\n' }]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  const draft = 'title: Keep after local commit failure\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.locator('#save-document').click();
  await drive.patchStarted;
  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    indexedDb.commitDriveDocument = async () => { throw new DOMException('Local commit failed', 'QuotaExceededError'); };
  });
  drive.releasePatch();
  await expectEditorSource(page, draft);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  expect(drive.patchCalls).toHaveLength(1);
  const readSaveLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.correlationId && (record.operation === 'file.update' || record.method === 'PATCH'));
  });
  await expect.poll(async () => (await readSaveLogs()).some(record => record.event === 'drive.file.result' && record.outcome === 'failure')).toBe(true);
  const saveLogs = await readSaveLogs();
  const terminal = saveLogs.find(record => record.event === 'drive.file.result' && record.operation === 'file.update' && record.outcome === 'failure');
  const started = saveLogs.find(record => record.event === 'drive.file.result' && record.operation === 'file.update' && record.outcome === 'started');
  const successfulPatch = saveLogs.find(record => record.event === 'drive.http.result' && record.method === 'PATCH' && record.status === 200);
  expect(terminal?.correlationId).toBeTruthy();
  expect(terminal?.correlationId).toBe(started?.correlationId);
  expect(terminal?.correlationId).toBe(successfulPatch?.correlationId);
  expect(JSON.stringify(saveLogs)).not.toContain(draft);
  expect(JSON.stringify(saveLogs)).not.toContain('Bearer');
});

test('keeps account-scoped Drive tabs and drafts when switching accounts', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a', 'account-b', 'account-a']);
  let accountASource = 'title: Account A\n';
  let accountAVersion = '1';
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  await page.route('**/upload/drive/v3/files/drive-a*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    accountASource = route.request().postData() ?? accountASource;
    accountAVersion = '2';
    return route.fulfill({ headers, json: {
      id: 'drive-a', name: 'Account A.guitardsl', mimeType: 'text/plain', version: accountAVersion, modifiedTime: 't2',
      headRevisionId: 'r2', parents: ['folder-account-a']
    } });
  });
  await page.route('https://www.googleapis.com/drive/v3/files/drive-a*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(route.request().url());
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers, body: accountASource });
    return route.fulfill({ headers, json: {
      id: 'drive-a', name: 'Account A.guitardsl', mimeType: 'text/plain', version: accountAVersion,
      modifiedTime: accountAVersion === '1' ? 't1' : 't2', headRevisionId: accountAVersion === '1' ? 'r1' : 'r2',
      parents: ['folder-account-a']
    } });
  });
  await page.goto('/');
  await seedDriveSessions(page, [
    { accountId: 'account-a', fileId: 'drive-a', name: 'Account A.guitardsl', source: 'title: Account A\n' },
    { accountId: 'account-b', fileId: 'drive-b', name: 'Account B.guitardsl', source: 'title: Account B\n' }
  ]);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Account A.guitardsl' })).toBeVisible();
  await performAccountAction(page);
  await performAccountAction(page);
  await expect(page.getByRole('tab', { name: 'Account A.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Account B.guitardsl' })).toBeVisible();
  await page.getByRole('tab', { name: 'Account A.guitardsl' }).click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expectEditorSource(page, 'title: Account A\n');
  await expect(page.locator('#save-document')).toBeDisabled();
  await editor.fill('title: Account A draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');

  await performAccountAction(page);
  await reconnectDriveKeepingLocalSettings(page);
  await expect(page.getByRole('tab', { name: 'Account A.guitardsl' })).toBeVisible();
  await page.getByRole('tab', { name: 'Account A.guitardsl' }).click();
  await expectEditorSource(page, 'title: Account A draft\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await expect(page.locator('#save-document')).toBeEnabled();
  await page.locator('#save-document').click();
  await expect(page.locator('#saved-state')).toHaveText('Saved to Drive');
  expect(accountASource).toBe('title: Account A draft\n');
});

test('re-prompts on Drive conflict reload if the tab changes while the remote read is pending', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a']);
  let remoteVersion = 1;
  let remoteSource = 'title: Base\n';
  let holdRemoteRead = false;
  let releaseMedia!: () => void;
  let markMediaStarted!: () => void;
  const mediaStarted = new Promise<void>(resolve => { markMediaStarted = resolve; });
  const mediaGate = new Promise<void>(resolve => { releaseMedia = resolve; });
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  await page.route('**/drive/v3/files/drive-conflict*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(route.request().url());
    if (url.searchParams.get('alt') === 'media') {
      if (holdRemoteRead) {
        markMediaStarted();
        await mediaGate;
        return route.fulfill({ headers, body: remoteSource });
      }
      return route.fulfill({ headers, body: remoteSource });
    }
    return route.fulfill({ headers, json: {
      id: 'drive-conflict', name: 'Conflict.guitardsl', mimeType: 'text/plain', version: String(remoteVersion), modifiedTime: `t${remoteVersion}`,
      headRevisionId: `r${remoteVersion}`, parents: ['folder-account-a']
    } });
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-conflict', name: 'Conflict.guitardsl', source: 'title: Base\n'
  }]);
  await performAccountAction(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expect(page.getByRole('tab', { name: 'Conflict.guitardsl' })).toBeVisible();
  await editor.fill('title: Before reload\n');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  remoteVersion = 2;
  remoteSource = 'title: Remote latest\n';
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reload latest' })).toBeVisible();
  holdRemoteRead = true;
  await page.getByRole('button', { name: 'Reload latest' }).click();
  await mediaStarted;

  const newSource = 'title: Typed during remote reload\n';
  await editor.fill(newSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  releaseMedia();
  await expectEditorSource(page, newSource);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  const stored = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      current: await indexedDb.getDocument({ storage: 'drive', fileId: 'drive-conflict' }, 'account-a'),
      saved: await indexedDb.getSavedDocument({ storage: 'drive', fileId: 'drive-conflict' }, 'account-a')
    };
  });
  expect(stored.current?.source).toBe(newSource);
  expect(stored.saved?.source).toBe('title: Base\n');
});

test('keeps edits made during Save as upload in the original tab', async ({ page }) => {
  await installDriveBrowserMock(page, ['account-a']);
  let remoteVersion = 1;
  let remoteSource = 'title: Remote base\n';
  let releaseUpload!: () => void;
  let markUploadStarted!: () => void;
  const uploadStarted = new Promise<void>(resolve => { markUploadStarted = resolve; });
  const uploadGate = new Promise<void>(resolve => { releaseUpload = resolve; });
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-Match'
  };
  const uploadedSource = 'title: Local version\n';
  await page.route('**/drive/v3/files/drive-conflict*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(route.request().url());
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers, body: remoteSource });
    return route.fulfill({ headers, json: {
      id: 'drive-conflict', name: 'Song.guitardsl', mimeType: 'text/plain', version: String(remoteVersion), modifiedTime: `t${remoteVersion}`,
      headRevisionId: `r${remoteVersion}`, parents: ['folder-account-a']
    } });
  });
  await page.route('**/upload/drive/v3/files*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    markUploadStarted();
    await uploadGate;
    return route.fulfill({ headers, json: {
      id: 'created-drive-copy', name: 'Song (local copy).guitardsl', version: '1', modifiedTime: 't-copy',
      headRevisionId: 'r-copy', parents: ['folder-account-a']
    } });
  });
  await page.route('**/drive/v3/files/created-drive-copy*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(route.request().url());
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ headers, body: uploadedSource });
    return route.fulfill({ headers, json: {
      id: 'created-drive-copy', name: 'Song (local copy).guitardsl', version: '1', modifiedTime: 't-copy',
      headRevisionId: 'r-copy', parents: ['folder-account-a']
    } });
  });
  await page.goto('/');
  await seedDriveSessions(page, [{
    accountId: 'account-a', fileId: 'drive-conflict', name: 'Song.guitardsl', source: 'title: Remote base\n'
  }]);
  await performAccountAction(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toBeVisible();
  await editor.fill(uploadedSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  remoteVersion = 2;
  remoteSource = 'title: Changed remotely\n';
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save local version as a new Drive file' }).click();
  await uploadStarted;

  const newerSource = 'title: Newer local changes\n';
  await editor.fill(newerSource);
  await expectEditorSource(page, newerSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  releaseUpload();
  await expect(page.getByRole('tab', { name: 'Song (local copy).guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Song.guitardsl' })).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, newerSource);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const stored = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return {
      original: await indexedDb.getDocument({ storage: 'drive', fileId: 'drive-conflict' }, 'account-a'),
      copy: await indexedDb.getDocument({ storage: 'drive', fileId: 'created-drive-copy' }, 'account-a')
    };
  });
  expect(stored.original?.source).toBe(newerSource);
  expect(stored.copy?.source).toBe(uploadedSource);
});

test('finalizes a local-to-Drive move atomically only when no newer IndexedDB draft exists', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const local = await indexedDb.createLocal('Atomic move.guitardsl', 'title: Original\n');
    const stale = { identity: local.identity, revision: 0, source: local.source };
    const latest = { identity: local.identity, revision: 1, source: 'title: Newer draft\n' };
    await indexedDb.saveDraft(latest);
    const remote = {
      identity: { storage: 'drive' as const, fileId: 'drive-atomic-move' }, accountId: 'account-atomic-move',
      name: local.name, source: stale.source, revision: 0, createdAt: local.createdAt, updatedAt: Date.now()
    };

    const staleMoveCompleted = await indexedDb.completeLocalMove(stale, local.name, remote);
    const preserved = await indexedDb.getDocument(local.identity);
    const driveCountAfterStale = (await indexedDb.listDocuments('drive', 'account-atomic-move')).length;
    const current = await indexedDb.commitLocal(latest, local.name);
    const completed = current
      ? await indexedDb.completeLocalMove(latest, local.name, { ...remote, source: latest.source })
      : false;
    const localAfterCompletion = await indexedDb.getDocument(local.identity);
    const driveDocuments = await indexedDb.listDocuments('drive', 'account-atomic-move');
    return {
      staleMoveCompleted, preservedSource: preserved?.source, driveCountAfterStale,
      completed, localAfterCompletion, driveSource: driveDocuments[0]?.source
    };
  });

  expect(result.staleMoveCompleted).toBe(false);
  expect(result.preservedSource).toBe('title: Newer draft\n');
  expect(result.driveCountAfterStale).toBe(0);
  expect(result.completed).toBe(true);
  expect(result.localAfterCompletion).toBeUndefined();
  expect(result.driveSource).toBe('title: Newer draft\n');
});

test('preserves a committed document against another tab with a stale same-revision or higher-revision snapshot', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const local = await indexedDb.createLocal('Concurrent edits.guitardsl', 'title: Original\n');
    const base = { revision: local.revision, source: local.source };
    // Both editors have the same base. Local revision is not a CAS token.
    const writerA = { identity: local.identity, revision: 1, source: 'title: Writer A\n' };
    const writerB = { identity: local.identity, revision: 1, source: 'title: Writer B\n' };
    const firstDraft = await indexedDb.saveDraft(writerA, undefined, base);
    const staleDraft = await indexedDb.saveDraft(writerB, undefined, base);
    const committedA = await indexedDb.commitLocal(writerA, undefined, { revision: 1, source: writerA.source });
    const staleCommit = await indexedDb.commitLocal(writerB, undefined, base);
    const staleHigher = await indexedDb.saveDraft(
      { ...writerB, revision: 3 }, undefined, base
    );
    const after = await indexedDb.getDocument(local.identity);
    return { firstDraft, staleDraft, committed: !!committedA, staleCommit: !!staleCommit, staleHigher, source: after?.source };
  });
  expect(result).toEqual({
    firstDraft: true, staleDraft: false, committed: true,
    staleCommit: false, staleHigher: false, source: 'title: Writer A\n'
  });
});

test('keeps source export available when browser storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
  });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const suppression = page.getByRole('checkbox', { name: 'Do not show this page again' });
  await expect(suppression).not.toBeChecked();
  await suppression.click();
  await expect(suppression).not.toBeChecked();
  await expect(page.getByRole('alert')).toContainText('Could not save the Welcome preference. Your previous setting is still active.');
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expect(page.locator('#saved-state')).toContainText('Local storage is unavailable');
  const source = 'title: Keep this source\n\n[Verse]\nC | G | Am | F |\n';
  await editor.fill(source);
  await expectEditorSource(page, source);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('tab', { name: 'Untitled.guitardsl' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Export source' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('Untitled.guitardsl');
});

test('preserves original CRLF line endings when editing and exporting an imported score', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const source = 'title: Song\r\n[Verse]\r\nC | G | Am | F |\r\n';
  await page.locator('#file-input').setInputFiles({
    name: 'Line endings.guitardsl', mimeType: 'text/plain', buffer: Buffer.from(source, 'utf8')
  });
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expectEditorSource(page, source);
  await page.evaluate(() => (window as Window & { __guitarDslSetCursor?: (offset: number) => void })
    .__guitarDslSetCursor?.('title: Song'.length));
  for (let index = 0; index < 'Song'.length; index++) await editor.press('Shift+ArrowLeft');
  await editor.pressSequentially('Track');
  await expectEditorSource(page, 'title: Track\r\n[Verse]\r\nC | G | Am | F |\r\n');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('tab', { name: 'Line endings.guitardsl' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Export source' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  expect(await readFile(path!, 'utf8')).toBe('title: Track\r\n[Verse]\r\nC | G | Am | F |\r\n');
});

test('localizes the Inspector, honors its theme, and supports keyboard tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'テーマ: ダーク' }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#new-score')).toBeVisible();

  await page.getByRole('tab', { name: 'プロパティ' }).focus();
  await page.keyboard.press('ArrowRight');
  const variablesTab = page.getByRole('tab', { name: 'パターン' });
  await expect(variablesTab).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(variablesTab).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('textbox', { name: 'GuitarDSL ソースエディター' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await page.getByRole('tab', { name: 'コード進行' }).click();
  const candidate = page.locator('#candidate-list li').first();
  await expect(candidate).toBeVisible();
  await expect(page.getByRole('button', { name: '試聴' })).toBeVisible();
});

test('holds a composing source edit until the IME commits it', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const initial = await readEditorSource(page);
  await expect(page.locator('#saved-state')).toHaveText('Saved locally');
  const savedBeforeComposition = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getDocument({ storage: 'local', fileId: (await indexedDb.listDocuments('local'))[0].identity.fileId }))?.source;
  });
  await editor.evaluate(element => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
  });
  await page.evaluate(source => (window as Window & {
    __guitarDslDispatchSourceEdit?: (nextSource: string, userEvent?: string) => boolean
  }).__guitarDslDispatchSourceEdit?.(source, 'input.type'), initial + '日本語');
  await expect.poll(() => readEditorSource(page)).toBe(initial + '日本語');
  const savedDuringComposition = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.listDocuments('local'))[0].identity.fileId;
  });
  expect(savedDuringComposition).toBeTruthy();
  const draftDuringComposition = await page.evaluate(async fileId => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getDocument({ storage: 'local', fileId }))?.source;
  }, savedDuringComposition);
  expect(draftDuringComposition).toBe(savedBeforeComposition);
  const leaveGuarded = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(leaveGuarded).toBe(true);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect(await page.evaluate(() => (window as unknown as { __guitarDslReadLastPdfInput?: () => string | undefined }).__guitarDslReadLastPdfInput?.())).toBeUndefined();
  const savedWhileComposing = await page.evaluate(async fileId => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getDocument({ storage: 'local', fileId }))?.source;
  }, savedDuringComposition);
  expect(savedWhileComposing).toBe(savedBeforeComposition);
  await editor.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' })));
  await expectEditorSource(page, initial + '日本語');
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const savedAfterComposition = await page.evaluate(async fileId => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    return (await indexedDb.getDocument({ storage: 'local', fileId }))?.source;
  }, savedDuringComposition);
  expect(savedAfterComposition).toBe(initial + '日本語');
});

test('keeps native text editing undoable', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await expectEditorSource(page, /^title: My song/m);
  const initial = await readEditorSource(page);
  await editor.focus();
  await editor.press('ControlOrMeta+End');
  await editor.pressSequentially('!');
  await expectEditorSource(page, `${initial}!`);
  await editor.press('ControlOrMeta+z');
  await expectEditorSource(page, initial);
  await editor.press('ControlOrMeta+Shift+z');
  await expectEditorSource(page, `${initial}!`);
});

test('Issue #212 Inspector properties use one source edit and the read-only analysis follows undo and redo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const initial = 'title: Before\nbpm: 120\n\n[Verse]\n| C | G | Am | F |\n';
  await editor.fill(initial);
  await waitForInitialPreviewToSettle(page);
  const propertiesTab = page.locator('#inspector-tab-document');
  await propertiesTab.click();
  await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');
  const inspectorIconStyles = await page.locator('#inspector-context-tabs .inspector-tab-icon').evaluateAll(icons => icons.map(icon => {
    const style = getComputedStyle(icon);
    return { width: style.width, height: style.height, fill: style.fill, strokeWidth: style.strokeWidth,
      linecap: style.strokeLinecap, linejoin: style.strokeLinejoin, display: style.display };
  }));
  expect(inspectorIconStyles).toHaveLength(5);
  for (const style of inspectorIconStyles) {
    expect(style).toEqual({ width: '16px', height: '16px', fill: 'none', strokeWidth: '1.35px',
      linecap: 'round', linejoin: 'round', display: 'block' });
  }
  const title = page.locator('#property-title');
  await expect(title).toHaveValue('Before');
  await expect(page.locator('#property-feel')).toHaveAttribute('aria-describedby', 'property-default-feel');
  await expect(page.locator('#property-default-feel')).toContainText('straight');

  await title.fill('After');
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('offline'));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(title).toHaveValue('After');
  await title.press('Tab');
  const changed = initial.replace('title: Before', 'title: After');
  await expectEditorSource(page, changed);
  const preview = page.frameLocator('#score-frame');
  await expect.poll(async () => (await preview.locator('svg text').allTextContents()).some(text => text.includes('After'))).toBe(true);
  const updatedTab = await readFirstWorkspaceTab(page);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-document-version', String(updatedTab!.revision));

  await page.locator('#inspector-tab-analysis').click();
  await expect(page.locator('#analysis-state')).toBeVisible();
  await expect(page.locator('#analysis-state')).toContainText('Notation measures');
  await expect(page.locator('#analysis-state')).toContainText('Chord frequency (notation)');
  await expect(page.locator('#property-title')).toBeAttached();
  await expect(page.locator('#property-title')).toBeHidden();
  await expectEditorSource(page, changed);

  const undo = await page.evaluate(() => (window as Window & { __guitarDslUndo?: () => boolean }).__guitarDslUndo?.() ?? false);
  expect(undo).toBe(true);
  await expectEditorSource(page, initial);
  const redo = await page.evaluate(() => (window as Window & { __guitarDslRedo?: () => boolean }).__guitarDslRedo?.() ?? false);
  expect(redo).toBe(true);
  await expectEditorSource(page, changed);
  await waitForInitialPreviewToSettle(page);

  await propertiesTab.click();
  const bpm = page.locator('#property-bpm');
  await bpm.fill('0');
  await bpm.press('Enter');
  await expect(page.locator('.property-error[role="alert"]')).toContainText('Invalid value');
  await expectEditorSource(page, changed);

  const importedInvalid = 'bpm: Infinity\n\n| C |';
  await editor.fill(importedInvalid);
  await expect.poll(async () => (await readFirstWorkspaceTab(page))?.source).toBe(importedInvalid);
  const importedBpm = page.locator('#property-bpm');
  await expect(importedBpm).toHaveAttribute('type', 'text');
  await expect(importedBpm).toHaveValue('Infinity');
  await expect(page.locator('.property-row').filter({ has: importedBpm })).toContainText('Invalid value');
  await importedBpm.fill('120');
  await importedBpm.press('Tab');
  await expectEditorSource(page, 'bpm: 120\n\n| C |');

  await page.locator('#property-show_rhythm').uncheck();
  await expectEditorSource(page, 'bpm: 120\nshow_rhythm: false\n\n| C |');
  await page.getByRole('button', { name: 'Reset Rhythm staff' }).click();
  await expectEditorSource(page, 'bpm: 120\n\n| C |');

  await page.locator('#inspector-tab-settings').click();
  await page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="transpose"]').click();
  await page.locator('#inspector-tab-document').click();
  await page.locator('.property-capo-link').click();
  await expect(page.locator('#inspector-tab-settings')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="capo"]')).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, 'bpm: 120\n\n| C |');

  await page.locator('#inspector-tab-settings').click();
  await page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="transpose"]').click();
  await page.locator('#inspector-tab-analysis').click();
  const openCapo = page.locator('#analysis-state .analysis-link');
  await expect(openCapo).toBeVisible();
  await openCapo.click();
  await expect(page.locator('#inspector-tab-settings')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="capo"]')).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, 'bpm: 120\n\n| C |');
});

test('Issue #212 resets Pickup to unspecified as one undoable edit in Web', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'pickup: 8 # keep\n\n| C | G |\n';
  const resetSource = '# keep\n\n| C | G |\n';
  await editor.fill(source);
  await waitForInitialPreviewToSettle(page);
  await page.locator('#inspector-tab-document').click();
  const pickup = page.locator('#property-pickup');
  await expect(pickup).toHaveValue('8');
  await pickup.selectOption('');
  await expectEditorSource(page, resetSource);
  await expect(page.locator('.property-error[role="alert"]')).toHaveCount(0);

  const undo = await page.evaluate(() => (window as Window & { __guitarDslUndo?: () => boolean }).__guitarDslUndo?.() ?? false);
  expect(undo).toBe(true);
  await expectEditorSource(page, source);
  const redo = await page.evaluate(() => (window as Window & { __guitarDslRedo?: () => boolean }).__guitarDslRedo?.() ?? false);
  expect(redo).toBe(true);
  await expectEditorSource(page, resetSource);

  const tabBeforeNoop = await readFirstWorkspaceTab(page);
  await pickup.dispatchEvent('change');
  await expectEditorSource(page, resetSource);
  const tabAfterNoop = await readFirstWorkspaceTab(page);
  expect(tabAfterNoop?.revision).toBe(tabBeforeNoop?.revision);
});

test('Issue #212 Inspector clears document A through empty to document B, including same-version identities', async ({ page }) => {
  await page.goto('/?welcome=1');
  const welcome = page.getByRole('tab', { name: 'Welcome', exact: true });
  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await expect(welcome).toBeVisible();
  await firstTab.click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('title: A secret title\n\n| C |\n');
  await page.once('dialog', dialog => dialog.accept('Second.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl', exact: true })).toBeVisible();
  await editor.fill('title: B visible title\n\n| G |\n');
  const tabRevisions = await page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ revision: number }>;
  }).__guitarDslReadTabs?.() ?? []);
  expect(tabRevisions).toHaveLength(2);
  expect(tabRevisions[0].revision).toBe(tabRevisions[1].revision);

  await firstTab.click();
  await page.locator('#inspector-tab-document').click();
  await expect(page.locator('#property-title')).toHaveValue('A secret title');
  const firstIdentity = await page.locator('#inspector-state').evaluate(element => ({
    uri: element.getAttribute('data-document-uri'), version: element.getAttribute('data-document-version')
  }));
  await page.getByRole('tab', { name: 'Second.guitardsl', exact: true }).click();
  await page.locator('#inspector-tab-document').click();
  await expect(page.locator('#property-title')).toHaveValue('B visible title');
  const secondIdentity = await page.locator('#inspector-state').evaluate(element => ({
    uri: element.getAttribute('data-document-uri'), version: element.getAttribute('data-document-version')
  }));
  expect(secondIdentity.uri).not.toBe(firstIdentity.uri);
  expect(secondIdentity.version).toBe(firstIdentity.version);

  await page.locator('#inspector-tab-analysis').click();
  await page.getByRole('button', { name: 'Close Second.guitardsl', exact: true }).click();
  await page.getByRole('button', { name: 'Close Untitled.guitardsl', exact: true }).click();
  await expect(welcome).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Close Welcome', exact: true }).click();
  await expect(page.locator('#inspector-empty-state')).toBeVisible();
  await expect(page.locator('#inspector-empty-state')).toContainText('Create a score to get started.');
  await expect(page.locator('#inspector-content')).toHaveCount(0);
  await expect(page.locator('#property-title, #analysis-state, #variables-state, #settings-state, #progression-state')).toHaveCount(0);

  await page.once('dialog', dialog => dialog.accept('Third.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await expect(page.getByRole('tab', { name: 'Third.guitardsl', exact: true })).toBeVisible();
  await page.locator('#inspector-tab-document').click();
  await expect(page.locator('#property-title')).toHaveValue('My song');
  await expect(page.locator('#inspector-state')).not.toContainText('B visible title');
});

test('confirms and discards pending Web Pattern and Transform drafts before changing Inspector tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'let strum = 4.d 4.u 4.d 4.u\n\n[Verse]\n| C $strum | G $strum |\n';
  await editor.fill(source);
  await page.locator('#inspector-tab-variables').click();
  await expect(page.locator('#variables-value')).toHaveValue('4.d 4.u 4.d 4.u');
  await page.locator('#variables-value').fill('4.u 4.u 4.d 4.u');
  let rejectedMessage = '';
  page.once('dialog', dialog => { rejectedMessage = dialog.message(); void dialog.dismiss(); });
  await page.locator('#inspector-tab-analysis').click();
  expect(rejectedMessage).toContain('Pattern or Transform');
  await expect(page.locator('#inspector-tab-variables')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#variables-value')).toHaveValue('4.u 4.u 4.d 4.u');
  await expectEditorSource(page, source);

  let acceptedMessage = '';
  page.once('dialog', dialog => { acceptedMessage = dialog.message(); void dialog.accept(); });
  await page.locator('#inspector-tab-analysis').click();
  expect(acceptedMessage).toContain('Pattern or Transform');
  await expect(page.locator('#inspector-tab-analysis')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#inspector-tab-variables').click();
  await expect(page.locator('#variables-value')).toHaveValue('4.d 4.u 4.d 4.u');

  await page.locator('#inspector-tab-settings').click();
  const transposeSection = page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="transpose"]');
  const capoSection = page.locator('#settings-tabs [data-inspector-control="section"][data-inspector-key="capo"]');
  await transposeSection.click();
  await expect(transposeSection).toHaveAttribute('aria-selected', 'true');
  const semitones = page.locator('#settings-state select[data-inspector-key="semitones"]');
  await semitones.selectOption('2');
  let cancelledTransformMessage = '';
  page.once('dialog', dialog => { cancelledTransformMessage = dialog.message(); void dialog.dismiss(); });
  await page.locator('#inspector-tab-analysis').click();
  expect(cancelledTransformMessage).toContain('Pattern or Transform');
  await expect(page.locator('#inspector-tab-settings')).toHaveAttribute('aria-selected', 'true');
  await expect(transposeSection).toHaveAttribute('aria-selected', 'true');
  await expect(semitones).toHaveValue('2');
  await expectEditorSource(page, source);
  let approvedTransformMessage = '';
  page.once('dialog', dialog => { approvedTransformMessage = dialog.message(); void dialog.accept(); });
  await page.locator('#inspector-tab-analysis').click();
  expect(approvedTransformMessage).toContain('Pattern or Transform');
  await expect(page.locator('#inspector-tab-analysis')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#inspector-tab-settings').click();
  await expect(capoSection).toHaveAttribute('aria-selected', 'true');
  await expectEditorSource(page, source);
});

async function startInspectorAudition(page: Page): Promise<ReturnType<Page['frameLocator']>> {
  await installFakeAudio(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const preview = page.frameLocator('#score-frame');
  const revision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version'))).toBeGreaterThan(revision);
  await page.locator('#inspector-tab-progression').click();
  await expect(page.locator('#candidate-list li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();
  await expect(page.locator('#progression-audio-status')).toHaveText('Audition playing.');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  return preview;
}

async function holdInspectorStopAcknowledgement(page: Page): Promise<void> {
  await page.evaluate(() => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const target = window as Window & {
      __issue212StopAckHeld?: boolean;
      __issue212ReleaseStopAck?: () => void;
      __guitarDslHoldInspectorAudioStopAcknowledgement?: (leaseId: string) => Promise<void>;
    };
    target.__issue212StopAckHeld = false;
    target.__issue212ReleaseStopAck = release;
    target.__guitarDslHoldInspectorAudioStopAcknowledgement = async () => {
      target.__issue212StopAckHeld = true;
      await gate;
      target.__guitarDslHoldInspectorAudioStopAcknowledgement = undefined;
    };
  });
}

async function releaseInspectorStopAcknowledgement(page: Page): Promise<void> {
  await page.evaluate(() => (window as Window & { __issue212ReleaseStopAck?: () => void }).__issue212ReleaseStopAck?.());
}

test('Web Inspector waits for delayed Stop ACK before leaving Progression', async ({ page }) => {
  const preview = await startInspectorAudition(page);
  await holdInspectorStopAcknowledgement(page);
  await page.locator('#inspector-tab-analysis').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue212StopAckHeld?: boolean }).__issue212StopAckHeld)).toBe(true);
  await expect(page.locator('#inspector-tab-progression')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await releaseInspectorStopAcknowledgement(page);
  await expect(page.locator('#inspector-tab-analysis')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Web Inspector keeps Progression selected after Stop ACK timeout and lease remains held', async ({ page }) => {
  const preview = await startInspectorAudition(page);
  await holdInspectorStopAcknowledgement(page);
  await page.locator('#inspector-tab-analysis').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue212StopAckHeld?: boolean }).__issue212StopAckHeld)).toBe(true);
  await expect(page.locator('#inspector-tab-progression')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await page.waitForTimeout(2200);
  await expect(page.locator('#inspector-tab-progression')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await releaseInspectorStopAcknowledgement(page);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(page.locator('#inspector-tab-progression')).toHaveAttribute('aria-selected', 'true');
});

test('a newer Web Inspector tab intent wins while an earlier Stop ACK is pending', async ({ page }) => {
  const preview = await startInspectorAudition(page);
  await holdInspectorStopAcknowledgement(page);
  await page.locator('#inspector-tab-analysis').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue212StopAckHeld?: boolean }).__issue212StopAckHeld)).toBe(true);
  await page.locator('#inspector-tab-document').click();
  await releaseInspectorStopAcknowledgement(page);
  await expect(page.locator('#inspector-tab-document')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#inspector-tab-analysis')).toHaveAttribute('aria-selected', 'false');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Web Inspector drops a pending transition when the document changes during Stop', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const preview = page.frameLocator('#score-frame');
  const initialVersion = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version'))).toBeGreaterThan(initialVersion);
  await page.once('dialog', dialog => dialog.accept('Second.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toBeVisible();
  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl', exact: true });
  await firstTab.click();
  await page.locator('#inspector-tab-progression').click();
  await expect(page.locator('#candidate-list li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();
  await expect(page.locator('#progression-audio-status')).toHaveText('Audition playing.');
  await holdInspectorStopAcknowledgement(page);
  await page.locator('#inspector-tab-analysis').click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue212StopAckHeld?: boolean }).__issue212StopAckHeld)).toBe(true);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll<HTMLElement>('#open-tabs [role="tab"]')]
      .find(item => item.textContent?.includes('Second.guitardsl'));
    tab?.click();
  });
  await releaseInspectorStopAcknowledgement(page);
  await expect(page.getByRole('tab', { name: 'Second.guitardsl', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#inspector-tab-analysis')).toHaveAttribute('aria-selected', 'false');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Issue #212 captures the Web Inspector width, tab, empty, and validation evidence', async ({ page }) => {
  test.skip(process.env.GUITARDSL_CAPTURE_ISSUE212 !== '1', 'opt-in Issue #212 evidence capture');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: /GuitarDSL (?:source editor|ソースエディター)/u });
  const source = '[Verse]\n| C | G | Am | F |\n';
  await editor.fill(source);
  const evidenceDir = resolve(process.cwd(), '../docs/status/evidence/issue-212');
  await mkdir(evidenceDir, { recursive: true });
  const geometry: Array<Record<string, unknown>> = [];
  const setLocale = async (locale: 'en' | 'ja'): Promise<void> => {
    await page.locator('#settings-button').click();
    await page.getByRole('menuitemradio', { name: locale === 'ja' ? 'Language: 日本語' : 'Language: English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
  };
  const setTheme = async (locale: 'en' | 'ja', theme: 'light' | 'dark'): Promise<void> => {
    await page.locator('#settings-button').click();
    await page.getByRole('menuitemradio', { name: locale === 'ja'
      ? `テーマ: ${theme === 'light' ? 'ライト' : 'ダーク'}`
      : `Theme: ${theme === 'light' ? 'Light' : 'Dark'}` }).click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', theme);
  };
  const setInspectorWidth = async (width: number): Promise<void> => {
    const splitter = page.locator('#inspector-splitter');
    await splitter.focus();
    await page.keyboard.press('Home');
    for (let current = 260; current < width; current += 10) await page.keyboard.press('ArrowLeft');
    await expect(splitter).toHaveAttribute('aria-valuenow', String(width));
    expect(await page.locator('aside.inspector').evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(width, 0);
  };
  const capture = async (name: string, width: number): Promise<void> => {
    const measured = await page.locator('aside.inspector').evaluate(element => {
      const tabs = element.querySelector<HTMLElement>('#inspector-context-tabs');
      const rows = [...element.querySelectorAll<HTMLElement>('#document-state .property-row')].map(row => {
        const label = row.querySelector<HTMLElement>('.property-label')?.getBoundingClientRect();
        const control = row.querySelector<HTMLElement>('.property-control')?.getBoundingClientRect();
        const reset = row.querySelector<HTMLElement>('.property-reset')?.getBoundingClientRect();
        return { id: row.querySelector<HTMLInputElement | HTMLSelectElement>('input,select')?.id,
          label: label && { left: label.left, right: label.right }, control: control && { left: control.left, right: control.right },
          reset: reset && { left: reset.left, right: reset.right } };
      });
      return { panelWidth: element.getBoundingClientRect().width, tabsWidth: tabs?.clientWidth, tabsScrollWidth: tabs?.scrollWidth,
        selected: tabs?.querySelector('[aria-selected="true"]')?.getAttribute('data-inspector-tab'), rows };
    });
    expect(measured.panelWidth).toBeCloseTo(width, 0);
    expect(measured.tabsScrollWidth).toBeLessThanOrEqual(measured.tabsWidth ?? 0);
    for (const row of measured.rows as Array<{ label?: { right: number }; control?: { left: number; right: number }; reset?: { left: number } }>) {
      if (row.control && row.reset) expect(row.control.right).toBeLessThanOrEqual(row.reset.left + 1);
      if (row.label && row.control) expect(row.label.right).toBeLessThanOrEqual(row.control.left + 1);
    }
    const file = `web-inspector-${name}.png`;
    const panel = page.locator('aside.inspector');
    await panel.screenshot({ path: resolve(evidenceDir, file) });
    const bytes = await readFile(resolve(evidenceDir, file));
    geometry.push({ name, sha256: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),
      imageWidth: bytes.readUInt32BE(16), imageHeight: bytes.readUInt32BE(20), ...measured });
  };

  for (const locale of ['en', 'ja'] as const) {
    if (locale === 'ja') await setLocale('ja');
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(locale, theme);
      for (const width of [260, 300, 360, 480]) {
        await setInspectorWidth(width);
        await page.locator('#inspector-tab-document').click();
        await expect(page.locator('#inspector-tab-document')).toHaveAttribute('aria-selected', 'true');
        const editableControlStyles = await page.locator('#property-title, #property-key').evaluateAll(controls => controls.map(control => {
          const style = getComputedStyle(control);
          return { disabled: control.matches(':disabled'), background: style.backgroundColor, color: style.color,
            border: style.borderTopColor };
        }));
        expect(editableControlStyles).toHaveLength(2);
        const expectedColors = theme === 'dark'
          ? { background: 'rgb(49, 49, 49)', color: 'rgb(174, 181, 194)', border: 'rgb(60, 60, 60)' }
          : { background: 'rgb(255, 255, 255)', color: 'rgb(102, 112, 125)', border: 'rgb(209, 209, 209)' };
        for (const style of editableControlStyles) {
          expect(style.disabled).toBe(false);
          expect({ background: style.background, color: style.color, border: style.border }).toEqual(expectedColors);
        }
        await capture(`properties-${width}-${locale}-${theme}`, width);
        if (width === 300) {
          for (const tab of ['variables', 'settings', 'progression', 'analysis'] as const) {
            await page.locator(`#inspector-tab-${tab}`).click();
            await expect(page.locator(`#inspector-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
            await expect(page.locator(`#${tab === 'variables' ? 'variables' : tab === 'settings' ? 'settings' : tab}-state`)).toBeAttached();
            await page.waitForTimeout(200);
            await capture(`${tab}-300-${locale}-${theme}`, width);
          }
          await page.locator('#inspector-tab-document').click();
          const bpm = page.locator('#property-bpm');
          await bpm.fill('0');
          await bpm.press('Enter');
          await expect(page.locator('.property-error[role="alert"]')).toBeVisible();
          await expectEditorSource(page, source);
          await capture(`validation-error-300-${locale}-${theme}`, width);
          await editor.fill('');
          await page.locator('#inspector-tab-analysis').click();
          await expect(page.locator('#analysis-state')).toContainText(locale === 'ja' ? 'コードがありません' : 'No chords are used');
          await capture(`analysis-empty-300-${locale}-${theme}`, width);
          await editor.fill(source);
        }
      }
    }
  }
  await page.getByRole('button', { name: /^(?:Close|閉じる) Untitled\.guitardsl$/u }).click();
  await expect(page.locator('#inspector-empty-state')).toBeVisible();
  await expect(page.locator('#inspector-empty-state')).toContainText('新しい楽譜を作成してください。');
  await expect(page.locator('#inspector-content')).toHaveCount(0);
  await setInspectorWidth(300);
  await capture('empty-300-ja-dark', 300);
  await writeFile(resolve(evidenceDir, 'web-geometry.json'), `${JSON.stringify(geometry, null, 2)}\n`, 'utf8');
});

test('shows compiler diagnostics and moves the source selection to one', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('time: 3/4\n\n[Verse]\nC |\n@time: 7/x\n');
  const diagnostic = page.locator('#diagnostics .problem-row').first();
  await expect(diagnostic).toBeVisible();
  await diagnostic.locator('.problem-message').click();
  await expect(page.locator('#workspace')).toHaveClass(/view-source/);
  const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(selectedText.length).toBeGreaterThan(0);
});

test('applies Preview edits to source and rerenders the edited score', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = '[Verse]\nD | G | Am | F |\n';
  await editor.fill(source);
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  const tab = await readFirstWorkspaceTab(page);
  await expect(previewBody).toHaveAttribute('data-preview-document-version', String(tab!.revision));
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  const target = preview.locator('#preview-edit-target');
  await expect(target.locator('option').filter({ hasText: 'chord · D' })).toHaveCount(1);
  await expect(preview.locator('#preview-mode-select')).toBeVisible();
  const initialGeneration = await preview.locator('body').getAttribute('data-preview-generation');
  await preview.locator('#preview-mode-select').selectOption('edit');
  await expect(preview.locator('body')).toHaveAttribute('data-preview-ui-mode', 'edit');
  await expect.poll(() => preview.locator('body').getAttribute('data-preview-generation'))
    .not.toBe(initialGeneration);
  await expect(target).toBeVisible();
  const chordOption = target.locator('option').filter({ hasText: 'chord · D' });
  await expect(chordOption).toHaveCount(1);
  await target.selectOption(await chordOption.getAttribute('value') ?? '');
  await preview.locator('#preview-edit-value').fill('E');
  await preview.locator('#preview-edit-apply').click();
  await expect(preview.locator('#preview-edit-status')).toHaveText('The change was applied.');
  await expectEditorSource(page, '[Verse]\nE | G | Am | F |\n');
  await expect(preview.locator('#preview-edit-target option').filter({ hasText: 'chord · E' })).toHaveCount(1);
});

test('edits and renames let variables through the same shared Inspector controls and planner', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('let riff = 4.d 4.d\nkey: C\n| C $riff |\n');
  await page.getByRole('tab', { name: 'Patterns' }).click();
  await expect(page.locator('#variables-list button')).toHaveText('riff');
  await page.locator('#variables-operation').selectOption('rename');
  await page.locator('#variables-name').fill('pulse');
  await page.locator('#variables-apply').click();
  await expectEditorSource(page, 'let pulse = 4.d 4.d\nkey: C\n| C $pulse |\n');

  await page.locator('#variables-list button').filter({ hasText: 'pulse' }).click();
  await page.locator('#variables-jump').click();
  await expect.poll(() => page.evaluate(() => {
    const testWindow = window as Window & {
      __guitarDslReadSelection?: () => { from: number; to: number; head: number };
      __guitarDslReadSource?: () => string;
    };
    const selection = testWindow.__guitarDslReadSelection?.();
    return selection ? testWindow.__guitarDslReadSource?.().slice(selection.from, selection.to) ?? '' : '';
  }))
    .toBe('pulse');

  await page.locator('#variables-usages button').first().click();
  await expect.poll(() => page.evaluate(() => {
    const testWindow = window as Window & {
      __guitarDslReadSelection?: () => { from: number; to: number; head: number };
      __guitarDslReadSource?: () => string;
    };
    const selection = testWindow.__guitarDslReadSelection?.();
    return selection ? testWindow.__guitarDslReadSource?.().slice(selection.from, selection.to) ?? '' : '';
  }))
    .toBe('$pulse');

  await page.locator('#variables-operation').selectOption('add');
  await page.locator('#variables-name').fill('unused');
  await page.locator('#variables-value').fill('4.d');
  await page.locator('#variables-apply').click();
  await expectEditorSource(page, /let unused = 4\.d/);
  await page.locator('#variables-list button').filter({ hasText: 'unused' }).click();
  await page.locator('#variables-operation').selectOption('deleteUnused');
  await page.locator('#variables-apply').click();
  await expect.poll(() => readEditorSource(page)).not.toContain('let unused = 4.d');
  await expectEditorSource(page, /let pulse = 4\.d 4\.d/);
});

test('clones a let variable and detaches one reference through the Web Inspector', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const source = 'let riff = 4.d 4.d\n| C $riff |\n| G $riff |\n';
  await editor.fill(source);
  await page.getByRole('tab', { name: 'Patterns' }).click();
  await expect(page.locator('#variables-list button')).toHaveText('riff');
  await page.getByRole('button', { name: 'riff', exact: true }).click();

  await page.locator('#variables-operation').selectOption('clone');
  await page.locator('#variables-name').fill('riffCopy');
  await page.locator('#variables-apply').click();
  await expect.poll(() => readEditorSource(page)).toContain('let riffCopy = 4.d 4.d');
  await expectEditorSource(page, /\| C \$riff \|\n\| G \$riff \|/u);

  await page.getByRole('button', { name: 'riff', exact: true }).click();
  await page.locator('#variables-operation').selectOption('detachLocal');
  await expect(page.locator('#variables-reference')).toBeEnabled();
  await page.locator('#variables-apply').click();
  await expect.poll(() => readEditorSource(page)).toContain('| C 4.d 4.d |');
  await expectEditorSource(page, /let riffCopy = 4\.d 4\.d[\s\S]*\| C 4\.d 4\.d \|\n\| G \$riff \|/u);
});

test('opens the shared chord diagram editor from a Preview diagram', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill('title: Chord editor\n\n[Verse]\n| C | G |\n');
  // Wait for the new document revision rather than a stale visible Preview.
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await expect(preview.locator('.chord-diagram').first()).toBeVisible();
  await preview.locator('.chord-diagram').first().click();
  const dialog = page.locator('dialog.web-chord-editor');
  await expect(dialog).toBeVisible();
  const chordFrame = page.frameLocator('dialog.web-chord-editor iframe');
  await expect(chordFrame.locator('#btn-save')).toBeVisible();
  await chordFrame.locator('#btn-save').click();
  await expectEditorSource(page, /chord C\s*=/);
  await expect(dialog).toHaveCount(0);
});

test('Issue #208 Chord Editor name, label, finger, barre, Save as new, and Close use the production UI', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const source = 'title: Chord editor operations\n\n[Verse]\n| C | G |\n';
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill(source);
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await preview.locator('.chord-diagram').first().click();
  const dialog = page.locator('dialog.web-chord-editor');
  await expect(dialog).toBeVisible();
  const chordFrame = page.frameLocator('dialog.web-chord-editor iframe');
  await chordFrame.locator('#grid [data-action="cell"][data-s="0"][data-f="2"]').click();
  await chordFrame.locator('[data-tool="finger"]').click();
  await chordFrame.locator('#finger-picker [data-finger="2"]').click();
  await chordFrame.locator('#grid [data-action="cell"][data-s="0"][data-f="2"]').click();
  await expect(chordFrame.locator('#grid text.finger')).toHaveText('2');
  await chordFrame.locator('[data-tool="barre"]').click();
  await chordFrame.locator('#grid [data-action="cell"][data-s="1"][data-f="3"]').click();
  await chordFrame.locator('#grid [data-action="cell"][data-s="4"][data-f="3"]').click();
  await expect(chordFrame.locator('#grid rect.barre')).toHaveCount(1);
  await chordFrame.locator('#chord-name').fill('Dm');
  await chordFrame.locator('#chord-label').fill('review');
  const sourceRevisionBeforeSave = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await chordFrame.locator('#btn-save-new').click();
  await expectEditorSource(page, /^chord Dm@review\s*=.*fingers:.*2.*barre:3$/mu);
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(sourceRevisionBeforeSave);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');

  const originalDiagram = preview.locator('.chord-diagram').first();
  await expect(originalDiagram).toBeVisible();
  await originalDiagram.click();
  await expect(dialog).toBeVisible();
  const unchangedSource = await readEditorSource(page);
  await chordFrame.locator('#btn-close').click();
  await expect(dialog).toHaveCount(0);
  await expectEditorSource(page, unchangedSource);
});

test('Chord Editor keeps the complete draft while same-session snapshot application is pending', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const source = 'title: Rapid chord draft\n\n[Verse]\n| C | G |\n';
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill(source);
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await preview.locator('.chord-diagram').first().click();
  const dialog = page.locator('dialog.web-chord-editor');
  const chordFrame = page.frameLocator('dialog.web-chord-editor iframe');
  await expect(chordFrame.locator('#btn-save')).toBeVisible();
  await chordFrame.locator('body').evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & {
      __issue203ChordDraftGate?: { attemptIds: string[]; promise: Promise<void>; release: () => void };
      __guitarDslHoldSharedSnapshotBeforeApply?: (snapshot: { attemptId: string }) => Promise<void> | undefined;
    };
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const gate = { attemptIds: [] as string[], promise, release };
    child.__issue203ChordDraftGate = gate;
    child.__guitarDslHoldSharedSnapshotBeforeApply = snapshot => {
      gate.attemptIds.push(snapshot.attemptId);
      return gate.promise;
    };
    child.document.getElementById('btn-save')?.addEventListener('click', () => gate.release(), { once: true });
  });
  const name = chordFrame.locator('#chord-name');
  await name.fill('D');
  await expect.poll(() => chordFrame.locator('body').evaluate(body => Boolean((body.ownerDocument.defaultView as Window & {
    __issue203ChordDraftGate?: { attemptIds: string[] }
  }).__issue203ChordDraftGate?.attemptIds.length))).toBe(true);
  await chordFrame.locator('#chord-label').fill('latest');
  const revisionBeforeSave = (await readFirstWorkspaceTab(page))!.revision;
  await chordFrame.locator('#btn-save').click();
  await expectEditorSource(page, /^chord D@latest\s*=/mu);
  await expect(dialog).toHaveCount(0);
  const savedSource = await readEditorSource(page);
  expect(savedSource.match(/^chord D@latest\s*=/gmu)).toHaveLength(1);
  expect(savedSource).not.toMatch(/^chord D\s*=/mu);
  expect((await readFirstWorkspaceTab(page))!.revision).toBe(revisionBeforeSave + 1);
});

async function saveChordPresetWithHeldSnapshot(page: Page, editBaseFret: boolean): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const source = 'chord C = x57775 base:3\n| C |\n';
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill(source);
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await preview.locator('.chord-diagram').first().click();

  const dialog = page.locator('dialog.web-chord-editor');
  const chordFrame = page.frameLocator('dialog.web-chord-editor iframe');
  await expect(chordFrame.locator('#chord-name')).toHaveValue('C');
  await chordFrame.locator('#chord-label').fill('kept');
  await expect(chordFrame.locator('#dsl-line')).toContainText('C@kept');
  const originalChordLine = (await chordFrame.locator('#dsl-line').textContent())!.trim();
  await chordFrame.locator('body').evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & {
      __issue203PresetDraftGate?: { attemptIds: string[]; promise: Promise<void>; release: () => void; timeout: number };
      __guitarDslHoldSharedSnapshotBeforeApply?: (snapshot: { attemptId: string }) => Promise<void> | undefined;
    };
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    const gate = { attemptIds: [] as string[], promise, release, timeout: 0 };
    gate.timeout = window.setTimeout(gate.release, 10000);
    child.__issue203PresetDraftGate = gate;
    child.__guitarDslHoldSharedSnapshotBeforeApply = snapshot => {
      gate.attemptIds.push(snapshot.attemptId);
      return gate.promise;
    };
    child.document.getElementById('btn-save')?.addEventListener('click', () => {
      window.clearTimeout(gate.timeout);
      gate.release();
    }, { once: true });
  });
  const clickPreset = async (selector: string, value: string) => {
    await chordFrame.locator(selector).filter({ hasText: new RegExp(`^${value}$`) }).click();
  };
  await clickPreset('#preset-roots button', 'D');
  const heldAttempts = () => chordFrame.locator('body').evaluate(body =>
    (body.ownerDocument.defaultView as Window & { __issue203PresetDraftGate?: { attemptIds: string[] } })
      .__issue203PresetDraftGate?.attemptIds.length ?? 0);
  await expect.poll(heldAttempts).toBeGreaterThanOrEqual(1);
  await clickPreset('#preset-qualities button', 'm');
  await expect.poll(heldAttempts).toBeGreaterThanOrEqual(2);
  if (editBaseFret) {
    await chordFrame.locator('#base-up').click();
    await expect(chordFrame.locator('#base-fret')).toHaveValue('4');
    await expect(chordFrame.locator('#chord-name')).toHaveValue('Dm');
    await expect.poll(heldAttempts).toBeGreaterThanOrEqual(3);
  }
  const revisionBeforeSave = (await readFirstWorkspaceTab(page))!.revision;
  await chordFrame.locator('#btn-save').click();
  let expectedLine = originalChordLine.replace(/^chord C@kept/u, 'chord Dm@kept');
  if (editBaseFret) {
    expectedLine = /\sbase:\d+(?=\s|$)/u.test(expectedLine)
      ? expectedLine.replace(/\sbase:\d+(?=\s|$)/u, ' base:4')
      : `${expectedLine} base:4`;
  }
  await expectEditorSource(page, new RegExp(`^${expectedLine}$`, 'mu'));
  await expect(dialog).toHaveCount(0);
  const savedSource = await readEditorSource(page);
  expect(savedSource.split(/\r?\n/u).filter(line => line === expectedLine)).toHaveLength(1);
  expect(savedSource).not.toMatch(/^chord C@kept\s*=/mu);
  expect((await readFirstWorkspaceTab(page))!.revision).toBe(revisionBeforeSave + 1);
}

test('Chord Editor saves a selected preset immediately while its snapshot is held', async ({ page }) => {
  await saveChordPresetWithHeldSnapshot(page, false);
});

test('Chord Editor keeps a base-fret edit after selecting a preset while its snapshot is held', async ({ page }) => {
  await saveChordPresetWithHeldSnapshot(page, true);
});

test('Chord Editor replaces a prior draft when its session changes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill('title: Chord session change\n\n[Verse]\n| C | G |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await preview.locator('.chord-diagram').first().click();

  const dialog = page.locator('dialog.web-chord-editor');
  const chordFrame = page.frameLocator('dialog.web-chord-editor iframe');
  await expect(chordFrame.locator('#chord-name')).toHaveValue('C');
  await chordFrame.locator('body').evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & {
      __issue203ChordSnapshot?: Record<string, any>;
      __guitarDslHoldSharedSnapshotApply?: (snapshot: Record<string, any>) => Promise<void> | undefined;
    };
    child.__guitarDslHoldSharedSnapshotApply = snapshot => {
      child.__issue203ChordSnapshot = snapshot;
      return undefined;
    };
  });
  await chordFrame.locator('#chord-name').fill('D');
  await expect.poll(() => chordFrame.locator('body').evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & { __issue203ChordSnapshot?: Record<string, any> };
    return child.__issue203ChordSnapshot?.draftRevision;
  })).toBe(1);

  const nextSession = await chordFrame.locator('body').evaluate(body => {
    const child = body.ownerDocument.defaultView as Window & { __issue203ChordSnapshot?: Record<string, any> };
    const previous = child.__issue203ChordSnapshot;
    if (!previous) throw new Error('Chord snapshot was not captured');
    const oldIdentity = previous.identity as Record<string, any>;
    const identity = { ...oldIdentity, sessionGeneration: oldIdentity.sessionGeneration + 1 };
    const previousState = previous.state as Record<string, any>;
    const attemptId = crypto.randomUUID();
    const snapshot = { ...previous, identity, draftRevision: 0, state: { ...previousState, name: 'G' },
      presetRoot: 'G', attemptId, revision: Number(previous.revision) + 1 };
    return { surfaceEpoch: snapshot.surfaceEpoch, attemptId, identity, snapshot };
  });
  await page.locator('dialog.web-chord-editor iframe').evaluate((frame, message) => {
    frame.contentWindow!.postMessage({ channel: 'guitardsl-chord-web', message: {
      type: 'setSnapshot', surface: 'chord', ...message
    } }, '*');
  }, nextSession);
  await expect(chordFrame.locator('#chord-name')).toHaveValue('G');
  await expect(dialog).toBeVisible();
});

test('serializes Inspector audition with Preview playback', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const readyPreview = page.frameLocator('#score-frame');
  const priorRevision = Number(await readyPreview.locator('body').getAttribute('data-preview-document-version'));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' })
    .fill('title: Developer Log Evidence\nkey: C\n\n[Verse]\nD | A | Bm | G |\n');
  await expect.poll(async () => Number(await readyPreview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(readyPreview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await readyPreview.locator('#preview-mode-select').selectOption('practice');
  await expect(readyPreview.locator('body')).toHaveAttribute('data-preview-ui-mode', 'practice');
  await readyPreview.locator('#playback-seek').evaluate(element => {
    const input = element as HTMLInputElement;
    input.value = '0';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(readyPreview.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Progression' }).click();
  const candidate = page.locator('#candidate-list li').first();
  await expect(candidate).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();

  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  const audioStatus = page.locator('#progression-audio-status');
  // In CI a browser may lack an audio output device. In that case the lease
  // must fail closed and unlock Preview rather than hanging in "Starting".
  await expect.poll(() => audioStatus.textContent(), { timeout: 10000 })
    .toMatch(/^(Audition playing\.|Audio audition is unavailable\.)$/);
  if (await audioStatus.textContent() === 'Audition playing.') {
    await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'true');
    await expect(preview.locator('#btn-play')).toBeDisabled();
    await page.locator('#progression-stop').click();
    await expect(audioStatus).toHaveText('Audition stopped.');
  }
  await expect(previewBody).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('.practice-guide-compact-playhead:not([hidden])')).toHaveCount(0);
  const readPlaybackLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.filter(record =>
      record.category === 'Playback' && record.operation === 'playback.start');
  });
  await expect.poll(async () => {
    const logs = await readPlaybackLogs();
    const started = logs.find(record => record.outcome === 'started');
    return Boolean(started && logs.some(record => record.correlationId === started.correlationId
      && (record.outcome === 'success' || record.outcome === 'failure')));
  }).toBe(true);
  const playbackLogs = await readPlaybackLogs();
  const playbackStarted = playbackLogs.find(record => record.outcome === 'started');
  const playbackResult = playbackLogs.find(record => record.correlationId === playbackStarted?.correlationId
    && (record.outcome === 'success' || record.outcome === 'failure'));
  expect(playbackStarted?.correlationId).toBeTruthy();
  expect(playbackResult?.correlationId).toBe(playbackStarted?.correlationId);
});

test('naturally ends a short Inspector audition and unlocks Preview without pressing Stop', async ({ page }) => {
  await installFakeAudio(page);
  await page.clock.install();
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const preview = page.frameLocator('#score-frame');
  const initialVersion = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(initialVersion);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await page.getByRole('tab', { name: 'Progression' }).click();
  await expect(page.locator('#candidate-list li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();
  const audioStatus = page.locator('#progression-audio-status');
  await expect(audioStatus).toHaveText('Audition playing.');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');

  await page.clock.runFor(30_000);
  await expect(audioStatus).toHaveText('Audition stopped.');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
});

test('keeps separate local documents in tabs and supports file export', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept('Second.guitardsl'));
  await page.getByRole('button', { name: 'New score' }).click();
  await expect(page.getByRole('tab', { name: 'Second.guitardsl' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('tab', { name: 'Second.guitardsl' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Export source' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Second.guitardsl');
});

test('flushes same-task CodeMirror edits before redraw and tab switches without sharing undo history', async ({ page }) => {
  await page.goto('/');
  const firstTab = page.getByRole('tab', { name: 'Untitled.guitardsl' });
  await expect(firstTab).toBeVisible();
  const readTabs = () => page.evaluate(() => (window as Window & {
    __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number; saveStatus: string }>;
  }).__guitarDslReadTabs?.() ?? []);
  const initialFirst = (await readTabs())[0];
  const initialFirstSource = await readEditorSource(page);
  const redrawEdit = `${initialFirstSource}\n# same-task renderAll\n`;
  const afterRedraw = await page.evaluate(source => {
    const testWindow = window as Window & {
      __guitarDslDispatchSourceEdit?: (value: string, userEvent?: string) => boolean;
      __guitarDslRenderAll?: () => void;
      __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number; saveStatus: string }>;
    };
    testWindow.__guitarDslDispatchSourceEdit?.(source, 'input.replace');
    testWindow.__guitarDslRenderAll?.();
    return testWindow.__guitarDslReadTabs?.();
  }, redrawEdit);
  expect(afterRedraw?.find(tab => tab.key === initialFirst.key)).toMatchObject({
    source: redrawEdit, revision: initialFirst.revision + 1
  });
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const firstDraft = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const row = (await indexedDb.listDocuments('local')).find(document => document.name === 'Untitled.guitardsl');
    return row ? (await indexedDb.getDraft(row.identity))?.source : undefined;
  });
  expect(firstDraft).toBe(redrawEdit);

  const secondSource = 'title: Second tab\n\n[Verse]\nD | G |\n';
  await page.locator('#file-input').setInputFiles({
    name: 'Second.guitardsl', mimeType: 'text/plain', buffer: Buffer.from(secondSource, 'utf8')
  });
  const secondTab = page.getByRole('tab', { name: 'Second.guitardsl' });
  await expect(secondTab).toBeVisible();
  const originalSecond = (await readTabs()).find(tab => tab.key !== initialFirst.key)!;
  await firstTab.click();
  await expectEditorSource(page, redrawEdit);

  const switchEdit = `${redrawEdit}\n# same-task tab switch\n`;
  const afterSwitch = await page.evaluate(({ source, tabName }) => {
    const testWindow = window as Window & {
      __guitarDslDispatchSourceEdit?: (value: string, userEvent?: string) => boolean;
      __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number; saveStatus: string }>;
    };
    testWindow.__guitarDslDispatchSourceEdit?.(source, 'input.replace');
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find(tab => tab.textContent === tabName)?.click();
    return testWindow.__guitarDslReadTabs?.();
  }, { source: switchEdit, tabName: 'Second.guitardsl' });
  expect(afterSwitch?.find(tab => tab.key === initialFirst.key)).toMatchObject({
    source: switchEdit, revision: initialFirst.revision + 2
  });
  await expectEditorSource(page, secondSource);

  const secondEdit = `${secondSource}\n# same-task second redraw\n`;
  const afterSecondRedraw = await page.evaluate(source => {
    const testWindow = window as Window & {
      __guitarDslDispatchSourceEdit?: (value: string, userEvent?: string) => boolean;
      __guitarDslRenderAll?: () => void;
      __guitarDslReadTabs?: () => Array<{ key: string; source: string; revision: number; saveStatus: string }>;
    };
    testWindow.__guitarDslDispatchSourceEdit?.(source, 'input.replace');
    testWindow.__guitarDslRenderAll?.();
    return testWindow.__guitarDslReadTabs?.();
  }, secondEdit);
  expect(afterSecondRedraw?.find(tab => tab.key === originalSecond.key)).toMatchObject({
    source: secondEdit, revision: originalSecond.revision + 1
  });
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  const secondDraft = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const row = (await indexedDb.listDocuments('local')).find(document => document.name === 'Second.guitardsl');
    return row ? (await indexedDb.getDraft(row.identity))?.source : undefined;
  });
  expect(secondDraft).toBe(secondEdit);

  await firstTab.click();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.press('ControlOrMeta+z');
  await expectEditorSource(page, redrawEdit);
  await expect.poll(async () => (await readTabs()).find(tab => tab.key === initialFirst.key)?.source).toBe(redrawEdit);
  expect((await readTabs()).find(tab => tab.key === originalSecond.key)?.source).toBe(secondEdit);

  await secondTab.click();
  await editor.press('ControlOrMeta+z');
  await expectEditorSource(page, secondSource);
  await expect.poll(async () => (await readTabs()).find(tab => tab.key === originalSecond.key)?.source).toBe(secondSource);
  expect((await readTabs()).find(tab => tab.key === initialFirst.key)?.source).toBe(redrawEdit);
});

test('downloads a PDF from the shared score SVG renderer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Untitled.pdf');
});

test('flushes same-task source edits before Save and PDF snapshots', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toHaveAttribute('aria-busy', 'true');

  await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const commitLocal = indexedDb.commitLocal.bind(indexedDb);
    const target = window as unknown as {
      __localCommitStarted?: boolean;
      __localCommitSnapshot?: { source: string; revision: number };
      __releaseLocalCommit?: () => void;
    };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    target.__releaseLocalCommit = release;
    indexedDb.commitLocal = async (...args) => {
      target.__localCommitSnapshot = { source: args[0].source, revision: args[0].revision };
      target.__localCommitStarted = true;
      await gate;
      return commitLocal(...args);
    };
  });

  const saveSource = 'title: Same-task Save snapshot\n\n[Verse]\nAm | F | C | G |\n';
  const dispatchedSave = await page.evaluate(source => {
    const target = window as unknown as {
      __guitarDslDispatchSourceEdit?: (value: string) => boolean;
    };
    const dispatched = target.__guitarDslDispatchSourceEdit?.(source) ?? false;
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    document.querySelector<HTMLButtonElement>('#save-document')!.click();
    return { dispatched, leaveGuarded: leave.defaultPrevented };
  }, saveSource);
  expect(dispatchedSave).toEqual({ dispatched: true, leaveGuarded: true });
  await page.waitForFunction(() => (window as unknown as { __localCommitStarted?: boolean }).__localCommitStarted === true);

  const draftState = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const target = window as unknown as {
      __guitarDslReadTabs?: () => Array<{ source: string; revision: number }>;
      __localCommitSnapshot?: { source: string; revision: number };
    };
    const saved = (await indexedDb.listDocuments('local'))[0];
    return {
      tab: target.__guitarDslReadTabs?.()[0],
      commit: target.__localCommitSnapshot,
      saved: await indexedDb.getSavedDocument(saved.identity),
      draft: await indexedDb.getDraft(saved.identity)
    };
  });
  expect(draftState.tab).toMatchObject({ source: saveSource, revision: 1 });
  expect(draftState.commit).toEqual({ source: saveSource, revision: 1 });
  expect(draftState.saved?.revision).toBe(0);
  expect(draftState.draft).toMatchObject({ source: saveSource, revision: 1 });

  await page.evaluate(() => (window as unknown as { __releaseLocalCommit?: () => void }).__releaseLocalCommit?.());
  await expect(page.locator('#saved-state')).toHaveText('Saved locally');
  const committed = await page.evaluate(async () => {
    const { indexedDb } = await import('/src/storage/indexedDb.ts');
    const saved = (await indexedDb.listDocuments('local'))[0];
    return { row: await indexedDb.getSavedDocument(saved.identity), draft: await indexedDb.getDraft(saved.identity) };
  });
  expect(committed.row).toMatchObject({ source: saveSource, revision: 1 });
  expect(committed.draft).toBeUndefined();

  const pdfSource = 'title: Same-task PDF snapshot\n\n[Verse]\nF | Dm | G | C |\n';
  const downloadPromise = page.waitForEvent('download');
  const dispatchedPdf = await page.evaluate(source => {
    const target = window as unknown as {
      __guitarDslDispatchSourceEdit?: (value: string) => boolean;
    };
    const dispatched = target.__guitarDslDispatchSourceEdit?.(source) ?? false;
    document.querySelector<HTMLButtonElement>('#download-pdf')!.click();
    return dispatched;
  }, pdfSource);
  expect(dispatchedPdf).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __guitarDslReadLastPdfInput?: () => string | undefined }).__guitarDslReadLastPdfInput?.())).toBe(pdfSource);
  const pdf = await downloadPromise;
  expect(pdf.suggestedFilename()).toBe('Untitled.pdf');
  const pdfPath = await pdf.path();
  expect(pdfPath).not.toBeNull();
  expect((await readFile(pdfPath!)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
});

test('preserves a pending Preview edit when changing modes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const preview = page.frameLocator('#score-frame');
  const previewBody = preview.locator('body');
  await expect(previewBody).toHaveAttribute('data-preview-interactions-ready', 'true');
  const initialGeneration = await previewBody.getAttribute('data-preview-generation');
  await preview.locator('#preview-mode-select').selectOption('edit');
  await expect(previewBody).toHaveAttribute('data-preview-ui-mode', 'edit');
  await expect.poll(() => previewBody.getAttribute('data-preview-generation'))
    .not.toBe(initialGeneration);
  await preview.locator('#preview-edit-target').selectOption({ index: 0 });
  const editValue = preview.locator('#preview-edit-value');
  await expect(editValue).toBeEnabled();
  const sourceBeforePendingEdit = await readEditorSource(page);
  const pendingValue = 'pending edit';
  await editValue.fill(pendingValue);
  await preview.locator('#preview-mode-select').selectOption('normal');
  await expect(preview.locator('#preview-edit-status')).toHaveText('Apply the pending Preview edit before changing modes.');
  await expect(editValue).toHaveValue(pendingValue);
  await expectEditorSource(page, sourceBeforePendingEdit);
});

test('keeps a narrow workspace usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'GuitarDSL source editor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Score view' }).click();
  await expect(page.locator('#source-pane')).toBeHidden();
  await expect(page.frameLocator('#score-frame').locator('.spread-sheet svg').first()).toBeVisible();
});

test('preserves the mounted workspace and locale across persisted page transitions while stopping audio', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Untitled.guitardsl' })).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  const preview = page.frameLocator('#score-frame');
  const priorRevision = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await editor.fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorRevision);
  await expect(preview.locator('body')).toHaveAttribute('data-preview-interactions-ready', 'true');
  await preview.locator('#btn-play').click();
  await expect(preview.locator('#btn-pause')).toBeEnabled();
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  const originalEditor = await editor.evaluateHandle(element => element);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await expect(preview.locator('#btn-pause')).toBeDisabled();

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);

  await page.getByRole('tab', { name: 'Progression' }).click();
  await expect(page.locator('#candidate-list li').first()).toBeVisible();
  await page.getByRole('button', { name: 'Audition' }).click();
  const audioStatus = page.locator('#progression-audio-status');
  await expect(audioStatus).toHaveText('Audition playing.');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await expect(audioStatus).toHaveText('Audition stopped.');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await expect(audioStatus).toHaveText('Audition stopped.');
  await expect(preview.locator('#btn-play')).toBeEnabled();
  await expect(preview.locator('#btn-pause')).toBeDisabled();
  expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);
  await editor.fill('title: Workspace resumed\n');
  await expect(page.locator('.cm-content')).toContainText('Workspace resumed');

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  const sourceBeforeLocaleResume = await readEditorSource(page);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expectEditorSource(page, sourceBeforeLocaleResume);
  expect(await page.locator('.cm-content').evaluate((element, original) => element === original, originalEditor)).toBe(true);
});

test('Developer Log collects in the background, filters, clears, and keeps Problems available', async ({ page }, testInfo) => {
  await page.goto('/');
  const developerLogButton = page.locator('#toggle-developer-log');
  await expect(developerLogButton).toBeVisible();
  await developerLogButton.click();
  const panel = page.locator('#developer-log-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.developer-log-row').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('developer-log-en-light.png') });
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Theme: Dark', exact: true }).click();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await page.screenshot({ path: testInfo.outputPath('developer-log-ja-dark.png') });
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'テーマ: ライト', exact: true }).click();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: English', exact: true }).click();
  await panel.getByRole('searchbox', { name: 'Search logs' }).fill('app.started');
  await expect(panel.locator('.developer-log-row')).toHaveCount(1);
  await panel.getByRole('searchbox', { name: 'Search logs' }).fill('');
  await page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', { name: 'Clear logs' }).click();
  await expect(panel.locator('.developer-log-empty')).toHaveText('No log entries');

  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Show Developer Log', exact: true }).click();
  await expect(developerLogButton).toBeHidden();
  await expect(page.locator('#problems-panel')).toBeVisible();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Show Developer Log', exact: true }).click();
  await expect(developerLogButton).toBeVisible();
});

test('Workspace starts and saves while Developer Log IndexedDB initialization is pending', async ({ page }) => {
  await page.addInitScript(() => {
    const target = window as Window & {
      __developerLogOpenHeld?: boolean;
      __releaseDeveloperLogOpen?: () => void;
    };
    const nativeOpen = IDBFactory.prototype.open;
    let held = false;
    IDBFactory.prototype.open = function(name: string, version?: number): IDBOpenDBRequest {
      const request = nativeOpen.call(this, name, version);
      if (name !== 'guitardsl-developer-logs' || held) return request;
      held = true;
      let successHandler: ((this: IDBOpenDBRequest, event: Event) => unknown) | null = null;
      Object.defineProperty(request, 'onsuccess', {
        configurable: true,
        get: () => successHandler,
        set: handler => { successHandler = handler as typeof successHandler; }
      });
      request.addEventListener('success', event => {
        target.__developerLogOpenHeld = true;
        target.__releaseDeveloperLogOpen = () => {
          const handler = successHandler;
          successHandler = null;
          handler?.call(request, event);
        };
      }, { once: true });
      return request;
    };
  });
  await page.goto('/');
  await waitForWorkspaceReady(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __developerLogOpenHeld?: boolean }).__developerLogOpenHeld)).toBe(true);
  const source = 'title: Workspace starts before log storage\n';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(source);
  await expect(page.locator('#saved-state')).toHaveText('Local draft saved');
  await page.evaluate(() => (window as Window & { __releaseDeveloperLogOpen?: () => void }).__releaseDeveloperLogOpen?.());
  await expect.poll(async () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records.some(record => record.event === 'app.started');
  })).toBe(true);
});

test('Developer Log records real compiler, Preview, Inspector, and PDF operations', async ({ page }) => {
  await page.goto('/');
  await waitForWorkspaceReady(page);
  await waitForInitialPreviewToSettle(page);
  const preview = page.frameLocator('#score-frame');
  const priorVersion = Number(await preview.locator('body').getAttribute('data-preview-document-version'));
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await expect.poll(async () => Number(await preview.locator('body').getAttribute('data-preview-document-version')))
    .toBeGreaterThan(priorVersion);
  await page.getByRole('tab', { name: 'Transform' }).click();
  const download = page.waitForEvent('download');
  await page.locator('#download-pdf').click();
  expect((await download).suggestedFilename()).toBe('Untitled.pdf');
  const readRuntimeLogs = () => page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    return (await createDeveloperLogDatabase().load(10_000)).records;
  });
  const operations = [
    ['Compiler', 'compiler.parse'], ['Preview', 'preview.render'], ['Inspector', 'inspector.update'], ['PDF', 'pdf.export']
  ] as const;
  await expect.poll(async () => {
    const records = await readRuntimeLogs();
    return operations.every(([category, operation]) => {
      const start = records.find(record => record.category === category && record.operation === operation && record.outcome === 'started');
      return Boolean(start?.correlationId && records.some(record => record.category === category && record.operation === operation
        && record.correlationId === start.correlationId && (record.outcome === 'success' || record.outcome === 'failure')));
    });
  }).toBe(true);
  const records = await readRuntimeLogs();
  for (const [category, operation] of operations) {
    const start = records.find(record => record.category === category && record.operation === operation && record.outcome === 'started');
    const terminal = records.find(record => record.category === category && record.operation === operation
      && (record.outcome === 'success' || record.outcome === 'failure'));
    expect(start?.correlationId, `${category} start correlation`).toBeTruthy();
    expect(terminal?.correlationId, `${category} terminal correlation`).toBe(start?.correlationId);
  }
});

test('dedicated log IndexedDB trims 10,001 and 100,001 rows and makes Clear win queued writes', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await waitForWorkspaceReady(page);
  const result = await page.evaluate(async () => {
    const { createDeveloperLogDatabase } = await import('/src/logging/developerLogDatabase.ts');
    const firstTab = createDeveloperLogDatabase();
    const secondTab = createDeveloperLogDatabase();
    const start = await firstTab.load(10_000);
    await firstTab.clear();
    const generation = (await firstTab.load(10_000)).generation;
    const appendRange = async (begin: number, count: number) => {
      const rows = Array.from({ length: count }, (_, offset) => ({
        id: `fixture-${begin + offset}`, timestamp: new Date(1_700_000_000_000 + begin + offset).toISOString(),
        level: 'TRACE', category: 'System', event: 'system.lifecycle', message: `system.lifecycle operation_number=${begin + offset}`,
        sessionId: 'fixture-session-0001', operationNumber: begin + offset
      }));
      return firstTab.append(generation, rows);
    };
    await appendRange(0, 10_001);
    const atTenThousand = await firstTab.load(10_000);
    for (let begin = 10_001; begin < 100_001; begin += 10_000) await appendRange(begin, 10_000);
    const atHundredThousand = await firstTab.load(10_000);
    const clearGeneration = atHundredThousand.generation;
    const race = await Promise.all([
      firstTab.append(clearGeneration, [{
        id: 'fixture-race', timestamp: new Date().toISOString(), level: 'INFO', category: 'System', event: 'system.lifecycle',
        message: 'system.lifecycle outcome=success', sessionId: 'fixture-session-0001'
      }]),
      secondTab.clear()
    ]);
    const afterRace = await firstTab.load(10_000);
    return {
      initialCount: start.count,
      tenThousand: { count: atTenThousand.count, first: atTenThousand.records[0]?.operationNumber, last: atTenThousand.records.at(-1)?.operationNumber },
      hundredThousand: { count: atHundredThousand.count, first: atHundredThousand.records[0]?.operationNumber, last: atHundredThousand.records.at(-1)?.operationNumber },
      race: { appendKind: race[0].kind, generation: afterRace.generation, count: afterRace.count }
    };
  });
  expect(result.tenThousand).toEqual({ count: 10_000, first: 1, last: 10_000 });
  expect(result.hundredThousand).toEqual({ count: 10_000, first: 90_001, last: 100_000 });
  expect(result.race.generation).toBeGreaterThan(0);
  expect(result.race.count).toBe(0);
  expect(['committed', 'stale']).toContain(result.race.appendKind);
});



test('Learning Center searches, links, renders examples and restores focus', async ({ page }) => {
  await page.goto('/');
  const help = page.locator('#help-button');
  await help.click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await expect(center).toBeVisible();
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Syntax Reference' }).click();
  await expect(center.locator('ol > li')).toHaveCount(19);
  await center.getByRole('link', { name: 'Guitar Tablature' }).click();
  await expect(page).toHaveURL(/#learning\/chapter\/19$/);
  await expect(center.getByRole('heading', { name: '19. Guitar Tablature' })).toBeVisible();
  await center.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/section\/syntax$/);
  await center.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/chapter\/19$/);
  await center.getByRole('searchbox').fill('stroke');
  await expect(center.getByRole('status').first()).toContainText('results');
  await center.getByRole('searchbox').fill('no-such-learning-term-xyz');
  await expect(center.getByText('No results found.')).toBeVisible();
  await center.getByRole('searchbox').fill('');
  await center.getByRole('link', { name: 'Samples', exact: true }).click();
  await center.locator('.learning-content li a').first().click();
  await expect(center.locator('.learning-score svg').first()).toBeVisible();
  await expect(center.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(help).toBeFocused();
  await page.goto('/#learning/chapter/19');
  await expect(page.getByRole('heading', { name: '19. Guitar Tablature' })).toBeVisible();
});

test('Learning history preserves repeated entries across close and browser navigation', async ({ page }) => {
  await page.goto('/#learning/section/home');
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  const nav = center.getByRole('navigation', { name: 'Learning navigation' });
  await nav.getByRole('link', { name: 'Syntax Reference' }).click();
  await center.getByRole('link', { name: 'Guitar Tablature' }).click();
  await nav.getByRole('link', { name: 'Syntax Reference' }).click();
  await center.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/chapter\/19$/);
  await center.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/section\/syntax$/);
  await expect(center.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled();
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goBack();
  await expect(center).toBeVisible();
  await expect(center.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled();
  await center.getByRole('link', { name: 'Guitar Tablature' }).click();
  await center.getByRole('searchbox').fill('Guitar Tablature');
  await center.locator('.learning-content').getByRole('link', { name: '19. Guitar Tablature' }).click();
  await expect(center.getByRole('searchbox')).toHaveValue('');
  await expect(center.getByRole('heading', { name: '19. Guitar Tablature' })).toBeVisible();
  await center.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/section\/syntax$/);
});

test('Learning audio owns one scheduler and releases Preview and Inspector in order', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/');
  await recordAudioTimeline(page);
  const editor = page.getByRole('textbox', { name: 'GuitarDSL source editor' });
  await editor.fill('key: C\n\n[Verse]\nC | G | Am | F |\n');
  await waitForInitialPreviewToSettle(page);
  const preview = page.frameLocator('#score-frame');
  await preview.locator('#btn-play').click();
  await expect.poll(async () => (await readAudioTimeline(page)).some(e => e.scope === 'preview' && e.kind === 'oscillator-started')).toBe(true);
  await page.locator('#help-button').click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  const starter = center.getByRole('region', { name: 'Stroke Practice Starter' });
  const solution = center.getByRole('region', { name: 'Wind Compass' });
  await starter.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(starter.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await solution.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(solution.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await expect(starter.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await page.locator('#inspector-tab-progression').click();
  await page.getByRole('button', { name: 'Audition' }).click();
  await expect(page.locator('#progression-audio-status')).toHaveText('Audition playing.');
  await page.locator('#help-button').click();
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  await center.getByRole('region', { name: 'Stroke Practice Starter' }).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(center.getByRole('region', { name: 'Stroke Practice Starter' }).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await preview.locator('#btn-play').click();
  const timeline = await readAudioTimeline(page);
  assertPreviewAndInspectorAudioNeverOverlap(timeline);
  const active = new Map<string, string>();
  for (const event of timeline) {
    if (event.kind === 'oscillator-started' && event.contextId) active.set(event.id, event.contextId);
    if (event.kind === 'oscillator-stopped') active.delete(event.id);
    if (event.kind === 'closed') for (const [id, context] of active) if (context === event.id) active.delete(id);
    expect(new Set(active.values()).size, 'only one audio context may schedule sound').toBeLessThanOrEqual(1);
  }
});

test('Learning audio fails closed when Inspector stop acknowledgement is withheld', async ({ page }) => {
  await startInspectorAudition(page);
  await recordAudioTimeline(page);
  await holdInspectorStopAcknowledgement(page);
  await page.locator('#help-button').click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  await center.getByRole('region', { name: 'Stroke Practice Starter' }).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __issue212StopAckHeld?: boolean }).__issue212StopAckHeld)).toBe(true);
  await expect(center.getByText('Playback unavailable')).toBeVisible({ timeout: 6000 });
  expect((await readAudioTimeline(page)).filter(e => e.kind === 'oscillator-started')).toHaveLength(0);
  await releaseInspectorStopAcknowledgement(page);
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Learning audio keeps the latest rapid intent and stops on topic navigation', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/#learning/topic/language-rhythm-strokes');
  await waitForInitialPreviewToSettle(page);
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  const starter = center.getByRole('region', { name: 'Stroke Practice Starter', exact: true });
  const sample = center.getByRole('region', { name: 'Wind Compass', exact: true });
  await expect(starter).toBeVisible();
  await expect(sample).toBeVisible();
  await center.evaluate((element, scores) => {
    for (const name of scores) {
      const example = element.querySelector(`.learning-example[aria-label="${name}"]`);
      const play = Array.from(example?.querySelectorAll('button') ?? []).find(button => button.textContent?.trim() === 'Play');
      if (!play) throw new Error(`Missing Play button for ${name}`);
      play.click();
    }
  }, ['Stroke Practice Starter', 'Wind Compass']);
  await expect(sample.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await expect(starter.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Syntax Reference' }).click();
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Learning audio releases its lease across persisted page transitions', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/#learning/topic/language-rhythm-strokes');
  await waitForInitialPreviewToSettle(page);
  await recordAudioTimeline(page);
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  const starter = center.getByRole('region', { name: 'Stroke Practice Starter' });
  await starter.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await readAudioTimeline(page)).some(e => e.scope === 'host' && e.kind === 'oscillator-started')).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.activeLeaseId).toBeUndefined();
  await expect.poll(async () => {
    const events = (await readAudioTimeline(page)).filter(e => e.scope === 'host');
    const started = new Set(events.filter(e => e.kind === 'oscillator-started').map(e => e.id));
    for (const event of events) if (event.kind === 'oscillator-stopped') started.delete(event.id);
    return started.size;
  }).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('.app-shell')).toHaveJSProperty('inert', false);
  const preview = page.frameLocator('#score-frame');
  await expect(preview.locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await preview.locator('#btn-play').click();
  await expect.poll(async () => (await readAudioTimeline(page)).some(e => e.scope === 'preview' && e.kind === 'oscillator-started')).toBe(true);
  await preview.locator('#btn-stop').click();
  await page.locator('#help-button').click();
  await center.getByRole('searchbox').fill('Rhythm and Strokes');
  await center.locator('a[href="#learning/topic/language-rhythm-strokes"]').click();
  const priorStarts = (await readAudioTimeline(page)).filter(e => e.scope === 'host' && e.kind === 'oscillator-started').length;
  await starter.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(starter.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await expect.poll(async () => (await readAudioTimeline(page)).filter(e => e.scope === 'host' && e.kind === 'oscillator-started').length).toBeGreaterThan(priorStarts);
});

test('Learning audio keeps the center open on Stop failure and allows recovery', async ({ page }) => {
  await installFakeAudio(page);
  await page.goto('/#learning/topic/language-rhythm-strokes');
  await waitForInitialPreviewToSettle(page);
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  const starter = center.getByRole('region', { name: 'Stroke Practice Starter' });
  await starter.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(starter.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(2);
  await page.evaluate(() => { (window as Window & { __guitarDslFailAudioSuspend?: boolean }).__guitarDslFailAudioSuspend = true; });
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(center.getByText('Playback unavailable')).toBeVisible();
  await expect(center).toBeVisible();
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-progression-audio-locked', 'true');
  await page.evaluate(() => { (window as Window & { __guitarDslFailAudioSuspend?: boolean }).__guitarDslFailAudioSuspend = false; });
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(center).toBeHidden();
  await expect.poll(async () => (await readPreviewDeliveryTestState(page))?.activeLeaseId).toBeUndefined();
  await expect(page.frameLocator('#score-frame').locator('body')).toHaveAttribute('data-progression-audio-locked', 'false');
});

test('Learning history truncates forward entries when closing from the middle', async ({ page }) => {
  await page.goto('/#learning/section/home');
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Syntax Reference' }).click();
  await center.getByRole('link', { name: 'Guitar Tablature' }).click();
  await center.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#learning\/section\/syntax$/);
  await expect(center.getByRole('button', { name: 'Forward', exact: true })).toBeEnabled();
  await center.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goBack();
  await expect(center).toBeVisible();
  await expect(center.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled();
});

test('Learning examples copy exact source, open independent documents and persist recents', async ({ page }) => {
  await installDeferredClipboard(page);
  await page.goto('/');
  const original = 'title: Original\n\n| C |';
  await page.getByRole('textbox', { name: 'GuitarDSL source editor' }).fill(original);
  await page.locator('#help-button').click();
  const center = page.getByRole('dialog', { name: 'Learning Center' });
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Samples' }).click();
  await center.locator('.learning-content li a').first().click();
  const source = await center.locator('.learning-example pre code').innerText();
  await center.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(center.getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __clipboardWritten?: string }).__clipboardWritten)).toBe(source);
  await center.getByRole('button', { name: 'Open example' }).click();
  await expectEditorSource(page, source);
  await page.locator('#help-button').click();
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Samples' }).click();
  await center.locator('.learning-content li a').first().click();
  await center.getByRole('button', { name: 'Open example' }).click();
  await expectEditorSource(page, source);
  const tabs = await page.evaluate(() => (window as Window & { __guitarDslReadTabs?: () => Array<{ source: string; revision: number }> }).__guitarDslReadTabs?.() ?? []);
  expect(tabs.filter(t => t.source === source)).toHaveLength(2);
  expect(tabs.some(t => t.source === original)).toBe(true);
  await page.reload();
  await page.locator('#help-button').click();
  await center.getByRole('navigation', { name: 'Learning navigation' }).getByRole('link', { name: 'Recent Learning' }).click();
  await expect(center.locator('.learning-content li a').first()).toBeVisible();
});

test('Learning Center reports copy failure and supports keyboard in narrow Japanese dark mode', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('unavailable'); } } });
    document.execCommand = () => false;
  });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'Language: 日本語' }).click();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitemradio', { name: 'テーマ: ダーク' }).click();
  const help = page.locator('#help-button');
  await help.click();
  const center = page.getByRole('dialog', { name: '学習センター' });
  await expect(center.getByRole('heading', { name: '学習センター' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(center.getByRole('button', { name: '既存のヘルプ' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(center.getByRole('button', { name: '閉じる' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(center.getByRole('button', { name: '既存のヘルプ' })).toBeFocused();
  await center.getByRole('navigation', { name: '学習メニュー' }).getByRole('link', { name: 'サンプル' }).click();
  await center.locator('.learning-content li a').first().click();
  await center.getByRole('button', { name: 'コピー', exact: true }).click();
  await expect(center.getByText('コピーできませんでした')).toBeVisible();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark');
  expect(await center.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
});


test('Learning Center visual evidence', async ({ page, browserName }) => {
  test.skip(process.env.GUITARDSL_E2E_216_CAPTURE !== '1' || browserName !== 'chromium');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#learning/topic/language-rhythm-strokes');
  await expect(page.getByRole('heading', { name: 'Rhythm and Strokes' })).toBeVisible();
  await expect(page.locator('.learning-score svg').first()).toBeVisible();
  const dir = resolve('..', 'docs/status/evidence/issue-216');
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: resolve(dir, 'web-learning-rhythm.png') });
  await page.goto('/#learning/example/wind-compass-score');
  await expect(page.locator('.learning-score svg').first()).toBeVisible();
  await page.screenshot({ path: resolve(dir, 'web-learning-score.png') });
});
