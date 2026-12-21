#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let stage = 'runner-initialization';
let browser;
let api;
let assertions = 0;
function check(condition, name) {
  if (!condition) throw new Error(name);
  assertions += 1;
}
function nativeKey(key) {
  require('node:child_process').execFileSync('xdotool', ['key', '--clearmodifiers', key], { stdio: 'ignore' });
}
function focusWindowAndGeometry() {
  const ids = require('node:child_process').execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'CoDataForge'], { encoding: 'utf8' }).trim().split(/\s+/);
  check(ids.length === 1 && /^\d+$/.test(ids[0]), 'one-visible-app-window');
  require('node:child_process').execFileSync('xdotool', ['windowfocus', '--sync', ids[0]], { stdio: 'ignore' });
  const raw = require('node:child_process').execFileSync('xdotool', ['getwindowgeometry', '--shell', ids[0]], { encoding: 'utf8' });
  const geometry = Object.fromEntries(raw.trim().split('\n').map((line) => line.split('=')));
  return `${geometry.WIDTH}x${geometry.HEIGHT}`;
}
async function appMetrics(page) {
  return page.evaluate(() => ({
    cssWidth: window.innerWidth,
    dpr: window.devicePixelRatio,
    pinchScale: window.visualViewport?.scale ?? 1,
    documentWidth: document.documentElement.scrollWidth,
    documentHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight,
  }));
}
async function inspectAt200(page, baseline, fixedGeometry, screenName) {
  const measured = await appMetrics(page);
  const dprRatio = measured.dpr / baseline.dpr;
  const cssViewportRatio = baseline.cssWidth / measured.cssWidth;
  check(Math.abs(dprRatio - 2) < 0.025 && Math.abs(cssViewportRatio - 2) < 0.025, `${screenName}-native-zoom-ratios`);
  check(Math.abs(dprRatio - cssViewportRatio) < 0.025 && measured.pinchScale === 1, `${screenName}-zoom-not-pinch`);
  check(focusWindowAndGeometry() === fixedGeometry, `${screenName}-fixed-desktop-window`);
  check(measured.documentWidth <= measured.cssWidth + 1, `${screenName}-document-no-horizontal-overflow`);
  nativeKey('Tab');
  const focus = await page.evaluate(() => {
    const element = document.activeElement;
    const rect = element?.getBoundingClientRect();
    const style = element ? getComputedStyle(element) : null;
    return {
      usable: !!element && element !== document.body && element !== document.documentElement &&
        element.matches('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])') &&
        !('disabled' in element && element.disabled) && style?.visibility !== 'hidden' && style?.display !== 'none' &&
        !!rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
        rect.top < window.innerHeight && rect.left < window.innerWidth,
    };
  });
  check(focus.usable, `${screenName}-visible-keyboard-action`);
  return { dprRatio, cssViewportRatio, documentHeight: measured.documentHeight, viewportHeight: measured.viewportHeight };
}
async function expectHeading(page, name, heading) {
  await page.getByRole('heading', { name: heading, exact: true }).waitFor({ state: 'visible' });
  check(true, `${name}-heading-visible`);
}
async function requestOk(response, expected, name) {
  check(response.status() === expected, name);
  return expected === 204 ? null : response.json();
}

