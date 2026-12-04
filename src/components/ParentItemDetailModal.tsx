import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Compass,
  Layers,
  ListTodo,
  Target,
  X,
} from 'lucide-react';
import type {
  ActionPlan,
  ActionStatus,
  CompanyResponsible,
  Goal,
  Indicator,
  IndicatorUnit,
  NavModule,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { formatIndicatorValue, formatPercentBR } from '../utils/brNumber';
import { formatIsoDateBr } from './ui/DatePickerCalendar';
import {
  computeActionEffectiveCompletion,
  computeKeyResultProgress,
  computeObjectiveProgress,
  isActivityDrivenGoal,
  resolveResponsibleDisplay,
  type KeyResultCascadeSummary,
  type ObjectiveCascadeSummary,
} from '../utils/okrCascadeEngine';
import { getGoalStatusLabel, getGoalTypeLabel } from '../utils/analyticsEngine';
import { BSC_PERSPECTIVES } from '../utils/predefinedLibrary';
import { resolveParentItemNavigationTarget } from '../utils/navigation';

export type ParentItemTarget =
  | { type: 'objective'; id: number }
  | { type: 'goal'; id: number };

export interface ParentItemDetailModalProps {
  open?: boolean;
  isOpen?: boolean;
  item: ParentItemTarget | null;
  companyId?: number;
  usarBsc?: boolean;
  objectives?: StrategicObjective[];
  goals?: Goal[];
  actions?: ActionPlan[];
  responsibles?: CompanyResponsible[];
  indicators?: Indicator[];
  onClose: () => void;
  onNavigateToTab?: (targetModule: NavModule, itemId: number) => void;
  onNavigateToParentTab?: (targetModule: NavModule, itemId: number) => void;
  onInspectItem?: (nextItem: ParentItemTarget) => void;
}

export interface ParentObjectiveDetailViewModel {
  objective: StrategicObjective;
  summary: ObjectiveCascadeSummary;
  perspectiveMeta: {
    key: string;
    label: string;
    color: string;
  };
  responsible: { name: string; color: string; roleTitle: string };
  calculationOriginText: string;
  linkedIndicators: Indicator[];
}

export interface ParentGoalDetailViewModel {
  goal: Goal;
  summary: KeyResultCascadeSummary;
  parentObjective: StrategicObjective | null;
  parentPerspectiveMeta: {
    key: string;
    label: string;
    color: string;
  } | null;
  linkedIndicator: Indicator | null;
  unit: IndicatorUnit;
  decimals: number;
  customUnit: string;
  targetPercentResolved: number;
  targetAction: ActionPlan | null;
  responsible: { name: string; color: string; roleTitle: string };
}

const OBJ_STATUS_LABELS: Record<StrategicObjective['status'], string> = {
  nao_iniciado: 'Não iniciado',
  em_andamento: 'Em andamento',
  em_risco: 'Em risco',
  concluido: 'Concluído',
};

const OBJ_STATUS_BADGE: Record<StrategicObjective['status'], string> = {
  nao_iniciado: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  em_andamento: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300',
  em_risco: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  concluido: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
};

const GOAL_STATUS_BADGE: Record<Goal['status'], string> = {
  atingida: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  no_prazo: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300',
  atencao: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  em_atraso: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
};

const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  backlog: 'Backlog',
  todo: 'A fazer',
  in_progress: 'Em andamento',
  waiting: 'Aguardando',
  done: 'Concluído',
};

const ACTION_STATUS_BADGE: Record<ActionStatus, string> = {
  backlog: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  todo: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  in_progress: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300',
  waiting: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  done: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
};

const PRIORITY_LABELS: Record<StrategicObjective['priority'], string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

