import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  Edit3,
  History,
  LineChart,
  Minus,
  Plus,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  ActionPlan,
  CompanyResponsible,
  Goal,
  GoalHistoryItem,
  GoalMonthlyProgress,
  GoalProgressSource,
  GoalTrackingMode,
  Indicator,
  IndicatorDirection,
  MonthlyEntry,
  NavModule,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { DatePickerCalendar } from '../components/ui/DatePickerCalendar';
import { ResponsibleSelect } from '../components/ui/ResponsibleSelect';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { useToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import { getGoalStatusLabel } from '../utils/analyticsEngine';
import { computeKeyResultProgress } from '../utils/okrCascadeEngine';
import {
  MONTHS_PT_FULL,
  MONTHS_PT_SHORT,
  formatCompactBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../utils/brNumber';
import {
  computeGoalPeriodEvolution,
  getTrackingModeLabel,
  inferDefaultTrackingMode,
  type GoalPeriodSummary,
} from '../utils/goalEvolution';

interface GoalsModuleProps {
  companyId: number;
  year: number;
  month: number;
  onChangePeriod: (year: number, month: number) => void;
  onDataChanged?: () => void;
  onNavigate?: (mod: NavModule) => void;
  focusIndicatorId?: number | null;
  onConsumeFocusIndicator?: () => void;
}

const DIRECTION_LABELS: Record<IndicatorDirection, string> = {
  higher_better: 'Quanto maior, melhor',
  lower_better: 'Quanto menor, melhor',
  target_range: 'Faixa ideal',
};

const TRACKING_MODE_OPTIONS: { value: GoalTrackingMode; label: string }[] = [
  { value: 'cumulative', label: 'Soma acumulada mês a mês (ex.: vendas de Mar a Dez)' },
  { value: 'snapshot', label: 'Evolução mensal direta / posição (ex.: margem %, churn)' },
  { value: 'average', label: 'Média acumulada no período' },
];

const EMPTY_GOAL = {
  name: '',
  objectiveId: '' as string,
  indicatorId: '' as string,
  initialValue: 0,
  currentValue: 0 as number | null,
  targetValue: 0,
  rangeMin: null as number | null,
  rangeMax: null as number | null,
  tolerancePercent: 10,
  startDate: new Date().toISOString().slice(0, 10),
  dueDate: `${new Date().getFullYear()}-12-31`,
  trackingMode: 'cumulative' as GoalTrackingMode,
  progressSource: 'metric' as GoalProgressSource,
  ownerName: '',
  responsibleId: null as number | null,
  priority: 'alta' as Goal['priority'],
  direction: 'higher_better' as IndicatorDirection,
  notes: '',
  changeReason: '',
};

export const GoalsModule: React.FC<GoalsModuleProps> = ({
  companyId,
  year,
  month,
  onChangePeriod,
  onDataChanged,
  onNavigate,
  focusIndicatorId = null,
  onConsumeFocusIndicator,
}) => {
  const { notify } = useToast();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [history, setHistory] = useState<GoalHistoryItem[]>([]);
  const [progressEntries, setProgressEntries] = useState<GoalMonthlyProgress[]>([]);
  const [indicatorEntries, setIndicatorEntries] = useState<MonthlyEntry[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [responsibles, setResponsibles] = useState<CompanyResponsible[]>([]);
  const [loading, setLoading] = useState(true);

  const [quickAction, setQuickAction] = useState<{
    open: boolean;
    goalId: number | null;
    objectiveId: number | null;
    title: string;
    who: string;
    responsibleId: number | null;
    dueDate: string;
  }>({
    open: false,
    goalId: null,
    objectiveId: null,
    title: '',
    who: '',
    responsibleId: null,
    dueDate: new Date().toISOString().slice(0, 10),
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_GOAL);

  // Slide-over inspection & monthly evolution drawer
  const [drawerGoalId, setDrawerGoalId] = useState<number | null>(null);
  const [drawerTab, setDrawerTab] = useState<'evolution' | 'history'>('evolution');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingMonthKey, setSavingMonthKey] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [gRes, inds, ents, bsc, acts, resps] = await Promise.all([
        apiFetch<{
          goals: Goal[];
          history: GoalHistoryItem[];
          progress: GoalMonthlyProgress[];
        }>(`/api/companies/${companyId}/goals`),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<MonthlyEntry[]>(`/api/companies/${companyId}/entries?year=${year}`),
        apiFetch<{ objectives: StrategicObjective[] }>(`/api/companies/${companyId}/bsc`),
        apiFetch<ActionPlan[]>(`/api/companies/${companyId}/action-plans`),
        apiFetch<CompanyResponsible[]>(`/api/companies/${companyId}/responsibles`),
      ]);
      setGoals(gRes.goals);
      setHistory(gRes.history);
      setProgressEntries(gRes.progress || []);
      setIndicators(inds);
      setIndicatorEntries(ents);
      setObjectives(bsc.objectives);
      setActions(acts);
      setResponsibles(resps);
    } catch {
      notify('Erro ao carregar metas.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [companyId, year]);

  useEffect(() => {
    if (drawerGoalId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerGoalId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerGoalId]);

  const indById = useMemo(() => new Map(indicators.map((i) => [i.id, i])), [indicators]);
  const objById = useMemo(() => new Map(objectives.map((o) => [o.id, o])), [objectives]);

  // Period-aware evolution summary for every goal as of (year, month)
  const evolutionByGoalId = useMemo(() => {
    const map = new Map<number, GoalPeriodSummary>();
    for (const g of goals) {
      const ind = g.indicatorId ? indById.get(g.indicatorId) : null;
      map.set(
        g.id,
        computeGoalPeriodEvolution(g, progressEntries, indicatorEntries, ind, year, month)
      );
    }
    return map;
  }, [goals, progressEntries, indicatorEntries, indById, year, month]);

  const openGoalDrawer = (goalId: number, initialTab: 'evolution' | 'history' = 'evolution') => {
    setDrawerGoalId(goalId);
    setDrawerTab(initialTab);
    setNoteDrafts({});
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_GOAL,
      startDate: `${year}-${String(month).padStart(2, '0')}-01`,
      dueDate: `${year}-12-31`,
    });
    setModalOpen(true);
  };

  const openEdit = (g: Goal) => {
    setEditingId(g.id);
    setForm({
      name: g.name,
      objectiveId: g.objectiveId ? String(g.objectiveId) : '',
      indicatorId: g.indicatorId ? String(g.indicatorId) : '',
      initialValue: g.initialValue,
      currentValue: g.currentValue,
      targetValue: g.targetValue,
      rangeMin: g.rangeMin,
      rangeMax: g.rangeMax,
      tolerancePercent: g.tolerancePercent,
      startDate: g.startDate,
      dueDate: g.dueDate,
      trackingMode: g.trackingMode || 'snapshot',
      progressSource: g.progressSource || 'metric',
      ownerName: g.ownerName,
      responsibleId: g.responsibleId ?? null,
      priority: g.priority,
      direction: g.direction,
      notes: g.notes,
      changeReason: '',
    });
    setModalOpen(true);
  };

  useEffect(() => {
    if (!focusIndicatorId || loading) return;
    const matchedGoal = goals.find((g) => g.indicatorId === focusIndicatorId);
    if (matchedGoal) {
      openEdit(matchedGoal);
    } else {
      const ind = indicators.find((i) => i.id === focusIndicatorId);
      setEditingId(null);
      setForm({
        ...EMPTY_GOAL,
        name: ind ? `Meta mensal — ${ind.name}` : '',
        indicatorId: String(focusIndicatorId),
        targetValue: ind?.targetValue ?? 0,
        direction: ind?.direction ?? 'higher_better',
        trackingMode: ind ? inferDefaultTrackingMode(ind) : 'snapshot',
        startDate: `${year}-${String(month).padStart(2, '0')}-01`,
        dueDate: `${year}-12-31`,
      });
      setModalOpen(true);
    }
    onConsumeFocusIndicator?.();
  }, [focusIndicatorId, loading, goals, indicators]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const payload = {
      ...form,
      objectiveId: form.objectiveId ? Number(form.objectiveId) : null,
      indicatorId: form.indicatorId ? Number(form.indicatorId) : null,
    };
    try {
      if (editingId) {
        await apiFetch(`/api/companies/${companyId}/goals/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Meta atualizada e histórico preservado.');
      } else {
        await apiFetch(`/api/companies/${companyId}/goals`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Meta criada com sucesso.');
      }
      setModalOpen(false);
      await loadData();
      onDataChanged?.();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar meta.', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${companyId}/goals/${id}`, { method: 'DELETE' });
      if (drawerGoalId === id) setDrawerGoalId(null);
      notify('Meta arquivada.');
      await loadData();
      onDataChanged?.();
    } catch {
      notify('Erro ao arquivar meta.', 'error');
    }
  };

  const handleSaveMonthlyProgress = async (
    goalId: number,
    targetYear: number,
    targetMonth: number,
    value: number | null,
    notes: string
  ) => {
    const key = `${goalId}-${targetYear}-${targetMonth}`;
    setSavingMonthKey(key);
    try {
      const res = await apiFetch<{
        goal: Goal;
        progress: GoalMonthlyProgress[];
        history: GoalHistoryItem[];
      }>(`/api/companies/${companyId}/goals/${goalId}/progress`, {
        method: 'PUT',
        body: JSON.stringify({
          year: targetYear,
          month: targetMonth,
          value,
          notes,
        }),
      });
      setGoals((prev) => prev.map((g) => (g.id === res.goal.id ? res.goal : g)));
      setProgressEntries(res.progress);
      setHistory(res.history);
      notify(`Andamento de ${MONTHS_PT_SHORT[targetMonth - 1]}/${targetYear} atualizado.`);
      onDataChanged?.();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar andamento mensal.', 'error');
    } finally {
      setSavingMonthKey(null);
    }
  };

  const summaryStats = useMemo(() => {
    let achieved = 0;
    let rising = 0;
    let fallingOrAttention = 0;
    for (const g of goals) {
      const ev = evolutionByGoalId.get(g.id);
      if (!ev) continue;
      if (ev.status === 'atingida') achieved++;
      if (ev.movementSentiment === 'positive') rising++;
      if (ev.movementSentiment === 'critical' || ev.status === 'em_atraso') fallingOrAttention++;
    }
    return { total: goals.length, achieved, rising, fallingOrAttention };
  }, [goals, evolutionByGoalId]);

  const chartData = useMemo(
    () =>
      goals.map((g) => {
        const ev = evolutionByGoalId.get(g.id);
        return {
          name: g.name.length > 26 ? `${g.name.slice(0, 26)}…` : g.name,
          progresso: ev ? ev.progressPercent : 0,
          meta: 100,
        };
      }),
    [goals, evolutionByGoalId]
  );

  const selectedFormInd = form.indicatorId ? indById.get(Number(form.indicatorId)) : undefined;
  const activeUnit = selectedFormInd?.unit || 'decimal';

  const drawerGoal = drawerGoalId !== null ? goals.find((g) => g.id === drawerGoalId) || null : null;
  const drawerInd = drawerGoal?.indicatorId ? indById.get(drawerGoal.indicatorId) : undefined;
  const drawerEvolution = drawerGoal ? evolutionByGoalId.get(drawerGoal.id) || null : null;
  const drawerHistory = drawerGoal ? history.filter((h) => h.goalId === drawerGoal.id) : [];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Gestão de metas e evolução mensal
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Registre o andamento mês a mês, acompanhe subidas e quedas no período selecionado (
            {MONTHS_PT_FULL[month - 1]}/{year}) e clique em qualquer meta para ver o histórico
            completo.
            {onNavigate && (
              <span className="ml-2 inline-flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onNavigate('entries')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Lançamentos
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('actions')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Planos 5W2H
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Dashboard
                </button>
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Nova meta</span>
        </button>
      </div>

      {/* Interactive Period Selector Strip (synced with global Topbar period) */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Calendar className="w-4 h-4 text-indigo-500" />
          <span>Período de acompanhamento:</span>
          <span className="font-mono text-indigo-700 dark:text-indigo-300">
            {MONTHS_PT_FULL[month - 1]}/{year}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {MONTHS_PT_SHORT.map((mLabel, idx) => {
            const mNum = idx + 1;
            const active = mNum === month;
            return (
              <button
                key={mLabel}
                type="button"
                onClick={() => onChangePeriod(year, mNum)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mLabel}
              </button>
            );
          })}
        </div>
      </div>

      {!loading && goals.length === 0 ? (
        <EmptyState
          icon={<Target className="w-5 h-5" />}
          title="Nenhuma meta cadastrada"
          description="Vincule metas aos objetivos do Balanced Scorecard ou crie metas com evolução mensal acumulada de Março a Dezembro."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Cadastrar primeira meta
            </button>
          }
        />
      ) : (
        <>
          {/* 4-column Period KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Metas ativas</div>
              <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                {summaryStats.total}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Consolidado até {MONTHS_PT_SHORT[month - 1]}/{year}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Atingidas no período</div>
              <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {summaryStats.achieved}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {summaryStats.total > 0
                  ? `${Math.round((summaryStats.achieved / summaryStats.total) * 100)}% das metas`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Em evolução positiva</div>
              <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                {summaryStats.rising}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Melhoraram frente ao mês anterior
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Queda ou atraso</div>
              <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-rose-600 dark:text-rose-400">
                {summaryStats.fallingOrAttention}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Exigem revisão ou ação corretiva
              </div>
            </div>
          </div>

          {/* Realized vs Target Summary Chart */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Atingimento acumulado até {MONTHS_PT_FULL[month - 1]}/{year} (% Realizado vs 100%
                Meta)
              </h2>
              <span className="text-xs text-slate-400">
                Atualiza automaticamente ao trocar o mês acima
              </span>
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: unknown) => `${val}%`} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="progresso"
                    name={`Atingimento até ${MONTHS_PT_SHORT[month - 1]}/${year} (%)`}
                    fill="#4F46E5"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={48}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Goal Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {goals.map((g) => {
              const ind = g.indicatorId ? indById.get(g.indicatorId) : undefined;
              const obj = g.objectiveId ? objById.get(g.objectiveId) : undefined;
              const ev = evolutionByGoalId.get(g.id)!;
              const unit = ind?.unit || 'decimal';
              const dec = ind?.decimals ?? 2;
              const goalHist = history.filter((h) => h.goalId === g.id);

              const statusColor =
                ev.status === 'atingida'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : ev.status === 'no_prazo'
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : ev.status === 'atencao'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400';

              const momColor =
                ev.movementSentiment === 'positive'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : ev.movementSentiment === 'critical'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-400';

              // Mini 12-month bar height scale
              const valsForScale = ev.points
                .map((p) => p.monthlyValue)
                .filter((v): v is number => v !== null)
                .map((v) => Math.abs(v));
              const maxAbs = Math.max(...valsForScale, 1);

              return (
                <div
                  key={g.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openGoalDrawer(g.id, 'evolution')}
                      className="min-w-0 text-left group/title cursor-pointer"
                    >
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white group-hover/title:text-indigo-600 dark:group-hover/title:text-indigo-400 transition-colors">
                        {g.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                        <span>{getTrackingModeLabel(ev.trackingMode)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.windowLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{g.ownerName || 'Sem responsável'}</span>
                      </div>
                    </button>
                    <span className={`text-xs font-bold shrink-0 ${statusColor}`}>
                      {getGoalStatusLabel(ev.status)}
                    </span>
                  </div>

                  {/* Period Metrics Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-slate-50/80 dark:bg-slate-950/70 rounded-lg p-3 border border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-[11px] text-slate-400">Inicial</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 mt-0.5 truncate">
                        {formatIndicatorValue(g.initialValue, unit, dec)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">
                        Em {MONTHS_PT_SHORT[month - 1]}
                      </div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                        {formatIndicatorValue(ev.monthlyValue, unit, dec)}
                      </div>
                      {ev.momDelta !== null && (
                        <div className={`text-[10.5px] font-mono inline-flex items-center gap-0.5 ${momColor}`}>
                          {ev.movement === 'up' ? (
                            <ArrowUpRight className="w-3 h-3" />
                          ) : ev.movement === 'down' ? (
                            <ArrowDownRight className="w-3 h-3" />
                          ) : (
                            <Minus className="w-2.5 h-2.5" />
                          )}
                          <span>
                            {ev.momPercent !== null
                              ? `${ev.momDelta > 0 ? '+' : ''}${formatPercentBR(ev.momPercent, 1)}`
                              : formatIndicatorValue(ev.momDelta, unit, dec)}
                          </span>
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">
                        {ev.trackingMode === 'cumulative'
                          ? `Soma até ${MONTHS_PT_SHORT[month - 1]}`
                          : ev.trackingMode === 'average'
                            ? `Média até ${MONTHS_PT_SHORT[month - 1]}`
                            : `Posição ${MONTHS_PT_SHORT[month - 1]}`}
                      </div>
                      <div className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 mt-0.5 truncate">
                        {formatIndicatorValue(ev.periodValue, unit, dec)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">
                        {g.direction === 'target_range' ? 'Faixa ideal' : 'Meta final'}
                      </div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                        {g.direction === 'target_range' && g.rangeMin !== null && g.rangeMax !== null
                          ? `${formatIndicatorValue(g.rangeMin, unit, dec)} – ${formatIndicatorValue(g.rangeMax, unit, dec)}`
                          : formatIndicatorValue(g.targetValue, unit, dec)}
                      </div>
                    </div>
                  </div>

                  {/* Mini 12-month visual evolution spark-bars */}
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                      <span>
                        Evolução {year} ({ev.filledMonthsInWindow}/{ev.totalMonthsInWindow} meses
                        lançados)
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {ev.progressPercent}% atingido
                      </span>
                    </div>

                    <div className="grid grid-cols-12 gap-1 items-end h-10 px-1 py-1 rounded-lg bg-slate-50/60 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800/80">
                      {ev.points.map((pt) => {
                        const heightPct =
                          pt.monthlyValue !== null
                            ? Math.max(18, Math.round((Math.abs(pt.monthlyValue) / maxAbs) * 100))
                            : 10;
                        const barColor =
                          pt.monthlyValue === null
                            ? pt.inWindow
                              ? 'bg-slate-200 dark:bg-slate-800'
                              : 'bg-slate-100 dark:bg-slate-900'
                            : pt.movementSentiment === 'positive'
                              ? 'bg-emerald-500'
                              : pt.movementSentiment === 'critical'
                                ? 'bg-rose-500'
                                : 'bg-indigo-500';
                        return (
                          <button
                            key={pt.month}
                            type="button"
                            onClick={() => {
                              onChangePeriod(year, pt.month);
                              openGoalDrawer(g.id, 'evolution');
                            }}
                            title={`${pt.label}: ${formatIndicatorValue(pt.monthlyValue, unit, dec)}${
                              pt.notes ? ` — ${pt.notes}` : ''
                            }`}
                            className={`h-full flex flex-col justify-end items-center group/bar cursor-pointer rounded-xs ${
                              pt.isSelectedMonth
                                ? 'ring-1 ring-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                                : ''
                            }`}
                          >
                            <span
                              className={`w-full rounded-t-[2px] transition-opacity group-hover/bar:opacity-80 ${barColor}`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-12 gap-1 px-1 mt-0.5 text-center font-mono text-[9px] text-slate-400">
                      {MONTHS_PT_SHORT.map((mLabel, idx) => (
                        <span
                          key={mLabel}
                          className={
                            idx + 1 === month
                              ? 'font-bold text-indigo-600 dark:text-indigo-400'
                              : ''
                          }
                        >
                          {mLabel.slice(0, 1)}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Progress bar & Linked Activities */}
                  {(() => {
                    const krSummary = computeKeyResultProgress(g, actions);
                    const displayPct =
                      g.progressSource === 'activities'
                        ? krSummary.progressPercent
                        : ev.progressPercent;
                    return (
                      <div className="space-y-2.5">
                        <div>
                          <div className="flex justify-between text-[11px] mb-1 text-slate-500">
                            <span className="truncate">
                              {obj ? `Objetivo: ${obj.name}` : DIRECTION_LABELS[g.direction]}
                            </span>
                            <span className="font-mono font-semibold">{displayPct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                ev.status === 'atingida' || displayPct >= 100
                                  ? 'bg-emerald-500'
                                  : ev.status === 'em_atraso'
                                    ? 'bg-rose-500'
                                    : ev.status === 'atencao'
                                      ? 'bg-amber-500'
                                      : 'bg-indigo-600'
                              }`}
                              style={{ width: `${displayPct}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {krSummary.activitiesTotal > 0 ? (
                              <>
                                Atividades:{' '}
                                <strong className="text-slate-800 dark:text-slate-200">
                                  {krSummary.activitiesDone}/{krSummary.activitiesTotal} concluídas
                                </strong>{' '}
                                ({krSummary.activitiesAvgPercent}%)
                              </>
                            ) : (
                              'Nenhuma atividade 5W2H vinculada'
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setQuickAction({
                                open: true,
                                goalId: g.id,
                                objectiveId: g.objectiveId,
                                title: '',
                                who: '',
                                responsibleId: null,
                                dueDate: new Date().toISOString().slice(0, 10),
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <Plus className="w-3 h-3" /> Nova atividade
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Action Footer */}
                  <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openGoalDrawer(g.id, 'evolution')}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>Lançar evolução</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openGoalDrawer(g.id, 'history')}
                        className="px-2 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Histórico ({goalHist.length})</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEdit(g)}
                        aria-label={`Editar meta ${g.name}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(g.id)}
                        aria-label={`Arquivar meta ${g.name}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Slide-Over Drawer: Evolução Mensal & Histórico Completo da Meta */}
      {drawerGoal && drawerEvolution && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/45"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDrawerGoalId(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Evolução e histórico — ${drawerGoal.name}`}
            className="w-full max-w-3xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
                  {drawerGoal.name}
                </h2>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>{getTrackingModeLabel(drawerEvolution.trackingMode)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{DIRECTION_LABELS[drawerGoal.direction]}</span>
                  <span aria-hidden="true">·</span>
                  <span>Vigência {drawerEvolution.windowLabel}</span>
                  {drawerInd && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Indicador: {drawerInd.name}</span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerGoalId(null)}
                aria-label="Fechar painel da meta"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Period KPI summary */}
              {(() => {
                const unit = drawerInd?.unit || 'decimal';
                const dec = drawerInd?.decimals ?? 2;
                return (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] text-slate-500">Linha de base</div>
                        <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-700 dark:text-slate-200">
                          {formatIndicatorValue(drawerGoal.initialValue, unit, dec)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] text-slate-500">
                          {drawerEvolution.trackingMode === 'cumulative'
                            ? `Acumulado até ${MONTHS_PT_SHORT[month - 1]}`
                            : drawerEvolution.trackingMode === 'average'
                              ? `Média até ${MONTHS_PT_SHORT[month - 1]}`
                              : `Posição ${MONTHS_PT_SHORT[month - 1]}`}
                        </div>
                        <div className="mt-1 font-mono tabular-nums text-sm font-bold text-indigo-700 dark:text-indigo-300">
                          {formatIndicatorValue(drawerEvolution.periodValue, unit, dec)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] text-slate-500">Meta final</div>
                        <div className="mt-1 font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                          {formatIndicatorValue(drawerGoal.targetValue, unit, dec)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
                        <div className="text-[11px] text-slate-500">
                          Atingimento ({MONTHS_PT_SHORT[month - 1]})
                        </div>
                        <div className="mt-1 font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {drawerEvolution.progressPercent}% ·{' '}
                          {getGoalStatusLabel(drawerEvolution.status)}
                        </div>
                      </div>
                    </div>

                    {/* Visual Evolution Chart */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <h3 className="font-display text-xs font-bold text-slate-800 dark:text-slate-200">
                          Curva de evolução mensal ({year}) — Realizado vs Trajetória da Meta
                        </h3>
                        <span className="text-[11px] text-slate-400">
                          {drawerEvolution.trackingMode === 'cumulative'
                            ? 'Barras = lançamento mensal · Linha = acumulado'
                            : 'Linha = evolução mensal · Tracejada = alvo'}
                        </span>
                      </div>
                      <div className="h-48">
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={drawerEvolution.points}
                            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                            <XAxis dataKey="shortLabel" tick={{ fontSize: 11 }} />
                            <YAxis
                              tick={{ fontSize: 10 }}
                              width={68}
                              tickFormatter={(v) => formatCompactBR(Number(v), unit)}
                            />
                            <Tooltip
                              formatter={(val, name) => [
                                formatIndicatorValue(typeof val === 'number' ? val : null, unit, dec),
                                String(name ?? ''),
                              ]}
                            />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar
                              dataKey="monthlyValue"
                              name="Lançamento do mês"
                              fill="#A5B4FC"
                              radius={[4, 4, 0, 0]}
                              maxBarSize={24}
                              isAnimationActive={false}
                            />
                            <Line
                              type="monotone"
                              dataKey="periodValue"
                              name={
                                drawerEvolution.trackingMode === 'cumulative'
                                  ? 'Acumulado no período'
                                  : drawerEvolution.trackingMode === 'average'
                                    ? 'Média acumulada'
                                    : 'Evolução realizada'
                              }
                              stroke="#4F46E5"
                              strokeWidth={2.5}
                              dot={{ r: 3.5, fill: '#4F46E5' }}
                              connectNulls={false}
                              isAnimationActive={false}
                            />
                            <Line
                              type="monotone"
                              dataKey="expectedTarget"
                              name="Trajetória planejada"
                              stroke="#10B981"
                              strokeWidth={1.8}
                              strokeDasharray="5 4"
                              dot={false}
                              isAnimationActive={false}
                            />
                            <ReferenceLine
                              y={drawerGoal.targetValue}
                              stroke="#059669"
                              strokeDasharray="3 3"
                              strokeOpacity={0.6}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* Drawer Tabs */}
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit">
                      <button
                        type="button"
                        onClick={() => setDrawerTab('evolution')}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          drawerTab === 'evolution'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <LineChart className="w-3.5 h-3.5" />
                        <span>
                          Andamento mês a mês ({drawerEvolution.filledMonthsInWindow}/
                          {drawerEvolution.totalMonthsInWindow})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerTab('history')}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          drawerTab === 'history'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Histórico completo ({drawerHistory.length})</span>
                      </button>
                    </div>

                    {drawerTab === 'evolution' ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                              <th className="py-2.5 px-3 font-semibold">Mês</th>
                              <th className="py-2.5 px-3 text-right font-semibold min-w-[135px]">
                                Valor no mês
                              </th>
                              <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                                Subiu / Caiu
                              </th>
                              <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                                {drawerEvolution.trackingMode === 'cumulative'
                                  ? 'Acumulado'
                                  : drawerEvolution.trackingMode === 'average'
                                    ? 'Média'
                                    : 'Posição'}
                              </th>
                              <th className="py-2.5 px-3 text-right font-semibold">%</th>
                              <th className="py-2.5 px-3 font-semibold min-w-[180px]">
                                Observação do andamento
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {drawerEvolution.points.map((pt) => {
                              const draftKey = `${drawerGoal.id}-${pt.year}-${pt.month}`;
                              const noteValue =
                                draftKey in noteDrafts ? noteDrafts[draftKey] : pt.notes;
                              const noteDirty =
                                draftKey in noteDrafts && noteDrafts[draftKey] !== pt.notes;
                              const isSavingRow = savingMonthKey === draftKey;

                              const momClass =
                                pt.movementSentiment === 'positive'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : pt.movementSentiment === 'critical'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-400';

                              return (
                                <tr
                                  key={pt.key}
                                  className={`${
                                    pt.isSelectedMonth
                                      ? 'bg-indigo-50/55 dark:bg-indigo-950/30'
                                      : pt.inWindow
                                        ? 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                                        : 'bg-slate-50/40 dark:bg-slate-950/30 opacity-70'
                                  }`}
                                >
                                  <td className="py-2 px-3 whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => onChangePeriod(pt.year, pt.month)}
                                      className="font-mono font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                                      title="Selecionar este mês como período ativo"
                                    >
                                      {pt.label}
                                    </button>
                                    {!pt.inWindow && (
                                      <div className="text-[10px] text-slate-400">Fora da vigência</div>
                                    )}
                                  </td>

                                  <td className="py-1.5 px-2">
                                    <BrNumericInput
                                      variant="cell"
                                      unit={unit}
                                      decimals={dec}
                                      value={pt.monthlyValue}
                                      placeholder="Lançar..."
                                      ariaLabel={`Valor ${pt.label} da meta ${drawerGoal.name}`}
                                      onConfirm={(nextVal) =>
                                        handleSaveMonthlyProgress(
                                          drawerGoal.id,
                                          pt.year,
                                          pt.month,
                                          nextVal,
                                          noteValue
                                        )
                                      }
                                    />
                                  </td>

                                  <td className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${momClass}`}>
                                    {pt.momDelta !== null ? (
                                      <span className="inline-flex items-center justify-end gap-0.5 font-semibold">
                                        {pt.movement === 'up' ? (
                                          <ArrowUpRight className="w-3.5 h-3.5" />
                                        ) : pt.movement === 'down' ? (
                                          <ArrowDownRight className="w-3.5 h-3.5" />
                                        ) : (
                                          <Minus className="w-3 h-3" />
                                        )}
                                        <span>
                                          {pt.momPercent !== null
                                            ? `${pt.momDelta > 0 ? '+' : ''}${formatPercentBR(pt.momPercent, 1)}`
                                            : formatIndicatorValue(pt.momDelta, unit, dec)}
                                        </span>
                                      </span>
                                    ) : (
                                      '—'
                                    )}
                                  </td>

                                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-indigo-900 dark:text-indigo-300 whitespace-nowrap">
                                    {formatIndicatorValue(pt.periodValue, unit, dec)}
                                  </td>

                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                    {pt.periodValue !== null ? `${pt.progressPercent}%` : '—'}
                                  </td>

                                  <td className="py-1.5 px-2">
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        value={noteValue}
                                        onChange={(e) =>
                                          setNoteDrafts((d) => ({
                                            ...d,
                                            [draftKey]: e.target.value,
                                          }))
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' && noteDirty) {
                                            e.preventDefault();
                                            void handleSaveMonthlyProgress(
                                              drawerGoal.id,
                                              pt.year,
                                              pt.month,
                                              pt.monthlyValue,
                                              noteValue
                                            );
                                          }
                                        }}
                                        placeholder="Motivo de alta ou queda..."
                                        aria-label={`Observação ${pt.label}`}
                                        className="w-full h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                      />
                                      {noteDirty && (
                                        <button
                                          type="button"
                                          disabled={isSavingRow}
                                          onClick={() =>
                                            void handleSaveMonthlyProgress(
                                              drawerGoal.id,
                                              pt.year,
                                              pt.month,
                                              pt.monthlyValue,
                                              noteValue
                                            )
                                          }
                                          title="Salvar observação"
                                          aria-label={`Salvar observação ${pt.label}`}
                                          className="p-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 cursor-pointer"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : drawerHistory.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500">
                        Nenhuma alteração histórica registrada ainda para esta meta. Lance um
                        andamento mensal na aba ao lado para iniciar o histórico.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {drawerHistory.map((h) => {
                          const targetChanged = h.previousTarget !== h.newTarget;
                          const valueChanged = h.previousCurrent !== h.newCurrent;
                          return (
                            <div
                              key={h.id}
                              className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {h.reason || 'Atualização registrada'}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                  {h.createdAt}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {valueChanged && (
                                  <span>
                                    Valor:{' '}
                                    <span className="text-slate-400">
                                      {formatIndicatorValue(h.previousCurrent, unit, dec)}
                                    </span>{' '}
                                    →{' '}
                                    <span className="font-bold text-indigo-700 dark:text-indigo-300">
                                      {formatIndicatorValue(h.newCurrent, unit, dec)}
                                    </span>
                                  </span>
                                )}
                                {targetChanged && (
                                  <span>
                                    Meta:{' '}
                                    <span className="text-slate-400">
                                      {formatIndicatorValue(h.previousTarget, unit, dec)}
                                    </span>{' '}
                                    →{' '}
                                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                      {formatIndicatorValue(h.newTarget, unit, dec)}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Goal Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Editar meta (histórico preservado)' : 'Nova meta gerencial'}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="goal-form"
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar meta
            </button>
          </>
        }
      >
        <form id="goal-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Nome da meta *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Atingir R$ 500.000 em novos contratos entre Março e Dezembro"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Indicador relacionado (opcional)"
              placeholder="Selecionar indicador..."
              value={form.indicatorId}
              onChange={(v) => {
                const ind = indById.get(Number(v));
                setForm((f) => ({
                  ...f,
                  indicatorId: v,
                  direction: ind?.direction || f.direction,
                  trackingMode: ind ? inferDefaultTrackingMode(ind) : f.trackingMode,
                }));
              }}
              options={indicators.map((i) => ({
                value: String(i.id),
                label: i.name,
                group: i.category,
              }))}
            />

            <SearchableSelect
              label="Objetivo estratégico vinculado"
              placeholder="Selecionar objetivo..."
              value={form.objectiveId}
              onChange={(v) => setForm({ ...form, objectiveId: v })}
              options={objectives.map((o) => ({ value: String(o.id), label: o.name }))}
            />

            <div className="md:col-span-2">
              <SearchableSelect
                label="Fonte de cálculo do Key Result (OKR)"
                clearable={false}
                value={form.progressSource}
                onChange={(v) =>
                  setForm({ ...form, progressSource: v as GoalProgressSource })
                }
                options={[
                  {
                    value: 'metric',
                    label: 'Meta numérica / indicador vinculado (valor inicial → alvo)',
                  },
                  {
                    value: 'activities',
                    label: 'Automático pela execução das atividades (Planos de Ação 5W2H)',
                  },
                ]}
              />
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                label="Como acompanhar a evolução mensal desta meta"
                clearable={false}
                value={form.trackingMode}
                onChange={(v) => setForm({ ...form, trackingMode: v as GoalTrackingMode })}
                options={TRACKING_MODE_OPTIONS}
              />
            </div>

            <SearchableSelect
              label="Direção de desempenho"
              clearable={false}
              value={form.direction}
              onChange={(v) => setForm({ ...form, direction: v as IndicatorDirection })}
              options={[
                { value: 'higher_better', label: 'Quanto maior, melhor' },
                { value: 'lower_better', label: 'Quanto menor, melhor' },
                { value: 'target_range', label: 'Permanecer dentro de uma faixa ideal' },
              ]}
            />

            <ResponsibleSelect
              companyId={companyId}
              responsibleId={form.responsibleId}
              ownerName={form.ownerName}
              responsibles={responsibles}
              onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
              onChange={({ responsibleId, ownerName }) =>
                setForm({ ...form, responsibleId, ownerName })
              }
            />

            <BrNumericInput
              label="Valor inicial (linha de base)"
              unit={activeUnit}
              value={form.initialValue}
              onConfirm={(v) => setForm((f) => ({ ...f, initialValue: v ?? 0 }))}
            />

            {form.direction === 'target_range' ? (
              <>
                <BrNumericInput
                  label="Faixa ideal — mínimo"
                  unit={activeUnit}
                  value={form.rangeMin}
                  onConfirm={(v) => setForm((f) => ({ ...f, rangeMin: v }))}
                />
                <BrNumericInput
                  label="Faixa ideal — máximo"
                  unit={activeUnit}
                  value={form.rangeMax}
                  onConfirm={(v) => setForm((f) => ({ ...f, rangeMax: v }))}
                />
              </>
            ) : (
              <BrNumericInput
                label="Valor desejado (meta final)"
                unit={activeUnit}
                value={form.targetValue}
                onConfirm={(v) => setForm((f) => ({ ...f, targetValue: v ?? 0 }))}
              />
            )}

            <DatePickerCalendar
              label="Data de início da meta"
              value={form.startDate}
              onChange={(val) => setForm({ ...form, startDate: val })}
              placeholder="Selecionar início..."
            />

            <DatePickerCalendar
              label="Prazo final (vencimento)"
              value={form.dueDate}
              onChange={(val) => setForm({ ...form, dueDate: val })}
              placeholder="Selecionar prazo..."
            />

            {editingId && (
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Motivo da revisão (registrado no histórico da meta)
                </label>
                <input
                  type="text"
                  value={form.changeReason}
                  onChange={(e) => setForm({ ...form, changeReason: e.target.value })}
                  placeholder="Ex.: Repactuação trimestral aprovada em comitê"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* Quick Create Activity for KR */}
      <Modal
        open={quickAction.open}
        onClose={() => setQuickAction((p) => ({ ...p, open: false }))}
        title="Nova Atividade (5W2H) para este Key Result"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickAction((p) => ({ ...p, open: false }))}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="kr-quick-action-form"
              className="px-5 py-2 rounded-lg bg-sky-600 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar atividade
            </button>
          </>
        }
      >
        <form
          id="kr-quick-action-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quickAction.title.trim() || !quickAction.goalId) return;
            try {
              await apiFetch(`/api/companies/${companyId}/action-plans`, {
                method: 'POST',
                body: JSON.stringify({
                  title: quickAction.title.trim(),
                  what: quickAction.title.trim(),
                  goalId: quickAction.goalId,
                  objectiveId: quickAction.objectiveId,
                  who: quickAction.who,
                  responsibleId: quickAction.responsibleId,
                  dueDate: quickAction.dueDate,
                  whenDate: quickAction.dueDate,
                  priority: 'alta',
                  status: 'todo',
                }),
              });
              notify('Atividade criada e vinculada ao Key Result!');
              setQuickAction((p) => ({ ...p, open: false }));
              await loadData();
              onDataChanged?.();
            } catch (err) {
              notify(err instanceof Error ? err.message : 'Erro ao criar atividade.', 'error');
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Título da atividade *
            </label>
            <input
              type="text"
              required
              value={quickAction.title}
              onChange={(e) => setQuickAction((p) => ({ ...p, title: e.target.value }))}
              placeholder="Ex.: Implantar rotina semanal de cobrança"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ResponsibleSelect
              companyId={companyId}
              responsibleId={quickAction.responsibleId}
              ownerName={quickAction.who}
              responsibles={responsibles}
              onResponsibleCreated={(r) => setResponsibles((prev) => [...prev, r])}
              onChange={({ responsibleId, ownerName }) =>
                setQuickAction((p) => ({ ...p, responsibleId, who: ownerName }))
              }
            />
            <DatePickerCalendar
              label="Prazo da atividade"
              value={quickAction.dueDate}
              onChange={(val) => setQuickAction((p) => ({ ...p, dueDate: val }))}
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
