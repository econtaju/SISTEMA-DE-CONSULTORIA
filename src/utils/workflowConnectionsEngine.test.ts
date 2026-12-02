import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActionPlan, Diagnostic, Goal, Indicator, Meeting, MonthlyEntry } from '../types.ts';
import {
  buildAutoMeetingAgenda,
  buildReportDraftFromMeeting,
  computeCompanyPortfolioAlerts,
  detectTwoConsecutiveOutOfRangeIndicators,
  evaluateActionIndicatorImpact,
  parseMeetingDecisionItems,
} from './workflowConnectionsEngine.ts';

function makeIndicator(partial: Partial<Indicator> & { id: number; code: string; name: string }): Indicator {
  return {
    companyId: 1,
    description: '',
    category: 'Financeiros',
    department: 'Financeiro',
    perspective: 'financeira',
    objectiveId: null,
    unit: 'currency',
    customUnit: '',
    type: 'manual',
    formula: '',
    aggregation: 'sum',
    frequency: 'mensal',
    source: '',
    ownerName: '',
    referenceValue: null,
    targetValue: 100000,
    targetRangeMin: null,
    targetRangeMax: null,
    performanceBands: {},
    direction: 'higher_better',
    decimals: 2,
    notes: '',
    status: 'ativo',
    sortOrder: 0,
    ...partial,
  };
}

function makeEntry(indicatorId: number, year: number, month: number, value: number | null): MonthlyEntry {
  return {
    id: indicatorId * 100 + month,
    companyId: 1,
    indicatorId,
    year,
    month,
    value,
    source: '',
    notes: '',
    isCalculated: false,
    updatedAt: '2026-11-27',
  };
}

function makeGoal(partial: Partial<Goal> & { id: number; name: string }): Goal {
  return {
    companyId: 1,
    objectiveId: null,
    indicatorId: null,
    initialValue: 0,
    currentValue: 50,
    targetValue: 100,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 10,
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    monthlyTargets: {},
    ownerName: 'Diretor',
    priority: 'alta',
    direction: 'higher_better',
    trackingMode: 'snapshot',
    status: 'no_prazo',
    notes: '',
    updatedAt: '2026-11-01',
    ...partial,
  };
}

function makeAction(partial: Partial<ActionPlan> & { id: number; title: string }): ActionPlan {
  return {
    companyId: 1,
    what: partial.title,
    why: '',
    whereText: '',
    whenDate: '2026-11-10',
    who: 'Mariana',
    how: '',
    howMuch: 0,
    objectiveId: null,
    indicatorId: null,
    goalId: null,
    diagnosticId: null,
    meetingId: null,
    priority: 'alta',
    startDate: '2026-10-01',
    dueDate: '2026-11-10',
    completionPercent: 40,
    checklist: [],
    attachments: [],
    notes: '',
    status: 'in_progress',
    createdAt: '2026-10-01',
    updatedAt: '2026-11-01',
    ...partial,
  };
}

function makeMeeting(partial: Partial<Meeting> & { id: number; title: string }): Meeting {
  return {
    companyId: 1,
    meetingDate: '2026-10-28',
    participants: 'Diretor, Consultor',
    agenda: 'Revisão mensal',
    resultsAnalyzed: 'Margem caiu 2pp',
    positives: 'Caixa positivo',
    problemsIdentified: 'CMV elevado',
    decisions: '- Renegociar 5 maiores fornecedores\n- Revisar tabela de preços B2B',
    pendingItems: '- Enviar curva ABC de estoque',
    recommendations: 'Acompanhar CMV semanalmente',
    nextSteps: 'Validar novas cotações até dia 10',
    nextMeetingDate: '2026-11-30',
    createdAt: '2026-10-28',
    ...partial,
  };
}

