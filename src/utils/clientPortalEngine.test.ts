import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActionPlan, ClientDashboardBlock, Goal, Indicator, MonthlyEntry } from '../types';
import {
  buildSuggestedClientBlocks,
  evaluatePortalRoleAccess,
  hasDraftDiffFromPublished,
  moveClientBlock,
  reorderClientBlocks,
  resolveClientPortalBlocks,
} from './clientPortalEngine';

const sampleIndicators: Indicator[] = [
  {
    id: 1,
    companyId: 10,
    code: 'FATURAMENTO_BRUTO',
    name: 'Faturamento Bruto',
    description: 'Receita bruta mensal',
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
    source: 'ERP',
    ownerName: 'Diretor',
    referenceValue: null,
    targetValue: 100000,
    targetRangeMin: null,
    targetRangeMax: null,
    performanceBands: {},
    direction: 'higher_better',
    decimals: 2,
    notes: '',
    status: 'ativo',
    sortOrder: 1,
  },
  {
    id: 2,
    companyId: 10,
    code: 'LUCRO_LIQUIDO',
    name: 'Lucro Líquido',
    description: 'Lucro líquido',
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
    source: 'ERP',
    ownerName: 'Diretor',
    referenceValue: null,
    targetValue: 20000,
    targetRangeMin: null,
    targetRangeMax: null,
    performanceBands: {},
    direction: 'higher_better',
    decimals: 2,
    notes: '',
    status: 'ativo',
    sortOrder: 2,
  },
  {
    id: 3,
    companyId: 10,
    code: 'SEGREDO_INTERNO',
    name: 'Métrica Interna Não Publicada',
    description: 'Uso interno',
    category: 'Interno',
    department: 'Consultoria',
    perspective: 'processos',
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
    targetValue: 5000,
    targetRangeMin: null,
    targetRangeMax: null,
    performanceBands: {},
    direction: 'higher_better',
    decimals: 2,
    notes: '',
    status: 'ativo',
    sortOrder: 3,
  },
];

const sampleEntries: MonthlyEntry[] = [
  { id: 1, companyId: 10, indicatorId: 1, year: 2026, month: 10, value: 95000, source: '', notes: '', isCalculated: false, updatedAt: '' },
  { id: 2, companyId: 10, indicatorId: 1, year: 2026, month: 11, value: 110000, source: '', notes: '', isCalculated: false, updatedAt: '' },
  { id: 3, companyId: 10, indicatorId: 2, year: 2026, month: 10, value: 15000, source: '', notes: '', isCalculated: false, updatedAt: '' },
  { id: 4, companyId: 10, indicatorId: 2, year: 2026, month: 11, value: 18000, source: '', notes: '', isCalculated: false, updatedAt: '' },
  { id: 5, companyId: 10, indicatorId: 3, year: 2026, month: 11, value: 999999, source: '', notes: '', isCalculated: false, updatedAt: '' },
];

const sampleGoals: Goal[] = [
  {
    id: 100,
    companyId: 10,
    name: 'Bater R$ 105 mil de vendas',
    indicatorId: 1,
    objectiveId: null,
    initialValue: 80000,
    targetValue: 105000,
    currentValue: 110000,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 10,
    direction: 'higher_better',
    trackingMode: 'snapshot',
    monthlyTargets: {},
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    ownerName: 'Diretor',
    priority: 'alta',
    status: 'no_prazo',
    notes: '',
    updatedAt: '2026-11-01',
  },
  {
    id: 101,
    companyId: 10,
    name: 'Meta Interna Oculta',
    indicatorId: 3,
    objectiveId: null,
    initialValue: 0,
    targetValue: 1000,
    currentValue: 500,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 10,
    direction: 'higher_better',
    trackingMode: 'snapshot',
    monthlyTargets: {},
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    ownerName: 'Consultor',
    priority: 'media',
    status: 'no_prazo',
    notes: '',
    updatedAt: '2026-11-01',
  },
];

const sampleActions: ActionPlan[] = [
  {
    id: 200,
    companyId: 10,
    title: 'Revisar tabela de preços',
    what: 'Ajustar tabela',
    why: 'Recuperar margem',
    whereText: 'Comercial',
    whenDate: '2026-12-10',
    who: 'Carlos',
    how: 'Reunião',
    howMuch: 0,
    objectiveId: null,
    indicatorId: null,
    goalId: null,
    diagnosticId: null,
    meetingId: null,
    priority: 'alta',
    startDate: '2026-11-01',
    dueDate: '2026-12-10',
    completionPercent: 60,
    checklist: [],
    attachments: [],
    notes: '',
    status: 'in_progress',
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
  },
  {
    id: 201,
    companyId: 10,
    title: 'Ação Interna Não Compartilhada',
    what: 'Interna',
    why: 'Interna',
    whereText: '',
    whenDate: '2026-12-20',
    who: 'Consultor',
    how: '',
    howMuch: 0,
    objectiveId: null,
    indicatorId: null,
    goalId: null,
    diagnosticId: null,
    meetingId: null,
    priority: 'baixa',
    startDate: '2026-11-01',
    dueDate: '2026-12-20',
    completionPercent: 0,
    checklist: [],
    attachments: [],
    notes: '',
    status: 'todo',
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
  },
];