try {
  stage = 'runner-preflight';
  check(process.env.DISPLAY === ':99', 'xvfb-display-environment');
  check(process.getuid() !== 0, 'chrome-must-run-nonroot');
  const clientModule = process.env.CDF_PLAYWRIGHT_MODULE;
  check(!!clientModule, 'playwright-client-configured');
  const { chromium, request } = require(clientModule);
  const baseUrl = 'http://127.0.0.1:8080';
  api = await request.newContext({ baseURL: baseUrl, extraHTTPHeaders: { Origin: baseUrl } });

  stage = 'synthetic-api-fixture';
  const random = randomUUID().replaceAll('-', '');
  const login = `native-zoom-${random.slice(0, 18)}`;
  const password = `Synthetic-${random}-Pass9!`;
  const registeredResponse = await api.post('/api/v1/auth/register', { data: { login, password, locale: 'en' } });
  const session = await requestOk(registeredResponse, 201, 'synthetic-register');
  const csrf = session.csrf_token;
  check(typeof csrf === 'string' && csrf.length > 0, 'synthetic-session-csrf-present');
  const ownerHeaders = { 'X-CSRF-Token': csrf };
  const projectResponse = await api.post('/api/v1/projects', {
    headers: ownerHeaders,
    data: { name: `Native zoom synthetic ${random.slice(0, 10)}`, description: 'Disposable browser acceptance fixture', dataset_type: 'sft' },
  });
  const project = await requestOk(projectResponse, 201, 'synthetic-project-created');
  const tabId = `native-zoom-fixture-${random.slice(0, 20)}`;
  const conversationResponse = await api.post(`/api/v1/projects/${project.id}/conversations`, {
    headers: { ...ownerHeaders, 'X-Tab-ID': tabId },
    data: {
      status: 'draft',
      data: { type: 'sft', messages: [{ role: 'user', content: 'Synthetic native zoom prompt' }, { role: 'assistant', content: 'Synthetic native zoom response' }] },
    },
  });
  const conversation = await requestOk(conversationResponse, 201, 'synthetic-draft-created');
  check(conversation.status === 'draft' && typeof conversation.lease_token === 'string', 'synthetic-draft-and-creation-lease');
  const releaseResponse = await api.delete(`/api/v1/projects/${project.id}/conversations/${conversation.id}/lease`, {
    headers: { ...ownerHeaders, 'X-Tab-ID': tabId }, data: { lease_token: conversation.lease_token },
  });
  await requestOk(releaseResponse, 204, 'synthetic-creation-lease-released');

  stage = 'native-browser-connection';
  try {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  } catch {
    console.log('NOT RUN sandboxed-Chrome-CDP-unavailable');
    process.exitCode = 2;
    throw new Error('already-reported-not-run');
  }
  const page = browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith(`${baseUrl}/`));
  if (!page) {
    console.log('NOT RUN sandboxed-Chrome-app-tab-unavailable');
    process.exitCode = 2;
    throw new Error('already-reported-not-run');
  }
  page.setDefaultTimeout(20_000);
  check(new URL(page.url()).hostname === '127.0.0.1', 'loopback-only-browser-origin');

  stage = 'regular-synthetic-ui-login';
  await page.getByLabel('Login', { exact: true }).fill(login);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expectHeading(page, 'dashboard', 'CoDataForge');

  stage = 'native-zoom-baseline';
  const fixedGeometry = focusWindowAndGeometry();
  nativeKey('ctrl+0');
  await page.waitForTimeout(200);
  const baseline = await appMetrics(page);
  check(baseline.dpr > 0 && baseline.pinchScale === 1 && baseline.cssWidth > 0, '100-percent-baseline');
  check(focusWindowAndGeometry() === fixedGeometry, '100-percent-window-size-stable');
  nativeKey('ctrl+plus');
  nativeKey('ctrl+plus');
  nativeKey('ctrl+plus');
  nativeKey('ctrl+plus');
  nativeKey('ctrl+plus');
  await page.waitForFunction((dpr) => window.devicePixelRatio / dpr >= 1.98, baseline.dpr, { timeout: 10_000 });

  stage = 'dashboard-200-percent';
  await expectHeading(page, 'dashboard', 'CoDataForge');
  await page.getByText(project.name, { exact: true }).waitFor({ state: 'visible' });
  check(true, 'synthetic-project-visible-on-dashboard');
  const dashboardMetrics = await inspectAt200(page, baseline, fixedGeometry, 'dashboard');

  stage = 'draft-conversation-editor-200-percent';
  await page.goto(`${baseUrl}/app.html#/p/${encodeURIComponent(project.id)}/data`, { waitUntil: 'domcontentloaded' });
  await expectHeading(page, 'editor-project', project.name);
  const conversations = page.locator('section[aria-label="Conversations"]');
  await conversations.waitFor({ state: 'visible' });
  const draftRow = conversations.locator('button[data-conversation-id]').filter({ hasText: 'Synthetic native zoom prompt' });
  await draftRow.waitFor({ state: 'visible' });
  check(await draftRow.count() === 1, 'draft-conversation-row-visible');
  await draftRow.click();
  const editor = page.locator('aside[aria-label="Conversation editor"]');
  await editor.waitFor({ state: 'visible' });
  const prompt = editor.getByRole('textbox', { name: 'user message content' });
  await prompt.waitFor({ state: 'visible' });
  check((await prompt.inputValue()) === 'Synthetic native zoom prompt', 'draft-editor-field-value');
  const closeEditor = editor.getByRole('button', { name: 'Close', exact: true });
  await closeEditor.waitFor({ state: 'visible' });
  const editorMetrics = await inspectAt200(page, baseline, fixedGeometry, 'conversation-editor');
  await closeEditor.click();
  await editor.waitFor({ state: 'hidden' });

  stage = 'settings-200-percent';
  await page.goto(`${baseUrl}/app.html#/settings`, { waitUntil: 'domcontentloaded' });
  await expectHeading(page, 'settings', 'Settings');
  const themeSwitch = page.locator('#light-theme');
  await themeSwitch.waitFor({ state: 'visible' });
  check(await themeSwitch.isEnabled(), 'settings-theme-control-enabled');
  const settingsMetrics = await inspectAt200(page, baseline, fixedGeometry, 'settings');

  console.log(`PASS native-200 dashboard/editor/settings; dpr=${dashboardMetrics.dprRatio.toFixed(3)}/${editorMetrics.dprRatio.toFixed(3)}/${settingsMetrics.dprRatio.toFixed(3)}; css=${dashboardMetrics.cssViewportRatio.toFixed(3)}/${editorMetrics.cssViewportRatio.toFixed(3)}/${settingsMetrics.cssViewportRatio.toFixed(3)}; fixed-window=${fixedGeometry}; assertions=${assertions}`);
} catch (error) {
  if (error?.message !== 'already-reported-not-run') {
    const marker = ['runner-initialization', 'runner-preflight', 'native-browser-connection'].includes(stage) ? 'NOT RUN' : 'FAIL';
    console.log(`${marker} ${stage}; assertions=${assertions}`);
  }
  process.exitCode ||= 1;
} finally {
  await browser?.close().catch(() => undefined);
  await api?.dispose().catch(() => undefined);
}
