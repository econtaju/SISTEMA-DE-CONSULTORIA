import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient } from './helpers/api.ts';
import {
  createCompanyViaUi,
  launchBrowser,
  loginFromCurrentScreen,
  loginViaUi,
  logoutViaUi,
  navigateSidebar,
  openManagedPage,
  selectCompanyInTopbar,
  setupAdminViaUi,
  type BrowserLike,
} from './helpers/browser.ts';
import { startIsolatedServer, type IsolatedServerHandle } from './helpers/server.ts';

const ADMIN = {
  name: 'Consultor Master E2E',
  title: 'Sócio Consultor',
  email: 'consultor.t4@bph.local',
  password: 'Password123!',
  recoveryPhrase: 'recuperacao e2e tier4',
};

describe('Tier 4 — Real-World End-to-End Scenarios (6 Scenarios: T4-01 .. T4-06)', () => {
  let server: IsolatedServerHandle;
  let browser: BrowserLike;
  let api: ApiClient;
  let seq = 0;

  const uniqueName = (prefix: string) => `${prefix} #${++seq}`;

  before(async () => {
    server = await startIsolatedServer({ runId: `t4_${process.pid}_${Date.now()}` });
    browser = await launchBrowser();
    api = new ApiClient(server.baseUrl);
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  async function ensureAdminViaApi() {
    if (!api.token) {
      const st = await api.getAuthStatus();
      if (!st.data.initialized) {
        assert.equal((await api.setupAdmin(ADMIN)).status, 201);
      } else {
        assert.equal((await api.login(ADMIN.email, ADMIN.password)).status, 200);
      }
    }
  }

  test('T4-01: Full BSC Consulting Company Setup & Cascade Lifecycle (usarBsc=true)', async () => {
    const status0 = await api.getAuthStatus();
    assert.equal(status0.data.initialized, false);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      // 1. Fresh admin setup via UI
      await setupAdminViaUi(page, server.baseUrl, ADMIN);
      assert.equal((await api.login(ADMIN.email, ADMIN.password)).status, 200);

      // 2. Create Company "Grupo Horizonte Ltda" (usarBsc=true) via UI
      const companyName = uniqueName('Grupo Horizonte');
      await createCompanyViaUi(page, {
        tradeName: companyName,
        legalName: `${companyName} Ltda`,
        usarBsc: true,
        segment: 'Indústria',
      });

      const company = (await api.listCompanies()).data.find((c) => c.tradeName === companyName)!;
      assert.ok(company);
      assert.equal(company.usarBsc, true);

      const indFat = (
        await api.createIndicator(company.id, {
          name: 'Faturamento Bruto',
          code: 'FAT_BRUTO_T4',
          unit: 'currency',
          direction: 'higher_better',
          targetValue: 200000,
        })
      ).data;
      const indCost = (
        await api.createIndicator(company.id, {
          name: 'Custo Operacional',
          code: 'CUSTO_OP_T4',
          unit: 'currency',
          direction: 'lower_better',
          targetValue: 30000,
        })
      ).data;

      // 3. Objectives O1 & O2
      const o1 = (
        await api.createObjective(company.id, {
          name: 'Dobrar Margem Horizonte',
          perspective: 'financeira',
        })
      ).data;
      const o2 = (
        await api.createObjective(company.id, {
          name: 'Implantar ERP Horizonte',
          perspective: 'processos',
        })
      ).data;

      // 4. Four Goal Types across O1 and O2
      await api.createGoal(company.id, {
        name: 'Aumentar Faturamento',
        objectiveId: o1.id,
        indicatorId: indFat.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 100000,
        currentValue: 100000,
        targetValue: 200000,
      });
      await api.createGoal(company.id, {
        name: 'Reduzir Custo Operacional',
        objectiveId: o1.id,
        indicatorId: indCost.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 50000,
        currentValue: 50000,
        targetValue: 30000,
      });
      const g3 = (
        await api.createGoal(company.id, {
          name: 'Treinamento 80% Equipe',
          objectiveId: o2.id,
          goalType: 'target_percent',
          progressSource: 'activities',
          targetPercent: 80,
          targetValue: 80,
        })
      ).data;
      const g4 = (
        await api.createGoal(company.id, {
          name: 'Marco Go-Live ERP',
          objectiveId: o2.id,
          goalType: 'task_indicator',
          progressSource: 'activities',
          targetValue: 100,
        })
      ).data;

      // 5. Linked 5W2H Tasks
      const tRollout = (
        await api.createActionPlan(company.id, {
          title: 'Rollout Treinamento ERP',
          goalId: g3.id,
          status: 'in_progress',
          completionPercent: 20,
        })
      ).data;
      const tGoLive = (
        await api.createActionPlan(company.id, {
          title: 'Go-Live Producao ERP',
          goalId: g4.id,
          status: 'todo',
          completionPercent: 0,
        })
      ).data;
      await api.updateGoal(company.id, g4.id, {
        goalType: 'task_indicator',
        targetActionId: tGoLive.id,
      });

      // 6. Post numeric entries & update tasks
      await api.upsertEntriesBatch(company.id, [
        { indicatorId: indFat.id, year: 2026, month: 10, value: 150000 }, // 50%
        { indicatorId: indCost.id, year: 2026, month: 10, value: 30000 }, // 100%
      ]);
      await api.updateActionPlan(company.id, tRollout.id, { completionPercent: 80 }); // g3 = 100%
      await api.updateActionPlan(company.id, tGoLive.id, { status: 'done', completionPercent: 100 }); // g4 = 100%

      // Verify exact math: O1 = (50 + 100)/2 = 75%, O2 = (100 + 100)/2 = 100%
      let bsc = (await api.getBsc(company.id)).data;
      assert.equal(bsc.objectives.find((o) => o.id === o1.id)?.progressPercent, 75);
      assert.equal(bsc.objectives.find((o) => o.id === o2.id)?.progressPercent, 100);

      // 7. Navigate UI, inspect ParentItemDetailModal & jump to Objectives tab
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByRole('button', { name: /Treinamento 80% Equipe/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Metas|Abrir.*Metas/i }).click();
      await modal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/metas/);

      await page.getByRole('button', { name: /Implantar ERP Horizonte/i }).first().click();
      const objModal = page.locator('[role="dialog"]').last();
      await objModal.waitFor({ state: 'visible' });
      await objModal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await objModal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/(estrategia|bsc)/);

      // 8. Check Mapa BSC & Relatórios + Reload + Server Restart + Re-login
      await navigateSidebar(page, /Mapa BSC|Mapa de Cascata OKR/i);
      await page.getByText('Dobrar Margem Horizonte').first().waitFor({ state: 'visible' });
      await navigateSidebar(page, /^Relatórios$/i);
      await page.getByText('Treinamento 80% Equipe').first().waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await logoutViaUi(page);
      await server.restart();
      api = new ApiClient(server.baseUrl);
      assert.equal((await api.login(ADMIN.email, ADMIN.password)).status, 200);
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Identidade & Objetivos/i);
      await page.getByText('Dobrar Margem Horizonte').first().waitFor({ state: 'visible' });

      bsc = (await api.getBsc(company.id)).data;
      assert.equal(bsc.objectives.find((o) => o.id === o1.id)?.progressPercent, 75);
      assert.equal(bsc.objectives.find((o) => o.id === o2.id)?.progressPercent, 100);

      guard.assertNoRuntimeErrors('T4-01');
    } finally {
      await context.close();
    }
  });

  test('T4-02: Non-BSC Sequential Flow & Legacy/Orphan Data Preservation (usarBsc=false)', async () => {
    await ensureAdminViaApi();
    const companyName = uniqueName('Empresa Simples R1');
    const company = (
      await api.createCompany({
        tradeName: companyName,
        legalName: `${companyName} Ltda`,
        usarBsc: false,
      })
    ).data;

    // Legacy unlinked Goal (goalType: null), target_range Goal, unlinked Task
    const gUnlinked = (
      await api.createGoal(company.id, {
        name: 'Meta Legada T402',
        objectiveId: null,
        initialValue: 0,
        currentValue: 40,
        targetValue: 100,
      })
    ).data;
    const gRange = (
      await api.createGoal(company.id, {
        name: 'Meta Faixa T402',
        objectiveId: null,
        goalType: 'target_range',
        direction: 'target_range',
        initialValue: 0,
        currentValue: 20,
        targetValue: 20,
        rangeMin: 15,
        rangeMax: 25,
      })
    ).data;
    const aUnlinked = (
      await api.createActionPlan(company.id, {
        title: 'Tarefa Solta T402',
        objectiveId: null,
        goalId: null,
      })
    ).data;

    // Objective with direct orphan Action (no KRs yet) -> D2
    const objSimple = (
      await api.createObjective(company.id, {
        name: 'Objetivo Simples T402',
        perspective: 'processos',
        status: 'nao_iniciado',
      })
    ).data;
    const aOrphan = (
      await api.createActionPlan(company.id, {
        title: 'Acao Direta T402',
        objectiveId: objSimple.id,
        goalId: null,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;
    await api.updateActionPlan(company.id, aOrphan.id, { status: 'done', completionPercent: 100 });
    let objState = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === objSimple.id)!;
    assert.equal(objState.progressPercent, 100);
    assert.equal(objState.status, 'concluido');

    // Add a KR under Objective -> transitions to KR-based consolidation (50%)
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Simples T402',
        objectiveId: objSimple.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao KR T402',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 50,
    });
    objState = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === objSimple.id)!;
    assert.equal(objState.progressPercent, 50);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);

      const nav = page.locator('nav[aria-label="Menu principal"]');
      assert.equal(
        await nav.getByRole('button', { name: /Cascata OKR & BSC|1 · BSC|Mapa BSC/i }).count(),
        0
      );
      assert.ok(
        (await nav.getByRole('button', { name: /Cascata OKR & Estratégia|1 · Obj/i }).count()) > 0
      );
      await navigateSidebar(page, /Identidade & Objetivos/i);
      assert.match(page.url(), /\/estrategia/);
      await page.getByText('Objetivo Simples T402').first().waitFor({ state: 'visible' });

      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('Meta Legada T402').first().waitFor({ state: 'visible' });
      await page.getByText('Meta Faixa T402').first().waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Tarefa Solta T402').first().waitFor({ state: 'visible' });

      const goals = (await api.listGoals(company.id)).data.goals;
      assert.ok(goals.some((g) => g.id === gUnlinked.id && g.currentValue === 40));
      assert.ok(goals.some((g) => g.id === gRange.id && g.status === 'atingida'));
      assert.ok((await api.listActionPlans(company.id)).data.some((a) => a.id === aUnlinked.id));

      guard.assertNoRuntimeErrors('T4-02');
    } finally {
      await context.close();
    }
  });

  test('T4-03: Numeric Indicator Protection Under Concurrent Task Execution', async () => {
    await ensureAdminViaApi();
    const companyName = uniqueName('Empresa Protecao T403');
    const company = (await api.createCompany({ tradeName: companyName, legalName: `${companyName} Ltda` })).data;
    const obj = (await api.createObjective(company.id, { name: 'Obj Protecao T403' })).data;

    const indRec = (
      await api.createIndicator(company.id, {
        name: 'Reclamacoes',
        code: `REC_T403_${seq}`,
        unit: 'decimal',
        direction: 'lower_better',
        targetValue: 10,
      })
    ).data;
    const indTicket = (
      await api.createIndicator(company.id, {
        name: 'Ticket Medio',
        code: `TM_T403_${seq}`,
        unit: 'currency',
        direction: 'higher_better',
        targetValue: 150,
      })
    ).data;

    const gRec = (
      await api.createGoal(company.id, {
        name: 'Reduzir Reclamacoes',
        objectiveId: obj.id,
        indicatorId: indRec.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 40,
        currentValue: 40,
        targetValue: 10,
      })
    ).data;
    const gTicket = (
      await api.createGoal(company.id, {
        name: 'Elevar Ticket Medio',
        objectiveId: obj.id,
        indicatorId: indTicket.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 100,
        currentValue: null,
        targetValue: 150,
      })
    ).data;

    for (const gId of [gRec.id, gTicket.id]) {
      for (let i = 1; i <= 3; i++) {
        await api.createActionPlan(company.id, {
          title: `Acao ${gId}-${i}`,
          goalId: gId,
          status: 'done',
          completionPercent: 100,
        });
      }
    }

    // Even with 3/3 tasks done (100%), metric goals must NOT be overwritten
    let goals = (await api.listGoals(company.id)).data.goals;
    assert.equal(goals.find((g) => g.id === gRec.id)?.currentValue, 40);
    assert.equal(goals.find((g) => g.id === gTicket.id)?.currentValue, null);
    assert.equal(goals.find((g) => g.id === gTicket.id)?.linkedActionsSummary?.done, 3);
    assert.equal(goals.find((g) => g.id === gTicket.id)?.linkedActionsSummary?.avgPercent, 100);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Elevar Ticket Medio/i }).first().click();
      const drawer = page.locator('[role="dialog"][aria-label*="Evolução e histórico"]').last();
      await drawer.waitFor({ state: 'visible' });
      await drawer.getByText(/100%/).first().waitFor({ state: 'visible' });
      await drawer.locator('button[aria-label="Fechar janela"], button[aria-label="Fechar painel da meta"]').first().click();

      // Post numeric monthly entries
      await api.upsertEntriesBatch(company.id, [
        { indicatorId: indRec.id, year: 2026, month: 11, value: 25 },
        { indicatorId: indTicket.id, year: 2026, month: 11, value: 125 },
      ]);

      goals = (await api.listGoals(company.id)).data.goals;
      assert.equal(goals.find((g) => g.id === gRec.id)?.currentValue, 25);
      assert.equal(goals.find((g) => g.id === gTicket.id)?.currentValue, 125);
      assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await logoutViaUi(page);
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Metas|Key Results/i);

      const ticketCard = page
        .locator('div')
        .filter({ hasText: 'Elevar Ticket Medio' })
        .filter({ hasText: /(?:^|\D)50%/ })
        .last();
      await ticketCard.waitFor({ state: 'visible' });

      const recCard = page
        .locator('div')
        .filter({ hasText: 'Reduzir Reclamacoes' })
        .filter({ hasText: /(?:^|\D)50%/ })
        .last();
      await recCard.waitFor({ state: 'visible' });

      await page.getByRole('button', { name: /Elevar Ticket Medio/i }).first().click();
      const drawerAfter = page.locator('[role="dialog"][aria-label*="Evolução e histórico"]').last();
      await drawerAfter.waitFor({ state: 'visible' });
      await drawerAfter.getByText(/100%/).first().waitFor({ state: 'visible' });
      await drawerAfter
        .locator('button[aria-label="Fechar janela"], button[aria-label="Fechar painel da meta"]')
        .first()
        .click();

      const persistedGoals = (await api.listGoals(company.id)).data.goals;
      assert.equal(persistedGoals.find((g) => g.id === gRec.id)?.currentValue, 25);
      assert.equal(persistedGoals.find((g) => g.id === gTicket.id)?.currentValue, 125);
      assert.equal(
        persistedGoals.find((g) => g.id === gTicket.id)?.linkedActionsSummary?.avgPercent,
        100
      );

      guard.assertNoRuntimeErrors('T4-03');
    } finally {
      await context.close();
    }
  });

  test('T4-04: Cross-Module Transformation (Raio-X / Simulações / Mapa Mental) + Reparenting & Deletion', async () => {
    await ensureAdminViaApi();
    const companyName = uniqueName('Empresa Transform T404');
    const company = (await api.createCompany({ tradeName: companyName, legalName: `${companyName} Ltda` })).data;

    // Raio-X apply
    const init = await api.getInitialAnalysis(company.id);
    assert.equal(
      (
        await api.applyInitialAnalysis(company.id, {
          input: init.data.input,
          year: 2026,
          month: 5,
          syncIndicatorsAndEntries: true,
          syncDiagnostics: true,
          syncMindMap: true,
          syncGoalsAndActions: true,
        })
      ).status,
      200
    );

    // Mind Map transform
    const mm = (await api.createMindMap(company.id, { name: 'Mapa T404' })).data;
    const mmTr = await api.transformMindMap(company.id, mm.id, {
      targetType: 'objective',
      perspective: 'financeira',
      items: [{ nodeId: 'root', title: 'Obj MindMap T404' }],
    });
    assert.ok([200, 201].includes(mmTr.status), `Expected 200 or 201, got ${mmTr.status}`);
    const objAId = mmTr.data.created[0].entityId;

    // Simulation transform-plan
    const sim = (await api.createSimulation(company.id, { name: 'Cenario T404' })).data;
    const simTr = await api.transformSimulationPlan(company.id, sim.id, {
      scenarioName: 'Cenario T404',
      objectives: [{ name: 'Obj Simulado T404', perspective: 'processos' }],
      goals: [{ name: 'Meta Simulada T404', initialValue: 0, targetValue: 100 }],
      actions: [{ title: 'Acao Simulada T404' }],
    });
    assert.equal(simTr.status, 201);
    assert.equal(simTr.data.createdObjectiveIds.length, 1);
    assert.equal(simTr.data.createdGoalIds.length, 1);
    assert.equal(simTr.data.createdActionIds.length, 1);

    // Second objective + reparenting + deletion
    const objB = (await api.createObjective(company.id, { name: 'Obj Destino T404' })).data;
    const objObsolete = (await api.createObjective(company.id, { name: 'Obj Obsoleto T404' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Movel T404',
        objectiveId: objAId,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    const act = (
      await api.createActionPlan(company.id, {
        title: 'Acao Movel T404',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    await api.updateGoal(company.id, kr.id, { objectiveId: objB.id });
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === objB.id)?.progressPercent, 100);
    assert.equal((await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)?.objectiveId, objB.id);

    // Unlink action -> KR and Obj B drop to 0%
    await api.updateActionPlan(company.id, act.id, { goalId: null, objectiveId: null });
    assert.equal((await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.currentValue, 0);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === objB.id)?.progressPercent, 0);

    // Relink action to KR (auto-resolves objectiveId -> objB.id) -> back to 100%
    const relinked = await api.updateActionPlan(company.id, act.id, { goalId: kr.id });
    assert.equal(relinked.data.objectiveId, objB.id);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === objB.id)?.progressPercent, 100);

    await api.deleteObjective(company.id, objObsolete.id);
    assert.equal((await api.getBsc(company.id)).data.objectives.some((o) => o.id === objObsolete.id), false);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /^Dashboard$/i);
      await page.getByRole('heading', { name: /Dashboard empresarial/i }).first().waitFor({ state: 'visible' });

      await navigateSidebar(page, /^Diagnóstico$/i);
      await page.getByRole('heading', { name: /^Diagnóstico$/i }).first().waitFor({ state: 'visible' });

      await navigateSidebar(page, /^Acompanhamentos$/i);
      await page.getByRole('heading', { name: /Acompanhamentos e Reuniões/i }).first().waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Identidade & Objetivos/i);
      await page.getByText('Obj Destino T404').first().waitFor({ state: 'visible' });
      await page.getByText('Obj Simulado T404').first().waitFor({ state: 'visible' });
      assert.equal(await page.getByText('Obj Obsoleto T404').count(), 0);

      const bscAfter = (await api.getBsc(company.id)).data.objectives;
      assert.equal(bscAfter.find((o) => o.id === objB.id)?.progressPercent, 100);
      assert.ok(bscAfter.some((o) => o.name === 'Obj Simulado T404'));
      assert.equal(bscAfter.some((o) => o.id === objObsolete.id), false);
      guard.assertNoRuntimeErrors('T4-04');
    } finally {
      await context.close();
    }
  });

  test('T4-05: Multi-View Execution, Backward Transition, Parent Modal Drill-Down & Strategic Report', async () => {
    await ensureAdminViaApi();
    const companyName = uniqueName('Empresa MultiView T405');
    const company = (
      await api.createCompany({ tradeName: companyName, legalName: `${companyName} Ltda`, usarBsc: false })
    ).data;

    const obj = (await api.createObjective(company.id, { name: 'Obj T405' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR T405 60%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 60,
        targetValue: 60,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'A1 T405',
        goalId: kr.id,
        status: 'todo',
        completionPercent: 0,
        checklist: [
          { id: '1', text: 'Item 1', done: false },
          { id: '2', text: 'Item 2', done: false },
        ],
      })
    ).data;
    const a2 = (
      await api.createActionPlan(company.id, {
        title: 'A2 T405',
        goalId: kr.id,
        status: 'in_progress',
        completionPercent: 20,
      })
    ).data;

    // Move A1 to done -> avg = (100+20)/2 = 60% -> KR hits 100% atingida!
    await api.updateActionPlan(company.id, a1.id, { status: 'done', completionPercent: 100 });
    assert.equal((await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.status, 'atingida');

    // Backward transition without explicit completionPercent (D8) -> drops below 100%
    await api.updateActionPlan(company.id, a1.id, { status: 'in_progress' });
    const krAfterBack = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.notEqual(krAfterBack.status, 'atingida');

    // Restore A1 to done for report verification
    await api.updateActionPlan(company.id, a1.id, { status: 'done', completionPercent: 100 });
    assert.ok(a2.id > 0);

    const repRes = await api.createReport(company.id, {
      title: 'Relatorio Estrategico T405',
      includeObjectives: true,
      includeGoals: true,
      includeActions: true,
    });
    assert.equal(repRes.status, 201);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('tab', { name: /Tabela/i }).click();
      await page.getByText('A1 T405').first().waitFor({ state: 'visible' });
      await page.getByRole('button', { name: /KR T405 60%/i }).first().click();

      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Metas|Abrir.*Metas/i }).click();
      await modal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/metas/);

      await page.getByRole('button', { name: /Obj T405/i }).first().click();
      const objModal = page.locator('[role="dialog"]').last();
      await objModal.waitFor({ state: 'visible' });
      await objModal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await objModal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/estrategia/);

      const assertReportPersistedInUi = async () => {
        await navigateSidebar(page, /^Relatórios$/i);
        await page.getByText('Relatorio Estrategico T405').first().waitFor({ state: 'visible' });
        const goalsSec = page.locator('section').filter({ hasText: 'Acompanhamento de Metas' });
        const krRow = goalsSec
          .locator('tr, div')
          .filter({ hasText: 'KR T405 60%' })
          .filter({ hasText: /Avanço|%/i })
          .last();
        await krRow.waitFor({ state: 'visible' });
        await krRow.getByText(/\b100%/).first().waitFor({ state: 'visible' });
      };

      await assertReportPersistedInUi();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, companyName);
      await assertReportPersistedInUi();

      assert.equal(
        (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.status,
        'atingida'
      );
      assert.equal(
        (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent,
        100
      );
      guard.assertNoRuntimeErrors('T4-05');
    } finally {
      await context.close();
    }
  });

  test('T4-06: Multi-Company Isolation, Client Portal Audit & Graceful Error Recovery', async () => {
    await ensureAdminViaApi();
    const alphaName = uniqueName('Alpha Tenant');
    const betaName = uniqueName('Beta Tenant');
    const alpha = (await api.createCompany({ tradeName: alphaName, legalName: `${alphaName} Ltda` })).data;
    const beta = (await api.createCompany({ tradeName: betaName, legalName: `${betaName} Ltda` })).data;

    const objA = (await api.createObjective(alpha.id, { name: 'Obj Alpha' })).data;
    const objB = (await api.createObjective(beta.id, { name: 'Obj Beta Isolado' })).data;

    const gA = (
      await api.createGoal(alpha.id, {
        name: 'KR Alpha 80%',
        objectiveId: objA.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;
    await api.createActionPlan(alpha.id, {
      title: 'Acao Alpha 80',
      goalId: gA.id,
      status: 'in_progress',
      completionPercent: 80,
    });

    await api.createGoal(beta.id, {
      name: 'KR Beta Secreto',
      objectiveId: objB.id,
      goalType: 'increase',
      initialValue: 0,
      currentValue: 10,
      targetValue: 100,
    });

    // Invalid API payloads return 400 without 5xx or corrupting tenants
    assert.equal((await api.createGoal(alpha.id, { name: '', targetPercent: 120, targetValue: 100 })).status, 400);

    await api.saveAndPublishClientDashboard(alpha.id, [
      { id: 'alpha-goals', type: 'goals_vs_realized', order: 1, friendlyName: 'Metas Alpha', goalIds: [gA.id] },
    ]);

    const clientEmail = `cliente.alpha.${seq}@bph.local`;
    await api.createApprovedClientUser(alpha.id, {
      name: 'Cliente Alpha',
      email: clientEmail,
      password: 'ClientPass123!',
      companyName: alphaName,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      // Login as CLIENT on /portal
      await loginViaUi(page, server.baseUrl, clientEmail, 'ClientPass123!', { portal: true });
      const portalGoalsBlock = page.getByTestId('portal-goals-block');
      await portalGoalsBlock.waitFor({ state: 'visible' });
      const krAlphaCard = portalGoalsBlock
        .locator('div')
        .filter({ hasText: 'KR Alpha 80%' })
        .filter({ hasText: /Meta atingida/i })
        .filter({ hasText: /(?:^|\D)100%/ })
        .last();
      await krAlphaCard.waitFor({ state: 'visible' });
      assert.equal(await page.getByText('KR Beta Secreto').count(), 0);

      // Verify RBAC isolation on API
      const clientApi = new ApiClient(server.baseUrl);
      assert.equal((await clientApi.login(clientEmail, 'ClientPass123!')).status, 200);
      assert.equal((await clientApi.listGoals(beta.id)).status, 403);
      assert.equal((await clientApi.createGoal(alpha.id, { name: 'Hack', targetValue: 10 })).status, 403);

      await logoutViaUi(page);

      // Re-login as Consultant and verify Alpha & Beta intact
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, betaName);
      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('KR Beta Secreto').first().waitFor({ state: 'visible' });
      assert.equal(await page.getByText('KR Alpha 80%').count(), 0);

      guard.assertNoRuntimeErrors('T4-06');
    } finally {
      await context.close();
    }
  });
});
