import type {
  BasePeriodMode,
  Indicator,
  MonthlyEntry,
  ProjectionConfig,
  ProjectionMonthPoint,
  ProjectionResult,
  SensitivityCell,
  SensitivityConfig,
  SensitivityMatrixResult,
  SimulationConflict,
  SimulationIndicatorResult,
  SimulationRunResult,
  SimulationVariable,
  VariableAdjustmentType,
  VariableBehaviorRule,
  WaterfallStep,
  GoalSeekConfig,
  GoalSeekResult,
} from '../types.ts';
import {
  aggregateIndicatorValues,
  evaluateTargetSentiment,
  evaluateVariationSentiment,
} from './analyticsEngine.ts';
import {
  evaluateFormula,
  extractFormulaDependencies,
  sortIndicatorsTopologically,
  validateFormula,
} from './formulaEngine.ts';
import { MONTHS_PT_SHORT } from './brNumber.ts';

export interface BaseScenarioComputation {
  valuesByCode: Record<string, number | null>;
  valuesById: Record<number, number | null>;
  periodLabel: string;
  monthsUsed: { year: number; month: number }[];
  missingCodes: string[];
}

/**
 * Computes the real baseline values for all company indicators according to the chosen base mode,
 * strictly respecting each indicator's aggregation rule and recalculating derived formulas.
 * Never mutates official entries.
 */
export function computeBaseValues(
  indicators: Indicator[],
  entries: MonthlyEntry[],
  options: {
    mode: BasePeriodMode;
    year: number;
    month: number;
    customStart?: string; // "YYYY-MM"
    customEnd?: string; // "YYYY-MM"
    savedSnapshot?: Record<string, number | null>;
    savedLabel?: string;
  }
): BaseScenarioComputation {
  if (options.mode === 'saved_scenario' && options.savedSnapshot) {
    const valuesByCode: Record<string, number | null> = {};
    const valuesById: Record<number, number | null> = {};
    const missingCodes: string[] = [];
    for (const ind of indicators) {
      const v =
        ind.code in options.savedSnapshot ? options.savedSnapshot[ind.code] : null;
      valuesByCode[ind.code] = v;
      valuesById[ind.id] = v;
      if (v === null) missingCodes.push(ind.code);
    }
    return {
      valuesByCode,
      valuesById,
      periodLabel: options.savedLabel || 'Cenário salvo anterior',
      monthsUsed: [],
      missingCodes,
    };
  }

  // Build lookup: `${indicatorId}|${year}|${month}` -> number | null
  const entryMap = new Map<string, number | null>();
  const populatedPeriods = new Set<string>();
  for (const e of entries) {
    entryMap.set(`${e.indicatorId}|${e.year}|${e.month}`, e.value);
    if (e.value !== null && e.value !== undefined) {
      populatedPeriods.add(`${e.year}-${String(e.month).padStart(2, '0')}`);
    }
  }

  const getYMList = (): { months: { year: number; month: number }[]; label: string } => {
    const { mode, year, month } = options;
    if (mode === 'month') {
      return {
        months: [{ year, month }],
        label: `${MONTHS_PT_SHORT[month - 1]}/${year}`,
      };
    }

    if (mode === 'last_filled') {
      const sorted = Array.from(populatedPeriods).sort();
      const latest = sorted[sorted.length - 1];
      if (!latest) {
        return { months: [{ year, month }], label: `Sem lançamentos (${MONTHS_PT_SHORT[month - 1]}/${year})` };
      }
      const [yStr, mStr] = latest.split('-');
      const ly = Number(yStr);
      const lm = Number(mStr);
      return {
        months: [{ year: ly, month: lm }],
        label: `Último mês preenchido (${MONTHS_PT_SHORT[lm - 1]}/${ly})`,
      };
    }

    if (mode === 'ytd') {
      const list: { year: number; month: number }[] = [];
      for (let m = 1; m <= month; m++) list.push({ year, month: m });
      return {
        months: list,
        label: `Acumulado no ano (Jan–${MONTHS_PT_SHORT[month - 1]}/${year})`,
      };
    }

    if (mode === 'avg_3m' || mode === 'avg_6m' || mode === 'avg_12m') {
      const count = mode === 'avg_3m' ? 3 : mode === 'avg_6m' ? 6 : 12;
      const list: { year: number; month: number }[] = [];
      for (let offset = count - 1; offset >= 0; offset--) {
        let m = month - offset;
        let y = year;
        while (m <= 0) {
          m += 12;
          y -= 1;
        }
        list.push({ year: y, month: m });
      }
      return {
        months: list,
        label: `Média dos últimos ${count} meses (até ${MONTHS_PT_SHORT[month - 1]}/${year})`,
      };
    }

    // custom_range
    const startParts = (options.customStart || `${year}-01`).split('-').map(Number);
    const endParts = (options.customEnd || `${year}-${String(month).padStart(2, '0')}`).split('-').map(Number);
    let sy = startParts[0] || year;
    let sm = startParts[1] || 1;
    const ey = endParts[0] || year;
    const em = endParts[1] || month;
    const list: { year: number; month: number }[] = [];
    let guard = 0;
    while ((sy < ey || (sy === ey && sm <= em)) && guard < 60) {
      list.push({ year: sy, month: sm });
      sm++;
      if (sm > 12) {
        sm = 1;
        sy++;
      }
      guard++;
    }
    if (list.length === 0) list.push({ year, month });
    const first = list[0];
    const last = list[list.length - 1];
    return {
      months: list,
      label: `Período ${MONTHS_PT_SHORT[first.month - 1]}/${first.year} – ${MONTHS_PT_SHORT[last.month - 1]}/${last.year}`,
    };
  };

  const { months, label } = getYMList();
  const isAverageMode =
    options.mode === 'avg_3m' || options.mode === 'avg_6m' || options.mode === 'avg_12m';

  const sorted = sortIndicatorsTopologically(indicators);
  const valuesByCode: Record<string, number | null> = {};
  const valuesById: Record<number, number | null> = {};
  const missingCodes: string[] = [];

  // First pass: base/manual indicators (and non-formula indicators)
  for (const ind of sorted) {
    const series = months.map(
      ({ year: y, month: m }) => entryMap.get(`${ind.id}|${y}|${m}`) ?? null
    );
    const hasFormula = Boolean(ind.formula && ind.formula.trim().length > 0);

    if (months.length === 1) {
      const val = series[0];
      valuesByCode[ind.code] = val;
      valuesById[ind.id] = val;
    } else if (!hasFormula) {
      if (isAverageMode) {
        const valid = series.filter((v): v is number => v !== null && !Number.isNaN(v));
        if (valid.length === 0) {
          valuesByCode[ind.code] = null;
        } else if (ind.aggregation === 'last') {
          // Position/stock indicator: average position over window
          valuesByCode[ind.code] = valid.reduce((a, b) => a + b, 0) / valid.length;
        } else {
          valuesByCode[ind.code] = valid.reduce((a, b) => a + b, 0) / valid.length;
        }
      } else {
        valuesByCode[ind.code] = aggregateIndicatorValues(ind, series);
      }
      valuesById[ind.id] = valuesByCode[ind.code];
    }
  }

  // Second pass: recalculate formula indicators in topological order so derived percentages & totals stay exact
  for (const ind of sorted) {
    const hasFormula = Boolean(ind.formula && ind.formula.trim().length > 0);
    if (!hasFormula) continue;

    if (months.length === 1) {
      // If single month already had a stored value, verify via formula if inputs exist, else keep stored
      const stored = valuesByCode[ind.code];
      const evalRes = evaluateFormula(ind.formula, {
        getCurrentValue: (c) => valuesByCode[c] ?? null,
      });
      const resolved = evalRes.value !== null ? evalRes.value : stored;
      valuesByCode[ind.code] = resolved;
      valuesById[ind.id] = resolved;
    } else {
      const evalRes = evaluateFormula(ind.formula, {
        getCurrentValue: (c) => valuesByCode[c] ?? null,
      });
      if (evalRes.value !== null) {
        valuesByCode[ind.code] = evalRes.value;
      } else {
        const series = months.map(
          ({ year: y, month: m }) => entryMap.get(`${ind.id}|${y}|${m}`) ?? null
        );
        valuesByCode[ind.code] = aggregateIndicatorValues(ind, series, indicators, valuesByCode);
      }
      valuesById[ind.id] = valuesByCode[ind.code];
    }
  }

  for (const ind of indicators) {
    if (valuesByCode[ind.code] === null || valuesByCode[ind.code] === undefined) {
      missingCodes.push(ind.code);
    }
  }

  return {
    valuesByCode,
    valuesById,
    periodLabel: label,
    monthsUsed: months,
    missingCodes,
  };
}

