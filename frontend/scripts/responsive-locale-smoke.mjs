#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const baseUrl = process.env.CDF_BASE_URL;
const playwrightModule = process.env.CDF_PLAYWRIGHT_MODULE;
if (!baseUrl || !playwrightModule) {
  throw new Error('Set CDF_BASE_URL and CDF_PLAYWRIGHT_MODULE.');
}
const base = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
  throw new Error(`Only loopback BASE URL is allowed, received ${base.hostname}.`);
}
const { chromium } = await import(pathToFileURL(playwrightModule).href);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(12_000);
let checks = 0;
const projectName = `CDF smoke ${Date.now()}`;
const login = process.env.CDF_SMOKE_LOGIN ?? `cdf-smoke-${Date.now()}`;
const password = process.env.CDF_SMOKE_PASSWORD ?? `Smoke_${crypto.randomUUID()}_a9!`;
const projectPath = (id, route) => `/#/p/${id}/${route}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  checks += 1;
}
async function visible(locator, name) {
  await locator.waitFor({ state: 'visible' });
  assert(await locator.isVisible(), `${name} is not visible`);
}
async function setLocale(target) {
  const menuButton = page.getByRole('button', { name: /account menu|меню аккаунта/i });
  await menuButton.click();
  const languageItem = page.getByRole('menuitem').filter({ hasText: /change language|сменить язык/i });
  await languageItem.waitFor({ state: 'visible' });
  const itemText = (await languageItem.innerText()).toUpperCase();
  const current = itemText.includes('· RU') || itemText.includes('· EN')
    ? (itemText.includes('· RU') ? 'en' : 'ru')
    : (itemText.includes(' RU') ? 'en' : 'ru');
  if (current !== target) await languageItem.click();
  else await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
}
async function setTheme(target) {
  await page.goto(`${base.href.replace(/\/$/, '')}/#/settings`, { waitUntil: 'domcontentloaded' });
  const lightSwitch = page.locator('#light-theme');
  await lightSwitch.waitFor({ state: 'visible' });
  const isLight = await lightSwitch.getAttribute('aria-checked') === 'true';
  if (isLight !== (target === 'light')) await lightSwitch.click();
  await page.waitForFunction((light) => document.documentElement.classList.contains('light') === light, target === 'light');
}
async function noDocumentOverflow(label) {
  const result = await page.evaluate(() => ({
    width: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(result.document <= result.width + 1 && result.body <= result.width + 1,
    `${label}: document overflow ${result.document}/${result.body}px at ${result.width}px`);
}
async function clickVisibleButton(pattern, name) {
  const button = page.getByRole('button', { name: pattern }).first();
  await visible(button, name);
  const box = await button.boundingBox();
  assert(box !== null && box.width > 0 && box.height > 0, `${name} has no visible area`);
}
async function checkRoutes(projectId, locale, theme, width) {
  const label = `${locale}/${theme}/${width}`;
  const root = base.href.replace(/\/$/, '');
  const localized = (en, ru) => locale === 'en' ? en : ru;

  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${root}/#/`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: 'CoDataForge' }), `${label} dashboard heading`);
  await clickVisibleButton(localized(/new project/i, /новый проект/i), `${label} new project`);
  await noDocumentOverflow(`${label} dashboard`);

  await page.goto(`${root}${projectPath(projectId, 'data')}`, { waitUntil: 'domcontentloaded' });
  await clickVisibleButton(localized(/open command palette/i, /открыть палитру команд/i), `${label} palette launcher`);
  const palette = page.getByRole('dialog');
  await visible(palette, `${label} project palette`);
  await visible(palette.getByRole('option', { name: localized(/^Quality$/, /^Качество$/) }), `${label} project navigation palette`);
  await page.keyboard.press('Escape');
  await noDocumentOverflow(`${label} project palette`);

  await page.goto(`${root}${projectPath(projectId, 'import')}`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(/^Import$/, /^Импорт$/) }).first(), `${label} import heading`);
  await visible(page.getByRole('tab', { name: localized(/^Paste$/, /^Вставить текст$/) }), `${label} paste tab`);
  await noDocumentOverflow(`${label} import`);

  await page.goto(`${root}${projectPath(projectId, 'quality')}`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(/^Quality$/, /^Качество$/) }).first(), `${label} quality heading`);
  await clickVisibleButton(localized(/^Find duplicates$/, /^Найти дубли$/), `${label} duplicate scan`);
  await noDocumentOverflow(`${label} quality`);

  await page.goto(`${root}${projectPath(projectId, 'export')}`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(/^Export$/, /^Экспорт$/) }).first(), `${label} export heading`);
  await clickVisibleButton(localized(/^Download ZIP$/, /^Скачать ZIP$/), `${label} export download action`);
  await noDocumentOverflow(`${label} export`);

  await page.goto(`${root}/#/settings`, { waitUntil: 'domcontentloaded' });
  await visible(page.getByRole('heading', { name: localized(/^Settings$/, /^Настройки$/) }).first(), `${label} settings heading`);
  await visible(page.locator('#light-theme'), `${label} appearance setting`);
  await noDocumentOverflow(`${label} settings`);
}

try {
  await page.goto(`${base.href.replace(/\/$/, '')}/#/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#login').waitFor({ state: 'visible' });
  const registerToggle = page.getByRole('button', { name: /create account|создать аккаунт/i }).last();
  await registerToggle.click();
  await page.locator('#login').fill(login);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /create account|создать аккаунт/i }).last().click();
  await page.getByRole('heading', { name: 'CoDataForge' }).waitFor({ state: 'visible' });
  assert(true, 'synthetic account registration');

  await page.getByRole('button', { name: /new project|новый проект/i }).first().click();
  await page.locator('#np-name').fill(projectName);
  await page.getByRole('button', { name: /create project|создать проект/i }).click();
  await page.waitForURL(/#\/p\/[^/]+\/import/);
  const projectId = new URL(page.url()).hash.match(/#\/p\/([^/]+)\/import/)?.[1];
  assert(Boolean(projectId), 'created project route has an id');

  await page.getByRole('tab', { name: /paste|встав/i }).click();
  const pasteBox = page.getByRole('textbox', { name: /pasted data|paste data|вставленные данные/i });
  await pasteBox.fill([
    JSON.stringify({ messages: [{ role: 'user', content: 'Synthetic smoke prompt A' }, { role: 'assistant', content: 'Synthetic smoke answer A' }] }),
    JSON.stringify({ messages: [{ role: 'user', content: 'Synthetic smoke prompt B' }, { role: 'assistant', content: 'Synthetic smoke answer B' }] }),
  ].join('\n'));
  await page.getByRole('button', { name: /parse and preview|разобрать и просмотреть/i }).click();
  await page.getByRole('button', { name: /add examples|добавить примеры/i }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /add examples|добавить примеры/i }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[role=\"status\"]')].some((node) => /Server import finished|Импорт на сервере завершён/.test(node.textContent ?? '')), null, { timeout: 45_000 });
  assert(true, 'two synthetic conversations submitted through import preview');

  for (const locale of ['en', 'ru']) {
    await setLocale(locale);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const width of [1440, 1024, 390, 320]) {
        await checkRoutes(projectId, locale, theme, width);
        console.log(`PASS ${locale}/${theme}/${width}px`);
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
