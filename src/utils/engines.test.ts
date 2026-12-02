import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCurrencyBR,
  formatIndicatorValue,
  formatPercentBR,
  parseBRNumber,
} from './brNumber';
import {
  evaluateFormula,
  sortIndicatorsTopologically,
  validateFormula,
} from './formulaEngine';
import {
  aggregateIndicatorValues,
  calculateGoalProgress,
  evaluateTargetSentiment,
  evaluateVariationSentiment,
} from './analyticsEngine';
import type { Indicator } from '../types';

test('brNumber: formats Brazilian currency including negatives and zero', () => {
  assert.equal(formatCurrencyBR(0), 'R$ 0,00');
  assert.equal(formatCurrencyBR(150.5), 'R$ 150,50');
  assert.equal(formatCurrencyBR(1250.9), 'R$ 1.250,90');
  assert.equal(formatCurrencyBR(150000), 'R$ 150.000,00');
  assert.equal(formatCurrencyBR(1500000), 'R$ 1.500.000,00');
  assert.equal(formatCurrencyBR(-2500), '−R$ 2.500,00');
  assert.equal(formatPercentBR(35.4, 2), '35,40%');
  assert.equal(formatIndicatorValue(null, 'currency'), '—');
});

test('brNumber: parses Brazilian currency, negatives, pasted formats, and rejects garbage', () => {
  assert.deepEqual(parseBRNumber('R$ 1.250,90'), { valid: true, value: 1250.9 });
  assert.deepEqual(parseBRNumber('−R$ 2.500,00'), { valid: true, value: -2500 });
  assert.deepEqual(parseBRNumber('-150000,50'), { valid: true, value: -150000.5 });
  assert.deepEqual(parseBRNumber('35,4%'), { valid: true, value: 35.4 });
  assert.deepEqual(parseBRNumber(''), { valid: true, value: null });
  assert.equal(parseBRNumber('abc123').valid, false);
});

test('formulaEngine: evaluates financial formulas safely and handles div-by-zero & nulls', () => {
  const values: Record<string, number | null> = {
    RECEITA_LIQUIDA: 200000,
    CMV: 90000,
    DESPESAS_VARIAVEIS: 20000,
    ZERO_DENOM: 0,
    MISSING: null,
  };
  const ctx = {
    getCurrentValue: (c: string) => (c in values ? values[c] : null),
    getPreviousValue: (c: string) => (c === 'RECEITA_LIQUIDA' ? 180000 : null),
    getYtdValue: (c: string) => (c === 'RECEITA_LIQUIDA' ? 600000 : null),
  };

  const lucroBruto = evaluateFormula('{RECEITA_LIQUIDA} - {CMV}', ctx);
  assert.equal(lucroBruto.value, 110000);

  const margemBruta = evaluateFormula('(({RECEITA_LIQUIDA} - {CMV}) / {RECEITA_LIQUIDA}) * 100', ctx);
  assert.equal(margemBruta.value, 55);

  const divZero = evaluateFormula('{CMV} / {ZERO_DENOM}', ctx);
  assert.equal(divZero.value, null);
  assert.equal(divZero.error, 'DIV_ZERO');

  const missingData = evaluateFormula('{RECEITA_LIQUIDA} - {MISSING}', ctx);
  assert.equal(missingData.value, null);
  assert.equal(missingData.error, 'MISSING_DATA');

  const prevGrowth = evaluateFormula('(({RECEITA_LIQUIDA} - PREV({RECEITA_LIQUIDA})) / PREV({RECEITA_LIQUIDA})) * 100', ctx);
  assert.ok(prevGrowth.value !== null && Math.abs(prevGrowth.value - 11.111111) < 0.001);

  const ytd = evaluateFormula('YTD({RECEITA_LIQUIDA})', ctx);
  assert.equal(ytd.value, 600000);
});

test('formulaEngine: detects circular dependencies and sorts topologically', () => {
  const inds = [
    { code: 'A', formula: '{B} + 10', type: 'calculated' },
    { code: 'B', formula: '{C} * 2', type: 'calculated' },
    { code: 'C', formula: '', type: 'manual' },
  ];
  const cycleCheck = validateFormula('C', '{A} + 1', inds);
  assert.equal(cycleCheck.valid, false);
  assert.match(cycleCheck.error || '', /circular/i);

  const selfCycle = validateFormula('A', '{A} + 5', inds);
  assert.equal(selfCycle.valid, false);

  const sorted = sortIndicatorsTopologically(inds);
  assert.deepEqual(
    sorted.map((s) => s.code),
    ['C', 'B', 'A']
  );
});