/**
 * Applies a single adjustment operation to a base numeric value, strictly differentiating
 * relative percentage variation (% increase/decrease) vs percentage points (p.p.).
 */
export function applySingleAdjustment(
  baseValue: number | null,
  adjustmentType: VariableAdjustmentType,
  adjustmentValue: number | null,
  referenceIndicatorValue?: number | null
): number | null {
  if (adjustmentValue === null || Number.isNaN(adjustmentValue)) return baseValue;

  if (adjustmentType === 'replace' || adjustmentType === 'target_value') {
    return adjustmentValue;
  }

  if (adjustmentType === 'proportion_of') {
    if (referenceIndicatorValue === null || referenceIndicatorValue === undefined) return null;
    return referenceIndicatorValue * (adjustmentValue / 100);
  }

  if (baseValue === null || baseValue === undefined || Number.isNaN(baseValue)) {
    return null;
  }

  const cleanFloat = (n: number) => Math.round(n * 1e6) / 1e6;

  switch (adjustmentType) {
    case 'pct_increase':
      return cleanFloat(baseValue * (1 + adjustmentValue / 100));
    case 'pct_decrease':
      return cleanFloat(baseValue * (1 - adjustmentValue / 100));
    case 'abs_increase':
      return cleanFloat(baseValue + adjustmentValue);
    case 'abs_decrease':
      return cleanFloat(baseValue - adjustmentValue);
    case 'pp_increase':
      return cleanFloat(baseValue + adjustmentValue);
    case 'pp_decrease':
      return cleanFloat(baseValue - adjustmentValue);
    default:
      return baseValue;
  }
}

/**
 * Returns all transitive upstream dependency codes of a calculated indicator.
 */
export function getUpstreamDependencies(
  indicatorCode: string,
  indicators: Indicator[]
): Set<string> {
  const byCode = new Map(indicators.map((i) => [i.code, i]));
  const result = new Set<string>();
  const stack = [indicatorCode];
  while (stack.length > 0) {
    const code = stack.pop()!;
    const ind = byCode.get(code);
    if (!ind?.formula) continue;
    const deps = extractFormulaDependencies(ind.formula);
    for (const d of deps) {
      if (!result.has(d) && d !== indicatorCode) {
        result.add(d);
        stack.push(d);
      }
    }
  }
  return result;
}

/**
 * Detects logical conflicts, duplicate adjustments, formula overrides, and circular references
 * before or during simulation execution.
 */
