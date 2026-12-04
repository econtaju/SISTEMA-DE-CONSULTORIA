import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActionPlan, Goal, StrategicObjective } from '../types.ts';
import {
  buildOkrCascadeFlowGraph,
  computeKeyResultProgress,
  computeObjectiveProgress,
  isActivityDrivenGoal,
  resolveEffectiveGoalType,
} from './okrCascadeEngine.ts';

function makeObjective(overrides: Partial<StrategicObjective> = {}): StrategicObjective {
  return {
    id: 1,
    companyId: 1,
    name: 'Aumentar Receita Recorrente',
    description: '',
    perspective: 'financeira',
    department: 'Comercial',
    justification: '',
    ownerName: 'Leonardo',
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    priority: 'alta',
    status: 'em_andamento',
    weight: 25,
    initiatives: [],
    createdAt: '2026-01-01',
    ...overrides,
  };
}

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 10,
    companyId: 1,
    name: 'Fechar 20 novos contratos',
    objectiveId: 1,
    indicatorId: null,
    initialValue: 0,
    currentValue: 10,
    targetValue: 20,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 10,
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    monthlyTargets: {},
    trackingMode: 'cumulative',
    progressSource: 'activities',
    ownerName: 'Leonardo',
    priority: 'alta',
    direction: 'higher_better',
    status: 'no_prazo',
    notes: '',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

function makeAction(overrides: Partial<ActionPlan> = {}): ActionPlan {
  return {
    id: 100,
    companyId: 1,
    title: 'Treinar equipe de vendas',
    what: '',
    why: '',
    whereText: '',
    whenDate: '2026-06-30',
    who: 'Carlos',
    how: '',
    howMuch: 0,
    objectiveId: 1,
    indicatorId: null,
    goalId: 10,
    diagnosticId: null,
    meetingId: null,
    priority: 'alta',
    startDate: '2026-01-10',
    dueDate: '2026-06-30',
    completionPercent: 0,
    checklist: [],
    attachments: [],
    notes: '',
    status: 'todo',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

test('computeKeyResultProgress computes roll-up from linked activities in activities mode', () => {
  const kr = makeGoal({ progressSource: 'activities' });
  const actions = [
    makeAction({ id: 100, status: 'done', completionPercent: 100 }),
    makeAction({ id: 101, status: 'in_progress', completionPercent: 50 }),
  ];

  const summary = computeKeyResultProgress(kr, actions);
  assert.equal(summary.activitiesTotal, 2);
  assert.equal(summary.activitiesDone, 1);
  assert.equal(summary.progressPercent, 75);
  assert.equal(summary.status, 'no_prazo');
});

test('computeObjectiveProgress aggregates progress bottom-up from KRs', () => {
  const obj = makeObjective({ id: 1 });
  const kr1 = makeGoal({ id: 10, objectiveId: 1, progressSource: 'activities' });
  const kr2 = makeGoal({
    id: 11,
    objectiveId: 1,
    progressSource: 'metric',
    initialValue: 0,
    currentValue: 50,
    targetValue: 100,
  });
  const actions = [
    makeAction({ id: 100, goalId: 10, status: 'done', completionPercent: 100 }),
  ];

  const summary = computeObjectiveProgress(obj, [kr1, kr2], actions);
  // kr1 = 100%, kr2 = 50% -> average 75%
  assert.equal(summary.progressPercent, 75);
  assert.equal(summary.status, 'em_andamento');
});

test('buildOkrCascadeFlowGraph builds connected perspective -> objective -> KR -> activity nodes and edges', () => {
  const obj = makeObjective({ id: 1, perspective: 'financeira' });
  const kr = makeGoal({ id: 10, objectiveId: 1, progressSource: 'activities' });
  const act = makeAction({ id: 100, goalId: 10, status: 'done', completionPercent: 100 });

  const { nodes, edges } = buildOkrCascadeFlowGraph({
    objectives: [obj],
    goals: [kr],
    actions: [act],
  });

  assert.equal(nodes.length, 4); // perspective + objective + kr + activity
  assert.equal(edges.length, 3);
  assert.ok(nodes.some((n) => n.id === 'persp-financeira'));
  assert.ok(nodes.some((n) => n.id === 'obj-1' && n.data.progressPercent === 100));
  assert.ok(nodes.some((n) => n.id === 'kr-10' && n.data.progressPercent === 100));
  assert.ok(nodes.some((n) => n.id === 'act-100' && n.data.progressPercent === 100));
});

test('resolveEffectiveGoalType prioritizes explicit goalType and preserves legacy fallback', () => {
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: 'decrease', progressSource: 'activities', direction: 'higher_better' })
    ),
    'decrease'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'activities', targetValue: 20 })
    ),
    'task_indicator'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'activities', targetPercent: 80 })
    ),
    'target_percent'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'metric', targetTaskCount: 3 })
    ),
    'task_indicator'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'metric', direction: 'lower_better' })
    ),
    'decrease'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'metric', direction: 'target_range' })
    ),
    'target_range'
  );
  assert.equal(
    resolveEffectiveGoalType(
      makeGoal({ goalType: null, progressSource: 'metric', direction: 'higher_better' })
    ),
    'increase'
  );
});

