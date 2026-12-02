import type { Goal, Indicator, IndicatorDirection, IndicatorUnit, MonthlyEntry } from '../types';
import {
  evaluateTargetSentiment,
  getGoalStatusLabel,
  type SemanticPerformance,
} from './analyticsEngine';
import { MONTHS_PT_SHORT } from './brNumber';

export type TrendHorizon = '6m' | '12m' | '24m';

export interface GoalComparisonItem {
  key: string;
  source: 'goal' | 'indicator';
  goalId: number | null;
  indicatorId: number | null;
  title: string;
  shortTitle: string;
  category: string;
  ownerName: string;
  direction: IndicatorDirection;
  unit: IndicatorUnit;
  decimals: number;
  customUnit: string;
  actualValue: number | null;
  targetValue: number | null;
  rangeMin: number | null;
  rangeMax: number | null;
  tolerancePercent: number;
  attainmentPercent: number | null;
  /** Capped for visual bar stability (0..140) while preserving real value in attainmentPercent */
  attainmentBarValue: number;
  gapAbsolute: number | null;
  sentiment: SemanticPerformance;
  statusLabel: string;
  monthsHitInYear: number;
  monthsEvaluatedInYear: number;
  goal: Goal | null;
  indicator: Indicator | null;
}

export interface HistoricalGoalTrendPoint {
  key: string;
  label: string;
  year: number;
  month: number;
  realized: number | null;
  target: number | null;
  rangeMin: number | null;
  rangeMax: number | null;
  movingAvg3m: number | null;
  trendLine: number | null;
  attainmentPercent: number | null;
  gapAbsolute: number | null;
  sentiment: SemanticPerformance;
  isSelectedMonth: boolean;
}

export interface HistoricalGoalTrendSummary {
  points: HistoricalGoalTrendPoint[];
  slopePerMonth: number | null;
  trendDirection: 'up' | 'down' | 'flat' | 'none';
  trendSentiment: SemanticPerformance;
  monthsHit: number;
  monthsEvaluated: number;
  hitRatePercent: number | null;
  averageRealized: number | null;
  averageTarget: number | null;
  selectedPoint: HistoricalGoalTrendPoint | null;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function formatYearMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function parseYearMonthKey(key: string): { year: number; month: number; idx: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || month < 1 || month > 12) return null;
  return { year, month, idx: monthIndex(year, month) };
}

/**
 * Resolves the target value for a specific (year, month):
 * 1. Exact match in goal.monthlyTargets ("YYYY-MM").
 * 2. Linear interpolation between defined monthlyTargets milestones (with clamping at ends).
 * 3. Fallback to goal.targetValue (or midpoint for target_range), then indicator.targetValue.
 */
export function resolveMonthlyTarget(
  goal: Goal | null | undefined,
  indicator: Indicator | null | undefined,
  year: number,
  month: number
): number | null {
  if (goal) {
    const monthly = goal.monthlyTargets || {};
    const exactKey = formatYearMonthKey(year, month);
    if (exactKey in monthly && Number.isFinite(monthly[exactKey])) {
      return monthly[exactKey];
    }

    const milestones = Object.entries(monthly)
      .map(([k, val]) => {
        const parsed = parseYearMonthKey(k);
        if (!parsed || !Number.isFinite(val)) return null;
        return { idx: parsed.idx, value: val };
      })
      .filter((m): m is { idx: number; value: number } => m !== null)
      .sort((a, b) => a.idx - b.idx);

    if (milestones.length > 0) {
      const targetIdx = monthIndex(year, month);
      if (targetIdx <= milestones[0].idx) return milestones[0].value;
      if (targetIdx >= milestones[milestones.length - 1].idx) {
        return milestones[milestones.length - 1].value;
      }
      for (let i = 0; i < milestones.length - 1; i++) {
        const left = milestones[i];
        const right = milestones[i + 1];
        if (targetIdx >= left.idx && targetIdx <= right.idx) {
          const ratio = (targetIdx - left.idx) / (right.idx - left.idx);
          return Number((left.value + (right.value - left.value) * ratio).toFixed(4));
        }
      }
    }

    if (goal.direction === 'target_range' && goal.rangeMin !== null && goal.rangeMax !== null) {
      return (goal.rangeMin + goal.rangeMax) / 2;
    }
    if (Number.isFinite(goal.targetValue)) {
      return goal.targetValue;
    }
  }

  if (indicator) {
    if (
      indicator.direction === 'target_range' &&
      indicator.targetRangeMin !== null &&
      indicator.targetRangeMax !== null
    ) {
      return (indicator.targetRangeMin + indicator.targetRangeMax) / 2;
    }
    if (indicator.targetValue !== null && Number.isFinite(indicator.targetValue)) {
      return indicator.targetValue;
    }
  }

  return null;
}

