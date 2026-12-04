import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// 1) Isolate environment strictly BEFORE importing app/env/dal (prevents dotenv/.env Postgres leakage)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bph-okr-test-'));
process.env.NODE_ENV = 'test';
process.env.BPH_DB_CLIENT = 'sqlite';
process.env.BPH_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.BPH_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.ADMIN_ALLOWED_EMAIL = '';
process.env.ADMIN_PASSCODE = '';
process.env.RESEND_API_KEY = '';
process.env.SINGLE_USER_MODE = 'true';
process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
process.env.DATABASE_URL = '';
process.env.VERCEL = '';

const { createApiApp, ensureDatabaseInitialized } = await import('./app.ts');
const { dataAdapter } = await import('./dal/index.ts');
const { recomputeOkrCascadeForCompany } = await import('./okrCascadeService.ts');
const { DEFAULT_INITIAL_ANALYSIS_INPUT } = await import('../src/utils/initialAnalysisEngine.ts');

let server: http.Server;
let baseUrl = '';
let authToken = '';
let companyId = 0;

async function api<T = Record<string, any>>(
  method: string,
  route: string,
  body?: unknown
): Promise<{ status: number; json: T }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as T;
  return { status: res.status, json };
}

before(async () => {
  assert.equal(dataAdapter.dialect, 'sqlite');
  await ensureDatabaseInitialized();
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await api<{ token: string }>('POST', '/api/auth/setup', {
    name: 'Consultor Teste',
    email: 'consultor@teste.local',
    password: 'password123',
    recoveryPhrase: 'frase-teste',
  });
  assert.equal(setup.status, 201);
  authToken = setup.json.token;

  const comp = await api<{ id: number }>('POST', '/api/companies', {
    legalName: 'Empresa Teste OKR LTDA',
    tradeName: 'Empresa Teste OKR',
    usarBsc: true,
  });
  assert.equal(comp.status, 201);
  companyId = comp.json.id;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
  await dataAdapter.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('F1: goals table has additive columns and preserves unlinked legacy records', async () => {
  const cols = await dataAdapter.queryAll<{ name: string }>(`PRAGMA table_info(goals)`);
  const colNames = new Set(cols.map((c) => c.name));
  assert.ok(colNames.has('goal_type'));
  assert.ok(colNames.has('target_percent'));
  assert.ok(colNames.has('target_task_count'));
  assert.ok(colNames.has('target_action_id'));

  // Create unlinked goal and unlinked action plan
  const gRes = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Meta Legada Sem Vinculo',
    initialValue: 0,
    currentValue: 25,
    targetValue: 100,
    direction: 'higher_better',
  });
  assert.equal(gRes.status, 201);
  assert.equal(gRes.json.objectiveId, null);
  assert.equal(gRes.json.goalType, null);

  const aRes = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Acao Legada Sem Vinculo',
    status: 'todo',
  });
  assert.equal(aRes.status, 201);
  assert.equal(aRes.json.objectiveId, null);
  assert.equal(aRes.json.goalId, null);

  const listGoals = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  assert.equal(listGoals.status, 200);
  const found = listGoals.json.goals.find((g) => g.id === gRes.json.id);
  assert.ok(found);
  assert.ok(found.linkedActionsSummary);
  assert.equal(found.linkedActionsSummary.total, 0);
});

