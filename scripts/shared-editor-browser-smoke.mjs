import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const expect = (condition, phaseName) => {
  if (!condition) throw new Error(phaseName);
};

const baseUrl = process.env.CDF_BASE_URL;
const appUrl = process.env.CDF_APP_URL;
const playwrightHome = process.env.PLAYWRIGHT_HOME;
if (!baseUrl || !appUrl || !playwrightHome) {
  console.error('CONFIGURATION_MISSING');
  process.exit(1);
}

let api;
let browser;
let editorApi;
let phaseName = 'INITIALIZATION';

try {
  phaseName = 'PLAYWRIGHT_INITIALIZATION';
  const require = createRequire(import.meta.url);
  const { chromium, request } = require(playwrightHome);
  api = await request.newContext({
    baseURL: baseUrl,
    extraHTTPHeaders: { Origin: baseUrl },
  });

  phaseName = 'FIXTURE_REGISTER_OWNER';
  const random = randomUUID().replaceAll('-', '');
  const login = `browser-smoke-${random.slice(0, 20)}`;
  const password = `Synthetic-${random}-Pass9!`;

  const registered = await api.post('/api/v1/auth/register', {
    data: { login, password, locale: 'en' },
  });
  expect(registered.status() === 201, phaseName);
  const session = await registered.json();
  expect(typeof session.csrf_token === 'string', phaseName);
  const csrf = session.csrf_token;

  phaseName = 'FIXTURE_CREATE_PROJECT';
  const projectResponse = await api.post('/api/v1/projects', {
    headers: { 'X-CSRF-Token': csrf },
    data: {
      name: `browser-smoke-${random.slice(0, 12)}`,
      description: 'Synthetic isolated browser acceptance fixture',
      dataset_type: 'sft',
    },
  });
  expect(projectResponse.status() === 201, phaseName);
  const project = await projectResponse.json();

  phaseName = 'FIXTURE_CREATE_CONVERSATION';
  const conversationResponse = await api.post(`/api/v1/projects/${project.id}/conversations`, {
    headers: { 'X-CSRF-Token': csrf, 'X-Tab-ID': `fixture-${random}` },
    data: {
      status: 'draft',
      data: {
        type: 'sft',
        messages: [
          { role: 'user', content: 'Synthetic browser smoke prompt' },
          { role: 'assistant', content: 'Synthetic original assistant response' },
        ],
      },
    },
  });
  expect(conversationResponse.status() === 201, phaseName);
  const conversation = await conversationResponse.json();

  phaseName = 'FIXTURE_RELEASE_CREATION_LEASE';
  expect(typeof conversation.lease_token === 'string', phaseName);
  const releaseResponse = await api.delete(`/api/v1/projects/${project.id}/conversations/${conversation.id}/lease`, {
    headers: { 'X-CSRF-Token': csrf, 'X-Tab-ID': `fixture-${random}` },
    data: { lease_token: conversation.lease_token },
  });
  expect(releaseResponse.status() === 204, phaseName);

  phaseName = 'FIXTURE_REGISTER_EDIT_ACCOUNT';
  editorApi = await request.newContext({ baseURL: baseUrl, extraHTTPHeaders: { Origin: baseUrl } });
  const editorLogin = `browser-editor-${random.slice(0, 20)}`;
  const editorPassword = `Synthetic-${random.slice(8)}-Pass9!`;
  const editorRegistration = await editorApi.post('/api/v1/auth/register', {
    data: { login: editorLogin, password: editorPassword, locale: 'en' },
  });
  expect(editorRegistration.status() === 201, phaseName);

  phaseName = 'FIXTURE_CREATE_EDIT_SHARE';
  const editShareResponse = await api.post(`/api/v1/projects/${project.id}/shares`, {
    headers: { 'X-CSRF-Token': csrf },
    data: { label: `synthetic-edit-${random.slice(0, 8)}`, role: 'edit', expires_days: 1, allow_export: false },
  });
  expect(editShareResponse.status() === 201, phaseName);
  const editShare = await editShareResponse.json();
  expect(typeof editShare.token === 'string' && editShare.role === 'edit', phaseName);

  phaseName = 'BROWSER_LAUNCH';
  browser = await chromium.launch({ headless: true });
  const sharedContext = await browser.newContext({ storageState: await editorApi.storageState(), locale: 'en-US' });
  const sharedPage = await sharedContext.newPage();
  const sharedUrl = `${appUrl}#/p/${project.id}/data?share=${encodeURIComponent(editShare.token)}`;

  phaseName = 'EDIT_LINK_OPENS';
  await sharedPage.goto(sharedUrl, { waitUntil: 'domcontentloaded' });
  await openRecord(sharedPage, 'Synthetic browser smoke prompt');
  const sharedEditor = sharedPage.locator('aside[aria-label="Conversation editor"]');
  await sharedEditor.waitFor({ state: 'visible' });
  const sharedPrompt = sharedEditor.getByRole('textbox', { name: 'user message content' });
  await waitForEditorReady(sharedPage, sharedEditor, sharedPrompt, 'EDIT_LINK_FIELD_ENABLED');

  const sharedEdit = `Synthetic permitted share edit ${random.slice(0, 12)}`;
  phaseName = 'EDIT_LINK_SAVE';
  await sharedPrompt.fill(sharedEdit);
  await waitForSaved(sharedEditor);
  await expectPersisted(api, project.id, conversation.id, sharedEdit, 'EDIT_LINK_API_SAVE_CHECK');

  phaseName = 'EDIT_LINK_CLOSE_REOPEN';
  await closePanel(sharedEditor);
  await openRecord(sharedPage, sharedEdit);
  const reopenedSharedEditor = sharedPage.locator('aside[aria-label="Conversation editor"]');
  const reopenedSharedPrompt = reopenedSharedEditor.getByRole('textbox', { name: 'user message content' });
  await waitForEditorReady(sharedPage, reopenedSharedEditor, reopenedSharedPrompt, phaseName);
  await waitForValue(sharedPage, sharedEdit, phaseName);
  await closePanel(reopenedSharedEditor);

  phaseName = 'OWNER_BROWSER_CONTEXT';
  const ownerContext = await browser.newContext({ storageState: await api.storageState(), locale: 'en-US' });
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(`${appUrl}#/p/${project.id}/data`, { waitUntil: 'domcontentloaded' });
  await openRecord(ownerPage, sharedEdit);
  const ownerEditor = ownerPage.locator('aside[aria-label="Conversation editor"]');
  const ownerPrompt = ownerEditor.getByRole('textbox', { name: 'user message content' });
  await waitForEditorReady(ownerPage, ownerEditor, ownerPrompt, 'OWNER_FIELD_ENABLED');

  const ownerEdit = `Synthetic owner edit ${random.slice(12, 24)}`;
  phaseName = 'OWNER_SAVE';
  await ownerPrompt.fill(ownerEdit);
  await waitForSaved(ownerEditor);
  await expectPersisted(api, project.id, conversation.id, ownerEdit, 'OWNER_API_SAVE_CHECK');
  await closePanel(ownerEditor);
  await openRecord(ownerPage, ownerEdit);
  const reopenedOwnerEditor = ownerPage.locator('aside[aria-label="Conversation editor"]');
  const reopenedOwnerPrompt = reopenedOwnerEditor.getByRole('textbox', { name: 'user message content' });
  await waitForEditorReady(ownerPage, reopenedOwnerEditor, reopenedOwnerPrompt, 'OWNER_CLOSE_REOPEN');
  await waitForValue(ownerPage, ownerEdit, 'OWNER_CLOSE_REOPEN');
  await closePanel(reopenedOwnerEditor);

  phaseName = 'FIXTURE_CREATE_VIEW_SHARE';
  const viewShareResponse = await api.post(`/api/v1/projects/${project.id}/shares`, {
    headers: { 'X-CSRF-Token': csrf },
    data: { label: `synthetic-view-${random.slice(8, 16)}`, role: 'view', expires_days: 1, allow_export: false },
  });
  expect(viewShareResponse.status() === 201, phaseName);
  const viewShare = await viewShareResponse.json();

  phaseName = 'GUEST_VIEW';
  const viewContext = await browser.newContext({ locale: 'en-US' });
  const viewPage = await viewContext.newPage();
  await viewPage.goto(`${appUrl}#/p/${project.id}/data?share=${encodeURIComponent(viewShare.token)}`, { waitUntil: 'domcontentloaded' });
  await openRecord(viewPage, ownerEdit);
  const viewEditor = viewPage.locator('aside[aria-label="Conversation editor"]');
  const viewPrompt = viewEditor.getByRole('textbox', { name: 'user message content' });
  await viewEditor.waitFor({ state: 'visible' });
  await viewPrompt.waitFor({ state: 'visible' });
  expect(await viewPrompt.inputValue() === ownerEdit, phaseName);
  expect(!(await viewPrompt.isEnabled()), 'GUEST_VIEW_FIELD_READ_ONLY');

  phaseName = 'GUEST_VIEW_API_PERSISTENCE_CHECK';
  await expectPersisted(api, project.id, conversation.id, ownerEdit, phaseName);

  console.log('PASS fixture, permitted edit-link UI save/reopen, owner UI save/reopen, guest view, persisted API checks');
} catch {
  console.error(`SMOKE_FAILED:${phaseName}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  await api?.dispose().catch(() => undefined);
  await editorApi?.dispose().catch(() => undefined);
}

async function openRecord(page, recordText) {
  const row = page.getByRole('row').filter({ hasText: recordText });
  await row.waitFor({ state: 'visible' });
  expect(await row.count() === 1, 'GRID_TARGET_ROW');
  const contentCell = row.getByRole('gridcell').nth(3);
  await contentCell.waitFor({ state: 'visible' });
  await contentCell.click();
  const editor = page.locator('aside[aria-label="Conversation editor"]');
  await editor.waitFor({ state: 'visible' });
}

async function waitForEditorReady(page, editor, field, failurePhase) {
  await editor.waitFor({ state: 'visible' });
  await editor.getByText(/^v\d+ · Edit lock held$/).waitFor({ state: 'visible', timeout: 15000 });
  await field.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const textarea = document.querySelector('aside[aria-label="Conversation editor"] textarea[aria-label="user message content"]');
    return textarea instanceof HTMLTextAreaElement && !textarea.disabled;
  }, undefined, { timeout: 15000 }).catch(() => { throw new Error(failurePhase); });
  expect(await field.isEnabled(), failurePhase);
}

async function waitForSaved(editor) {
  await editor.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor({ state: 'visible', timeout: 15000 });
}

async function expectPersisted(apiContext, projectId, conversationId, expected, failurePhase) {
  const response = await apiContext.get(`/api/v1/projects/${projectId}/conversations/${conversationId}`);
  expect(response.ok(), failurePhase);
  const stored = await response.json();
  expect(stored.data.messages[0]?.content === expected, failurePhase);
}

async function waitForValue(page, expected, failurePhase) {
  await page.waitForFunction((value) => {
    const textarea = document.querySelector('aside[aria-label="Conversation editor"] textarea[aria-label="user message content"]');
    return textarea instanceof HTMLTextAreaElement && textarea.value === value;
  }, expected, { timeout: 15000 }).catch(() => { throw new Error(failurePhase); });
}

async function closePanel(editor) {
  await editor.getByRole('button', { name: 'Close' }).click();
  await editor.waitFor({ state: 'hidden' });
}
