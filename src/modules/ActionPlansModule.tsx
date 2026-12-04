import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  GanttChart,
  Kanban,
  List,
  Plus,
  Search,
  Square,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import type {
  ActionChecklistItem,
  ActionPlan,
  ActionStatus,
  CompanyResponsible,
  Diagnostic,
  Goal,
  Indicator,
  NavModule,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import {
  formatCurrencyBR,
  formatIndicatorValue,
  MONTHS_PT_FULL,
} from '../utils/brNumber';
import { evaluateActionIndicatorImpact } from '../utils/workflowConnectionsEngine';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { DatePickerCalendar } from '../components/ui/DatePickerCalendar';
import { ResponsibleSelect } from '../components/ui/ResponsibleSelect';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';

interface ActionPlansModuleProps {
  companyId: number;
  year?: number;
  month?: number;
  onNavigate?: (mod: NavModule) => void;
}

type ViewMode = 'kanban' | 'table' | 'list' | 'calendar' | 'timeline';

const STATUS_COLUMNS: { key: ActionStatus; label: string; dotClass: string }[] = [
  { key: 'backlog', label: 'Backlog', dotClass: 'bg-slate-400' },
  { key: 'todo', label: 'A fazer', dotClass: 'bg-cyan-500' },
  { key: 'in_progress', label: 'Em andamento', dotClass: 'bg-indigo-500' },
  { key: 'waiting', label: 'Aguardando', dotClass: 'bg-amber-500' },
  { key: 'done', label: 'Concluído', dotClass: 'bg-emerald-500' },
];

const PRIORITY_LABELS: Record<ActionPlan['priority'], { label: string; color: string }> = {
  critica: { label: 'Crítica', color: 'text-rose-600 dark:text-rose-400' },
  alta: { label: 'Alta', color: 'text-amber-600 dark:text-amber-400' },
  media: { label: 'Média', color: 'text-indigo-600 dark:text-indigo-400' },
  baixa: { label: 'Baixa', color: 'text-slate-500 dark:text-slate-400' },
};

const EMPTY_FORM = {
  title: '',
  what: '',
  why: '',
  whereText: '',
  whenDate: '',
  who: '',
  responsibleId: null as number | null,
  how: '',
  howMuch: 0,
  objectiveId: '' as string,
  indicatorId: '' as string,
  goalId: '' as string,
  diagnosticId: '' as string,
  priority: 'alta' as ActionPlan['priority'],
  startDate: new Date().toISOString().slice(0, 10),
  dueDate: '',
  completionPercent: 0,
  status: 'todo' as ActionStatus,
  notes: '',
  checklist: [] as ActionChecklistItem[],
};

function formatDateBR(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function isOverdue(action: ActionPlan): boolean {
  if (action.status === 'done' || !action.dueDate) return false;
  return action.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
}

export const ActionPlansModule: React.FC<ActionPlansModuleProps> = ({
  companyId,
  year,
  month,
  onNavigate,
}) => {
  const { notify } = useToast();
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [responsibles, setResponsibles] = useState<CompanyResponsible[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [objectiveFilter, setObjectiveFilter] = useState('');

  // Kanban drag state
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ActionStatus | null>(null);

  // Calendar state
  const [calYear, setCalYear] = useState(2026);
  const [calMonth, setCalMonth] = useState(10); // 0-indexed (Nov 2026)

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ActionPlan | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [newCheckText, setNewCheckText] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ActionPlan | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const periodQuery = year && month ? `?year=${year}&month=${month}` : '';
      const [actData, bscData, indData, goalData, diagData, respData] = await Promise.all([
        apiFetch<ActionPlan[]>(`/api/companies/${companyId}/action-plans${periodQuery}`),
        apiFetch<{ objectives: StrategicObjective[] }>(`/api/companies/${companyId}/bsc`),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${companyId}/goals`),
        apiFetch<Diagnostic[]>(`/api/companies/${companyId}/diagnostics`),
        apiFetch<CompanyResponsible[]>(`/api/companies/${companyId}/responsibles`),
      ]);
      setActions(actData);
      setObjectives(bscData.objectives || []);
      setIndicators(indData);
      setGoals(goalData.goals || []);
      setDiagnostics(diagData);
      setResponsibles(respData);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar planos de ação.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, year, month, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const objectiveById = useMemo(() => new Map(objectives.map((o) => [o.id, o])), [objectives]);
  const indicatorById = useMemo(() => new Map(indicators.map((i) => [i.id, i])), [indicators]);

  const renderIndicatorBaselineBox = (action: ActionPlan, compact = false) => {
    if (!action.indicatorId) return null;
    const ind = indicatorById.get(action.indicatorId);
    if (!ind) return null;
    const baselineVal = action.baselineIndicatorValue ?? null;
    const currentVal = action.currentIndicatorValue ?? null;
    const impact = evaluateActionIndicatorImpact({
      direction: ind.direction,
      baselineValue: baselineVal,
      currentValue: currentVal,
    });
    const baselineFmt =
      baselineVal !== null
        ? formatIndicatorValue(baselineVal, ind.unit, ind.decimals, ind.customUnit)
        : 'Sem base';
    const currentFmt =
      currentVal !== null
        ? formatIndicatorValue(currentVal, ind.unit, ind.decimals, ind.customUnit)
        : 'Sem dado';
    const trendColor =
      impact.trend === 'improved'
        ? 'text-emerald-600 dark:text-emerald-400'
        : impact.trend === 'worsened'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-600 dark:text-slate-300';

    if (compact) {
      return (
        <div
          data-action-indicator-tracker={ind.id}
          className="mt-2 rounded-md bg-slate-50 dark:bg-slate-950/80 border border-slate-200/80 dark:border-slate-800 px-2 py-1.5 text-[11px]"
        >
          <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
            KPI: {ind.name}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono tabular-nums text-[10px]">
            <span className="text-slate-500">
              Início{action.baselinePeriodLabel ? ` (${action.baselinePeriodLabel})` : ''}:{' '}
              <strong className="text-slate-700 dark:text-slate-200">{baselineFmt}</strong>
            </span>
            <span className="text-slate-400">→</span>
            <span className={trendColor}>
              Atual{action.currentIndicatorPeriod ? ` (${action.currentIndicatorPeriod})` : ''}:{' '}
              <strong>{currentFmt}</strong>
            </span>
          </div>
        </div>
      );
    }

    return (
      <div
        data-action-indicator-tracker={ind.id}
        className="mt-2 inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 px-3 py-1.5 text-xs"
      >
        <span className="font-semibold text-indigo-700 dark:text-indigo-300">{ind.name}</span>
        <span className="text-slate-300 dark:text-slate-700">|</span>
        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
          Início{action.baselinePeriodLabel ? ` (${action.baselinePeriodLabel})` : ''}:{' '}
          <strong className="text-slate-900 dark:text-white">{baselineFmt}</strong>
        </span>
        <span className="text-slate-400">→</span>
        <span className={`font-mono tabular-nums font-semibold ${trendColor}`}>
          Atual{action.currentIndicatorPeriod ? ` (${action.currentIndicatorPeriod})` : ''}:{' '}
          {currentFmt}
        </span>
      </div>
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return actions.filter((a) => {
      if (priorityFilter && a.priority !== priorityFilter) return false;
      if (objectiveFilter && String(a.objectiveId || '') !== objectiveFilter) return false;
      if (q) {
        const text = `${a.title} ${a.what} ${a.who} ${a.why} ${a.whereText}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [actions, search, priorityFilter, objectiveFilter]);

  const stats = useMemo(() => {
    const total = actions.length;
    const inProgress = actions.filter((a) => a.status === 'in_progress').length;
    const done = actions.filter((a) => a.status === 'done').length;
    const overdue = actions.filter(isOverdue).length;
    const totalBudget = actions.reduce((sum, a) => sum + (Number(a.howMuch) || 0), 0);
    return { total, inProgress, done, overdue, totalBudget };
  }, [actions]);

  const openCreate = (presetStatus: ActionStatus = 'todo') => {
    setEditing(null);
    const today = new Date().toISOString().slice(0, 10);
    setForm({
      ...EMPTY_FORM,
      status: presetStatus,
      startDate: today,
      dueDate: `${new Date().getFullYear()}-12-31`,
      whenDate: `${new Date().getFullYear()}-12-31`,
    });
    setNewCheckText('');
    setModalOpen(true);
  };

  const openEdit = (action: ActionPlan) => {
    setEditing(action);
    setForm({
      title: action.title,
      what: action.what,
      why: action.why,
      whereText: action.whereText,
      whenDate: action.whenDate || action.dueDate,
      who: action.who,
      responsibleId: action.responsibleId ?? null,
      how: action.how,
      howMuch: action.howMuch || 0,
      objectiveId: action.objectiveId ? String(action.objectiveId) : '',
      indicatorId: action.indicatorId ? String(action.indicatorId) : '',
      goalId: action.goalId ? String(action.goalId) : '',
      diagnosticId: action.diagnosticId ? String(action.diagnosticId) : '',
      priority: action.priority,
      startDate: action.startDate || '',
      dueDate: action.dueDate || action.whenDate || '',
      completionPercent: action.completionPercent,
      status: action.status,
      notes: action.notes,
      checklist: action.checklist || [],
    });
    setNewCheckText('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      notify('Informe o título do plano de ação.', 'error');
      return;
    }
    setSaving(true);
    try {
      const checklistDone = form.checklist.filter((c) => c.done).length;
      const computedPct =
        form.status === 'done'
          ? 100
          : form.checklist.length > 0
            ? Math.round((checklistDone / form.checklist.length) * 100)
            : form.completionPercent;

      const payload = {
        title: form.title.trim(),
        what: form.what.trim() || form.title.trim(),
        why: form.why.trim(),
        whereText: form.whereText.trim(),
        whenDate: form.whenDate || form.dueDate,
        who: form.who.trim(),
        responsibleId: form.responsibleId,
        how: form.how.trim(),
        howMuch: form.howMuch || 0,
        objectiveId: form.objectiveId ? Number(form.objectiveId) : null,
        indicatorId: form.indicatorId ? Number(form.indicatorId) : null,
        goalId: form.goalId ? Number(form.goalId) : null,
        diagnosticId: form.diagnosticId ? Number(form.diagnosticId) : null,
        priority: form.priority,
        startDate: form.startDate,
        dueDate: form.dueDate || form.whenDate,
        completionPercent: computedPct,
        status: form.status,
        notes: form.notes,
        checklist: form.checklist,
      };

      if (editing) {
        const updated = await apiFetch<ActionPlan>(
          `/api/companies/${companyId}/action-plans/${editing.id}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        );
        setActions((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        notify('Plano de ação atualizado.');
      } else {
        const created = await apiFetch<ActionPlan>(`/api/companies/${companyId}/action-plans`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setActions((prev) => [created, ...prev]);
        notify('Plano de ação 5W2H criado.');
      }
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar plano de ação.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveStatus = async (action: ActionPlan, nextStatus: ActionStatus) => {
    if (action.status === nextStatus) return;
    const prevActions = actions;
    const optimisticPct = nextStatus === 'done' ? 100 : action.completionPercent;
    setActions((prev) =>
      prev.map((a) =>
        a.id === action.id ? { ...a, status: nextStatus, completionPercent: optimisticPct } : a
      )
    );
    try {
      const updated = await apiFetch<ActionPlan>(
        `/api/companies/${companyId}/action-plans/${action.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ status: nextStatus, completionPercent: optimisticPct }),
        }
      );
      setActions((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      const colLabel = STATUS_COLUMNS.find((c) => c.key === nextStatus)?.label || nextStatus;
      notify(`Ação movida para "${colLabel}".`);
    } catch (err) {
      setActions(prevActions);
      notify(err instanceof Error ? err.message : 'Erro ao atualizar status.', 'error');
    }
  };

  const handleToggleChecklistItem = async (action: ActionPlan, itemId: string) => {
    const nextChecklist = action.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    const doneCount = nextChecklist.filter((i) => i.done).length;
    const nextPct =
      nextChecklist.length > 0 ? Math.round((doneCount / nextChecklist.length) * 100) : action.completionPercent;
    const nextStatus: ActionStatus =
      nextPct === 100 && action.status !== 'done' ? 'done' : action.status;

    setActions((prev) =>
      prev.map((a) =>
        a.id === action.id
          ? { ...a, checklist: nextChecklist, completionPercent: nextPct, status: nextStatus }
          : a
      )
    );
    try {
      await apiFetch(`/api/companies/${companyId}/action-plans/${action.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          checklist: nextChecklist,
          completionPercent: nextPct,
          status: nextStatus,
        }),
      });
    } catch {
      loadData();
    }
  };

  const handleDelete = async (action: ActionPlan) => {
    try {
      await apiFetch(`/api/companies/${companyId}/action-plans/${action.id}`, { method: 'DELETE' });
      setActions((prev) => prev.filter((a) => a.id !== action.id));
      setConfirmDelete(null);
      notify('Plano de ação arquivado.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover plano.', 'error');
    }
  };

  const addChecklistToForm = () => {
    const text = newCheckText.trim();
    if (!text) return;
    setForm((f) => ({
      ...f,
      checklist: [...f.checklist, { id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, done: false }],
    }));
    setNewCheckText('');
  };

  // Calendar grid helper
  const calendarDays = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: { day: number | null; iso: string | null }[] = [];
    for (let i = 0; i < startWeekday; i++) cells.push({ day: null, iso: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, iso });
    }
    return cells;
  }, [calYear, calMonth]);

  // Timeline bounds helper
  const timelineRange = useMemo(() => {
    const validDates = filtered
      .flatMap((a) => [a.startDate, a.dueDate])
      .filter((d) => d && d.length >= 10)
      .map((d) => new Date(`${d.slice(0, 10)}T00:00:00`).getTime())
      .filter((t) => !Number.isNaN(t));

    if (validDates.length === 0) {
      const now = Date.now();
      return { min: now, max: now + 90 * 86400000 };
    }
    const min = Math.min(...validDates);
    const max = Math.max(...validDates, min + 30 * 86400000);
    return { min, max };
  }, [filtered]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Planos de Ação 5W2H
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Execute iniciativas estratégicas conectadas a objetivos BSC, indicadores e metas.
            {onNavigate && (
              <span className="ml-2 inline-flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onNavigate('diagnostics')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Diagnóstico
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('goals')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Metas
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Relatórios
                </button>
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openCreate('todo')}
          className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Novo plano de ação</span>
        </button>
      </div>

      {/* Executive Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total de ações</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Em andamento</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {stats.inProgress}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Concluídas</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.done}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Em atraso</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {stats.overdue}
          </div>
        </div>
        <div className="col-span-2 lg:col-span-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Orçamento previsto</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
            {formatCurrencyBR(stats.totalBudget)}
          </div>
        </div>
      </div>

      {/* Controls & View Switcher */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar ação ou responsável..."
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="w-40">
            <SearchableSelect
              placeholder="Prioridade"
              value={priorityFilter}
              onChange={(v) => setPriorityFilter(String(v || ''))}
              options={[
                { value: 'critica', label: 'Crítica' },
                { value: 'alta', label: 'Alta' },
                { value: 'media', label: 'Média' },
                { value: 'baixa', label: 'Baixa' },
              ]}
            />
          </div>
          <div className="w-56">
            <SearchableSelect
              placeholder="Objetivo estratégico"
              value={objectiveFilter}
              onChange={(v) => setObjectiveFilter(String(v || ''))}
              options={objectives.map((o) => ({ value: String(o.id), label: o.name }))}
            />
          </div>
        </div>

        {/* 5 Views Switcher */}
        <div
          role="tablist"
          aria-label="Modos de visualização dos planos de ação"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 self-start xl:self-auto"
        >
          {(
            [
              { id: 'kanban', label: 'Kanban', icon: Kanban },
              { id: 'table', label: 'Tabela', icon: TableIcon },
              { id: 'list', label: 'Lista', icon: List },
              { id: 'calendar', label: 'Calendário', icon: CalendarIcon },
              { id: 'timeline', label: 'Cronograma', icon: GanttChart },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setViewMode(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main View Content */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          Carregando planos de ação...
        </div>
      ) : filtered.length === 0 && viewMode !== 'kanban' ? (
        <EmptyState
          icon={<CheckSquare className="w-6 h-6" />}
          title="Nenhum plano de ação encontrado"
          description="Crie ações no padrão 5W2H vinculadas aos objetivos estratégicos e metas da empresa."
          action={
            <button
              type="button"
              onClick={() => openCreate('todo')}
              className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              Criar primeiro plano de ação
            </button>
          }
        />
      ) : (
        <>
          {/* 1. KANBAN VIEW WITH DRAG & DROP */}
          {viewMode === 'kanban' && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start">
              {STATUS_COLUMNS.map((col) => {
                const colItems = filtered.filter((a) => a.status === col.key);
                const isOver = dragOverCol === col.key;
                return (
                  <div
                    key={col.key}
                    data-kanban-col={col.key}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverCol(col.key);
                    }}
                    onDragLeave={() => setDragOverCol((cur) => (cur === col.key ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverCol(null);
                      const idStr = e.dataTransfer.getData('text/plain');
                      const targetId = draggedId ?? Number(idStr);
                      const found = actions.find((a) => a.id === targetId);
                      if (found) handleMoveStatus(found, col.key);
                      setDraggedId(null);
                    }}
                    className={`rounded-xl border p-3 min-h-[340px] transition-colors ${
                      isOver
                        ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between px-1 pb-3 mb-2 border-b border-slate-200/80 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${col.dotClass}`} />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {col.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-mono tabular-nums text-slate-400">
                          {colItems.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => openCreate(col.key)}
                          aria-label={`Adicionar ação em ${col.label}`}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {colItems.map((action) => {
                        const overdue = isOverdue(action);
                        const obj = action.objectiveId ? objectiveById.get(action.objectiveId) : null;
                        const prio = PRIORITY_LABELS[action.priority];
                        const doneChecks = action.checklist.filter((c) => c.done).length;
                        return (
                          <div
                            key={action.id}
                            draggable
                            data-action-id={action.id}
                            onDragStart={(e) => {
                              setDraggedId(action.id);
                              e.dataTransfer.setData('text/plain', String(action.id));
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragEnd={() => {
                              setDraggedId(null);
                              setDragOverCol(null);
                            }}
                            className={`rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 shadow-2xs hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors cursor-grab active:cursor-grabbing ${
                              draggedId === action.id ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => openEdit(action)}
                                className="text-left text-xs font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 leading-snug cursor-pointer"
                              >
                                {action.title}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEdit(action)}
                                aria-label="Editar plano"
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className={`font-semibold ${prio.color}`}>{prio.label}</span>
                              {action.who && (
                                <>
                                  <span>·</span>
                                  <span className="truncate max-w-[110px]">{action.who}</span>
                                </>
                              )}
                            </div>

                            {obj && (
                              <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                BSC: {obj.name}
                              </div>
                            )}

                            {renderIndicatorBaselineBox(action, true)}

                            {/* Progress bar */}
                            <div className="mt-2.5">
                              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                                <span>
                                  {action.checklist.length > 0
                                    ? `Checklist ${doneChecks}/${action.checklist.length}`
                                    : 'Progresso'}
                                </span>
                                <span className="font-mono tabular-nums font-medium">
                                  {action.completionPercent}%
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    action.status === 'done' ? 'bg-emerald-500' : 'bg-indigo-500'
                                  }`}
                                  style={{ width: `${Math.min(100, action.completionPercent)}%` }}
                                />
                              </div>
                            </div>

                            <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 font-mono tabular-nums whitespace-nowrap ${
                                  overdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500'
                                }`}
                              >
                                <Clock className="w-3 h-3 shrink-0" />
                                {formatDateBR(action.dueDate)}
                              </span>
                              {action.howMuch > 0 && (
                                <span className="font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                                  {formatCurrencyBR(action.howMuch)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 2. TABLE VIEW (5W2H) */}
          {viewMode === 'table' && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">O quê (Ação)</th>
                    <th className="py-3 px-3 font-semibold">Quem</th>
                    <th className="py-3 px-3 font-semibold">Onde</th>
                    <th className="py-3 px-3 font-semibold">Prazo</th>
                    <th className="py-3 px-3 font-semibold text-right">Quanto custa</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-3 font-semibold text-right">Avanço</th>
                    <th className="py-3 px-4 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filtered.map((a) => {
                    const prio = PRIORITY_LABELS[a.priority];
                    const overdue = isOverdue(a);
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 max-w-xs">
                          <div className="font-semibold text-slate-900 dark:text-white">{a.title}</div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            <span className={prio.color}>{prio.label}</span>
                            {a.why ? ` · ${a.why}` : ''}
                          </div>
                          {renderIndicatorBaselineBox(a, true)}
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-300">{a.who || '—'}</td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400">{a.whereText || '—'}</td>
                        <td
                          className={`py-3 px-3 font-mono tabular-nums ${
                            overdue ? 'text-rose-600 font-semibold' : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {formatDateBR(a.dueDate)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {formatCurrencyBR(a.howMuch)}
                        </td>
                        <td className="py-3 px-3 w-36">
                          <SearchableSelect
                            clearable={false}
                            value={a.status}
                            onChange={(v) => handleMoveStatus(a, v as ActionStatus)}
                            options={STATUS_COLUMNS.map((c) => ({ value: c.key, label: c.label }))}
                          />
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                          {a.completionPercent}%
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(a)}
                              aria-label="Editar"
                              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(a)}
                              aria-label="Arquivar"
                              className="p-1.5 rounded hover:bg-rose-50 dark:hover:bg-rose-500/10 text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 3. DETAILED LIST VIEW WITH INTERACTIVE CHECKLISTS */}
          {viewMode === 'list' && (
            <div className="space-y-3">
              {filtered.map((a) => {
                const obj = a.objectiveId ? objectiveById.get(a.objectiveId) : null;
                const ind = a.indicatorId ? indicatorById.get(a.indicatorId) : null;
                const colInfo = STATUS_COLUMNS.find((c) => c.key === a.status);
                const prio = PRIORITY_LABELS[a.priority];
                return (
                  <div
                    key={a.id}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className={`font-semibold ${prio.color}`}>{prio.label}</span>
                          <span>·</span>
                          <span>{colInfo?.label}</span>
                          <span>·</span>
                          <span className="font-mono tabular-nums">Prazo: {formatDateBR(a.dueDate)}</span>
                          {a.howMuch > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {formatCurrencyBR(a.howMuch)}
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mt-1">
                          {a.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                          <strong>Por quê:</strong> {a.why || '—'} · <strong>Quem:</strong>{' '}
                          {a.who || '—'} · <strong>Onde:</strong> {a.whereText || '—'}
                        </p>
                        {a.how && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                            <strong>Como:</strong> {a.how}
                          </p>
                        )}
                        {obj && (
                          <div className="mt-2 text-xs text-indigo-600 dark:text-indigo-400">
                            Objetivo BSC: {obj.name}
                          </div>
                        )}
                        {renderIndicatorBaselineBox(a, false)}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(a)}
                          className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Editar 5W2H
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(a)}
                          className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        >
                          Arquivar
                        </button>
                      </div>
                    </div>

                    {a.checklist.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 grid sm:grid-cols-2 gap-2">
                        {a.checklist.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleToggleChecklistItem(a, item.id)}
                            className="flex items-center gap-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:text-indigo-600 cursor-pointer"
                          >
                            {item.done ? (
                              <CheckSquare className="w-4 h-4 text-emerald-500 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span className={item.done ? 'line-through text-slate-400' : ''}>
                              {item.text}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* 4. CALENDAR VIEW */}
          {viewMode === 'calendar' && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {MONTHS_PT_FULL[calMonth]} de {calYear}
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (calMonth === 0) {
                        setCalMonth(11);
                        setCalYear((y) => y - 1);
                      } else {
                        setCalMonth((m) => m - 1);
                      }
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    aria-label="Mês anterior"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (calMonth === 11) {
                        setCalMonth(0);
                        setCalYear((y) => y + 1);
                      } else {
                        setCalMonth((m) => m + 1);
                      }
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    aria-label="Próximo mês"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-px bg-slate-200 dark:bg-slate-800 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
                {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((w) => (
                  <div
                    key={w}
                    className="bg-slate-50 dark:bg-slate-950 py-2 text-center text-[11px] font-semibold text-slate-500"
                  >
                    {w}
                  </div>
                ))}
                {calendarDays.map((cell, idx) => {
                  const dayActions = cell.iso
                    ? filtered.filter((a) => (a.dueDate || a.whenDate).slice(0, 10) === cell.iso)
                    : [];
                  return (
                    <div
                      key={idx}
                      className="min-h-[88px] bg-white dark:bg-slate-900 p-2 flex flex-col gap-1"
                    >
                      {cell.day && (
                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                          {cell.day}
                        </div>
                      )}
                      {dayActions.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => openEdit(a)}
                          className={`w-full text-left px-1.5 py-1 rounded text-[11px] font-medium truncate cursor-pointer ${
                            a.status === 'done'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : isOverdue(a)
                                ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                          }`}
                        >
                          {a.title}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 5. TIMELINE / CRONOGRAMA VIEW */}
          {viewMode === 'timeline' && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500 pb-2 border-b border-slate-100 dark:border-slate-800">
                <span>
                  Janela do cronograma:{' '}
                  <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatDateBR(new Date(timelineRange.min).toISOString().slice(0, 10))}
                  </strong>{' '}
                  até{' '}
                  <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatDateBR(new Date(timelineRange.max).toISOString().slice(0, 10))}
                  </strong>
                </span>
                <span>{filtered.length} iniciativa(s)</span>
              </div>
              <div className="space-y-3">
                {filtered.map((a) => {
                  const span = Math.max(1, timelineRange.max - timelineRange.min);
                  const sMs = a.startDate
                    ? new Date(`${a.startDate.slice(0, 10)}T00:00:00`).getTime()
                    : timelineRange.min;
                  const eMs = a.dueDate
                    ? new Date(`${a.dueDate.slice(0, 10)}T00:00:00`).getTime()
                    : sMs + 14 * 86400000;
                  const leftPct = Math.max(0, Math.min(92, ((sMs - timelineRange.min) / span) * 100));
                  const widthPct = Math.max(6, Math.min(100 - leftPct, ((Math.max(eMs, sMs) - sMs) / span) * 100));
                  return (
                    <div key={a.id} className="grid grid-cols-12 items-center gap-3">
                      <div className="col-span-12 md:col-span-4 min-w-0">
                        <button
                          type="button"
                          onClick={() => openEdit(a)}
                          className="text-xs font-semibold text-slate-900 dark:text-white hover:text-indigo-600 truncate block text-left w-full cursor-pointer"
                        >
                          {a.title}
                        </button>
                        <div className="text-[11px] text-slate-500">
                          {a.who || 'Sem responsável'} · {formatDateBR(a.startDate)} → {formatDateBR(a.dueDate)}
                        </div>
                      </div>
                      <div className="col-span-12 md:col-span-8">
                        <div className="relative h-7 rounded-md bg-slate-100 dark:bg-slate-800/80 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => openEdit(a)}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`absolute top-1 bottom-1 rounded text-[11px] font-mono tabular-nums font-semibold text-white px-2 flex items-center justify-end cursor-pointer ${
                              a.status === 'done'
                                ? 'bg-emerald-500'
                                : isOverdue(a)
                                  ? 'bg-rose-500'
                                  : 'bg-indigo-600'
                            }`}
                          >
                            {a.completionPercent}%
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Create / Edit 5W2H Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar Plano de Ação 5W2H' : 'Novo Plano de Ação 5W2H'}
        subtitle="Estruture o plano completo e vincule aos objetivos e indicadores da empresa."
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="action-plan-form"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Criar plano de ação'}
            </button>
          </>
        }
      >
        <form id="action-plan-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-12 gap-4">
            <div className="sm:col-span-8">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Título da ação (O quê) *
              </label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Ex.: Revisar tabela de frete e renegociar transportadoras"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Status no Kanban
              </label>
              <SearchableSelect
                clearable={false}
                value={form.status}
                onChange={(v) => setForm((f) => ({ ...f, status: v as ActionStatus }))}
                options={STATUS_COLUMNS.map((c) => ({ value: c.key, label: c.label }))}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Por quê (Justificativa estratégica)
              </label>
              <textarea
                rows={2}
                value={form.why}
                onChange={(e) => setForm((f) => ({ ...f, why: e.target.value }))}
                placeholder="Motivo de negócio ou problema atacado..."
                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Como (Método de execução)
              </label>
              <textarea
                rows={2}
                value={form.how}
                onChange={(e) => setForm((f) => ({ ...f, how: e.target.value }))}
                placeholder="Passos, entregáveis ou metodologia..."
                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-4 gap-4">
            <ResponsibleSelect
              companyId={companyId}
              label="Quem (Responsável)"
              responsibleId={form.responsibleId}
              ownerName={form.who}
              responsibles={responsibles}
              onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
              onChange={({ responsibleId, ownerName }) =>
                setForm((f) => ({ ...f, responsibleId, who: ownerName }))
              }
            />
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Onde (Área / Local)
              </label>
              <input
                type="text"
                value={form.whereText}
                onChange={(e) => setForm((f) => ({ ...f, whereText: e.target.value }))}
                placeholder="Ex.: Logística / CD Sul"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quanto custa (R$)
              </label>
              <BrNumericInput
                variant="form"
                unit="currency"
                decimals={2}
                value={form.howMuch}
                onConfirm={(val) => setForm((f) => ({ ...f, howMuch: val ?? 0 }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Prioridade
              </label>
              <SearchableSelect
                clearable={false}
                value={form.priority}
                onChange={(v) => setForm((f) => ({ ...f, priority: v as ActionPlan['priority'] }))}
                options={[
                  { value: 'critica', label: 'Crítica' },
                  { value: 'alta', label: 'Alta' },
                  { value: 'media', label: 'Média' },
                  { value: 'baixa', label: 'Baixa' },
                ]}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <DatePickerCalendar
              label="Data de início"
              value={form.startDate}
              onChange={(val) => setForm((f) => ({ ...f, startDate: val }))}
              placeholder="Selecionar início..."
            />
            <DatePickerCalendar
              label="Quando (Prazo final)"
              value={form.dueDate}
              onChange={(val) =>
                setForm((f) => ({ ...f, dueDate: val, whenDate: val }))
              }
              placeholder="Selecionar prazo..."
            />
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Percentual concluído (%)
              </label>
              <BrNumericInput
                variant="form"
                unit="percent"
                decimals={0}
                value={form.completionPercent}
                onConfirm={(val) =>
                  setForm((f) => ({
                    ...f,
                    completionPercent: Math.max(0, Math.min(100, Math.round(val ?? 0))),
                  }))
                }
              />
            </div>
          </div>

          {/* Strategic Links */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Objetivo estratégico
              </label>
              <SearchableSelect
                placeholder="Opcional..."
                value={form.objectiveId}
                onChange={(v) => setForm((f) => ({ ...f, objectiveId: String(v || '') }))}
                options={objectives.map((o) => ({ value: String(o.id), label: o.name }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Indicador que esta ação deve melhorar
              </label>
              <SearchableSelect
                placeholder="Opcional..."
                value={form.indicatorId}
                onChange={(v) => setForm((f) => ({ ...f, indicatorId: String(v || '') }))}
                options={indicators.map((i) => ({ value: String(i.id), label: i.name }))}
              />
              {form.indicatorId && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  O valor do indicador no início da ação é salvo automaticamente para comparar com o valor atual.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Key Result (Meta relacionada)
              </label>
              <SearchableSelect
                placeholder="Opcional..."
                value={form.goalId}
                onChange={(v) => {
                  const nextGoalId = String(v || '');
                  const matchedGoal = goals.find((g) => String(g.id) === nextGoalId);
                  setForm((f) => ({
                    ...f,
                    goalId: nextGoalId,
                    objectiveId:
                      matchedGoal?.objectiveId != null
                        ? String(matchedGoal.objectiveId)
                        : f.objectiveId,
                  }));
                }}
                options={goals.map((g) => ({ value: String(g.id), label: g.name }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Diagnóstico de origem
              </label>
              <SearchableSelect
                placeholder="Opcional..."
                value={form.diagnosticId}
                onChange={(v) => setForm((f) => ({ ...f, diagnosticId: String(v || '') }))}
                options={diagnostics.map((d) => ({ value: String(d.id), label: d.title }))}
              />
            </div>
          </div>

          {/* Checklist editor */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Checklist de etapas (recalcula o avanço automaticamente)
            </label>
            <div className="flex gap-2 mb-2.5">
              <input
                type="text"
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChecklistToForm();
                  }
                }}
                placeholder="Adicionar tarefa ao checklist..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={addChecklistToForm}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Adicionar
              </button>
            </div>
            {form.checklist.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {form.checklist.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          checklist: f.checklist.map((c) =>
                            c.id === item.id ? { ...c, done: !c.done } : c
                          ),
                        }))
                      }
                      className="flex items-center gap-2 text-left flex-1 cursor-pointer"
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border ${
                          item.done
                            ? 'bg-emerald-500 border-emerald-500 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {item.done && <Check className="w-3 h-3" />}
                      </span>
                      <span className={item.done ? 'line-through text-slate-400' : ''}>
                        {item.text}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          checklist: f.checklist.filter((c) => c.id !== item.id),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-500 cursor-pointer"
                      aria-label="Remover item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* Delete confirmation modal */}
      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Arquivar plano de ação"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => confirmDelete && handleDelete(confirmDelete)}
              className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
            >
              Arquivar
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Deseja arquivar o plano de ação <strong>{confirmDelete?.title}</strong>? O histórico de
          auditoria será preservado.
        </p>
      </Modal>
    </div>
  );
};
