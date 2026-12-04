import type {
  ActionPlan,
  BscPerspectiveKey,
  CompanyResponsible,
  Goal,
  GoalLinkedActionsSummary,
  GoalType,
  StrategicObjective,
} from '../types.ts';
import { calculateGoalProgress } from './analyticsEngine.ts';

export interface KeyResultCascadeSummary {
  goal: Goal;
  goalType: GoalType;
  progressPercent: number;
  activitiesTotal: number;
  activitiesDone: number;
  activitiesAvgPercent: number;
  status: Goal['status'];
  activities: ActionPlan[];
  linkedActionsSummary: GoalLinkedActionsSummary;
}

export interface ObjectiveCascadeSummary {
  objective: StrategicObjective;
  progressPercent: number;
  status: StrategicObjective['status'];
  keyResults: KeyResultCascadeSummary[];
  orphanActions: ActionPlan[];
}

export interface OkrCascadeNodeData {
  level: 'perspective' | 'objective' | 'key_result' | 'activity';
  label: string;
  perspective?: BscPerspectiveKey | '';
  progressPercent: number;
  statusLabel: string;
  statusTone: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  ownerName?: string;
  dueDate?: string;
  entityId?: number;
  parentObjectiveId?: number | null;
  parentGoalId?: number | null;
  activitiesCount?: number;
  activitiesDone?: number;
  progressSource?: 'metric' | 'activities';
  goalType?: GoalType;
}

const VALID_GOAL_TYPES: ReadonlySet<string> = new Set<GoalType>([
  'increase',
  'decrease',
  'task_indicator',
  'target_percent',
  'target_range',
]);

export function deriveActivitiesGoalStatus(
  progressPercent: number,
  activitiesTotal: number
): Goal['status'] {
  if (progressPercent >= 100 && activitiesTotal > 0) {
    return 'atingida';
  }
  if (progressPercent >= 65) {
    return 'no_prazo';
  }
  if (progressPercent >= 35) {
    return 'atencao';
  }
  return activitiesTotal > 0 ? 'em_atraso' : 'no_prazo';
}

export function resolveEffectiveGoalType(
  goal: Pick<
    Goal,
    'goalType' | 'progressSource' | 'direction' | 'targetPercent' | 'targetTaskCount' | 'targetActionId'
  >
): GoalType {
  if (goal.goalType && VALID_GOAL_TYPES.has(goal.goalType)) {
    return goal.goalType;
  }
  if (goal.targetActionId != null || goal.targetTaskCount != null) {
    return 'task_indicator';
  }
  if (goal.targetPercent != null) {
    return 'target_percent';
  }
  if (goal.progressSource === 'activities') {
    return 'task_indicator';
  }
  if (goal.direction === 'lower_better') {
    return 'decrease';
  }
  if (goal.direction === 'target_range') {
    return 'target_range';
  }
  return 'increase';
}

export function isActivityDrivenGoal(
  goal: Pick<
    Goal,
    | 'goalType'
    | 'progressSource'
    | 'direction'
    | 'targetPercent'
    | 'targetTaskCount'
    | 'targetActionId'
    | 'indicatorId'
  >,
  activitiesTotal = 0
): boolean {
  const effectiveType = resolveEffectiveGoalType(goal);
  if (effectiveType === 'task_indicator') return true;
  if (effectiveType === 'target_percent') {
    return !(goal.progressSource === 'metric' && goal.indicatorId != null && activitiesTotal === 0);
  }
  return false;
}

export function computeActionEffectiveCompletion(action: Pick<ActionPlan, 'status' | 'completionPercent'>): number {
  if (action.status === 'done') return 100;
  return Math.max(0, Math.min(100, Math.round(Number(action.completionPercent || 0))));
}

/**
 * Computes Key Result progress from either linked activities or numeric metric values.
 */