test('analyticsEngine: direction-aware sentiment, goal progress across 3 modes, and non-summing percents', () => {
  // Lower is better (e.g. CMV %)
  assert.equal(evaluateVariationSentiment(32, 38, 'lower_better'), 'positive');
  assert.equal(evaluateVariationSentiment(42, 38, 'lower_better'), 'critical');
  assert.equal(evaluateTargetSentiment(30, 35, 'lower_better'), 'positive');

  // Higher is better
  assert.equal(
    calculateGoalProgress({
      initialValue: 100000,
      currentValue: 150000,
      targetValue: 200000,
      direction: 'higher_better',
    }).percent,
    50
  );

  // Lower is better
  assert.equal(
    calculateGoalProgress({
      initialValue: 45,
      currentValue: 40,
      targetValue: 35,
      direction: 'lower_better',
    }).percent,
    50
  );

  // Target range (e.g. stock coverage 25-40 days)
  assert.equal(
    calculateGoalProgress({
      initialValue: 60,
      currentValue: 32,
      targetValue: 32,
      rangeMin: 25,
      rangeMax: 40,
      direction: 'target_range',
    }).status,
    'atingida'
  );

  // Percent indicator must recalculate from aggregated numerator & denominator, not sum
  const marginInd = {
    id: 1,
    code: 'MARGEM_BRUTA',
    unit: 'percent',
    formula: '({LUCRO_BRUTO} / {RECEITA_LIQUIDA}) * 100',
    aggregation: 'formula_recalc',
  } as Indicator;
  const recalc = aggregateIndicatorValues(marginInd, [50, 40], [], {
    LUCRO_BRUTO: 130000,
    RECEITA_LIQUIDA: 300000,
  });
  assert.ok(recalc !== null && Math.abs(recalc - 43.333333) < 0.001);
});

import {
  applyMindMapLayout,
  buildInheritedNodeDefaults,
  computeSmartChildPosition,
  computeSmartSiblingPosition,
  deleteNodesWithStrategy,
  estimateNodeSize,
  exportMindMapToMarkdown,
  promoteNodeHierarchy,
  resolveMindMapCollisions,
  wouldCreateCycle,
} from './mindMapLayout';
import {
  applySingleAdjustment,
  computeMultiMonthProjection,
  computeSensitivityMatrix,
  computeWaterfallSteps,
  detectSimulationConflicts,
  runSimulation,
  solveReverseGoalSeek,
} from './simulationEngine';
import type { MindMapEdge, MindMapNode, SimulationVariable } from '../types';

