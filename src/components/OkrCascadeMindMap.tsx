import React, { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Compass,
  Maximize2,
  Minimize2,
  Plus,
  Target,
  User,
} from 'lucide-react';
import type {
  ActionPlan,
  ActionStatus,
  BscPerspectiveKey,
  CompanyResponsible,
  Goal,
  Indicator,
  NavModule,
  StrategicObjective,
} from '../types';
import {
  buildOkrCascadeFlowGraph,
  computeActionEffectiveCompletion,
  computeKeyResultProgress,
  isActivityDrivenGoal,
  resolveResponsibleDisplay,
  type OkrCascadeNodeData,
} from '../utils/okrCascadeEngine';
import { formatIsoDateBr } from './ui/DatePickerCalendar';
import { SearchableSelect } from './ui/SearchableSelect';
import { Modal } from './ui/Modal';
import {
  ParentItemDetailModal,
  type ParentItemTarget,
} from './ParentItemDetailModal';
import {
  buildActionIntent,
  buildGoalIntent,
  buildObjectiveIntent,
  type NavigationIntent,
} from '../utils/navigation';

export type ExtendedOkrCascadeNodeData = OkrCascadeNodeData & {
  isDirectObjectiveAction?: boolean;
  isOrphanGroup?: boolean;
};

export interface OkrCascadeFlowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: ExtendedOkrCascadeNodeData;
}

export interface OkrCascadeFlowEdge {
  id: string;
  source: string;
  target: string;
  animated?: boolean;
  style?: Record<string, string | number>;
}

interface OkrCascadeMindMapProps {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  responsibles: CompanyResponsible[];
  onQuickCreateKr: (objectiveId: number) => void;
  onQuickCreateAction: (goalId: number | null, objectiveId: number | null) => void;
  onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
  onNavigateWithIntent?: (intent: NavigationIntent) => void;
  onInspectObjective?: (objectiveId: number) => void;
  onInspectGoal?: (goalId: number) => void;
  companyId?: number;
  usarBsc?: boolean;
  indicators?: Indicator[];
}

const TONE_BADGE: Record<OkrCascadeNodeData['statusTone'], string> = {
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  rose: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  indigo: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  slate: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
};

const LEVEL_META: Record<
  OkrCascadeNodeData['level'],
  { title: string; border: string; bar: string }
> = {
  perspective: {
    title: 'Perspectiva BSC',
    border:
      'border-amber-500/50 bg-gradient-to-br from-amber-500/10 to-white dark:from-amber-500/10 dark:to-slate-900',
    bar: 'bg-amber-500',
  },
  objective: {
    title: 'Objetivo Estratégico',
    border: 'border-indigo-500/40 bg-white dark:bg-slate-900',
    bar: 'bg-indigo-500',
  },
  key_result: {
    title: 'Key Result (Meta)',
    border: 'border-emerald-500/40 bg-white dark:bg-slate-900',
    bar: 'bg-emerald-500',
  },
  activity: {
    title: 'Atividade (5W2H)',
    border: 'border-slate-300 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/90',
    bar: 'bg-sky-500',
  },
};

const ACTION_STATUS_LABEL: Record<ActionStatus, string> = {
  backlog: 'Backlog',
  todo: 'A fazer',
  in_progress: 'Em andamento',
  waiting: 'Aguardando',
  done: 'Concluída',
};

const ROW_HEIGHT = 112;
const COL_X = {
  perspective: 40,
  objective: 340,
  key_result: 690,
  activity: 1040,
};

function getActionTone(act: ActionPlan, pct: number): OkrCascadeNodeData['statusTone'] {
  if (pct >= 100 || act.status === 'done') return 'emerald';
  if (act.status === 'in_progress') return 'indigo';
  if (act.status === 'waiting') return 'amber';
  return 'slate';
}

export function createResponsibleMatcher(
  responsibleFilter: string,
  responsibles: CompanyResponsible[]
): (responsibleId: number | null | undefined, fallbackName: string | undefined) => boolean {
  const selectedResp = responsibleFilter
    ? responsibles.find((r) => String(r.id) === responsibleFilter)
    : undefined;
  return (responsibleId, fallbackName) => {
    if (!responsibleFilter) return true;
    if (String(responsibleId || '') === responsibleFilter) return true;
    if ((fallbackName || '') === responsibleFilter) return true;
    if (
      selectedResp &&
      fallbackName &&
      fallbackName.trim().toLowerCase() === selectedResp.name.trim().toLowerCase()
    ) {
      return true;
    }
    return false;
  };
}

