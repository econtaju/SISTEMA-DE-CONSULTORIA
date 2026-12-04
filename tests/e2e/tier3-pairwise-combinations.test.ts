import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient } from './helpers/api.ts';
import {
  launchBrowser,
  loginFromCurrentScreen,
  loginViaUi,
  logoutViaUi,
  navigateSidebar,
  openManagedPage,
  searchableSelect,
  selectCompanyInTopbar,
  type BrowserLike,
} from './helpers/browser.ts';
import { startIsolatedServer, type IsolatedServerHandle } from './helpers/server.ts';

const ADMIN = {
  name: 'Consultor E2E Tier 3',
  title: 'Consultor Pairwise',
  email: 'consultor.t3@bph.local',
  password: 'Password123!',
  recoveryPhrase: 'recuperacao e2e tier3',
};

describe('Tier 3 — Cross-Feature Pairwise Combinations (10 Cases: T3-01 .. T3-10)', () => {
  let server: IsolatedServerHandle;
  let browser: BrowserLike;
  let api: ApiClient;
  let seq = 0;

  const uniqueName = (prefix: string) => `${prefix} #${++seq}`;

  before(async () => {
    server = await startIsolatedServer({ runId: `t3_${process.pid}_${Date.now()}` });
    browser = await launchBrowser();
    api = new ApiClient(server.baseUrl);
    const setupRes = await api.setupAdmin(ADMIN);
    assert.equal(setupRes.status, 201);
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  async function createTestCompany(usarBsc = true, label = 'Empresa T3') {
    const tradeName = uniqueName(label);
    const res = await api.createCompany({
      tradeName,
      legalName: `${tradeName} Ltda`,
      usarBsc,
      segment: 'Serviços',
    });
    assert.equal(res.status, 201);
    return res.data;
  }

  test('T3-01: Mixed Goal Types Under Same Objective (A3 x A4)', async () => {
    const company = await createTestCompany(true, 'Empresa MixedTypes');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj 4 Tipos Mistos', perspective: 'financeira' })
    ).data;

    const ind = (
      await api.createIndicator(company.id, {
        name: 'IND Mixed',
        code: `MIX_${seq}`,
        unit: 'decimal',
        targetValue: 100,
      })
    ).data;

    await api.createGoal(company.id, {
      name: 'G1 Increase 80',
      objectiveId: obj.id,
      indicatorId: ind.id,
      goalType: 'increase',
      direction: 'higher_better',
      progressSource: 'metric',
      trackingMode: 'snapshot',
      startDate: '2026-01-01',
      initialValue: 0,
      currentValue: 0,
      targetValue: 100,
    });
    await api.createGoal(company.id, {
      name: 'G2 Decrease 50',
      objectiveId: obj.id,
      goalType: 'decrease',
      direction: 'lower_better',
      progressSource: 'metric',
      initialValue: 20,
      currentValue: 15,
      targetValue: 10,
    });
    const g3 = (
      await api.createGoal(company.id, {
        name: 'G3 TargetPercent 80',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;
    const g3Task = (
      await api.createActionPlan(company.id, {
        title: 'Task G3',
        goalId: g3.id,
        status: 'in_progress',
        completionPercent: 20,
      })
    ).data;

    const g4 = (
      await api.createGoal(company.id, {
        name: 'G4 TaskCount 2',
        objectiveId: obj.id,
        goalType: 'task_indicator',
        progressSource: 'activities',
        targetTaskCount: 2,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Task G4 Done',
      goalId: g4.id,
      status: 'done',
      completionPercent: 100,
    });

    await api.updateActionPlan(company.id, g3Task.id, { completionPercent: 80 });
    await api.upsertEntriesBatch(company.id, [{ indicatorId: ind.id, year: 2026, month: 8, value: 80 }]);

    // Average: (80 + 50 + 100 + 50) / 4 = 70%
    const bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 70);
    assert.equal(bscObj.status, 'em_andamento');

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Identidade & Objetivos/i);
      const objRowBefore = page
        .locator('tr, div')
        .filter({ hasText: 'Obj 4 Tipos Mistos' })
        .filter({ hasText: /(?:^|\D)70%/ })
        .last();
      await objRowBefore.waitFor({ state: 'visible' });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Identidade & Objetivos/i);
      const objRowAfter = page
        .locator('tr, div')
        .filter({ hasText: 'Obj 4 Tipos Mistos' })
        .filter({ hasText: /(?:^|\D)70%/ })
        .last();
      await objRowAfter.waitFor({ state: 'visible' });

      guard.assertNoRuntimeErrors('T3-01');
    } finally {
      await context.close();
    }
  });

  test('T3-02: Concurrent Numeric Metric + Linked Task Updates (A4 x A5)', async () => {
    const company = await createTestCompany(true, 'Empresa Concurrent NumTask');
    const obj = (await api.createObjective(company.id, { name: 'Obj Concurrent' })).data;
    const ind = (
      await api.createIndicator(company.id, {
        name: 'IND Concurrent',
        code: `CONC_${seq}`,
        unit: 'decimal',
        targetValue: 100,
      })
    ).data;
    const gNum = (
      await api.createGoal(company.id, {
        name: 'KR Concurrent Num',
        objectiveId: obj.id,
        indicatorId: ind.id,
        goalType: 'increase',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 0,
        currentValue: 0,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Conc T1',
        goalId: gNum.id,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;
    const a2 = (
      await api.createActionPlan(company.id, {
        title: 'Conc T2',
        goalId: gNum.id,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;

    await api.updateActionPlan(company.id, a1.id, { status: 'done', completionPercent: 100 });
    await api.updateActionPlan(company.id, a2.id, { status: 'in_progress', completionPercent: 40 });
    await api.upsertEntriesBatch(company.id, [{ indicatorId: ind.id, year: 2026, month: 9, value: 65 }]);

    const foundGoal = (await api.listGoals(company.id)).data.goals.find((g) => g.id === gNum.id)!;
    assert.equal(foundGoal.currentValue, 65);
    assert.equal(foundGoal.linkedActionsSummary?.total, 2);
    assert.equal(foundGoal.linkedActionsSummary?.done, 1);
    assert.equal(foundGoal.linkedActionsSummary?.avgPercent, 70);

    const bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 65);
  });

  test('T3-03: Reparenting & Unlinking Cascade Re-propagation (A2 x A4)', async () => {
    const company = await createTestCompany(true, 'Empresa Reparenting');
    const o1 = (await api.createObjective(company.id, { name: 'Obj O1 Reparent' })).data;
    const o2 = (await api.createObjective(company.id, { name: 'Obj O2 Reparent' })).data;

    const g1 = (
      await api.createGoal(company.id, {
        name: 'KR G1 Reparent',
        objectiveId: o1.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    const g2 = (
      await api.createGoal(company.id, {
        name: 'KR G2 Reparent',
        objectiveId: o2.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Acao Movel',
        goalId: g1.id,
        objectiveId: o1.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    // Move A1 from G1 -> G2
    await api.updateActionPlan(company.id, a1.id, { goalId: g2.id, objectiveId: o2.id });

    let goals = (await api.listGoals(company.id)).data.goals;
    assert.equal(goals.find((g) => g.id === g1.id)?.currentValue, 0);
    assert.equal(goals.find((g) => g.id === g2.id)?.currentValue, 100);

    let objs = (await api.getBsc(company.id)).data.objectives;
    assert.equal(objs.find((o) => o.id === o1.id)?.progressPercent, 0);
    assert.equal(objs.find((o) => o.id === o2.id)?.progressPercent, 100);

    // Move G1 to O2 (O2 now has G1=0% and G2=100% -> 50%)
    await api.updateGoal(company.id, g1.id, { objectiveId: o2.id });
    objs = (await api.getBsc(company.id)).data.objectives;
    assert.equal(objs.find((o) => o.id === o1.id)?.progressPercent, 0);
    assert.equal(objs.find((o) => o.id === o2.id)?.progressPercent, 50);
  });

  test('T3-04: Action Plans View Modes (kanban, table, list, calendar, timeline) x Parent Links & Modal', async () => {
    const company = await createTestCompany(true, 'Empresa MultiView');
    const obj = (await api.createObjective(company.id, { name: 'Obj MultiView' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR MultiView',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao MultiView Ligada',
      goalId: kr.id,
      objectiveId: obj.id,
      startDate: '2026-12-01',
      dueDate: '2026-12-20',
    });
    await api.createActionPlan(company.id, {
      title: 'Acao MultiView Solta',
      goalId: null,
      objectiveId: null,
      startDate: '2026-12-02',
      dueDate: '2026-12-22',
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      const tablist = page.locator('[role="tablist"][aria-label="Modos de visualização dos planos de ação"]');
      for (const tabName of ['Kanban', 'Tabela', 'Lista', 'Calendário', 'Cronograma']) {
        await tablist.getByRole('tab', { name: new RegExp(tabName, 'i') }).click();
        await page.waitForTimeout(150);
        if (['Kanban', 'Tabela', 'Lista'].includes(tabName)) {
          await page.getByText('Acao MultiView Ligada').first().waitFor({ state: 'visible' });
          await page.getByRole('button', { name: /KR MultiView/i }).first().click();
          const modal = page.locator('[role="dialog"]').last();
          await modal.waitFor({ state: 'visible' });
          await modal.getByText('KR MultiView').first().waitFor({ state: 'visible' });
          await modal.locator('button[aria-label="Fechar janela"]').click();
          await modal.waitFor({ state: 'hidden' });
        }
      }

      guard.assertNoRuntimeErrors('T3-04');
    } finally {
      await context.close();
    }
  });

  test('T3-05: Cross-Tab Filtering + Contextual Creation Flow (A2 x A6)', async () => {
    const company = await createTestCompany(true, 'Empresa FilterCtx');
    const o1 = (await api.createObjective(company.id, { name: 'Obj Filtro 1' })).data;
    const o2 = (await api.createObjective(company.id, { name: 'Obj Filtro 2' })).data;

    const g1 = (
      await api.createGoal(company.id, {
        name: 'KR Filtro G1',
        objectiveId: o1.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    const g2 = (
      await api.createGoal(company.id, {
        name: 'KR Filtro G2',
        objectiveId: o2.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    await api.createActionPlan(company.id, { title: 'A1 do G1', goalId: g1.id });
    await api.createActionPlan(company.id, { title: 'A2 do G2', goalId: g2.id });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      const objFilter = page.getByRole('combobox', { name: /Objetivo/i }).first();
      await searchableSelect(page, objFilter, /Obj Filtro 1/i, 'Obj Filtro 1');
      await page.getByText('KR Filtro G1').first().waitFor({ state: 'visible' });
      assert.equal(await page.getByText('KR Filtro G2').count(), 0);

      // Contextual creation of A3 directly from G1 in /metas
      const g1Card = page
        .locator('div')
        .filter({ hasText: 'KR Filtro G1' })
        .filter({ has: page.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }) })
        .last();
      await g1Card.waitFor({ state: 'visible' });
      await g1Card.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }).first().click();

      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="text"]').first().fill('A3 Contextual G1');
      await dialog.getByRole('button', { name: /Salvar atividade|Criar plano/i }).click();
      await dialog.waitFor({ state: 'hidden' });

      const createdActions = (await api.listActionPlans(company.id)).data;
      const a3 = createdActions.find((a) => a.title === 'A3 Contextual G1');
      assert.ok(a3, 'Expected A3 Contextual G1 to be persisted');
      assert.equal(a3.goalId, g1.id);
      assert.equal(a3.objectiveId, o1.id);

      if (!/\/planos-de-acao/.test(page.url())) {
        await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      }
      const goalFilter = page.getByRole('combobox', { name: /Meta|Key Result/i }).first();
      await searchableSelect(page, goalFilter, /KR Filtro G1/i, 'KR Filtro G1');
      await page.getByText('A1 do G1').first().waitFor({ state: 'visible' });
      await page.getByText('A3 Contextual G1').first().waitFor({ state: 'visible' });
      assert.equal(await page.getByText('A2 do G2').count(), 0);

      guard.assertNoRuntimeErrors('T3-05');
    } finally {
      await context.close();
    }
  });

  test('T3-06: Checklist Toggles x target_percent Cascade Without Status Regression', async () => {
    const company = await createTestCompany(true, 'Empresa Checklist');
    const obj = (await api.createObjective(company.id, { name: 'Obj Checklist' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Checklist 75%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 75,
        targetValue: 75,
      })
    ).data;

    const act = (
      await api.createActionPlan(company.id, {
        title: 'Acao 4 Passos',
        goalId: kr.id,
        status: 'todo',
        completionPercent: 0,
        checklist: [
          { id: 'c1', text: 'Passo 1', done: false },
          { id: 'c2', text: 'Passo 2', done: false },
          { id: 'c3', text: 'Passo 3', done: false },
          { id: 'c4', text: 'Passo 4', done: false },
        ],
      })
    ).data;

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('tab', { name: /Lista/i }).click();
      await page.getByText('Acao 4 Passos').first().waitFor({ state: 'visible' });

      const toggleChecklistAndWait = async (stepLabel: string) => {
        await Promise.all([
          page.waitForResponse(
            (res) =>
              res.request().method() === 'PUT' &&
              res.url().includes(`/api/companies/${company.id}/action-plans/${act.id}`) &&
              res.status() === 200
          ),
          page.getByText(stepLabel).first().click(),
        ]);
      };

      for (const step of ['Passo 1', 'Passo 2', 'Passo 3']) {
        await toggleChecklistAndWait(step);
      }

      let actions = (await api.listActionPlans(company.id)).data;
      let foundAct = actions.find((a) => a.id === act.id)!;
      assert.equal(foundAct.completionPercent, 75);
      assert.equal(foundAct.status, 'in_progress');

      let foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
      assert.equal(foundKr.linkedActionsSummary?.progressPercent, 100);
      assert.equal(foundKr.status, 'atingida');

      // Complete 4th item -> 100% done
      await toggleChecklistAndWait('Passo 4');
      foundAct = (await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)!;
      assert.equal(foundAct.completionPercent, 100);
      assert.equal(foundAct.status, 'done');

      // Untoggle 1 item -> back to 75% in_progress (no regression stuck at done!)
      await toggleChecklistAndWait('Passo 4');
      foundAct = (await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)!;
      assert.equal(foundAct.completionPercent, 75);
      assert.equal(foundAct.status, 'in_progress');

      guard.assertNoRuntimeErrors('T3-06');
    } finally {
      await context.close();
    }
  });

  test('T3-07: Endpoint-Triggered Cascades (initial-analysis/apply, mindmaps/transform, simulations/transform-plan)', async () => {
    const company = await createTestCompany(true, 'Empresa Transforms');

    // 1. initial-analysis/apply
    const initRes = await api.getInitialAnalysis(company.id);
    assert.equal(initRes.status, 200);
    const applyRes = await api.applyInitialAnalysis(company.id, {
      input: initRes.data.input,
      year: 2026,
      month: 6,
      syncIndicatorsAndEntries: true,
      syncDiagnostics: true,
      syncMindMap: true,
      syncGoalsAndActions: true,
      updateCompanyTaxRegime: false,
    });
    assert.equal(applyRes.status, 200);

    // 2. mindmaps/:id/transform
    const mm = (await api.createMindMap(company.id, { name: 'Mapa Transform T3' })).data;
    const mmTransform = await api.transformMindMap(company.id, mm.id, {
      targetType: 'objective',
      perspective: 'processos',
      items: [{ nodeId: 'root', title: 'Obj Transformado MindMap' }],
    });
    assert.ok([200, 201].includes(mmTransform.status), `Expected 200 or 201, got ${mmTransform.status}`);
    const createdObjId = mmTransform.data.created[0]?.entityId;
    assert.ok(createdObjId > 0);

    // 3. simulations/:id/transform-plan
    const sim = (await api.createSimulation(company.id, { name: 'Cenario T3' })).data;
    const simTransform = await api.transformSimulationPlan(company.id, sim.id, {
      scenarioName: 'Cenario T3',
      objectives: [{ name: 'Obj Simulado T3', perspective: 'financeira' }],
      goals: [{ name: 'Meta Simulada T3', initialValue: 0, targetValue: 100 }],
      actions: [{ title: 'Acao Simulada T3' }],
    });
    assert.equal(simTransform.status, 201);
    assert.equal(simTransform.data.createdObjectiveIds.length, 1);
    assert.equal(simTransform.data.createdGoalIds.length, 1);
    assert.equal(simTransform.data.createdActionIds.length, 1);

    const bsc = (await api.getBsc(company.id)).data;
    assert.ok(bsc.objectives.some((o) => o.name === 'Obj Transformado MindMap'));
    assert.ok(bsc.objectives.some((o) => o.name === 'Obj Simulado T3'));
  });

  test('T3-08: usarBsc Toggle (true <-> false) x Sequential Navigation & Modal', async () => {
    const company = await createTestCompany(true, 'Empresa ToggleBsc');
    const obj = (await api.createObjective(company.id, { name: 'Obj ToggleBsc' })).data;
    await api.createGoal(company.id, {
      name: 'KR ToggleBsc',
      objectiveId: obj.id,
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 100,
      targetValue: 100,
    });

    await api.updateCompany(company.id, { usarBsc: false });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);

      // Direct /bsc URL should redirect cleanly to /estrategia when usarBsc=false
      await page.goto(`${server.baseUrl}/bsc`, { waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await page.waitForURL(/\/estrategia/, { timeout: 10_000 });
      assert.match(page.url(), /\/estrategia/);

      const nav = page.locator('nav[aria-label="Menu principal"]');
      assert.equal(
        await nav.getByRole('button', { name: /Cascata OKR & BSC|1 · BSC|Mapa BSC/i }).count(),
        0
      );
      assert.ok(
        (await nav.getByRole('button', { name: /Cascata OKR & Estratégia|1 · Obj/i }).count()) > 0
      );
      assert.equal(await nav.getByRole('button', { name: /Identidade & Objetivos/i }).count(), 1);

      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByRole('button', { name: /Obj ToggleBsc/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await modal.waitFor({ state: 'hidden' });

      assert.match(page.url(), /\/estrategia/);
      guard.assertNoRuntimeErrors('T3-08');
    } finally {
      await context.close();
    }
  });

  test('T3-09: Reports Module x All 4 Goal Types (D7)', async () => {
    const company = await createTestCompany(true, 'Empresa Reports 4Types');
    const obj = (await api.createObjective(company.id, { name: 'Obj Relatorio' })).data;

    await api.createGoal(company.id, {
      name: 'Rep Increase 50',
      objectiveId: obj.id,
      goalType: 'increase',
      progressSource: 'metric',
      initialValue: 0,
      currentValue: 50,
      targetValue: 100,
    });
    await api.createGoal(company.id, {
      name: 'Rep Decrease 100',
      objectiveId: obj.id,
      goalType: 'decrease',
      direction: 'lower_better',
      progressSource: 'metric',
      initialValue: 40,
      currentValue: 20,
      targetValue: 20,
    });
    const gTp = (
      await api.createGoal(company.id, {
        name: 'Rep TargetPercent 50',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Rep Task 40',
      goalId: gTp.id,
      status: 'in_progress',
      completionPercent: 40,
    });

    const gTi = (
      await api.createGoal(company.id, {
        name: 'Rep TaskIndicator 100',
        objectiveId: obj.id,
        goalType: 'task_indicator',
        progressSource: 'activities',
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Rep Task 100',
      goalId: gTi.id,
      status: 'done',
      completionPercent: 100,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /^Relatórios$/i);

      const goalsSection = page.locator('section').filter({ hasText: 'Acompanhamento de Metas' });
      await goalsSection.waitFor({ state: 'visible' });

      const expectReportGoalPct = async (goalName: string, pctRegex: RegExp) => {
        const card = goalsSection
          .locator('tr, div')
          .filter({ hasText: goalName })
          .filter({ hasText: /Avanço|%/i })
          .last();
        await card.waitFor({ state: 'visible' });
        await card.getByText(pctRegex).first().waitFor({ state: 'visible' });
      };

      await expectReportGoalPct('Rep Increase 50', /\b50%/);
      await expectReportGoalPct('Rep Decrease 100', /\b100%/);
      await expectReportGoalPct('Rep TargetPercent 50', /\b50%/);
      await expectReportGoalPct('Rep TaskIndicator 100', /\b100%/);

      guard.assertNoRuntimeErrors('T3-09');
    } finally {
      await context.close();
    }
  });

  test('T3-10: Client Portal (GET /api/portal/dashboard & Preview) x All 4 Goal Types', async () => {
    const company = await createTestCompany(true, 'Empresa Portal 4Types');
    const obj = (await api.createObjective(company.id, { name: 'Obj Portal' })).data;

    const g1 = (
      await api.createGoal(company.id, {
        name: 'Portal Increase',
        objectiveId: obj.id,
        goalType: 'increase',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: 50,
        targetValue: 100,
      })
    ).data;
    const g2 = (
      await api.createGoal(company.id, {
        name: 'Portal Decrease',
        objectiveId: obj.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        initialValue: 20,
        currentValue: 10,
        targetValue: 10,
      })
    ).data;
    const g3 = (
      await api.createGoal(company.id, {
        name: 'Portal TargetPercent 80',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Portal Task 40',
      goalId: g3.id,
      status: 'in_progress',
      completionPercent: 40,
    });
    const g4 = (
      await api.createGoal(company.id, {
        name: 'Portal TaskIndicator',
        objectiveId: obj.id,
        goalType: 'task_indicator',
        progressSource: 'activities',
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Portal Task Done',
      goalId: g4.id,
      status: 'done',
      completionPercent: 100,
    });

    await api.saveAndPublishClientDashboard(compOrId(company.id), [
      {
        id: 'block-okr',
        type: 'goals_vs_realized',
        order: 1,
        friendlyName: 'Metas Estratégicas OKR',
        goalIds: [g1.id, g2.id, g3.id, g4.id],
      },
    ]);

    const clientEmail = `portal.t3.${seq}@bph.local`;
    await api.createApprovedClientUser(company.id, {
      name: 'Cliente Portal T3',
      email: clientEmail,
      password: 'ClientPass123!',
      companyName: company.tradeName,
    });

    const clientApi = new ApiClient(server.baseUrl);
    assert.equal((await clientApi.login(clientEmail, 'ClientPass123!')).status, 200);

    const portalRes = await clientApi.getPortalDashboard(2026, 6);
    assert.equal(portalRes.status, 200);
    const blocks = (portalRes.data.blocks as Array<{ type: string; items?: Array<{ id: number; progressPct: number }> }>) || [];
    const goalsBlock = blocks.find((b) => b.type === 'goals_vs_realized');
    assert.ok(goalsBlock && Array.isArray(goalsBlock.items));

    const itemById = new Map(goalsBlock.items!.map((i) => [i.id, i]));
    assert.equal(itemById.get(g1.id)?.progressPct, 50);
    assert.equal(itemById.get(g2.id)?.progressPct, 100);
    assert.equal(itemById.get(g3.id)?.progressPct, 50);
    assert.equal(itemById.get(g4.id)?.progressPct, 100);
  });
});

function compOrId(id: number): number {
  return id;
}
