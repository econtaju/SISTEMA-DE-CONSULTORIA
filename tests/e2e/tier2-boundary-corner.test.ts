import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient } from './helpers/api.ts';
import {
  launchBrowser,
  loginFromCurrentScreen,
  loginViaUi,
  navigateSidebar,
  openManagedPage,
  selectCompanyInTopbar,
  type BrowserLike,
} from './helpers/browser.ts';
import { startIsolatedServer, type IsolatedServerHandle } from './helpers/server.ts';

const ADMIN = {
  name: 'Consultor E2E Tier 2',
  title: 'Consultor BVA',
  email: 'consultor.t2@bph.local',
  password: 'Password123!',
  recoveryPhrase: 'recuperacao e2e tier2',
};

describe('Tier 2 — Boundary & Corner Cases (32 Cases: T2-A1-01 .. T2-A6-05)', () => {
  let server: IsolatedServerHandle;
  let browser: BrowserLike;
  let api: ApiClient;
  let seq = 0;

  const uniqueName = (prefix: string) => `${prefix} #${++seq}`;

  before(async () => {
    server = await startIsolatedServer({ runId: `t2_${process.pid}_${Date.now()}` });
    browser = await launchBrowser();
    api = new ApiClient(server.baseUrl);
    const setupRes = await api.setupAdmin(ADMIN);
    assert.equal(setupRes.status, 201);
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  async function createTestCompany(usarBsc = true, label = 'Empresa T2') {
    const tradeName = uniqueName(label);
    const res = await api.createCompany({
      tradeName,
      legalName: `${tradeName} Ltda`,
      usarBsc,
      segment: 'Consultoria',
    });
    assert.equal(res.status, 201);
    return res.data;
  }

  // =========================================================================
  // Area A1 Boundaries
  // =========================================================================

  test('T2-A1-01: Duplicate Setup Blocked After Initialization (409)', async () => {
    const anon = new ApiClient(server.baseUrl);
    const dupRes = await anon.setupAdmin({
      name: 'Intruso Setup',
      email: 'intruso@bph.local',
      password: 'Password123!',
      recoveryPhrase: 'intruso phrase',
    });
    assert.equal(dupRes.status, 409);

    const meRes = await api.getMe();
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.email, ADMIN.email);
  });

  test('T2-A1-02: Invalid Auth Inputs & Unauthenticated Access', async () => {
    const anon = new ApiClient(server.baseUrl);

    const badEmail = await anon.request('POST', '/api/auth/login', {
      email: 'nao-e-email',
      password: '123',
    });
    assert.equal(badEmail.status, 400);

    const emptyPass = await anon.request('POST', '/api/auth/login', {
      email: ADMIN.email,
      password: '',
    });
    assert.equal(emptyPass.status, 400);

    const wrongPass = await anon.login(ADMIN.email, 'WrongPassword999!');
    assert.equal(wrongPass.status, 401);

    const noToken = await anon.listCompanies();
    assert.equal(noToken.status, 401);

    const tampered = anon.withToken('invalid.tampered.token');
    const badTokenRes = await tampered.getMe();
    assert.equal(badTokenRes.status, 401);
  });

  test('T2-A1-03: Cross-Company IDOR / Non-Existent Company Isolation', async () => {
    const nonExistentGoals = await api.request('GET', '/api/companies/999999/goals');
    assert.ok([403, 404].includes(nonExistentGoals.status));

    const invalidIdBsc = await api.request('GET', '/api/companies/abc/bsc');
    assert.equal(invalidIdBsc.status, 400);

    const zeroIdActions = await api.request('GET', '/api/companies/0/action-plans');
    assert.equal(zeroIdActions.status, 400);
  });

  test('T2-A1-04: CLIENT Role Isolation & Read-Only Enforcement', async () => {
    const compA = await createTestCompany(true, 'Empresa Client A');
    const compB = await createTestCompany(true, 'Empresa Client B');

    await api.createGoal(compB.id, {
      name: 'Meta Secreta B',
      goalType: 'increase',
      initialValue: 0,
      currentValue: 10,
      targetValue: 100,
    });

    const gA = (
      await api.createGoal(compA.id, {
        name: 'Meta Portal A',
        goalType: 'increase',
        initialValue: 0,
        currentValue: 50,
        targetValue: 100,
      })
    ).data;

    await api.saveAndPublishClientDashboard(compA.id, [
      { id: 'b-goals', type: 'goals_vs_realized', order: 1, friendlyName: 'Metas A', goalIds: [gA.id] },
    ]);

    const clientEmail = `cliente.${seq}@bph.local`;
    await api.createApprovedClientUser(compA.id, {
      name: 'Cliente A',
      email: clientEmail,
      password: 'ClientPass123!',
      companyName: compA.tradeName,
    });

    const clientApi = new ApiClient(server.baseUrl);
    const loginRes = await clientApi.login(clientEmail, 'ClientPass123!');
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.data.user.role, 'CLIENT');

    const portalRes = await clientApi.getPortalDashboard(2026, 6);
    assert.equal(portalRes.status, 200);
    const serialized = JSON.stringify(portalRes.data);
    assert.ok(serialized.includes('Meta Portal A'));
    assert.equal(serialized.includes('Meta Secreta B'), false);

    // CLIENT cannot read or mutate consultant routes
    assert.equal((await clientApi.listGoals(compA.id)).status, 403);
    assert.equal(
      (
        await clientApi.createGoal(compA.id, {
          name: 'Tentativa Cliente',
          initialValue: 0,
          targetValue: 100,
        })
      ).status,
      403
    );
    assert.equal((await clientApi.listCompanies()).status, 403);
  });

  test('T2-A1-05: Archived Company Exclusion & Legacy Unlinked Records Preservation', async () => {
    const compA = await createTestCompany(true, 'Empresa Ativa Legacy');
    const compC = await createTestCompany(true, 'Empresa Arquivada C');

    const gLegacy = (
      await api.createGoal(compA.id, {
        name: 'Meta Sem Vinculo Preservada',
        objectiveId: null,
        initialValue: 0,
        currentValue: 30,
        targetValue: 100,
      })
    ).data;
    const aLegacy = (
      await api.createActionPlan(compA.id, {
        title: 'Acao Sem Vinculo Preservada',
        objectiveId: null,
        goalId: null,
      })
    ).data;

    const archRes = await api.archiveCompany(compC.id, false);
    assert.equal(archRes.status, 200);

    const activeCompanies = (await api.listCompanies(false)).data;
    assert.equal(activeCompanies.some((c) => c.id === compC.id), false);
    assert.equal(activeCompanies.some((c) => c.id === compA.id), true);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, compA.tradeName);

      await navigateSidebar(page, /Metas|Key Results/i);
      await page.getByText('Meta Sem Vinculo Preservada').first().waitFor({ state: 'visible' });
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
      await page.getByText('Acao Sem Vinculo Preservada').first().waitFor({ state: 'visible' });

      const goals = (await api.listGoals(compA.id)).data.goals;
      assert.ok(goals.some((g) => g.id === gLegacy.id && g.objectiveId === null));
      const actions = (await api.listActionPlans(compA.id)).data;
      assert.ok(actions.some((a) => a.id === aLegacy.id && a.goalId === null && a.objectiveId === null));

      guard.assertNoRuntimeErrors('T2-A1-05');
    } finally {
      await context.close();
    }
  });

  // =========================================================================
  // Area A2 Boundaries
  // =========================================================================

  test('T2-A2-01: Orphan Action Directly Under Objective (objectiveId set, goalId: null) — D2', async () => {
    const company = await createTestCompany(true, 'Empresa OrphanActions');
    const obj = (
      await api.createObjective(company.id, {
        name: 'Obj Somente Acoes Diretas',
        perspective: 'processos',
        status: 'nao_iniciado',
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Direta 1',
        objectiveId: obj.id,
        goalId: null,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;
    const a2 = (
      await api.createActionPlan(company.id, {
        title: 'Direta 2',
        objectiveId: obj.id,
        goalId: null,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;

    let bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 0);
    assert.equal(bscObj.status, 'nao_iniciado');

    await api.updateActionPlan(company.id, a1.id, { status: 'done', completionPercent: 100 });
    await api.updateActionPlan(company.id, a2.id, { status: 'in_progress', completionPercent: 20 });
    bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 60);
    assert.equal(bscObj.status, 'em_andamento');

    await api.updateActionPlan(company.id, a2.id, { status: 'done', completionPercent: 100 });
    bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 100);
    assert.equal(bscObj.status, 'concluido');
  });

  test('T2-A2-02: Objective Having BOTH Goals AND Orphan Action', async () => {
    const company = await createTestCompany(true, 'Empresa KR+Orphan');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Hibrido', perspective: 'financeira' })
    ).data;

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR 50%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Tarefa do KR',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 50,
    });
    await api.createActionPlan(company.id, {
      title: 'Acao Direta Orfa',
      objectiveId: obj.id,
      goalId: null,
      status: 'done',
      completionPercent: 100,
    });

    await api.recomputeOkrCascade(company.id);
    const bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 50);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Mapa BSC|Mapa de Cascata OKR/i);
      const cascadeTab = page.getByRole('button', { name: /Cascata BSC|Cascata OKR/i }).first();
      if (await cascadeTab.isVisible()) await cascadeTab.click();

      await page.getByText('Acao Direta Orfa').first().waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A2-02');
    } finally {
      await context.close();
    }
  });

  test('T2-A2-03: Action Linked to Goal Whose objectiveId is null', async () => {
    const company = await createTestCompany(true, 'Empresa GoalNoObj');
    const objOther = (
      await api.createObjective(company.id, { name: 'Obj Nao Poluido', perspective: 'clientes' })
    ).data;
    const krFree = (
      await api.createGoal(company.id, {
        name: 'KR Sem Objetivo',
        objectiveId: null,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const act = (
      await api.createActionPlan(company.id, {
        title: 'Acao de KR Sem Objetivo',
        goalId: krFree.id,
        objectiveId: null,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    assert.equal(act.objectiveId, null);
    assert.equal(act.goalId, krFree.id);

    const updatedKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === krFree.id)!;
    assert.equal(updatedKr.currentValue, 100);
    assert.equal(updatedKr.status, 'atingida');

    const bscOther = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === objOther.id)!;
    assert.equal(bscOther.progressPercent ?? 0, 0);
  });

  test('T2-A2-04: Invalid / Non-Existent Foreign Keys & Short Titles Rejected Gracefully', async () => {
    const company = await createTestCompany(true, 'Empresa InvalidFK');

    const badObjGoal = await api.createGoal(company.id, {
      name: 'Meta FK Invalida',
      objectiveId: -5,
      targetValue: 100,
    });
    assert.equal(badObjGoal.status, 400);

    const badStrObjGoal = await api.createGoal(company.id, {
      name: 'Meta FK String',
      objectiveId: 'xyz',
      targetValue: 100,
    });
    assert.equal(badStrObjGoal.status, 400);

    const badGoalAction = await api.createActionPlan(company.id, {
      title: 'Acao FK Zero',
      goalId: 0,
    });
    assert.equal(badGoalAction.status, 400);

    const shortTitleAction = await api.createActionPlan(company.id, {
      title: 'A',
    });
    assert.equal(shortTitleAction.status, 400);

    const nonExistentObjGoal = await api.createGoal(company.id, {
      name: 'Meta Obj Inexistente',
      objectiveId: 999999,
      targetValue: 100,
    });
    assert.ok(
      [400, 403, 404].includes(nonExistentObjGoal.status),
      `Expected 400/403/404 for non-existent objectiveId, got ${nonExistentObjGoal.status}`
    );

    const nonExistentGoalAction = await api.createActionPlan(company.id, {
      title: 'Acao Goal Inexistente',
      goalId: 999999,
    });
    assert.ok(
      [400, 403, 404].includes(nonExistentGoalAction.status),
      `Expected 400/403/404 for non-existent goalId, got ${nonExistentGoalAction.status}`
    );

    const nonExistentObjAction = await api.createActionPlan(company.id, {
      title: 'Acao Obj Inexistente',
      objectiveId: 999999,
    });
    assert.ok(
      [400, 403, 404].includes(nonExistentObjAction.status),
      `Expected 400/403/404 for non-existent objectiveId on action, got ${nonExistentObjAction.status}`
    );

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /Novo plano de ação|Criar primeiro plano/i }).first().click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: 'visible' });

      await guard.allowExpected4xxDuring(async () => {
        await dialog.getByRole('button', { name: /Criar plano de ação/i }).click();
        await page.waitForTimeout(200);
      });
      // Dialog remains open due to validation and zero 5xx errors occurred
      assert.equal(await dialog.isVisible(), true);
      guard.assertNoRuntimeErrors('T2-A2-04');
    } finally {
      await context.close();
    }
  });

  test('T2-A2-05: PUT /action-plans/:id Clearing goalId (goalId: null) Recomputes Parent Goal & Objective', async () => {
    const company = await createTestCompany(true, 'Empresa ClearGoalId');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj Detach', perspective: 'processos' })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Detach',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'A1 Done',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;
    assert.equal(a1.objectiveId, obj.id);
    await api.createActionPlan(company.id, {
      title: 'A2 Todo',
      goalId: kr.id,
      status: 'todo',
      completionPercent: 0,
    });

    let krBefore = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(krBefore.currentValue, 50);

    const upd = await api.updateActionPlan(company.id, a1.id, { goalId: null });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.goalId, null);
    assert.equal(upd.data.objectiveId, null);

    const krAfter = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(krAfter.currentValue, 0);
    assert.equal(krAfter.status, 'em_atraso');

    const objAfter = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(objAfter.progressPercent, 0);
  });

  // =========================================================================
  // Area A3 Boundaries
  // =========================================================================

  test('T2-A3-01: Goal with 0 Linked Tasks (task_indicator & target_percent)', async () => {
    const company = await createTestCompany(true, 'Empresa ZeroTasks');
    const gTi = (
      await api.createGoal(company.id, {
        name: 'KR TaskIndicator Vazio',
        goalType: 'task_indicator',
        progressSource: 'activities',
        targetValue: 100,
      })
    ).data;
    const gTp = (
      await api.createGoal(company.id, {
        name: 'KR TargetPercent Vazio',
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;

    const goals = (await api.listGoals(company.id)).data.goals;
    for (const id of [gTi.id, gTp.id]) {
      const g = goals.find((item) => item.id === id)!;
      assert.equal(g.linkedActionsSummary?.total, 0);
      assert.equal(g.linkedActionsSummary?.done, 0);
      assert.equal(g.linkedActionsSummary?.avgPercent, 0);
      assert.equal(g.linkedActionsSummary?.progressPercent, 0);
      assert.equal(g.status, 'no_prazo');
    }
  });

  test('T2-A3-02: targetValue = 0 Boundary (increase & decrease)', async () => {
    const company = await createTestCompany(true, 'Empresa ZeroTarget');
    const obj = (
      await api.createObjective(company.id, { name: 'Obj ZeroTarget', perspective: 'financeira' })
    ).data;

    const gInc = (
      await api.createGoal(company.id, {
        name: 'KR Inc Zero',
        objectiveId: obj.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: 0,
        targetValue: 0,
      })
    ).data;

    const gDecZero = (
      await api.createGoal(company.id, {
        name: 'KR Dec Zero',
        objectiveId: obj.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        initialValue: 10,
        currentValue: 5,
        targetValue: 0,
      })
    ).data;

    assert.equal(gInc.status, 'atingida');
    assert.equal(gDecZero.status, 'atencao');

    const bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    // gInc = 100%, gDecZero = 50% -> average = 75%
    assert.equal(bscObj.progressPercent, 75);

    await api.updateGoal(company.id, gDecZero.id, { currentValue: 0 });
    const gDecDone = (await api.listGoals(company.id)).data.goals.find((g) => g.id === gDecZero.id)!;
    assert.equal(gDecDone.status, 'atingida');
  });

  test('T2-A3-03: decrease Goal Boundary: start > target vs start <= target (span <= 0) & Overshoot', async () => {
    const company = await createTestCompany(true, 'Empresa DecreaseBounds');
    const obj1 = (await api.createObjective(company.id, { name: 'Obj Dec1' })).data;
    const obj2 = (await api.createObjective(company.id, { name: 'Obj Dec2' })).data;
    const obj3 = (await api.createObjective(company.id, { name: 'Obj Dec3' })).data;

    await api.createGoal(company.id, {
      name: 'Dec Normal 50',
      objectiveId: obj1.id,
      goalType: 'decrease',
      direction: 'lower_better',
      progressSource: 'metric',
      initialValue: 100,
      currentValue: 70,
      targetValue: 40,
    });

    await api.createGoal(company.id, {
      name: 'Dec Span Negativo',
      objectiveId: obj2.id,
      goalType: 'decrease',
      direction: 'lower_better',
      progressSource: 'metric',
      initialValue: 20,
      currentValue: 50,
      targetValue: 40,
    });

    await api.createGoal(company.id, {
      name: 'Dec Overshoot',
      objectiveId: obj3.id,
      goalType: 'decrease',
      direction: 'lower_better',
      progressSource: 'metric',
      initialValue: 100,
      currentValue: 25,
      targetValue: 40,
    });

    const objs = (await api.getBsc(company.id)).data.objectives;
    assert.equal(objs.find((o) => o.id === obj1.id)?.progressPercent, 50);
    assert.equal(objs.find((o) => o.id === obj2.id)?.progressPercent, 80);
    assert.equal(objs.find((o) => o.id === obj3.id)?.progressPercent, 100);
  });

  test('T2-A3-04: currentValue = null Not Coerced to 0 (D1)', async () => {
    const company = await createTestCompany(true, 'Empresa NullMetric D1');
    const obj = (await api.createObjective(company.id, { name: 'Obj Null D1' })).data;

    const gInc = (
      await api.createGoal(company.id, {
        name: 'KR Inc Null',
        objectiveId: obj.id,
        goalType: 'increase',
        direction: 'higher_better',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: null,
        targetValue: 100,
      })
    ).data;

    const gDec = (
      await api.createGoal(company.id, {
        name: 'KR Dec Null',
        objectiveId: obj.id,
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        initialValue: 50,
        currentValue: null,
        targetValue: 10,
      })
    ).data;

    const goals = (await api.listGoals(company.id)).data.goals;
    const foundInc = goals.find((g) => g.id === gInc.id)!;
    const foundDec = goals.find((g) => g.id === gDec.id)!;

    assert.equal(foundInc.currentValue, null);
    assert.equal(foundDec.currentValue, null);
    assert.equal(foundDec.status, 'atencao');

    const bscObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(bscObj.progressPercent, 0);
  });

  test('T2-A3-05: targetPercent X% Reached Exactly at X% Tasks & Overachievement Clamp', async () => {
    const company = await createTestCompany(true, 'Empresa TargetPct80');
    const obj = (await api.createObjective(company.id, { name: 'Obj 80 Clamp' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Meta 80%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'T1 Done',
      goalId: kr.id,
      status: 'done',
      completionPercent: 100,
    });
    const a2 = (
      await api.createActionPlan(company.id, {
        title: 'T2 60%',
        goalId: kr.id,
        status: 'in_progress',
        completionPercent: 60,
      })
    ).data;

    let found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, 80);
    assert.equal(found.linkedActionsSummary?.progressPercent, 100);
    assert.equal(found.status, 'atingida');

    await api.updateActionPlan(company.id, a2.id, { status: 'done', completionPercent: 100 });
    found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.linkedActionsSummary?.progressPercent, 100);
    assert.equal(found.status, 'atingida');
  });

  test('T2-A3-06: Invalid goalType / Out-of-Bounds targetPercent / Deleted targetActionId Fallback', async () => {
    const company = await createTestCompany(true, 'Empresa InvalidGoalParams');

    const badType = await api.createGoal(company.id, {
      name: 'Tipo Invalido',
      goalType: 'invalid_type',
      targetValue: 100,
    });
    assert.equal(badType.status, 400);

    const overPct = await api.createGoal(company.id, {
      name: 'Pct 150',
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 150,
      targetValue: 100,
    });
    assert.equal(overPct.status, 400);

    const zeroPct = await api.createGoal(company.id, {
      name: 'Pct 0',
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 0,
      targetValue: 100,
    });
    assert.equal(zeroPct.status, 400);

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Fallback Action Deleted',
        goalType: 'task_indicator',
        progressSource: 'activities',
        targetValue: 100,
      })
    ).data;
    const targetAct = (
      await api.createActionPlan(company.id, {
        title: 'Alvo Que Sera Excluido',
        goalId: kr.id,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Outra Tarefa 50',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 50,
    });
    await api.updateGoal(company.id, kr.id, {
      goalType: 'task_indicator',
      targetActionId: targetAct.id,
    });
    await api.deleteActionPlan(company.id, targetAct.id);

    const found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, 50);
  });

  // =========================================================================
  // Area A4 Boundaries
  // =========================================================================

  test('T2-A4-01: Task Transition done -> in_progress Without Explicit completionPercent (D8)', async () => {
    const company = await createTestCompany(true, 'Empresa ExitDone D8');
    const obj = (await api.createObjective(company.id, { name: 'Obj ExitDone' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR ExitDone',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Tarefa Reaberta',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    let foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(foundKr.currentValue, 100);
    assert.equal(foundKr.status, 'atingida');

    const upd = await api.updateActionPlan(company.id, a1.id, { status: 'in_progress' });
    assert.equal(upd.status, 200);
    assert.ok(upd.data.completionPercent < 100, `Expected completionPercent < 100, got ${upd.data.completionPercent}`);

    foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.ok((foundKr.currentValue ?? 100) < 100);
    assert.notEqual(foundKr.status, 'atingida');

    const foundObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.ok((foundObj.progressPercent ?? 100) < 100);
    assert.notEqual(foundObj.status, 'concluido');
  });

  test('T2-A4-02: Task Transition done -> todo With Explicit completionPercent: 25', async () => {
    const company = await createTestCompany(true, 'Empresa Explicit25');
    const obj = (await api.createObjective(company.id, { name: 'Obj Explicit25' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Explicit25',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'Tarefa Explicit25',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    const upd = await api.updateActionPlan(company.id, a1.id, { status: 'todo', completionPercent: 25 });
    assert.equal(upd.data.completionPercent, 25);

    const foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(foundKr.currentValue, 25);
    assert.equal(foundKr.status, 'em_atraso');

    const foundObj = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
    assert.equal(foundObj.progressPercent, 25);
    assert.equal(foundObj.status, 'em_risco');
  });

  test('T2-A4-03: PUT /goals/:id Reparenting objectiveId Propagates to Linked Actions (D8)', async () => {
    const company = await createTestCompany(true, 'Empresa ReparentGoal');
    const obj1 = (await api.createObjective(company.id, { name: 'Obj Origem' })).data;
    const obj2 = (await api.createObjective(company.id, { name: 'Obj Destino' })).data;

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Movel',
        objectiveId: obj1.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const act = (
      await api.createActionPlan(company.id, {
        title: 'Acao Acompanha KR',
        goalId: kr.id,
        objectiveId: obj1.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;

    await api.updateGoal(company.id, kr.id, { objectiveId: obj2.id });

    const actions = (await api.listActionPlans(company.id)).data;
    assert.equal(actions.find((a) => a.id === act.id)?.objectiveId, obj2.id);

    const objs = (await api.getBsc(company.id)).data.objectives;
    assert.equal(objs.find((o) => o.id === obj1.id)?.progressPercent, 0);
    assert.equal(objs.find((o) => o.id === obj2.id)?.progressPercent, 100);
  });

  test('T2-A4-04: Archived Objective Excluded from recomputeOkrCascadeForCompany (D3)', async () => {
    const company = await createTestCompany(true, 'Empresa ArchivedObj D3');
    const objActive = (await api.createObjective(company.id, { name: 'Obj Ativo D3' })).data;
    const objArch = (await api.createObjective(company.id, { name: 'Obj Arquivado D3' })).data;

    await api.createGoal(company.id, {
      name: 'KR Arquivado',
      objectiveId: objArch.id,
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 100,
      targetValue: 100,
    });
    await api.deleteObjective(company.id, objArch.id);

    const recompute = await api.recomputeOkrCascade(company.id);
    assert.equal(recompute.status, 200);

    const bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.some((o) => o.id === objArch.id), false);
    assert.equal(bsc.objectives.some((o) => o.id === objActive.id), true);
  });

  test('T2-A4-05: Deleting a Linked Task or Goal Triggers Parent Recompute', async () => {
    const company = await createTestCompany(true, 'Empresa DeleteCascade');
    const obj = (await api.createObjective(company.id, { name: 'Obj Delete' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Delete',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;

    const a1 = (
      await api.createActionPlan(company.id, {
        title: 'A1 Done Delete',
        goalId: kr.id,
        status: 'done',
        completionPercent: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'A2 Todo Keep',
      goalId: kr.id,
      status: 'todo',
      completionPercent: 0,
    });

    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);

    await api.deleteActionPlan(company.id, a1.id);
    assert.equal((await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.currentValue, 0);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 0);

    const kr2 = (
      await api.createGoal(company.id, {
        name: 'KR Metric Keep 100',
        objectiveId: obj.id,
        goalType: 'increase',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: 100,
        targetValue: 100,
      })
    ).data;
    assert.equal(
      (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent,
      50
    );

    // Delete activity goal kr (0%) -> remaining metric goal kr2 (100%) drives obj 50 -> 100
    await api.deleteGoal(company.id, kr.id);
    const objAfterFirstGoalDel = (await api.getBsc(company.id)).data.objectives.find(
      (o) => o.id === obj.id
    )!;
    assert.equal(objAfterFirstGoalDel.progressPercent, 100);
    assert.equal(objAfterFirstGoalDel.status, 'concluido');

    // Delete last goal kr2 -> orphan A2 (0%) drives obj 100 -> 0
    await api.deleteGoal(company.id, kr2.id);
    const objAfterSecondGoalDel = (await api.getBsc(company.id)).data.objectives.find(
      (o) => o.id === obj.id
    )!;
    assert.equal(objAfterSecondGoalDel.progressPercent, 0);
    assert.equal(objAfterSecondGoalDel.status, 'nao_iniciado');
  });

  test('T2-A4-06: Rounding Precision & Clamping Across Odd Counts', async () => {
    const company = await createTestCompany(true, 'Empresa Rounding');
    const obj = (await api.createObjective(company.id, { name: 'Obj Rounding' })).data;

    const g1 = (
      await api.createGoal(company.id, {
        name: 'KR 33%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, { title: 'R1', goalId: g1.id, status: 'done', completionPercent: 100 });
    await api.createActionPlan(company.id, { title: 'R2', goalId: g1.id, status: 'todo', completionPercent: 0 });
    await api.createActionPlan(company.id, { title: 'R3', goalId: g1.id, status: 'todo', completionPercent: 0 });

    const g2 = (
      await api.createGoal(company.id, {
        name: 'KR 67%',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, { title: 'S1', goalId: g2.id, status: 'in_progress', completionPercent: 67 });
    await api.createActionPlan(company.id, { title: 'S2', goalId: g2.id, status: 'in_progress', completionPercent: 67 });
    await api.createActionPlan(company.id, { title: 'S3', goalId: g2.id, status: 'in_progress', completionPercent: 67 });

    const goals = (await api.listGoals(company.id)).data.goals;
    assert.equal(goals.find((g) => g.id === g1.id)?.currentValue, 33);
    assert.equal(goals.find((g) => g.id === g2.id)?.currentValue, 67);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);
  });

  // =========================================================================
  // Area A5 Boundaries
  // =========================================================================

  test('T2-A5-01: Switching Goal progressSource from metric to activities and Back', async () => {
    const company = await createTestCompany(true, 'Empresa SwitchSource');
    const obj = (await api.createObjective(company.id, { name: 'Obj Switch' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Switch',
        objectiveId: obj.id,
        goalType: 'increase',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: 500,
        targetValue: 1000,
      })
    ).data;

    await api.createActionPlan(company.id, {
      title: 'Acao 20%',
      goalId: kr.id,
      status: 'in_progress',
      completionPercent: 20,
    });

    await api.updateGoal(company.id, kr.id, {
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 100,
      targetValue: 100,
    });
    let found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.linkedActionsSummary?.progressPercent, 20);

    await api.updateGoal(company.id, kr.id, {
      goalType: 'increase',
      progressSource: 'metric',
      currentValue: 500,
      targetValue: 1000,
    });
    found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, 500);
    assert.equal(found.linkedActionsSummary?.avgPercent, 20);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);
  });

  test('T2-A5-02: Metric Goal with currentValue: null AND Linked Tasks at 100%', async () => {
    const company = await createTestCompany(true, 'Empresa NullWithTasks');
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Null Com Tasks 100',
        goalType: 'increase',
        progressSource: 'metric',
        initialValue: 0,
        currentValue: null,
        targetValue: 100,
      })
    ).data;

    await api.createActionPlan(company.id, { title: 'T1', goalId: kr.id, status: 'done', completionPercent: 100 });
    await api.createActionPlan(company.id, { title: 'T2', goalId: kr.id, status: 'done', completionPercent: 100 });
    await api.recomputeOkrCascade(company.id);

    const found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.currentValue, null);
    assert.equal(found.status, 'atencao');
    assert.equal(found.linkedActionsSummary?.total, 2);
    assert.equal(found.linkedActionsSummary?.done, 2);
    assert.equal(found.linkedActionsSummary?.avgPercent, 100);
  });

  test('T2-A5-03: PUT /goals/:id Changing Metric Parameters Resyncs Summary (D8)', async () => {
    const company = await createTestCompany(true, 'Empresa ResyncMetric');
    const obj = (await api.createObjective(company.id, { name: 'Obj ResyncMetric' })).data;
    const ind = (
      await api.createIndicator(company.id, {
        name: 'IND Resync',
        code: `RESYNC_${seq}`,
        unit: 'decimal',
        targetValue: 100,
      })
    ).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Resync',
        objectiveId: obj.id,
        indicatorId: ind.id,
        goalType: 'increase',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 0,
        currentValue: null,
        targetValue: 100,
      })
    ).data;

    await api.upsertEntriesBatch(company.id, [{ indicatorId: ind.id, year: 2026, month: 4, value: 60 }]);
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 60);

    await api.updateGoal(company.id, kr.id, { targetValue: 120 });
    assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);
  });

  test('T2-A5-04: Action Plan Linked to Both indicatorId AND Metric goalId', async () => {
    const company = await createTestCompany(true, 'Empresa ActionInd+Goal');
    const ind = (
      await api.createIndicator(company.id, {
        name: 'IND Duplo',
        code: `DUPLO_${seq}`,
        unit: 'decimal',
        targetValue: 100,
      })
    ).data;
    await api.upsertEntriesBatch(company.id, [{ indicatorId: ind.id, year: 2026, month: 3, value: 40 }]);

    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Duplo',
        indicatorId: ind.id,
        goalType: 'increase',
        progressSource: 'metric',
        trackingMode: 'snapshot',
        startDate: '2026-01-01',
        initialValue: 0,
        currentValue: 40,
        targetValue: 100,
      })
    ).data;

    const act = (
      await api.createActionPlan(company.id, {
        title: 'Acao Ligada Ambos',
        goalId: kr.id,
        indicatorId: ind.id,
        status: 'todo',
        completionPercent: 0,
      })
    ).data;

    await api.updateActionPlan(company.id, act.id, { status: 'done', completionPercent: 100 });
    let foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(foundKr.currentValue, 40);

    await api.upsertEntriesBatch(company.id, [{ indicatorId: ind.id, year: 2026, month: 4, value: 80 }]);
    foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(foundKr.currentValue, 80);

    const foundAct = (await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)!;
    assert.equal(foundAct.currentIndicatorValue, 80);
  });

  test('T2-A5-05: Numeric Goal with Zero Linked Tasks Shows Empty Contribution Gracefully', async () => {
    const company = await createTestCompany(true, 'Empresa NumericZeroTasks');
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Numerico Sem Tarefas',
        goalType: 'decrease',
        direction: 'lower_better',
        progressSource: 'metric',
        initialValue: 50,
        currentValue: 30,
        targetValue: 20,
      })
    ).data;

    const found = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
    assert.equal(found.linkedActionsSummary?.total, 0);
    assert.equal(found.linkedActionsSummary?.done, 0);
    assert.equal(found.linkedActionsSummary?.avgPercent, 0);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /KR Numerico Sem Tarefas/i }).first().click();
      const drawer = page.locator('[role="dialog"][aria-label*="Evolução e histórico"]').last();
      await drawer.waitFor({ state: 'visible' });
      await drawer.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }).first().waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A5-05');
    } finally {
      await context.close();
    }
  });

  // =========================================================================
  // Area A6 Boundaries
  // =========================================================================

  test('T2-A6-01: Modal for Objective with 0 Linked Goals (Direct Action Only / Empty State)', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Empty');
    const obj = (await api.createObjective(company.id, { name: 'Obj Vazio Modal' })).data;
    await api.createActionPlan(company.id, {
      title: 'Acao Direta Modal Vazio',
      objectiveId: obj.id,
      goalId: null,
      status: 'todo',
      completionPercent: 0,
    });

    const linkedGoals = (await api.listGoals(company.id)).data.goals.filter(
      (g) => g.objectiveId === obj.id
    );
    assert.equal(linkedGoals.length, 0);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /Obj Vazio Modal/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('Obj Vazio Modal').first().waitFor({ state: 'visible' });
      await modal.getByText('Acao Direta Modal Vazio').first().waitFor({ state: 'visible' });
      await modal
        .getByText(/Nenhuma meta|Nenhum Key Result|Nenhum KR|Sem metas/i)
        .first()
        .waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A6-01');
    } finally {
      await context.close();
    }
  });

  test('T2-A6-02: Modal Navigation When usarBsc === false Routes to /estrategia', async () => {
    const company = await createTestCompany(false, 'Empresa Modal NoBsc');
    const obj = (await api.createObjective(company.id, { name: 'Obj Simple Modal' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Simple Modal',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao Simple Modal',
      goalId: kr.id,
      objectiveId: obj.id,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /Obj Simple Modal/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).click();
      await modal.waitFor({ state: 'hidden' });

      assert.match(page.url(), /\/estrategia/);
      await page.getByText('Obj Simple Modal').first().waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A6-02');
    } finally {
      await context.close();
    }
  });

  test('T2-A6-03: Rapid Open / Switch Between Goal Modal and Objective Modal on Same Action', async () => {
    const company = await createTestCompany(true, 'Empresa Modal Switch');
    const obj = (await api.createObjective(company.id, { name: 'Obj Switch Modal' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Switch Modal',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, {
      title: 'Acao Switch Modal',
      goalId: kr.id,
      objectiveId: obj.id,
    });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /KR Switch Modal/i }).first().click();
      let modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('KR Switch Modal').first().waitFor({ state: 'visible' });
      await modal.locator('button[aria-label="Fechar janela"]').click();
      await modal.waitFor({ state: 'hidden' });

      await page.getByRole('button', { name: /Obj Switch Modal/i }).first().click();
      modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText('Obj Switch Modal').first().waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A6-03');
    } finally {
      await context.close();
    }
  });

  test('T2-A6-04: Long Titles & Special Characters in Parent Modal & Badges', async () => {
    const longTitle = `Meta 80% — Expansão & 'Qualidade' <script>alert(1)</script> (Q4/2026) ${'X'.repeat(90)}`;
    const company = await createTestCompany(true, 'Empresa LongTitle');
    const obj = (await api.createObjective(company.id, { name: longTitle })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Caractere Especial',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 80,
        targetValue: 80,
      })
    ).data;

    assert.ok(kr.id > 0);

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Metas|Key Results/i);

      await page.getByRole('button', { name: /Expansão & 'Qualidade'/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByText(/Expansão & 'Qualidade'/).first().waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Objetivos|Abrir.*Objetivos/i }).waitFor({ state: 'visible' });
      guard.assertNoRuntimeErrors('T2-A6-04');
    } finally {
      await context.close();
    }
  });

  test('T2-A6-05: Deep-Link / Focus Cleanup After Navigation from Modal', async () => {
    const company = await createTestCompany(true, 'Empresa FocusCleanup');
    const obj = (await api.createObjective(company.id, { name: 'Obj Focus' })).data;
    const kr = (
      await api.createGoal(company.id, {
        name: 'KR Focus Cleanup',
        objectiveId: obj.id,
        goalType: 'target_percent',
        progressSource: 'activities',
        targetPercent: 100,
        targetValue: 100,
      })
    ).data;
    await api.createActionPlan(company.id, { title: 'Acao Focus', goalId: kr.id });

    const { context, page, guard } = await openManagedPage(browser, server.mode);
    try {
      await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
      await selectCompanyInTopbar(page, company.tradeName);
      await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

      await page.getByRole('button', { name: /KR Focus Cleanup/i }).first().click();
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible' });
      await modal.getByRole('button', { name: /Ir para.*Metas|Abrir.*Metas/i }).click();
      await modal.waitFor({ state: 'hidden' });
      assert.match(page.url(), /\/metas/);

      // Switch to Dashboard and return to Metas: must not trap user in forced modal loop
      await navigateSidebar(page, /^Dashboard$/i);
      await page.waitForTimeout(150);
      await navigateSidebar(page, /Metas|Key Results/i);
      assert.match(page.url(), /\/metas/);
      assert.equal(await page.locator('[role="dialog"]').count(), 0);

      guard.assertNoRuntimeErrors('T2-A6-05');
    } finally {
      await context.close();
    }
  });
});