export function computeKeyResultProgress(
  goal: Goal,
  allActions: ActionPlan[]
): KeyResultCascadeSummary {
  const activities = allActions.filter((a) => a.goalId === goal.id);
  const activitiesTotal = activities.length;
  const activitiesDone = activities.filter(
    (a) => a.status === 'done' || a.completionPercent >= 100
  ).length;
  const totalEffectiveCompletion = activities.reduce(
    (sum, a) => sum + computeActionEffectiveCompletion(a),
    0
  );
  const activitiesAvgPercent =
    activitiesTotal > 0 ? Math.round(totalEffectiveCompletion / activitiesTotal) : 0;

  const effectiveType = resolveEffectiveGoalType(goal);
  let progressPercent = 0;
  let status: Goal['status'] = goal.status;
  let usedActivitiesForMainProgress = false;

  if (effectiveType === 'task_indicator') {
    usedActivitiesForMainProgress = true;
    const targetAction =
      goal.targetActionId != null
        ? activities.find((a) => a.id === goal.targetActionId)
        : undefined;
    if (targetAction) {
      progressPercent = computeActionEffectiveCompletion(targetAction);
    } else if (goal.targetTaskCount != null && goal.targetTaskCount > 0) {
      if (activitiesDone >= goal.targetTaskCount) {
        progressPercent = 100;
      } else {
        progressPercent = Math.max(
          0,
          Math.min(100, Math.round(totalEffectiveCompletion / goal.targetTaskCount))
        );
      }
    } else {
      progressPercent = activitiesAvgPercent;
    }
    status = deriveActivitiesGoalStatus(progressPercent, activitiesTotal);
  } else if (effectiveType === 'target_percent') {
    const rawTarget =
      goal.targetPercent != null && goal.targetPercent > 0
        ? goal.targetPercent
        : goal.targetValue > 0
          ? goal.targetValue
          : 100;
    const targetX = Math.max(1, Math.min(100, rawTarget));

    if (goal.progressSource === 'metric' && goal.indicatorId != null && activitiesTotal === 0) {
      const metric = calculateGoalProgress({
        initialValue: goal.initialValue,
        currentValue: goal.currentValue,
        targetValue: targetX,
        rangeMin: null,
        rangeMax: null,
        direction: 'higher_better',
      });
      progressPercent = Math.max(0, Math.min(100, Math.round(metric.percent)));
      status = metric.status;
    } else {
      usedActivitiesForMainProgress = true;
      progressPercent = Math.max(
        0,
        Math.min(100, Math.round((activitiesAvgPercent / targetX) * 100))
      );
      status = deriveActivitiesGoalStatus(progressPercent, activitiesTotal);
    }
  } else {
    const effectiveDirection: Goal['direction'] =
      effectiveType === 'decrease'
        ? 'lower_better'
        : effectiveType === 'target_range'
          ? 'target_range'
          : 'higher_better';
    const metric = calculateGoalProgress({
      initialValue: goal.initialValue,
      currentValue: goal.currentValue,
      targetValue: goal.targetValue,
      rangeMin: goal.rangeMin,
      rangeMax: goal.rangeMax,
      direction: effectiveDirection,
    });
    progressPercent = Math.max(0, Math.min(100, Math.round(metric.percent)));
    status = metric.status;
  }

  const linkedActionsSummary: GoalLinkedActionsSummary = usedActivitiesForMainProgress
    ? {
        total: activitiesTotal,
        done: activitiesDone,
        avgPercent: activitiesAvgPercent,
        progressPercent,
        status,
      }
    : {
        total: activitiesTotal,
        done: activitiesDone,
        avgPercent: activitiesAvgPercent,
        progressPercent: activitiesAvgPercent,
        status: deriveActivitiesGoalStatus(activitiesAvgPercent, activitiesTotal),
      };

  return {
    goal,
    goalType: effectiveType,
    progressPercent,
    activitiesTotal,
    activitiesDone,
    activitiesAvgPercent,
    status,
    activities,
    linkedActionsSummary,
  };
}

/**
 * Computes Strategic Objective progress bottom-up from its Key Results (or direct actions if no KRs exist yet).
 */
export function computeObjectiveProgress(
  objective: StrategicObjective,
  allGoals: Goal[],
  allActions: ActionPlan[]
): ObjectiveCascadeSummary {
  const objGoals = allGoals.filter((g) => g.objectiveId === objective.id);
  const keyResults = objGoals.map((g) => computeKeyResultProgress(g, allActions));
  const orphanActions = allActions.filter(
    (a) => a.objectiveId === objective.id && (!a.goalId || !objGoals.some((g) => g.id === a.goalId))
  );

  let progressPercent = 0;
  if (keyResults.length > 0) {
    progressPercent = Math.round(
      keyResults.reduce((sum, kr) => sum + kr.progressPercent, 0) / keyResults.length
    );
  } else if (orphanActions.length > 0) {
    progressPercent = Math.round(
      orphanActions.reduce((sum, a) => sum + computeActionEffectiveCompletion(a), 0) /
        orphanActions.length
    );
  } else {
    progressPercent = 0;
  }

  let status: StrategicObjective['status'] = objective.status;
  if (keyResults.length > 0 || orphanActions.length > 0) {
    if (progressPercent >= 100) {
      status = 'concluido';
    } else if (progressPercent === 0) {
      status = 'nao_iniciado';
    } else if (
      progressPercent < 40 ||
      keyResults.some((kr) => kr.status === 'em_atraso')
    ) {
      status = 'em_risco';
    } else {
      status = 'em_andamento';
    }
  } else if (
    objective.status === 'concluido' ||
    Number(objective.progressPercent ?? 0) > 0
  ) {
    status = 'nao_iniciado';
  }

  return {
    objective,
    progressPercent,
    status,
    keyResults,
    orphanActions,
  };
}