test('reorderClientBlocks and moveClientBlock reorder blocks deterministically', () => {
  const blocks: ClientDashboardBlock[] = [
    { id: 'a', type: 'kpi_card', order: 0 },
    { id: 'b', type: 'evolution_chart', order: 1 },
    { id: 'c', type: 'consultant_note', order: 2 },
  ];

  const dragged = reorderClientBlocks(blocks, 'c', 'a');
  assert.deepEqual(
    dragged.map((b) => [b.id, b.order]),
    [
      ['c', 0],
      ['a', 1],
      ['b', 2],
    ]
  );

  const movedDown = moveClientBlock(dragged, 'c', 'down');
  assert.deepEqual(
    movedDown.map((b) => b.id),
    ['a', 'c', 'b']
  );
});

test('hasDraftDiffFromPublished detects unpublished draft edits accurately', () => {
  const b1: ClientDashboardBlock[] = [{ id: 'k1', type: 'kpi_card', order: 0, friendlyName: 'Vendas' }];
  const b2: ClientDashboardBlock[] = [{ id: 'k1', type: 'kpi_card', order: 0, friendlyName: 'Total vendido' }];

  assert.equal(hasDraftDiffFromPublished(b1, b1, 'published'), false);
  assert.equal(hasDraftDiffFromPublished(b2, b1, 'published'), true);
  assert.equal(hasDraftDiffFromPublished(b1, [], 'draft'), true);
});

test('resolveClientPortalBlocks projects only published/selected items with friendly names and unified targets', () => {
  const blocks: ClientDashboardBlock[] = [
    {
      id: 'k1',
      type: 'kpi_card',
      order: 0,
      indicatorId: 1,
      friendlyName: 'Quanto vendemos',
      shortExplanation: 'Soma de tudo que foi faturado no mês.',
    },
    {
      id: 'g1',
      type: 'goals_vs_realized',
      order: 1,
      friendlyName: 'Metas do trimestre',
      goalIds: [100],
    },
    {
      id: 'a1',
      type: 'action_plans',
      order: 2,
      friendlyName: 'Combinados',
      actionPlanIds: [200],
    },
    {
      id: 'n1',
      type: 'consultant_note',
      order: 3,
      monthlyNotes: {
        '2026-11': {
          title: 'Resumo de Novembro',
          happened: 'Vendas subiram 15,8%.',
          why: 'Campanha de reativação.',
          nextStep: 'Manter cadência em dezembro.',
        },
      },
    },
  ];

  const resolved = resolveClientPortalBlocks({
    blocks,
    indicators: sampleIndicators,
    entries: sampleEntries,
    goals: sampleGoals,
    actions: sampleActions,
    year: 2026,
    month: 11,
  });

  assert.equal(resolved.length, 4);

  const kpi = resolved[0];
  assert.equal(kpi.type, 'kpi_card');
  if (kpi.type === 'kpi_card') {
    assert.equal(kpi.friendlyName, 'Quanto vendemos');
    assert.equal(kpi.shortExplanation, 'Soma de tudo que foi faturado no mês.');
    assert.equal(kpi.value, 110000);
    assert.equal(kpi.previousValue, 95000);
    // Uses unified target from Goal 100 (105000) instead of indicator (100000)
    assert.equal(kpi.targetValue, 105000);
    assert.equal(kpi.semaphore, 'good');
  }

  const goalsBlock = resolved[1];
  assert.equal(goalsBlock.type, 'goals_vs_realized');
  if (goalsBlock.type === 'goals_vs_realized') {
    // Only selected goal 100 appears (hidden goal 101 never leaks)
    assert.equal(goalsBlock.items.length, 1);
    assert.equal(goalsBlock.items[0].id, 100);
  }

  const actionsBlock = resolved[2];
  assert.equal(actionsBlock.type, 'action_plans');
  if (actionsBlock.type === 'action_plans') {
    // Only selected action 200 appears (unselected action 201 never leaks)
    assert.equal(actionsBlock.items.length, 1);
    assert.equal(actionsBlock.items[0].title, 'Revisar tabela de preços');
    assert.equal(actionsBlock.items[0].responsible, 'Carlos');
  }

  const noteBlock = resolved[3];
  assert.equal(noteBlock.type, 'consultant_note');
  if (noteBlock.type === 'consultant_note') {
    assert.equal(noteBlock.happened, 'Vendas subiram 15,8%.');
    assert.equal(noteBlock.isFromRequestedPeriod, true);
  }
});

test('buildSuggestedClientBlocks creates a starter executive dashboard with friendly names', () => {
  const starter = buildSuggestedClientBlocks(sampleIndicators, sampleGoals, sampleActions, 2026, 11);
  assert.ok(starter.some((b) => b.type === 'kpi_card' && b.friendlyName === 'Total vendido no mês'));
  assert.ok(starter.some((b) => b.type === 'evolution_chart'));
  assert.ok(starter.some((b) => b.type === 'goals_vs_realized'));
  assert.ok(starter.some((b) => b.type === 'action_plans'));
  assert.ok(starter.some((b) => b.type === 'consultant_note'));
});

test('evaluatePortalRoleAccess locks CLIENT users strictly to /portal and redirects ADMIN away from /portal', () => {
  assert.deepEqual(evaluatePortalRoleAccess('CLIENT', '/'), {
    mode: 'portal',
    canonicalPath: '/portal',
  });
  assert.deepEqual(evaluatePortalRoleAccess('CLIENT', '/lancamentos'), {
    mode: 'portal',
    canonicalPath: '/portal',
  });
  assert.deepEqual(evaluatePortalRoleAccess('ADMIN', '/portal'), {
    mode: 'consultant',
    canonicalPath: '/dashboard',
  });
  assert.deepEqual(evaluatePortalRoleAccess('ADMIN', '/dashboard'), {
    mode: 'consultant',
  });
});
