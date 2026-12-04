import type {
  AggregationType,
  Goal,
  GoalType,
  Indicator,
  IndicatorDirection,
  MonthlyEntry,
} from '../types';
import { evaluateFormula } from './formulaEngine.ts';

export type SemanticPerformance = 'positive' | 'warning' | 'critical' | 'neutral';

export interface IndicatorPeriodAnalytics {
  indicatorId: number;
  currentValue: number | null;
  previousMonthValue: number | null;
  sameMonthLastYearValue: number | null;
  ytdValue: number | null;
  previousYearYtdValue: number | null;
  monthlyAverage: number | null;
  movingAverage3m: number | null;
  momAbsolute: number | null;
  momPercent: number | null;
  yoyAbsolute: number | null;
  yoyPercent: number | null;
  ytdYoyPercent: number | null;
  targetValue: number | null;
  targetGapAbsolute: number | null;
  targetAttainmentPercent: number | null;
  trend: 'up' | 'down' | 'flat' | 'none';
  momSentiment: SemanticPerformance;
  targetSentiment: SemanticPerformance;
}

/**
 * Evaluates whether a numeric delta (current - baseline) is positive or negative
 * strictly respecting the indicator's desired direction.
 */
export function evaluateVariationSentiment(
  current: number | null,
  baseline: number | null,
  direction: IndicatorDirection,
  rangeMin?: number | null,
  rangeMax?: number | null
): SemanticPerformance {
  if (current === null || baseline === null) return 'neutral';
  if (current === baseline) return 'neutral';

  if (direction === 'higher_better') {
    return current > baseline ? 'positive' : 'critical';
  }
  if (direction === 'lower_better') {
    return current < baseline ? 'positive' : 'critical';
  }
  // target_range: closer to midpoint of [rangeMin, rangeMax] is better
  if (rangeMin !== null && rangeMin !== undefined && rangeMax !== null && rangeMax !== undefined) {
    const inRangeNow = current >= rangeMin && current <= rangeMax;
    if (inRangeNow) return 'positive';
    const mid = (rangeMin + rangeMax) / 2;
    return Math.abs(current - mid) < Math.abs(baseline - mid) ? 'warning' : 'critical';
  }
  return 'neutral';
}

/**
 * Evaluates an actual value against its target & direction.
 */
export function evaluateTargetSentiment(
  actual: number | null,
  target: number | null,
  direction: IndicatorDirection,
  rangeMin?: number | null,
  rangeMax?: number | null,
  tolerancePercent = 10
): SemanticPerformance {
  if (actual === null) return 'neutral';

  if (direction === 'target_range') {
    if (rangeMin === null || rangeMin === undefined || rangeMax === null || rangeMax === undefined) {
      return 'neutral';
    }
    if (actual >= rangeMin && actual <= rangeMax) return 'positive';
    const span = Math.max(Math.abs(rangeMax - rangeMin), 1);
    const tol = span * (tolerancePercent / 100);
    if (actual >= rangeMin - tol && actual <= rangeMax + tol) return 'warning';
    return 'critical';
  }

  if (target === null || target === undefined) return 'neutral';
  const tolFactor = tolerancePercent / 100;

  if (direction === 'higher_better') {
    if (actual >= target) return 'positive';
    if (target > 0 && actual >= target * (1 - tolFactor)) return 'warning';
    return 'critical';
  }

  // lower_better
  if (actual <= target) return 'positive';
  if (target > 0 && actual <= target * (1 + tolFactor)) return 'warning';
  return 'critical';
}

/**
 * Calculates goal attainment percentage across all 3 directions:
 * - higher_better: progress from initial -> target
 * - lower_better: reduction from initial -> target
 * - target_range: 100% if inside [rangeMin, rangeMax], scaled down by distance otherwise
 */
