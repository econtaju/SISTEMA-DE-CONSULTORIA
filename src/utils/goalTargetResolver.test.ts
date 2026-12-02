import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTargetConsolidationPlan,
  resolveUnifiedIndicatorTarget,
} from './goalTargetResolver';

test('resolveUnifiedIndicatorTarget prioritizes monthly goal target > goal target > indicator target', () => {
  const indicator = { id: 10, targetValue: 100000 };
  const goals = [
    {
      id: 1,
      indicatorId: 10,
      name: 'Meta Faturamento 2026',
      targetValue: 120000,
      monthlyTargets: { '2026-03': 135000 },
      updatedAt: '2026-03-01T10:00:00Z',
    },
  ];

  const mar = resolveUnifiedIndicatorTarget(indicator, goals, 2026, 3);
  assert.equal(mar.value, 135000);
  assert.equal(mar.source, 'goal_monthly');
  assert.equal(mar.goalId, 1);

  const apr = resolveUnifiedIndicatorTarget(indicator, goals, 2026, 4);
  assert.equal(apr.value, 120000);
  assert.equal(apr.source, 'goal_target');
  assert.equal(apr.goalId, 1);

  const withoutGoal = resolveUnifiedIndicatorTarget(indicator, [], 2026, 4);
  assert.equal(withoutGoal.value, 100000);
  assert.equal(withoutGoal.source, 'indicator');
  assert.equal(withoutGoal.goalId, null);

  const noTargets = resolveUnifiedIndicatorTarget({ id: 11, targetValue: null }, [], 2026, 4);
  assert.equal(noTargets.value, null);
  assert.equal(noTargets.source, 'none');
});

test('resolveUnifiedIndicatorTarget picks most recently updated goal when multiple link the same indicator', () => {
  const indicator = { id: 20, targetValue: 50 };
  const goals = [
    {
      id: 1,
      indicatorId: 20,
      name: 'Meta Antiga',
      targetValue: 60,
      monthlyTargets: {},
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 2,
      indicatorId: 20,
      name: 'Meta Recente',
      targetValue: 75,
      monthlyTargets: {},
      updatedAt: '2026-02-15T12:00:00Z',
    },
  ];

  const resolved = resolveUnifiedIndicatorTarget(indicator, goals, 2026, 2);
  assert.equal(resolved.value, 75);
  assert.equal(resolved.goalId, 2);
  assert.equal(resolved.goalName, 'Meta Recente');
});

test('buildTargetConsolidationPlan prioritizes Goals tab and logs only genuine divergences', () => {
  const indicators = [
    { id: 1, companyId: 100, code: 'FAT', name: 'Faturamento', targetValue: 100000 },
    { id: 2, companyId: 100, code: 'MARG', name: 'Margem Líquida', targetValue: null },
    { id: 3, companyId: 100, code: 'TICKET', name: 'Ticket Médio', targetValue: 450 },
    { id: 4, companyId: 100, code: 'CHURN', name: 'Churn', targetValue: 3.5 },
  ];

  const goals = [
    {
      id: 10,
      companyId: 100,
      name: 'Faturamento Alvo',
      indicatorId: 1,
      targetValue: 125000, // Diverges from indicator 100000
      monthlyTargets: {},
      updatedAt: '2026-03-01T00:00:00Z',
    },
    {
      id: 11,
      companyId: 100,
      name: 'Margem Alvo',
      indicatorId: 2,
      targetValue: 18, // Indicator was null -> update needed, NOT a divergence
      monthlyTargets: {},
      updatedAt: '2026-03-01T00:00:00Z',
    },
    {
      id: 12,
      companyId: 100,
      name: 'Ticket Alvo',
      indicatorId: 3,
      targetValue: 450, // Already equal -> no update, no divergence
      monthlyTargets: {},
      updatedAt: '2026-03-01T00:00:00Z',
    },
  ];

  const plan = buildTargetConsolidationPlan(indicators, goals);

  assert.equal(plan.updates.length, 2);
  assert.deepEqual(
    plan.updates.map((u) => ({ indicatorId: u.indicatorId, newTargetValue: u.newTargetValue })),
    [
      { indicatorId: 1, newTargetValue: 125000 },
      { indicatorId: 2, newTargetValue: 18 },
    ]
  );

  assert.equal(plan.divergences.length, 1);
  assert.equal(plan.divergences[0].indicatorCode, 'FAT');
  assert.equal(plan.divergences[0].previousIndicatorTarget, 100000);
  assert.equal(plan.divergences[0].consolidatedGoalTarget, 125000);
});