test('F3 (D1, D2, D3): null decrease goal stays 0%, orphanActions update objective status, archived objectives are ignored', async () => {
  // D1: Objective + decrease goal with currentValue = null
  const objD1 = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo D1 Null Decrease',
    perspective: 'processos',
  });
  assert.equal(objD1.status, 201);

  const decGoal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Reduzir Churn',
    objectiveId: objD1.json.id,
    goalType: 'decrease',
    initialValue: 50,
    currentValue: null,
    targetValue: 10,
  });
  assert.equal(decGoal.status, 201);
  assert.equal(decGoal.json.currentValue, null);

  let bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  let fetchedObjD1 = bsc.json.objectives.find((o) => o.id === objD1.json.id);
  assert.equal(fetchedObjD1.progressPercent, 0);

  // D2: Objective with no KRs and orphan action updates status + progress
  const objD2 = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo D2 Orphan Actions',
    perspective: 'clientes',
    status: 'nao_iniciado',
  });
  assert.equal(objD2.status, 201);

  const orphanAct = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Acao Direta Sem KR',
    objectiveId: objD2.json.id,
    status: 'done',
  });
  assert.equal(orphanAct.status, 201);

  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  let fetchedObjD2 = bsc.json.objectives.find((o) => o.id === objD2.json.id);
  assert.equal(fetchedObjD2.progressPercent, 100);
  assert.equal(fetchedObjD2.status, 'concluido');

  await api('PUT', `/api/companies/${companyId}/action-plans/${orphanAct.json.id}`, {
    status: 'in_progress',
    completionPercent: 20,
  });
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  fetchedObjD2 = bsc.json.objectives.find((o) => o.id === objD2.json.id);
  assert.equal(fetchedObjD2.progressPercent, 20);
  assert.equal(fetchedObjD2.status, 'em_risco');

  // D3: Archive objective -> recomputeOkrCascadeForCompany ignores it
  const delRes = await api('DELETE', `/api/companies/${companyId}/bsc/objectives/${objD2.json.id}`);
  assert.equal(delRes.status, 200);

  await api('PUT', `/api/companies/${companyId}/action-plans/${orphanAct.json.id}`, {
    status: 'done',
  });
  await recomputeOkrCascadeForCompany(companyId);

  const archivedRow = await dataAdapter.queryOne<{ progress_percent: number; status: string }>(
    `SELECT progress_percent, status FROM strategic_objectives WHERE id = ?`,
    [objD2.json.id]
  );
  assert.equal(Number(archivedRow?.progress_percent), 20);
  assert.equal(archivedRow?.status, 'em_risco');
});