export function filterObjectivesForMindMap(params: {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  perspectiveFilter: 'all' | BscPerspectiveKey;
  responsibleFilter: string;
  matchesResponsible: (
    responsibleId: number | null | undefined,
    fallbackName: string | undefined
  ) => boolean;
}): StrategicObjective[] {
  const {
    objectives,
    goals,
    actions,
    perspectiveFilter,
    responsibleFilter,
    matchesResponsible,
  } = params;
  const allGoalIds = new Set(goals.map((g) => g.id));

  return objectives.filter((o) => {
    if (perspectiveFilter !== 'all' && o.perspective !== perspectiveFilter) return false;
    if (responsibleFilter) {
      const matchObj = matchesResponsible(o.responsibleId, o.ownerName);
      const childGoals = goals.filter((g) => g.objectiveId === o.id);
      const matchGoal = childGoals.some((g) =>
        matchesResponsible(g.responsibleId, g.ownerName)
      );
      const childActions = actions.filter(
        (a) =>
          (a.objectiveId === o.id && (a.goalId == null || !allGoalIds.has(a.goalId))) ||
          childGoals.some((g) => g.id === a.goalId)
      );
      const matchAction = childActions.some((a) =>
        matchesResponsible(a.responsibleId, a.who)
      );
      if (!matchObj && !matchGoal && !matchAction) return false;
    }
    return true;
  });
}