/**
 * Computes direction-aware attainment % for a single (actual, target) observation.
 * - higher_better: (actual / target) * 100
 * - lower_better: (target / actual) * 100 (or 100 if actual <= target and actual === 0)
 * - target_range: 100 when inside [rangeMin, rangeMax], scaled down by distance outside
 */
export function computePointAttainmentPercent(
  actual: number | null,
  target: number | null,
  direction: IndicatorDirection,
  rangeMin?: number | null,
  rangeMax?: number | null
): number | null {
  if (actual === null || !Number.isFinite(actual)) return null;

  if (direction === 'target_range') {
    const min = rangeMin ?? target;
    const max = rangeMax ?? target;
    if (min === null || max === null || min === undefined || max === undefined) return null;
    if (actual >= min && actual <= max) return 100;
    const dist = actual < min ? min - actual : actual - max;
    const refScale = Math.max(Math.abs(max - min), Math.abs((min + max) / 2), 1);
    return Math.max(0, Number(((1 - dist / refScale) * 100).toFixed(1)));
  }

  if (target === null || !Number.isFinite(target)) return null;

  if (direction === 'higher_better') {
    if (target === 0) return actual >= 0 ? 100 : 0;
    if (target < 0) {
      // Negative target (e.g., max loss of -10k, actual -5k is better)
      return actual >= target ? 100 : Math.max(0, Number(((target / actual) * 100).toFixed(1)));
    }
    return Math.max(0, Number(((actual / target) * 100).toFixed(1)));
  }

  // lower_better
  if (actual <= 0) {
    return actual <= target ? 100 : 0;
  }
  if (target <= 0) {
    return actual <= target ? 100 : 0;
  }
  return Math.max(0, Number(((target / actual) * 100).toFixed(1)));
}

/**
 * Ordinary Least Squares (OLS) linear trend over a series with potential null gaps.
 * Returns trend values evaluated across the span between the first and last non-null observations.
 */
export function computeLinearTrend(values: (number | null)[]): {
  trendValues: (number | null)[];
  slope: number | null;
  direction: 'up' | 'down' | 'flat' | 'none';
} {
  const valid: { x: number; y: number }[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) {
      valid.push({ x: i, y: v });
    }
  }

  if (valid.length < 2) {
    return {
      trendValues: values.map(() => null),
      slope: null,
      direction: 'none',
    };
  }

  const n = valid.length;
  const sumX = valid.reduce((acc, p) => acc + p.x, 0);
  const sumY = valid.reduce((acc, p) => acc + p.y, 0);
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let den = 0;
  for (const p of valid) {
    const dx = p.x - meanX;
    num += dx * (p.y - meanY);
    den += dx * dx;
  }

  if (den === 0) {
    return {
      trendValues: values.map(() => null),
      slope: 0,
      direction: 'flat',
    };
  }

  const slope = num / den;
  const intercept = meanY - slope * meanX;
  const firstIdx = valid[0].x;
  const lastIdx = valid[valid.length - 1].x;

  const trendValues = values.map((_, i) => {
    if (i < firstIdx || i > lastIdx) return null;
    return Number((intercept + slope * i).toFixed(4));
  });

  const scale = Math.max(Math.abs(meanY), 1);
  const normalizedSlope = Math.abs(slope) / scale;
  const direction: 'up' | 'down' | 'flat' =
    normalizedSlope < 0.0025 ? 'flat' : slope > 0 ? 'up' : 'down';

  return {
    trendValues,
    slope: Number(slope.toFixed(4)),
    direction,
  };
}