test('F4: 4 goal types, metric current_value protection, activities protection on indicator updates, and linkedActionsSummary', async () => {
  // Create numeric indicator
  const indRes = await api('POST', `/api/companies/${companyId}/indicators`, {
    code: `IND_FAT_${Date.now()}`,
    name: 'Faturamento Mensal Teste',
    category: 'Financeiro',
    perspective: 'financeira',
    unit: 'currency',
    type: 'manual',
    direction: 'higher_better',
    targetValue: 1000,
  });
  assert.equal(indRes.status, 201);
  const indicatorId = indRes.json.id;

  const obj = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo F4 4 Tipos',
    perspective: 'financeira',
  });
  assert.equal(obj.status, 201);
  const objectiveId = obj.json.id;

  // 1) Increase (metric) goal with linked actions
  const incGoal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Aumentar Faturamento',
    objectiveId,
    indicatorId,
    goalType: 'increase',
    initialValue: 0,
    currentValue: 500,
    targetValue: 1000,
    startDate: '2026-01-01',
  });
  assert.equal(incGoal.status, 201);
  assert.equal(incGoal.json.goalType, 'increase');
  assert.equal(incGoal.json.progressSource, 'metric');

  await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Tarefa de Apoio da Meta Numerica',
    goalId: incGoal.json.id,
    status: 'done',
  });

  // Metric goal currentValue MUST remain 500 (not overwritten by 100% task completion)
  let goalsGet = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  const fetchedInc = goalsGet.json.goals.find((g) => g.id === incGoal.json.id);
  assert.equal(Number(fetchedInc.currentValue), 500);
  assert.equal(fetchedInc.linkedActionsSummary.total, 1);
  assert.equal(fetchedInc.linkedActionsSummary.done, 1);
  assert.equal(fetchedInc.linkedActionsSummary.avgPercent, 100);

  // 2) Target percent (80%)
  const pctGoal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Alcançar 80% das Tarefas',
    objectiveId,
    indicatorId, // even if an indicatorId is attached, activities mode must remain protected!
    goalType: 'target_percent',
    progressSource: 'activities',
    targetPercent: 80,
  });
  assert.equal(pctGoal.status, 201);
  assert.equal(pctGoal.json.goalType, 'target_percent');
  assert.equal(pctGoal.json.progressSource, 'activities');
  assert.equal(pctGoal.json.targetPercent, 80);

  await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Tarefa Target Percent',
    goalId: pctGoal.json.id,
    status: 'in_progress',
    completionPercent: 40,
  });

  goalsGet = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  const fetchedPct = goalsGet.json.goals.find((g) => g.id === pctGoal.json.id);
  // Persisted currentValue is activitiesAvgPercent (40), while progressPercent is round((40/80)*100) = 50
  assert.equal(Number(fetchedPct.currentValue), 40);
  assert.equal(fetchedPct.linkedActionsSummary.progressPercent, 50);

  // 3) Task indicator by targetTaskCount = 2
  const countGoal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Concluir 2 Entregaveis',
    objectiveId,
    goalType: 'task_indicator',
    targetTaskCount: 2,
  });
  assert.equal(countGoal.status, 201);
  assert.equal(countGoal.json.goalType, 'task_indicator');
  assert.equal(countGoal.json.progressSource, 'activities');
  assert.equal(countGoal.json.targetTaskCount, 2);

  await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Entregavel 1',
    goalId: countGoal.json.id,
    status: 'done',
  });
  goalsGet = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  let fetchedCount = goalsGet.json.goals.find((g) => g.id === countGoal.json.id);
  assert.equal(Number(fetchedCount.currentValue), 50);

  await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Entregavel 2',
    goalId: countGoal.json.id,
    status: 'done',
  });
  goalsGet = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  fetchedCount = goalsGet.json.goals.find((g) => g.id === countGoal.json.id);
  assert.equal(Number(fetchedCount.currentValue), 100);
  assert.equal(fetchedCount.status, 'atingida');

  // 4) Task indicator by targetActionId
  const specificGoal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Concluir Marco Especifico',
    objectiveId,
    goalType: 'task_indicator',
  });
  assert.equal(specificGoal.status, 201);

  const actOther = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Tarefa Secundaria',
    goalId: specificGoal.json.id,
    status: 'done',
  });
  const actTarget = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Tarefa Alvo Principal',
    goalId: specificGoal.json.id,
    status: 'in_progress',
    completionPercent: 60,
  });
  assert.equal(actOther.status, 201);
  assert.equal(actTarget.status, 201);

  const updSpecific = await api('PUT', `/api/companies/${companyId}/goals/${specificGoal.json.id}`, {
    targetActionId: actTarget.json.id,
  });
  assert.equal(updSpecific.status, 200);
  assert.equal(updSpecific.json.targetActionId, actTarget.json.id);
  assert.equal(Number(updSpecific.json.currentValue), 60);

  // Bidirectional protection: updating indicator target & batch entries must NOT overwrite pctGoal (activities)
  const updInd = await api('PUT', `/api/companies/${companyId}/indicators/${indicatorId}`, {
    targetValue: 2000,
  });
  assert.equal(updInd.status, 200);

  const batchRes = await api('POST', `/api/companies/${companyId}/entries/batch`, {
    entries: [{ indicatorId, year: 2026, month: 3, value: 1500 }],
  });
  assert.equal(batchRes.status, 200);

  goalsGet = await api<{ goals: any[] }>('GET', `/api/companies/${companyId}/goals`);
  const pctAfterEntries = goalsGet.json.goals.find((g) => g.id === pctGoal.json.id);
  const incAfterEntries = goalsGet.json.goals.find((g) => g.id === incGoal.json.id);
  // Metric goal updated by entries (1500 / 2000)
  assert.equal(Number(incAfterEntries.currentValue), 1500);
  assert.equal(Number(incAfterEntries.targetValue), 2000);
  // Activities goal completely untouched by indicator/entry sync!
  assert.equal(Number(pctAfterEntries.currentValue), 40);
  assert.equal(Number(pctAfterEntries.targetValue), 80);
});

