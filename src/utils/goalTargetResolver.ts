import type { Goal, Indicator } from '../types';

export type UnifiedTargetSource = 'goal_monthly' | 'goal_target' | 'indicator' | 'none';

export interface UnifiedIndicatorTarget {
  value: number | null;
  source: UnifiedTargetSource;
  goalId: number | null;
  goalName: string | null;
}

export interface TargetDivergenceRecord {
  companyId: number;
  indicatorId: number;
  indicatorCode: string;
  indicatorName: string;
  goalId: number;
  goalName: string;
  previousIndicatorTarget: number | null;
  consolidatedGoalTarget: number;
}

export interface TargetConsolidationPlan {
  updates: {
    companyId: number;
    indicatorId: number;
    goalId: number;
    newTargetValue: number;
  }[];
  divergences: TargetDivergenceRecord[];
}

export function formatPeriodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Picks the primary active goal linked to an indicator.
 * When multiple goals reference the same indicator, picks the most recently updated (or highest id).
 */
export function pickPrimaryGoalForIndicator<
  T extends Pick<Goal, 'id' | 'indicatorId' | 'targetValue' | 'monthlyTargets' | 'updatedAt' | 'name'>
>(indicatorId: number, goals: T[]): T | null {
  const linked = goals.filter((g) => g.indicatorId === indicatorId);
  if (linked.length === 0) return null;
  if (linked.length === 1) return linked[0];
  return [...linked].sort((a, b) => {
    const tCmp = String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    if (tCmp !== 0) return tCmp;
    return b.id - a.id;
  })[0];
}

/**
 * Single source of truth for an indicator's monthly target.
 * Priority:
 *  1) Active linked Goal's monthlyTargets["YYYY-MM"] (if defined for the period)
 *  2) Active linked Goal's targetValue
 *  3) Indicator's targetValue (fallback when no Goal is linked)
 */
export function resolveUnifiedIndicatorTarget(
  indicator: Pick<Indicator, 'id' | 'targetValue'>,
  goals: Pick<Goal, 'id' | 'indicatorId' | 'targetValue' | 'monthlyTargets' | 'updatedAt' | 'name'>[],
  year?: number,
  month?: number
): UnifiedIndicatorTarget {
  const primaryGoal = pickPrimaryGoalForIndicator(indicator.id, goals);

  if (primaryGoal) {
    if (year && month && primaryGoal.monthlyTargets) {
      const key = formatPeriodKey(year, month);
      const monthlyVal = primaryGoal.monthlyTargets[key];
      if (typeof monthlyVal === 'number' && Number.isFinite(monthlyVal)) {
        return {
          value: monthlyVal,
          source: 'goal_monthly',
          goalId: primaryGoal.id,
          goalName: primaryGoal.name,
        };
      }
    }

    if (typeof primaryGoal.targetValue === 'number' && Number.isFinite(primaryGoal.targetValue)) {
      return {
        value: primaryGoal.targetValue,
        source: 'goal_target',
        goalId: primaryGoal.id,
        goalName: primaryGoal.name,
      };
    }
  }

  if (
    indicator.targetValue !== null &&
    indicator.targetValue !== undefined &&
    Number.isFinite(indicator.targetValue)
  ) {
    return {
      value: indicator.targetValue,
      source: 'indicator',
      goalId: null,
      goalName: null,
    };
  }

  return {
    value: null,
    source: 'none',
    goalId: null,
    goalName: null,
  };
}

/**
 * Computes which indicators need their stored target_value aligned with the Goals tab
 * (priority: Goals tab; if no goal exists, keeps indicator target_value).
 * Returns both the updates to execute and a human-auditable list of divergences.
 */
export function buildTargetConsolidationPlan(
  indicators: {
    id: number;
    companyId: number;
    code: string;
    name: string;
    targetValue: number | null;
  }[],
  goals: {
    id: number;
    companyId: number;
    name: string;
    indicatorId: number | null;
    targetValue: number;
    monthlyTargets: Record<string, number>;
    updatedAt: string;
  }[]
): TargetConsolidationPlan {
  const updates: TargetConsolidationPlan['updates'] = [];
  const divergences: TargetDivergenceRecord[] = [];

  for (const ind of indicators) {
    const companyGoals = goals.filter((g) => g.companyId === ind.companyId);
    const primaryGoal = pickPrimaryGoalForIndicator(ind.id, companyGoals);
    if (!primaryGoal) continue;

    const goalTarget = primaryGoal.targetValue;
    if (!Number.isFinite(goalTarget)) continue;

    const indTarget = ind.targetValue;
    const isDifferent =
      indTarget === null ||
      indTarget === undefined ||
      Math.abs(indTarget - goalTarget) > 0.0001;

    if (isDifferent) {
      updates.push({
        companyId: ind.companyId,
        indicatorId: ind.id,
        goalId: primaryGoal.id,
        newTargetValue: goalTarget,
      });

      // Only log as a divergence when indicator already had a distinct non-null value
      if (indTarget !== null && indTarget !== undefined) {
        divergences.push({
          companyId: ind.companyId,
          indicatorId: ind.id,
          indicatorCode: ind.code,
          indicatorName: ind.name,
          goalId: primaryGoal.id,
          goalName: primaryGoal.name,
          previousIndicatorTarget: indTarget,
          consolidatedGoalTarget: goalTarget,
        });
      }
    }
  }

  return { updates, divergences };
}