const PRIORITY_BADGE: Record<StrategicObjective['priority'], string> = {
  critica: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  alta: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  media: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  baixa: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

export function buildParentObjectiveDetailViewModel(
  objectiveId: number,
  objectives: StrategicObjective[],
  goals: Goal[],
  actions: ActionPlan[],
  responsibles: CompanyResponsible[],
  indicators: Indicator[]
): ParentObjectiveDetailViewModel | null {
  const objective = objectives.find((o) => o.id === objectiveId);
  if (!objective) return null;

  const summary = computeObjectiveProgress(objective, goals, actions);
  const persp = BSC_PERSPECTIVES.find((p) => p.key === objective.perspective);
  const perspectiveMeta = persp
    ? { key: persp.key, label: persp.label, color: persp.color }
    : { key: '', label: 'Sem perspectiva definida', color: '#64748B' };

  const responsible = resolveResponsibleDisplay(
    objective.responsibleId,
    objective.ownerName,
    responsibles
  );

  let calculationOriginText = 'Nenhuma meta ou atividade vinculada';
  if (summary.keyResults.length > 0) {
    calculationOriginText = `Consolidado pela média de ${summary.keyResults.length} Meta(s)/KR(s)`;
  } else if (summary.orphanActions.length > 0) {
    calculationOriginText = `Consolidado por ${summary.orphanActions.length} atividade(s) direta(s) sem KR`;
  }

  const linkedIndicators = indicators.filter((ind) => ind.objectiveId === objective.id);

  return {
    objective,
    summary,
    perspectiveMeta,
    responsible,
    calculationOriginText,
    linkedIndicators,
  };
}

export function buildParentGoalDetailViewModel(
  goalId: number,
  objectives: StrategicObjective[],
  goals: Goal[],
  actions: ActionPlan[],
  responsibles: CompanyResponsible[],
  indicators: Indicator[]
): ParentGoalDetailViewModel | null {
  const goal = goals.find((g) => g.id === goalId);
  if (!goal) return null;

  const summary = computeKeyResultProgress(goal, actions);
  const parentObjective =
    goal.objectiveId != null ? objectives.find((o) => o.id === goal.objectiveId) ?? null : null;
  const parentPersp = parentObjective
    ? BSC_PERSPECTIVES.find((p) => p.key === parentObjective.perspective)
    : null;
  const parentPerspectiveMeta = parentObjective
    ? parentPersp
      ? { key: parentPersp.key, label: parentPersp.label, color: parentPersp.color }
      : { key: '', label: 'Sem perspectiva definida', color: '#64748B' }
    : null;

  const linkedIndicator =
    goal.indicatorId != null ? indicators.find((i) => i.id === goal.indicatorId) ?? null : null;
  const unit: IndicatorUnit = linkedIndicator?.unit ?? 'decimal';
  const decimals = linkedIndicator?.decimals ?? (unit === 'integer' ? 0 : 2);
  const customUnit = linkedIndicator?.customUnit ?? '';

  const rawTarget =
    goal.targetPercent != null && goal.targetPercent > 0
      ? goal.targetPercent
      : goal.targetValue > 0
        ? goal.targetValue
        : 100;
  const targetPercentResolved = Math.max(1, Math.min(100, rawTarget));

  const targetAction =
    goal.targetActionId != null
      ? summary.activities.find((a) => a.id === goal.targetActionId) ?? null
      : null;

  const responsible = resolveResponsibleDisplay(
    goal.responsibleId,
    goal.ownerName,
    responsibles
  );

  return {
    goal,
    summary,
    parentObjective,
    parentPerspectiveMeta,
    linkedIndicator,
    unit,
    decimals,
    customUnit,
    targetPercentResolved,
    targetAction,
    responsible,
  };
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'textarea:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.offsetParent !== null
  );
}

export type FallbackResourceKey =
  | 'bsc'
  | 'goals'
  | 'actions'
  | 'responsibles'
  | 'indicators';

export interface FallbackAttemptState {
  scopeKey: string;
  attempted: Partial<Record<FallbackResourceKey, boolean>>;
  error: string | null;
}

export const INITIAL_FALLBACK_ATTEMPT_STATE: FallbackAttemptState = {
  scopeKey: 'closed',
  attempted: {},
  error: null,
};

const EMPTY_LIST: never[] = [];

export function mergeById<T extends { id: number }>(
  provided: T[] | undefined,
  fetched: T[] | null
): T[] {
  if (!fetched) return provided ?? (EMPTY_LIST as T[]);
  if (!provided || provided.length === 0) return fetched;
  const seen = new Set<number>();
  const merged: T[] = [];
  for (const entry of fetched) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  for (const entry of provided) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  return merged;
}

export interface ComputeFallbackFetchNeedsInput {
  open: boolean;
  companyId?: number;
  activeItemType: ParentItemTarget['type'] | null;
  activeItemId: number | null;
  objectives?: StrategicObjective[];
  goals?: Goal[];
  actions?: ActionPlan[];
  responsibles?: CompanyResponsible[];
  indicators?: Indicator[];
  fetchedObjectives: StrategicObjective[] | null;
  fetchedGoals: Goal[] | null;
  fetchedActions: ActionPlan[] | null;
  fetchedResponsibles: CompanyResponsible[] | null;
  fetchedIndicators: Indicator[] | null;
  resolvedObjectives: StrategicObjective[];
  resolvedGoals: Goal[];
  resolvedActions: ActionPlan[];
  resolvedResponsibles: CompanyResponsible[];
  resolvedIndicators: Indicator[];
  scopeAttempted: Partial<Record<FallbackResourceKey, boolean>>;
}