export function detectSimulationConflicts(
  indicators: Indicator[],
  variables: SimulationVariable[]
): SimulationConflict[] {
  const conflicts: SimulationConflict[] = [];
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const activeVars = variables.filter((v) => v.active);

  // 1. Duplicate adjustments on the same indicator
  const countByInd = new Map<number, SimulationVariable[]>();
  for (const v of activeVars) {
    const list = countByInd.get(v.indicatorId) || [];
    list.push(v);
    countByInd.set(v.indicatorId, list);
  }
  countByInd.forEach((list, indId) => {
    if (list.length > 1) {
      const ind = byId.get(indId);
      conflicts.push({
        id: `dup-${indId}`,
        severity: 'error',
        type: 'duplicate_variable',
        indicatorCode: ind?.code || String(indId),
        message: `O indicador "${ind?.name || indId}" possui ${list.length} ajustes ativos simultâneos. Desative ou remova a duplicidade para evitar contagem dupla.`,
      });
    }
  });

  // 2. Calculated indicator adjusted directly vs upstream inputs also adjusted
  const activeCodes = new Set(
    activeVars.map((v) => byId.get(v.indicatorId)?.code).filter(Boolean) as string[]
  );

  for (const v of activeVars) {
    const ind = byId.get(v.indicatorId);
    if (!ind || !ind.formula?.trim()) continue;

    // Validate formula health
    const check = validateFormula(ind.code, ind.formula, indicators);
    if (!check.valid) {
      conflicts.push({
        id: `formula-${ind.code}`,
        severity: 'error',
        type: 'invalid_formula',
        indicatorCode: ind.code,
        message: `Fórmula inválida ou circular em "${ind.name}": ${check.error}`,
      });
    }

    const upstream = getUpstreamDependencies(ind.code, indicators);
    const overlapping = Array.from(upstream).filter((code) => activeCodes.has(code));
    if (overlapping.length > 0) {
      conflicts.push({
        id: `override-conflict-${ind.code}`,
        severity: 'warning',
        type: 'calculated_and_upstream_conflict',
        indicatorCode: ind.code,
        relatedCodes: overlapping,
        message: `Conflito de premissas: "${ind.name}" é calculado por fórmula (${ind.formula}), mas você alterou tanto este indicador quanto variáveis que o compõem (${overlapping.join(', ')}). Escolha se deseja manter o cálculo automático ou sobrescrever manualmente.`,
      });
    } else {
      conflicts.push({
        id: `calc-override-${ind.code}`,
        severity: 'info',
        type: 'calculated_override',
        indicatorCode: ind.code,
        message: `"${ind.name}" é um indicador calculado por fórmula. O ajuste direto sobrescreverá sua fórmula apenas dentro desta simulação.`,
      });
    }
  }

  return conflicts;
}

/**
 * Pure What-If simulation engine:
 * - Never mutates inputs or official data.
 * - Fixed expenses NEVER vary with revenue unless explicitly configured via `behaviorRules`.
 * - Recalculates all dependent formulas in topological order.
 * - Strictly distinguishes relative % vs percentage points (p.p.).
 */
