import type {
  Goal,
  GoalMonthlyProgress,
  GoalTrackingMode,
  Indicator,
  MonthlyEntry,
} from '../types';
import {
  calculateGoalProgress,
  evaluateVariationSentiment,
  type SemanticPerformance,
} from './analyticsEngine';
import { MONTHS_PT_SHORT } from './brNumber';
import { resolveMonthlyTarget } from './goalChartSeries';

export interface GoalMonthlyPoint {
  year: number;
  month: number;
  key: string; // "YYYY-MM"
  shortLabel: string; // "Mar"
  label: string; // "Mar/26"
  inWindow: boolean;
  isSelectedMonth: boolean;
  monthlyValue: number | null;
  source: 'manual_checkin' | 'indicator' | 'empty';
  notes: string;
  updatedBy: string;
  updatedAt: string | null;
  periodValue: number | null;
  isCarriedForward: boolean;
  expectedTarget: number | null;
  momDelta: number | null;
  momPercent: number | null;
  movement: 'up' | 'down' | 'flat' | 'none';
  movementSentiment: SemanticPerformance;
  progressPercent: number;
  status: Goal['status'];
}

export interface GoalPeriodSummary {
  points: GoalMonthlyPoint[];
  selectedPoint: GoalMonthlyPoint | null;
  trackingMode: GoalTrackingMode;
  periodValue: number | null;
  monthlyValue: number | null;
  momDelta: number | null;
  momPercent: number | null;
  movement: 'up' | 'down' | 'flat' | 'none';
  movementSentiment: SemanticPerformance;
  progressPercent: number;
  status: Goal['status'];
  filledMonthsInWindow: number;
  totalMonthsInWindow: number;
  hasMonthlySeries: boolean;
  windowLabel: string;
  startYearMonth: { year: number; month: number } | null;
  dueYearMonth: { year: number; month: number } | null;
}

export function inferDefaultTrackingMode(indicator?: Indicator | null): GoalTrackingMode {
  if (!indicator) return 'snapshot';
  if (indicator.aggregation === 'avg') return 'average';
  if (
    indicator.aggregation === 'sum' &&
    indicator.unit !== 'percent' &&
    indicator.unit !== 'index' &&
    indicator.unit !== 'days'
  ) {
    return 'cumulative';
  }
  return 'snapshot';
}