test('mindMapLayout: cycle detection, promote, delete strategies, and overlap-free layouts', () => {
  const nodes: MindMapNode[] = [
    { id: 'r', label: 'Raiz', description: '', category: 'root', color: '#0F172A', icon: 'compass', x: 0, y: 0, parentId: null },
    { id: 'a', label: 'Ramo A', description: '', category: 'custom', color: '#6366F1', icon: 'circle', x: 260, y: 0, parentId: 'r' },
    { id: 'b', label: 'Filho A1', description: '', category: 'custom', color: '#6366F1', icon: 'circle', x: 520, y: 0, parentId: 'a' },
    { id: 'c', label: 'Neto A1.1', description: '', category: 'custom', color: '#6366F1', icon: 'circle', x: 780, y: 0, parentId: 'b' },
  ];
  const edges: MindMapEdge[] = [
    { id: 'e1', source: 'r', target: 'a' },
    { id: 'e2', source: 'a', target: 'b' },
    { id: 'e3', source: 'b', target: 'c' },
  ];

  // Cycle checks
  assert.equal(wouldCreateCycle(nodes, 'a', 'c'), true);
  assert.equal(wouldCreateCycle(nodes, 'a', 'a'), true);
  assert.equal(wouldCreateCycle(nodes, 'c', 'r'), false);

  // Promote Shift+Tab: move 'b' up from parent 'a' to parent 'r'
  const promoted = promoteNodeHierarchy(nodes, edges, 'b');
  assert.ok(promoted);
  assert.equal(promoted.nodes.find((n) => n.id === 'b')?.parentId, 'r');

  // Delete keep_children: delete 'a' -> 'b' reconnects to 'r'
  const kept = deleteNodesWithStrategy(nodes, edges, ['a'], 'keep_children');
  assert.equal(kept.nodes.length, 3);
  assert.equal(kept.nodes.find((n) => n.id === 'b')?.parentId, 'r');

  // Delete whole branch: delete 'a' -> removes a, b, c
  const branched = deleteNodesWithStrategy(nodes, edges, ['a'], 'branch');
  assert.equal(branched.nodes.length, 1);
  assert.equal(branched.nodes[0].id, 'r');

  // Smart child & sibling placement never collides with existing nodes
  const childPos = computeSmartChildPosition(nodes, 'a', 'right');
  assert.ok(childPos.y !== 0 || Math.abs(childPos.x - 520) >= 210);
  const sibPos = computeSmartSiblingPosition(nodes, 'b', 'right');
  assert.ok(sibPos.y > 0);

  // All 8 layouts execute cleanly without NaN coordinates
  for (const layout of ['radial', 'right', 'left', 'bilateral', 'vertical', 'org', 'tree', 'free'] as const) {
    const out = applyMindMapLayout(nodes, edges, layout);
    assert.equal(out.nodes.length, 4);
    for (const n of out.nodes) {
      assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    }
  }

  const md = exportMindMapToMarkdown({ name: 'Mapa Teste', description: 'Desc', nodes, edges });
  assert.match(md, /# Mapa Teste/);
  assert.match(md, /Neto A1\.1/);
});

test('mindMapLayout: collision repulsion never overlaps & creation inherits parent pattern', () => {
  // 1. Pinned dragged node placed directly on top of B (which sits right above C) -> cascade repulsion clears all overlaps
  const sizeMap = new Map([
    ['dragged', { w: 200, h: 70 }],
    ['neighbor1', { w: 200, h: 70 }],
    ['neighbor2', { w: 200, h: 70 }],
  ]);
  const overlapping: MindMapNode[] = [
    { id: 'dragged', label: 'Arrastado', description: '', category: 'custom', color: '#6366F1', icon: 'none', x: 300, y: 200, parentId: null },
    { id: 'neighbor1', label: 'Vizinho 1', description: '', category: 'custom', color: '#06B6D4', icon: 'none', x: 310, y: 210, parentId: null },
    { id: 'neighbor2', label: 'Vizinho 2', description: '', category: 'custom', color: '#10B981', icon: 'none', x: 310, y: 295, parentId: null },
  ];

  const resolved = resolveMindMapCollisions(overlapping, new Set(['dragged']), sizeMap, {
    paddingX: 24,
    paddingY: 20,
    roundCoords: true,
  });

  // Pinned dragged node must stay locked exactly where dropped
  const d = resolved.find((n) => n.id === 'dragged')!;
  assert.equal(d.x, 300);
  assert.equal(d.y, 200);

  // Check pairwise AABB non-overlap across all resolved nodes (including padding!)
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i];
      const b = resolved[j];
      const sa = sizeMap.get(a.id) ?? estimateNodeSize(a);
      const sb = sizeMap.get(b.id) ?? estimateNodeSize(b);
      const overlapsX = a.x < b.x + sb.w + 20 && a.x + sa.w + 20 > b.x;
      const overlapsY = a.y < b.y + sb.h + 16 && a.y + sa.h + 16 > b.y;
      assert.equal(overlapsX && overlapsY, false, `Expected ${a.id} and ${b.id} not to overlap`);
    }
  }

  // 2. Pattern inheritance from parent cell ("célula mãe anterior")
  const styledParent: MindMapNode = {
    id: 'p1',
    label: 'Célula Mãe Financeira',
    description: '',
    category: 'custom',
    perspective: 'financeira',
    classification: 'objetivo_estrategico',
    color: '#10B981',
    shape: 'rect',
    size: 'lg',
    fontFamily: 'display',
    bgColor: '#ECFDF5',
    textColor: '#065F46',
    icon: 'dollar-sign',
    x: 200,
    y: 120,
    parentId: 'root',
  };
  const parentEdge: MindMapEdge = {
    id: 'e-root-p1',
    source: 'root',
    target: 'p1',
    edgeStyle: 'step',
    color: '#10B981',
    strokeWidth: 3,
  };
  const inherited = buildInheritedNodeDefaults(styledParent, 'radial', parentEdge);
  assert.equal(inherited.color, '#10B981');
  assert.equal(inherited.shape, 'rect');
  assert.equal(inherited.size, 'lg');
  assert.equal(inherited.fontFamily, 'display');
  assert.equal(inherited.bgColor, '#ECFDF5');
  assert.equal(inherited.textColor, '#065F46');
  assert.equal(inherited.perspective, 'financeira');
  assert.equal(inherited.classification, 'objetivo_estrategico');
  assert.equal(inherited.icon, 'dollar-sign');
  assert.equal(inherited.edgeStyle, 'step');

  // 3. Directional growth follows grandparent -> parent pattern (left-growing branch stays left)
  const leftBranch: MindMapNode[] = [
    { id: 'root', label: 'Centro', description: '', category: 'root', color: '#0F172A', icon: 'compass', x: 500, y: 200, parentId: null },
    { id: 'leftParent', label: 'Ramo Esquerdo', description: '', category: 'custom', color: '#06B6D4', icon: 'none', x: 180, y: 200, parentId: 'root' },
  ];
  const leftChildPos = computeSmartChildPosition(leftBranch, 'leftParent', 'radial');
  assert.ok(leftChildPos.x < 180, 'Child of left-side parent should continue growing to the left');
});