test('computeKeyResultProgress handles increase type and tracks linked actions without altering numeric progress', () => {
  const kr = makeGoal({
    goalType: 'increase',
    progressSource: 'metric',
    initialValue: 100,
    currentValue: 150,
    targetValue: 200,
  });
  const actions = [
    makeAction({ id: 1, status: 'done', completionPercent: 100 }),
    makeAction({ id: 2, status: 'in_progress', completionPercent: 40 }),
  ];

  const summary = computeKeyResultProgress(kr, actions);
  assert.equal(summary.goalType, 'increase');
  assert.equal(summary.progressPercent, 50);
  assert.equal(summary.status, 'atencao');
  assert.equal(summary.activitiesTotal, 2);
  assert.equal(summary.activitiesDone, 1);
  assert.equal(summary.activitiesAvgPercent, 70);
  assert.equal(summary.linkedActionsSummary.progressPercent, 70);
  assert.equal(summary.linkedActionsSummary.status, 'no_prazo');

  const achieved = computeKeyResultProgress(
    makeGoal({ goalType: 'increase', progressSource: 'metric', initialValue: 100, currentValue: 220, targetValue: 200 }),
    []
  );
  assert.equal(achieved.progressPercent, 100);
  assert.equal(achieved.status, 'atingida');

  const nullCurrent = computeKeyResultProgress(
    makeGoal({ goalType: 'increase', progressSource: 'metric', initialValue: 100, currentValue: null, targetValue: 200 }),
    actions
  );
  assert.equal(nullCurrent.progressPercent, 0);
  assert.equal(nullCurrent.status, 'atencao');
});

test('computeKeyResultProgress handles decrease type and preserves currentValue = null as 0% (D1)', () => {
  const kr = makeGoal({
    goalType: 'decrease',
    progressSource: 'metric',
    direction: 'lower_better',
    initialValue: 50,
    currentValue: 30,
    targetValue: 10,
  });
  const summary = computeKeyResultProgress(kr, [
    makeAction({ id: 1, status: 'done', completionPercent: 100 }),
  ]);
  assert.equal(summary.goalType, 'decrease');
  assert.equal(summary.progressPercent, 50);
  assert.equal(summary.status, 'atencao');
  assert.equal(summary.activitiesTotal, 1);
  assert.equal(summary.activitiesDone, 1);
  assert.equal(summary.activitiesAvgPercent, 100);

  // Critical D1 edge case: null currentValue in decrease must NOT be coerced to 0
  const nullCurrent = computeKeyResultProgress(
    makeGoal({
      goalType: 'decrease',
      progressSource: 'metric',
      direction: 'lower_better',
      initialValue: 50,
      currentValue: null,
      targetValue: 10,
    }),
    []
  );
  assert.equal(nullCurrent.progressPercent, 0);
  assert.equal(nullCurrent.status, 'atencao');

  // Target = 0
  const zeroTarget = computeKeyResultProgress(
    makeGoal({
      goalType: 'decrease',
      progressSource: 'metric',
      direction: 'lower_better',
      initialValue: 20,
      currentValue: 10,
      targetValue: 0,
    }),
    []
  );
  assert.equal(zeroTarget.progressPercent, 50);
  assert.equal(
    computeKeyResultProgress(
      makeGoal({
        goalType: 'decrease',
        progressSource: 'metric',
        direction: 'lower_better',
        initialValue: 20,
        currentValue: 0,
        targetValue: 0,
      }),
      []
    ).progressPercent,
    100
  );
});