export function computeFallbackFetchNeeds(input: ComputeFallbackFetchNeedsInput): {
  needBsc: boolean;
  needGoals: boolean;
  needActions: boolean;
  needResponsibles: boolean;
  needIndicators: boolean;
} {
  const {
    open,
    companyId,
    activeItemType,
    activeItemId,
    objectives,
    goals,
    actions,
    responsibles,
    indicators,
    fetchedObjectives,
    fetchedGoals,
    fetchedActions,
    fetchedResponsibles,
    fetchedIndicators,
    resolvedObjectives,
    resolvedGoals,
    resolvedActions,
    resolvedResponsibles,
    resolvedIndicators,
    scopeAttempted,
  } = input;

  if (!open || !companyId || !activeItemType || activeItemId == null) {
    return {
      needBsc: false,
      needGoals: false,
      needActions: false,
      needResponsibles: false,
      needIndicators: false,
    };
  }

  const activeObjective =
    activeItemType === 'objective'
      ? resolvedObjectives.find((o) => o.id === activeItemId) ?? null
      : null;

  const activeGoal =
    activeItemType === 'goal'
      ? resolvedGoals.find((g) => g.id === activeItemId) ?? null
      : null;

  const needBsc =
    !scopeAttempted.bsc &&
    fetchedObjectives === null &&
    (objectives === undefined ||
      (activeItemType === 'objective' && !activeObjective) ||
      (activeItemType === 'goal' &&
        activeGoal?.objectiveId != null &&
        !resolvedObjectives.some((o) => o.id === activeGoal.objectiveId)));

  const needGoals =
    !scopeAttempted.goals &&
    fetchedGoals === null &&
    (goals === undefined || (activeItemType === 'goal' && !activeGoal));

  const needActions =
    !scopeAttempted.actions &&
    fetchedActions === null &&
    (actions === undefined ||
      (activeItemType === 'goal' &&
        activeGoal?.targetActionId != null &&
        !resolvedActions.some((a) => a.id === activeGoal.targetActionId)));

  const needResponsibles =
    !scopeAttempted.responsibles &&
    fetchedResponsibles === null &&
    (responsibles === undefined ||
      (activeObjective?.responsibleId != null &&
        !resolvedResponsibles.some((r) => r.id === activeObjective.responsibleId)) ||
      (activeGoal?.responsibleId != null &&
        !resolvedResponsibles.some((r) => r.id === activeGoal.responsibleId)));

  const needIndicators =
    !scopeAttempted.indicators &&
    fetchedIndicators === null &&
    (indicators === undefined ||
      (activeGoal?.indicatorId != null &&
        !resolvedIndicators.some((i) => i.id === activeGoal.indicatorId)));

  return {
    needBsc,
    needGoals,
    needActions,
    needResponsibles,
    needIndicators,
  };
}