function buildSampleFinancialIndicators(): Indicator[] {
  const mk = (partial: Partial<Indicator> & { id: number; code: string; name: string }): Indicator => ({
    companyId: 1,
    description: '',
    category: 'Financeiro',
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
    ownerName: 'CFO',
    referenceValue: null,
    targetValue: null,
    targetRangeMin: null,
    targetRangeMax: null,
    performanceBands: {},
    direction: 'higher_better',
    decimals: 2,
    notes: '',
    status: 'ativo',
    sortOrder: 1,
    ...partial,
  });

  return [
    mk({ id: 1, code: 'FAT_BRUTO', name: 'Faturamento Bruto' }),
    mk({ id: 2, code: 'DEDUCOES', name: 'Deduções', direction: 'lower_better' }),
    mk({ id: 3, code: 'RECEITA_LIQUIDA', name: 'Receita Líquida', type: 'calculated', formula: '{FAT_BRUTO} - {DEDUCOES}' }),
    mk({ id: 4, code: 'CMV', name: 'CMV', direction: 'lower_better' }),
    mk({ id: 5, code: 'DESPESAS_FIXAS', name: 'Despesas Fixas', direction: 'lower_better' }),
    mk({ id: 6, code: 'EBITDA', name: 'EBITDA', type: 'calculated', formula: '{RECEITA_LIQUIDA} - {CMV} - {DESPESAS_FIXAS}', targetValue: 100000 }),
    mk({ id: 7, code: 'MARGEM_EBITDA', name: 'Margem EBITDA', unit: 'percent', aggregation: 'formula_recalc', type: 'calculated', formula: '({EBITDA} / {RECEITA_LIQUIDA}) * 100', targetValue: 25 }),
    mk({ id: 8, code: 'VALOR_ESTOQUE', name: 'Valor de Estoque', aggregation: 'last', direction: 'lower_better' }),
    mk({ id: 9, code: 'INADIMPLENCIA', name: 'Inadimplência', unit: 'percent', aggregation: 'avg', direction: 'lower_better' }),
  ];
}

test('simulationEngine: % vs p.p., fixed costs unchanged on revenue bump, topological recalc, waterfall identity', () => {
  // 1. Strict % vs p.p. distinction (40% reduced by 10% = 36%, reduced by 10 p.p. = 30%)
  assert.equal(applySingleAdjustment(40, 'pct_decrease', 10), 36);
  assert.equal(applySingleAdjustment(40, 'pp_decrease', 10), 30);

  const inds = buildSampleFinancialIndicators();
  const base: Record<string, number | null> = {
    FAT_BRUTO: 400000,
    DEDUCOES: 40000,
    RECEITA_LIQUIDA: 360000,
    CMV: 200000,
    DESPESAS_FIXAS: 80000,
    EBITDA: 80000,
    MARGEM_EBITDA: (80000 / 360000) * 100,
    VALOR_ESTOQUE: 150000,
    INADIMPLENCIA: 4.0,
  };

  // 2. Increase FAT_BRUTO by +10% -> DESPESAS_FIXAS must stay EXACTLY 80.000!
  const vars: SimulationVariable[] = [
    { id: 'v1', indicatorId: 1, indicatorCode: 'FAT_BRUTO', adjustmentType: 'pct_increase', value: 10, active: true },
    { id: 'v2', indicatorId: 4, indicatorCode: 'CMV', adjustmentType: 'pct_decrease', value: 5, active: true },
  ];

  const run = runSimulation(inds, base, vars);
  assert.equal(run.resultsByCode['FAT_BRUTO'].projectedValue, 440000);
  assert.equal(run.resultsByCode['RECEITA_LIQUIDA'].projectedValue, 400000);
  assert.equal(run.resultsByCode['DESPESAS_FIXAS'].projectedValue, 80000); // UNCHANGED!
  assert.equal(run.resultsByCode['CMV'].projectedValue, 190000);
  assert.equal(run.resultsByCode['EBITDA'].projectedValue, 130000); // 400k - 190k - 80k
  assert.ok(Math.abs((run.resultsByCode['MARGEM_EBITDA'].projectedValue || 0) - 32.5) < 0.001);
  assert.equal(run.resultsByCode['EBITDA'].hitTargetInProjection, true);

  // 3. Waterfall telescoping sum MUST match projected EBITDA identically
  const wf = computeWaterfallSteps(inds, base, vars, 'EBITDA');
  const sumSteps = wf
    .filter((s) => s.kind !== 'total')
    .reduce((acc, s) => acc + s.delta, 0);
  const totalBar = wf.find((s) => s.kind === 'total')!.delta;
  assert.equal(sumSteps, 130000);
  assert.equal(totalBar, 130000);

  // 4. Conflict detection when editing calculated KPI + upstream input simultaneously
  const conflictVars: SimulationVariable[] = [
    ...vars,
    { id: 'v3', indicatorId: 6, indicatorCode: 'EBITDA', adjustmentType: 'replace', value: 150000, active: true },
  ];
  const conflicts = detectSimulationConflicts(inds, conflictVars);
  assert.ok(conflicts.some((c) => c.type === 'calculated_and_upstream_conflict'));
});

