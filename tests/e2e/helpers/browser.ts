import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type { E2EServerMode } from './server.ts';

export interface LocatorLike {
  first(): LocatorLike;
  last(): LocatorLike;
  nth(index: number): LocatorLike;
  locator(selector: string, options?: { hasText?: string | RegExp }): LocatorLike;
  filter(options: { hasText?: string | RegExp; has?: LocatorLike }): LocatorLike;
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): LocatorLike;
  getByLabel(text: string | RegExp, options?: { exact?: boolean }): LocatorLike;
  getByText(text: string | RegExp, options?: { exact?: boolean }): LocatorLike;
  getByPlaceholder(text: string | RegExp): LocatorLike;
  click(options?: { force?: boolean; timeout?: number }): Promise<void>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  press(key: string): Promise<void>;
  check(): Promise<void>;
  uncheck(): Promise<void>;
  setChecked(checked: boolean): Promise<void>;
  isVisible(): Promise<boolean>;
  isChecked(): Promise<boolean>;
  count(): Promise<number>;
  innerText(): Promise<string>;
  textContent(): Promise<string | null>;
  inputValue(): Promise<string>;
  getAttribute(name: string): Promise<string | null>;
  waitFor(options?: { state?: 'attached' | 'detached' | 'visible' | 'hidden'; timeout?: number }): Promise<void>;
  scrollIntoViewIfNeeded(): Promise<void>;
}

export interface PageLike {
  url(): string;
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number }): Promise<unknown>;
  reload(options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  waitForLoadState(state?: 'load' | 'domcontentloaded' | 'networkidle', options?: { timeout?: number }): Promise<void>;
  waitForURL(url: string | RegExp, options?: { timeout?: number }): Promise<void>;
  waitForResponse(
    urlOrPredicate:
      | string
      | RegExp
      | ((response: {
          url(): string;
          status(): number;
          request(): { method(): string };
        }) => boolean | Promise<boolean>),
    options?: { timeout?: number }
  ): Promise<{ url(): string; status(): number }>;
  locator(selector: string, options?: { hasText?: string | RegExp }): LocatorLike;
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): LocatorLike;
  getByLabel(text: string | RegExp, options?: { exact?: boolean }): LocatorLike;
  getByText(text: string | RegExp, options?: { exact?: boolean }): LocatorLike;
  getByPlaceholder(text: string | RegExp): LocatorLike;
  getByTestId(testId: string): LocatorLike;
  keyboard: { press(key: string): Promise<void> };
  on(event: string, listener: (...args: unknown[]) => void): void;
  setDefaultTimeout(timeout: number): void;
  setDefaultNavigationTimeout(timeout: number): void;
  close(): Promise<void>;
}