test('F5 (D4): cascade triggers on POST /bsc/objectives inline, mindmaps/transform, simulations/transform-plan, initial-analysis/apply', async () => {
  // 1) POST /bsc/objectives with inline createGoal + createActionTitle
  const inlineObj = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo Inline F5',
    perspective: 'aprendizado',
    createGoal: {
      name: 'Meta Inline Atividades',
      goalType: 'target_percent',
      targetPercent: 50,
    },
    createActionTitle: 'Acao Inline Inicial',
  });
  assert.equal(inlineObj.status, 201);
  assert.equal(inlineObj.json.progressPercent, 0);

  // Complete the inline action and verify roll-up
  const acts = await api<any[]>('GET', `/api/companies/${companyId}/action-plans`);
  const inlineAct = acts.json.find(
    (a) => a.objectiveId === inlineObj.json.id && a.title === 'Acao Inline Inicial'
  );
  assert.ok(inlineAct);
  await api('PUT', `/api/companies/${companyId}/action-plans/${inlineAct.id}`, {
    status: 'done',
  });
  const bscAfterInline = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const objAfterInline = bscAfterInline.json.objectives.find((o) => o.id === inlineObj.json.id);
  assert.equal(objAfterInline.progressPercent, 100);
  assert.equal(objAfterInline.status, 'concluido');

  // 2) Mind map transform
  const maps = await api<any[]>('GET', `/api/companies/${companyId}/mindmaps`);
  assert.ok(maps.json.length > 0);
  const mapId = maps.json[0].id;
  const mmObjRes = await api<{ created: { entityId: number }[] }>(
    'POST',
    `/api/companies/${companyId}/mindmaps/${mapId}/transform`,
    {
      targetType: 'objective',
      perspective: 'processos',
      items: [{ nodeId: 'root-node', title: 'Objetivo Transformado MM' }],
    }
  );
  assert.equal(mmObjRes.status, 201);
  const mmObjId = mmObjRes.json.created[0].entityId;

  const mmActRes = await api(
    'POST',
    `/api/companies/${companyId}/mindmaps/${mapId}/transform`,
    {
      targetType: 'action_plan',
      objectiveId: mmObjId,
      items: [{ nodeId: 'root-node', title: 'Acao MM' }],
    }
  );
  assert.equal(mmActRes.status, 201);
  const bscAfterMm = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const mmObj = bscAfterMm.json.objectives.find((o) => o.id === mmObjId);
  assert.equal(mmObj.status, 'nao_iniciado'); // orphan action at 0% updated status from em_andamento -> nao_iniciado

  // 3) Simulation transform-plan
  const simRes = await api<{ createdObjectiveIds: number[]; createdGoalIds: number[] }>(
    'POST',
    `/api/companies/${companyId}/simulations/1/transform-plan`,
    {
      scenarioName: 'Cenario Expansao',
      objectives: [{ name: 'Objetivo Simulado', perspective: 'financeira' }],
      goals: [{ name: 'Meta Simulada', initialValue: 0, targetValue: 100 }],
      actions: [],
    }
  );
  assert.equal(simRes.status, 201);
  const simObjId = simRes.json.createdObjectiveIds[0];
  const bscAfterSim = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const simObj = bscAfterSim.json.objectives.find((o) => o.id === simObjId);
  assert.equal(simObj.status, 'nao_iniciado'); // goal at 0% updated status from em_andamento -> nao_iniciado

  // 4) Initial analysis apply
  const applyRes = await api('POST', `/api/companies/${companyId}/initial-analysis/apply`, {
    input: {
      ...DEFAULT_INITIAL_ANALYSIS_INPUT,
      monthlyRevenue: 50000,
      desiredProfit: 15000,
      fixedExpenses: 20000,
      cmvOrDirectCost: 20000,
    },
    year: 2026,
    month: 3,
    syncIndicatorsAndEntries: true,
    syncDiagnostics: false,
    syncMindMap: false,
    syncGoalsAndActions: true,
  });
  assert.equal(applyRes.status, 200);
  assert.ok(applyRes.json.summary.goalsCreated >= 1);
});

