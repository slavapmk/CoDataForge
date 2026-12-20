#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const baseUrl = process.env.CDF_BASE_URL;
const playwrightModule = process.env.CDF_PLAYWRIGHT_MODULE;
if (!baseUrl || !playwrightModule) throw new Error('Set CDF_BASE_URL and CDF_PLAYWRIGHT_MODULE.');
const suppliedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(suppliedBase.hostname)) {
  throw new Error(`Only a loopback BASE URL is allowed, received ${suppliedBase.hostname}.`);
}
const appUrl = new URL('/app.html', suppliedBase.origin);
const { chromium } = await import(pathToFileURL(playwrightModule).href);
const browser = await chromium.launch({ headless: true });
const contexts = [];
let checks = 0;
const runId = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
const password = process.env.CDF_SMOKE_PASSWORD ?? `Smoke_${crypto.randomUUID()}_a9!`;
const projectNameFor = (locale) => `CDF smoke ${locale} ${runId}`;
const urlFor = (hash) => `${appUrl.href}${hash}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  checks += 1;
}
function localized(locale, en, ru) {
  return locale === 'en' ? en : ru;
}
async function visible(locator, name) {
  await locator.waitFor({ state: 'visible' });
  assert(await locator.isVisible(), `${name} is not visible`);
}
async function api(page, method, path, body, fileContent) {
  const result = await page.evaluate(async ({ method, path, body, fileContent }) => {
    const csrf = document.cookie.split('; ').find((part) => part.startsWith('csrf_token='))?.slice('csrf_token='.length)
      ?? document.cookie.split('; ').find((part) => part.startsWith('csrf='))?.slice('csrf='.length);
    const headers = {};
    let payload;
    if (fileContent !== undefined) {
      payload = new FormData();
      payload.append('file', new File([fileContent], 'synthetic-smoke.jsonl', { type: 'application/x-ndjson' }));
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    if (csrf) headers['X-CSRF-Token'] = decodeURIComponent(csrf);
    const response = await fetch(`/api/v1${path}`, { method, headers, body: payload, credentials: 'include' });
    let responseBody;
    try { responseBody = await response.json(); } catch { responseBody = null; }
    return { status: response.status, body: responseBody };
  }, { method, path, body, fileContent });
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`${method} ${path} returned ${result.status}: ${JSON.stringify(result.body)}`);
  }
  return result.body;
}
async function createFixture(page, locale) {
  await page.goto(appUrl.href, { waitUntil: 'domcontentloaded' });
  const login = `cdf-smoke-${locale}-${runId}`;
  const registered = await api(page, 'POST', '/auth/register', { login, password, locale });
  assert(registered?.authenticated === true && registered?.user?.login === login, `${locale} synthetic registration created an authenticated owner`);
  assert(registered.user.locale === locale, `registration response confirms ${locale} locale`);
  const projectName = projectNameFor(locale);
  const project = await api(page, 'POST', '/projects', {
    name: projectName,
    description: `Synthetic responsive smoke fixture (${locale})`,
    dataset_type: 'sft',
    target_model_id: '',
  });
  assert(project?.my_role === 'owner' && project?.name === projectName, `${locale} API fixture is an owner project`);
  const fixture = [
    { messages: [{ role: 'user', content: `Synthetic ${locale} smoke prompt A` }, { role: 'assistant', content: `Synthetic ${locale} smoke answer A` }] },
    { messages: [{ role: 'user', content: `Synthetic ${locale} smoke prompt B` }, { role: 'assistant', content: `Synthetic ${locale} smoke answer B` }] },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n';
  const upload = await api(page, 'POST', `/projects/${encodeURIComponent(project.id)}/uploads`, undefined, fixture);
  assert(typeof upload?.id === 'string' && upload?.size_bytes > 0, `${locale} API staged the synthetic JSONL upload`);
  let job = await api(page, 'POST', `/projects/${encodeURIComponent(project.id)}/jobs`, {
    kind: 'import', options: {}, upload_id: upload.id, idempotency_key: crypto.randomUUID(),
  });
  for (let attempt = 0; attempt < 120 && (job.state === 'queued' || job.state === 'running'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    job = await api(page, 'GET', `/jobs/${encodeURIComponent(job.id)}`);
  }
  assert(job.state === 'succeeded', `${locale} synthetic import job succeeded (${job.error_code ?? job.state})`);
  assert(job.report?.imported === 2 && job.report?.error_count === 0, `${locale} import reports two synthetic conversations and no errors`);
  const profile = await api(page, 'GET', '/auth/me');
  assert(profile?.user?.locale === locale, `${locale} persisted profile starts in the registered locale`);

  // Registration happened through fetch, outside React. Fully reload so AuthGate
  // resolves the new session before the matrix starts navigating by hash.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: 'CoDataForge' }), `${locale} authenticated dashboard after session reload`);
  return { projectId: project.id, projectName, login };
}
async function setTheme(page, theme) {
  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  const lightSwitch = page.locator('#light-theme');
  await lightSwitch.waitFor({ state: 'visible' });
  await lightSwitch.click({ trial: true });
  const isLight = await lightSwitch.getAttribute('aria-checked') === 'true';
  if (isLight !== (theme === 'light')) {
    const preferenceSaved = page.waitForResponse((response) => {
      const request = response.request();
      return new URL(response.url()).pathname.endsWith('/api/v1/auth/preferences') && request.method() === 'PATCH';
    });
    await lightSwitch.click();
    const response = await preferenceSaved;
    assert(response.ok(), `theme preference PATCH returned ${response.status()}`);
    const savedUser = await response.json();
    assert(savedUser.theme === theme, `server saved theme ${theme}`);
  }
  await page.waitForFunction((light) => document.documentElement.classList.contains('light') === light, theme === 'light');
  assert((await lightSwitch.getAttribute('aria-checked')) === String(theme === 'light'), `settings switch confirms ${theme} theme`);
}
async function verifyUiLocaleSwitch(page) {
  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: /^Settings$/ }), 'English settings before UI locale switch');
  await page.locator('button[aria-label^="Account menu"]').first().click();
  const languageItem = page.getByRole('menuitem').filter({ hasText: /Change language/i });
  await visible(languageItem, 'English account language menu item');
  await languageItem.click({ trial: true });
  assert((await languageItem.innerText()).toUpperCase().includes('RU'), 'English account offers Russian switch');
  const preferenceSaved = page.waitForResponse((response) => {
    const request = response.request();
    return new URL(response.url()).pathname.endsWith('/api/v1/auth/preferences') && request.method() === 'PATCH';
  });
  await languageItem.click();
  const response = await preferenceSaved;
  assert(response.ok(), `UI locale preference PATCH returned ${response.status()}`);
  const savedUser = await response.json();
  assert(savedUser.locale === 'ru', 'server saved Russian UI locale');
  await visible(page.getByRole('heading', { name: /^Настройки$/ }), 'Russian settings after UI locale switch');
  const profile = await api(page, 'GET', '/auth/me');
  assert(profile?.user?.locale === 'ru', 'GET auth/me confirms Russian locale persistence');
}
async function noDocumentOverflow(page, label, theme) {
  const result = await page.evaluate(() => ({
    width: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    light: document.documentElement.classList.contains('light'),
  }));
  assert(result.document <= result.width + 1 && result.body <= result.width + 1,
    `${label}: document overflow ${result.document}/${result.body}px at ${result.width}px`);
  assert(result.light === (theme === 'light'), `${label}: document theme class matches ${theme}`);
}
async function buttonReady(page, pattern, name) {
  const button = page.getByRole('button', { name: pattern }).first();
  await visible(button, name);
  await button.click({ trial: true });
  assert(true, `${name} is hydrated and actionable`);
  return button;
}
async function checkRoutes(page, projectId, projectName, locale, theme, width, runServerActions) {
  const label = `${locale}/${theme}/${width}`;
  await page.setViewportSize({ width, height: 900 });

  await page.goto(urlFor('#/'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: 'CoDataForge' }), `${label} dashboard heading`);
  const newProject = await buttonReady(page, localized(locale, /New project/i, /Новый проект/i), `${label} dashboard create action`);
  await newProject.click();
  await visible(page.getByRole('dialog'), `${label} create project dialog opened`);
  await page.keyboard.press('Escape');
  await noDocumentOverflow(page, `${label} dashboard`, theme);

  await page.goto(urlFor(`#/p/${projectId}/data`), { waitUntil: 'domcontentloaded' });
  const paletteButton = await buttonReady(page, localized(locale, /Open command palette/i, /Открыть палитру команд/i), `${label} palette launcher`);
  await paletteButton.click();
  const palette = page.getByRole('dialog');
  await visible(palette, `${label} project palette opened`);
  const qualityOption = palette.getByRole('option', { name: 'Quality' });
  await visible(qualityOption, `${label} project palette Quality option`);
  await qualityOption.click();
  await page.waitForURL(/\/app\.html#\/p\/[^/]+\/quality/);
  await visible(page.getByRole('heading', { name: localized(locale, /^Quality$/, /^Качество$/) }), `${label} palette navigation reached Quality`);
  await noDocumentOverflow(page, `${label} palette and quality route`, theme);

  const qualityButton = await buttonReady(page, localized(locale, /^Find duplicates$/, /^Найти дубли$/), `${label} server quality duplicate scan`);
  if (runServerActions) {
    await qualityButton.click();
    await visible(page.getByText(/No duplicates found among 2 records\.|Дубликаты не найдены среди 2 записей\./i), `${label} synthetic quality scan completed`);
  }
  await noDocumentOverflow(page, `${label} quality`, theme);

  await page.goto(urlFor(`#/p/${projectId}/import`), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(locale, /^Import$/, /^Импорт$/) }), `${label} import heading`);
  const pasteTab = page.getByRole('tab', { name: localized(locale, /^Paste$/, /^Вставить текст$/) });
  await visible(pasteTab, `${label} import paste tab`);
  await pasteTab.click();
  await visible(page.getByRole('textbox', { name: localized(locale, /^Pasted data$/, /^Вставленные данные$/) }), `${label} synthetic paste control`);
  await noDocumentOverflow(page, `${label} import`, theme);

  await page.goto(urlFor(`#/p/${projectId}/export`), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: projectName }), `${label} server project export page`);
  await visible(page.getByRole('heading', { name: localized(locale, /^Server export$/, /^Экспорт на сервере$/) }), `${label} server export section`);
  const startExport = await buttonReady(page, localized(locale, /^Start server export$/, /^Запустить экспорт на сервере$/), `${label} server export start action`);
  if (runServerActions) {
    const includeDrafts = page.getByLabel(localized(locale, /^Include drafts$/, /^Включить черновики$/));
    await includeDrafts.check();
    await startExport.click();
    await visible(page.getByRole('status').filter({ hasText: localized(locale, /Ready to download/i, /Готов к скачиванию/i) }), `${label} server export job completed`);
    await visible(page.getByRole('button', { name: localized(locale, /^Download export$/, /^Скачать экспорт$/) }), `${label} server export artifact action`);
  }
  await noDocumentOverflow(page, `${label} server export`, theme);

  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(locale, /^Settings$/, /^Настройки$/) }), `${label} settings heading`);
  await visible(page.locator('#light-theme'), `${label} appearance switch`);
  await noDocumentOverflow(page, `${label} settings`, theme);
}

try {
  const sessions = [];
  for (const locale of ['en', 'ru']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const fixture = await createFixture(page, locale);
    sessions.push({ locale, page, ...fixture });
  }

  for (const session of sessions) {
    let serverActionsRun = false;
    for (const theme of ['light', 'dark']) {
      await setTheme(session.page, theme);
      for (const width of [1440, 1024, 390, 320]) {
        await checkRoutes(session.page, session.projectId, session.projectName, session.locale, theme, width, !serverActionsRun);
        serverActionsRun = true;
        console.log(`PASS observed UI ${session.locale}/${theme}/${width}px`);
      }
    }
  }

  const englishSession = sessions.find((session) => session.locale === 'en');
  await verifyUiLocaleSwitch(englishSession.page);
  console.log('PASS UI locale switch persisted RU after PATCH 200');
  console.log(`PASS ${checks} assertions; synthetic owner logins: ${sessions.map((session) => session.login).join(', ')}`);
} catch (error) {
  console.error(`FAIL after ${checks} assertions: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await Promise.all(contexts.map((context) => context.close()));
  await browser.close();
}