export function runSimulation(
  indicators: Indicator[],
  baseValuesByCode: Record<string, number | null>,
  variables: SimulationVariable[],
  behaviorRules: VariableBehaviorRule[] = [],
  options: {
    conflictMode?: 'keep_formula' | 'override_calculated';
  } = {}
): SimulationRunResult {
  const conflictMode = options.conflictMode ?? 'keep_formula';
  const sorted = sortIndicatorsTopologically(indicators);
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const byCode = new Map(indicators.map((i) => [i.code, i]));

  const conflicts = detectSimulationConflicts(indicators, variables);
  const activeVars = variables.filter((v) => v.active);

  // Deduplicate by indicatorId (keep first active if duplicate exists, while flagging conflict)
  const varByCode = new Map<string, SimulationVariable>();
  for (const v of activeVars) {
    const ind = byId.get(v.indicatorId);
    if (ind && !varByCode.has(ind.code)) {
      varByCode.set(ind.code, v);
    }
  }

  const ruleByCode = new Map<string, VariableBehaviorRule>();
  for (const r of behaviorRules) {
    ruleByCode.set(r.indicatorCode, r);
  }

  // Start projected map with base values
  const projectedByCode: Record<string, number | null> = {};
  for (const ind of indicators) {
    projectedByCode[ind.code] =
      ind.code in baseValuesByCode ? baseValuesByCode[ind.code] : null;
  }

  const formulaErrors: Record<string, string> = {};
  const overriddenCodes = new Set<string>();
  const directlyAdjustedInputCodes = new Set<string>();

  // Step 1: Apply direct adjustments to non-calculated (input) indicators first
  for (const ind of sorted) {
    const hasFormula = Boolean(ind.formula && ind.formula.trim().length > 0);
    if (hasFormula) continue;
    const v = varByCode.get(ind.code);
    if (!v) continue;

    if (v.adjustmentType === 'proportion_of') continue; // handled after reference resolves

    const baseVal = baseValuesByCode[ind.code] ?? null;
    projectedByCode[ind.code] = applySingleAdjustment(
      baseVal,
      v.adjustmentType,
      v.value
    );
    directlyAdjustedInputCodes.add(ind.code);
  }

  // Step 2: Intermediate pass for formula indicators that serve as proportion drivers (e.g. RECEITA_LIQUIDA)
  const evalCalculatedPass = (allowOverrides: boolean) => {
    for (const ind of sorted) {
      const hasFormula = Boolean(ind.formula && ind.formula.trim().length > 0);
      if (!hasFormula) continue;

      const directVar = varByCode.get(ind.code);
      const hasUpstreamConflict = conflicts.some(
        (c) =>
          c.type === 'calculated_and_upstream_conflict' &&
          c.indicatorCode === ind.code
      );

      const shouldOverride =
        allowOverrides &&
        directVar &&
        (!hasUpstreamConflict || conflictMode === 'override_calculated');

      if (shouldOverride && directVar) {
        const refVal = directVar.referenceIndicatorCode
          ? projectedByCode[directVar.referenceIndicatorCode] ?? null
          : null;
        projectedByCode[ind.code] = applySingleAdjustment(
          baseValuesByCode[ind.code] ?? null,
          directVar.adjustmentType,
          directVar.value,
          refVal
        );
        overriddenCodes.add(ind.code);
        continue;
      }

      const res = evaluateFormula(ind.formula, {
        getCurrentValue: (c) => projectedByCode[c] ?? null,
      });
      projectedByCode[ind.code] = res.value;
      if (res.error) {
        formulaErrors[ind.code] = res.error;
      } else {
        delete formulaErrors[ind.code];
      }
    }
  };

  evalCalculatedPass(false);

  // Step 3: Apply explicit proportional behavior rules & proportion_of adjustments to input indicators
  for (const ind of sorted) {
    const hasFormula = Boolean(ind.formula && ind.formula.trim().length > 0);
    if (hasFormula) continue;

    // 3a. Direct `proportion_of` variable
    const directVar = varByCode.get(ind.code);
    if (directVar && directVar.adjustmentType === 'proportion_of' && directVar.referenceIndicatorCode) {
      const refVal = projectedByCode[directVar.referenceIndicatorCode] ?? null;
      projectedByCode[ind.code] = applySingleAdjustment(
        baseValuesByCode[ind.code] ?? null,
        'proportion_of',
        directVar.value,
        refVal
      );
      directlyAdjustedInputCodes.add(ind.code);
      continue;
    }

    // 3b. Explicit behavior rule (only if not directly overridden by a variable)
    if (directlyAdjustedInputCodes.has(ind.code)) continue;
    const rule = ruleByCode.get(ind.code);
    if (!rule) continue;
    if (rule.behavior === 'fixed' || rule.behavior === 'independent' || rule.behavior === 'calculated') {
      continue;
    }

    let driverCode: string | null = null;
    if (rule.behavior === 'prop_revenue') {
      driverCode = byCode.has('FAT_BRUTO')
        ? 'FAT_BRUTO'
        : byCode.has('RECEITA_LIQUIDA')
        ? 'RECEITA_LIQUIDA'
        : null;
    } else if (rule.behavior === 'prop_volume') {
      driverCode = byCode.has('VOL_VENDAS') ? 'VOL_VENDAS' : null;
    } else if (rule.behavior === 'prop_indicator' || rule.behavior === 'custom') {
      driverCode = rule.referenceIndicatorCode || null;
    }

    if (driverCode && driverCode !== ind.code) {
      const driverBase = baseValuesByCode[driverCode];
      const driverProj = projectedByCode[driverCode];
      const indBase = baseValuesByCode[ind.code];
      if (
        driverBase !== null &&
        driverBase !== undefined &&
        driverBase !== 0 &&
        driverProj !== null &&
        driverProj !== undefined &&
        indBase !== null &&
        indBase !== undefined
      ) {
        const elasticity = rule.factor ?? 1;
        const relChange = (driverProj - driverBase) / driverBase;
        projectedByCode[ind.code] = indBase * (1 + relChange * elasticity);
      }
    }
  }

  // Step 4: Final topological recalculation of all formula indicators
  evalCalculatedPass(true);

  // Step 5: Assemble detailed per-indicator results
  const resultsByCode: Record<string, SimulationIndicatorResult> = {};
  const resultsList: SimulationIndicatorResult[] = [];

  for (const ind of indicators) {
    const baseValue = baseValuesByCode[ind.code] ?? null;
    const projectedValue = projectedByCode[ind.code] ?? null;
    const absDelta =
      baseValue !== null && projectedValue !== null ? projectedValue - baseValue : null;
    const pctDelta =
      absDelta !== null && baseValue !== null && baseValue !== 0
        ? (absDelta / Math.abs(baseValue)) * 100
        : null;
    const ppDelta = ind.unit === 'percent' ? absDelta : null;

    const isPosition = ind.aggregation === 'last';
    const isFlowAnnualizable =
      !isPosition &&
      ind.unit !== 'percent' &&
      ind.unit !== 'days' &&
      ind.unit !== 'index';
    const monthlyImpact = absDelta;
    const annualizedImpact =
      isFlowAnnualizable && absDelta !== null ? absDelta * 12 : null;

    const variationSentiment = evaluateVariationSentiment(
      projectedValue,
      baseValue,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );
    const baseTargetSentiment = evaluateTargetSentiment(
      baseValue,
      ind.targetValue,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );
    const projectedTargetSentiment = evaluateTargetSentiment(
      projectedValue,
      ind.targetValue,
      ind.direction,
      ind.targetRangeMin,
      ind.targetRangeMax
    );

    const targetGapProjected =
      projectedValue !== null && ind.targetValue !== null
        ? projectedValue - ind.targetValue
        : null;

    const item: SimulationIndicatorResult = {
      indicatorId: ind.id,
      code: ind.code,
      name: ind.name,
      unit: ind.unit,
      customUnit: ind.customUnit,
      decimals: ind.decimals,
      direction: ind.direction,
      isCalculated: Boolean(ind.formula && ind.formula.trim().length > 0),
      isFormulaOverridden: overriddenCodes.has(ind.code),
      isPositionIndicator: isPosition,
      baseValue,
      projectedValue,
      absDelta,
      pctDelta,
      ppDelta,
      monthlyImpact,
      annualizedImpact,
      targetValue: ind.targetValue,
      targetGapProjected,
      variationSentiment,
      baseTargetSentiment,
      projectedTargetSentiment,
      hitTargetInProjection: projectedTargetSentiment === 'positive',
      formulaError: formulaErrors[ind.code] || null,
    };

    resultsByCode[ind.code] = item;
    resultsList.push(item);
  }

  return {
    resultsByCode,
    resultsList,
    conflicts,
  };
}

