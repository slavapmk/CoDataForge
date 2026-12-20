import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const expect = (condition, phase) => {
  if (!condition) throw new Error(phase);
};
const baseUrl = process.env.CDF_BASE_URL;
const appUrl = process.env.CDF_APP_URL;
const playwrightHome = process.env.PLAYWRIGHT_HOME;
if (!baseUrl || !appUrl || !playwrightHome) {
  console.error('FAIL CONFIGURATION');
  process.exit(1);
}

const require = createRequire(import.meta.url);
const { chromium, request } = require(playwrightHome);
const id = randomUUID().replaceAll('-', '');
const passA = `Synthetic-${id.slice(0, 24)}-A9!`;
const passB = `Synthetic-${id.slice(8, 32)}-B8!`;
const passC = `Synthetic-${id.slice(16, 40)}-C7!`;
const names = {
  settings: `ci-settings-${id.slice(0, 10)}`,
  settingsNext: `ci-settings-renamed-${id.slice(0, 10)}`,
  settingsOwner: `ci-settings-owner-${id.slice(0, 10)}`,
  bootstrapAdmin: `ci-admin-${id.slice(0, 10)}`,
  handoffOwner: `ci-handoff-owner-${id.slice(0, 10)}`,
  handoffCoowner: `ci-handoff-coowner-${id.slice(0, 10)}`,
  handoffEditor: `ci-handoff-editor-${id.slice(0, 10)}`,
  orphanOwner: `ci-orphan-owner-${id.slice(0, 10)}`,
  restoreOwner: `ci-restore-owner-${id.slice(0, 10)}`,
};
let phase = 'INITIALIZATION';
let browser;
const apiContexts = [];
const pass = [];