function truncateLabel(text: string, maxLen = 28): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function sentimentToStatusLabel(sentiment: SemanticPerformance, goalStatus?: Goal['status']): string {
  if (sentiment === 'positive') return 'Atingida';
  if (sentiment === 'warning') return 'Em atenção';
  if (sentiment === 'critical') return 'Abaixo da meta';
  if (goalStatus) return getGoalStatusLabel(goalStatus);
  return 'Sem medição';
}

/**
 * Builds the normalized comparison dataset of Goals vs Actuals for a company dashboard.
 * When includeUnlinkedIndicators is true, also appends active indicators that define a target
 * but do not yet have a dedicated Goal record.
 */
export function buildGoalComparisonItems(
  goals: Goal[],
  indicators: Indicator[],
  entries: MonthlyEntry[],
  year: number,
  month: number,
  includeUnlinkedIndicators = false
): GoalComparisonItem[] {
  const indById = new Map(indicators.map((i) => [i.id, i]));
  const entryMap = new Map<string, number | null>();
  for (const e of entries) {
    entryMap.set(`${e.indicatorId}:${e.year}:${e.month}`, e.value);
  }

  const getEntryVal = (indicatorId: number | null, y: number, m: number): number | null => {
    if (!indicatorId) return null;
    const key = `${indicatorId}:${y}:${m}`;
    return entryMap.has(key) ? (entryMap.get(key) ?? null) : null;
  };

  const countYearHits = (
    indicatorId: number | null,
    goal: Goal | null,
    indicator: Indicator | null,
    direction: IndicatorDirection,
    rangeMin: number | null,
    rangeMax: number | null,
    tolerancePercent: number
  ) => {
    let hit = 0;
    let evaluated = 0;
    if (!indicatorId) return { hit, evaluated };
    for (let m = 1; m <= 12; m++) {
      const val = getEntryVal(indicatorId, year, m);
      const tgt = resolveMonthlyTarget(goal, indicator, year, m);
      if (val === null) continue;
      if (direction !== 'target_range' && tgt === null) continue;
      evaluated += 1;
      const s = evaluateTargetSentiment(val, tgt, direction, rangeMin, rangeMax, tolerancePercent);
      if (s === 'positive') hit += 1;
    }
    return { hit, evaluated };
  };

  const items: GoalComparisonItem[] = [];
  const coveredIndicatorIds = new Set<number>();

  for (const goal of goals) {
    const ind = goal.indicatorId ? (indById.get(goal.indicatorId) ?? null) : null;
    if (ind) coveredIndicatorIds.add(ind.id);

    const monthEntryVal = getEntryVal(goal.indicatorId, year, month);
    const actualValue = monthEntryVal !== null ? monthEntryVal : goal.currentValue;
    const targetValue = resolveMonthlyTarget(goal, ind, year, month);
    const rangeMin = goal.rangeMin ?? ind?.targetRangeMin ?? null;
    const rangeMax = goal.rangeMax ?? ind?.targetRangeMax ?? null;
    const direction = goal.direction || ind?.direction || 'higher_better';
    const tolerancePercent = goal.tolerancePercent ?? 10;

    const attainmentPercent = computePointAttainmentPercent(
      actualValue,
      targetValue,
      direction,
      rangeMin,
      rangeMax
    );
    const sentiment = evaluateTargetSentiment(
      actualValue,
      targetValue,
      direction,
      rangeMin,
      rangeMax,
      tolerancePercent
    );
    const gapAbsolute =
      actualValue !== null && targetValue !== null ? actualValue - targetValue : null;

    const { hit, evaluated } = countYearHits(
      goal.indicatorId,
      goal,
      ind,
      direction,
      rangeMin,
      rangeMax,
      tolerancePercent
    );

    items.push({
      key: `goal-${goal.id}`,
      source: 'goal',
      goalId: goal.id,
      indicatorId: goal.indicatorId,
      title: goal.name,
      shortTitle: truncateLabel(goal.name, 26),
      category: ind?.category || 'Meta Estratégica',
      ownerName: goal.ownerName || ind?.ownerName || '',
      direction,
      unit: ind?.unit || 'decimal',
      decimals: ind?.decimals ?? 2,
      customUnit: ind?.customUnit || '',
      actualValue,
      targetValue,
      rangeMin,
      rangeMax,
      tolerancePercent,
      attainmentPercent,
      attainmentBarValue: attainmentPercent !== null ? Math.min(140, Math.max(0, attainmentPercent)) : 0,
      gapAbsolute,
      sentiment,
      statusLabel: sentimentToStatusLabel(sentiment, goal.status),
      monthsHitInYear: hit,
      monthsEvaluatedInYear: evaluated,
      goal,
      indicator: ind,
    });
  }

  if (includeUnlinkedIndicators) {
    for (const ind of indicators) {
      if (ind.status !== 'ativo' || coveredIndicatorIds.has(ind.id)) continue;
      const hasTarget =
        ind.targetValue !== null ||
        (ind.direction === 'target_range' &&
          ind.targetRangeMin !== null &&
          ind.targetRangeMax !== null);
      if (!hasTarget) continue;

      const actualValue = getEntryVal(ind.id, year, month);
      const targetValue = resolveMonthlyTarget(null, ind, year, month);
      const attainmentPercent = computePointAttainmentPercent(
        actualValue,
        targetValue,
        ind.direction,
        ind.targetRangeMin,
        ind.targetRangeMax
      );
      const sentiment = evaluateTargetSentiment(
        actualValue,
        targetValue,
        ind.direction,
        ind.targetRangeMin,
        ind.targetRangeMax,
        10
      );
      const gapAbsolute =
        actualValue !== null && targetValue !== null ? actualValue - targetValue : null;

      const { hit, evaluated } = countYearHits(
        ind.id,
        null,
        ind,
        ind.direction,
        ind.targetRangeMin,
        ind.targetRangeMax,
        10
      );

      items.push({
        key: `ind-${ind.id}`,
        source: 'indicator',
        goalId: null,
        indicatorId: ind.id,
        title: ind.name,
        shortTitle: truncateLabel(ind.name, 26),
        category: ind.category || 'Indicador',
        ownerName: ind.ownerName || '',
        direction: ind.direction,
        unit: ind.unit,
        decimals: ind.decimals,
        customUnit: ind.customUnit,
        actualValue,
        targetValue,
        rangeMin: ind.targetRangeMin,
        rangeMax: ind.targetRangeMax,
        tolerancePercent: 10,
        attainmentPercent,
        attainmentBarValue:
          attainmentPercent !== null ? Math.min(140, Math.max(0, attainmentPercent)) : 0,
        gapAbsolute,
        sentiment,
        statusLabel: sentimentToStatusLabel(sentiment),
        monthsHitInYear: hit,
        monthsEvaluatedInYear: evaluated,
        goal: null,
        indicator: ind,
      });
    }
  }

  return items;
}