test('simulationEngine: reverse goal seek (solvable, out-of-bounds, no-dependency) & multi-month position indicator guard', () => {
  const inds = buildSampleFinancialIndicators();
  const base: Record<string, number | null> = {
    FAT_BRUTO: 400000,
    DEDUCOES: 40000,
    RECEITA_LIQUIDA: 360000,
    CMV: 200000,
    DESPESAS_FIXAS: 80000,
    EBITDA: 80000,
    MARGEM_EBITDA: (80000 / 360000) * 100,
    VALOR_ESTOQUE: 150000,
    INADIMPLENCIA: 4.0,
  };

  // Solvable: What FAT_BRUTO gives EBITDA = 100,000? (Need +20k => FAT_BRUTO = 420,000)
  const solved = solveReverseGoalSeek(inds, base, [], {
    targetIndicatorCode: 'EBITDA',
    desiredTargetValue: 100000,
    adjustableIndicatorCode: 'FAT_BRUTO',
  });
  assert.equal(solved.status, 'SOLVED');
  assert.ok(solved.requiredValue !== null && Math.abs(solved.requiredValue - 420000) < 0.01);

  // Out of bounds: Max FAT_BRUTO = 410,000 cannot reach EBITDA = 100,000
  const oob = solveReverseGoalSeek(inds, base, [], {
    targetIndicatorCode: 'EBITDA',
    desiredTargetValue: 100000,
    adjustableIndicatorCode: 'FAT_BRUTO',
    maxBound: 410000,
  });
  assert.equal(oob.status, 'OUT_OF_BOUNDS');

  // No dependency: Changing VALOR_ESTOQUE does not mathematically affect EBITDA
  const noDep = solveReverseGoalSeek(inds, base, [], {
    targetIndicatorCode: 'EBITDA',
    desiredTargetValue: 100000,
    adjustableIndicatorCode: 'VALOR_ESTOQUE',
  });
  assert.equal(noDep.status, 'NO_DEPENDENCY');

  // Sensitivity 2D matrix runs cleanly
  const sens = computeSensitivityMatrix(inds, base, [], {
    targetIndicatorCode: 'EBITDA',
    xIndicatorCode: 'FAT_BRUTO',
    xMode: 'pct',
    xMin: -10,
    xMax: 10,
    xSteps: 3,
    yIndicatorCode: 'CMV',
    yMode: 'pct',
    yMin: -5,
    yMax: 5,
    ySteps: 3,
  });
  assert.equal(sens.cells.length, 3);
  assert.equal(sens.cells[0].length, 3);

  // Multi-month projection NEVER sums position indicators (VALOR_ESTOQUE) or percentages!
  const proj = computeMultiMonthProjection(inds, base, [], {
    horizonMonths: 6,
    startYear: 2026,
    startMonth: 12,
    defaultBehavior: 'constant',
  });
  assert.equal(proj.months.length, 6);
  assert.equal(proj.summariesByCode['EBITDA'].accumulatedTotal, 480000); // Flow sums: 80k * 6
  assert.equal(proj.summariesByCode['VALOR_ESTOQUE'].isPositionIndicator, true);
  assert.equal(proj.summariesByCode['VALOR_ESTOQUE'].accumulatedTotal, null); // Position NEVER summed!
  assert.equal(proj.summariesByCode['VALOR_ESTOQUE'].finalMonthValue, 150000);
  assert.equal(proj.summariesByCode['MARGEM_EBITDA'].accumulatedTotal, null); // Percent NEVER summed!
});

import {
  buildGoalComparisonItems,
  buildHistoricalGoalTrendSeries,
  computeLinearTrend,
  computePointAttainmentPercent,
  resolveMonthlyTarget,
} from './goalChartSeries';
import type { Goal, MonthlyEntry } from '../types';