export function buildOkrCascadeMindMapGraph(params: {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  responsibles: CompanyResponsible[];
  collapsedIds: Set<string>;
  perspectiveFilter: 'all' | BscPerspectiveKey;
  responsibleFilter: string;
}): { nodes: OkrCascadeFlowNode[]; edges: OkrCascadeFlowEdge[] } {
  const {
    objectives,
    goals,
    actions,
    responsibles,
    collapsedIds,
    perspectiveFilter,
    responsibleFilter,
  } = params;

  const matchesResponsible = createResponsibleMatcher(responsibleFilter, responsibles);
  const filteredObjectives = filterObjectivesForMindMap({
    objectives,
    goals,
    actions,
    perspectiveFilter,
    responsibleFilter,
    matchesResponsible,
  });

  const baseGraph = buildOkrCascadeFlowGraph({
    objectives: filteredObjectives,
    goals,
    actions,
    collapsedIds,
  });

  const seenNodeIds = new Set<string>();
  const postNodes: OkrCascadeFlowNode[] = [];
  for (const n of baseGraph.nodes) {
    if (seenNodeIds.has(n.id)) continue;
    seenNodeIds.add(n.id);
    postNodes.push({
      ...n,
      data: { ...n.data },
    });
  }

  const seenEdgeIds = new Set<string>();
  const postEdges: OkrCascadeFlowEdge[] = [];
  for (const e of baseGraph.edges) {
    if (seenEdgeIds.has(e.id)) continue;
    seenEdgeIds.add(e.id);
    postEdges.push({ ...e });
  }

  const allGoalIds = new Set(goals.map((g) => g.id));

  // Step 1: Insert direct objective actions without vertical collision or duplicate IDs
  for (const obj of filteredObjectives) {
    const perspKey = obj.perspective || 'processos';
    const perspNodeId = `persp-${perspKey}`;
    const objNodeId = `obj-${obj.id}`;
    if (collapsedIds.has(perspNodeId) || collapsedIds.has(objNodeId)) continue;

    const objNode = postNodes.find((n) => n.id === objNodeId);
    if (!objNode) continue;

    const seenDirectIds = new Set<string>();
    const directActions = actions.filter((a) => {
      if (a.objectiveId !== obj.id) return false;
      if (a.goalId != null && allGoalIds.has(a.goalId)) return false;
      if (!matchesResponsible(a.responsibleId, a.who)) return false;
      const actNodeId = `act-${a.id}`;
      if (seenNodeIds.has(actNodeId) || seenDirectIds.has(actNodeId)) return false;
      seenDirectIds.add(actNodeId);
      return true;
    });
    if (directActions.length === 0) continue;

    const objChildNodes = postNodes.filter(
      (n) =>
        n.data.parentObjectiveId === obj.id &&
        (n.data.level === 'key_result' || n.data.level === 'activity')
    );

    let insertStartY: number;
    if (objChildNodes.length === 0) {
      insertStartY = objNode.position.y;
      const shift = (directActions.length - 1) * ROW_HEIGHT;
      if (shift > 0) {
        for (const n of postNodes) {
          if (n.position.y > objNode.position.y) {
            n.position.y += shift;
          }
        }
      }
    } else {
      const maxChildY = Math.max(
        objNode.position.y,
        ...objChildNodes.map((n) => n.position.y)
      );
      const shift = directActions.length * ROW_HEIGHT;
      for (const n of postNodes) {
        if (n.position.y > maxChildY) {
          n.position.y += shift;
        }
      }
      insertStartY = maxChildY + ROW_HEIGHT;
    }

    directActions.forEach((act, idx) => {
      const actNodeId = `act-${act.id}`;
      if (seenNodeIds.has(actNodeId)) return;
      seenNodeIds.add(actNodeId);

      const pct = computeActionEffectiveCompletion(act);
      const resp = resolveResponsibleDisplay(act.responsibleId, act.who, responsibles);
      postNodes.push({
        id: actNodeId,
        type: 'okrNode',
        position: { x: COL_X.key_result, y: insertStartY + idx * ROW_HEIGHT },
        data: {
          level: 'activity',
          label: act.title,
          perspective: obj.perspective,
          progressPercent: pct,
          statusLabel: ACTION_STATUS_LABEL[act.status] || 'A fazer',
          statusTone: getActionTone(act, pct),
          ownerName: resp.name,
          dueDate: act.dueDate || act.whenDate || '',
          entityId: act.id,
          parentObjectiveId: obj.id,
          parentGoalId: null,
          isDirectObjectiveAction: true,
        },
      });

      const edgeId = `e-obj-${obj.id}-${actNodeId}`;
      if (!seenEdgeIds.has(edgeId)) {
        seenEdgeIds.add(edgeId);
        postEdges.push({
          id: edgeId,
          source: objNodeId,
          target: actNodeId,
          animated: act.status === 'in_progress',
          style: { stroke: '#0ea5e9', strokeWidth: 1.8, strokeDasharray: '5 4' },
        });
      }
    });
  }

  // Step 2: Insert orphan goals (!g.objectiveId or objective missing) when perspectiveFilter === 'all'
  if (perspectiveFilter === 'all') {
    const objectiveIds = new Set(objectives.map((o) => o.id));
    const orphanGoals = goals.filter((g) => {
      const isOrphan = g.objectiveId == null || !objectiveIds.has(g.objectiveId);
      if (!isOrphan) return false;
      if (!responsibleFilter) return true;
      const matchGoal = matchesResponsible(g.responsibleId, g.ownerName);
      const matchChildAction = actions.some(
        (a) => a.goalId === g.id && matchesResponsible(a.responsibleId, a.who)
      );
      return matchGoal || matchChildAction;
    });

    if (orphanGoals.length > 0) {
      const groupNodeId = 'group-orphan-goals';
      const startY =
        postNodes.length > 0 ? Math.max(...postNodes.map((n) => n.position.y)) + 160 : 40;
      let cursorY = startY;
      const groupCollapsed = collapsedIds.has(groupNodeId);

      const krSummaries = orphanGoals.map((g) => computeKeyResultProgress(g, actions));
      const renderedKrSummaries: typeof krSummaries = [];

      if (!groupCollapsed) {
        for (const krSummary of krSummaries) {
          const krNodeId = `kr-${krSummary.goal.id}`;
          if (seenNodeIds.has(krNodeId)) continue;
          seenNodeIds.add(krNodeId);
          renderedKrSummaries.push(krSummary);

          const krStartY = cursorY;
          const krCollapsed = collapsedIds.has(krNodeId);
          const goalMatches = matchesResponsible(
            krSummary.goal.responsibleId,
            krSummary.goal.ownerName
          );
          const visibleActivities =
            responsibleFilter && !goalMatches
              ? krSummary.activities.filter((a) =>
                  matchesResponsible(a.responsibleId, a.who)
                )
              : krSummary.activities;

          let renderedActivitiesCount = 0;
          if (!krCollapsed && visibleActivities.length > 0) {
            for (const act of visibleActivities) {
              const actNodeId = `act-${act.id}`;
              if (seenNodeIds.has(actNodeId)) continue;
              seenNodeIds.add(actNodeId);
              renderedActivitiesCount += 1;

              const pct = computeActionEffectiveCompletion(act);
              const resp = resolveResponsibleDisplay(act.responsibleId, act.who, responsibles);
              postNodes.push({
                id: actNodeId,
                type: 'okrNode',
                position: { x: COL_X.activity, y: cursorY },
                data: {
                  level: 'activity',
                  label: act.title,
                  progressPercent: pct,
                  statusLabel: ACTION_STATUS_LABEL[act.status] || 'A fazer',
                  statusTone: getActionTone(act, pct),
                  ownerName: resp.name,
                  dueDate: act.dueDate || act.whenDate || '',
                  entityId: act.id,
                  parentObjectiveId: null,
                  parentGoalId: krSummary.goal.id,
                },
              });

              const actEdgeId = `e-${krNodeId}-${actNodeId}`;
              if (!seenEdgeIds.has(actEdgeId)) {
                seenEdgeIds.add(actEdgeId);
                postEdges.push({
                  id: actEdgeId,
                  source: krNodeId,
                  target: actNodeId,
                  animated: act.status === 'in_progress',
                  style: { stroke: pct >= 100 ? '#10b981' : '#6366f1', strokeWidth: 1.8 },
                });
              }
              cursorY += ROW_HEIGHT;
            }
          }

          if (renderedActivitiesCount === 0) {
            cursorY += ROW_HEIGHT;
          }

          const krMidY =
            !krCollapsed && renderedActivitiesCount > 0
              ? Math.round((krStartY + cursorY - ROW_HEIGHT) / 2)
              : krStartY;
          const krResp = resolveResponsibleDisplay(
            krSummary.goal.responsibleId,
            krSummary.goal.ownerName,
            responsibles
          );

          postNodes.push({
            id: krNodeId,
            type: 'okrNode',
            position: { x: COL_X.key_result, y: krMidY },
            data: {
              level: 'key_result',
              label: krSummary.goal.name,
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
              ownerName: krResp.name,
              dueDate: krSummary.goal.dueDate || '',
              entityId: krSummary.goal.id,
              parentObjectiveId: null,
              activitiesCount: krSummary.activitiesTotal,
              activitiesDone: krSummary.activitiesDone,
              progressSource: isActivityDrivenGoal(krSummary.goal, krSummary.activitiesTotal)
                ? 'activities'
                : 'metric',
              goalType: krSummary.goalType,
            },
          });

          const krEdgeId = `e-${groupNodeId}-${krNodeId}`;
          if (!seenEdgeIds.has(krEdgeId)) {
            seenEdgeIds.add(krEdgeId);
            postEdges.push({
              id: krEdgeId,
              source: groupNodeId,
              target: krNodeId,
              style: { stroke: '#d4af37', strokeWidth: 2, strokeDasharray: '5 4' },
            });
          }
        }
      } else {
        cursorY += ROW_HEIGHT;
      }

      if (!seenNodeIds.has(groupNodeId)) {
        seenNodeIds.add(groupNodeId);
        const avgPool = renderedKrSummaries.length > 0 ? renderedKrSummaries : krSummaries;
        const groupAvg = Math.round(
          avgPool.reduce((acc, kr) => acc + kr.progressPercent, 0) / avgPool.length
        );
        const groupMidY =
          !groupCollapsed && renderedKrSummaries.length > 0
            ? Math.round((startY + cursorY - ROW_HEIGHT) / 2)
            : startY;

        postNodes.push({
          id: groupNodeId,
          type: 'okrNode',
          position: { x: COL_X.objective, y: groupMidY },
          data: {
            level: 'perspective',
            label: 'Metas independentes (sem objetivo)',
            progressPercent: groupAvg,
            statusLabel: `${orphanGoals.length} meta(s)`,
            statusTone: groupAvg >= 80 ? 'emerald' : groupAvg >= 40 ? 'indigo' : 'amber',
            isOrphanGroup: true,
          },
        });
      }
    }
  }

  return { nodes: postNodes, edges: postEdges };
}