test('computeCompanyPortfolioAlerts computes all 6 alert types with accurate navigation targets', () => {
  const indFat = makeIndicator({ id: 1, code: 'FAT', name: 'Faturamento', targetValue: 100000 });
  const indCmv = makeIndicator({
    id: 2,
    code: 'CMV',
    name: 'CMV %',
    unit: 'percent',
    targetValue: 50,
    direction: 'lower_better',
  });

  // Case A: Month closed (both manual indicators filled), one out of range, goal overdue, action overdue, meeting in 3 days, portal unpublished
  const alertsClosed = computeCompanyPortfolioAlerts({
    companyId: 10,
    companyName: 'Alfa Industrial',
    isDemo: false,
    year: 2026,
    month: 11,
    todayIso: '2026-11-27',
    indicators: [indFat, indCmv],
    entries: [makeEntry(1, 2026, 11, 70000), makeEntry(2, 2026, 11, 62)],
    goals: [makeGoal({ id: 1, name: 'Atingir R$ 100k', status: 'em_atraso' })],
    actions: [makeAction({ id: 1, title: 'Renegociar fornecedores', dueDate: '2026-11-20' })],
    meetings: [makeMeeting({ id: 1, title: 'Comitê Mensal', nextMeetingDate: '2026-11-30' })],
    portalStatus: 'draft',
    portalPublishedBlocksCount: 0,
    portalHasUnpublishedChanges: true,
  });

  const typesClosed = new Set(alertsClosed.map((a) => a.type));
  assert.equal(typesClosed.has('missing_entries'), false);
  assert.equal(typesClosed.has('indicator_out_of_range'), true);
  assert.equal(typesClosed.has('goal_attention_or_overdue'), true);
  assert.equal(typesClosed.has('overdue_action_plan'), true);
  assert.equal(typesClosed.has('upcoming_meeting_7d'), true);
  assert.equal(typesClosed.has('closed_month_unpublished'), true);

  const portalAlert = alertsClosed.find((a) => a.type === 'closed_month_unpublished')!;
  assert.equal(portalAlert.targetModule, 'dashboard');
  assert.equal(portalAlert.targetDashboardTab, 'client_portal');

  // Case B: Missing entries -> triggers missing_entries and does NOT trigger closed_month_unpublished
  const alertsOpen = computeCompanyPortfolioAlerts({
    companyId: 10,
    companyName: 'Alfa Industrial',
    isDemo: false,
    year: 2026,
    month: 11,
    todayIso: '2026-11-27',
    indicators: [indFat, indCmv],
    entries: [],
    goals: [],
    actions: [],
    meetings: [],
    portalStatus: 'draft',
    portalPublishedBlocksCount: 0,
    portalHasUnpublishedChanges: false,
  });
  assert.equal(alertsOpen.some((a) => a.type === 'missing_entries'), true);
  assert.equal(alertsOpen.some((a) => a.type === 'closed_month_unpublished'), false);
});

test('buildAutoMeetingAgenda pre-fills indicators variation, flagged goals, urgent actions, and previous meeting pendencies', () => {
  const indFat = makeIndicator({ id: 1, code: 'FAT', name: 'Faturamento', targetValue: 100000 });
  const result = buildAutoMeetingAgenda({
    companyName: 'Vértice',
    year: 2026,
    month: 11,
    todayIso: '2026-11-27',
    indicators: [indFat],
    entries: [makeEntry(1, 2026, 10, 100000), makeEntry(1, 2026, 11, 82000)],
    goals: [makeGoal({ id: 1, name: 'Manter CMV < 50%', status: 'atencao' })],
    actions: [makeAction({ id: 1, title: 'Implantar régua de cobrança', dueDate: '2026-11-25' })],
    previousMeeting: makeMeeting({
      id: 5,
      title: 'Fechamento Outubro',
      pendingItems: '- Enviar curva ABC\n- Validar margem por canal',
      decisions: '1. Revisar descontos comerciais',
    }),
  });

  assert.match(result.suggestedTitle, /Novembro\/2026/);
  assert.match(result.agenda, /Faturamento/);
  assert.match(result.agenda, /Manter CMV < 50%/);
  assert.match(result.agenda, /Implantar régua de cobrança/);
  assert.match(result.agenda, /Enviar curva ABC/);
  assert.equal(result.summary.varyingIndicatorsCount, 1);
  assert.equal(result.summary.attentionGoalsCount, 1);
  assert.equal(result.summary.urgentActionsCount, 1);
  assert.equal(result.summary.previousPendingCount, 3);
});