test('computeKeyResultProgress handles target_range type cleanly', () => {
  const inRange = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_range',
      progressSource: 'metric',
      direction: 'target_range',
      currentValue: 32,
      targetValue: 32,
      rangeMin: 25,
      rangeMax: 40,
    }),
    []
  );
  assert.equal(inRange.progressPercent, 100);
  assert.equal(inRange.status, 'atingida');

  const outOfRange = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_range',
      progressSource: 'metric',
      direction: 'target_range',
      currentValue: 15,
      targetValue: 32,
      rangeMin: 25,
      rangeMax: 40,
    }),
    []
  );
  assert.ok(outOfRange.progressPercent < 100);

  const nullRange = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_range',
      progressSource: 'metric',
      direction: 'target_range',
      currentValue: null,
      targetValue: 32,
      rangeMin: 25,
      rangeMax: 40,
    }),
    []
  );
  assert.equal(nullRange.progressPercent, 0);
  assert.equal(nullRange.status, 'atencao');
});

test('computeKeyResultProgress handles task_indicator across average, targetActionId and targetTaskCount', () => {
  // 1) Average fallback with 0 tasks -> 0%, no_prazo
  const empty = computeKeyResultProgress(
    makeGoal({ goalType: 'task_indicator', progressSource: 'activities' }),
    []
  );
  assert.equal(empty.progressPercent, 0);
  assert.equal(empty.status, 'no_prazo');

  // 2) Done with low completionPercent still counts as 100%
  const doneOverride = computeKeyResultProgress(
    makeGoal({ goalType: 'task_indicator', progressSource: 'activities' }),
    [makeAction({ id: 1, status: 'done', completionPercent: 30 })]
  );
  assert.equal(doneOverride.progressPercent, 100);
  assert.equal(doneOverride.status, 'atingida');

  // 3) targetActionId tracks specific linked action
  const targetActGoal = makeGoal({
    goalType: 'task_indicator',
    progressSource: 'activities',
    targetActionId: 202,
  });
  const actsForTarget = [
    makeAction({ id: 201, status: 'done', completionPercent: 100 }),
    makeAction({ id: 202, status: 'in_progress', completionPercent: 60 }),
  ];
  const byTargetAction = computeKeyResultProgress(targetActGoal, actsForTarget);
  assert.equal(byTargetAction.progressPercent, 60);
  assert.equal(byTargetAction.status, 'atencao');

  const doneTargetAction = computeKeyResultProgress(targetActGoal, [
    makeAction({ id: 201, status: 'todo', completionPercent: 0 }),
    makeAction({ id: 202, status: 'done', completionPercent: 100 }),
  ]);
  assert.equal(doneTargetAction.progressPercent, 100);
  assert.equal(doneTargetAction.status, 'atingida');

  // Missing targetActionId falls back cleanly
  const missingTargetAction = computeKeyResultProgress(
    makeGoal({ goalType: 'task_indicator', progressSource: 'activities', targetActionId: 999 }),
    actsForTarget
  );
  assert.equal(missingTargetAction.progressPercent, 80);

  // 4) targetTaskCount
  const countGoal = makeGoal({
    goalType: 'task_indicator',
    progressSource: 'activities',
    targetTaskCount: 4,
  });
  const partialCount = computeKeyResultProgress(countGoal, [
    makeAction({ id: 1, status: 'done', completionPercent: 100 }),
    makeAction({ id: 2, status: 'in_progress', completionPercent: 60 }),
  ]);
  assert.equal(partialCount.progressPercent, 40);
  assert.equal(partialCount.status, 'atencao');

  const reachedCount = computeKeyResultProgress(countGoal, [
    makeAction({ id: 1, status: 'done', completionPercent: 100 }),
    makeAction({ id: 2, status: 'done', completionPercent: 100 }),
    makeAction({ id: 3, status: 'done', completionPercent: 100 }),
    makeAction({ id: 4, status: 'done', completionPercent: 100 }),
    makeAction({ id: 5, status: 'todo', completionPercent: 0 }),
  ]);
  assert.equal(reachedCount.progressPercent, 100);
  assert.equal(reachedCount.status, 'atingida');
});