test('goalChartSeries: interpolates monthlyTargets, computes OLS trend with null gaps, and respects all 3 goal directions', () => {
  const goalHigher: Goal = {
    id: 1,
    companyId: 1,
    name: 'Margem de Contribuição 35%',
    objectiveId: null,
    indicatorId: 7,
    initialValue: 31,
    currentValue: 36,
    targetValue: 35,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 8,
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    monthlyTargets: {
      '2026-01': 32,
      '2026-03': 34,
      '2026-06': 35,
    },
    trackingMode: 'snapshot',
    ownerName: 'Carlos',
    priority: 'critica',
    direction: 'higher_better',
    status: 'atingida',
    notes: '',
    updatedAt: '',
  };

  // Exact match, linear interpolation between Jan (32) and Mar (34) -> Feb (33), and clamping after Jun (35)
  assert.equal(resolveMonthlyTarget(goalHigher, null, 2026, 1), 32);
  assert.equal(resolveMonthlyTarget(goalHigher, null, 2026, 2), 33);
  assert.equal(resolveMonthlyTarget(goalHigher, null, 2026, 10), 35);

  // Direction-aware point attainment
  assert.equal(computePointAttainmentPercent(36, 35, 'higher_better'), 102.9);
  assert.equal(computePointAttainmentPercent(50, 50, 'lower_better'), 100);
  assert.equal(computePointAttainmentPercent(40, 50, 'lower_better'), 125); // Lower than target = >100% attainment
  assert.equal(computePointAttainmentPercent(38, 37.5, 'target_range', 30, 45), 100);
  assert.ok((computePointAttainmentPercent(52, 37.5, 'target_range', 30, 45) ?? 100) < 90);

  // OLS Linear Trend with null gaps
  const trend = computeLinearTrend([10, 12, null, 16, 18, null]);
  assert.equal(trend.direction, 'up');
  assert.equal(trend.slope, 2);
  assert.equal(trend.trendValues[0], 10);
  assert.equal(trend.trendValues[2], 14); // Interpolated inside observed span
  assert.equal(trend.trendValues[4], 18);
  assert.equal(trend.trendValues[5], null); // Not extrapolated outside observed span

  // Degenerate trend (<2 points) safely returns nulls
  const singleTrend = computeLinearTrend([null, 42, null]);
  assert.equal(singleTrend.direction, 'none');
  assert.equal(singleTrend.slope, null);

  // Build comparison + historical series for lower_better indicator (downward slope must be POSITIVE sentiment!)
  const inds = buildSampleFinancialIndicators();
  const cmvGoal: Goal = {
    ...goalHigher,
    id: 2,
    name: 'Reduzir Inadimplência para 2,5%',
    indicatorId: 9,
    initialValue: 4.5,
    currentValue: 2.4,
    targetValue: 2.5,
    monthlyTargets: { '2026-01': 4.0, '2026-06': 2.5 },
    direction: 'lower_better',
  };
  const entries: MonthlyEntry[] = [1, 2, 3, 4, 5, 6].map((m) => ({
    id: m,
    companyId: 1,
    indicatorId: 9,
    year: 2026,
    month: m,
    value: Number((4.2 - m * 0.3).toFixed(2)), // 3.9, 3.6, 3.3, 3.0, 2.7, 2.4
    source: 'ERP',
    notes: '',
    isCalculated: false,
    updatedAt: '',
  }));

  const items = buildGoalComparisonItems([cmvGoal], inds, entries, 2026, 6, true);
  assert.equal(items[0].goalId, 2);
  assert.equal(items[0].actualValue, 2.4);
  assert.equal(items[0].targetValue, 2.5);
  assert.equal(items[0].sentiment, 'positive');
  // Unlinked indicators with targetValue (EBITDA & MARGEM_EBITDA) included when toggle is true
  assert.ok(items.some((it) => it.source === 'indicator' && it.indicator?.code === 'EBITDA'));

  const hist = buildHistoricalGoalTrendSeries(items[0], entries, 2026, 6, '12m');
  assert.equal(hist.points.length, 12);
  assert.equal(hist.trendDirection, 'down');
  assert.equal(hist.trendSentiment, 'positive'); // Downward slope on lower_better is positive!
  assert.equal(hist.monthsEvaluated, 6);
  assert.ok(hist.monthsHit >= 4);
  assert.equal(hist.selectedPoint?.month, 6);
  assert.equal(hist.selectedPoint?.isSelectedMonth, true);
});

import { computeGoalPeriodEvolution } from './goalEvolution';
import type { GoalMonthlyProgress } from '../types';