export function resolveResponsibleDisplay(
  responsibleId: number | null | undefined,
  fallbackName: string | undefined,
  responsibles: CompanyResponsible[]
): { name: string; color: string; roleTitle: string } {
  if (responsibleId) {
    const found = responsibles.find((r) => r.id === responsibleId);
    if (found) {
      return {
        name: found.name,
        color: found.avatarColor || '#D4AF37',
        roleTitle: found.roleTitle || found.department || '',
      };
    }
  }
  const clean = (fallbackName ?? '').trim();
  if (clean) {
    const byName = responsibles.find((r) => r.name.toLowerCase() === clean.toLowerCase());
    if (byName) {
      return {
        name: byName.name,
        color: byName.avatarColor || '#D4AF37',
        roleTitle: byName.roleTitle || byName.department || '',
      };
    }
  }
  return {
    name: clean || 'Sem responsável',
    color: '#64748B',
    roleTitle: '',
  };
}

/**
 * Builds deterministic left-to-right tree coordinates for the interactive OKR Cascade Mind Map.
 */
export function buildOkrCascadeFlowGraph(params: {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  collapsedIds?: Set<string>;
}) {
  const { objectives, goals, actions, collapsedIds = new Set() } = params;
  const perspectives: { key: BscPerspectiveKey; label: string }[] = [
    { key: 'financeira', label: 'Perspectiva Financeira' },
    { key: 'clientes', label: 'Perspectiva Clientes' },
    { key: 'processos', label: 'Processos Internos' },
    { key: 'aprendizado', label: 'Aprendizado & Crescimento' },
  ];

  const nodes: {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: OkrCascadeNodeData;
  }[] = [];
  const edges: {
    id: string;
    source: string;
    target: string;
    animated?: boolean;
    style?: Record<string, string | number>;
  }[] = [];

  const COL_X = {
    perspective: 40,
    objective: 340,
    key_result: 690,
    activity: 1040,
  };
  const ROW_HEIGHT = 112;
  let cursorY = 40;

  for (const persp of perspectives) {
    const perspObjs = objectives.filter((o) => (o.perspective || 'processos') === persp.key);
    if (perspObjs.length === 0) continue;

    const perspNodeId = `persp-${persp.key}`;
    const perspStartY = cursorY;
    const perspCollapsed = collapsedIds.has(perspNodeId);
    const objSummaries = perspObjs.map((o) => computeObjectiveProgress(o, goals, actions));
    const perspAvg = Math.round(
      objSummaries.reduce((acc, s) => acc + s.progressPercent, 0) / objSummaries.length
    );

    if (!perspCollapsed) {
      for (const objSummary of objSummaries) {
        const objNodeId = `obj-${objSummary.objective.id}`;
        const objStartY = cursorY;
        const objCollapsed = collapsedIds.has(objNodeId);

        if (!objCollapsed && objSummary.keyResults.length > 0) {
          for (const krSummary of objSummary.keyResults) {
            const krNodeId = `kr-${krSummary.goal.id}`;
            const krStartY = cursorY;
            const krCollapsed = collapsedIds.has(krNodeId);

            if (!krCollapsed && krSummary.activities.length > 0) {
              for (const act of krSummary.activities) {
                const actNodeId = `act-${act.id}`;
                const pct = computeActionEffectiveCompletion(act);
                nodes.push({
                  id: actNodeId,
                  type: 'okrNode',
                  position: { x: COL_X.activity, y: cursorY },
                  data: {
                    level: 'activity',
                    label: act.title,
                    perspective: objSummary.objective.perspective,
                    progressPercent: pct,
                    statusLabel:
                      act.status === 'done'
                        ? 'Concluída'
                        : act.status === 'in_progress'
                          ? 'Em andamento'
                          : act.status === 'waiting'
                            ? 'Aguardando'
                            : 'A fazer',
                    statusTone:
                      pct >= 100 ? 'emerald' : act.status === 'in_progress' ? 'indigo' : 'slate',
                    ownerName: act.who || 'Sem responsável',
                    dueDate: act.dueDate || act.whenDate || '',
                    entityId: act.id,
                    parentObjectiveId: objSummary.objective.id,
                    parentGoalId: krSummary.goal.id,
                  },
                });
                edges.push({
                  id: `e-${krNodeId}-${actNodeId}`,
                  source: krNodeId,
                  target: actNodeId,
                  animated: act.status === 'in_progress',
                  style: { stroke: pct >= 100 ? '#10b981' : '#6366f1', strokeWidth: 1.8 },
                });
                cursorY += ROW_HEIGHT;
              }
            } else {
              cursorY += ROW_HEIGHT;
            }

            const krMidY =
              !krCollapsed && krSummary.activities.length > 0
                ? Math.round((krStartY + cursorY - ROW_HEIGHT) / 2)
                : krStartY;

            nodes.push({
              id: krNodeId,
              type: 'okrNode',
              position: { x: COL_X.key_result, y: krMidY },
              data: {
                level: 'key_result',
                label: krSummary.goal.name,
                perspective: objSummary.objective.perspective,
                progressPercent: krSummary.progressPercent,
                statusLabel:
                  krSummary.status === 'atingida'
                    ? 'Atingida'
                    : krSummary.status === 'em_atraso'
                      ? 'Em atraso'
                      : krSummary.status === 'atencao'
                        ? 'Atenção'
                        : 'No prazo',
                statusTone:
                  krSummary.status === 'atingida'
                    ? 'emerald'
                    : krSummary.status === 'em_atraso'
                      ? 'rose'
                      : krSummary.status === 'atencao'
                        ? 'amber'
                        : 'indigo',
                ownerName: krSummary.goal.ownerName || 'Sem responsável',
                dueDate: krSummary.goal.dueDate || '',
                entityId: krSummary.goal.id,
                parentObjectiveId: objSummary.objective.id,
                activitiesCount: krSummary.activitiesTotal,
                activitiesDone: krSummary.activitiesDone,
                progressSource: isActivityDrivenGoal(krSummary.goal, krSummary.activitiesTotal)
                  ? 'activities'
                  : 'metric',
                goalType: krSummary.goalType,
              },
            });
            edges.push({
              id: `e-${objNodeId}-${krNodeId}`,
              source: objNodeId,
              target: krNodeId,
              style: { stroke: '#d4af37', strokeWidth: 2 },
            });
          }
        } else {
          cursorY += ROW_HEIGHT;
        }

        const objMidY =
          !objCollapsed && objSummary.keyResults.length > 0
            ? Math.round((objStartY + cursorY - ROW_HEIGHT) / 2)
            : objStartY;

        nodes.push({
          id: objNodeId,
          type: 'okrNode',
          position: { x: COL_X.objective, y: objMidY },
          data: {
            level: 'objective',
            label: objSummary.objective.name,
            perspective: objSummary.objective.perspective,
            progressPercent: objSummary.progressPercent,
            statusLabel:
              objSummary.status === 'concluido'
                ? 'Concluído'
                : objSummary.status === 'em_risco'
                  ? 'Em risco'
                  : objSummary.status === 'nao_iniciado'
                    ? 'Não iniciado'
                    : 'Em andamento',
            statusTone:
              objSummary.status === 'concluido'
                ? 'emerald'
                : objSummary.status === 'em_risco'
                  ? 'rose'
                  : 'indigo',
            ownerName: objSummary.objective.ownerName || 'Sem responsável',
            dueDate: objSummary.objective.dueDate || '',
            entityId: objSummary.objective.id,
          },
        });
        edges.push({
          id: `e-${perspNodeId}-${objNodeId}`,
          source: perspNodeId,
          target: objNodeId,
          style: { stroke: '#94a3b8', strokeWidth: 2 },
        });
      }
    } else {
      cursorY += ROW_HEIGHT;
    }

    const perspMidY =
      !perspCollapsed && objSummaries.length > 0
        ? Math.round((perspStartY + cursorY - ROW_HEIGHT) / 2)
        : perspStartY;

    nodes.push({
      id: perspNodeId,
      type: 'okrNode',
      position: { x: COL_X.perspective, y: perspMidY },
      data: {
        level: 'perspective',
        label: persp.label,
        perspective: persp.key,
        progressPercent: perspAvg,
        statusLabel: `${perspObjs.length} objetivo(s)`,
        statusTone: perspAvg >= 80 ? 'emerald' : perspAvg >= 40 ? 'indigo' : 'amber',
      },
    });

    cursorY += 32;
  }

  return { nodes, edges };
}