test('computeKeyResultProgress handles target_percent with custom target, fallback, zero guard and metric fallback', () => {
  // Custom targetPercent: 80%
  const goal80 = makeGoal({
    goalType: 'target_percent',
    progressSource: 'activities',
    targetPercent: 80,
    targetValue: 80,
  });
  const half = computeKeyResultProgress(goal80, [
    makeAction({ id: 1, status: 'in_progress', completionPercent: 40 }),
  ]);
  assert.equal(half.progressPercent, 50);
  assert.equal(half.status, 'atencao');

  const hit = computeKeyResultProgress(goal80, [
    makeAction({ id: 1, status: 'in_progress', completionPercent: 80 }),
  ]);
  assert.equal(hit.progressPercent, 100);
  assert.equal(hit.status, 'atingida');

  const clamped = computeKeyResultProgress(goal80, [
    makeAction({ id: 1, status: 'done', completionPercent: 100 }),
  ]);
  assert.equal(clamped.progressPercent, 100);

  // Fallback to targetValue when targetPercent is null
  const fallbackTarget = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: null,
      targetValue: 50,
    }),
    [makeAction({ id: 1, status: 'in_progress', completionPercent: 35 })]
  );
  assert.equal(fallbackTarget.progressPercent, 70);
  assert.equal(fallbackTarget.status, 'no_prazo');

  // targetValue <= 0 guard -> defaults safely to 100 (no NaN / division by zero)
  const zeroTarget = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: null,
      targetValue: 0,
    }),
    [makeAction({ id: 1, status: 'in_progress', completionPercent: 50 })]
  );
  assert.equal(zeroTarget.progressPercent, 50);

  const negativeTarget = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: null,
      targetValue: -10,
    }),
    [makeAction({ id: 1, status: 'in_progress', completionPercent: 50 })]
  );
  assert.equal(negativeTarget.progressPercent, 50);

  // Zero linked tasks -> 0%, no_prazo
  const noTasks = computeKeyResultProgress(goal80, []);
  assert.equal(noTasks.progressPercent, 0);
  assert.equal(noTasks.status, 'no_prazo');

  // Metric mode with indicatorId and 0 activities
  const metricTargetPercent = computeKeyResultProgress(
    makeGoal({
      goalType: 'target_percent',
      progressSource: 'metric',
      indicatorId: 5,
      initialValue: 0,
      currentValue: 40,
      targetPercent: 80,
      targetValue: 80,
    }),
    []
  );
  assert.equal(metricTargetPercent.progressPercent, 50);
  assert.equal(isActivityDrivenGoal(metricTargetPercent.goal, 0), false);
});