export function parseIsoYearMonth(dateStr?: string | null): { year: number; month: number } | null {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

function ymIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function formatYmKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function getTrackingModeLabel(mode: GoalTrackingMode): string {
  switch (mode) {
    case 'cumulative':
      return 'Soma acumulada';
    case 'average':
      return 'Média do período';
    case 'snapshot':
    default:
      return 'Evolução mensal';
  }
}

/**
 * Computes month-by-month evolution for a goal across the 12 months of `selectedYear`
 * (taking into account earlier months in the goal window if the goal spans across years)
 * and evaluates the goal's live status specifically as of `(selectedYear, selectedMonth)`.
 */
export function computeGoalPeriodEvolution(
  goal: Goal,
  progressEntries: GoalMonthlyProgress[],
  indicatorEntries: MonthlyEntry[],
  indicator: Indicator | null | undefined,
  selectedYear: number,
  selectedMonth: number
): GoalPeriodSummary {
  const trackingMode: GoalTrackingMode = goal.trackingMode || inferDefaultTrackingMode(indicator);
  const startYm = parseIsoYearMonth(goal.startDate);
  const dueYm = parseIsoYearMonth(goal.dueDate);

  const startIdx = startYm ? ymIndex(startYm.year, startYm.month) : ymIndex(selectedYear, 1);
  const dueIdx = dueYm ? ymIndex(dueYm.year, dueYm.month) : ymIndex(selectedYear, 12);

  // Build quick maps for manual goal progress & linked indicator entries
  const manualMap = new Map<string, GoalMonthlyProgress>();
  for (const p of progressEntries) {
    if (p.goalId === goal.id) {
      manualMap.set(formatYmKey(p.year, p.month), p);
    }
  }

  const indMap = new Map<string, MonthlyEntry>();
  if (goal.indicatorId) {
    for (const e of indicatorEntries) {
      if (e.indicatorId === goal.indicatorId) {
        indMap.set(formatYmKey(e.year, e.month), e);
      }
    }
  }

  // Determine the full calculation range (from min(startIdx, Jan of selectedYear) up to Dec of selectedYear)
  const yearStartIdx = ymIndex(selectedYear, 1);
  const yearEndIdx = ymIndex(selectedYear, 12);
  const calcStartIdx = Math.min(startIdx, yearStartIdx);

  // Check if there is ANY monthly data point (manual check-in or linked indicator) across the calculation range
  let hasMonthlySeries = false;
  for (let idx = calcStartIdx; idx <= yearEndIdx; idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    const key = formatYmKey(y, m);
    const manual = manualMap.get(key);
    const indEntry = indMap.get(key);
    if ((manual && manual.value !== null) || (indEntry && indEntry.value !== null)) {
      hasMonthlySeries = true;
      break;
    }
  }

  const hasExplicitMonthlyTargets =
    goal.monthlyTargets && Object.keys(goal.monthlyTargets).length > 0;

  let runningSum = 0;
  let runningCount = 0;
  let lastFilledMonthlyValue: number | null = null;
  let lastObservedPeriodValue: number | null = null;

  const yearPoints: GoalMonthlyPoint[] = [];

  for (let idx = calcStartIdx; idx <= yearEndIdx; idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    const key = formatYmKey(y, m);
    const inWindow = idx >= startIdx && idx <= dueIdx;

    const manual = manualMap.get(key);
    const indEntry = indMap.get(key);

    let monthlyValue: number | null = null;
    let source: GoalMonthlyPoint['source'] = 'empty';
    let notes = '';
    let updatedBy = '';
    let updatedAt: string | null = null;

    if (manual && (manual.value !== null || manual.notes.trim() !== '')) {
      monthlyValue = manual.value;
      source = manual.value !== null ? 'manual_checkin' : 'empty';
      notes = manual.notes || '';
      updatedBy = manual.updatedBy || '';
      updatedAt = manual.updatedAt || null;
      // If manual entry only saved a note with null value and indicator has a value, inherit indicator value
      if (monthlyValue === null && indEntry && indEntry.value !== null) {
        monthlyValue = indEntry.value;
        source = 'indicator';
      }
    } else if (indEntry && indEntry.value !== null) {
      monthlyValue = indEntry.value;
      source = 'indicator';
      notes = indEntry.notes || '';
      updatedAt = indEntry.updatedAt || null;
    }

    // Update running accumulators for months from startIdx onward (or all year if no startDate)
    const contributesToGoal = idx >= startIdx;
    let periodValue: number | null = null;
    let isCarriedForward = false;

    if (contributesToGoal) {
      if (monthlyValue !== null) {
        runningSum += monthlyValue;
        runningCount += 1;
      }

      if (trackingMode === 'cumulative') {
        if (runningCount > 0) {
          periodValue = Number((goal.initialValue + runningSum).toFixed(4));
          isCarriedForward = monthlyValue === null;
        }
      } else if (trackingMode === 'average') {
        if (runningCount > 0) {
          periodValue = Number((runningSum / runningCount).toFixed(4));
          isCarriedForward = monthlyValue === null;
        }
      } else {
        // snapshot
        if (monthlyValue !== null) {
          periodValue = monthlyValue;
        } else if (lastObservedPeriodValue !== null) {
          periodValue = lastObservedPeriodValue;
          isCarriedForward = true;
        }
      }
    } else if (monthlyValue !== null) {
      // Pre-window observation (e.g. Jan/Feb for a goal starting in Mar): show directly for context
      periodValue = monthlyValue;
    }

    // Compute Month-over-Month movement (did this month go UP or DOWN vs prior filled month?)
    let momDelta: number | null = null;
    let momPercent: number | null = null;
    let movement: GoalMonthlyPoint['movement'] = 'none';
    let movementSentiment: SemanticPerformance = 'neutral';

    if (monthlyValue !== null && lastFilledMonthlyValue !== null) {
      momDelta = Number((monthlyValue - lastFilledMonthlyValue).toFixed(4));
      if (Math.abs(lastFilledMonthlyValue) > 0.000001) {
        momPercent = Number(((momDelta / Math.abs(lastFilledMonthlyValue)) * 100).toFixed(2));
      }
      movement = momDelta > 0.0001 ? 'up' : momDelta < -0.0001 ? 'down' : 'flat';
      movementSentiment = evaluateVariationSentiment(
        monthlyValue,
        lastFilledMonthlyValue,
        goal.direction,
        goal.rangeMin,
        goal.rangeMax
      );
    }

    if (monthlyValue !== null) {
      lastFilledMonthlyValue = monthlyValue;
    }
    if (contributesToGoal && periodValue !== null) {
      lastObservedPeriodValue = periodValue;
    }

    // Expected target at this month: explicit milestone or smooth ramp across [startIdx..dueIdx]
    let expectedTarget: number | null = null;
    if (hasExplicitMonthlyTargets) {
      expectedTarget = resolveMonthlyTarget(goal, indicator, y, m);
    } else if (goal.direction === 'target_range' && goal.rangeMin !== null && goal.rangeMax !== null) {
      expectedTarget = (goal.rangeMin + goal.rangeMax) / 2;
    } else if (inWindow && dueIdx > startIdx) {
      const stepRatio = (idx - startIdx + 1) / (dueIdx - startIdx + 1);
      expectedTarget = Number(
        (goal.initialValue + (goal.targetValue - goal.initialValue) * stepRatio).toFixed(4)
      );
    } else if (idx > dueIdx) {
      expectedTarget = goal.targetValue;
    } else {
      expectedTarget = goal.initialValue;
    }

    const effectiveForProgress =
      periodValue !== null ? periodValue : !hasMonthlySeries ? goal.currentValue : null;

    const prog = calculateGoalProgress({
      initialValue: goal.initialValue,
      currentValue: effectiveForProgress,
      targetValue: goal.targetValue,
      rangeMin: goal.rangeMin,
      rangeMax: goal.rangeMax,
      direction: goal.direction,
    });

    if (y === selectedYear) {
      yearPoints.push({
        year: y,
        month: m,
        key,
        shortLabel: MONTHS_PT_SHORT[m - 1],
        label: `${MONTHS_PT_SHORT[m - 1]}/${String(y).slice(-2)}`,
        inWindow,
        isSelectedMonth: m === selectedMonth,
        monthlyValue,
        source,
        notes,
        updatedBy,
        updatedAt,
        periodValue,
        isCarriedForward,
        expectedTarget,
        momDelta,
        momPercent,
        movement,
        movementSentiment,
        progressPercent: prog.percent,
        status: prog.status,
      });
    }
  }

  const selectedPoint = yearPoints.find((p) => p.month === selectedMonth) || null;
  const windowPoints = yearPoints.filter((p) => p.inWindow);
  const filledMonthsInWindow = windowPoints.filter((p) => p.monthlyValue !== null).length;
  const totalMonthsInWindow = windowPoints.length > 0 ? windowPoints.length : 12;

  const effectivePeriodValue =
    selectedPoint && selectedPoint.periodValue !== null
      ? selectedPoint.periodValue
      : !hasMonthlySeries
        ? goal.currentValue
        : null;

  const summaryProg = calculateGoalProgress({
    initialValue: goal.initialValue,
    currentValue: effectivePeriodValue,
    targetValue: goal.targetValue,
    rangeMin: goal.rangeMin,
    rangeMax: goal.rangeMax,
    direction: goal.direction,
  });

  // Find latest month with a movement signal up to selectedMonth if selectedMonth itself was carried forward
  let summaryMomDelta = selectedPoint?.momDelta ?? null;
  let summaryMomPercent = selectedPoint?.momPercent ?? null;
  let summaryMovement = selectedPoint?.movement ?? 'none';
  let summaryMovementSentiment = selectedPoint?.movementSentiment ?? 'neutral';

  if (summaryMovement === 'none' && selectedPoint) {
    for (let i = selectedMonth - 1; i >= 0; i--) {
      const pt = yearPoints[i];
      if (pt && pt.movement !== 'none') {
        summaryMomDelta = pt.momDelta;
        summaryMomPercent = pt.momPercent;
        summaryMovement = pt.movement;
        summaryMovementSentiment = pt.movementSentiment;
        break;
      }
    }
  }

  const startLabel = startYm
    ? `${MONTHS_PT_SHORT[startYm.month - 1]}/${startYm.year}`
    : `Jan/${selectedYear}`;
  const dueLabel = dueYm
    ? `${MONTHS_PT_SHORT[dueYm.month - 1]}/${dueYm.year}`
    : `Dez/${selectedYear}`;

  return {
    points: yearPoints,
    selectedPoint,
    trackingMode,
    periodValue: effectivePeriodValue,
    monthlyValue: selectedPoint?.monthlyValue ?? null,
    momDelta: summaryMomDelta,
    momPercent: summaryMomPercent,
    movement: summaryMovement,
    movementSentiment: summaryMovementSentiment,
    progressPercent: summaryProg.percent,
    status: summaryProg.status,
    filledMonthsInWindow,
    totalMonthsInWindow,
    hasMonthlySeries,
    windowLabel: `${startLabel} → ${dueLabel}`,
    startYearMonth: startYm,
    dueYearMonth: dueYm,
  };
}