test('F6 (D8): partial PUT /goals/:id preserves omitted fields & propagates objectiveId; PUT /action-plans/:id handles leaving done & clearing goalId; PUT /goals/:id/progress uses tx', async () => {
  const objA = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo A F6',
    perspective: 'financeira',
  });
  const objB = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo B F6',
    perspective: 'clientes',
  });
  const ind = await api('POST', `/api/companies/${companyId}/indicators`, {
    code: `IND_F6_${Date.now()}`,
    name: 'Indicador F6',
    category: 'Financeiro',
    perspective: 'financeira',
    unit: 'decimal',
    type: 'manual',
    direction: 'higher_better',
    targetValue: 100,
  });
  await api('POST', `/api/companies/${companyId}/entries/batch`, {
    entries: [
      { indicatorId: ind.json.id, year: 2026, month: 1, value: 30 },
      { indicatorId: ind.json.id, year: 2026, month: 2, value: 50 },
    ],
  });

  // Create metric goal in snapshot mode linked to objA and ind
  const goal = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Meta F6 Original',
    objectiveId: objA.json.id,
    indicatorId: ind.json.id,
    goalType: 'increase',
    initialValue: 0,
    targetValue: 100,
    trackingMode: 'snapshot',
    startDate: '2026-01-01',
  });
  assert.equal(goal.status, 201);
  assert.equal(Number(goal.json.currentValue), 50);

  // Create action linked to goal (inherits objA)
  const act = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Acao F6 Vinculada',
    goalId: goal.json.id,
    status: 'done',
    checklist: [
      { id: 'c1', text: 'Passo 1', done: true },
      { id: 'c2', text: 'Passo 2', done: false },
    ],
  });
  assert.equal(act.status, 201);
  assert.equal(act.json.objectiveId, objA.json.id);
  assert.equal(act.json.completionPercent, 100);

  // 1) Partial PUT /goals/:id with only { name } MUST preserve objectiveId, indicatorId, goalType, trackingMode
  const partialName = await api('PUT', `/api/companies/${companyId}/goals/${goal.json.id}`, {
    name: 'Meta F6 Renomeada',
  });
  assert.equal(partialName.status, 200);
  assert.equal(partialName.json.name, 'Meta F6 Renomeada');
  assert.equal(partialName.json.objectiveId, objA.json.id);
  assert.equal(partialName.json.indicatorId, ind.json.id);
  assert.equal(partialName.json.goalType, 'increase');
  assert.equal(partialName.json.trackingMode, 'snapshot');

  // 2) PUT /goals/:id changing objectiveId -> objB propagates to linked action_plans AND changing trackingMode to cumulative recomputes currentValue (30 + 50 = 80)
  const movedGoal = await api('PUT', `/api/companies/${companyId}/goals/${goal.json.id}`, {
    objectiveId: objB.json.id,
    trackingMode: 'cumulative',
  });
  assert.equal(movedGoal.status, 200);
  assert.equal(movedGoal.json.objectiveId, objB.json.id);
  assert.equal(Number(movedGoal.json.currentValue), 80);

  const actsAfterMove = await api<any[]>('GET', `/api/companies/${companyId}/action-plans`);
  const movedAct = actsAfterMove.json.find((a) => a.id === act.json.id);
  assert.equal(movedAct.objectiveId, objB.json.id);

  // 3) PUT /action-plans/:id leaving 'done' without completionPercent recalculates from checklist (1/2 = 50%)
  const leftDone = await api('PUT', `/api/companies/${companyId}/action-plans/${act.json.id}`, {
    status: 'in_progress',
  });
  assert.equal(leftDone.status, 200);
  assert.equal(leftDone.json.status, 'in_progress');
  assert.equal(leftDone.json.completionPercent, 50);

  // 4) PUT /action-plans/:id clearing goalId without objectiveId clears inherited objectiveId
  const clearedBoth = await api('PUT', `/api/companies/${companyId}/action-plans/${act.json.id}`, {
    goalId: null,
  });
  assert.equal(clearedBoth.status, 200);
  assert.equal(clearedBoth.json.goalId, null);
  assert.equal(clearedBoth.json.objectiveId, null);

  // Re-link to goal, then clear goalId while explicitly keeping objectiveId = objA
  await api('PUT', `/api/companies/${companyId}/action-plans/${act.json.id}`, {
    goalId: goal.json.id,
  });
  const keepDirectObj = await api('PUT', `/api/companies/${companyId}/action-plans/${act.json.id}`, {
    goalId: null,
    objectiveId: objA.json.id,
  });
  assert.equal(keepDirectObj.status, 200);
  assert.equal(keepDirectObj.json.goalId, null);
  assert.equal(keepDirectObj.json.objectiveId, objA.json.id);

  // 5) PUT /goals/:id/progress executes recomputeGoalSummary in tx and updates parent objective
  const progRes = await api<{ goal: any }>(
    'PUT',
    `/api/companies/${companyId}/goals/${goal.json.id}/progress`,
    {
      year: 2026,
      month: 3,
      value: 20,
      notes: 'Marco concluido',
    }
  );
  assert.equal(progRes.status, 200);
  // Cumulative: 30 + 50 + 20 = 100 -> atingida
  assert.equal(Number(progRes.json.goal.currentValue), 100);
  assert.equal(progRes.json.goal.status, 'atingida');

  const bscFinal = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const objBFinal = bscFinal.json.objectives.find((o) => o.id === objB.json.id);
  assert.equal(objBFinal.progressPercent, 100);
  assert.equal(objBFinal.status, 'concluido');
});

