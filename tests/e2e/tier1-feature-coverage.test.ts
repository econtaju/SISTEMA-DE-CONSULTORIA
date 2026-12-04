import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient } from './helpers/api.ts';
import {
  createCompanyViaUi,
  fillBrNumericInput,
  launchBrowser,
  loginFromCurrentScreen,
  loginViaUi,
  logoutViaUi,
  navigateSidebar,
  openManagedPage,
  searchableSelect,
  selectCompanyInTopbar,
  setupAdminViaUi,
  type BrowserLike,
  type LocatorLike,
  type PageLike,
} from './helpers/browser.ts';
import { startIsolatedServer, type IsolatedServerHandle } from './helpers/server.ts';

const ADMIN = {
  name: 'Consultor E2E Tier 1',
  title: 'Consultor Estratégico',
  email: 'consultor.t1@bph.local',
  password: 'Password123!',
  recoveryPhrase: 'recuperacao e2e tier1',
};

describe('Tier 1 — Opaque-Box Feature Coverage (33 Cases: T1-A1-01 .. T1-A6-05)', () => {
  let server: IsolatedServerHandle;
  let browser: BrowserLike;
  let api: ApiClient;
  let seq = 0;

  const uniqueName = (prefix: string) => `${prefix} #${++seq}`;

  before(async () => {
    server = await startIsolatedServer({ runId: `t1_${process.pid}_${Date.now()}` });
    browser = await launchBrowser();
    api = new ApiClient(server.baseUrl);
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  async function ensureAuthenticatedAdmin(): Promise<ApiClient> {
    if (!api.token) {
      const status = await api.getAuthStatus();
      if (!status.data.initialized) {
        const res = await api.setupAdmin(ADMIN);
        assert.equal(res.status, 201);
      } else {
        const res = await api.login(ADMIN.email, ADMIN.password);
        assert.equal(res.status, 200);
      }
    }
    return api;
  }

  async function createTestCompany(usarBsc = true, label = 'Empresa T1') {
    await ensureAuthenticatedAdmin();
    const tradeName = uniqueName(label);
    const res = await api.createCompany({
      tradeName,
      legalName: `${tradeName} Ltda`,
      usarBsc,
      segment: 'Tecnologia',
    });
    assert.equal(res.status, 201);
    return res.data;
  }

  async function fillDialogNumeric(
    page: PageLike,
    dialog: LocatorLike,
    labelRegex: RegExp,
    value: string
  ) {
    const container = dialog.locator('label', { hasText: labelRegex }).locator('..').first();
    await container.waitFor({ state: 'visible' });
    const rawInput = container.locator('input').first();
    if ((await rawInput.count()) > 0 && (await rawInput.isVisible())) {
      await rawInput.fill(value);
    } else {
      await fillBrNumericInput(page, container, value);
    }
  }

  async function reloadAndReenterMetas(page: PageLike, companyName: string) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
    await selectCompanyInTopbar(page, companyName);
    await navigateSidebar(page, /Metas|Key Results/i);
  }

  // =========================================================================
  // Area A1: Auth/Setup/Login, Company Management & Legacy Data Preservation
  // =========================================================================

  test('T1-A1-01: Initial Admin Setup & Session Bootstrap (UI -> API -> Reload -> Re-login)', async () => {
    const statusBefore = await api.getAuthStatus();
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.initialized, false);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await setupAdminViaUi(page, server.baseUrl, ADMIN);

      const statusAfter = await api.getAuthStatus();
      assert.equal(statusAfter.data.initialized, true);

      const loginRes = await api.login(ADMIN.email, ADMIN.password);
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.data.user.role, 'ADMIN');

      const meRes = await api.getMe();
      assert.equal(meRes.status, 200);
      assert.equal(meRes.data.user.email, ADMIN.email);

      // In-memory token clears on hard reload -> transitions to Login mode -> re-login succeeds
      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await page.locator('nav[aria-label="Menu principal"]').waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T1-A1-01');
    } finally {
      await context.close();
    }
  });

  test('T1-A1-02: Login, Logout & Token Revocation', async () => {
    await ensureAuthenticatedAdmin();
    const tempClient = new ApiClient(server.baseUrl);
    const loginRes = await tempClient.login(ADMIN.email, ADMIN.password);
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.data.token.length > 20);

    const companiesRes = await tempClient.listCompanies();
    assert.equal(companiesRes.status, 200);

    const logoutRes = await tempClient.logout();
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.data.ok, true);

    const meAfterLogout = await tempClient.getMe();
    assert.equal(meAfterLogout.status, 401);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await logoutViaUi(page);
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      guard.assertNoRuntimeErrors('T1-A1-02');
    } finally {
      await context.close();
    }
  });

  test('T1-A1-03: Company Creation & usarBsc Mode Configuration', async () => {
    await ensureAuthenticatedAdmin();
    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);

      const compAName = uniqueName('Empresa Alfa BSC');
      const compBName = uniqueName('Empresa Beta Simples');

      await createCompanyViaUi(page, { tradeName: compAName, usarBsc: true });
      await createCompanyViaUi(page, { tradeName: compBName, usarBsc: false });

      const listRes = await api.listCompanies();
      assert.equal(listRes.status, 200);
      assert.ok(listRes.data.some((c) => c.tradeName === compAName && c.usarBsc === true));
      assert.ok(listRes.data.some((c) => c.tradeName === compBName && c.usarBsc === false));

      const nav = page.locator('nav[aria-label="Menu principal"]');
      await selectCompanyInTopbar(page, compAName);
      assert.ok(
        (await nav.getByRole('button', { name: /Cascata OKR & BSC|1 · BSC|Mapa BSC/i }).count()) > 0,
        'Expected BSC navigation item to be visible when usarBsc=true'
      );

      await selectCompanyInTopbar(page, compBName);
      assert.equal(
        await nav.getByRole('button', { name: /Cascata OKR & BSC|1 · BSC|Mapa BSC/i }).count(),
        0,
        'Expected BSC navigation item to be hidden when usarBsc=false'
      );
      assert.ok(
        (await nav.getByRole('button', { name: /Cascata OKR & Estratégia|1 · Obj/i }).count()) > 0,
        'Expected non-BSC strategy cascade item when usarBsc=false'
      );

      guard.assertNoRuntimeErrors('T1-A1-03');
    } finally {
      await context.close();
    }
  });

  test('T1-A1-04: Legacy Unlinked Records & Legacy goalType: null Compatibility', async () => {
    const company = await createTestCompany(true, 'Empresa Legacy');

    const goalRes = await api.createGoal(company.id, {
      name: 'Meta Legada Sem Vinculo',
      objectiveId: null,
      direction: 'higher_better',
      progressSource: 'metric',
      initialValue: 10,
      currentValue: 50,
      targetValue: 100,
    });
    assert.equal(goalRes.status, 201);

    const actionRes = await api.createActionPlan(company.id, {
      title: 'Acao Legada Sem Vinculo',
      objectiveId: null,
      goalId: null,
      status: 'todo',
      completionPercent: 20,
    });
    assert.equal(actionRes.status, 201);

    const recomputeRes = await api.recomputeOkrCascade(company.id);
    assert.equal(recomputeRes.status, 200);

    const goalsRes = await api.listGoals(company.id);
    const legacyGoal = goalsRes.data.goals.find((g) => g.id === goalRes.data.id);
    assert.ok(legacyGoal);
    assert.equal(legacyGoal.objectiveId, null);
    assert.equal(legacyGoal.currentValue, 50);

    const actionsRes = await api.listActionPlans(company.id);
    const legacyAction = actionsRes.data.find((a) => a.id === actionRes.data.id);
    assert.ok(legacyAction);
    assert.equal(legacyAction.objectiveId, null);
    assert.equal(legacyAction.goalId, null);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);

      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('Meta Legada Sem Vinculo').first().waitFor({ state: 'visible' });

      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Acao Legada Sem Vinculo').first().waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T1-A1-04');
    } finally {
      await context.close();
    }
  });

  test('T1-A1-05: Non-OKR Modules Operational Preservation (R4)', async () => {
    const company = await createTestCompany(true, 'Empresa Modulos R4');

    const indRes = await api.createIndicator(company.id, {
      name: 'Ticket Medio R4',
      code: `TM_${seq}`,
      unit: 'currency',
      direction: 'higher_better',
      targetValue: 500,
    });
    assert.equal(indRes.status, 201);

    const diagRes = await api.createDiagnostic(company.id, {
      title: 'Gargalo Comercial R4',
      kind: 'problema',
      area: 'Comercial',
      perspective: 'clientes',
    });
    assert.equal(diagRes.status, 201);

    const meetRes = await api.createMeeting(company.id, {
      meetingDate: '2026-12-01',
      title: 'Reuniao Mensal R4',
      decisions: 'Manter foco em conversao',
    });
    assert.equal(meetRes.status, 201);

    assert.equal((await api.listIndicators(company.id)).status, 200);
    assert.equal((await api.listDiagnostics(company.id)).status, 200);
    assert.equal((await api.listMeetings(company.id)).status, 200);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);

      await navigateSidebar(page, /^Dashboard$/i);
      await page.waitForTimeout(250);
      await navigateSidebar(page, /^Diagnóstico$/i);
      await page.getByText('Gargalo Comercial R4').first().waitFor({ state: 'visible' });
      await navigateSidebar(page, /^Acompanhamentos$/i);
      await page.getByText('Reuniao Mensal R4').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A1-05');
    } finally {
      await context.close();
    }
  });

  // =========================================================================
  // Area A2: Sequential Flow: Objective -> Goal/KR -> Task 5W2H
  // =========================================================================

  test('T1-A2-01: Sequential Sidebar & Route Alignment Without Duplicate Items', async () => {
    const companyBsc = await createTestCompany(true, 'Empresa Sidebar BSC');
    const companySimple = await createTestCompany(false, 'Empresa Sidebar Simples');

    const assertSequentialSidebar = async (page: PageLike, expectBscMap: boolean) => {
      const nav = page.locator('nav[aria-label="Menu principal"]');
      await nav.waitFor({ state: 'visible' });
      const identityCount = await nav
        .getByRole('button', { name: /Identidade & Objetivos/i })
        .count();
      assert.equal(
        identityCount,
        1,
        `Expected exactly 1 "Identidade & Objetivos" (usarBsc=${expectBscMap}), found ${identityCount}`
      );

      const bscCount = await nav
        .getByRole('button', { name: /Cascata OKR & BSC|1 · BSC|Mapa BSC/i })
        .count();
      if (expectBscMap) {
        assert.ok(bscCount > 0, 'Expected BSC sidebar items when usarBsc=true');
      } else {
        assert.equal(bscCount, 0, 'Expected BSC sidebar items hidden when usarBsc=false');
        assert.ok(
          (await nav.getByRole('button', { name: /Cascata OKR & Estratégia|1 · Obj/i }).count()) > 0,
          'Expected non-BSC strategy cascade item when usarBsc=false'
        );
      }

      const buttons = nav.locator('button');
      const btnCount = await buttons.count();
      const labels: string[] = [];
      for (let i = 0; i < btnCount; i++) {
        labels.push((await buttons.nth(i).innerText()).trim());
      }
      const idxObj = labels.findIndex((t) => /Identidade & Objetivos/i.test(t));
      const idxGoals = labels.findIndex((t) => /\b(Metas|Key Results)\b/i.test(t));
      const idxActions = labels.findIndex((t) => /Planos de ação|Atividades \(5W2H\)/i.test(t));
      const idxCascadeMap = labels.findIndex((t) => /Mapa de Cascata OKR/i.test(t));
      assert.ok(idxObj >= 0, `Missing Identidade & Objetivos in sidebar: ${labels.join(' | ')}`);
      assert.ok(
        idxGoals > idxObj,
        `Expected Metas (${idxGoals}) after Identidade & Objetivos (${idxObj}) in [${labels.join(' | ')}]`
      );
      assert.ok(
        idxActions > idxGoals,
        `Expected Planos de ação (${idxActions}) after Metas (${idxGoals}) in [${labels.join(' | ')}]`
      );
      assert.ok(
        idxCascadeMap > idxActions,
        `Expected Mapa de Cascata OKR (${idxCascadeMap}) after Planos de ação (${idxActions}) in [${labels.join(' | ')}]`
      );
    };

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyBsc.tradeName);
      await assertSequentialSidebar(page, true);

      await navigateSidebar(page, /Identidade & Objetivos/i);
      assert.match(page.url(), /\/(estrategia|bsc)/);

      await navigateSidebar(page, /Metas|Key Results/i);
      assert.match(page.url(), /\/metas/);

      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      assert.match(page.url(), /\/planos-de-acao/);

      await navigateSidebar(page, /Mapa BSC|Mapa de Cascata OKR/i);
      assert.match(page.url(), /\/bsc/);

      await selectCompanyInTopbar(page, companySimple.tradeName);
      await assertSequentialSidebar(page, false);

      await navigateSidebar(page, /Identidade & Objetivos/i);
      assert.match(page.url(), /\/estrategia/);

      await navigateSidebar(page, /Metas|Key Results/i);
      assert.match(page.url(), /\/metas/);

      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      assert.match(page.url(), /\/planos-de-acao/);

      await navigateSidebar(page, /Mapa de Cascata OKR/i);
      assert.match(page.url(), /\/estrategia/);

      guard.assertNoRuntimeErrors('T1-A2-01');
    } finally {
      await context.close();
    }
  });

  test('T1-A2-02: Linked Goal Creation Directly from Objective', async () => {
    const company = await createTestCompany(true, 'Empresa Obj->KR');
    const objRes = await api.createObjective(company.id, {
      name: 'Expandir Receita Recorrente',
      perspective: 'financeira',
    });
    assert.equal(objRes.status, 201);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Identidade & Objetivos/i);

      const objCard = page
        .locator('div, tr')
        .filter({ hasText: 'Expandir Receita Recorrente' })
        .filter({
          has: page.getByRole('button', { name: /Novo Key Result|Criar Meta|Criar Key Result|\bKR\b/i }),
        })
        .last();
      await objCard.waitFor({ state: 'visible' });
      await objCard
        .getByRole('button', { name: /Novo Key Result|Criar Meta|Criar Key Result|\bKR\b/i })
        .first()
        .click();

      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="text"]').first().fill('KR Implantação CRM');

      const typeCombo = dialog
        .getByRole('combobox', { name: /Tipo de meta|Cálculo de progresso|Fonte de cálculo/i })
        .first();
      await typeCombo.waitFor({ state: 'visible' });
      await searchableSelect(
        page,
        typeCombo,
        /porcentagem específica|Alcançar porcentagem|porcentagem|Automático pela conclusão/i
      );

      const pctLabel = dialog.locator('label', { hasText: /Porcentagem|Percentual|Objetivo \(%\)/i }).first();
      if ((await pctLabel.count()) > 0) {
        const pctContainer = pctLabel.locator('..');
        const rawInput = pctContainer.locator('input').first();
        if ((await rawInput.count()) > 0 && (await rawInput.isVisible())) {
          await rawInput.fill('100');
        } else {
          await fillBrNumericInput(page, pctContainer, '100');
        }
      }

      await dialog.getByRole('button', { name: /Salvar Key Result|Salvar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      await objCard.getByText('KR Implantação CRM').first().waitFor({ state: 'visible' });

      const goalsRes = await api.listGoals(company.id);
      const created = goalsRes.data.goals.find((g) => g.name === 'KR Implantação CRM');
      assert.ok(created, 'Expected KR Implantação CRM to be persisted');
      assert.equal(created.objectiveId, objRes.data.id);
      assert.equal(created.progressSource, 'activities');
      assert.equal(created.goalType, 'target_percent');

      await navigateSidebar(page, /Metas|Key Results/i);
      const krCard = page
        .locator('div')
        .filter({ hasText: 'KR Implantação CRM' })
        .filter({ hasText: 'Expandir Receita Recorrente' })
        .last();
      await krCard.waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A2-02');
    } finally {
      await context.close();
    }
  });

  test('T1-A2-03: Linked 5W2H Task Creation Directly from Goal', async () => {
    const company = await createTestCompany(true, 'Empresa KR->Task');
    const obj = (
      await api.createObjective(company.id, { name: 'Objetivo CRM', perspective: 'processos' })
    ).data;
    const goal = (
      await api.createGoal(company.id, {
        name: 'KR Funil Vendas',
        objectiveId: obj.id,
        progressSource: 'activities',
        goalType: 'target_percent',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      const krCard = page
        .locator('div')
        .filter({ hasText: 'KR Funil Vendas' })
        .filter({ has: page.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }) })
        .last();
      await krCard.waitFor({ state: 'visible' });
      await krCard.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }).first().click();

      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="text"]').first().fill('Configurar funil CRM');
      await dialog.getByRole('button', { name: /Salvar atividade|Criar plano/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const actionsRes = await api.listActionPlans(company.id);
      const task = actionsRes.data.find((a) => a.title === 'Configurar funil CRM');
      assert.ok(task, 'Expected linked task to be persisted');
      assert.equal(task.goalId, goal.id);
      assert.equal(task.objectiveId, obj.id);

      await krCard.getByText(/0\/1|Configurar funil CRM/i).first().waitFor({ state: 'visible' });
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Configurar funil CRM').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A2-03');
    } finally {
      await context.close();
    }
  });

  test('T1-A2-04: Auto-Sync objectiveId when Creating/Selecting goalId in Action Plans', async () => {
    const company = await createTestCompany(true, 'Empresa AutoSync');
    const obj = (
      await api.createObjective(company.id, { name: 'Objetivo Treinamento', perspective: 'aprendizado' })
    ).data;
    const goal = (
      await api.createGoal(company.id, {
        name: 'KR Capacitacao',
        objectiveId: obj.id,
        progressSource: 'activities',
        goalType: 'target_percent',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    // API path without objectiveId
    const apiAction = await api.createActionPlan(company.id, {
      title: 'Treinar equipe API',
      goalId: goal.id,
    });
    assert.equal(apiAction.status, 201);
    assert.equal(apiAction.data.goalId, goal.id);
    assert.equal(apiAction.data.objectiveId, obj.id);

    // UI path selecting only Key Result / Meta pai
    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /Novo plano de ação|Criar primeiro plano/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('Treinar equipe UI');
      const krCombo = dialog
        .locator('label', { hasText: /Key Result|Meta/i })
        .locator('..')
        .locator('[role="combobox"]')
        .first();
      await searchableSelect(page, krCombo, /KR Capacitacao/i, 'KR Capacitacao');

      await dialog.getByRole('button', { name: /Criar plano de ação/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const listRes = await api.listActionPlans(company.id);
      const uiAction = listRes.data.find((a) => a.title === 'Treinar equipe UI');
      assert.ok(uiAction);
      assert.equal(uiAction.goalId, goal.id);
      assert.equal(uiAction.objectiveId, obj.id);

      // Verify both parent links display on UI
      await page.getByText('Treinar equipe UI').first().waitFor({ state: 'visible' });
      await page.getByText(/KR Capacitacao/i).first().waitFor({ state: 'visible' });
      await page.getByText(/Objetivo Treinamento/i).first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A2-04');
    } finally {
      await context.close();
    }
  });

  test('T1-A2-05: Optional Unlinked Goal & Unlinked Task Creation', async () => {
    const company = await createTestCompany(true, 'Empresa Opcional');

    const goalFree = await api.createGoal(company.id, {
      name: 'Meta Solta Opcional',
      objectiveId: null,
      progressSource: 'activities',
      goalType: 'target_percent',
      targetPercent: 100,
      targetValue: 100,
    });
    assert.equal(goalFree.status, 201);
    assert.equal(goalFree.data.objectiveId, null);

    const actionFree = await api.createActionPlan(company.id, {
      title: 'Tarefa Solta Opcional',
      objectiveId: null,
      goalId: null,
    });
    assert.equal(actionFree.status, 201);
    assert.equal(actionFree.data.objectiveId, null);
    assert.equal(actionFree.data.goalId, null);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('Meta Solta Opcional').first().waitFor({ state: 'visible' });

      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Tarefa Solta Opcional').first().waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Tarefa Solta Opcional').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A2-05');
    } finally {
      await context.close();
    }
  });

  test('T1-A2-06: OkrCascadeMindMap Displays Perspective, Objective, KR, Activity & Direct Actions', async () => {
    const company = await createTestCompany(true, 'Empresa CascadeMap');
    const objFin = (
      await api.createObjective(company.id, { name: 'Obj Fin Mapa', perspective: 'financeira' })
    ).data;
    const objNoPersp = (
      await api.createObjective(company.id, { name: 'Obj Sem Perspectiva', perspective: '' })
    ).data;

    const kr1 = (
      await api.createGoal(company.id, {
        name: 'KR Mapa Ligado',
        objectiveId: objFin.id,
        progressSource: 'activities',
        goalType: 'target_percent',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'Acao Mapa Ligada',
      goalId: kr1.id,
      objectiveId: objFin.id,
    });
    await api.createActionPlan(company.id, {
      title: 'Acao Direta Sem KR',
      goalId: null,
      objectiveId: objNoPersp.id,
    });
    await api.createGoal(company.id, {
      name: 'KR Orfao Mapa',
      objectiveId: null,
      progressSource: 'activities',
      goalType: 'target_percent',
      targetPercent: 100,
      targetValue: 100,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Mapa BSC|Mapa de Cascata OKR/i);

      const cascadeTab = page.getByRole('button', { name: /Cascata BSC|Cascata OKR/i }).first();
      if (await cascadeTab.isVisible()) {
        await cascadeTab.click();
      }
      await page.getByText('Obj Fin Mapa').first().waitFor({ state: 'visible' });
      await page.getByText('KR Mapa Ligado').first().waitFor({ state: 'visible' });
      await page.getByText('Acao Mapa Ligada').first().waitFor({ state: 'visible' });
      await page.getByText('Obj Sem Perspectiva').first().waitFor({ state: 'visible' });
      await page.getByText('Acao Direta Sem KR').first().waitFor({ state: 'visible' });
      await page.getByText('KR Orfao Mapa').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A2-06');
    } finally {
      await context.close();
    }
  });

  // =========================================================================
  // Area A3: Goal Types (increase, decrease, task_indicator, target_percent, target_range)
  // =========================================================================

  test('T1-A3-01: Goal Type increase (Aumentar / Adição)', async () => {
    const company = await createTestCompany(true, 'Empresa Increase');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Receita', perspective: 'financeira' })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Nova meta|Cadastrar primeira meta/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('Meta Aumentar Receita');
      const typeCombo = dialog
        .locator('label', { hasText: /Tipo de meta/i })
        .locator('..')
        .locator('[role="combobox"]')
        .first();
      await searchableSelect(page, typeCombo, /Aumentar/i);

      const objCombo = dialog
        .locator('label', { hasText: /Objetivo estratégico/i })
        .locator('..')
        .locator('[role="combobox"]')
        .first();
      await searchableSelect(page, objCombo, /Obj Receita/i, 'Obj Receita');

      await fillBrNumericInput(
        page,
        dialog.locator('label', { hasText: /Valor inicial/i }).locator('..'),
        '100'
      );
      await fillBrNumericInput(
        page,
        dialog.locator('label', { hasText: /Valor desejado/i }).locator('..'),
        '200'
      );

      await dialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const goalsRes = await api.listGoals(company.id);
      const created = goalsRes.data.goals.find((g) => g.name === 'Meta Aumentar Receita');
      assert.ok(created);
      assert.equal(created.goalType, 'increase');

      await api.updateGoal(company.id, created.id, { currentValue: 150 });
      const bscRes = await api.getBsc(company.id);
      const updatedObj = bscRes.data.objectives.find((o) => o.id === obj.id);
      assert.equal(updatedObj?.progressPercent, 50);

      guard.assertNoRuntimeErrors('T1-A3-01');
    } finally {
      await context.close();
    }
  });

  test('T1-A3-02: Goal Type decrease (Diminuir / Redução)', async () => {
    const company = await createTestCompany(true, 'Empresa Decrease');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Custos', perspective: 'financeira' })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Nova meta|Cadastrar primeira meta/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('Meta Reduzir Churn');
      const typeCombo = dialog.getByRole('combobox', { name: /Tipo de meta/i }).first();
      await typeCombo.waitFor({ state: 'visible' });
      await searchableSelect(page, typeCombo, /Diminuir|Redução/i);

      const objCombo = dialog.getByRole('combobox', { name: /Objetivo estratégico/i }).first();
      await searchableSelect(page, objCombo, /Obj Custos/i, 'Obj Custos');

      await fillDialogNumeric(page, dialog, /Valor inicial/i, '20');
      await fillDialogNumeric(page, dialog, /Valor desejado/i, '10');

      await dialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const created = (await api.listGoals(company.id)).data.goals.find(
        (g) => g.name === 'Meta Reduzir Churn'
      )!;
      assert.ok(created, 'Expected Meta Reduzir Churn to be created via UI');
      assert.equal(created.goalType, 'decrease');
      assert.equal(created.direction, 'lower_better');
      assert.equal(created.progressSource, 'metric');

      await api.updateGoal(company.id, created.id, { currentValue: 14 });
      let bsc = (await api.getBsc(company.id)).data;
      assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 60);

      const upd = await api.updateGoal(company.id, created.id, { currentValue: 10 });
      assert.equal(upd.data.status, 'atingida');
      bsc = (await api.getBsc(company.id)).data;
      assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 100);

      await reloadAndReenterMetas(page, company.tradeName);
      await page.getByRole('button', { name: /Editar meta Meta Reduzir Churn/i }).first().click();
      const editDialog = page.locator('[role="dialog"]').last();
      await editDialog.waitFor({ state: 'visible' });
      await fillDialogNumeric(page, editDialog, /Valor desejado/i, '8');
      const reasonInput = editDialog
        .locator('label', { hasText: /Motivo da revisão/i })
        .locator('..')
        .locator('input')
        .first();
      if ((await reasonInput.count()) > 0 && (await reasonInput.isVisible())) {
        await reasonInput.fill('Ajuste meta churn');
      }
      await editDialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await editDialog.waitFor({ state: 'hidden' });

      await reloadAndReenterMetas(page, company.tradeName);
      await page.getByText('Meta Reduzir Churn').first().waitFor({ state: 'visible' });

      const persisted = (await api.listGoals(company.id)).data.goals.find(
        (g) => g.id === created.id
      )!;
      assert.equal(persisted.goalType, 'decrease');
      assert.equal(persisted.targetValue, 8);
      bsc = (await api.getBsc(company.id)).data;
      assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 83);

      guard.assertNoRuntimeErrors('T1-A3-02');
    } finally {
      await context.close();
    }
  });

  test('T1-A3-03: Goal Type task_indicator (Specific Target Action targetActionId)', async () => {
    const company = await createTestCompany(true, 'Empresa TaskIndicator Action');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj GoLive', perspective: 'processos' })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Nova meta|Cadastrar primeira meta/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('KR GoLive Especifico');
      const typeCombo = dialog.getByRole('combobox', { name: /Tipo de meta/i }).first();
      await typeCombo.waitFor({ state: 'visible' });
      await searchableSelect(page, typeCombo, /indicador de tarefa|tarefa específico/i);

      const objCombo = dialog.getByRole('combobox', { name: /Objetivo estratégico/i }).first();
      await searchableSelect(page, objCombo, /Obj GoLive/i, 'Obj GoLive');

      await dialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const kr = (await api.listGoals(company.id)).data.goals.find(
        (g) => g.name === 'KR GoLive Especifico'
      )!;
      assert.ok(kr, 'Expected KR GoLive Especifico to be created via UI');
      assert.equal(kr.goalType, 'task_indicator');
      assert.equal(kr.progressSource, 'activities');

      const a1 = (
        await api.createActionPlan(company.id, {
          title: 'Pre-requisito 1',
          goalId: kr.id,
          status: 'done',
          completionPercent: 100,
        })
      ).data;
      const a2 = (
        await api.createActionPlan(company.id, {
          title: 'Marco Go-Live',
          goalId: kr.id,
          status: 'in_progress',
          completionPercent: 50,
        })
      ).data;

      await reloadAndReenterMetas(page, company.tradeName);
      await page.getByRole('button', { name: /Editar meta KR GoLive Especifico/i }).first().click();
      const editDialog = page.locator('[role="dialog"]').last();
      await editDialog.waitFor({ state: 'visible' });

      const actionCombo = editDialog
        .getByRole('combobox', { name: /Tarefa alvo|Tarefa específica|Indicador de tarefa|Atividade alvo/i })
        .first();
      await actionCombo.waitFor({ state: 'visible' });
      await searchableSelect(page, actionCombo, /Marco Go-Live/i, 'Marco Go-Live');

      const reasonInput = editDialog
        .locator('label', { hasText: /Motivo da revisão/i })
        .locator('..')
        .locator('input')
        .first();
      if ((await reasonInput.count()) > 0 && (await reasonInput.isVisible())) {
        await reasonInput.fill('Vincular tarefa alvo');
      }

      await editDialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await editDialog.waitFor({ state: 'hidden' });

      await reloadAndReenterMetas(page, company.tradeName);
      await page.getByText('KR GoLive Especifico').first().waitFor({ state: 'visible' });

      let goals = (await api.listGoals(company.id)).data.goals;
      let found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.goalType, 'task_indicator');
      assert.equal(found.targetActionId, a2.id);
      assert.equal(found.currentValue, 50);
      assert.equal(found.linkedActionsSummary?.progressPercent, 50);
      assert.notEqual(found.currentValue, 75);

      await api.updateActionPlan(company.id, a2.id, { status: 'done', completionPercent: 100 });
      goals = (await api.listGoals(company.id)).data.goals;
      found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.currentValue, 100);
      assert.equal(found.linkedActionsSummary?.progressPercent, 100);
      assert.equal(found.status, 'atingida');
      assert.ok(a1.id > 0);

      guard.assertNoRuntimeErrors('T1-A3-03');
    } finally {
      await context.close();
    }
  });

  test('T1-A3-04: Goal Type task_indicator (Target Task Count targetTaskCount)', async () => {
    const company = await createTestCompany(true, 'Empresa TaskCount');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Entregas', perspective: 'processos' })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Nova meta|Cadastrar primeira meta/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('KR 4 Entregas');
      const typeCombo = dialog.getByRole('combobox', { name: /Tipo de meta/i }).first();
      await typeCombo.waitFor({ state: 'visible' });
      await searchableSelect(page, typeCombo, /indicador de tarefa|tarefa específico/i);

      const objCombo = dialog.getByRole('combobox', { name: /Objetivo estratégico/i }).first();
      await searchableSelect(page, objCombo, /Obj Entregas/i, 'Obj Entregas');

      await fillDialogNumeric(
        page,
        dialog,
        /Quantidade.*tarefa|Número.*tarefa|Qtd.*tarefa|Tarefas alvo|Meta de tarefas/i,
        '4'
      );

      await dialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const kr = (await api.listGoals(company.id)).data.goals.find(
        (g) => g.name === 'KR 4 Entregas'
      )!;
      assert.ok(kr, 'Expected KR 4 Entregas to be created via UI');
      assert.equal(kr.goalType, 'task_indicator');
      assert.equal(kr.targetTaskCount, 4);

      const a1 = (
        await api.createActionPlan(company.id, {
          title: 'Entrega 1',
          goalId: kr.id,
          status: 'done',
          completionPercent: 100,
        })
      ).data;
      const a2 = (
        await api.createActionPlan(company.id, {
          title: 'Entrega 2',
          goalId: kr.id,
          status: 'in_progress',
          completionPercent: 50,
        })
      ).data;

      let goals = (await api.listGoals(company.id)).data.goals;
      let found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.goalType, 'task_indicator');
      assert.equal(found.targetTaskCount, 4);
      assert.equal(found.currentValue, 38);
      assert.equal(found.linkedActionsSummary?.progressPercent, 38);
      assert.equal(found.status, 'atencao');

      await api.updateActionPlan(company.id, a2.id, { status: 'done', completionPercent: 100 });
      await api.createActionPlan(company.id, {
        title: 'Entrega 3',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      });
      await api.createActionPlan(company.id, {
        title: 'Entrega 4',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      });

      goals = (await api.listGoals(company.id)).data.goals;
      found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.currentValue, 100);
      assert.equal(found.status, 'atingida');
      assert.ok(a1.id > 0);

      await reloadAndReenterMetas(page, company.tradeName);
      const krCard = page
        .locator('div')
        .filter({ hasText: 'KR 4 Entregas' })
        .filter({ hasText: /(?:^|\D)100%/ })
        .last();
      await krCard.waitFor({ state: 'visible' });

      goals = (await api.listGoals(company.id)).data.goals;
      found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.targetTaskCount, 4);
      assert.equal(found.currentValue, 100);

      guard.assertNoRuntimeErrors('T1-A3-04');
    } finally {
      await context.close();
    }
  });

  test('T1-A3-05: Goal Type target_percent (Objective X% < 100%)', async () => {
    const company = await createTestCompany(true, 'Empresa TargetPercent');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj 80%', perspective: 'aprendizado' })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Nova meta|Cadastrar primeira meta/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await dialog.locator('input[type="text"]').first().fill('KR Alcancar 80%');
      const typeCombo = dialog.getByRole('combobox', { name: /Tipo de meta/i }).first();
      await typeCombo.waitFor({ state: 'visible' });
      await searchableSelect(page, typeCombo, /porcentagem específica|Alcançar porcentagem/i);

      const objCombo = dialog.getByRole('combobox', { name: /Objetivo estratégico/i }).first();
      await searchableSelect(page, objCombo, /Obj 80%/i, 'Obj 80%');

      await fillDialogNumeric(page, dialog, /Porcentagem|Percentual|Objetivo \(%\)/i, '90');

      await dialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const kr = (await api.listGoals(company.id)).data.goals.find(
        (g) => g.name === 'KR Alcancar 80%'
      )!;
      assert.ok(kr, 'Expected KR Alcancar 80% to be created via UI');
      assert.equal(kr.goalType, 'target_percent');
      assert.equal(kr.targetPercent, 90);

      const a1 = (
        await api.createActionPlan(company.id, {
          title: 'Modulo A',
          goalId: kr.id,
          status: 'in_progress',
          completionPercent: 40,
        })
      ).data;
      const a2 = (
        await api.createActionPlan(company.id, {
          title: 'Modulo B',
          goalId: kr.id,
          status: 'in_progress',
          completionPercent: 40,
        })
      ).data;

      await api.updateActionPlan(company.id, a1.id, { completionPercent: 80 });
      await api.updateActionPlan(company.id, a2.id, { completionPercent: 80 });

      let goals = (await api.listGoals(company.id)).data.goals;
      let found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.currentValue, 80);
      assert.equal(found.linkedActionsSummary?.progressPercent, 89);

      await reloadAndReenterMetas(page, company.tradeName);
      await page.getByRole('button', { name: /Editar meta KR Alcancar 80%/i }).first().click();
      const editDialog = page.locator('[role="dialog"]').last();
      await editDialog.waitFor({ state: 'visible' });
      await fillDialogNumeric(page, editDialog, /Porcentagem|Percentual|Objetivo \(%\)/i, '80');
      const reasonInput = editDialog
        .locator('label', { hasText: /Motivo da revisão/i })
        .locator('..')
        .locator('input')
        .first();
      if ((await reasonInput.count()) > 0 && (await reasonInput.isVisible())) {
        await reasonInput.fill('Repactuacao para 80%');
      }
      await editDialog.getByRole('button', { name: /Salvar meta|Criar meta/i }).click();
      await editDialog.waitFor({ state: 'hidden' });

      await reloadAndReenterMetas(page, company.tradeName);
      const krCard = page
        .locator('div')
        .filter({ hasText: 'KR Alcancar 80%' })
        .filter({ hasText: /(?:^|\D)100%/ })
        .last();
      await krCard.waitFor({ state: 'visible' });

      goals = (await api.listGoals(company.id)).data.goals;
      found = goals.find((g) => g.id === kr.id)!;
      assert.equal(found.goalType, 'target_percent');
      assert.equal(found.targetPercent, 80);
      assert.equal(found.currentValue, 80);
      assert.equal(found.linkedActionsSummary?.progressPercent, 100);
      assert.equal(found.status, 'atingida');

      guard.assertNoRuntimeErrors('T1-A3-05');
    } finally {
      await context.close();
    }
  });

  test('T1-A3-06: Legacy Goal Type target_range (Faixa Ideal)', async () => {
    const company = await createTestCompany(true, 'Empresa TargetRange');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Faixa', perspective: 'financeira' })
    ).data;

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Margem Ideal',
        objectiveId: obj.id,
        goalType: 'target_range',
        direction: 'target_range',
        progressSource: 'metric',
        initialValue: 10,
        currentValue: 22,
        targetValue: 20,
        rangeMin: 15,
        rangeMax: 25,
      })
    ).data;

    assert.equal(kr.goalType, 'target_range');
    assert.equal(kr.status, 'atingida');
    let bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 100);

    await api.updateGoal(company.id, kr.id, { currentValue: 10 });
    bsc = (await api.getBsc(company.id)).data;
    assert.ok((bsc.objectives.find((o) => o.id === obj.id)?.progressPercent ?? 100) < 100);
  });

  // =========================================================================
  // Area A4: Bottom-Up Cascade Propagation & Persistence
  // =========================================================================

  test('T1-A4-01: Task Completion Updates Activity Goal & Parent Objective', async () => {
    const company = await createTestCompany(true, 'Empresa Cascade Done');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Cascata 1', perspective: 'processos' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Cascata 1',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, { title: 'Tarefa 1', goalId: kr.id, status: 'todo', completionPercent: 0 })
    ).data;
    await api.createActionPlan(company.id, { title: 'Tarefa 2', goalId: kr.id, status: 'todo', completionPercent: 0 });

    await api.updateActionPlan(company.id, a1.id, { status: 'done' });

    const goals = (await api.listGoals(company.id)).data.goals;
    const updatedKr = goals.find((g) => g.id === kr.id)!;
    assert.equal(updatedKr.currentValue, 50);
    assert.equal(updatedKr.status, 'atencao');

    const bsc = (await api.getBsc(company.id)).data;
    const updatedObj = bsc.objectives.find((o) => o.id === obj.id)!;
    assert.equal(updatedObj.progressPercent, 50);
    assert.equal(updatedObj.status, 'em_andamento');
  });

  test('T1-A4-02: Partial completionPercent Update Recalculates Cascade', async () => {
    const company = await createTestCompany(true, 'Empresa Partial Pct');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Parcial', perspective: 'clientes' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Parcial',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, { title: 'P1', goalId: kr.id, status: 'in_progress', completionPercent: 30 })
    ).data;
    await api.createActionPlan(company.id, { title: 'P2', goalId: kr.id, status: 'in_progress', completionPercent: 70 });

    await api.updateActionPlan(company.id, a1.id, { completionPercent: 90 });

    const updatedKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(updatedKr.currentValue, 80);
    assert.equal(updatedKr.status, 'no_prazo');

    const updatedObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(updatedObj.progressPercent, 80);
  });

  test('T1-A4-03: Multi-Goal Consolidation in Parent Objective', async () => {
    const company = await createTestCompany(true, 'Empresa MultiGoal');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Consolidado', perspective: 'financeira' })
    ).data;

    await api.createGoal(company.id, {
      name: 'KR Metrico 100',
      objectiveId: obj.id,
      goalType: 'increase',
      direction: 'higher_better',
      progressSource: 'metric',
      initialValue: 0,
      currentValue: 100,
      targetValue: 100,
    });
    const kr2 = (
      await api.createGoal(company.id, {
        name: 'KR Atividades 50',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao 50%',
      goalId: kr2.id,
      status: 'in_progress',
      completionPercent: 50,
    });

    const bsc = (await api.getBsc(company.id)).data;
    const updatedObj = bsc.objectives.find((o) => o.id === obj.id)!;
    assert.equal(updatedObj.progressPercent, 75);
    assert.equal(updatedObj.status, 'em_andamento');
  });

  test('T1-A4-04: Persistence Across Browser Hard Reload & Re-login', async () => {
    const company = await createTestCompany(true, 'Empresa Reload Persist');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Persistente', perspective: 'processos' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR 80 Persistente',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao 1 Persist',
      goalId: kr.id,
      status: 'done',
      completionPercent: 100,
    });
    await api.createActionPlan(company.id, {
      title: 'Acao 2 Persist',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 40,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('KR 80 Persistente').first().waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);

      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('KR 80 Persistente').first().waitFor({ state: 'visible' });

      await logoutViaUi(page);
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Identidade & Objetivos/i);
      await page.getByText('Obj Persistente').first().waitFor({ state: 'visible' });

      const goals = (await api.listGoals(company.id)).data.goals;
      const persistedKr = goals.find((g) => g.id === kr.id)!;
      assert.equal(persistedKr.goalType, 'target_percent');
      assert.equal(persistedKr.targetPercent, 80);
      assert.equal(persistedKr.currentValue, 70);
      assert.equal(persistedKr.linkedActionsSummary?.progressPercent, 88);

      guard.assertNoRuntimeErrors('T1-A4-04');
    } finally {
      await context.close();
    }
  });

  test('T1-A4-05: Bottom-Up Cascade Triggered by POST /entries/batch & PUT /indicators/:id', async () => {
    const company = await createTestCompany(true, 'Empresa EntriesCascade');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Indicador', perspective: 'financeira' })
    ).data;
    const ind = (
      await api.createIndicator(company.id, {
        name: 'Receita Mensal',
        code: `REC_${seq}`,
        unit: 'currency',
        direction: 'higher_better',
        targetValue: 100,
        objectiveId: obj.id,
      })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Receita 100',
        objectiveId: obj.id,
        indicatorId: ind.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 0,
        currentValue: null,
        targetValue: 100,
      })
    ).data;

    await api.upsertEntriesBatch(company.id, [
      { indicatorId: ind.id, year: 2026, month: 6, value: 80 },
    ]);

    let bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 80);

    await api.updateIndicator(company.id, ind.id, { targetValue: 160 });

    const goalsAfter = (await api.listGoals(company.id)).data.goals;
    const krAfter = goalsAfter.find((g) => g.id === kr.id);
    assert.equal(krAfter?.targetValue, 160, 'Expected PUT /indicators/:id to sync linked metric goal targetValue');
    assert.equal(krAfter?.currentValue, 80);

    bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);
  });

  test('T1-A4-06: Cascade Triggered by POST /bsc/objectives (createGoal + createActionTitle) & DELETE', async () => {
    const company = await createTestCompany(true, 'Empresa ObjInline');

    const ind = (
      await api.createIndicator(company.id, {
        name: 'Indicador Inline Obj',
        code: `IND_INL_${seq}`,
        unit: 'percent',
        direction: 'higher_better',
        targetValue: 100,
      })
    ).data;
    await api.upsertEntriesBatch(company.id, [
      { indicatorId: ind.id, year: 2026, month: 6, value: 60 },
    ]);

    const obj1 = (
      await api.createObjective(company.id, {
        name: 'Obj Criado Completo',
        perspective: 'processos',
        status: 'nao_iniciado',
        startDate: '2026-01-01',
        createGoal: {
          name: 'KR Inline',
          indicatorId: ind.id,
          initialValue: 0,
          targetValue: 100,
          direction: 'higher_better',
          trackingMode: 'snapshot',
          progressSource: 'metric',
        },
        createActionTitle: 'Acao Inline',
      })
    ).data;

    assert.equal(obj1.progressPercent, 60);
    assert.equal(obj1.status, 'em_andamento');

    const goals = (await api.listGoals(company.id)).data.goals;
    const createdGoal = goals.find((g) => g.objectiveId === obj1.id);
    assert.ok(createdGoal);
    assert.equal(createdGoal.currentValue, 60);
    assert.equal(createdGoal.objectiveId, obj1.id);

    const actions = (await api.listActionPlans(company.id)).data;
    const createdAction = actions.find((a) => a.objectiveId === obj1.id);
    assert.ok(createdAction);
    assert.equal(createdAction.goalId, createdGoal.id);
    assert.equal(createdAction.objectiveId, obj1.id);

    const obj2 = (
      await api.createObjective(company.id, {
        name: 'Obj Removivel',
        perspective: 'clientes',
        status: 'em_andamento',
        createGoal: {
          name: 'KR Removivel',
          progressSource: 'activities',
          goalType: 'target_percent',
          targetPercent: 100,
        },
        createActionTitle: 'Acao Removivel',
      })
    ).data;

    const actions2 = (await api.listActionPlans(company.id)).data;
    const remAction = actions2.find((a) => a.objectiveId === obj2.id);
    assert.ok(remAction);
    await api.updateActionPlan(company.id, remAction.id, { status: 'done', completionPercent: 100 });

    const bscBeforeDel = (await api.getBsc(company.id)).data;
    const obj2Before = bscBeforeDel.objectives.find((o) => o.id === obj2.id);
    assert.equal(obj2Before?.progressPercent, 100);
    assert.equal(obj2Before?.status, 'concluido');

    const delRes = await api.deleteObjective(company.id, obj2.id);
    assert.equal(delRes.status, 200);

    const recompRes = await api.recomputeOkrCascade(company.id);
    assert.equal(recompRes.status, 200);

    const bscAfter = (await api.getBsc(company.id)).data;
    assert.equal(bscAfter.objectives.some((o) => o.id === obj2.id), false);
    const obj1After = bscAfter.objectives.find((o) => o.id === obj1.id);
    assert.ok(obj1After);
    assert.equal(obj1After.progressPercent, 60);
    assert.equal(obj1After.status, 'em_andamento');
  });

  // =========================================================================
  // Area A5: Numeric Indicator Protection vs Linked Task Contribution
  // =========================================================================

  test('T1-A5-01: Linked Task Done Does NOT Overwrite Metric Goal currentValue', async () => {
    const company = await createTestCompany(true, 'Empresa Protecao Num');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Protegido', perspective: 'financeira' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Faturamento Protegido',
        objectiveId: obj.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        initialValue: 1000,
        currentValue: 1200,
        targetValue: 2000,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Campanha A1',
        goalId: kr.id,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;
    await api.updateActionPlan(company.id, a1.id, { status: 'done', completionPercent: 100 });
    await api.createActionPlan(company.id, {
      title: 'Campanha A2',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 50,
    });

    const goals = (await api.listGoals(company.id)).data.goals;
    const updated = goals.find((g) => g.id === kr.id)!;
    assert.equal(updated.currentValue, 1200);
    assert.equal(updated.linkedActionsSummary?.total, 2);
    assert.equal(updated.linkedActionsSummary?.done, 1);
    assert.equal(updated.linkedActionsSummary?.avgPercent, 75);

    const bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 20);
  });

  test('T1-A5-02: Linked Task Contribution Visible in Goals Drawer for Numeric Goals', async () => {
    const company = await createTestCompany(true, 'Empresa Drawer Num');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Drawer', perspective: 'processos' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Reduzir Erros Drawer',
        objectiveId: obj.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        initialValue: 20,
        currentValue: 15,
        targetValue: 10,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'Automacao QA',
      goalId: kr.id,
      status: 'done',
      completionPercent: 100,
    });
    await api.createActionPlan(company.id, {
      title: 'Checklist Revisao',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 40,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /KR Reduzir Erros Drawer/i }).first().click();
      const drawer = page.locator('[role="dialog"][aria-label*="Evolução e histórico"]').last();
      await drawer.waitFor({ state: 'visible' });

      await drawer.getByText(/Contribuição das Tarefas|Tarefas vinculadas/i).first().waitFor({ state: 'visible' });
      await drawer.getByText('Automacao QA').first().waitFor({ state: 'visible' });
      await drawer.getByText('Checklist Revisao').first().waitFor({ state: 'visible' });
      await drawer.getByText(/70%/).first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A5-02');
    } finally {
      await context.close();
    }
  });

  test('T1-A5-03: POST /entries/batch Does NOT Overwrite Activity Goal currentValue', async () => {
    const company = await createTestCompany(true, 'Empresa Batch Protecao');
    const ind = (
      await api.createIndicator(company.id, {
        name: 'Indicador Isolado',
        code: `IND_ISO_${seq}`,
        unit: 'decimal',
        targetValue: 100,
      })
    ).data;

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Atividades Com Ind',
        indicatorId: ind.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'Execucao 60',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 60,
    });

    await api.upsertEntriesBatch(company.id, [
      { indicatorId: ind.id, year: 2026, month: 5, value: 999 },
    ]);

    const goals = (await api.listGoals(company.id)).data.goals;
    const found = goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, 60);
  });

  test('T1-A5-04: PUT /goals/:id/progress vs recomputeOkrCascadeForCompany Protection on Numeric Goal', async () => {
    const company = await createTestCompany(true, 'Empresa Monthly Progress');
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Snapshot Protegido',
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 0,
        currentValue: 0,
        targetValue: 500,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'Acao 100%',
      goalId: kr.id,
      status: 'done',
      completionPercent: 100,
    });

    await api.updateGoalProgress(company.id, kr.id, { year: 2026, month: 7, value: 250 });
    await api.recomputeOkrCascade(company.id);

    const found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, 250);
    assert.equal(found.linkedActionsSummary?.avgPercent, 100);
  });

  test('T1-A5-05: GET /goals Exposes Consistent linkedActionsSummary for Both Metric & Activity Goals', async () => {
    const company = await createTestCompany(true, 'Empresa Summary Consistency');
    const gNum = (
      await api.createGoal(company.id, {
        name: 'KR Numerico Summary',
        goalType: 'increase',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: 30,
        targetValue: 100,
      })
    ).data;
    const gAct = (
      await api.createGoal(company.id, {
        name: 'KR Atividade Summary',
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;

    await api.createActionPlan(company.id, { title: 'Num T1', goalId: gNum.id, status: 'done', completionPercent: 100 });
    await api.createActionPlan(company.id, { title: 'Num T2', goalId: gNum.id, status: 'todo', completionPercent: 0 });
    await api.createActionPlan(company.id, { title: 'Act T1', goalId: gAct.id, status: 'in_progress', completionPercent: 80 });
    await api.createActionPlan(company.id, { title: 'Act T2', goalId: gAct.id, status: 'in_progress', completionPercent: 80 });

    const goals = (await api.listGoals(company.id)).data.goals;
    const numSummary = goals.find((g) => g.id === gNum.id)!;
    const actSummary = goals.find((g) => g.id === gAct.id)!;

    assert.equal(numSummary.currentValue, 30);
    assert.equal(numSummary.linkedActionsSummary?.total, 2);
    assert.equal(numSummary.linkedActionsSummary?.done, 1);
    assert.equal(numSummary.linkedActionsSummary?.avgPercent, 50);

    assert.equal(actSummary.linkedActionsSummary?.total, 2);
    assert.equal(actSummary.linkedActionsSummary?.done, 0);
    assert.equal(actSummary.linkedActionsSummary?.avgPercent, 80);
    assert.equal(actSummary.linkedActionsSummary?.progressPercent, 100);
    assert.equal(actSummary.status, 'atingida');
  });

  // =========================================================================
  // Area A6: Parent Link Modal (ParentItemDetailModal) & Tab Navigation
  // =========================================================================

  test('T1-A6-01: Clicking Parent Objective Link in Goals Opens ParentItemDetailModal', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Obj');
    const obj = (
      await api.createObjective(company.id, { name: 'Aumentar Margem EBITDA', perspective: 'financeira' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Margem 25%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, { title: 'Renegociar fornecedores', goalId: kr.id, status: 'done', completionPercent: 100 });
    await api.createActionPlan(company.id, { title: 'Otimizar frete', goalId: kr.id, status: 'todo', completionPercent: 0 });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      const parentLink = page.getByRole('button', { name: /Aumentar Margem EBITDA/i }).first();
      await parentLink.waitFor({ state: 'visible' });
      await parentLink.click();

      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('Aumentar Margem EBITDA').first().waitFor({ state: 'visible' });
      await modal.getByText(/KR Margem 25%/i).first().waitFor({ state: 'visible' });
      await modal.getByText(/50%/).first().waitFor({ state: 'visible' });
      assert.match(page.url(), /\/metas/);

      guard.assertNoRuntimeErrors('T1-A6-01');
    } finally {
      await context.close();
    }
  });

  test('T1-A6-02: Navigating from ParentItemDetailModal (Goal -> Objective Tab)', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Nav Obj');
    const obj = (
      await api.createObjective(company.id, { name: 'Objetivo Navegavel', perspective: 'clientes' })
    ).data;
    await api.createGoal(company.id, {
      name: 'KR Navegavel',
      objectiveId: obj.id,
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 100,
      targetValue: 100,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Objetivo Navegavel/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });

      await modal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await modal.waitFor({ state: 'hidden' });

      assert.match(page.url(), /\/(estrategia|bsc)/);
      await page.getByText('Objetivo Navegavel').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A6-02');
    } finally {
      await context.close();
    }
  });

  test('T1-A6-03: Clicking Parent Goal Link in Action Plans Opens ParentItemDetailModal', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Goal');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Pai A603', perspective: 'processos' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Pai A603',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao Filha A603',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 40,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /KR Pai A603/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('KR Pai A603').first().waitFor({ state: 'visible' });
      await modal.getByText('Acao Filha A603').first().waitFor({ state: 'visible' });
      await modal.getByText(/40%/).first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A6-03');
    } finally {
      await context.close();
    }
  });

  test('T1-A6-04: Clicking Parent Objective Link in Action Plans Opens ParentItemDetailModal', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Obj Action');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Pai Direto A604', perspective: 'aprendizado' })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao Direta A604',
      objectiveId: obj.id,
      goalId: null,
      status: 'in_progress',
      completionPercent: 60,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /Obj Pai Direto A604/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('Obj Pai Direto A604').first().waitFor({ state: 'visible' });
      await modal.getByText('Acao Direta A604').first().waitFor({ state: 'visible' });

      await modal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await modal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/(estrategia|bsc)/);

      guard.assertNoRuntimeErrors('T1-A6-04');
    } finally {
      await context.close();
    }
  });

  test('T1-A6-05: Navigating from ParentItemDetailModal (Action -> Goals Tab) & Modal Close', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Close');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj A605', perspective: 'financeira' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR A605',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, { title: 'Acao A605', goalId: kr.id });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      // Open and close without navigating
      await page.getByRole('button', { name: /KR A605/i }).first().click();
      let modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.locator('button[aria-label="Fechar janela"]').click();
      await modal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/planos-de-acao/);

      // Reopen and navigate to Goals tab
      await page.getByRole('button', { name: /KR A605/i }).first().click();
      modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Metas|Abrir.*Metas/i }).click();
      await modal.waitFor({ state: 'hidden' });

      assert.match(page.url(), /\/metas/);
      await page.getByText('KR A605').first().waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T1-A6-05');
    } finally {
      await context.close();
    }
  });
});
