import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Copy,
  Edit3,
  Eye,
  FileSpreadsheet,
  GripVertical,
  LayoutDashboard,
  Maximize2,
  Plus,
  Save,
  ScanSearch,
  Share2,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  Company,
  DashboardConfig,
  DashboardWidget,
  Goal,
  Indicator,
  MonthlyEntry,
  NavModule,
  WidgetType,
} from '../types';
import { apiFetch } from '../services/api';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { EmptyState, SkeletonBlock } from '../components/ui/EmptyState';
import { CompanyJourneyBar } from '../components/ui/CompanyJourneyBar';
import {
  GoalsComparisonWidgetChart,
  GoalsPerformanceCharts,
  RealizedVsTargetWidgetChart,
} from '../components/dashboard/GoalsPerformanceCharts';
import {
  MONTHS_PT_FULL,
  MONTHS_PT_SHORT,
  formatCompactBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../utils/brNumber';
import { FEATURES } from '../config/features';
import { resolveUnifiedIndicatorTarget } from '../utils/goalTargetResolver';
import { computeIndicatorAnalytics } from '../utils/analyticsEngine';
import { ClientDashboardBuilder } from '../components/dashboard/ClientDashboardBuilder';

interface CompanyDashboardModuleProps {
  companyId: number;
  companies: Company[];
  year: number;
  month: number;
  refreshTick: number;
  onNavigate?: (mod: NavModule) => void;
  initialTab?: 'executive' | 'goals' | 'client_portal' | null;
  onConsumeInitialTab?: () => void;
}

const WIDGET_TYPES: { value: WidgetType; label: string; group: string }[] = [
  { value: 'kpi_card', label: 'Card de Indicador (KPI)', group: 'Resumo' },
  { value: 'progress_bar', label: 'Barra de Progresso', group: 'Resumo' },
  { value: 'gauge', label: 'Medidor de Desempenho (Gauge)', group: 'Resumo' },
  { value: 'line_chart', label: 'Gráfico de Linha', group: 'Séries Temporais' },
  { value: 'area_chart', label: 'Gráfico de Área', group: 'Séries Temporais' },
  { value: 'column_chart', label: 'Gráfico de Colunas', group: 'Séries Temporais' },
  { value: 'bar_chart', label: 'Gráfico de Barras Horizontais', group: 'Comparativos' },
  { value: 'donut_chart', label: 'Gráfico de Rosca', group: 'Composição' },
  { value: 'comparative_chart', label: 'Gráfico Comparativo (Ano Atual vs Anterior)', group: 'Comparativos' },
  { value: 'evolution_chart', label: 'Gráfico de Evolução (c/ Média Móvel 3M)', group: 'Séries Temporais' },
  { value: 'realized_vs_target', label: 'Realizado vs Meta (c/ Tendência Histórica)', group: 'Metas' },
  { value: 'goals_comparison', label: 'Comparativo de Metas vs Realizado (%)', group: 'Metas' },
  { value: 'financial_composition', label: 'Composição Financeira', group: 'Composição' },
  { value: 'dynamic_table', label: 'Tabela Dinâmica Comparativa', group: 'Análise Detalhada' },
  { value: 'heatmap', label: 'Mapa de Calor Anual', group: 'Análise Detalhada' },
];

const CHART_COLORS = ['#E5C158', '#34D399', '#B6881D', '#A1A1AA', '#F59E0B', '#F87171'];

const COL_SPAN_CLASS: Record<DashboardWidget['colSpan'], string> = {
  3: 'lg:col-span-3',
  4: 'lg:col-span-4',
  6: 'lg:col-span-6',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};

export const CompanyDashboardModule: React.FC<CompanyDashboardModuleProps> = ({
  companyId,
  companies,
  year,
  month,
  refreshTick,
  onNavigate,
  initialTab,
  onConsumeInitialTab,
}) => {
  const { notify } = useToast();
  const [dashboards, setDashboards] = useState<DashboardConfig[]>([]);
  const [activeDashId, setActiveDashId] = useState<number | null>(null);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [dashView, setDashView] = useState<'executive' | 'goals' | 'client' | 'custom'>(() =>
    initialTab === 'client_portal' ? 'client' : initialTab === 'goals' ? 'goals' : 'executive'
  );
  const [execChartIndId, setExecChartIndId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!initialTab) return;
    setDashView(
      initialTab === 'client_portal' ? 'client' : initialTab === 'goals' ? 'goals' : 'executive'
    );
    onConsumeInitialTab?.();
  }, [initialTab, onConsumeInitialTab]);

  const [editMode, setEditMode] = useState(false);
  const [draftWidgets, setDraftWidgets] = useState<DashboardWidget[]>([]);
  const [dragWidgetId, setDragWidgetId] = useState<string | null>(null);
  const [savingLayout, setSavingLayout] = useState(false);

  // Add / edit widget modal
  const [widgetModalOpen, setWidgetModalOpen] = useState(false);
  const [editingWidget, setEditingWidget] = useState<DashboardWidget | null>(null);

  // New dashboard modal
  const [newDashOpen, setNewDashOpen] = useState(false);
  const [newDashName, setNewDashName] = useState('');
  const [newDashDept, setNewDashDept] = useState('Diretoria');

  // Clone dashboard to another company modal
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneTargetId, setCloneTargetId] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [dashes, inds, ents, goalsRes] = await Promise.all([
        apiFetch<DashboardConfig[]>(`/api/companies/${companyId}/dashboards`),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<MonthlyEntry[]>(
          `/api/companies/${companyId}/entries?year=${year}&includePrevYear=1`
        ),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${companyId}/goals`),
      ]);
      setDashboards(dashes);
      setIndicators(inds);
      setEntries(ents);
      setGoals(goalsRes.goals || []);
      const selected = dashes.find((d) => d.id === activeDashId) || dashes[0] || null;
      setActiveDashId(selected?.id ?? null);
      setDraftWidgets(selected?.widgets || []);
      setEditMode(false);
    } catch {
      notify('Erro ao carregar dashboard empresarial.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [companyId, year, refreshTick]);

  const activeDash = dashboards.find((d) => d.id === activeDashId) || null;

  useEffect(() => {
    if (activeDash) {
      setDraftWidgets(activeDash.widgets || []);
    }
  }, [activeDashId]);

  const indicatorById = useMemo(
    () => new Map(indicators.map((i) => [i.id, i])),
    [indicators]
  );

  const analyticsById = useMemo(() => {
    const map = new Map<number, ReturnType<typeof computeIndicatorAnalytics>>();
    for (const ind of indicators) {
      const unified = resolveUnifiedIndicatorTarget(ind, goals, year, month);
      map.set(
        ind.id,
        computeIndicatorAnalytics(ind, entries, indicators, year, month, unified.value)
      );
    }
    return map;
  }, [indicators, entries, goals, year, month]);

  // Curate top 4 headline executive KPIs for the Single-Screen Command View
  const executiveHeroIndicators = useMemo(() => {
    if (indicators.length === 0) return [];
    const pick = (patterns: RegExp[], used: Set<number>): Indicator | undefined =>
      indicators.find(
        (ind) =>
          !used.has(ind.id) &&
          patterns.some((rx) => rx.test(`${ind.code} ${ind.name}`))
      );

    const used = new Set<number>();
    const chosen: Indicator[] = [];
    const slots: RegExp[][] = [
      [/faturamento|receita_bruta|receita total|receita/i],
      [/margem_contribuicao|margem de contrib|margem_bruta|margem bruta/i],
      [/lucro_liquido|lucro líquido|ebitda|resultado líquido/i],
      [/ponto_equilibrio|ponto de equil|caixa|ncg|giro|margem_liquida/i],
    ];
    for (const pats of slots) {
      const match = pick(pats, used);
      if (match) {
        used.add(match.id);
        chosen.push(match);
      }
    }
    for (const ind of indicators) {
      if (chosen.length >= 4) break;
      if (!used.has(ind.id)) {
        used.add(ind.id);
        chosen.push(ind);
      }
    }
    return chosen;
  }, [indicators]);

  const activeExecChartInd = useMemo(() => {
    if (execChartIndId && indicatorById.has(execChartIndId)) {
      return indicatorById.get(execChartIndId)!;
    }
    return executiveHeroIndicators[0] ?? indicators[0] ?? null;
  }, [execChartIndId, indicatorById, executiveHeroIndicators, indicators]);

  const execChartSeries = useMemo(() => {
    if (!activeExecChartInd) return [];
    return MONTHS_PT_SHORT.map((mLabel, idx) => {
      const mNum = idx + 1;
      const found = entries.find(
        (e) => e.indicatorId === activeExecChartInd.id && e.year === year && e.month === mNum
      );
      const unified = resolveUnifiedIndicatorTarget(activeExecChartInd, goals, year, mNum);
      return {
        label: mLabel,
        realizado: found?.value ?? null,
        meta: unified.value,
      };
    });
  }, [activeExecChartInd, entries, goals, year]);

  const getMonthSeries = (indIds: number[], mode: DashboardWidget['periodMode']) => {
    const months =
      mode === 'last_6m'
        ? Array.from({ length: 6 }, (_, i) => {
            let m = month - 5 + i;
            let y = year;
            while (m <= 0) {
              m += 12;
              y -= 1;
            }
            return { y, m };
          })
        : Array.from({ length: 12 }, (_, i) => ({ y: year, m: i + 1 }));

    return months.map(({ y, m }) => {
      const point: Record<string, string | number | null> = {
        label: `${MONTHS_PT_SHORT[m - 1]}/${String(y).slice(-2)}`,
      };
      for (const id of indIds) {
        const ind = indicatorById.get(id);
        if (!ind) continue;
        const curr = entries.find((e) => e.indicatorId === id && e.year === y && e.month === m);
        const prev = entries.find((e) => e.indicatorId === id && e.year === y - 1 && e.month === m);
        point[`v_${id}`] = curr?.value ?? null;
        point[`prev_${id}`] = prev?.value ?? null;
      }
      // Compute 3-month moving average for primary indicator
      if (indIds[0]) {
        const vals: number[] = [];
        for (let k = 0; k < 3; k++) {
          let mm = m - k;
          let yy = y;
          while (mm <= 0) {
            mm += 12;
            yy -= 1;
          }
          const f = entries.find(
            (e) => e.indicatorId === indIds[0] && e.year === yy && e.month === mm
          );
          if (f && f.value !== null) vals.push(f.value);
        }
        point.ma3 = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      }
      return point;
    });
  };

  const handleSaveLayout = async () => {
    if (!activeDash) return;
    setSavingLayout(true);
    try {
      const updated = await apiFetch<DashboardConfig>(
        `/api/companies/${companyId}/dashboards/${activeDash.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ widgets: draftWidgets }),
        }
      );
      setDashboards((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setEditMode(false);
      notify('Layout do dashboard salvo com sucesso.');
    } catch {
      notify('Erro ao salvar layout.', 'error');
    } finally {
      setSavingLayout(false);
    }
  };

  const handleCreateDashboard = async () => {
    if (newDashName.trim().length < 2) {
      notify('Informe o nome do dashboard.', 'error');
      return;
    }
    try {
      const created = await apiFetch<DashboardConfig>(`/api/companies/${companyId}/dashboards`, {
        method: 'POST',
        body: JSON.stringify({
          name: newDashName.trim(),
          department: newDashDept.trim() || 'Executivo',
          widgets: [],
        }),
      });
      setDashboards((prev) => [...prev, created]);
      setActiveDashId(created.id);
      setDraftWidgets([]);
      setNewDashOpen(false);
      setNewDashName('');
      setEditMode(true);
      notify(`Dashboard "${created.name}" criado.`);
    } catch {
      notify('Erro ao criar dashboard.', 'error');
    }
  };

  const handleCloneDashboard = async () => {
    if (!activeDash || !cloneTargetId) return;
    try {
      await apiFetch(`/api/companies/${companyId}/dashboards/${activeDash.id}/clone`, {
        method: 'POST',
        body: JSON.stringify({ targetCompanyId: Number(cloneTargetId) }),
      });
      setCloneOpen(false);
      setCloneTargetId('');
      notify('Modelo de dashboard replicado (estrutura copiada sem resultados financeiros).');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao duplicar modelo.', 'error');
    }
  };

  const openAddWidget = () => {
    const defaultInd = indicators[0]?.id;
    setEditingWidget({
      id: `w-${Date.now()}`,
      type: 'kpi_card',
      title: defaultInd ? indicatorById.get(defaultInd)?.name || 'Novo Componente' : 'Novo Componente',
      color: '#6366F1',
      colSpan: 4,
      rowHeight: 'md',
      indicatorIds: defaultInd ? [defaultInd] : [],
      periodMode: 'full_year',
      showTarget: true,
      order: draftWidgets.length,
    });
    setWidgetModalOpen(true);
  };

  const saveWidgetConfig = () => {
    if (!editingWidget) return;
    setDraftWidgets((prev) => {
      const exists = prev.some((w) => w.id === editingWidget.id);
      if (exists) {
        return prev.map((w) => (w.id === editingWidget.id ? editingWidget : w));
      }
      return [...prev, editingWidget];
    });
    setWidgetModalOpen(false);
  };

  const duplicateWidget = (w: DashboardWidget) => {
    const copy: DashboardWidget = {
      ...w,
      id: `w-${Date.now()}-${Math.floor(Math.random() * 99)}`,
      title: `${w.title} (Cópia)`,
      order: draftWidgets.length,
    };
    setDraftWidgets((prev) => [...prev, copy]);
  };

  const cycleWidth = (id: string) => {
    const widths: DashboardWidget['colSpan'][] = [3, 4, 6, 8, 12];
    setDraftWidgets((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const next = widths[(widths.indexOf(w.colSpan) + 1) % widths.length];
        return { ...w, colSpan: next };
      })
    );
  };

  const handleDropWidget = (targetId: string) => {
    if (!dragWidgetId || dragWidgetId === targetId) return;
    setDraftWidgets((prev) => {
      const list = [...prev];
      const fromIdx = list.findIndex((w) => w.id === dragWidgetId);
      const toIdx = list.findIndex((w) => w.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      return list.map((w, i) => ({ ...w, order: i }));
    });
    setDragWidgetId(null);
  };

  const renderWidgetBody = (w: DashboardWidget) => {
    const primaryInd = w.indicatorIds[0] ? indicatorById.get(w.indicatorIds[0]) : undefined;
    const primaryAnalytics = primaryInd ? analyticsById.get(primaryInd.id) : undefined;
    const heightPx = w.rowHeight === 'sm' ? 140 : w.rowHeight === 'lg' ? 340 : 250;

    if (w.type === 'goals_comparison') {
      return (
        <GoalsComparisonWidgetChart
          goals={goals}
          indicators={indicators}
          entries={entries}
          year={year}
          month={month}
          heightPx={heightPx}
        />
      );
    }

    if (!primaryInd) {
      return (
        <div className="py-8 text-center text-xs text-slate-400">
          Selecione ao menos um indicador nas configurações deste componente.
        </div>
      );
    }

    if (w.type === 'kpi_card' && primaryAnalytics) {
      const sentColor =
        primaryAnalytics.momSentiment === 'positive'
          ? 'text-emerald-600 dark:text-emerald-400'
          : primaryAnalytics.momSentiment === 'critical'
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-slate-500';
      const formattedMain = formatIndicatorValue(
        primaryAnalytics.currentValue,
        primaryInd.unit,
        primaryInd.decimals,
        primaryInd.customUnit
      );
      return (
        <div className="space-y-2.5">
          <div
            className={`font-mono tabular-nums font-bold text-slate-900 dark:text-white tracking-tight ${
              formattedMain.length > 11 ? 'text-2xl xl:text-[26px]' : 'text-3xl xl:text-[32px]'
            }`}
          >
            {formattedMain}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className={`inline-flex items-center gap-0.5 font-mono font-semibold ${sentColor}`}>
              {primaryAnalytics.trend === 'up' && <ArrowUpRight className="w-3.5 h-3.5" />}
              {primaryAnalytics.trend === 'down' && <ArrowDownRight className="w-3.5 h-3.5" />}
              {primaryAnalytics.momPercent !== null
                ? `${primaryAnalytics.momPercent > 0 ? '+' : ''}${formatPercentBR(primaryAnalytics.momPercent, 1)} MoM`
                : 'Sem base anterior'}
            </span>
            {primaryAnalytics.yoyPercent !== null && (
              <span className="font-mono text-slate-500 dark:text-slate-400">
                · {primaryAnalytics.yoyPercent > 0 ? '+' : ''}
                {formatPercentBR(primaryAnalytics.yoyPercent, 1)} YoY
              </span>
            )}
          </div>
          {w.showTarget && primaryAnalytics.targetValue !== null && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>
                Meta:{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {formatIndicatorValue(
                    primaryAnalytics.targetValue,
                    primaryInd.unit,
                    primaryInd.decimals,
                    primaryInd.customUnit
                  )}
                </strong>
              </span>
              <span className="font-mono">
                YTD:{' '}
                {formatCompactBR(primaryAnalytics.ytdValue, primaryInd.unit)}
              </span>
            </div>
          )}
        </div>
      );
    }

    if (w.type === 'progress_bar' && primaryAnalytics) {
      const pct = Math.max(0, Math.min(100, Math.round(primaryAnalytics.targetAttainmentPercent ?? 0)));
      return (
        <div className="space-y-3 py-2">
          <div className="flex items-baseline justify-between">
            <span className="font-mono text-xl font-bold text-slate-900 dark:text-white">
              {formatIndicatorValue(primaryAnalytics.currentValue, primaryInd.unit, primaryInd.decimals)}
            </span>
            <span className="font-mono text-sm font-semibold" style={{ color: w.color }}>
              {pct}% da meta
            </span>
          </div>
          <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${pct}%`, backgroundColor: w.color }}
            />
          </div>
          <div className="flex justify-between text-xs text-slate-500">
            <span>{MONTHS_PT_FULL[month - 1]}</span>
            <span>
              Meta: {formatIndicatorValue(primaryAnalytics.targetValue, primaryInd.unit, primaryInd.decimals)}
            </span>
          </div>
        </div>
      );
    }

    if (w.type === 'gauge' && primaryAnalytics) {
      const pct = Math.max(0, Math.min(100, Math.round(primaryAnalytics.targetAttainmentPercent ?? 0)));
      const radius = 58;
      const circumference = Math.PI * radius;
      const offset = circumference * (1 - pct / 100);
      return (
        <div className="flex flex-col items-center justify-center py-2">
          <svg width="160" height="96" viewBox="0 0 160 96" aria-label={`Medidor ${pct}%`}>
            <path
              d="M 22 82 A 58 58 0 0 1 138 82"
              fill="none"
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth="12"
              strokeLinecap="round"
            />
            <path
              d="M 22 82 A 58 58 0 0 1 138 82"
              fill="none"
              stroke={w.color}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
            />
            <text
              x="80"
              y="72"
              textAnchor="middle"
              className="fill-slate-900 dark:fill-white font-mono text-xl font-bold"
            >
              {pct}%
            </text>
          </svg>
          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 -mt-1">
            {formatIndicatorValue(primaryAnalytics.currentValue, primaryInd.unit, primaryInd.decimals)} /{' '}
            {formatIndicatorValue(primaryAnalytics.targetValue, primaryInd.unit, primaryInd.decimals)}
          </div>
        </div>
      );
    }

    if (w.type === 'dynamic_table') {
      return (
        <div className="table-gradient-shell overflow-x-auto max-h-72">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="table-gradient-head text-left text-[11px] font-semibold text-slate-600 dark:text-[#F0D078]">
                <th className="py-2.5 px-3">Indicador</th>
                <th className="py-2.5 px-2.5 text-right">{MONTHS_PT_SHORT[month - 1]}</th>
                <th className="py-2.5 px-2.5 text-right">MoM %</th>
                <th className="py-2.5 px-2.5 text-right">YTD</th>
                <th className="py-2.5 px-3 text-right">Meta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {w.indicatorIds.map((id) => {
                const ind = indicatorById.get(id);
                const an = analyticsById.get(id);
                if (!ind || !an) return null;
                return (
                  <tr key={id} className="table-gradient-row">
                    <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-100 truncate max-w-[160px]">
                      {ind.name}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                      {formatIndicatorValue(an.currentValue, ind.unit, ind.decimals)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums font-medium ${
                        an.momSentiment === 'positive'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : an.momSentiment === 'critical'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {an.momPercent !== null
                        ? `${an.momPercent > 0 ? '+' : ''}${formatPercentBR(an.momPercent, 1)}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCompactBR(an.ytdValue, ind.unit)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8F6710] dark:text-[#E5C158]">
                      {formatIndicatorValue(an.targetValue, ind.unit, ind.decimals)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    if (w.type === 'heatmap') {
      const vals = MONTHS_PT_SHORT.map((_, i) => {
        const found = entries.find(
          (e) => e.indicatorId === primaryInd.id && e.year === year && e.month === i + 1
        );
        return found?.value ?? null;
      });
      const nums = vals.filter((v): v is number => v !== null);
      const min = nums.length ? Math.min(...nums) : 0;
      const max = nums.length ? Math.max(...nums) : 1;
      return (
        <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 py-2">
          {MONTHS_PT_SHORT.map((mName, idx) => {
            const v = vals[idx];
            const ratio = v !== null && max !== min ? (v - min) / (max - min) : 0;
            const alpha = v === null ? 0.04 : 0.1 + ratio * 0.42;
            return (
              <div
                key={mName}
                className="rounded-lg p-2.5 text-center border border-slate-200/70 dark:border-[#D4AF37]/20"
                style={{
                  backgroundColor:
                    v === null ? undefined : `rgba(212, 175, 55, ${alpha.toFixed(2)})`,
                }}
              >
                <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                  {mName}
                </div>
                <div className="font-mono text-xs font-bold text-slate-900 dark:text-white mt-1 truncate">
                  {formatCompactBR(v, primaryInd.unit)}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (w.type === 'donut_chart' || w.type === 'financial_composition') {
      const pieData = w.indicatorIds
        .map((id, idx) => {
          const ind = indicatorById.get(id);
          const an = analyticsById.get(id);
          return {
            name: ind?.name || `Ind ${id}`,
            value: Math.max(0, an?.currentValue ?? 0),
            color: CHART_COLORS[idx % CHART_COLORS.length],
          };
        })
        .filter((d) => d.value > 0);

      if (pieData.length === 0) {
        return <div className="py-10 text-center text-xs text-slate-400">Sem dados no mês selecionado.</div>;
      }

      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={52}
                outerRadius={82}
                paddingAngle={2}
              >
                {pieData.map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      );
    }

    const series = getMonthSeries(w.indicatorIds, w.periodMode);

    if (w.type === 'comparative_chart') {
      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis width={74} tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey={`prev_${primaryInd.id}`} name={`${year - 1}`} fill="#94A3B8" radius={[4, 4, 0, 0]} />
              <Bar dataKey={`v_${primaryInd.id}`} name={`${year}`} fill={w.color} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (w.type === 'realized_vs_target') {
      const linkedGoal = goals.find((g) => g.indicatorId === primaryInd.id) ?? null;
      return (
        <RealizedVsTargetWidgetChart
          indicator={primaryInd}
          linkedGoal={linkedGoal}
          entries={entries}
          year={year}
          month={month}
          periodMode={w.periodMode}
          heightPx={heightPx}
        />
      );
    }

    if (w.type === 'evolution_chart') {
      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis width={74} tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Area
                type="monotone"
                dataKey={`v_${primaryInd.id}`}
                name={primaryInd.name}
                stroke={w.color}
                fill={w.color}
                fillOpacity={0.15}
              />
              <Line
                type="monotone"
                dataKey="ma3"
                name="Média móvel (3M)"
                stroke="#F59E0B"
                strokeWidth={2}
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (w.type === 'bar_chart') {
      const barData = w.indicatorIds.map((id) => ({
        name: indicatorById.get(id)?.name || '',
        valor: analyticsById.get(id)?.currentValue ?? 0,
      }));
      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
              <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
              <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11 }} />
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Bar dataKey="valor" fill={w.color} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (w.type === 'column_chart') {
      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis width={74} tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {w.indicatorIds.map((id, idx) => (
                <Bar
                  key={id}
                  dataKey={`v_${id}`}
                  name={indicatorById.get(id)?.name || ''}
                  fill={idx === 0 ? w.color : CHART_COLORS[idx % CHART_COLORS.length]}
                  radius={[4, 4, 0, 0]}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    if (w.type === 'line_chart') {
      return (
        <div style={{ height: heightPx }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis width={74} tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
              <Tooltip
                formatter={(val: unknown) =>
                  formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
                }
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {w.indicatorIds.map((id, idx) => (
                <Line
                  key={id}
                  type="monotone"
                  dataKey={`v_${id}`}
                  name={indicatorById.get(id)?.name || ''}
                  stroke={idx === 0 ? w.color : CHART_COLORS[idx % CHART_COLORS.length]}
                  strokeWidth={2.2}
                  dot={{ r: 3 }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      );
    }

    // Default: area_chart
    return (
      <div style={{ height: heightPx }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series}>
            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis width={74} tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactBR(v, primaryInd.unit)} />
            <Tooltip
              formatter={(val: unknown) =>
                formatIndicatorValue(Number(val), primaryInd.unit, primaryInd.decimals)
              }
            />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            {w.indicatorIds.map((id, idx) => {
              const strokeColor = idx === 0 ? w.color : CHART_COLORS[idx % CHART_COLORS.length];
              return (
                <Area
                  key={id}
                  type="monotone"
                  dataKey={`v_${id}`}
                  name={indicatorById.get(id)?.name || ''}
                  stroke={strokeColor}
                  fill={strokeColor}
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              );
            })}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {onNavigate && (
        <CompanyJourneyBar
          companyId={companyId}
          year={year}
          activeModule="dashboard"
          refreshTick={refreshTick}
          onNavigate={onNavigate}
        />
      )}

      {/* Minimalist Executive Header & 3-Mode View Switch */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl xl:text-[26px] font-bold text-slate-900 dark:text-white tracking-tight">
            Dashboard empresarial
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {MONTHS_PT_FULL[month - 1]} de {year} ·{' '}
            {dashView === 'executive'
              ? 'Visão executiva em 1 tela'
              : dashView === 'goals'
                ? 'Comparativo de metas vs realizado'
                : dashView === 'client'
                  ? 'Montador do Portal do Cliente (somente leitura)'
                  : editMode
                    ? 'Modo edição ativo (arraste para reordenar)'
                    : 'Painel personalizado'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Clean Segmented View Switch */}
          <div
            role="group"
            aria-label="Modo de visualização do dashboard"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08]"
          >
            <button
              type="button"
              data-testid="dash-view-executive"
              onClick={() => {
                setDashView('executive');
                setEditMode(false);
              }}
              className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                dashView === 'executive'
                  ? 'btn-gold-primary'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Executivo (1 Tela)</span>
            </button>
            <button
              type="button"
              data-testid="dash-view-goals"
              onClick={() => {
                setDashView('goals');
                setEditMode(false);
              }}
              className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                dashView === 'goals'
                  ? 'btn-gold-primary'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Target className="w-3.5 h-3.5" />
              <span>Metas vs Realizado</span>
            </button>
            <button
              type="button"
              data-testid="dash-view-client"
              onClick={() => {
                setDashView('client');
                setEditMode(false);
              }}
              className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                dashView === 'client'
                  ? 'btn-gold-primary'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Dashboard do Cliente</span>
            </button>
            {FEATURES.dashboardCustomBuilder && (
              <button
                type="button"
                data-testid="dash-view-custom"
                onClick={() => setDashView('custom')}
                className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  dashView === 'custom'
                    ? 'btn-gold-primary'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Painel Completo</span>
              </button>
            )}
          </div>

          {FEATURES.dashboardCustomBuilder && dashView === 'custom' && dashboards.length > 0 && (
            <div className="w-44">
              <SearchableSelect
                ariaLabel="Selecionar dashboard"
                clearable={false}
                value={activeDashId ? String(activeDashId) : ''}
                onChange={(v) => setActiveDashId(Number(v))}
                options={dashboards.map((d) => ({
                  value: String(d.id),
                  label: d.name,
                  description: d.department,
                }))}
              />
            </div>
          )}

          {FEATURES.dashboardCustomBuilder && dashView === 'custom' && (
            <>
              <button
                type="button"
                onClick={() => setNewDashOpen(true)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Novo painel</span>
              </button>

              {activeDash && companies.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCloneOpen(true)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#E5C158]" />
                  <span>Duplicar</span>
                </button>
              )}

              {!editMode ? (
                <button
                  type="button"
                  onClick={() => setEditMode(true)}
                  className="px-3.5 py-2 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/15 hover:bg-[#D4AF37]/25 text-[#75530B] dark:text-[#F0D078] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Editar</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={openAddWidget}
                    className="px-3.5 py-2 rounded-lg btn-gold-primary text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Componente</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingLayout}
                    onClick={() => void handleSaveLayout()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingLayout ? 'Salvando...' : 'Salvar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftWidgets(activeDash?.widgets || []);
                      setEditMode(false);
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Sair</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* MODE 1: SINGLE-SCREEN EXECUTIVE COMMAND CENTER (1440x900 Above-The-Fold) */}
      {dashView === 'executive' && (
        loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <SkeletonBlock className="h-32" />
              <SkeletonBlock className="h-32" />
              <SkeletonBlock className="h-32" />
              <SkeletonBlock className="h-32" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <SkeletonBlock className="lg:col-span-7 h-80" />
              <SkeletonBlock className="lg:col-span-5 h-80" />
            </div>
          </div>
        ) : indicators.length === 0 ? (
          <EmptyState
            icon={<LayoutDashboard className="w-5 h-5" />}
            title="Nenhum indicador cadastrado para esta empresa"
            description="Complete o Raio-X Financeiro ou cadastre indicadores para visualizar o painel executivo em uma tela."
            action={
              onNavigate ? (
                <button
                  type="button"
                  onClick={() => onNavigate('initial_analysis')}
                  className="px-4 py-2 rounded-lg btn-gold-primary text-sm cursor-pointer"
                >
                  Iniciar Raio-X Financeiro
                </button>
              ) : undefined
            }
          />
        ) : (
          <div data-testid="executive-one-screen-dashboard" className="space-y-4">
            {/* Row 1: 4 Dominant Oversized Executive KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {executiveHeroIndicators.map((ind, idx) => {
                const an = analyticsById.get(ind.id);
                if (!an) return null;
                const mainVal = formatIndicatorValue(
                  an.currentValue,
                  ind.unit,
                  ind.decimals,
                  ind.customUnit
                );
                const sentColor =
                  an.momSentiment === 'positive'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : an.momSentiment === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400';
                const attPct =
                  an.targetAttainmentPercent !== null
                    ? Math.max(0, Math.min(100, Math.round(an.targetAttainmentPercent)))
                    : null;
                const isSelectedChart = activeExecChartInd?.id === ind.id;

                return (
                  <button
                    key={ind.id}
                    type="button"
                    onClick={() => setExecChartIndId(ind.id)}
                    className={`text-left rounded-xl p-4 sm:p-5 transition-all cursor-pointer ${
                      idx === 0 ? 'surface-kpi-gold' : 'surface-executive'
                    } ${
                      isSelectedChart
                        ? 'ring-1 ring-[#D4AF37]/60'
                        : 'hover:border-[#D4AF37]/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400 truncate">
                        {ind.name}
                      </span>
                      {an.momPercent !== null && (
                        <span
                          className={`inline-flex items-center gap-0.5 font-mono tabular-nums text-xs font-semibold shrink-0 ${sentColor}`}
                        >
                          {an.trend === 'up' && <ArrowUpRight className="w-3.5 h-3.5" />}
                          {an.trend === 'down' && <ArrowDownRight className="w-3.5 h-3.5" />}
                          {an.momPercent > 0 ? '+' : ''}
                          {formatPercentBR(an.momPercent, 1)}
                        </span>
                      )}
                    </div>

                    <div
                      className={`mt-2 font-mono tabular-nums font-bold tracking-tight ${
                        idx === 0
                          ? 'text-slate-900 dark:text-[#F5E09B]'
                          : 'text-slate-900 dark:text-white'
                      } ${
                        mainVal.length > 12 ? 'text-2xl xl:text-[28px]' : 'text-3xl xl:text-[34px]'
                      }`}
                    >
                      {mainVal}
                    </div>

                    <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        Meta:{' '}
                        <strong className="font-mono text-slate-700 dark:text-slate-200">
                          {an.targetValue !== null
                            ? formatIndicatorValue(
                                an.targetValue,
                                ind.unit,
                                ind.decimals,
                                ind.customUnit
                              )
                            : '—'}
                        </strong>
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        YTD {formatCompactBR(an.ytdValue, ind.unit)}
                      </span>
                    </div>

                    {attPct !== null && (
                      <div className="mt-2 h-1 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#E5C158] to-[#B6881D]"
                          style={{ width: `${attPct}%` }}
                        />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Row 2: Single-Screen 12-Col Command Split (7 cols Trend Chart + 5 cols Gradient Table) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
              {/* Left 7 cols: Gold-Accented Interactive Trend Chart */}
              <section className="xl:col-span-7 surface-executive rounded-xl p-4 sm:p-5 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                      Evolução Anual ({year}) — {activeExecChartInd?.name}
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Realizado mês a mês frente à meta definida · Clique nos cards acima para alternar
                    </p>
                  </div>
                  <div className="flex items-center gap-1 overflow-x-auto max-w-full">
                    {executiveHeroIndicators.map((ind) => {
                      const active = activeExecChartInd?.id === ind.id;
                      return (
                        <button
                          key={ind.id}
                          type="button"
                          onClick={() => setExecChartIndId(ind.id)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-[#D4AF37]/20 text-[#75530B] dark:text-[#F0D078] border border-[#D4AF37]/40 font-semibold'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                          }`}
                        >
                          {ind.name.length > 18 ? `${ind.name.slice(0, 17)}…` : ind.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex-1 min-h-[260px]">
                  {activeExecChartInd && (
                    <ResponsiveContainer width="100%" height={270}>
                      <ComposedChart data={execChartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="goldAreaGradient" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#E5C158" stopOpacity={0.34} />
                            <stop offset="100%" stopColor="#D4AF37" stopOpacity={0.01} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(212, 175, 55, 0.1)" vertical={false} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: '#9B9991' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          width={72}
                          tick={{ fontSize: 11, fill: '#9B9991' }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) => formatCompactBR(v, activeExecChartInd.unit)}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0E0E13',
                            borderColor: 'rgba(212, 175, 55, 0.3)',
                            borderRadius: '10px',
                            fontSize: '12px',
                            color: '#F5F5F7',
                          }}
                          formatter={(val: unknown, name: unknown) => [
                            formatIndicatorValue(
                              Number(val),
                              activeExecChartInd.unit,
                              activeExecChartInd.decimals,
                              activeExecChartInd.customUnit
                            ),
                            name === 'meta' ? 'Meta' : 'Realizado',
                          ]}
                        />
                        <Area
                          type="monotone"
                          dataKey="realizado"
                          name="Realizado"
                          stroke="#E5C158"
                          strokeWidth={2.5}
                          fill="url(#goldAreaGradient)"
                          dot={{ r: 3.5, fill: '#E5C158', strokeWidth: 0 }}
                          activeDot={{ r: 5.5, fill: '#F5E09B', stroke: '#09090C', strokeWidth: 2 }}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="meta"
                          name="Meta"
                          stroke="#34D399"
                          strokeWidth={1.75}
                          strokeDasharray="5 5"
                          dot={false}
                          connectNulls
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </section>

              {/* Right 5 cols: Gradient Executive Radar Table */}
              <section className="xl:col-span-5 table-gradient-shell flex flex-col">
                <div className="px-4 py-3 table-gradient-head flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F5F5F7]">
                      Radar de Indicadores ({MONTHS_PT_SHORT[month - 1]}/{year})
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Leitura direta dos principais números da operação
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDashView('goals')}
                    className="text-[11px] font-semibold text-[#8F6710] dark:text-[#E5C158] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Ver metas →
                  </button>
                </div>

                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200/80 dark:border-white/[0.07] text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3.5">Indicador</th>
                        <th className="py-2 px-2 text-right">Realizado</th>
                        <th className="py-2 px-2 text-right">MoM</th>
                        <th className="py-2 px-3.5 text-right">Meta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                      {indicators.slice(0, 7).map((ind) => {
                        const an = analyticsById.get(ind.id);
                        if (!an) return null;
                        const activeRow = activeExecChartInd?.id === ind.id;
                        return (
                          <tr
                            key={ind.id}
                            onClick={() => setExecChartIndId(ind.id)}
                            className={`table-gradient-row cursor-pointer ${
                              activeRow ? 'table-gradient-calc' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3.5 font-medium text-slate-800 dark:text-slate-100 truncate max-w-[155px]">
                              {ind.name}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[13px] font-bold text-slate-900 dark:text-white whitespace-nowrap">
                              {formatIndicatorValue(
                                an.currentValue,
                                ind.unit,
                                ind.decimals,
                                ind.customUnit
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                                an.momSentiment === 'positive'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : an.momSentiment === 'critical'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {an.momPercent !== null
                                ? `${an.momPercent > 0 ? '+' : ''}${formatPercentBR(an.momPercent, 1)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-[#8F6710] dark:text-[#E5C158] whitespace-nowrap">
                              {an.targetValue !== null
                                ? formatCompactBR(an.targetValue, ind.unit)
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {onNavigate && (
                  <div className="px-3.5 py-2.5 border-t border-slate-200/80 dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Ações rápidas</span>
                    <div className="flex flex-wrap items-center gap-3 font-semibold">
                      {FEATURES.gamificacao && (
                        <button
                          type="button"
                          onClick={() => onNavigate('gamification')}
                          className="text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          Performance
                        </button>
                      )}
                      {FEATURES.comercial && (
                        <button
                          type="button"
                          onClick={() => onNavigate('operations')}
                          className="text-slate-700 dark:text-slate-300 hover:text-[#E5C158] cursor-pointer"
                        >
                          Comercial/SLA
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigate('initial_analysis')}
                        className="text-[#8F6710] dark:text-[#E5C158] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ScanSearch className="w-3 h-3" />
                        <span>Raio-X</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('entries')}
                        className="text-slate-700 dark:text-slate-300 hover:text-[#E5C158] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3 h-3" />
                        <span>Lançamentos</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('actions')}
                        className="text-slate-700 dark:text-slate-300 hover:text-[#E5C158] cursor-pointer"
                      >
                        Planos 5W2H
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )
      )}

      {/* MODE 2: DEDICATED GOALS VS ACTUALS & HISTORICAL TREND ANALYTICS */}
      {dashView === 'goals' && !loading && (
        <GoalsPerformanceCharts
          goals={goals}
          indicators={indicators}
          entries={entries}
          year={year}
          month={month}
        />
      )}

      {/* MODE: CLIENT DASHBOARD BUILDER */}
      {dashView === 'client' && (
        <ClientDashboardBuilder
          companyId={companyId}
          companyName={
            companies.find((c) => c.id === companyId)?.tradeName || 'Empresa'
          }
          year={year}
          month={month}
          indicators={indicators}
          goals={goals}
        />
      )}

      {/* MODE 3: FULL CUSTOMIZABLE WIDGETS CANVAS */}
      {FEATURES.dashboardCustomBuilder && dashView === 'custom' && (loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-3 h-32" />
          <SkeletonBlock className="lg:col-span-3 h-32" />
          <SkeletonBlock className="lg:col-span-3 h-32" />
          <SkeletonBlock className="lg:col-span-3 h-32" />
          <SkeletonBlock className="lg:col-span-8 h-72" />
          <SkeletonBlock className="lg:col-span-4 h-72" />
        </div>
      ) : draftWidgets.length === 0 ? (
        <EmptyState
          icon={<LayoutDashboard className="w-5 h-5" />}
          title="Este dashboard ainda está vazio"
          description="Ative o modo edição para adicionar cards de KPI, gráficos comparativos, composição financeira, medidores e tabelas dinâmicas."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('initial_analysis')}
                  className="px-4 py-2 rounded-lg btn-gold-primary text-sm cursor-pointer"
                >
                  Iniciar Raio-X Financeiro
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditMode(true);
                  openAddWidget();
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.08] text-sm font-semibold cursor-pointer"
              >
                Adicionar primeiro componente
              </button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {draftWidgets.map((w) => (
            <div
              key={w.id}
              draggable={editMode}
              onDragStart={() => editMode && setDragWidgetId(w.id)}
              onDragOver={(e) => {
                if (editMode) e.preventDefault();
              }}
              onDrop={() => editMode && handleDropWidget(w.id)}
              className={`${COL_SPAN_CLASS[w.colSpan]} surface-executive rounded-xl p-5 transition-all ${
                editMode
                  ? 'border-dashed !border-[#D4AF37]/60 hover:shadow-md'
                  : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 min-w-0">
                  {editMode && (
                    <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                  )}
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                    {w.title}
                  </h3>
                </div>
                {editMode && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => cycleWidth(w.id)}
                      title={`Largura atual: ${w.colSpan}/12 colunas (clique para redimensionar)`}
                      aria-label={`Redimensionar ${w.title}`}
                      className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWidget(w);
                        setWidgetModalOpen(true);
                      }}
                      aria-label={`Configurar ${w.title}`}
                      className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateWidget(w)}
                      aria-label={`Duplicar ${w.title}`}
                      className="p-1 rounded text-slate-400 hover:text-cyan-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftWidgets((prev) => prev.filter((item) => item.id !== w.id))
                      }
                      aria-label={`Excluir ${w.title}`}
                      className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {renderWidgetBody(w)}
            </div>
          ))}
        </div>
      ))}

      {/* Widget Configuration Modal */}
      <Modal
        open={widgetModalOpen && Boolean(editingWidget)}
        onClose={() => setWidgetModalOpen(false)}
        title="Configurar componente do dashboard"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setWidgetModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={saveWidgetConfig}
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Aplicar componente
            </button>
          </>
        }
      >
        {editingWidget && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Título do componente
              </label>
              <input
                type="text"
                value={editingWidget.title}
                onChange={(e) => setEditingWidget({ ...editingWidget, title: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Tipo de visualização"
              clearable={false}
              value={editingWidget.type}
              onChange={(v) => setEditingWidget({ ...editingWidget, type: v as WidgetType })}
              options={WIDGET_TYPES}
            />

            <SearchableSelect
              multiple
              label="Indicadores vinculados"
              placeholder="Selecione um ou mais indicadores..."
              value={editingWidget.indicatorIds.map(String)}
              onChange={(vals) =>
                setEditingWidget({ ...editingWidget, indicatorIds: vals.map(Number) })
              }
              options={indicators.map((i) => ({
                value: String(i.id),
                label: i.name,
                group: i.category,
              }))}
            />

            <div className="grid grid-cols-2 gap-3">
              <SearchableSelect
                label="Largura (colunas)"
                clearable={false}
                value={String(editingWidget.colSpan)}
                onChange={(v) =>
                  setEditingWidget({
                    ...editingWidget,
                    colSpan: Number(v) as DashboardWidget['colSpan'],
                  })
                }
                options={[
                  { value: '3', label: '1/4 da tela (3 cols)' },
                  { value: '4', label: '1/3 da tela (4 cols)' },
                  { value: '6', label: 'Metade (6 cols)' },
                  { value: '8', label: '2/3 da tela (8 cols)' },
                  { value: '12', label: 'Largura total (12 cols)' },
                ]}
              />

              <SearchableSelect
                label="Período de análise"
                clearable={false}
                value={editingWidget.periodMode}
                onChange={(v) =>
                  setEditingWidget({
                    ...editingWidget,
                    periodMode: v as DashboardWidget['periodMode'],
                  })
                }
                options={[
                  { value: 'selected_month', label: 'Mês selecionado' },
                  { value: 'last_6m', label: 'Últimos 6 meses' },
                  { value: 'full_year', label: 'Ano completo (12 meses)' },
                ]}
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                Cor de destaque
              </span>
              <div className="flex items-center gap-2">
                {CHART_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setEditingWidget({ ...editingWidget, color: hex })}
                    aria-label={`Cor ${hex}`}
                    className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                      editingWidget.color === hex
                        ? 'ring-2 ring-offset-2 ring-indigo-500 scale-110'
                        : ''
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* New Dashboard Modal */}
      <Modal
        open={newDashOpen}
        onClose={() => setNewDashOpen(false)}
        title="Criar novo dashboard personalizado"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewDashOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleCreateDashboard()}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Criar painel
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Nome do dashboard
            </label>
            <input
              type="text"
              value={newDashName}
              onChange={(e) => setNewDashName(e.target.value)}
              placeholder="Ex.: Painel Comercial, Controladoria de Estoque"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Departamento / Área
            </label>
            <input
              type="text"
              value={newDashDept}
              onChange={(e) => setNewDashDept(e.target.value)}
              placeholder="Ex.: Comercial"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </div>
      </Modal>

      {/* Clone Dashboard Model Modal */}
      <Modal
        open={cloneOpen}
        onClose={() => setCloneOpen(false)}
        title="Duplicar modelo de dashboard para outra empresa"
        subtitle="Apenas a estrutura visual e os vínculos por código de indicador serão replicados — nenhum resultado financeiro será copiado."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCloneOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!cloneTargetId}
              onClick={() => void handleCloneDashboard()}
              className="px-4 py-2 rounded-lg bg-indigo-600 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              Replicar modelo
            </button>
          </>
        }
      >
        <SearchableSelect
          label="Empresa de destino"
          placeholder="Selecione a empresa..."
          value={cloneTargetId}
          onChange={setCloneTargetId}
          options={companies
            .filter((c) => c.id !== companyId)
            .map((c) => ({ value: String(c.id), label: c.tradeName, description: c.segment }))}
        />
      </Modal>
    </div>
  );
};