/**
 * Computes sequential Waterfall contributions in the exact order of active variables
 * so that `baseValue + sum(steps.delta) === projectedValue` identically (telescoping sum).
 */
export function computeWaterfallSteps(
  indicators: Indicator[],
  baseValuesByCode: Record<string, number | null>,
  variables: SimulationVariable[],
  targetIndicatorCode: string,
  behaviorRules: VariableBehaviorRule[] = [],
  conflictMode: 'keep_formula' | 'override_calculated' = 'keep_formula'
): WaterfallStep[] {
  const activeVars = variables.filter((v) => v.active);
  const byId = new Map(indicators.map((i) => [i.id, i]));

  const baseRun = runSimulation(indicators, baseValuesByCode, [], behaviorRules, { conflictMode });
  const startVal = baseRun.resultsByCode[targetIndicatorCode]?.projectedValue ?? 0;

  const steps: WaterfallStep[] = [
    {
      id: 'base',
      label: 'Base Atual',
      kind: 'base',
      delta: startVal,
      cumulativeStart: 0,
      cumulativeEnd: startVal,
    },
  ];

  let prevVal = startVal;
  const applied: SimulationVariable[] = [];

  for (const v of activeVars) {
    applied.push(v);
    const run = runSimulation(indicators, baseValuesByCode, applied, behaviorRules, {
      conflictMode,
    });
    const nextVal = run.resultsByCode[targetIndicatorCode]?.projectedValue ?? prevVal;
    const delta = nextVal - prevVal;
    const ind = byId.get(v.indicatorId);
    steps.push({
      id: v.id,
      label: ind ? ind.name : `Variável ${v.indicatorId}`,
      kind: 'delta',
      delta,
      cumulativeStart: prevVal,
      cumulativeEnd: nextVal,
      indicatorCode: ind?.code,
    });
    prevVal = nextVal;
  }

  steps.push({
    id: 'projected',
    label: 'Projetado Final',
    kind: 'total',
    delta: prevVal,
    cumulativeStart: 0,
    cumulativeEnd: prevVal,
  });

  return steps;
}

/**
 * Computes 1D or 2D Sensitivity Matrix for a target output indicator across 1 or 2 input variables.
 */
export function computeSensitivityMatrix(
  indicators: Indicator[],
  baseValuesByCode: Record<string, number | null>,
  baseVariables: SimulationVariable[],
  config: SensitivityConfig,
  behaviorRules: VariableBehaviorRule[] = []
): SensitivityMatrixResult {
  const byCode = new Map(indicators.map((i) => [i.code, i]));
  const targetInd = byCode.get(config.targetIndicatorCode);
  const xInd = byCode.get(config.xIndicatorCode);
  const yInd = config.yIndicatorCode ? byCode.get(config.yIndicatorCode) : undefined;

  const buildAxis = (min: number, max: number, steps: number): number[] => {
    const safeSteps = Math.max(2, Math.min(11, Math.round(steps)));
    const arr: number[] = [];
    for (let i = 0; i < safeSteps; i++) {
      const val = min + ((max - min) * i) / (safeSteps - 1);
      arr.push(Math.round(val * 100) / 100);
    }
    return arr;
  };

  const xValues = buildAxis(config.xMin, config.xMax, config.xSteps);
  const yValues = yInd
    ? buildAxis(config.yMin ?? -10, config.yMax ?? 10, config.ySteps ?? 5)
    : [0];

  const makeOverrideVar = (
    ind: Indicator,
    mode: 'pct' | 'abs' | 'pp' | 'replace',
    val: number,
    suffix: string
  ): SimulationVariable => {
    let adjustmentType: VariableAdjustmentType = 'replace';
    let adjValue = val;
    if (mode === 'pct') {
      adjustmentType = val >= 0 ? 'pct_increase' : 'pct_decrease';
      adjValue = Math.abs(val);
    } else if (mode === 'abs') {
      adjustmentType = val >= 0 ? 'abs_increase' : 'abs_decrease';
      adjValue = Math.abs(val);
    } else if (mode === 'pp') {
      adjustmentType = val >= 0 ? 'pp_increase' : 'pp_decrease';
      adjValue = Math.abs(val);
    }
    return {
      id: `sens-${suffix}-${ind.code}`,
      indicatorId: ind.id,
      indicatorCode: ind.code,
      adjustmentType,
      value: adjValue,
      active: true,
    };
  };

  const baseTarget = baseValuesByCode[config.targetIndicatorCode] ?? null;
  const cells: SensitivityCell[][] = [];
  let bestCell: SensitivityCell | null = null;
  let worstCell: SensitivityCell | null = null;

  for (const yv of yValues) {
    const row: SensitivityCell[] = [];
    for (const xv of xValues) {
      const filteredVars = baseVariables.filter((v) => {
        const ind = indicators.find((i) => i.id === v.indicatorId);
        if (!ind) return false;
        if (ind.code === config.xIndicatorCode) return false;
        if (yInd && ind.code === yInd.code) return false;
        return true;
      });

      const testVars = [...filteredVars];
      if (xInd) testVars.push(makeOverrideVar(xInd, config.xMode, xv, 'x'));
      if (yInd) testVars.push(makeOverrideVar(yInd, config.yMode || 'pct', yv, 'y'));

      const run = runSimulation(indicators, baseValuesByCode, testVars, behaviorRules);
      const res = run.resultsByCode[config.targetIndicatorCode];
      const val = res?.projectedValue ?? null;
      const delta = val !== null && baseTarget !== null ? val - baseTarget : null;
      const isDeficit = val !== null && val < 0;
      const hitsTarget = res?.hitTargetInProjection ?? false;
      const sentiment = res?.variationSentiment ?? 'neutral';

      const cell: SensitivityCell = {
        xValue: xv,
        yValue: yInd ? yv : null,
        resultValue: val,
        delta,
        isDeficit,
        hitsTarget,
        sentiment,
      };
      row.push(cell);

      if (val !== null && targetInd) {
        const isHigherBetter = targetInd.direction !== 'lower_better';
        if (
          !bestCell ||
          bestCell.resultValue === null ||
          (isHigherBetter ? val > bestCell.resultValue : val < bestCell.resultValue)
        ) {
          bestCell = cell;
        }
        if (
          !worstCell ||
          worstCell.resultValue === null ||
          (isHigherBetter ? val < worstCell.resultValue : val > worstCell.resultValue)
        ) {
          worstCell = cell;
        }
      }
    }
    cells.push(row);
  }

  return {
    xValues,
    yValues: yInd ? yValues : [],
    cells,
    bestCell,
    worstCell,
    targetIndicatorCode: config.targetIndicatorCode,
  };
}