export function calculateGoalProgress(goal: {
  initialValue: number;
  currentValue: number | null;
  targetValue: number;
  rangeMin?: number | null;
  rangeMax?: number | null;
  direction: IndicatorDirection;
}): { percent: number; status: 'atingida' | 'no_prazo' | 'atencao' | 'em_atraso' } {
  const { initialValue, currentValue, targetValue, rangeMin, rangeMax, direction } = goal;
  if (currentValue === null || currentValue === undefined || Number.isNaN(currentValue)) {
    return { percent: 0, status: 'atencao' };
  }

  if (direction === 'target_range') {
    const min = rangeMin ?? targetValue;
    const max = rangeMax ?? targetValue;
    if (currentValue >= min && currentValue <= max) {
      return { percent: 100, status: 'atingida' };
    }
    const dist = currentValue < min ? min - currentValue : currentValue - max;
    const refScale = Math.max(Math.abs(max - min), Math.abs(targetValue), 1);
    const pct = Math.max(0, Math.min(99, Math.round((1 - dist / refScale) * 100)));
    return {
      percent: pct,
      status: pct >= 75 ? 'no_prazo' : pct >= 45 ? 'atencao' : 'em_atraso',
    };
  }

  if (direction === 'higher_better') {
    if (currentValue >= targetValue) return { percent: 100, status: 'atingida' };
    const span = targetValue - initialValue;
    if (span <= 0) {
      const ratio = targetValue !== 0 ? (currentValue / targetValue) * 100 : 0;
      const pct = Math.max(0, Math.min(100, Math.round(ratio)));
      return { percent: pct, status: pct >= 80 ? 'no_prazo' : pct >= 50 ? 'atencao' : 'em_atraso' };
    }
    const pct = Math.max(0, Math.min(100, Math.round(((currentValue - initialValue) / span) * 100)));
    return { percent: pct, status: pct >= 75 ? 'no_prazo' : pct >= 45 ? 'atencao' : 'em_atraso' };
  }

  // lower_better
  if (currentValue <= targetValue) return { percent: 100, status: 'atingida' };
  const span = initialValue - targetValue;
  if (span <= 0) {
    const ratio = currentValue !== 0 ? (targetValue / currentValue) * 100 : 0;
    const pct = Math.max(0, Math.min(100, Math.round(ratio)));
    return { percent: pct, status: pct >= 80 ? 'no_prazo' : pct >= 50 ? 'atencao' : 'em_atraso' };
  }
  const pct = Math.max(0, Math.min(100, Math.round(((initialValue - currentValue) / span) * 100)));
  return { percent: pct, status: pct >= 75 ? 'no_prazo' : pct >= 45 ? 'atencao' : 'em_atraso' };
}

/**
 * Aggregates a series of monthly values according to the indicator's configured aggregation mode.
 * Crucially, percent indicators default away from summing blindly; formula_recalc recalculates
 * the indicator formula over the aggregated values of its constituent indicators.
 */
export function aggregateIndicatorValues(
  indicator: Indicator,
  values: (number | null)[],
  allIndicators?: Indicator[],
  aggregatedByCode?: Record<string, number | null>
): number | null {
  const mode: AggregationType =
    indicator.aggregation ||
    (indicator.unit === 'percent' ? (indicator.formula ? 'formula_recalc' : 'avg') : 'sum');

  if (mode === 'formula_recalc' && indicator.formula && aggregatedByCode) {
    const evalRes = evaluateFormula(indicator.formula, {
      getCurrentValue: (code) => aggregatedByCode[code] ?? null,
    });
    if (evalRes.value !== null) return evalRes.value;
    // Fallback to average if formula cannot be evaluated
    const valid = values.filter((v): v is number => v !== null && !Number.isNaN(v));
    if (valid.length === 0) return null;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }

  const valid = values.filter((v): v is number => v !== null && !Number.isNaN(v));
  if (valid.length === 0) return null;

  switch (mode) {
    case 'sum':
      // Safety guard: never sum percentages blindly if misconfigured unless explicitly non-percent
      if (indicator.unit === 'percent') {
        return valid.reduce((a, b) => a + b, 0) / valid.length;
      }
      return valid.reduce((a, b) => a + b, 0);
    case 'avg':
      return valid.reduce((a, b) => a + b, 0) / valid.length;
    case 'last':
      return valid[valid.length - 1];
    case 'min':
      return Math.min(...valid);
    case 'max':
      return Math.max(...valid);
    default:
      return valid.reduce((a, b) => a + b, 0);
  }
}

