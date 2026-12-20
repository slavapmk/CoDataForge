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
let activeScenario = 'GLOBAL';
let browser;
const apiContexts = [];
const failures = [];
const bootstrapState = {
  loginScreen: false,
  loginSubmitted: false,
  bootstrapForm: false,
  bootstrapSubmitted: false,
  homeVisible: false,
};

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
  phase = `${activeScenario}_FIXTURE_REGISTER_ACCOUNT`;
  const state = await checked(await api.post('/api/v1/auth/register', {
    data: { login, password, locale: 'en' },
  }), 201);
  phaseCheck(typeof state.csrf_token === 'string');
  return state.csrf_token;
}
async function createProject(api, csrf, name) {
  phase = `${activeScenario}_FIXTURE_CREATE_PROJECT`;
  return checked(await api.post('/api/v1/projects', {
    headers: { 'X-CSRF-Token': csrf },
    data: { name, description: 'Synthetic isolated browser acceptance fixture', dataset_type: 'sft' },
  }), 201);
}
async function addMember(api, csrf, projectId, login, role) {
  phase = `${activeScenario}_FIXTURE_ADD_PROJECT_MEMBER`;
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
  phase = `${activeScenario}_UI_LOGIN_FORM`;
  await loginInput.waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('Password', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await loginInput.fill(login);
  await page.getByLabel('Password', { exact: true }).fill(password);
  phase = `${activeScenario}_UI_LOGIN_SUBMIT`;
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  phase = `${activeScenario}_UI_HOME_READY`;
  await page.getByRole('heading', { name: 'CoDataForge', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  return { context, page };
}
async function openSettings(page) {
  phase = `${activeScenario}_UI_SETTINGS_READY`;
  await page.goto(`${appUrl}#/settings`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Account security', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
}
async function assertProjectRole(page, projectName, role) {
  const projectLink = page.getByRole('link', { name: projectName, exact: true });
  phase = `${activeScenario}_UI_PROJECT_CARD`;
  await projectLink.waitFor({ state: 'visible', timeout: 15000 });
  const card = projectLink.locator('xpath=ancestor::article');
  await card.waitFor({ state: 'visible', timeout: 15000 });
  phase = `${activeScenario}_UI_PROJECT_ROLE`;
  await card.getByText(role, { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
}
async function selfDelete(page) {
  await openSettings(page);
  phase = `${activeScenario}_UI_SELF_DELETE_SUBMIT`;
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  phase = `${activeScenario}_UI_SELF_DELETE_COMPLETE`;
  await page.getByLabel('Login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
}
async function runScenario(number, action) {
  activeScenario = `SCENARIO_${number}`;
  phase = `${activeScenario}_START`;
  try {
    await action();
    console.log(`PASS ${activeScenario}`);
  } catch {
    failures.push(activeScenario);
    console.error(`FAIL ${phase}`);
    if (number === 3 && phase.startsWith('SCENARIO_3_ADMIN_BOOTSTRAP')) {
      console.error(`BOOTSTRAP_STATE login_screen=${bootstrapState.loginScreen} login_submitted=${bootstrapState.loginSubmitted} form=${bootstrapState.bootstrapForm} submit=${bootstrapState.bootstrapSubmitted} home=${bootstrapState.homeVisible}`);
    }
  }
}

async function scenario1() {
  const ownerApi = await newApi();
  const ownerCsrf = await register(ownerApi, names.settingsOwner, passA);
  const accountApi = await newApi();
  await register(accountApi, names.settings, passA);
  const project = await createProject(ownerApi, ownerCsrf, `Account role ${id.slice(0, 8)}`);
  await addMember(ownerApi, ownerCsrf, project.id, names.settings, 'editor');

  const first = await loginUi(names.settings, passA);
  await assertProjectRole(first.page, project.name, 'Editor');
  await openSettings(first.page);
  phase = 'SCENARIO_1_CHANGE_LOGIN_UI';
  await first.page.getByLabel('Current password', { exact: true }).nth(0).fill(passA);
  await first.page.getByLabel('New login', { exact: true }).fill(names.settingsNext);
  await first.page.getByRole('button', { name: 'Change login', exact: true }).click();
  await first.page.getByRole('status').filter({ hasText: 'Login changed.' }).waitFor({ state: 'visible', timeout: 10000 });
  await first.context.close();

  const renamed = await loginUi(names.settingsNext, passA);
  await assertProjectRole(renamed.page, project.name, 'Editor');
  console.log('PASS SCENARIO_1_LOGIN_CHANGED_FRESH_LOGIN_ROLE_PERSISTED');
  await openSettings(renamed.page);
  phase = 'SCENARIO_1_CHANGE_PASSWORD_UI';
  await renamed.page.getByLabel('Current password', { exact: true }).nth(1).fill(passA);
  await renamed.page.getByLabel('New password', { exact: true }).fill(passB);
  await renamed.page.getByLabel('Confirm new password', { exact: true }).fill(passB);
  await renamed.page.getByRole('button', { name: 'Change password', exact: true }).click();
  await renamed.page.getByRole('status').filter({ hasText: 'Password changed.' }).waitFor({ state: 'visible', timeout: 10000 });
  await renamed.context.close();

  const passwordChanged = await loginUi(names.settingsNext, passB);
  await assertProjectRole(passwordChanged.page, project.name, 'Editor');
  console.log('PASS SCENARIO_1_PASSWORD_CHANGED_FRESH_LOGIN_ROLE_PERSISTED');
  await passwordChanged.context.close();
}

async function scenario2() {
  const ownerApi = await newApi();
  const ownerCsrf = await register(ownerApi, names.handoffOwner, passA);
  const coownerApi = await newApi();
  await register(coownerApi, names.handoffCoowner, passA);
  const editorApi = await newApi();
  await register(editorApi, names.handoffEditor, passA);
  const project = await createProject(ownerApi, ownerCsrf, `Owner handoff ${id.slice(0, 8)}`);
  await addMember(ownerApi, ownerCsrf, project.id, names.handoffCoowner, 'co_owner');
  await addMember(ownerApi, ownerCsrf, project.id, names.handoffEditor, 'editor');

  const owner = await loginUi(names.handoffOwner, passA);
  await selfDelete(owner.page);
  await owner.context.close();
  const successor = await loginUi(names.handoffCoowner, passA);
  await assertProjectRole(successor.page, project.name, 'Owner');
  console.log('PASS SCENARIO_2_SELF_DELETE_COOWNER_BECAME_OWNER_IN_PROJECT_LIST');
  await successor.context.close();
}

async function bootstrapAdminUi() {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await pageAt(context);
  phase = 'SCENARIO_3_ADMIN_BOOTSTRAP_LOGIN_SCREEN';
  await page.getByLabel('Login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('Password', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  bootstrapState.loginScreen = true;
  await page.getByLabel('Login', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('admin');
  phase = 'SCENARIO_3_ADMIN_BOOTSTRAP_LOGIN_SUBMIT';
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  bootstrapState.loginSubmitted = true;
  phase = 'SCENARIO_3_ADMIN_BOOTSTRAP_FORM';
  await page.getByLabel('Temporary login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('Temporary password', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('New login', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('New password', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('Confirm new password', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  bootstrapState.bootstrapForm = true;
  await page.getByLabel('Temporary login', { exact: true }).fill('admin');
  await page.getByLabel('Temporary password', { exact: true }).fill('admin');
  await page.getByLabel('New login', { exact: true }).fill(names.bootstrapAdmin);
  await page.getByLabel('New password', { exact: true }).fill(passC);
  await page.getByLabel('Confirm new password', { exact: true }).fill(passC);
  phase = 'SCENARIO_3_ADMIN_BOOTSTRAP_SAVE_SUBMIT';
  await page.getByRole('button', { name: 'Save credentials', exact: true }).click();
  bootstrapState.bootstrapSubmitted = true;
  phase = 'SCENARIO_3_ADMIN_BOOTSTRAP_HOME';
  await page.getByRole('heading', { name: 'CoDataForge', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  bootstrapState.homeVisible = true;
  return { context, page };
}

async function scenario3() {
  const ownerApi = await newApi();
  const ownerCsrf = await register(ownerApi, names.orphanOwner, passA);
  const project = await createProject(ownerApi, ownerCsrf, `Orphan restore ${id.slice(0, 8)}`);
  const restoreTargetApi = await newApi();
  await register(restoreTargetApi, names.restoreOwner, passC);

  const owner = await loginUi(names.orphanOwner, passA);
  await selfDelete(owner.page);
  await owner.context.close();

  const admin = await bootstrapAdminUi();
  phase = 'SCENARIO_3_ADMIN_SERVER_TRASH_UI';
  const page = await admin.context.newPage();
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${appUrl}#/settings`, { waitUntil: 'domcontentloaded' });
  const adminSection = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Administrator', exact: true }) });
  await adminSection.waitFor({ state: 'visible', timeout: 15000 });
  const trashRow = adminSection.locator('li').filter({ hasText: project.name });
  await trashRow.waitFor({ state: 'visible', timeout: 15000 });
  const ownerPicker = page.getByRole('combobox', { name: `Existing owner login: ${project.name}`, exact: true });
  await ownerPicker.selectOption(names.restoreOwner);
  await trashRow.getByRole('button', { name: 'Restore', exact: true }).click();
  await trashRow.waitFor({ state: 'detached', timeout: 15000 });
  console.log('PASS SCENARIO_3_SERVER_TRASH_SELECT_OWNER_RESTORE_UI');
  await admin.context.close();

  const restored = await loginUi(names.restoreOwner, passC);
  await assertProjectRole(restored.page, project.name, 'Owner');
  const restoredLink = restored.page.getByRole('link', { name: project.name, exact: true });
  phase = 'SCENARIO_3_RESTORED_PROJECT_NORMAL_UI';
  await restoredLink.click();
  await restored.page.getByRole('heading', { name: project.name, exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  console.log('PASS SCENARIO_3_FRESH_LOGIN_NORMAL_PROJECT_UI');
  await restored.context.close();
}

try {
  phase = 'PLAYWRIGHT_INITIALIZATION';
  browser = await chromium.launch({ headless: true });
} catch {
  failures.push('PLAYWRIGHT_INITIALIZATION');
  console.error(`FAIL ${phase}`);
}

try {
  if (browser) {
    await runScenario(1, scenario1);
    await runScenario(2, scenario2);
    await runScenario(3, scenario3);
  }
} finally {
  await browser?.close().catch(() => undefined);
  await Promise.all(apiContexts.map((context) => context.dispose().catch(() => undefined)));
}
if (failures.length) process.exitCode = 1;