/**
 * Generates the month-by-month historical series comparing Realized vs Target + 3M Moving Average
 * + OLS Historical Linear Trend for a selected goal or indicator.
 */
export function buildHistoricalGoalTrendSeries(
  item: Pick<
    GoalComparisonItem,
    'indicatorId' | 'goal' | 'indicator' | 'direction' | 'rangeMin' | 'rangeMax' | 'tolerancePercent'
  >,
  entries: MonthlyEntry[],
  year: number,
  month: number,
  horizon: TrendHorizon
): HistoricalGoalTrendSummary {
  const entryMap = new Map<string, number | null>();
  if (item.indicatorId) {
    for (const e of entries) {
      if (e.indicatorId === item.indicatorId) {
        entryMap.set(`${e.year}:${e.month}`, e.value);
      }
    }
  }

  const getVal = (y: number, m: number): number | null => {
    const k = `${y}:${m}`;
    return entryMap.has(k) ? (entryMap.get(k) ?? null) : null;
  };

  let periods: { y: number; m: number }[] = [];
  if (horizon === '6m') {
    periods = Array.from({ length: 6 }, (_, i) => {
      let m = month - 5 + i;
      let y = year;
      while (m <= 0) {
        m += 12;
        y -= 1;
      }
      return { y, m };
    });
  } else if (horizon === '12m') {
    periods = Array.from({ length: 12 }, (_, i) => ({ y: year, m: i + 1 }));
  } else {
    // 24m: Jan (year - 1) through Dec (year)
    periods = [
      ...Array.from({ length: 12 }, (_, i) => ({ y: year - 1, m: i + 1 })),
      ...Array.from({ length: 12 }, (_, i) => ({ y: year, m: i + 1 })),
    ];
  }

  const realizedSeries = periods.map(({ y, m }) => getVal(y, m));
  const { trendValues, slope, direction: trendDirection } = computeLinearTrend(realizedSeries);

  let monthsHit = 0;
  let monthsEvaluated = 0;
  const validRealized: number[] = [];
  const validTarget: number[] = [];

  const points: HistoricalGoalTrendPoint[] = periods.map(({ y, m }, idx) => {
    const realized = realizedSeries[idx];
    const target = resolveMonthlyTarget(item.goal, item.indicator, y, m);

    // 3-month trailing moving average
    const last3: number[] = [];
    for (let k = 0; k < 3; k++) {
      let mm = m - k;
      let yy = y;
      while (mm <= 0) {
        mm += 12;
        yy -= 1;
      }
      const v = getVal(yy, mm);
      if (v !== null) last3.push(v);
    }
    const movingAvg3m =
      last3.length > 0 ? Number((last3.reduce((a, b) => a + b, 0) / last3.length).toFixed(4)) : null;

    const attainmentPercent = computePointAttainmentPercent(
      realized,
      target,
      item.direction,
      item.rangeMin,
      item.rangeMax
    );
    const gapAbsolute =
      realized !== null && target !== null ? Number((realized - target).toFixed(4)) : null;
    const sentiment = evaluateTargetSentiment(
      realized,
      target,
      item.direction,
      item.rangeMin,
      item.rangeMax,
      item.tolerancePercent
    );

    if (realized !== null) {
      validRealized.push(realized);
      if (item.direction === 'target_range' || target !== null) {
        monthsEvaluated += 1;
        if (sentiment === 'positive') monthsHit += 1;
      }
    }
    if (target !== null) {
      validTarget.push(target);
    }

    return {
      key: formatYearMonthKey(y, m),
      label: `${MONTHS_PT_SHORT[m - 1]}/${String(y).slice(-2)}`,
      year: y,
      month: m,
      realized,
      target,
      rangeMin: item.rangeMin,
      rangeMax: item.rangeMax,
      movingAvg3m,
      trendLine: trendValues[idx],
      attainmentPercent,
      gapAbsolute,
      sentiment,
      isSelectedMonth: y === year && m === month,
    };
  });

  // Determine whether the historical linear trend is moving in the favorable direction
  let trendSentiment: SemanticPerformance = 'neutral';
  if (trendDirection !== 'none' && trendDirection !== 'flat') {
    if (item.direction === 'higher_better') {
      trendSentiment = trendDirection === 'up' ? 'positive' : 'critical';
    } else if (item.direction === 'lower_better') {
      trendSentiment = trendDirection === 'down' ? 'positive' : 'critical';
    } else if (item.rangeMin !== null && item.rangeMax !== null) {
      const nonNullTrends = trendValues.filter((v): v is number => v !== null);
      if (nonNullTrends.length >= 2) {
        const startT = nonNullTrends[0];
        const endT = nonNullTrends[nonNullTrends.length - 1];
        const mid = (item.rangeMin + item.rangeMax) / 2;
        if (endT >= item.rangeMin && endT <= item.rangeMax) {
          trendSentiment = 'positive';
        } else {
          trendSentiment = Math.abs(endT - mid) < Math.abs(startT - mid) ? 'warning' : 'critical';
        }
      }
    }
  } else if (trendDirection === 'flat' && item.direction === 'target_range') {
    const selectedPt = points.find((p) => p.isSelectedMonth);
    if (selectedPt && selectedPt.sentiment === 'positive') {
      trendSentiment = 'positive';
    }
  }

  const selectedPoint = points.find((p) => p.isSelectedMonth) ?? null;

  return {
    points,
    slopePerMonth: slope,
    trendDirection,
    trendSentiment,
    monthsHit,
    monthsEvaluated,
    hitRatePercent:
      monthsEvaluated > 0 ? Math.round((monthsHit / monthsEvaluated) * 100) : null,
    averageRealized:
      validRealized.length > 0
        ? validRealized.reduce((a, b) => a + b, 0) / validRealized.length
        : null,
    averageTarget:
      validTarget.length > 0
        ? validTarget.reduce((a, b) => a + b, 0) / validTarget.length
        : null,
    selectedPoint,
  };
}