/**
 * Reverse Goal Seek ("Qual resultado preciso alcançar?"):
 * Solves mathematically for the exact value of `adjustableIndicatorCode` required so that
 * `targetIndicatorCode` reaches `desiredTargetValue`, using the exact formula engine.
 * Explicitly reports unsolvable, out-of-bounds, insensitive, or missing-data cases without inventing values.
 */
export function solveReverseGoalSeek(
  indicators: Indicator[],
  baseValuesByCode: Record<string, number | null>,
  baseVariables: SimulationVariable[],
  config: GoalSeekConfig,
  behaviorRules: VariableBehaviorRule[] = []
): GoalSeekResult {
  const byCode = new Map(indicators.map((i) => [i.code, i]));
  const targetInd = byCode.get(config.targetIndicatorCode);
  const adjInd = byCode.get(config.adjustableIndicatorCode);

  if (!targetInd || !adjInd) {
    return {
      status: 'MISSING_DATA',
      message: 'Indicador alvo ou variável ajustável não encontrados.',
      requiredValue: null,
      currentAdjustableValue: null,
      absDelta: null,
      pctDelta: null,
      achievedTargetValue: null,
    };
  }

  const currentAdj = baseValuesByCode[adjInd.code] ?? null;
  if (currentAdj === null || Number.isNaN(currentAdj)) {
    return {
      status: 'MISSING_DATA',
      message: `O indicador ajustável "${adjInd.name}" não possui valor base preenchido no período selecionado.`,
      requiredValue: null,
      currentAdjustableValue: null,
      absDelta: null,
      pctDelta: null,
      achievedTargetValue: null,
    };
  }

  if (adjInd.code === targetInd.code) {
    const req = config.desiredTargetValue;
    if (
      (config.minBound !== undefined && config.minBound !== null && req < config.minBound) ||
      (config.maxBound !== undefined && config.maxBound !== null && req > config.maxBound)
    ) {
      return {
        status: 'OUT_OF_BOUNDS',
        message: `O valor necessário (${req}) está fora dos limites definidos.`,
        requiredValue: req,
        currentAdjustableValue: currentAdj,
        absDelta: req - currentAdj,
        pctDelta: currentAdj !== 0 ? ((req - currentAdj) / Math.abs(currentAdj)) * 100 : null,
        achievedTargetValue: req,
      };
    }
    return {
      status: 'SOLVED',
      message: 'Meta direta aplicada sobre o próprio indicador.',
      requiredValue: req,
      currentAdjustableValue: currentAdj,
      absDelta: req - currentAdj,
      pctDelta: currentAdj !== 0 ? ((req - currentAdj) / Math.abs(currentAdj)) * 100 : null,
      achievedTargetValue: req,
    };
  }

  const otherVars = baseVariables.filter((v) => v.indicatorId !== adjInd.id && v.active);

  const evalTargetAt = (x: number): number | null => {
    const vars: SimulationVariable[] = [
      ...otherVars,
      {
        id: 'goalseek-probe',
        indicatorId: adjInd.id,
        indicatorCode: adjInd.code,
        adjustmentType: 'replace',
        value: x,
        active: true,
      },
    ];
    const run = runSimulation(indicators, baseValuesByCode, vars, behaviorRules, {
      conflictMode: 'keep_formula',
    });
    const res = run.resultsByCode[targetInd.code];
    return res?.projectedValue ?? null;
  };

  const f0 = evalTargetAt(currentAdj);
  if (f0 === null) {
    return {
      status: 'MISSING_DATA',
      message: `Não foi possível calcular "${targetInd.name}" com os dados base atuais (verifique dependências faltantes ou divisão por zero).`,
      requiredValue: null,
      currentAdjustableValue: currentAdj,
      absDelta: null,
      pctDelta: null,
      achievedTargetValue: null,
    };
  }

  // Sensitivity check: verify target actually responds to adjustable indicator
  const step = Math.max(Math.abs(currentAdj) * 0.05, 1);
  const fPlus = evalTargetAt(currentAdj + step);
  const fMinus = evalTargetAt(currentAdj - step);
  const hasSensitivity =
    (fPlus !== null && Math.abs(fPlus - f0) > 1e-9) ||
    (fMinus !== null && Math.abs(fMinus - f0) > 1e-9);

  if (!hasSensitivity) {
    return {
      status: 'NO_DEPENDENCY',
      message: `O indicador "${targetInd.name}" não depende matematicamente de "${adjInd.name}" nas fórmulas ou regras atuais.`,
      requiredValue: null,
      currentAdjustableValue: currentAdj,
      absDelta: null,
      pctDelta: null,
      achievedTargetValue: f0,
    };
  }

  const desired = config.desiredTargetValue;
  const g = (x: number): number | null => {
    const val = evalTargetAt(x);
    return val === null ? null : val - desired;
  };

  // Helper: solve unconstrained or within [loLimit, hiLimit]
  const solveInRange = (
    loLimit: number | null,
    hiLimit: number | null
  ): { x: number; fx: number } | null => {
    // 1. Try fast secant/Newton starting from currentAdj
    let x0 = currentAdj;
    let x1 = currentAdj + step;
    if (hiLimit !== null && x1 > hiLimit) x1 = currentAdj - step;
    let g0 = g(x0);
    let g1 = g(x1);

    for (let iter = 0; iter < 50; iter++) {
      if (g0 !== null && Math.abs(g0) < 1e-6) {
        const fx = evalTargetAt(x0);
        if (fx !== null) return { x: x0, fx };
      }
      if (g1 !== null && Math.abs(g1) < 1e-6) {
        const fx = evalTargetAt(x1);
        if (fx !== null) return { x: x1, fx };
      }
      if (g0 === null || g1 === null || Math.abs(g1 - g0) < 1e-12) break;
      const x2 = x1 - (g1 * (x1 - x0)) / (g1 - g0);
      if (!Number.isFinite(x2) || Math.abs(x2) > 1e15) break;
      x0 = x1;
      g0 = g1;
      x1 = x2;
      g1 = g(x1);
    }

    // 2. Fallback: scan bracket & bisection
    const span = Math.max(Math.abs(currentAdj) * 20, 1_000_000);
    const low = loLimit ?? currentAdj - span;
    const high = hiLimit ?? currentAdj + span;
    const samples = 120;
    let bracketA: number | null = null;
    let bracketB: number | null = null;
    let prevX = low;
    let prevG = g(prevX);

    for (let i = 1; i <= samples; i++) {
      const cx = low + ((high - low) * i) / samples;
      const cg = g(cx);
      if (cg !== null && Math.abs(cg) < 1e-6) {
        const fx = evalTargetAt(cx);
        if (fx !== null) return { x: cx, fx };
      }
      if (prevG !== null && cg !== null && prevG * cg < 0) {
        bracketA = prevX;
        bracketB = cx;
        break;
      }
      prevX = cx;
      prevG = cg;
    }

    if (bracketA === null || bracketB === null) return null;

    let a = bracketA;
    let b = bracketB;
    let ga = g(a)!;
    for (let iter = 0; iter < 80; iter++) {
      const mid = (a + b) / 2;
      const gm = g(mid);
      if (gm === null) return null;
      if (Math.abs(gm) < 1e-6 || Math.abs(b - a) < 1e-7) {
        const fx = evalTargetAt(mid);
        return fx !== null ? { x: mid, fx } : null;
      }
      if (ga * gm <= 0) {
        b = mid;
      } else {
        a = mid;
        ga = gm;
      }
    }
    const mid = (a + b) / 2;
    const fx = evalTargetAt(mid);
    return fx !== null && Math.abs(fx - desired) < 1e-2 ? { x: mid, fx } : null;
  };

  const hasMin = config.minBound !== undefined && config.minBound !== null;
  const hasMax = config.maxBound !== undefined && config.maxBound !== null;

  const unconstrained = solveInRange(null, null);
  if (!unconstrained || Math.abs(unconstrained.fx - desired) > Math.max(Math.abs(desired) * 1e-3, 1e-2)) {
    return {
      status: 'NO_SOLUTION',
      message: `Não existe solução matemática válida ajustando apenas "${adjInd.name}" para levar "${targetInd.name}" até o alvo solicitado.`,
      requiredValue: null,
      currentAdjustableValue: currentAdj,
      absDelta: null,
      pctDelta: null,
      achievedTargetValue: null,
    };
  }

  const req = unconstrained.x;
  const violatesBounds =
    (hasMin && req < config.minBound!) || (hasMax && req > config.maxBound!);

  if (violatesBounds) {
    return {
      status: 'OUT_OF_BOUNDS',
      message: `A solução matemática exige ${adjInd.name} = ${req.toFixed(2)}, porém esse valor está fora dos limites permitidos.`,
      requiredValue: req,
      currentAdjustableValue: currentAdj,
      absDelta: req - currentAdj,
      pctDelta: currentAdj !== 0 ? ((req - currentAdj) / Math.abs(currentAdj)) * 100 : null,
      achievedTargetValue: unconstrained.fx,
    };
  }

  return {
    status: 'SOLVED',
    message: `Solução encontrada com precisão matemática sobre as fórmulas da empresa.`,
    requiredValue: req,
    currentAdjustableValue: currentAdj,
    absDelta: req - currentAdj,
    pctDelta: currentAdj !== 0 ? ((req - currentAdj) / Math.abs(currentAdj)) * 100 : null,
    achievedTargetValue: unconstrained.fx,
  };
}