export const ParentItemDetailModal: React.FC<ParentItemDetailModalProps> = ({
  open,
  isOpen,
  item,
  companyId,
  usarBsc = false,
  objectives,
  goals,
  actions,
  responsibles,
  indicators,
  onClose,
  onNavigateToTab,
  onNavigateToParentTab,
  onInspectItem,
}) => {
  const modalOpen = open !== undefined ? open : Boolean(isOpen);
  const navigateCallback = onNavigateToTab ?? onNavigateToParentTab;
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const skipFocusRestoreRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const rootItemKey = modalOpen && item ? `${item.type}:${item.id}` : 'closed';
  const [historyState, setHistoryState] = useState<{
    rootKey: string;
    stack: ParentItemTarget[];
  }>({ rootKey: 'closed', stack: [] });

  const historyStack = useMemo(
    () =>
      historyState.rootKey === rootItemKey
        ? historyState.stack
        : (EMPTY_LIST as ParentItemTarget[]),
    [historyState, rootItemKey]
  );

  const [fetchedObjectives, setFetchedObjectives] = useState<StrategicObjective[] | null>(null);
  const [fetchedGoals, setFetchedGoals] = useState<Goal[] | null>(null);
  const [fetchedActions, setFetchedActions] = useState<ActionPlan[] | null>(null);
  const [fetchedResponsibles, setFetchedResponsibles] = useState<CompanyResponsible[] | null>(null);
  const [fetchedIndicators, setFetchedIndicators] = useState<Indicator[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [attemptState, setAttemptState] = useState<FallbackAttemptState>(
    INITIAL_FALLBACK_ATTEMPT_STATE
  );
  const [retryTick, setRetryTick] = useState(0);

  // Reset fetched fallback caches, drill-down stack & attempt state when modal closes or companyId changes
  useEffect(() => {
    if (modalOpen) return;
    setHistoryState({ rootKey: 'closed', stack: [] });
    setFetchedObjectives(null);
    setFetchedGoals(null);
    setFetchedActions(null);
    setFetchedResponsibles(null);
    setFetchedIndicators(null);
    setAttemptState(INITIAL_FALLBACK_ATTEMPT_STATE);
    setLoading(false);
  }, [modalOpen]);

  useEffect(() => {
    setHistoryState({ rootKey: 'closed', stack: [] });
    setFetchedObjectives(null);
    setFetchedGoals(null);
    setFetchedActions(null);
    setFetchedResponsibles(null);
    setFetchedIndicators(null);
    setAttemptState(INITIAL_FALLBACK_ATTEMPT_STATE);
  }, [companyId]);

  const activeItem: ParentItemTarget | null =
    historyStack.length > 0 ? historyStack[historyStack.length - 1] : item;
  const activeItemType = activeItem?.type ?? null;
  const activeItemId = activeItem?.id ?? null;

  const resolvedObjectives = useMemo(
    () => mergeById(objectives, fetchedObjectives),
    [objectives, fetchedObjectives]
  );
  const resolvedGoals = useMemo(
    () => mergeById(goals, fetchedGoals),
    [goals, fetchedGoals]
  );
  const resolvedActions = useMemo(
    () => mergeById(actions, fetchedActions),
    [actions, fetchedActions]
  );
  const resolvedResponsibles = useMemo(
    () => mergeById(responsibles, fetchedResponsibles),
    [responsibles, fetchedResponsibles]
  );
  const resolvedIndicators = useMemo(
    () => mergeById(indicators, fetchedIndicators),
    [indicators, fetchedIndicators]
  );

  const currentScope =
    modalOpen && activeItemType && activeItemId != null && companyId
      ? `${companyId}:${activeItemType}:${activeItemId}:${retryTick}`
      : 'closed';

  const scopeAttempted =
    attemptState.scopeKey === currentScope ? attemptState.attempted : {};
  const fetchError =
    attemptState.scopeKey === currentScope ? attemptState.error : null;

  const { needBsc, needGoals, needActions, needResponsibles, needIndicators } = useMemo(
    () =>
      computeFallbackFetchNeeds({
        open: modalOpen,
        companyId,
        activeItemType,
        activeItemId,
        objectives,
        goals,
        actions,
        responsibles,
        indicators,
        fetchedObjectives,
        fetchedGoals,
        fetchedActions,
        fetchedResponsibles,
        fetchedIndicators,
        resolvedObjectives,
        resolvedGoals,
        resolvedActions,
        resolvedResponsibles,
        resolvedIndicators,
        scopeAttempted,
      }),
    [
      modalOpen,
      companyId,
      activeItemType,
      activeItemId,
      objectives,
      goals,
      actions,
      responsibles,
      indicators,
      fetchedObjectives,
      fetchedGoals,
      fetchedActions,
      fetchedResponsibles,
      fetchedIndicators,
      resolvedObjectives,
      resolvedGoals,
      resolvedActions,
      resolvedResponsibles,
      resolvedIndicators,
      scopeAttempted,
    ]
  );

  const willFetch = needBsc || needGoals || needActions || needResponsibles || needIndicators;

  // Fallback fetch when lists are omitted or requested item/parent is not yet in provided arrays
  useEffect(() => {
    if (!modalOpen || activeItemType == null || activeItemId == null || !companyId) {
      setLoading(false);
      return;
    }
    if (!needBsc && !needGoals && !needActions && !needResponsibles && !needIndicators) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    let nextObjectives: StrategicObjective[] | null = null;
    let nextGoals: Goal[] | null = null;
    let nextActions: ActionPlan[] | null = null;
    let nextResponsibles: CompanyResponsible[] | null = null;
    let nextIndicators: Indicator[] | null = null;

    const runners: Array<{ key: FallbackResourceKey; run: () => Promise<void> }> = [];

    if (needBsc) {
      runners.push({
        key: 'bsc',
        run: async () => {
          const res = await apiFetch<{ objectives?: StrategicObjective[] }>(
            `/api/companies/${companyId}/bsc`
          );
          nextObjectives = Array.isArray(res?.objectives) ? res.objectives : [];
        },
      });
    }
    if (needGoals) {
      runners.push({
        key: 'goals',
        run: async () => {
          const res = await apiFetch<{ goals?: Goal[] }>(
            `/api/companies/${companyId}/goals`
          );
          nextGoals = Array.isArray(res?.goals) ? res.goals : [];
        },
      });
    }
    if (needActions) {
      runners.push({
        key: 'actions',
        run: async () => {
          const res = await apiFetch<ActionPlan[]>(
            `/api/companies/${companyId}/action-plans`
          );
          nextActions = Array.isArray(res) ? res : [];
        },
      });
    }
    if (needResponsibles) {
      runners.push({
        key: 'responsibles',
        run: async () => {
          const res = await apiFetch<CompanyResponsible[]>(
            `/api/companies/${companyId}/responsibles`
          );
          nextResponsibles = Array.isArray(res) ? res : [];
        },
      });
    }
    if (needIndicators) {
      runners.push({
        key: 'indicators',
        run: async () => {
          const res = await apiFetch<Indicator[]>(
            `/api/companies/${companyId}/indicators`
          );
          nextIndicators = Array.isArray(res) ? res : [];
        },
      });
    }

    Promise.allSettled(runners.map((r) => r.run())).then((results) => {
      if (cancelled) return;
      const ranKeys: Partial<Record<FallbackResourceKey, boolean>> = {};
      let firstError: string | null = null;
      results.forEach((result, idx) => {
        ranKeys[runners[idx].key] = true;
        if (result.status === 'rejected' && firstError === null) {
          firstError =
            result.reason instanceof Error
              ? result.reason.message
              : 'Não foi possível carregar os detalhes do item.';
        }
      });

      if (nextObjectives !== null) setFetchedObjectives(nextObjectives);
      if (nextGoals !== null) setFetchedGoals(nextGoals);
      if (nextActions !== null) setFetchedActions(nextActions);
      if (nextResponsibles !== null) setFetchedResponsibles(nextResponsibles);
      if (nextIndicators !== null) setFetchedIndicators(nextIndicators);

      setAttemptState((prev) => ({
        scopeKey: currentScope,
        attempted: {
          ...(prev.scopeKey === currentScope ? prev.attempted : {}),
          ...ranKeys,
        },
        error: firstError,
      }));
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [
    modalOpen,
    companyId,
    activeItemType,
    activeItemId,
    currentScope,
    needBsc,
    needGoals,
    needActions,
    needResponsibles,
    needIndicators,
  ]);

  // Reset scrollable body position when switching active item inside modal
  useEffect(() => {
    if (modalOpen && typeof bodyRef.current?.scrollTo === 'function') {
      bodyRef.current.scrollTo({ top: 0 });
    }
  }, [modalOpen, activeItemType, activeItemId]);

  // Body scroll lock & focus management (capture trigger focus -> move into dialog -> restore on close)
  const hasActiveItem = Boolean(activeItemType && activeItemId != null);
  useEffect(() => {
    if (!modalOpen || !hasActiveItem) return;

    skipFocusRestoreRef.current = false;
    previousActiveElementRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
      if (closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      const prev = previousActiveElementRef.current;
      if (
        !skipFocusRestoreRef.current &&
        prev &&
        prev.isConnected &&
        typeof prev.focus === 'function'
      ) {
        prev.focus();
      }
    };
  }, [modalOpen, hasActiveItem]);

  // Escape (capture phase so background Modal doesn't also close) & Focus trap (Tab / Shift+Tab)
  useEffect(() => {
    if (!modalOpen || !hasActiveItem) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !dialogRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [modalOpen, hasActiveItem]);

  const handleInspect = useCallback(
    (next: ParentItemTarget) => {
      if (onInspectItem) {
        onInspectItem(next);
        return;
      }
      setHistoryState((prev) => ({
        rootKey: rootItemKey,
        stack: [...(prev.rootKey === rootItemKey ? prev.stack : []), next],
      }));
    },
    [onInspectItem, rootItemKey]
  );

  const handleBack = useCallback(() => {
    setHistoryState((prev) => ({
      rootKey: rootItemKey,
      stack: prev.rootKey === rootItemKey ? prev.stack.slice(0, -1) : [],
    }));
  }, [rootItemKey]);

  const objectiveVm = useMemo(() => {
    if (activeItemType !== 'objective' || activeItemId == null) return null;
    return buildParentObjectiveDetailViewModel(
      activeItemId,
      resolvedObjectives,
      resolvedGoals,
      resolvedActions,
      resolvedResponsibles,
      resolvedIndicators
    );
  }, [
    activeItemType,
    activeItemId,
    resolvedObjectives,
    resolvedGoals,
    resolvedActions,
    resolvedResponsibles,
    resolvedIndicators,
  ]);

  const goalVm = useMemo(() => {
    if (activeItemType !== 'goal' || activeItemId == null) return null;
    return buildParentGoalDetailViewModel(
      activeItemId,
      resolvedObjectives,
      resolvedGoals,
      resolvedActions,
      resolvedResponsibles,
      resolvedIndicators
    );
  }, [
    activeItemType,
    activeItemId,
    resolvedObjectives,
    resolvedGoals,
    resolvedActions,
    resolvedResponsibles,
    resolvedIndicators,
  ]);

  if (!modalOpen || !activeItem) return null;

  const handleNavigateToTab = () => {
    skipFocusRestoreRef.current = true;
    const navIntent = resolveParentItemNavigationTarget(
      activeItem.type,
      activeItem.id,
      Boolean(usarBsc)
    );
    navigateCallback?.(navIntent.targetModule, activeItem.id);
    onClose();
  };

  const renderResponsibleChip = (resp: { name: string; color: string; roleTitle: string }) => {
    const initials = resp.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('');
    return (
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className="w-7 h-7 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-xs"
          style={{ backgroundColor: resp.color }}
          aria-hidden="true"
        >
          {initials || '?'}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {resp.name}
          </div>
          {resp.roleTitle && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {resp.roleTitle}
            </div>
          )}
        </div>
      </div>
    );
  };

  const isObjective = activeItem.type === 'objective';
  const headerTitle = isObjective
    ? objectiveVm?.objective.name ?? 'Detalhes do Objetivo Estratégico'
    : goalVm?.goal.name ?? 'Detalhes da Meta / Key Result';

  return createPortal(
    <div
      data-testid="parent-item-detail-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-testid="parent-item-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden focus:outline-none"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {historyStack.length > 0 && (
                <button
                  type="button"
                  data-testid="parent-item-detail-back-btn"
                  onClick={handleBack}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" /> Voltar
                </button>
              )}

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20">
                {isObjective ? (
                  <>
                    <Compass className="w-3 h-3" /> Objetivo Estratégico
                  </>
                ) : (
                  <>
                    <Target className="w-3 h-3" /> Meta / Key Result
                  </>
                )}
              </span>

              {isObjective && objectiveVm && (
                <>
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: objectiveVm.perspectiveMeta.color }}
                    />
                    {objectiveVm.perspectiveMeta.label}
                  </span>
                  <span
                    data-testid="parent-item-detail-priority"
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      PRIORITY_BADGE[objectiveVm.objective.priority] ?? PRIORITY_BADGE.media
                    }`}
                  >
                    Prioridade:{' '}
                    {PRIORITY_LABELS[objectiveVm.objective.priority] ?? objectiveVm.objective.priority}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      OBJ_STATUS_BADGE[objectiveVm.summary.status]
                    }`}
                  >
                    {OBJ_STATUS_LABELS[objectiveVm.summary.status]}
                  </span>
                </>
              )}

              {!isObjective && goalVm && (
                <>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                    {getGoalTypeLabel(goalVm.summary.goalType)}
                  </span>
                  <span
                    data-testid="parent-item-detail-priority"
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      PRIORITY_BADGE[goalVm.goal.priority] ?? PRIORITY_BADGE.media
                    }`}
                  >
                    Prioridade: {PRIORITY_LABELS[goalVm.goal.priority] ?? goalVm.goal.priority}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      GOAL_STATUS_BADGE[goalVm.summary.status]
                    }`}
                  >
                    {getGoalStatusLabel(goalVm.summary.status)}
                  </span>
                </>
              )}
            </div>

            <h2
              id={headingId}
              data-testid="parent-item-detail-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug"
            >
              {headerTitle}
            </h2>

            {isObjective && objectiveVm && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {objectiveVm.objective.department || 'Geral'} · Peso{' '}
                <span className="font-mono font-semibold">{objectiveVm.objective.weight}%</span>
              </p>
            )}

            {!isObjective && goalVm?.parentObjective && (
              <div className="flex items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Objetivo pai:
                </span>
                <button
                  type="button"
                  data-testid="parent-item-detail-parent-objective-btn"
                  onClick={() =>
                    handleInspect({ type: 'objective', id: goalVm.parentObjective!.id })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 transition-colors cursor-pointer"
                >
                  {goalVm.parentPerspectiveMeta && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: goalVm.parentPerspectiveMeta.color }}
                    />
                  )}
                  <span className="truncate max-w-md">{goalVm.parentObjective.name}</span>
                  <ArrowUpRight className="w-3 h-3 shrink-0" />
                </button>
              </div>
            )}
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            data-testid="parent-item-detail-close-icon"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div ref={bodyRef} className="px-6 py-5 overflow-y-auto overscroll-contain flex-1 space-y-5">
          {loading || willFetch ? (
            <div
              data-testid="parent-item-detail-loading"
              className="space-y-4 animate-pulse"
              aria-busy="true"
            >
              <div className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800" />
                <div className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800" />
              </div>
              <div className="h-32 rounded-xl bg-slate-100 dark:bg-slate-800" />
            </div>
          ) : fetchError ? (
            <div
              data-testid="parent-item-detail-error"
              className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 p-5 text-center space-y-3"
            >
              <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
              <div className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                Erro ao carregar os detalhes
              </div>
              <p className="text-xs text-rose-700 dark:text-rose-300">{fetchError}</p>
              <button
                type="button"
                data-testid="parent-item-detail-retry-btn"
                onClick={() => setRetryTick((t) => t + 1)}
                className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : isObjective && !objectiveVm ? (
            <div
              data-testid="parent-item-detail-not-found"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-6 text-center space-y-2"
            >
              <Layers className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Item não encontrado ou arquivado
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                O objetivo selecionado não está disponível na empresa ativa.
              </p>
            </div>
          ) : !isObjective && !goalVm ? (
            <div
              data-testid="parent-item-detail-not-found"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-6 text-center space-y-2"
            >
              <Target className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Item não encontrado ou arquivado
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                A meta / Key Result selecionada não está disponível na empresa ativa.
              </p>
            </div>
          ) : isObjective && objectiveVm ? (
            <>
              {/* Consolidated Progress + Metadata */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
                <div data-testid="parent-item-detail-progress">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Progresso consolidado
                    </span>
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                      {objectiveVm.summary.progressPercent}%
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(0, Math.min(100, objectiveVm.summary.progressPercent))}%`,
                        backgroundColor: objectiveVm.perspectiveMeta.color,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {objectiveVm.calculationOriginText}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                      Responsável
                    </div>
                    {renderResponsibleChip(objectiveVm.responsible)}
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                      Vigência
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 dark:text-slate-200">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Início:{' '}
                        <strong className="font-mono">
                          {formatIsoDateBr(objectiveVm.objective.startDate) || '—'}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        Prazo:{' '}
                        <strong className="font-mono">
                          {formatIsoDateBr(objectiveVm.objective.dueDate) || '—'}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Description, Justification & Initiatives */}
              {(objectiveVm.objective.description ||
                objectiveVm.objective.justification ||
                (objectiveVm.objective.initiatives &&
                  objectiveVm.objective.initiatives.length > 0)) && (
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  {objectiveVm.objective.description && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                        Descrição
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {objectiveVm.objective.description}
                      </p>
                    </div>
                  )}
                  {objectiveVm.objective.justification && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                        Justificativa estratégica
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {objectiveVm.objective.justification}
                      </p>
                    </div>
                  )}
                  {objectiveVm.objective.initiatives &&
                    objectiveVm.objective.initiatives.length > 0 && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                          Iniciativas estratégicas
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                          {objectiveVm.objective.initiatives.map((init, idx) => (
                            <li key={`${idx}-${init.slice(0, 16)}`}>{init}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </section>
              )}

              {/* Linked Goals / Key Results */}
              <section data-testid="parent-item-detail-linked-goals" className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5 text-emerald-500" />
                    Metas / KRs vinculados ({objectiveVm.summary.keyResults.length})
                  </h3>
                </div>

                {objectiveVm.summary.keyResults.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nenhuma Meta / Key Result vinculada a este objetivo ainda.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {objectiveVm.summary.keyResults.map((kr) => {
                      const krResp = resolveResponsibleDisplay(
                        kr.goal.responsibleId,
                        kr.goal.ownerName,
                        resolvedResponsibles
                      );
                      return (
                        <button
                          key={kr.goal.id}
                          type="button"
                          onClick={() => handleInspect({ type: 'goal', id: kr.goal.id })}
                          className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer space-y-2"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span className="truncate">{kr.goal.name}</span>
                                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                                  {getGoalTypeLabel(kr.goalType)}
                                </span>
                                <span>
                                  {kr.activitiesDone}/{kr.activitiesTotal} tarefas
                                </span>
                                <span>· Resp.: {krResp.name}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                  GOAL_STATUS_BADGE[kr.status]
                                }`}
                              >
                                {getGoalStatusLabel(kr.status)}
                              </span>
                              <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                                {kr.progressPercent}%
                              </span>
                            </div>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all"
                              style={{
                                width: `${Math.max(0, Math.min(100, kr.progressPercent))}%`,
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Orphan Direct Actions (only when present) */}
              {objectiveVm.summary.orphanActions.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <ListTodo className="w-3.5 h-3.5 text-sky-500" />
                    Ações diretas vinculadas ({objectiveVm.summary.orphanActions.length})
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {objectiveVm.summary.orphanActions.map((act) => {
                      const pct = computeActionEffectiveCompletion(act);
                      const actResp = resolveResponsibleDisplay(
                        act.responsibleId,
                        act.who,
                        resolvedResponsibles
                      );
                      return (
                        <div
                          key={act.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                              {act.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {actResp.name}
                              {act.dueDate || act.whenDate
                                ? ` · Prazo ${
                                    formatIsoDateBr(act.dueDate || act.whenDate) ||
                                    act.dueDate ||
                                    act.whenDate
                                  }`
                                : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                ACTION_STATUS_BADGE[act.status]
                              }`}
                            >
                              {ACTION_STATUS_LABELS[act.status]}
                            </span>
                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                              {pct}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          ) : (
            goalVm && (
              <>
                {/* Goal Progress + Type-specific metrics */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
                  <div data-testid="parent-item-detail-progress">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Progresso da Meta / KR
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {goalVm.summary.progressPercent}%
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{
                          width: `${Math.max(0, Math.min(100, goalVm.summary.progressPercent))}%`,
                        }}
                      />
                    </div>
                    <div
                      data-testid="parent-item-detail-progress-source"
                      className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      <span>
                        Fonte de progresso:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {isActivityDrivenGoal(goalVm.goal, goalVm.summary.activitiesTotal)
                            ? 'Atividades 5W2H (automático)'
                            : 'Indicador numérico (métrica)'}
                        </strong>
                      </span>
                      {goalVm.linkedIndicator && (
                        <span>
                          Indicador vinculado:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {goalVm.linkedIndicator.name}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Contextual metric/activity grid */}
                  {(goalVm.summary.goalType === 'increase' ||
                    goalVm.summary.goalType === 'decrease') && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Valor inicial
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {formatIndicatorValue(
                              goalVm.goal.initialValue,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Valor atual
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">
                            {formatIndicatorValue(
                              goalVm.goal.currentValue,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {goalVm.summary.goalType === 'decrease'
                              ? 'Valor alvo (redução)'
                              : 'Valor alvo'}
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                            {formatIndicatorValue(
                              goalVm.goal.targetValue,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="rounded-lg border border-sky-200/80 dark:border-sky-500/20 bg-sky-50/70 dark:bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                        <div className="font-semibold">
                          Contribuição das tarefas: {goalVm.summary.activitiesDone}/
                          {goalVm.summary.activitiesTotal} concluídas · média{' '}
                          {goalVm.summary.activitiesAvgPercent}%
                        </div>
                        <div className="text-[11px] text-sky-700 dark:text-sky-300 mt-0.5">
                          As tarefas acompanham a execução sem sobrescrever o valor numérico do
                          indicador.
                        </div>
                      </div>
                    </div>
                  )}

                  {goalVm.summary.goalType === 'target_range' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Valor inicial
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {formatIndicatorValue(
                              goalVm.goal.initialValue,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Valor atual
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">
                            {formatIndicatorValue(
                              goalVm.goal.currentValue,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Faixa ideal
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                            {formatIndicatorValue(
                              goalVm.goal.rangeMin,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}{' '}
                            –{' '}
                            {formatIndicatorValue(
                              goalVm.goal.rangeMax,
                              goalVm.unit,
                              goalVm.decimals,
                              goalVm.customUnit
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="rounded-lg border border-sky-200/80 dark:border-sky-500/20 bg-sky-50/70 dark:bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                        <div className="font-semibold">
                          Contribuição das tarefas: {goalVm.summary.activitiesDone}/
                          {goalVm.summary.activitiesTotal} concluídas · média{' '}
                          {goalVm.summary.activitiesAvgPercent}%
                        </div>
                        <div className="text-[11px] text-sky-700 dark:text-sky-300 mt-0.5">
                          As tarefas acompanham a execução sem sobrescrever o valor numérico do
                          indicador.
                        </div>
                      </div>
                    </div>
                  )}

                  {goalVm.summary.goalType === 'target_percent' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Porcentagem alvo (Objetivo X%)
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                            {formatPercentBR(goalVm.targetPercentResolved, 0)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {goalVm.goal.progressSource === 'metric' &&
                            goalVm.goal.indicatorId != null &&
                            goalVm.summary.activitiesTotal === 0
                              ? 'Valor do indicador'
                              : 'Avanço atual das tarefas'}
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">
                            {goalVm.goal.progressSource === 'metric' &&
                            goalVm.goal.indicatorId != null &&
                            goalVm.summary.activitiesTotal === 0
                              ? formatIndicatorValue(
                                  goalVm.goal.currentValue,
                                  goalVm.unit,
                                  goalVm.decimals,
                                  goalVm.customUnit
                                )
                              : formatPercentBR(goalVm.summary.activitiesAvgPercent, 0)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Atingimento da meta
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {formatPercentBR(goalVm.summary.progressPercent, 0)}
                          </div>
                        </div>
                      </div>
                      <div className="rounded-lg border border-sky-200/80 dark:border-sky-500/20 bg-sky-50/70 dark:bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                        <div className="font-semibold">
                          Contribuição das tarefas: {goalVm.summary.activitiesDone}/
                          {goalVm.summary.activitiesTotal} concluídas · média{' '}
                          {goalVm.summary.activitiesAvgPercent}%
                        </div>
                        <div className="text-[11px] text-sky-700 dark:text-sky-300 mt-0.5">
                          {goalVm.goal.progressSource === 'metric' &&
                          goalVm.goal.indicatorId != null &&
                          goalVm.summary.activitiesTotal === 0
                            ? 'As tarefas acompanham a execução sem sobrescrever o valor numérico do indicador.'
                            : 'As tarefas 5W2H vinculadas calculam automaticamente o avanço até alcançar a porcentagem alvo.'}
                        </div>
                      </div>
                    </div>
                  )}

                  {goalVm.summary.goalType === 'task_indicator' && (
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Critério de indicador de tarefa
                      </div>
                      {goalVm.targetAction ? (
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Tarefa-alvo: {goalVm.targetAction.title} (
                          {computeActionEffectiveCompletion(goalVm.targetAction)}%)
                        </div>
                      ) : goalVm.goal.targetTaskCount != null && goalVm.goal.targetTaskCount > 0 ? (
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {goalVm.summary.activitiesDone} de {goalVm.goal.targetTaskCount} tarefas
                          concluídas
                        </div>
                      ) : (
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Média das tarefas vinculadas ({goalVm.summary.activitiesAvgPercent}%)
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Total vinculado: {goalVm.summary.activitiesDone}/
                        {goalVm.summary.activitiesTotal} concluída(s) · média{' '}
                        {goalVm.summary.activitiesAvgPercent}%
                      </div>
                    </div>
                  )}

                  {/* Responsible + Period */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                        Responsável
                      </div>
                      {renderResponsibleChip(goalVm.responsible)}
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                        Vigência
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 dark:text-slate-200">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          Início:{' '}
                          <strong className="font-mono">
                            {formatIsoDateBr(goalVm.goal.startDate) || '—'}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          Prazo:{' '}
                          <strong className="font-mono">
                            {formatIsoDateBr(goalVm.goal.dueDate) || '—'}
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Notes */}
                {goalVm.goal.notes && (
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                      Observações
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {goalVm.goal.notes}
                    </p>
                  </section>
                )}

                {/* Linked 5W2H Tasks */}
                <section data-testid="parent-item-detail-linked-tasks" className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                      Tarefas 5W2H vinculadas ({goalVm.summary.activitiesTotal})
                    </h3>
                    {goalVm.summary.activitiesTotal > 0 && (
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {goalVm.summary.activitiesDone} concluída(s) · média{' '}
                        {goalVm.summary.activitiesAvgPercent}%
                      </span>
                    )}
                  </div>

                  {goalVm.summary.activities.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      Nenhuma tarefa 5W2H vinculada a esta meta ainda.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      {goalVm.summary.activities.map((act) => {
                        const pct = computeActionEffectiveCompletion(act);
                        const isTarget = goalVm.goal.targetActionId === act.id;
                        const actResp = resolveResponsibleDisplay(
                          act.responsibleId,
                          act.who,
                          resolvedResponsibles
                        );
                        return (
                          <div key={act.id} className="px-4 py-3 space-y-2">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                    {act.title}
                                  </span>
                                  {isTarget && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                      <CheckCircle2 className="w-3 h-3" /> Indicador-alvo
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  {actResp.name}
                                  {act.dueDate || act.whenDate
                                    ? ` · Prazo ${
                                        formatIsoDateBr(act.dueDate || act.whenDate) ||
                                        act.dueDate ||
                                        act.whenDate
                                      }`
                                    : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    ACTION_STATUS_BADGE[act.status]
                                  }`}
                                >
                                  {ACTION_STATUS_LABELS[act.status]}
                                </span>
                                <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                                  {pct}%
                                </span>
                              </div>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-sky-500 transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            data-testid="parent-item-detail-close-btn"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Fechar
          </button>
          {navigateCallback && (
            <button
              type="button"
              data-testid="parent-item-detail-navigate-btn"
              onClick={handleNavigateToTab}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>{isObjective ? 'Ir para aba de Objetivos' : 'Ir para aba de Metas'}</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