test('computeObjectiveProgress mixes all goal types and updates status for orphanActions', () => {
  const obj = makeObjective({ id: 1, status: 'nao_iniciado' });
  const goals: Goal[] = [
    makeGoal({
      id: 10,
      objectiveId: 1,
      goalType: 'increase',
      progressSource: 'metric',
      initialValue: 0,
      currentValue: 100,
      targetValue: 100,
    }),
    makeGoal({
      id: 11,
      objectiveId: 1,
      goalType: 'decrease',
      progressSource: 'metric',
      direction: 'lower_better',
      initialValue: 100,
      currentValue: 50,
      targetValue: 0,
    }),
    makeGoal({
      id: 12,
      objectiveId: 1,
      goalType: 'task_indicator',
      progressSource: 'activities',
      targetTaskCount: 2,
    }),
    makeGoal({
      id: 13,
      objectiveId: 1,
      goalType: 'target_percent',
      progressSource: 'activities',
      targetPercent: 50,
    }),
  ];
  const actions: ActionPlan[] = [
    makeAction({ id: 101, goalId: 12, status: 'done', completionPercent: 100 }), // kr12 = 50%
    makeAction({ id: 102, goalId: 13, status: 'in_progress', completionPercent: 50 }), // kr13 = 100%
  ];
  const mixed = computeObjectiveProgress(obj, goals, actions);
  // (100 + 50 + 50 + 100) / 4 = 75%
  assert.equal(mixed.progressPercent, 75);
  assert.equal(mixed.status, 'em_andamento');

  // Orphan actions only (no KRs)
  const orphanObj = makeObjective({ id: 2, status: 'nao_iniciado' });
  const orphanRes = computeObjectiveProgress(orphanObj, [], [
    makeAction({ id: 201, objectiveId: 2, goalId: null, status: 'done', completionPercent: 100 }),
  ]);
  assert.equal(orphanRes.progressPercent, 100);
  assert.equal(orphanRes.status, 'concluido');

  // Any KR em_atraso marks objective em_risco
  const atRiskObj = makeObjective({ id: 3, status: 'em_andamento' });
  const riskRes = computeObjectiveProgress(
    atRiskObj,
    [
      makeGoal({ id: 30, objectiveId: 3, goalType: 'increase', progressSource: 'metric', initialValue: 0, currentValue: 100, targetValue: 100 }),
      makeGoal({ id: 31, objectiveId: 3, goalType: 'task_indicator', progressSource: 'activities' }),
    ],
    [makeAction({ id: 301, goalId: 31, status: 'in_progress', completionPercent: 20 })]
  );
  assert.equal(riskRes.status, 'em_risco');

  // buildOkrCascadeFlowGraph exposes goalType and effective progressSource
  const graph = buildOkrCascadeFlowGraph({
    objectives: [obj],
    goals: [goals[2]],
    actions: [actions[0]],
  });
  const krNode = graph.nodes.find((n) => n.id === 'kr-12');
  assert.ok(krNode);
  assert.equal(krNode.data.goalType, 'task_indicator');
  assert.equal(krNode.data.progressSource, 'activities');
});

test('computeObjectiveProgress resets progressPercent to 0 when no KRs or orphan actions remain while preserving manual status on 0% objectives (F6.2B)', () => {
  const formerlyDone = makeObjective({ id: 1, progressPercent: 100, status: 'concluido' });
  const resDone = computeObjectiveProgress(formerlyDone, [], []);
  assert.equal(resDone.progressPercent, 0);
  assert.equal(resDone.status, 'nao_iniciado');

  const formerlyInProgress = makeObjective({ id: 2, progressPercent: 45, status: 'em_andamento' });
  const resInProgress = computeObjectiveProgress(formerlyInProgress, [], []);
  assert.equal(resInProgress.progressPercent, 0);
  assert.equal(resInProgress.status, 'nao_iniciado');

  const brandNewManual = makeObjective({ id: 3, progressPercent: 0, status: 'em_andamento' });
  const resBrandNew = computeObjectiveProgress(brandNewManual, [], []);
  assert.equal(resBrandNew.progressPercent, 0);
  assert.equal(resBrandNew.status, 'em_andamento');

  const graph = buildOkrCascadeFlowGraph({
    objectives: [formerlyDone],
    goals: [],
    actions: [],
  });
  const objNode = graph.nodes.find((n) => n.id === 'obj-1');
  assert.ok(objNode);
  assert.equal(objNode.data.progressPercent, 0);
  assert.equal(objNode.data.statusLabel, 'Não iniciado');
});
