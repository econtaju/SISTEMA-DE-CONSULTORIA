import { dataAdapter } from './dal/index.ts';
import {
  computeKeyResultProgress,
  computeObjectiveProgress,
  resolveEffectiveGoalType,
} from '../src/utils/okrCascadeEngine.ts';
import type { ActionPlan, Goal, StrategicObjective } from '../src/types.ts';

/**
 * Resolves the parent StrategicObjective ID for a given Key Result (goalId).
 */
export async function resolveGoalObjectiveId(
  companyId: number,
  goalId: number | null | undefined
): Promise<number | null> {
  if (!goalId) return null;
  const row = await dataAdapter.queryOne<{ objective_id: number | null }>(
    `SELECT objective_id FROM goals WHERE id = ? AND company_id = ?`,
    [goalId, companyId]
  );
  return row?.objective_id != null ? Number(row.objective_id) : null;
}

/**
 * Recomputes Key Result progress (for 'activities'-driven KRs) and rolls up
 * Objective progress_percent and status from bottom to top.
 * Only executes UPDATEs for rows whose computed values actually changed.
 */
export async function recomputeOkrCascadeForCompany(companyId: number): Promise<void> {
  const [objRows, goalRows, actionRows] = await Promise.all([
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, status, progress_percent, weight
       FROM strategic_objectives
       WHERE company_id = ? AND archived_at IS NULL`,
      [companyId]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, objective_id, indicator_id, initial_value, current_value, target_value,
              range_min, range_max, tracking_mode, direction, status, progress_source,
              goal_type, target_percent, target_task_count, target_action_id
       FROM goals
       WHERE company_id = ? AND archived_at IS NULL`,
      [companyId]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, objective_id, goal_id, status, completion_percent
       FROM action_plans
       WHERE company_id = ? AND archived_at IS NULL`,
      [companyId]
    ),
  ]);

  const actions: ActionPlan[] = actionRows.map((r) => ({
    id: Number(r.id),
    companyId,
    title: '',
    what: '',
    why: '',
    whereText: '',
    whenDate: '',
    who: '',
    how: '',
    howMuch: 0,
    objectiveId: r.objective_id != null ? Number(r.objective_id) : null,
    indicatorId: null,
    baselineIndicatorValue: null,
    baselinePeriodLabel: '',
    goalId: r.goal_id != null ? Number(r.goal_id) : null,
    diagnosticId: null,
    meetingId: null,
    priority: 'media',
    startDate: '',
    dueDate: '',
    completionPercent: Number(r.completion_percent ?? 0),
    checklist: [],
    attachments: [],
    notes: '',
    status: (r.status as ActionPlan['status']) || 'todo',
    createdAt: '',
    updatedAt: '',
  }));

  const goals: Goal[] = goalRows.map((r) => ({
    id: Number(r.id),
    companyId,
    name: '',
    objectiveId: r.objective_id != null ? Number(r.objective_id) : null,
    indicatorId: r.indicator_id != null ? Number(r.indicator_id) : null,
    initialValue: Number(r.initial_value ?? 0),
    currentValue:
      r.current_value === null || r.current_value === undefined
        ? null
        : Number(r.current_value),
    targetValue: Number(r.target_value ?? 0),
    rangeMin: r.range_min != null ? Number(r.range_min) : null,
    rangeMax: r.range_max != null ? Number(r.range_max) : null,
    tolerancePercent: 10,
    startDate: '',
    dueDate: '',
    monthlyTargets: {},
    trackingMode: (r.tracking_mode as Goal['trackingMode']) || 'snapshot',
    ownerName: '',
    priority: 'alta',
    direction: (r.direction as Goal['direction']) || 'higher_better',
    status: (r.status as Goal['status']) || 'no_prazo',
    progressSource: (r.progress_source as Goal['progressSource']) || 'metric',
    goalType: (r.goal_type as Goal['goalType']) ?? null,
    targetPercent: r.target_percent != null ? Number(r.target_percent) : null,
    targetTaskCount: r.target_task_count != null ? Number(r.target_task_count) : null,
    targetActionId: r.target_action_id != null ? Number(r.target_action_id) : null,
    notes: '',
    createdAt: '',
    updatedAt: '',
  }));

  const krSummaries = goals.map((g) => computeKeyResultProgress(g, actions));
  const krById = new Map(krSummaries.map((s) => [s.goal.id, s]));

  // Persist updates for activity-driven KRs when percent or status changed
  // Metric-driven goals NEVER have current_value or status overwritten by task progress
  for (const g of goals) {
    if (g.progressSource !== 'activities') continue;
    const summary = krById.get(g.id);
    if (!summary) continue;
    const effectiveType = resolveEffectiveGoalType(g);
    const nextPersistedCurrent =
      effectiveType === 'target_percent'
        ? summary.activitiesAvgPercent
        : summary.progressPercent;
    const currentRounded =
      g.currentValue === null || g.currentValue === undefined
        ? null
        : Math.round(g.currentValue);
    if (currentRounded !== nextPersistedCurrent || g.status !== summary.status) {
      await dataAdapter.execute(
        `UPDATE goals SET current_value = ?, status = ? WHERE id = ? AND company_id = ?`,
        [nextPersistedCurrent, summary.status, g.id, companyId]
      );
      g.currentValue = nextPersistedCurrent;
      g.status = summary.status;
    }
  }

  // Persist roll-up progress_percent & status on Strategic Objectives
  for (const row of objRows) {
    const objId = Number(row.id);
    const obj: StrategicObjective = {
      id: objId,
      companyId,
      name: '',
      description: '',
      perspective: 'financeira',
      department: '',
      justification: '',
      ownerName: '',
      startDate: '',
      dueDate: '',
      priority: 'alta',
      status: (row.status as StrategicObjective['status']) || 'em_andamento',
      weight: Number(row.weight ?? 1),
      progressPercent: Number(row.progress_percent ?? 0),
      diagnosticId: null,
      mindMapNodeId: null,
      parentObjectiveId: null,
      initiatives: [],
      createdAt: '',
    };
    const summary = computeObjectiveProgress(obj, goals, actions);
    const nextPercent = summary.progressPercent;
    const nextStatus = summary.status;

    if (
      Number(row.progress_percent ?? 0) !== nextPercent ||
      String(row.status || '') !== nextStatus
    ) {
      await dataAdapter.execute(
        `UPDATE strategic_objectives SET progress_percent = ?, status = ? WHERE id = ? AND company_id = ?`,
        [nextPercent, nextStatus, objId, companyId]
      );
    }
  }
}