export const OkrCascadeMindMap: React.FC<OkrCascadeMindMapProps> = ({
  objectives,
  goals,
  actions,
  responsibles,
  onQuickCreateKr,
  onQuickCreateAction,
  onNavigateModule,
  onNavigateWithIntent,
  onInspectObjective,
  onInspectGoal,
  companyId,
  usarBsc = false,
  indicators,
}) => {
  const [perspectiveFilter, setPerspectiveFilter] = useState<'all' | BscPerspectiveKey>('all');
  const [responsibleFilter, setResponsibleFilter] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [internalInspectItem, setInternalInspectItem] = useState<ParentItemTarget | null>(null);
  const [inspectedActionId, setInspectedActionId] = useState<number | null>(null);

  const toggleCollapse = (nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const { nodes, edges } = useMemo(
    () =>
      buildOkrCascadeMindMapGraph({
        objectives,
        goals,
        actions,
        responsibles,
        collapsedIds,
        perspectiveFilter,
        responsibleFilter,
      }),
    [objectives, goals, actions, responsibles, collapsedIds, perspectiveFilter, responsibleFilter]
  );

  const openObjectiveDetail = (objectiveId: number) => {
    if (onInspectObjective) {
      onInspectObjective(objectiveId);
      return;
    }
    setInternalInspectItem({ type: 'objective', id: objectiveId });
  };

  const openGoalDetail = (goalId: number) => {
    if (onInspectGoal) {
      onInspectGoal(goalId);
      return;
    }
    setInternalInspectItem({ type: 'goal', id: goalId });
  };

  const handleNodeClick = (_event: React.MouseEvent, node: Node) => {
    const d = node.data as unknown as ExtendedOkrCascadeNodeData;
    if (!d || d.level === 'perspective' || d.isOrphanGroup || !d.entityId) return;
    if (d.level === 'objective') {
      openObjectiveDetail(d.entityId);
    } else if (d.level === 'key_result') {
      openGoalDetail(d.entityId);
    } else if (d.level === 'activity') {
      setInspectedActionId(d.entityId);
    }
  };

  const handleNavigateTarget = (targetModule: NavModule, itemId: number) => {
    if (onNavigateWithIntent) {
      if (targetModule === 'goals') {
        onNavigateWithIntent(buildGoalIntent({ focusGoalId: itemId }));
      } else if (targetModule === 'bsc' || targetModule === 'strategy') {
        onNavigateWithIntent(buildObjectiveIntent(itemId, usarBsc));
      } else {
        onNavigateWithIntent({ targetModule });
      }
      return;
    }
    if (targetModule === 'bsc' || targetModule === 'goals' || targetModule === 'actions') {
      onNavigateModule?.(targetModule);
    } else if (targetModule === 'strategy') {
      onNavigateModule?.('bsc');
    }
  };

  const inspectedAction = useMemo(
    () => (inspectedActionId != null ? actions.find((a) => a.id === inspectedActionId) ?? null : null),
    [inspectedActionId, actions]
  );

  const inspectedActionGoal = useMemo(
    () =>
      inspectedAction?.goalId != null
        ? goals.find((g) => g.id === inspectedAction.goalId) ?? null
        : null,
    [inspectedAction, goals]
  );

  const inspectedActionObjective = useMemo(() => {
    const objId = inspectedAction?.objectiveId ?? inspectedActionGoal?.objectiveId ?? null;
    return objId != null ? objectives.find((o) => o.id === objId) ?? null : null;
  }, [inspectedAction, inspectedActionGoal, objectives]);

  const nodeTypes = useMemo(() => {
    const NodeCard: React.FC<NodeProps> = ({ id, data }) => {
      const d = data as unknown as ExtendedOkrCascadeNodeData;
      const meta = LEVEL_META[d.level];
      const isCollapsed = collapsedIds.has(id);
      const canCollapse = d.level !== 'activity';
      const isClickable = d.level !== 'perspective' && !d.isOrphanGroup && d.entityId != null;

      return (
        <div
          className={`w-[280px] rounded-2xl border-2 p-3 shadow-lg backdrop-blur-sm transition-shadow hover:shadow-xl ${
            meta.border
          } ${isClickable ? 'cursor-pointer' : ''}`}
        >
          {d.level !== 'perspective' && (
            <Handle
              type="target"
              position={Position.Left}
              className="!w-2.5 !h-2.5 !bg-amber-500 !border-2 !border-white dark:!border-slate-900"
            />
          )}

          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {d.level === 'perspective' && <Compass className="w-3 h-3 text-amber-500" />}
              {d.level === 'objective' && <Target className="w-3 h-3 text-indigo-500" />}
              {d.level === 'key_result' && <Target className="w-3 h-3 text-emerald-500" />}
              {d.level === 'activity' && <CheckSquare className="w-3 h-3 text-sky-500" />}
              {d.isOrphanGroup
                ? 'Sem vínculo'
                : d.isDirectObjectiveAction
                  ? 'Ação direta'
                  : meta.title}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {d.isDirectObjectiveAction && (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                  Ação direta
                </span>
              )}
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                  TONE_BADGE[d.statusTone]
                }`}
              >
                {d.statusLabel}
              </span>
            </div>
          </div>

          <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 mb-2">
            {d.label}
          </div>

          {/* Progress bar */}
          <div className="mb-2">
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-slate-500 dark:text-slate-400">
                {d.level === 'key_result' && d.progressSource === 'activities'
                  ? `Atividades (${d.activitiesDone ?? 0}/${d.activitiesCount ?? 0})`
                  : d.level === 'key_result' && (d.activitiesCount ?? 0) > 0
                    ? `Meta · ${d.activitiesDone ?? 0}/${d.activitiesCount ?? 0} ações`
                    : 'Progresso'}
              </span>
              <span className="font-bold text-slate-900 dark:text-white">
                {Math.round(d.progressPercent)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${meta.bar}`}
                style={{ width: `${Math.max(0, Math.min(100, d.progressPercent))}%` }}
              />
            </div>
          </div>

          {/* Meta info + quick actions */}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 min-w-0">
              {d.ownerName && (
                <span className="inline-flex items-center gap-1 truncate max-w-[115px]">
                  <User className="w-3 h-3 shrink-0" />
                  <span className="truncate">{d.ownerName}</span>
                </span>
              )}
              {d.dueDate && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  <Calendar className="w-3 h-3 shrink-0" />
                  {formatIsoDateBr(d.dueDate) || d.dueDate}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {d.level === 'objective' && d.entityId && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickCreateKr(d.entityId!);
                    }}
                    title="Adicionar Key Result neste objetivo"
                    className="nodrag inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 font-semibold text-[10px] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> KR
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickCreateAction(null, d.entityId!);
                    }}
                    title="Adicionar ação direta neste objetivo"
                    className="nodrag inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 font-semibold text-[10px] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Ação
                  </button>
                </>
              )}
              {d.level === 'key_result' && d.entityId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickCreateAction(d.entityId!, d.parentObjectiveId ?? null);
                  }}
                  title="Adicionar atividade neste Key Result"
                  className="nodrag inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 font-semibold text-[10px] cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Ação
                </button>
              )}
              {canCollapse && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCollapse(id);
                  }}
                  title={isCollapsed ? 'Expandir filhos' : 'Recolher filhos'}
                  className="nodrag p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          {d.level !== 'activity' && (
            <Handle
              type="source"
              position={Position.Right}
              className="!w-2.5 !h-2.5 !bg-amber-500 !border-2 !border-white dark:!border-slate-900"
            />
          )}
        </div>
      );
    };
    return { okrNode: NodeCard };
  }, [collapsedIds, onQuickCreateKr, onQuickCreateAction]);

  const responsibleOptions = useMemo(
    () =>
      responsibles
        .filter((r) => r.isActive)
        .map((r) => ({
          value: String(r.id),
          label: r.name,
          description: [r.roleTitle, r.department].filter(Boolean).join(' · ') || undefined,
        })),
    [responsibles]
  );

  const collapseAll = () => {
    const ids = new Set<string>();
    objectives.forEach((o) => ids.add(`obj-${o.id}`));
    goals.forEach((g) => ids.add(`kr-${g.id}`));
    ids.add('group-orphan-goals');
    setCollapsedIds(ids);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { key: 'all', label: 'Todas Perspectivas' },
              { key: 'financeira', label: 'Financeira' },
              { key: 'clientes', label: 'Clientes' },
              { key: 'processos', label: 'Processos' },
              { key: 'aprendizado', label: 'Aprendizado' },
            ] as const
          ).map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPerspectiveFilter(p.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                perspectiveFilter === p.key
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-56">
            <SearchableSelect
              multiple={false}
              value={responsibleFilter}
              onChange={setResponsibleFilter}
              options={responsibleOptions}
              placeholder="Filtrar por responsável..."
              clearable
            />
          </div>
          <button
            type="button"
            onClick={() => setCollapsedIds(new Set())}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" /> Expandir tudo
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" /> Recolher
          </button>
          {(onNavigateModule || onNavigateWithIntent) && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  if (onNavigateWithIntent) {
                    onNavigateWithIntent({ targetModule: 'goals' });
                  } else {
                    onNavigateModule?.('goals');
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
              >
                Ver Key Results
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onNavigateWithIntent) {
                    onNavigateWithIntent({ targetModule: 'actions' });
                  } else {
                    onNavigateModule?.('actions');
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 cursor-pointer"
              >
                Ver Atividades
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Canvas ReactFlow */}
      <div className="h-[640px] w-full rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-slate-950 overflow-hidden shadow-inner">
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes as unknown as Node[]}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodeClick={handleNodeClick}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.25}
            maxZoom={1.5}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={22} size={1} color="#94a3b840" />
            <Controls className="!bg-white dark:!bg-slate-900 !border-slate-200 dark:!border-slate-700 !rounded-xl overflow-hidden" />
          </ReactFlow>
        </ReactFlowProvider>
      </div>

      {/* Standalone fallback ParentItemDetailModal if parent doesn't supply onInspect* */}
      <ParentItemDetailModal
        open={internalInspectItem !== null}
        item={internalInspectItem}
        companyId={companyId}
        usarBsc={usarBsc}
        objectives={objectives}
        goals={goals}
        actions={actions}
        responsibles={responsibles}
        indicators={indicators}
        onClose={() => setInternalInspectItem(null)}
        onNavigateToParentTab={handleNavigateTarget}
      />

      {/* Lightweight Activity Summary Modal */}
      <Modal
        open={inspectedAction !== null}
        onClose={() => setInspectedActionId(null)}
        title={inspectedAction?.title ?? 'Detalhes da Atividade (5W2H)'}
        subtitle="Resumo da atividade vinculada na cascata OKR"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setInspectedActionId(null)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Fechar
            </button>
            {inspectedAction && (
              <button
                type="button"
                onClick={() => {
                  const actionId = inspectedAction.id;
                  setInspectedActionId(null);
                  if (onNavigateWithIntent) {
                    onNavigateWithIntent(buildActionIntent({ focusActionId: actionId }));
                  } else {
                    onNavigateModule?.('actions');
                  }
                }}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Abrir em Planos de Ação (5W2H)</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            )}
          </>
        }
      >
        {inspectedAction && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full font-semibold bg-sky-500/15 text-sky-700 dark:text-sky-300">
                {ACTION_STATUS_LABEL[inspectedAction.status]}
              </span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                Conclusão: {computeActionEffectiveCompletion(inspectedAction)}%
              </span>
            </div>

            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500"
                style={{ width: `${computeActionEffectiveCompletion(inspectedAction)}%` }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40">
              <div>
                <div className="text-[11px] text-slate-400 font-semibold uppercase">
                  Responsável
                </div>
                <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                  {
                    resolveResponsibleDisplay(
                      inspectedAction.responsibleId,
                      inspectedAction.who,
                      responsibles
                    ).name
                  }
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400 font-semibold uppercase">Prazo</div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white">
                  {formatIsoDateBr(inspectedAction.dueDate || inspectedAction.whenDate) || '—'}
                </div>
              </div>
            </div>

            {(inspectedActionGoal || inspectedActionObjective) && (
              <div className="space-y-2">
                <div className="text-[11px] text-slate-400 font-semibold uppercase">
                  Vínculos superiores
                </div>
                <div className="flex flex-wrap gap-2">
                  {inspectedActionGoal && (
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedActionId(null);
                        openGoalDetail(inspectedActionGoal.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 font-semibold cursor-pointer"
                    >
                      <Target className="w-3.5 h-3.5" />
                      <span>Meta/KR: {inspectedActionGoal.name}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {inspectedActionObjective && (
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedActionId(null);
                        openObjectiveDetail(inspectedActionObjective.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 hover:bg-indigo-500/20 font-semibold cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>Objetivo: {inspectedActionObjective.name}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {inspectedAction.what && inspectedAction.what !== inspectedAction.title && (
              <div>
                <div className="text-[11px] text-slate-400 font-semibold uppercase mb-1">
                  O quê (Descrição)
                </div>
                <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line">
                  {inspectedAction.what}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