function mark(label) { pass.push(label); }
function phaseCheck(condition) { expect(condition, phase); }
async function newApi() {
  const context = await request.newContext({ baseURL: baseUrl, extraHTTPHeaders: { Origin: baseUrl } });
  apiContexts.push(context);
  return context;
}
async function checked(response, expected = 200) {
  phaseCheck(response.status() === expected);
  return expected === 204 ? null : response.json();
}
async function register(api, login, password) {
  phase = 'FIXTURE_REGISTER_ACCOUNT';
  const state = await checked(await api.post('/api/v1/auth/register', {
    data: { login, password, locale: 'en' },
  }), 201);
  phaseCheck(typeof state.csrf_token === 'string');
  return state.csrf_token;
}
async function createProject(api, csrf, name) {
  phase = 'FIXTURE_CREATE_PROJECT';
  return checked(await api.post('/api/v1/projects', {
    headers: { 'X-CSRF-Token': csrf },
    data: { name, description: 'Synthetic isolated browser acceptance fixture', dataset_type: 'sft' },
  }), 201);
}
async function addMember(api, csrf, projectId, login, role) {
  phase = 'FIXTURE_ADD_PROJECT_MEMBER';
  await checked(await api.post(`/api/v1/projects/${projectId}/members`, {
    headers: { 'X-CSRF-Token': csrf }, data: { login, role },
  }), 201);
}
async function pageAt(context, route = '/') {
  const page = await context.newPage();
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${appUrl}#${route}`, { waitUntil: 'domcontentloaded' });
  return page;
}
async function loginUi(login, password) {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await pageAt(context);
  const loginInput = page.getByLabel('Login', { exact: true });
  await loginInput.waitFor({ state: 'visible', timeout: 15000 });
  await loginInput.fill(login);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'CoDataForge', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  return { context, page };
}
async function openSettings(page) {
  await page.goto(`${appUrl}#/settings`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Account security', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
}
async function assertProjectRole(page, projectName, role) {
  const projectLink = page.getByRole('link', { name: projectName, exact: true });
  await projectLink.waitFor({ state: 'visible', timeout: 15000 });
  const card = projectLink.locator('xpath=ancestor::article');
  await card.waitFor({ state: 'visible', timeout: 15000 });
  await card.getByText(role, { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
}
async function selfDelete(page) {
  await openSettings(page);
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  await page.getByLabel('Login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
}

try {
  phase = 'PLAYWRIGHT_INITIALIZATION';
  browser = await chromium.launch({ headless: true });

  phase = 'ADMIN_BOOTSTRAP_UI';
  const adminContext = await browser.newContext({ locale: 'en-US' });
  const adminPage = await pageAt(adminContext);
  await adminPage.getByLabel('Login', { exact: true }).fill('admin');
  await adminPage.getByLabel('Password', { exact: true }).fill('admin');
  await adminPage.getByRole('button', { name: 'Sign in', exact: true }).click();
  await adminPage.getByLabel('Temporary login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await adminPage.getByLabel('Temporary login', { exact: true }).fill('admin');
  await adminPage.getByLabel('Temporary password', { exact: true }).fill('admin');
  await adminPage.getByLabel('New login', { exact: true }).fill(names.bootstrapAdmin);
  await adminPage.getByLabel('New password', { exact: true }).fill(passC);
  await adminPage.getByLabel('Confirm new password', { exact: true }).fill(passC);
  await adminPage.getByRole('button', { name: 'Save credentials', exact: true }).click();
  await adminPage.getByRole('heading', { name: 'CoDataForge', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  mark('ADMIN_BOOTSTRAP_UI');

  const settingsOwnerApi = await newApi();
  const settingsOwnerCsrf = await register(settingsOwnerApi, names.settingsOwner, passA);
  const settingsUserApi = await newApi();
  await register(settingsUserApi, names.settings, passA);
  const settingsProject = await createProject(settingsOwnerApi, settingsOwnerCsrf, `Account role ${id.slice(0, 8)}`);
  await addMember(settingsOwnerApi, settingsOwnerCsrf, settingsProject.id, names.settings, 'editor');

  phase = 'SCENARIO_1_INITIAL_LOGIN';
  const account = await loginUi(names.settings, passA);
  await assertProjectRole(account.page, settingsProject.name, 'Editor');
  await openSettings(account.page);
  phase = 'SCENARIO_1_CHANGE_LOGIN_UI';
  await account.page.getByLabel('Current password', { exact: true }).nth(0).fill(passA);
  await account.page.getByLabel('New login', { exact: true }).fill(names.settingsNext);
  await account.page.getByRole('button', { name: 'Change login', exact: true }).click();
  await account.page.getByRole('status').filter({ hasText: 'Login changed.' }).waitFor({ state: 'visible', timeout: 10000 });
  await account.context.close();
  phase = 'SCENARIO_1_FRESH_LOGIN_AFTER_LOGIN_CHANGE';
  const renamed = await loginUi(names.settingsNext, passA);
  await assertProjectRole(renamed.page, settingsProject.name, 'Editor');
  mark('SCENARIO_1_LOGIN_CHANGED_FRESH_LOGIN_ROLE_PERSISTED');

  await openSettings(renamed.page);
  phase = 'SCENARIO_1_CHANGE_PASSWORD_UI';
  await renamed.page.getByLabel('Current password', { exact: true }).nth(1).fill(passA);
  await renamed.page.getByLabel('New password', { exact: true }).fill(passB);
  await renamed.page.getByLabel('Confirm new password', { exact: true }).fill(passB);
  await renamed.page.getByRole('button', { name: 'Change password', exact: true }).click();
  await renamed.page.getByRole('status').filter({ hasText: 'Password changed.' }).waitFor({ state: 'visible', timeout: 10000 });
  await renamed.context.close();
  phase = 'SCENARIO_1_FRESH_LOGIN_AFTER_PASSWORD_CHANGE';
  const passwordChanged = await loginUi(names.settingsNext, passB);
  await assertProjectRole(passwordChanged.page, settingsProject.name, 'Editor');
  mark('SCENARIO_1_PASSWORD_CHANGED_FRESH_LOGIN_ROLE_PERSISTED');
  await passwordChanged.context.close();

  const handoffOwnerApi = await newApi();
  const handoffOwnerCsrf = await register(handoffOwnerApi, names.handoffOwner, passA);
  const coownerApi = await newApi();
  await register(coownerApi, names.handoffCoowner, passA);
  const editorApi = await newApi();
  await register(editorApi, names.handoffEditor, passA);
  const handoffProject = await createProject(handoffOwnerApi, handoffOwnerCsrf, `Owner handoff ${id.slice(0, 8)}`);
  await addMember(handoffOwnerApi, handoffOwnerCsrf, handoffProject.id, names.handoffCoowner, 'co_owner');
  await addMember(handoffOwnerApi, handoffOwnerCsrf, handoffProject.id, names.handoffEditor, 'editor');

  phase = 'SCENARIO_2_OWNER_UI_LOGIN';
  const handoffOwner = await loginUi(names.handoffOwner, passA);
  phase = 'SCENARIO_2_SELF_DELETE_UI';
  await selfDelete(handoffOwner.page);
  await handoffOwner.context.close();
  phase = 'SCENARIO_2_SUCCESSOR_PROJECT_LIST';
  const successor = await loginUi(names.handoffCoowner, passA);
  await assertProjectRole(successor.page, handoffProject.name, 'Owner');
  mark('SCENARIO_2_SELF_DELETE_COOWNER_BECAME_OWNER_IN_PROJECT_LIST');
  await successor.context.close();

  const orphanOwnerApi = await newApi();
  const orphanOwnerCsrf = await register(orphanOwnerApi, names.orphanOwner, passA);
  const orphanProject = await createProject(orphanOwnerApi, orphanOwnerCsrf, `Orphan restore ${id.slice(0, 8)}`);
  const restoreTargetApi = await newApi();
  await register(restoreTargetApi, names.restoreOwner, passC);

  phase = 'SCENARIO_3_OWNER_UI_LOGIN';
  const orphanOwner = await loginUi(names.orphanOwner, passA);
  phase = 'SCENARIO_3_SELF_DELETE_UI';
  await selfDelete(orphanOwner.page);
  await orphanOwner.context.close();

  phase = 'SCENARIO_3_ADMIN_SERVER_TRASH_UI';
  const adminPageAfterSetup = await adminContext.newPage();
  adminPageAfterSetup.on('dialog', (dialog) => dialog.accept());
  await adminPageAfterSetup.goto(`${appUrl}#/settings`, { waitUntil: 'domcontentloaded' });
  const adminSection = adminPageAfterSetup.locator('section').filter({ has: adminPageAfterSetup.getByRole('heading', { name: 'Administrator', exact: true }) });
  await adminSection.waitFor({ state: 'visible', timeout: 15000 });
  const trashRow = adminSection.locator('li').filter({ hasText: orphanProject.name });
  await trashRow.waitFor({ state: 'visible', timeout: 15000 });
  const ownerPicker = adminPageAfterSetup.getByRole('combobox', { name: `Existing owner login: ${orphanProject.name}`, exact: true });
  await ownerPicker.selectOption(names.restoreOwner);
  await trashRow.getByRole('button', { name: 'Restore', exact: true }).click();
  await trashRow.waitFor({ state: 'detached', timeout: 15000 });
  mark('SCENARIO_3_SERVER_TRASH_SELECT_OWNER_RESTORE_UI');
  await adminContext.close();

  phase = 'SCENARIO_3_RESTORED_PROJECT_UI';
  const restored = await loginUi(names.restoreOwner, passC);
  await assertProjectRole(restored.page, orphanProject.name, 'Owner');
  const restoredLink = restored.page.getByRole('link', { name: orphanProject.name, exact: true });
  await restoredLink.click();
  await restored.page.getByRole('heading', { name: orphanProject.name, exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  mark('SCENARIO_3_FRESH_LOGIN_NORMAL_PROJECT_UI');
  console.log(`PASS ${pass.join(' | ')}`);
} catch {
  console.error(`FAIL ${phase}`);
  if (pass.length) console.error(`PASS ${pass.join(' | ')}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  await Promise.all(apiContexts.map((context) => context.dispose().catch(() => undefined)));
}