test('F6.2B: losing last goal or orphan action resets objective to 0% / nao_iniciado, manual 0% objective preserves status, and partial action PUT avoids spurious MOVE audit', async () => {
  // 0) Objective created without KRs with status 'em_andamento' preserves 'em_andamento'
  const manualObj = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Objetivo Manual Sem KRs F6.2B',
    perspective: 'financeira',
    status: 'em_andamento',
  });
  assert.equal(manualObj.status, 201);
  assert.equal(manualObj.json.progressPercent, 0);
  assert.equal(manualObj.json.status, 'em_andamento');

  // 1) PUT /goals/:id moving sole goal (100%) from obj1 to obj2
  const obj1 = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Obj1 Unica Meta F6.2B',
    perspective: 'financeira',
  });
  const obj2 = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Obj2 Destino F6.2B',
    perspective: 'clientes',
  });
  assert.equal(obj1.status, 201);
  assert.equal(obj2.status, 201);

  const gMove = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Unica Meta 100% F6.2B',
    objectiveId: obj1.json.id,
    goalType: 'increase',
    progressSource: 'metric',
    initialValue: 0,
    currentValue: 100,
    targetValue: 100,
  });
  assert.equal(gMove.status, 201);

  let bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  let o1 = bsc.json.objectives.find((o) => o.id === obj1.json.id);
  let o2 = bsc.json.objectives.find((o) => o.id === obj2.json.id);
  assert.equal(o1.progressPercent, 100);
  assert.equal(o1.status, 'concluido');
  assert.equal(o2.progressPercent, 0);

  const movedRes = await api('PUT', `/api/companies/${companyId}/goals/${gMove.json.id}`, {
    objectiveId: obj2.json.id,
  });
  assert.equal(movedRes.status, 200);

  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  o1 = bsc.json.objectives.find((o) => o.id === obj1.json.id);
  o2 = bsc.json.objectives.find((o) => o.id === obj2.json.id);
  assert.equal(o1.progressPercent, 0);
  assert.equal(o1.status, 'nao_iniciado');
  assert.equal(o2.progressPercent, 100);
  assert.equal(o2.status, 'concluido');

  // 2A) PUT /goals/:id { objectiveId: null } on sole goal
  const unlinkGoalRes = await api('PUT', `/api/companies/${companyId}/goals/${gMove.json.id}`, {
    objectiveId: null,
  });
  assert.equal(unlinkGoalRes.status, 200);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  o2 = bsc.json.objectives.find((o) => o.id === obj2.json.id);
  assert.equal(o2.progressPercent, 0);
  assert.equal(o2.status, 'nao_iniciado');

  // 2B) DELETE /goals/:id on sole goal
  const objDelGoal = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Obj Delete Sole Goal F6.2B',
    perspective: 'processos',
  });
  const gDel = await api('POST', `/api/companies/${companyId}/goals`, {
    name: 'Meta Para Deletar F6.2B',
    objectiveId: objDelGoal.json.id,
    goalType: 'increase',
    progressSource: 'metric',
    initialValue: 0,
    currentValue: 100,
    targetValue: 100,
  });
  assert.equal(gDel.status, 201);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  assert.equal(bsc.json.objectives.find((o) => o.id === objDelGoal.json.id).progressPercent, 100);

  const delGoalRes = await api('DELETE', `/api/companies/${companyId}/goals/${gDel.json.id}`);
  assert.equal(delGoalRes.status, 200);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const oDelGoalAfter = bsc.json.objectives.find((o) => o.id === objDelGoal.json.id);
  assert.equal(oDelGoalAfter.progressPercent, 0);
  assert.equal(oDelGoalAfter.status, 'nao_iniciado');

  // 3A) PUT /action-plans/:id { objectiveId: null } on sole orphan action
  const objOrphanUnlink = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Obj Unlink Sole Orphan F6.2B',
    perspective: 'aprendizado',
  });
  const actOrphan1 = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Unica Acao Orfa Unlink F6.2B',
    objectiveId: objOrphanUnlink.json.id,
    goalId: null,
    status: 'done',
  });
  assert.equal(actOrphan1.status, 201);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  assert.equal(bsc.json.objectives.find((o) => o.id === objOrphanUnlink.json.id).progressPercent, 100);

  const unlinkActRes = await api('PUT', `/api/companies/${companyId}/action-plans/${actOrphan1.json.id}`, {
    objectiveId: null,
  });
  assert.equal(unlinkActRes.status, 200);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const oOrphanUnlinkAfter = bsc.json.objectives.find((o) => o.id === objOrphanUnlink.json.id);
  assert.equal(oOrphanUnlinkAfter.progressPercent, 0);
  assert.equal(oOrphanUnlinkAfter.status, 'nao_iniciado');

  // 3B) DELETE /action-plans/:id on sole orphan action
  const objOrphanDel = await api('POST', `/api/companies/${companyId}/bsc/objectives`, {
    name: 'Obj Delete Sole Orphan F6.2B',
    perspective: 'aprendizado',
  });
  const actOrphan2 = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Unica Acao Orfa Delete F6.2B',
    objectiveId: objOrphanDel.json.id,
    goalId: null,
    status: 'done',
  });
  assert.equal(actOrphan2.status, 201);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  assert.equal(bsc.json.objectives.find((o) => o.id === objOrphanDel.json.id).progressPercent, 100);

  const delActRes = await api('DELETE', `/api/companies/${companyId}/action-plans/${actOrphan2.json.id}`);
  assert.equal(delActRes.status, 200);
  bsc = await api<{ objectives: any[] }>('GET', `/api/companies/${companyId}/bsc`);
  const oOrphanDelAfter = bsc.json.objectives.find((o) => o.id === objOrphanDel.json.id);
  assert.equal(oOrphanDelAfter.progressPercent, 0);
  assert.equal(oOrphanDelAfter.status, 'nao_iniciado');

  // 4) Partial PUT /action-plans/:id { title } on 'done' task does NOT generate spurious 'MOVE' audit_log
  const actAudit = await api('POST', `/api/companies/${companyId}/action-plans`, {
    title: 'Tarefa Done Auditoria Minor1',
    status: 'done',
  });
  assert.equal(actAudit.status, 201);

  const countMoves = async () => {
    const row = await dataAdapter.queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM audit_logs WHERE company_id = ? AND entity = 'action_plan' AND action = 'MOVE'`,
      [companyId]
    );
    return Number(row?.c ?? 0);
  };

  const beforeMoveCount = await countMoves();
  const partialTitleRes = await api('PUT', `/api/companies/${companyId}/action-plans/${actAudit.json.id}`, {
    title: 'Tarefa Done Renomeada Minor1',
  });
  assert.equal(partialTitleRes.status, 200);
  assert.equal(partialTitleRes.json.status, 'done');
  assert.equal(partialTitleRes.json.completionPercent, 100);
  assert.equal(await countMoves(), beforeMoveCount);

  const explicitMoveRes = await api('PUT', `/api/companies/${companyId}/action-plans/${actAudit.json.id}`, {
    status: 'in_progress',
  });
  assert.equal(explicitMoveRes.status, 200);
  assert.equal(explicitMoveRes.json.status, 'in_progress');
  assert.equal(await countMoves(), beforeMoveCount + 1);
});