/**
 * Multi-Month Future Projection Engine (1, 3, 6, 12, 24 or custom months).
 * Differentiates:
 * - Anualizado simples (mês × 12) vs Projeção mês a mês acumulada
 * - Fluxo (somável) vs Posição/Saldo (NUNCA somável, ex: Estoque, Saldo de Caixa)
 * - Percentuais/Fórmulas (recalculados sobre acumulados, nunca somados)
 */
export function computeMultiMonthProjection(
  indicators: Indicator[],
  baseValuesByCode: Record<string, number | null>,
  variables: SimulationVariable[],
  config: ProjectionConfig,
  behaviorRules: VariableBehaviorRule[] = []
): ProjectionResult {
  const horizon = Math.max(1, Math.min(60, Math.round(config.horizonMonths)));
  const months: ProjectionMonthPoint[] = [];
  const activeVars = variables.filter((v) => v.active);

  const defaultSeasonality = [0.94, 0.96, 1.0, 0.98, 1.02, 1.04, 0.99, 1.02, 1.03, 1.04, 1.06, 1.12];

  for (let idx = 0; idx < horizon; idx++) {
    const totalMonthIndex = config.startMonth - 1 + idx;
    const y = config.startYear + Math.floor(totalMonthIndex / 12);
    const m = (totalMonthIndex % 12) + 1;
    const label = `${MONTHS_PT_SHORT[m - 1]}/${String(y).slice(-2)}`;

    // Transform variables for month `idx` according to temporal behavior
    const monthVars: SimulationVariable[] = activeVars.map((v) => {
      const behavior = v.projectionBehavior || config.defaultBehavior || 'constant';
      const baseVal = v.value ?? 0;
      const customOverride = v.customMonthlyValues?.[idx];
      if (customOverride !== undefined && customOverride !== null) {
        return { ...v, value: customOverride };
      }

      if (behavior === 'constant') return v;

      if (behavior === 'one_time_shock') {
        const shockIdx = v.shockMonthIndex ?? 0;
        return idx === shockIdx ? v : { ...v, active: false };
      }

      if (behavior === 'progressive_ramp') {
        const factor = horizon > 1 ? (idx + 1) / horizon : 1;
        return { ...v, value: baseVal * factor };
      }

      if (behavior === 'linear_step') {
        return { ...v, value: baseVal * (idx + 1) };
      }

      if (behavior === 'compound_pct') {
        if (v.adjustmentType === 'pct_increase') {
          const compounded = (Math.pow(1 + baseVal / 100, idx + 1) - 1) * 100;
          return { ...v, value: compounded };
        }
        if (v.adjustmentType === 'pct_decrease') {
          const compounded = (1 - Math.pow(1 - baseVal / 100, idx + 1)) * 100;
          return { ...v, value: compounded };
        }
        return { ...v, value: baseVal * (idx + 1) };
      }

      if (behavior === 'seasonal') {
        const weights = config.seasonalWeights?.length === 12 ? config.seasonalWeights : defaultSeasonality;
        const w = weights[m - 1] ?? 1;
        return { ...v, value: baseVal * w };
      }

      return v;
    });

    const run = runSimulation(indicators, baseValuesByCode, monthVars, behaviorRules);
    const valuesByCode: Record<string, number | null> = {};
    for (const ind of indicators) {
      valuesByCode[ind.code] = run.resultsByCode[ind.code]?.projectedValue ?? null;
    }
    months.push({
      index: idx,
      year: y,
      month: m,
      label,
      valuesByCode,
    });
  }

  // Summarize across horizon respecting flow vs position vs formula_recalc rules
  const accumulatedFlowByCode: Record<string, number | null> = {};
  const summariesByCode: ProjectionResult['summariesByCode'] = {};

  for (const ind of indicators) {
    const series = months.map((pt) => pt.valuesByCode[ind.code] ?? null);
    const valid = series.filter((v): v is number => v !== null && !Number.isNaN(v));
    const isPosition = ind.aggregation === 'last';
    const isPercent = ind.unit === 'percent';
    const isFlow = !isPosition && !isPercent && ind.unit !== 'days' && ind.unit !== 'index';

    const avgValue = valid.length > 0 ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
    const finalValue = valid.length > 0 ? valid[valid.length - 1] : null;
    const sumValue = isFlow && valid.length > 0 ? valid.reduce((a, b) => a + b, 0) : null;

    if (isFlow) {
      accumulatedFlowByCode[ind.code] = sumValue;
    } else if (isPosition) {
      accumulatedFlowByCode[ind.code] = finalValue;
    } else {
      accumulatedFlowByCode[ind.code] = avgValue;
    }

    const firstMonthVal = series[0] ?? null;
    const simpleAnnualized = isFlow && firstMonthVal !== null ? firstMonthVal * 12 : null;

    summariesByCode[ind.code] = {
      indicatorCode: ind.code,
      isPositionIndicator: isPosition,
      isFlowIndicator: isFlow,
      accumulatedTotal: sumValue,
      averageMonthly: avgValue,
      finalMonthValue: finalValue,
      simpleAnnualized,
    };
  }

  // Second pass: recalculate formula_recalc indicators (e.g. margins) over accumulated flows
  const sorted = sortIndicatorsTopologically(indicators);
  for (const ind of sorted) {
    if (ind.formula?.trim() && (ind.aggregation === 'formula_recalc' || ind.unit === 'percent')) {
      const evalRes = evaluateFormula(ind.formula, {
        getCurrentValue: (c) => accumulatedFlowByCode[c] ?? null,
      });
      if (evalRes.value !== null) {
        accumulatedFlowByCode[ind.code] = evalRes.value;
        summariesByCode[ind.code].averageMonthly = evalRes.value;
      }
    }
  }

  return {
    horizonMonths: horizon,
    months,
    summariesByCode,
  };
}