/**
 * Computes comprehensive analytics for a single indicator at (year, month).
 */
export function computeIndicatorAnalytics(
  indicator: Indicator,
  entries: MonthlyEntry[],
  allIndicators: Indicator[],
  year: number,
  month: number,
  targetValueOverride?: number | null
): IndicatorPeriodAnalytics {
  const valueMap = new Map<string, number | null>();
  for (const e of entries) {
    if (e.indicatorId === indicator.id) {
      valueMap.set(`${e.year}-${e.month}`, e.value);
    }
  }

  const getVal = (y: number, m: number): number | null => {
    const key = `${y}-${m}`;
    return valueMap.has(key) ? (valueMap.get(key) ?? null) : null;
  };

  const currentValue = getVal(year, month);
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthYear = month === 1 ? year - 1 : year;
  const previousMonthValue = getVal(prevMonthYear, prevMonth);
  const sameMonthLastYearValue = getVal(year - 1, month);

  // Build YTD values for all indicators if formula_recalc is needed
  const buildAggregatedCodeMap = (targetYear: number, upToMonth: number) => {
    const map: Record<string, number | null> = {};
    // First pass: non-formula_recalc indicators
    for (const ind of allIndicators) {
      const vals: (number | null)[] = [];
      for (let m = 1; m <= upToMonth; m++) {
        const found = entries.find(
          (e) => e.indicatorId === ind.id && e.year === targetYear && e.month === m
        );
        vals.push(found ? found.value : null);
      }
      if (ind.aggregation !== 'formula_recalc') {
        map[ind.code] = aggregateIndicatorValues(ind, vals);
      }
    }
    // Second pass: formula_recalc indicators
    for (const ind of allIndicators) {
      if (ind.aggregation === 'formula_recalc') {
        const vals: (number | null)[] = [];
        for (let m = 1; m <= upToMonth; m++) {
          const found = entries.find(
            (e) => e.indicatorId === ind.id && e.year === targetYear && e.month === m
          );
          vals.push(found ? found.value : null);
        }
        map[ind.code] = aggregateIndicatorValues(ind, vals, allIndicators, map);
      }
    }
    return map;
  };

  const ytdSeries: (number | null)[] = [];
  const prevYearYtdSeries: (number | null)[] = [];
  for (let m = 1; m <= month; m++) {
    ytdSeries.push(getVal(year, m));
    prevYearYtdSeries.push(getVal(year - 1, m));
  }

  const aggMapCurrent =
    indicator.aggregation === 'formula_recalc' ? buildAggregatedCodeMap(year, month) : undefined;
  const aggMapPrev =
    indicator.aggregation === 'formula_recalc' ? buildAggregatedCodeMap(year - 1, month) : undefined;

  const ytdValue = aggregateIndicatorValues(indicator, ytdSeries, allIndicators, aggMapCurrent);
  const previousYearYtdValue = aggregateIndicatorValues(
    indicator,
    prevYearYtdSeries,
    allIndicators,
    aggMapPrev
  );

  const populatedYtd = ytdSeries.filter((v): v is number => v !== null);
  const monthlyAverage =
    populatedYtd.length > 0
      ? populatedYtd.reduce((a, b) => a + b, 0) / populatedYtd.length
      : null;

  // 3-month moving average
  const last3: number[] = [];
  for (let offset = 0; offset < 3; offset++) {
    let m = month - offset;
    let y = year;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    const v = getVal(y, m);
    if (v !== null) last3.push(v);
  }
  const movingAverage3m =
    last3.length > 0 ? last3.reduce((a, b) => a + b, 0) / last3.length : null;

  const momAbsolute =
    currentValue !== null && previousMonthValue !== null
      ? currentValue - previousMonthValue
      : null;
  const momPercent =
    momAbsolute !== null && previousMonthValue !== null && previousMonthValue !== 0
      ? (momAbsolute / Math.abs(previousMonthValue)) * 100
      : null;

  const yoyAbsolute =
    currentValue !== null && sameMonthLastYearValue !== null
      ? currentValue - sameMonthLastYearValue
      : null;
  const yoyPercent =
    yoyAbsolute !== null && sameMonthLastYearValue !== null && sameMonthLastYearValue !== 0
      ? (yoyAbsolute / Math.abs(sameMonthLastYearValue)) * 100
      : null;

  const ytdYoyPercent =
    ytdValue !== null && previousYearYtdValue !== null && previousYearYtdValue !== 0
      ? ((ytdValue - previousYearYtdValue) / Math.abs(previousYearYtdValue)) * 100
      : null;

  const targetValue =
    targetValueOverride !== undefined ? targetValueOverride : indicator.targetValue;
  const targetGapAbsolute =
    currentValue !== null && targetValue !== null ? currentValue - targetValue : null;

  let targetAttainmentPercent: number | null = null;
  if (currentValue !== null && targetValue !== null && targetValue !== 0) {
    if (indicator.direction === 'higher_better') {
      targetAttainmentPercent = (currentValue / targetValue) * 100;
    } else if (indicator.direction === 'lower_better') {
      targetAttainmentPercent = currentValue === 0 ? 100 : (targetValue / currentValue) * 100;
    } else if (
      indicator.targetRangeMin !== null &&
      indicator.targetRangeMax !== null
    ) {
      targetAttainmentPercent =
        currentValue >= indicator.targetRangeMin && currentValue <= indicator.targetRangeMax
          ? 100
          : Math.max(0, 100 - Math.abs(((currentValue - targetValue) / targetValue) * 100));
    }
  }

  let trend: 'up' | 'down' | 'flat' | 'none' = 'none';
  if (momAbsolute !== null) {
    trend = momAbsolute > 0.0001 ? 'up' : momAbsolute < -0.0001 ? 'down' : 'flat';
  }

  const momSentiment = evaluateVariationSentiment(
    currentValue,
    previousMonthValue,
    indicator.direction,
    indicator.targetRangeMin,
    indicator.targetRangeMax
  );
  const targetSentiment = evaluateTargetSentiment(
    currentValue,
    targetValue,
    indicator.direction,
    indicator.targetRangeMin,
    indicator.targetRangeMax
  );

  return {
    indicatorId: indicator.id,
    currentValue,
    previousMonthValue,
    sameMonthLastYearValue,
    ytdValue,
    previousYearYtdValue,
    monthlyAverage,
    movingAverage3m,
    momAbsolute,
    momPercent,
    yoyAbsolute,
    yoyPercent,
    ytdYoyPercent,
    targetValue,
    targetGapAbsolute,
    targetAttainmentPercent,
    trend,
    momSentiment,
    targetSentiment,
  };
}

export function getGoalStatusLabel(status: Goal['status']): string {
  switch (status) {
    case 'atingida':
      return 'Atingida';
    case 'no_prazo':
      return 'No prazo';
    case 'atencao':
      return 'Em atenção';
    case 'em_atraso':
      return 'Em atraso';
  }
}

export function getGoalTypeLabel(goalType: GoalType): string {
  switch (goalType) {
    case 'increase':
      return 'Aumentar (adição)';
    case 'decrease':
      return 'Diminuir (redução)';
    case 'task_indicator':
      return 'Indicador de tarefa';
    case 'target_percent':
      return 'Porcentagem específica';
    case 'target_range':
      return 'Faixa ideal';
  }
}