test('goalEvolution: Mar-Dec cumulative summing, period selection updates, rise/drop MoM sentiment, and snapshot/average modes', () => {
  // Scenario from user brief: Goal created in March, due in December, monthly progress rises and drops
  const salesGoal: Goal = {
    id: 10,
    companyId: 1,
    name: 'Novos Contratos Mar–Dez (R$ 100k)',
    objectiveId: null,
    indicatorId: null,
    initialValue: 0,
    currentValue: 0,
    targetValue: 100000,
    rangeMin: null,
    rangeMax: null,
    tolerancePercent: 10,
    startDate: '2026-03-01',
    dueDate: '2026-12-31',
    monthlyTargets: {},
    trackingMode: 'cumulative',
    ownerName: 'Ana',
    priority: 'alta',
    direction: 'higher_better',
    status: 'no_prazo',
    notes: '',
    updatedAt: '',
  };

  const checkins: GoalMonthlyProgress[] = [
    { id: 1, goalId: 10, companyId: 1, year: 2026, month: 3, value: 20000, notes: 'Início forte', updatedBy: 'Admin', updatedAt: '' },
    { id: 2, goalId: 10, companyId: 1, year: 2026, month: 4, value: 15000, notes: 'Queda sazonal', updatedBy: 'Admin', updatedAt: '' },
    { id: 3, goalId: 10, companyId: 1, year: 2026, month: 5, value: 30000, notes: 'Campanha comercial', updatedBy: 'Admin', updatedAt: '' },
  ];

  // Selecting April: cumulative sum = 20k + 15k = 35k (35%), MoM dropped from 20k -> 15k (-5k, -25%, critical)
  const atApril = computeGoalPeriodEvolution(salesGoal, checkins, [], null, 2026, 4);
  assert.equal(atApril.periodValue, 35000);
  assert.equal(atApril.monthlyValue, 15000);
  assert.equal(atApril.progressPercent, 35);
  assert.equal(atApril.movement, 'down');
  assert.equal(atApril.momDelta, -5000);
  assert.equal(atApril.momPercent, -25);
  assert.equal(atApril.movementSentiment, 'critical');
  assert.equal(atApril.points[1].inWindow, false); // Feb outside Mar..Dec
  assert.equal(atApril.points[2].inWindow, true); // Mar inside Mar..Dec
  assert.equal(atApril.totalMonthsInWindow, 10);
  assert.equal(atApril.filledMonthsInWindow, 3);

  // Selecting May: cumulative sum = 20k + 15k + 30k = 65k (65%), MoM rose from 15k -> 30k (+15k, +100%, positive)
  const atMay = computeGoalPeriodEvolution(salesGoal, checkins, [], null, 2026, 5);
  assert.equal(atMay.periodValue, 65000);
  assert.equal(atMay.progressPercent, 65);
  assert.equal(atMay.movement, 'up');
  assert.equal(atMay.momDelta, 15000);
  assert.equal(atMay.momPercent, 100);
  assert.equal(atMay.movementSentiment, 'positive');

  // Snapshot lower_better goal: dropping from 4.5% -> 3.0% is POSITIVE
  const churnGoal: Goal = {
    ...salesGoal,
    id: 11,
    name: 'Reduzir Churn para 2%',
    initialValue: 5,
    targetValue: 2,
    trackingMode: 'snapshot',
    direction: 'lower_better',
  };
  const churnCheckins: GoalMonthlyProgress[] = [
    { id: 4, goalId: 11, companyId: 1, year: 2026, month: 3, value: 4.5, notes: '', updatedBy: 'Admin', updatedAt: '' },
    { id: 5, goalId: 11, companyId: 1, year: 2026, month: 4, value: 3.0, notes: '', updatedBy: 'Admin', updatedAt: '' },
  ];
  const churnAtApril = computeGoalPeriodEvolution(churnGoal, churnCheckins, [], null, 2026, 4);
  assert.equal(churnAtApril.periodValue, 3.0);
  assert.equal(churnAtApril.movement, 'down');
  assert.equal(churnAtApril.movementSentiment, 'positive');

  // Average mode goal: average of 10, 20, 30 = 20
  const avgGoal: Goal = { ...salesGoal, id: 12, initialValue: 0, targetValue: 25, trackingMode: 'average' };
  const avgCheckins: GoalMonthlyProgress[] = [
    { id: 6, goalId: 12, companyId: 1, year: 2026, month: 3, value: 10, notes: '', updatedBy: 'Admin', updatedAt: '' },
    { id: 7, goalId: 12, companyId: 1, year: 2026, month: 4, value: 20, notes: '', updatedBy: 'Admin', updatedAt: '' },
    { id: 8, goalId: 12, companyId: 1, year: 2026, month: 5, value: 30, notes: '', updatedBy: 'Admin', updatedAt: '' },
  ];
  const avgAtMay = computeGoalPeriodEvolution(avgGoal, avgCheckins, [], null, 2026, 5);
  assert.equal(avgAtMay.periodValue, 20);
  assert.equal(avgAtMay.progressPercent, 80);
});

import {
  DEFAULT_INITIAL_ANALYSIS_INPUT,
  calculateInitialAnalysis,
  computeSimplesEffectiveRatePct,
} from './initialAnalysisEngine';