export interface BrowserContextLike {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

export interface BrowserLike {
  newContext(options?: { viewport?: { width: number; height: number } }): Promise<BrowserContextLike>;
  version(): string;
  close(): Promise<void>;
}

interface PlaywrightModule {
  chromium: {
    launch(options: {
      channel?: string;
      executablePath?: string;
      headless?: boolean;
      args?: string[];
    }): Promise<BrowserLike>;
  };
}

let cachedPlaywright: PlaywrightModule | null = null;

function resolveRunnerDir(): string {
  return process.env.BPH_E2E_RUNNER_DIR || '/tmp/bph_e2e_runner';
}

const INSTALL_LOCK_STALE_MS = 120_000;
const INSTALL_LOCK_META_GRACE_MS = 5_000;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

async function acquireInstallLock(lockDir: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  const ownerFile = path.join(lockDir, 'owner.json');
  while (Date.now() < deadline) {
    try {
      fs.mkdirSync(lockDir);
      try {
        fs.writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      } catch {
        // Ignore transient write error if lock is released early
      }
      return;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      try {
        if (fs.existsSync(ownerFile)) {
          const meta = JSON.parse(fs.readFileSync(ownerFile, 'utf8')) as {
            pid?: number;
            createdAt?: number;
          };
          const pid = Number(meta?.pid);
          const createdAt = Number(meta?.createdAt);
          const deadOwner = !isPidAlive(pid);
          const expired = !Number.isFinite(createdAt) || Date.now() - createdAt > INSTALL_LOCK_STALE_MS;
          if (deadOwner || expired) {
            fs.rmSync(lockDir, { recursive: true, force: true });
            continue;
          }
        } else {
          const lockStat = fs.statSync(lockDir);
          if (Date.now() - lockStat.mtimeMs > INSTALL_LOCK_META_GRACE_MS) {
            fs.rmSync(lockDir, { recursive: true, force: true });
            continue;
          }
        }
      } catch {
        // Another process may have just rotated/removed the lock; fall through to retry sleep
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Timed out waiting for playwright-core install lock at ${lockDir}`);
}

export async function loadPlaywright(): Promise<PlaywrightModule> {
  if (cachedPlaywright) return cachedPlaywright;

  const runnerDir = resolveRunnerDir();
  const pwEntry = path.join(runnerDir, 'node_modules', 'playwright-core', 'index.mjs');

  if (!fs.existsSync(pwEntry)) {
    fs.mkdirSync(runnerDir, { recursive: true });
    const lockDir = path.join(runnerDir, '.install.lock');
    const ownerFile = path.join(lockDir, 'owner.json');
    await acquireInstallLock(lockDir);
    try {
      if (!fs.existsSync(pwEntry)) {
        execFileSync(
          'npm',
          ['--prefix', runnerDir, 'install', '--no-save', 'playwright-core@latest', '--silent'],
          { stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } }
        );
      }
    } finally {
      try {
        let shouldRemove = !fs.existsSync(ownerFile);
        if (!shouldRemove) {
          const meta = JSON.parse(fs.readFileSync(ownerFile, 'utf8')) as { pid?: number };
          shouldRemove = Number(meta?.pid) === process.pid;
        }
        if (shouldRemove) {
          fs.rmSync(lockDir, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
  }

  const mod = (await import(pathToFileURL(pwEntry).href)) as PlaywrightModule;
  cachedPlaywright = mod;
  return mod;
}

function findChromeHeadlessShell(): string | null {
  const baseDir = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome-headless-shell');
  if (!fs.existsSync(baseDir)) return null;
  const versions = fs.readdirSync(baseDir).sort().reverse();
  for (const ver of versions) {
    const candidate = path.join(
      baseDir,
      ver,
      'chrome-headless-shell-mac-arm64',
      'chrome-headless-shell'
    );
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function launchBrowser(): Promise<BrowserLike> {
  const { chromium } = await loadPlaywright();
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

  if (fs.existsSync(macChrome)) {
    try {
      return await chromium.launch({
        channel: 'chrome',
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
    } catch {
      return await chromium.launch({
        executablePath: macChrome,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
    }
  }

  const shellPath = findChromeHeadlessShell();
  if (shellPath) {
    return await chromium.launch({
      executablePath: shellPath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
  }

  throw new Error(
    'No local Chrome or puppeteer chrome-headless-shell binary found for headless E2E execution.'
  );
}

export interface RuntimeErrorGuard {
  consoleErrors: string[];
  pageErrors: string[];
  requestFailed: string[];
  server5xx: string[];
  unexpected4xx: string[];
  allowExpected4xxDuring(fn: () => Promise<void>): Promise<void>;
  reset(): void;
  assertNoRuntimeErrors(contextLabel?: string): void;
}

function isKnownDevNoise(messageOrUrl: string, mode: E2EServerMode): boolean {
  if (mode !== 'dev') return false;
  const lower = messageOrUrl.toLowerCase();
  return (
    lower.includes(':24678') ||
    lower.includes('failed to connect to websocket') ||
    lower.includes('websocket closed without opened') ||
    lower.includes('/favicon.ico')
  );
}

export function attachErrorListeners(
  page: PageLike,
  mode: E2EServerMode = process.env.E2E_SERVER_MODE === 'production' ? 'production' : 'dev'
): RuntimeErrorGuard {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const requestFailed: string[] = [];
  const server5xx: string[] = [];
  const unexpected4xx: string[] = [];
  let allow4xxDepth = 0;

  page.on('console', (msgUnknown: unknown) => {
    const msg = msgUnknown as {
      type(): string;
      text(): string;
      location?: () => { url?: string };
    };
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const locUrl = msg.location?.()?.url || '';
    if (isKnownDevNoise(text, mode) || isKnownDevNoise(locUrl, mode)) return;
    if (allow4xxDepth > 0 && /status of 4\d\d/i.test(text)) return;
    consoleErrors.push(locUrl ? `${text} (${locUrl})` : text);
  });

  page.on('pageerror', (errUnknown: unknown) => {
    const err = errUnknown as Error;
    const text = err?.message || String(errUnknown);
    if (isKnownDevNoise(text, mode)) return;
    pageErrors.push(text);
  });

  page.on('requestfailed', (reqUnknown: unknown) => {
    const req = reqUnknown as { url(): string; method(): string; failure(): { errorText?: string } | null };
    const url = req.url();
    const reason = req.failure()?.errorText || 'unknown';
    if (isKnownDevNoise(`${url} ${reason}`, mode)) return;
    // Ignore aborted navigations caused by immediate reload/redirect
    if (reason === 'net::ERR_ABORTED') return;
    requestFailed.push(`${req.method()} ${url} (${reason})`);
  });

  page.on('response', (resUnknown: unknown) => {
    const res = resUnknown as { status(): number; url(): string; request(): { method(): string } };
    const status = res.status();
    const url = res.url();
    if (status >= 500) {
      server5xx.push(`${status} ${res.request().method()} ${url}`);
    } else if (status >= 400) {
      if (isKnownDevNoise(url, mode)) return;
      if (allow4xxDepth > 0) return;
      unexpected4xx.push(`${status} ${res.request().method()} ${url}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    requestFailed,
    server5xx,
    unexpected4xx,
    async allowExpected4xxDuring(fn: () => Promise<void>) {
      allow4xxDepth++;
      try {
        await fn();
      } finally {
        allow4xxDepth--;
      }
    },
    reset() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      requestFailed.length = 0;
      server5xx.length = 0;
      unexpected4xx.length = 0;
    },
    assertNoRuntimeErrors(contextLabel = 'Browser runtime') {
      const issues: string[] = [];
      if (consoleErrors.length > 0) issues.push(`console.error: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length > 0) issues.push(`pageerror: ${pageErrors.join(' | ')}`);
      if (requestFailed.length > 0) issues.push(`requestfailed: ${requestFailed.join(' | ')}`);
      if (server5xx.length > 0) issues.push(`HTTP >=500: ${server5xx.join(' | ')}`);
      if (unexpected4xx.length > 0) issues.push(`Unexpected HTTP 4xx: ${unexpected4xx.join(' | ')}`);
      assert.equal(
        issues.length,
        0,
        `${contextLabel} recorded runtime errors:\n  - ${issues.join('\n  - ')}`
      );
    },
  };
}

export async function openManagedPage(
  browser: BrowserLike,
  mode: E2EServerMode
): Promise<{ context: BrowserContextLike; page: PageLike; guard: RuntimeErrorGuard }> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const actionTimeout = Number(process.env.E2E_ACTION_TIMEOUT_MS) || 8_000;
  page.setDefaultTimeout(actionTimeout);
  page.setDefaultNavigationTimeout(15_000);
  const guard = attachErrorListeners(page, mode);
  return { context, page, guard };
}

export interface AdminSetupInput {
  name: string;
  title?: string;
  email: string;
  password: string;
  recoveryPhrase: string;
}

export async function setupAdminViaUi(
  page: PageLike,
  baseUrl: string,
  admin: AdminSetupInput
): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('#setup-name').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#setup-name').fill(admin.name);
  if (admin.title) {
    await page.locator('#setup-title').fill(admin.title);
  }
  await page.locator('#setup-email').fill(admin.email);
  await page.locator('#setup-password').fill(admin.password);
  await page.locator('#setup-recovery').fill(admin.recoveryPhrase);
  await page.getByRole('button', { name: /Criar acesso administrativo/i }).click();
  await page.locator('nav[aria-label="Menu principal"]').waitFor({ state: 'visible', timeout: 15_000 });
}

export async function loginViaUi(
  page: PageLike,
  baseUrl: string,
  email: string,
  password: string,
  options: { portal?: boolean } = {}
): Promise<void> {
  const targetUrl = options.portal ? `${baseUrl}/portal` : baseUrl;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await loginFromCurrentScreen(page, email, password, options);
}

export async function loginFromCurrentScreen(
  page: PageLike,
  email: string,
  password: string,
  options: { portal?: boolean } = {}
): Promise<void> {
  if (options.portal) {
    await page.locator('#portal-login-email').waitFor({ state: 'visible', timeout: 15_000 });
    await page.locator('#portal-login-email').fill(email);
    await page.locator('#portal-login-password').fill(password);
    await page.getByRole('button', { name: /Acessar meu painel/i }).click();
    await page.locator('[data-testid="portal-login-screen"]').waitFor({ state: 'hidden', timeout: 15_000 });
  } else {
    await page.locator('#login-email').waitFor({ state: 'visible', timeout: 15_000 });
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await page.getByRole('button', { name: /Entrar no painel/i }).click();
    await page.locator('nav[aria-label="Menu principal"]').waitFor({ state: 'visible', timeout: 15_000 });
  }
}

export async function logoutViaUi(page: PageLike): Promise<void> {
  const portalLogout = page.locator('[data-testid="portal-logout-btn"]').first();
  if ((await portalLogout.count()) > 0 && (await portalLogout.isVisible())) {
    await portalLogout.click();
    await page.locator('#login-email, #portal-login-email').first().waitFor({ state: 'visible', timeout: 15_000 });
    return;
  }
  await page.locator('[aria-label="Menu do usuário"]').click();
  await page.getByRole('button', { name: /Encerrar sessão/i }).click();
  await page.locator('#login-email, #portal-login-email').first().waitFor({ state: 'visible', timeout: 15_000 });
}

export async function navigateSidebar(page: PageLike, labelRegex: RegExp): Promise<void> {
  const nav = page.locator('nav[aria-label="Menu principal"]');
  await nav.waitFor({ state: 'visible', timeout: 10_000 });
  const btn = nav.getByRole('button', { name: labelRegex }).first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForTimeout(150);
}

export async function createCompanyViaUi(
  page: PageLike,
  company: {
    tradeName: string;
    legalName?: string;
    usarBsc?: boolean;
    segment?: string;
  }
): Promise<void> {
  await navigateSidebar(page, /^Empresas$/i);
  const newBtn = page
    .getByRole('button', { name: /Nova empresa|Cadastrar primeira empresa/i })
    .first();
  await newBtn.waitFor({ state: 'visible', timeout: 10_000 });
  await newBtn.click();

  await page.locator('#comp-trade').waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('#comp-trade').fill(company.tradeName);
  await page.locator('#comp-legal').fill(company.legalName ?? `${company.tradeName} Ltda`);
  if (company.segment) {
    await page.locator('#comp-segment').fill(company.segment);
  }
  if (company.usarBsc !== undefined) {
    await page.locator('#comp-usar-bsc').setChecked(company.usarBsc);
  }
  await page.getByRole('button', { name: /Cadastrar empresa/i }).click();
  await page.locator('#comp-trade').waitFor({ state: 'hidden', timeout: 10_000 });
  await page.waitForTimeout(250);
}

export async function selectCompanyInTopbar(page: PageLike, companyName: string): Promise<void> {
  const trigger = page.locator('[aria-label="Seletor global de empresa"]').first();
  await searchableSelect(page, trigger, companyName, companyName);
  await page.waitForTimeout(200);
}

export async function searchableSelect(
  page: PageLike,
  triggerOrContainer: LocatorLike,
  optionText: string | RegExp,
  searchQuery?: string
): Promise<void> {
  const roleAttr = await triggerOrContainer.getAttribute('role');
  const trigger =
    roleAttr === 'combobox'
      ? triggerOrContainer
      : triggerOrContainer.locator('[role="combobox"]').first();

  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();

  const listbox = page.locator('[role="listbox"]').last();
  await listbox.waitFor({ state: 'visible', timeout: 10_000 });

  if (searchQuery) {
    const searchInput = page.locator('input[placeholder="Pesquisar..."]').last();
    if (await searchInput.isVisible()) {
      await searchInput.fill(searchQuery);
    }
  }

  const option = listbox.getByRole('option', { name: optionText }).first();
  await option.waitFor({ state: 'visible', timeout: 10_000 });
  await option.click();
  await page.waitForTimeout(100);
}

export async function fillBrNumericInput(
  page: PageLike,
  buttonOrContainer: LocatorLike,
  valueStr: string
): Promise<void> {
  const inputInside = buttonOrContainer.locator('input[inputMode="decimal"]').first();
  if ((await inputInside.count()) > 0 && (await inputInside.isVisible())) {
    await inputInside.fill(valueStr);
    await inputInside.press('Enter');
    await page.waitForTimeout(100);
    return;
  }

  const tagTrigger = await buttonOrContainer.getAttribute('aria-label');
  const triggerBtn =
    tagTrigger && (await buttonOrContainer.locator('button').count()) === 0
      ? buttonOrContainer
      : buttonOrContainer.locator('button').first();

  await triggerBtn.scrollIntoViewIfNeeded();
  await triggerBtn.click();

  const activeInput = page.locator('input[inputMode="decimal"]').last();
  await activeInput.waitFor({ state: 'visible', timeout: 10_000 });
  await activeInput.fill(valueStr);

  const confirmBtn = page.locator('[aria-label="Confirmar valor"]').last();
  if ((await confirmBtn.count()) > 0 && (await confirmBtn.isVisible())) {
    await confirmBtn.click();
  } else {
    await activeInput.press('Enter');
  }
  await page.waitForTimeout(120);
}

export async function closeModalIfOpen(page: PageLike): Promise<void> {
  const closeBtn = page.locator('[role="dialog"] button[aria-label="Fechar janela"]').last();
  if ((await closeBtn.count()) > 0 && (await closeBtn.isVisible())) {
    await closeBtn.click();
    await page.waitForTimeout(100);
  }
}
