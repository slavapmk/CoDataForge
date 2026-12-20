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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15_000);
let checks = 0;
const runId = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
const login = process.env.CDF_SMOKE_LOGIN ?? `cdf-smoke-${runId}`;
const password = process.env.CDF_SMOKE_PASSWORD ?? `Smoke_${crypto.randomUUID()}_a9!`;
const projectName = `CDF smoke ${runId}`;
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
async function api(method, path, body, fileContent) {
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
async function createFixture() {
  await page.goto(appUrl.href, { waitUntil: 'domcontentloaded' });
  const registered = await api('POST', '/auth/register', { login, password, locale: 'en' });
  assert(registered?.authenticated === true && registered?.user?.login === login, 'synthetic registration created an authenticated owner');
  const project = await api('POST', '/projects', {
    name: projectName,
    description: 'Synthetic responsive smoke fixture',
    dataset_type: 'sft',
    target_model_id: '',
  });
  assert(project?.my_role === 'owner' && project?.name === projectName, 'API created an owner project');
  const fixture = [
    { messages: [{ role: 'user', content: 'Synthetic smoke prompt A' }, { role: 'assistant', content: 'Synthetic smoke answer A' }] },
    { messages: [{ role: 'user', content: 'Synthetic smoke prompt B' }, { role: 'assistant', content: 'Synthetic smoke answer B' }] },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n';
  const upload = await api('POST', `/projects/${encodeURIComponent(project.id)}/uploads`, undefined, fixture);
  assert(typeof upload?.id === 'string' && upload?.size_bytes > 0, 'API staged the synthetic JSONL upload');
  let job = await api('POST', `/projects/${encodeURIComponent(project.id)}/jobs`, {
    kind: 'import', options: {}, upload_id: upload.id, idempotency_key: crypto.randomUUID(),
  });
  for (let attempt = 0; attempt < 120 && (job.state === 'queued' || job.state === 'running'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    job = await api('GET', `/jobs/${encodeURIComponent(job.id)}`);
  }
  assert(job.state === 'succeeded', `synthetic import job succeeded (${job.error_code ?? job.state})`);
  assert(job.report?.imported === 2 && job.report?.error_count === 0, 'import job reports two imported synthetic conversations and no errors');
  return project.id;
}
async function setLocale(locale) {
  const menuButton = page.locator('button[aria-label^="Account menu"], button[aria-label^="Меню аккаунта"]').first();
  await menuButton.click();
  const languageItem = page.getByRole('menuitem').filter({ hasText: /Change language|Сменить язык/i });
  await languageItem.waitFor({ state: 'visible' });
  const label = (await languageItem.innerText()).toUpperCase();
  const nextLocale = label.includes('RU') ? 'ru' : 'en';
  if (nextLocale === locale) await languageItem.click();
  else await page.keyboard.press('Escape');
  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(locale, /^Settings$/, /^Настройки$/) }), `${locale} settings heading after language switch`);
  assert(true, `UI locale is ${locale}`);
}
async function setTheme(theme) {
  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  const lightSwitch = page.locator('#light-theme');
  await lightSwitch.waitFor({ state: 'visible' });
  const isLight = await lightSwitch.getAttribute('aria-checked') === 'true';
  if (isLight !== (theme === 'light')) await lightSwitch.click();
  await page.waitForFunction((light) => document.documentElement.classList.contains('light') === light, theme === 'light');
  const actualSwitchState = await lightSwitch.getAttribute('aria-checked');
  assert(actualSwitchState === String(theme === 'light'), `settings switch confirms ${theme} theme`);
}
async function noDocumentOverflow(label, theme) {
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
async function buttonVisible(pattern, name) {
  const button = page.getByRole('button', { name: pattern }).first();
  await visible(button, name);
  const box = await button.boundingBox();
  assert(box !== null && box.width > 0 && box.height > 0, `${name} has no visible area`);
  return button;
}
async function checkRoutes(projectId, locale, theme, width, runServerActions) {
  const label = `${locale}/${theme}/${width}`;
  await page.setViewportSize({ width, height: 900 });

  await page.goto(urlFor('#/'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: 'CoDataForge' }), `${label} dashboard heading`);
  const newProject = await buttonVisible(localized(locale, /New project/i, /Новый проект/i), `${label} dashboard create action`);
  await newProject.click();
  await visible(page.getByRole('dialog'), `${label} create project dialog opened`);
  await page.keyboard.press('Escape');
  await noDocumentOverflow(`${label} dashboard`, theme);

  await page.goto(urlFor(`#/p/${projectId}/data`), { waitUntil: 'domcontentloaded' });
  const paletteButton = await buttonVisible(localized(locale, /Open command palette/i, /Открыть палитру команд/i), `${label} palette launcher`);
  await paletteButton.click();
  const palette = page.getByRole('dialog');
  await visible(palette, `${label} project palette opened`);
  const qualityOption = palette.getByRole('option', { name: 'Quality' });
  await visible(qualityOption, `${label} project palette Quality option`);
  await qualityOption.click();
  await page.waitForURL(/\/app\.html#\/p\/[^/]+\/quality/);
  await visible(page.getByRole('heading', { name: localized(locale, /^Quality$/, /^Качество$/) }), `${label} palette navigation reached Quality`);
  await noDocumentOverflow(`${label} palette and quality route`, theme);

  const qualityButton = await buttonVisible(localized(locale, /^Find duplicates$/, /^Найти дубли$/), `${label} server quality duplicate scan`);
  if (runServerActions) {
    await qualityButton.click();
    await visible(page.getByText(/No duplicates found among 2 records\.|Дубликаты не найдены среди 2 записей\./i), `${label} synthetic quality scan completed`);
  }
  await noDocumentOverflow(`${label} quality`, theme);

  await page.goto(urlFor(`#/p/${projectId}/import`), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(locale, /^Import$/, /^Импорт$/) }), `${label} import heading`);
  const pasteTab = page.getByRole('tab', { name: localized(locale, /^Paste$/, /^Вставить текст$/) });
  await visible(pasteTab, `${label} import paste tab`);
  await pasteTab.click();
  await visible(page.getByRole('textbox', { name: localized(locale, /^Pasted data$/, /^Вставленные данные$/) }), `${label} synthetic paste control`);
  await noDocumentOverflow(`${label} import`, theme);

  await page.goto(urlFor(`#/p/${projectId}/export`), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: projectName }), `${label} server project export page`);
  await visible(page.getByRole('heading', { name: localized(locale, /^Server export$/, /^Экспорт на сервере$/) }), `${label} server export section`);
  const startExport = await buttonVisible(localized(locale, /^Start server export$/, /^Запустить экспорт на сервере$/), `${label} server export start action`);
  if (runServerActions) {
    const includeDrafts = page.getByLabel(localized(locale, /^Include drafts$/, /^Включить черновики$/));
    await includeDrafts.check();
    await startExport.click();
    await visible(page.getByRole('status').filter({ hasText: localized(locale, /Ready to download/i, /Готов к скачиванию/i) }), `${label} server export job completed`);
    await visible(page.getByRole('button', { name: localized(locale, /^Download export$/, /^Скачать экспорт$/) }), `${label} server export artifact action`);
  }
  await noDocumentOverflow(`${label} server export`, theme);

  await page.goto(urlFor('#/settings'), { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(locale, /^Settings$/, /^Настройки$/) }), `${label} settings heading`);
  await visible(page.locator('#light-theme'), `${label} appearance switch`);
  await noDocumentOverflow(`${label} settings`, theme);
}

try {
  const projectId = await createFixture();
  await page.goto(appUrl.href, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: 'CoDataForge' }), 'registered synthetic owner dashboard');
  let serverActionsRun = false;
  for (const locale of ['en', 'ru']) {
    await setLocale(locale);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const width of [1440, 1024, 390, 320]) {
        await checkRoutes(projectId, locale, theme, width, !serverActionsRun);
        serverActionsRun = true;
        console.log(`PASS observed UI ${locale}/${theme}/${width}px`);
      }
    }
  }
  console.log(`PASS ${checks} assertions; synthetic login: ${login}; project: ${projectName}`);
} catch (error) {
  console.error(`FAIL after ${checks} assertions: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