test('initialAnalysisEngine: Simples LC 123/2006, Fator R opportunity, Break-Even, NCG & Lucro Real loss shield', () => {
  // 1. Progressive Simples Nacional formula: RBT12 = 360k on Anexo I -> ((360k * 0.073) - 5940) / 360k = 5.65%
  const anexoI = computeSimplesEffectiveRatePct(360000, [
    { maxRbt12: 180000, nominalRate: 0.04, deduction: 0 },
    { maxRbt12: 360000, nominalRate: 0.073, deduction: 5940 },
  ]);
  assert.equal(anexoI.eligible, true);
  assert.equal(anexoI.faixa, 2);
  assert.equal(anexoI.ratePct, 5.65);

  // 2. Services SME on Simples Nacional with Fator R < 28% -> triggers Fator R optimization & Anexo V -> III savings
  const servResult = calculateInitialAnalysis({
    ...DEFAULT_INITIAL_ANALYSIS_INPUT,
    activityType: 'servicos',
    currentTaxRegime: 'simples_nacional',
    monthlyRevenue: 85000,
    monthlySalesCount: 85,
    cmvOrDirectCost: 12000,
    cardAndMarketplaceFees: 2500,
    salesCommissions: 3500,
    fixedExpenses: 22000,
    payrollTotal: 10000,
    proLabore: 8000, // 18k / 85k = 21.18% < 28%
    debtServiceMonthly: 4000,
    desiredProfit: 20000,
    pmrDays: 35,
    pmeDays: 0,
    pmpDays: 15,
    currentCashBalance: 25000,
  });

  assert.equal(servResult.ticketMedio, 1000);
  assert.equal(servResult.fatorRApplicable, true);
  assert.ok(servResult.fatorRPct > 21 && servResult.fatorRPct < 22);
  assert.ok(servResult.fatorRAdditionalPayrollNeeded > 5000);
  assert.ok(servResult.fatorRAnnualNetSavings > 10000, 'Expected substantial Fator R net annual tax savings');
  assert.ok(servResult.contributionMarginPct > 40);
  assert.ok(servResult.breakEvenOperational !== null && servResult.breakEvenOperational > 0);
  assert.ok(servResult.breakEvenFinancial !== null && servResult.breakEvenFinancial > servResult.breakEvenOperational);
  assert.ok(servResult.breakEvenEconomic !== null && servResult.breakEvenEconomic > servResult.breakEvenFinancial);
  assert.equal(servResult.financialCycleDays, 20); // 0 + 35 - 15
  assert.ok(servResult.ncgValue > 0);
  assert.ok(servResult.treasuryBalance < 0); // Cash 25k < NCG ~91k
  assert.ok(servResult.findings.some((f) => f.id === 'fator-r-opportunity'));
  assert.ok(servResult.findings.some((f) => f.id === 'negative-treasury-ncg'));

  // 3. Commerce SME operating at a loss -> Lucro Real pays 0 IRPJ/CSLL while Lucro Presumido still pays profit tax
  const lossResult = calculateInitialAnalysis({
    ...DEFAULT_INITIAL_ANALYSIS_INPUT,
    activityType: 'comercio',
    currentTaxRegime: 'lucro_presumido',
    monthlyRevenue: 300000, // presumed IRPJ base = 24k > 20k -> triggers 10% IRPJ surcharge
    cmvOrDirectCost: 210000,
    fixedExpenses: 85000,
    payrollTotal: 25000,
    proLabore: 10000,
  });
  const presumido = lossResult.taxComparison.find((t) => t.regime === 'lucro_presumido')!;
  const real = lossResult.taxComparison.find((t) => t.regime === 'lucro_real')!;
  assert.ok(presumido.monthlyProfitTax > 0, 'Lucro Presumido must charge IRPJ/CSLL even at a loss');
  assert.equal(real.monthlyProfitTax, 0, 'Lucro Real must charge 0 IRPJ/CSLL when LAIR <= 0');
  assert.ok(lossResult.findings.some((f) => f.id === 'below-breakeven'));
});

import {
  SME_PROFILE_PRESETS,
  evaluateGuideSteps,
  generateProfileSuggestedActions,
} from './initialAnalysisGuide';

test('initialAnalysisGuide: evaluates 5-step readiness and tailors 5W2H actions to SME profile', () => {
  // 1. Serviços profile with Fator R < 28% and negative treasury -> suggests Fator R + NCG actions
  const servInput = { ...DEFAULT_INITIAL_ANALYSIS_INPUT, ...SME_PROFILE_PRESETS.servicos.sampleInput };
  const servAnalysis = calculateInitialAnalysis(servInput);
  const servActions = generateProfileSuggestedActions(servInput, servAnalysis);
  assert.ok(servActions.some((a) => a.id === 'act-fator-r' && a.linkedIndicatorCode === 'ALIQUOTA_EFETIVA'));
  assert.ok(servActions.some((a) => a.id === 'act-ncg-cash-gap' && a.linkedIndicatorCode === 'NCG'));

  const steps = evaluateGuideSteps(servInput, servAnalysis, servActions.filter((a) => a.defaultSelected).length);
  assert.equal(steps.length, 5);
  assert.equal(steps.every((s) => s.completed), true);

  // 2. Comércio profile with compressed MC -> recommends Curva ABC / markup action specific to Comércio
  const comInput = {
    ...DEFAULT_INITIAL_ANALYSIS_INPUT,
    ...SME_PROFILE_PRESETS.comercio.sampleInput,
    cmvOrDirectCost: 84000, // pushes MC well below 32% benchmark
  };
  const comAnalysis = calculateInitialAnalysis(comInput);
  const comActions = generateProfileSuggestedActions(comInput, comAnalysis);
  const marginAct = comActions.find((a) => a.id === 'act-margin-recovery');
  assert.ok(marginAct, 'Expected compressed margin recovery action for Comércio');
  assert.match(marginAct!.how, /Curva ABC/i);

  // 3. Misto profile always suggests NF-e vs NFS-e segregation when tax regime is already optimal
  const mistoInput = { ...DEFAULT_INITIAL_ANALYSIS_INPUT, ...SME_PROFILE_PRESETS.misto.sampleInput };
  const mistoAnalysis = calculateInitialAnalysis(mistoInput);
  const mistoActions = generateProfileSuggestedActions(mistoInput, mistoAnalysis);
  assert.ok(mistoActions.length >= 2);
});