test('parseMeetingDecisionItems splits bulleted/numbered decisions cleanly and buildReportDraftFromMeeting maps blocks', () => {
  const items = parseMeetingDecisionItems(
    '- Renegociar fornecedores\n2. Revisar tabela de preços\n• Cortar estoque parado'
  );
  assert.deepEqual(items, [
    'Renegociar fornecedores',
    'Revisar tabela de preços',
    'Cortar estoque parado',
  ]);

  const meeting = makeMeeting({ id: 9, title: 'Comitê Novembro' });
  const report = buildReportDraftFromMeeting({
    meeting,
    linkedActions: [makeAction({ id: 1, title: 'Renegociar fornecedores', meetingId: 9 })],
    companyName: 'Vértice',
    year: 2026,
    month: 11,
  });

  assert.equal(report.reportType, 'reuniao');
  assert.match(report.title, /Comitê Novembro/);
  assert.equal(report.meetingBlocks.agenda, meeting.agenda);
  assert.equal(report.meetingBlocks.decisions, meeting.decisions);
  assert.equal(report.meetingBlocks.nextSteps, meeting.nextSteps);
});

test('detectTwoConsecutiveOutOfRangeIndicators suggests diagnostic only after 2 consecutive months out of range and skips existing open diagnostics', () => {
  const indFat = makeIndicator({ id: 1, code: 'FAT', name: 'Faturamento', targetValue: 100000 });
  const indLucro = makeIndicator({ id: 2, code: 'LL', name: 'Lucro Líquido', targetValue: 20000 });
  const indCaixa = makeIndicator({ id: 3, code: 'CX', name: 'Geração de Caixa', targetValue: 30000 });

  const entries = [
    // FAT: out of range in Oct AND Nov -> SHOULD suggest
    makeEntry(1, 2026, 10, 72000),
    makeEntry(1, 2026, 11, 75000),
    // LL: ok in Oct, out of range only in Nov -> should NOT suggest
    makeEntry(2, 2026, 10, 22000),
    makeEntry(2, 2026, 11, 12000),
    // CX: out of range in Oct AND Nov, BUT already has an open diagnostic linked -> should NOT duplicate
    makeEntry(3, 2026, 10, 15000),
    makeEntry(3, 2026, 11, 14000),
  ];

  const existingDiagnostics: Diagnostic[] = [
    {
      id: 7,
      companyId: 1,
      title: 'Caixa baixo',
      description: '',
      kind: 'problema',
      area: 'Financeiro',
      perspective: 'financeira',
      cause: '',
      impact: 4,
      gravity: 4,
      urgency: 4,
      priority: 'alta',
      evidences: '',
      notes: '',
      identifiedDate: '2026-11-01',
      status: 'aberto',
      attachments: [],
      indicatorId: 3,
      createdAt: '2026-11-01',
    },
  ];

  const suggestions = detectTwoConsecutiveOutOfRangeIndicators({
    year: 2026,
    month: 11,
    indicators: [indFat, indLucro, indCaixa],
    entries,
    goals: [],
    existingDiagnostics,
  });

  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].indicatorId, 1);
  assert.equal(suggestions[0].monthsOutOfRange.length, 2);
  assert.equal(suggestions[0].suggestedDiagnostic.indicatorId, 1);
  assert.match(suggestions[0].suggestedDiagnostic.title, /Faturamento/);
});

test('evaluateActionIndicatorImpact respects higher_better and lower_better directions', () => {
  const revUp = evaluateActionIndicatorImpact({
    direction: 'higher_better',
    baselineValue: 100000,
    currentValue: 115000,
  });
  assert.equal(revUp.trend, 'improved');
  assert.equal(revUp.delta, 15000);

  const cmvDown = evaluateActionIndicatorImpact({
    direction: 'lower_better',
    baselineValue: 55,
    currentValue: 51,
  });
  assert.equal(cmvDown.trend, 'improved');
  assert.equal(cmvDown.delta, -4);

  const cmvUp = evaluateActionIndicatorImpact({
    direction: 'lower_better',
    baselineValue: 51,
    currentValue: 56,
  });
  assert.equal(cmvUp.trend, 'worsened');
});
