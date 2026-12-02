import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Minus,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { Goal, Indicator, IndicatorDirection, MonthlyEntry } from '../../types';
import {
  MONTHS_PT_FULL,
  formatBRNumber,
  formatCompactBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../../utils/brNumber';
import {
  buildGoalComparisonItems,
  buildHistoricalGoalTrendSeries,
  type GoalComparisonItem,
  type HistoricalGoalTrendPoint,
  type TrendHorizon,
} from '../../utils/goalChartSeries';
import type { SemanticPerformance } from '../../utils/analyticsEngine';

interface GoalsPerformanceChartsProps {
  goals: Goal[];
  indicators: Indicator[];
  entries: MonthlyEntry[];
  year: number;
  month: number;
}

const DIRECTION_SHORT: Record<IndicatorDirection, string> = {
  higher_better: 'Maior melhor',
  lower_better: 'Menor melhor',
  target_range: 'Faixa ideal',
};

function sentimentBarColor(sentiment: SemanticPerformance): string {
  switch (sentiment) {
    case 'positive':
      return '#10B981';
    case 'warning':
      return '#F59E0B';
    case 'critical':
      return '#EF4444';
    default:
      return '#94A3B8';
  }
}

function sentimentTextClass(sentiment: SemanticPerformance): string {
  switch (sentiment) {
    case 'positive':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'warning':
      return 'text-amber-600 dark:text-amber-400';
    case 'critical':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

function formatTargetSummary(item: GoalComparisonItem): string {
  if (
    item.direction === 'target_range' &&
    item.rangeMin !== null &&
    item.rangeMax !== null
  ) {
    if (item.unit === 'days') {
      return `${formatBRNumber(item.rangeMin, 0)} a ${formatBRNumber(item.rangeMax, 0)} dias`;
    }
    if (item.unit === 'hours') {
      return `${formatBRNumber(item.rangeMin, 0)} a ${formatBRNumber(item.rangeMax, 0)} h`;
    }
    return `${formatIndicatorValue(item.rangeMin, item.unit, item.decimals, item.customUnit)} – ${formatIndicatorValue(item.rangeMax, item.unit, item.decimals, item.customUnit)}`;
  }
  return formatIndicatorValue(item.targetValue, item.unit, item.decimals, item.customUnit);
}

function formatSignedSlope(
  slope: number | null,
  unit: GoalComparisonItem['unit'],
  decimals: number,
  customUnit: string
): string {
  if (slope === null || !Number.isFinite(slope)) return '—';
  const sign = slope > 0 ? '+' : slope < 0 ? '−' : '';
  const absVal = Math.abs(slope);
  if (unit === 'percent') {
    return `${sign}${formatBRNumber(absVal, Math.min(decimals, 2))} p.p./mês`;
  }
  if (unit === 'currency') {
    return `${sign}${formatCompactBR(absVal, 'currency')}/mês`;
  }
  return `${sign}${formatIndicatorValue(absVal, unit, Math.min(decimals, 2), customUnit)}/mês`;
}

interface ComparisonTooltipPayload {
  payload: GoalComparisonItem;
}

const ComparisonTooltip: React.FC<{
  active?: boolean;
  payload?: ComparisonTooltipPayload[];
}> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg px-3.5 py-2.5 text-xs space-y-1.5 max-w-xs">
      <div className="font-display font-bold text-slate-900 dark:text-white leading-snug">
        {item.title}
      </div>
      <div className="text-[11px] text-slate-500 dark:text-slate-400">
        {item.category} · {DIRECTION_SHORT[item.direction]}
      </div>
      <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Realizado</span>
          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {formatIndicatorValue(item.actualValue, item.unit, item.decimals, item.customUnit)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">
            {item.direction === 'target_range' ? 'Faixa ideal' : 'Meta'}
          </span>
          <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
            {formatTargetSummary(item)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Atingimento</span>
          <span className={`font-mono tabular-nums font-bold ${sentimentTextClass(item.sentiment)}`}>
            {item.attainmentPercent !== null ? formatPercentBR(item.attainmentPercent, 1) : '—'} ·{' '}
            {item.statusLabel}
          </span>
        </div>
        {item.monthsEvaluatedInYear > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500 dark:text-slate-400">Meses no alvo (ano)</span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {item.monthsHitInYear}/{item.monthsEvaluatedInYear}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

interface TrendTooltipPayload {
  payload: HistoricalGoalTrendPoint;
}

const TrendTooltip: React.FC<{
  active?: boolean;
  payload?: TrendTooltipPayload[];
  item: GoalComparisonItem;
  showTrendLine: boolean;
  showMovingAvg: boolean;
}> = ({ active, payload, item, showTrendLine, showMovingAvg }) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;

  const fmt = (v: number | null) =>
    formatIndicatorValue(v, item.unit, item.decimals, item.customUnit);

  const formattedGap =
    pt.gapAbsolute !== null
      ? `${pt.gapAbsolute > 0 ? '+' : pt.gapAbsolute < 0 ? '−' : ''}${formatIndicatorValue(
          Math.abs(pt.gapAbsolute),
          item.unit,
          item.decimals,
          item.customUnit
        )}`
      : '—';

  return (
    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg px-3.5 py-2.5 text-xs space-y-1.5 min-w-[210px]">
      <div className="flex items-center justify-between gap-3">
        <span className="font-display font-bold text-slate-900 dark:text-white">{pt.label}</span>
        {pt.isSelectedMonth && (
          <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
            Competência ativa
          </span>
        )}
      </div>
      <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Realizado</span>
          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {fmt(pt.realized)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">
            {item.direction === 'target_range' ? 'Faixa ideal' : 'Meta'}
          </span>
          <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
            {item.direction === 'target_range' && pt.rangeMin !== null && pt.rangeMax !== null
              ? `${fmt(pt.rangeMin)} – ${fmt(pt.rangeMax)}`
              : fmt(pt.target)}
          </span>
        </div>
        {pt.realized !== null && pt.target !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500 dark:text-slate-400">Desvio</span>
            <span className={`font-mono tabular-nums font-semibold ${sentimentTextClass(pt.sentiment)}`}>
              {formattedGap}
            </span>
          </div>
        )}
        {pt.attainmentPercent !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500 dark:text-slate-400">Atingimento</span>
            <span className={`font-mono tabular-nums font-bold ${sentimentTextClass(pt.sentiment)}`}>
              {formatPercentBR(pt.attainmentPercent, 1)}
            </span>
          </div>
        )}
        {showTrendLine && pt.trendLine !== null && (
          <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 dark:border-slate-800">
            <span className="text-sky-600 dark:text-sky-400">Tendência histórica</span>
            <span className="font-mono tabular-nums text-sky-700 dark:text-sky-300">
              {fmt(pt.trendLine)}
            </span>
          </div>
        )}
        {showMovingAvg && pt.movingAvg3m !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-amber-600 dark:text-amber-400">Média móvel (3M)</span>
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {fmt(pt.movingAvg3m)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const GoalsPerformanceCharts: React.FC<GoalsPerformanceChartsProps> = ({
  goals,
  indicators,
  entries,
  year,
  month,
}) => {
  const [scope, setScope] = useState<'goals' | 'all'>('goals');
  const [horizon, setHorizon] = useState<TrendHorizon>('12m');
  const [visualMode, setVisualMode] = useState<'bar' | 'area'>('bar');
  const [showTrendLine, setShowTrendLine] = useState(true);
  const [showMovingAvg, setShowMovingAvg] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const items = useMemo(() => {
    const primary = buildGoalComparisonItems(
      goals,
      indicators,
      entries,
      year,
      month,
      scope === 'all'
    );
    // If company has no registered Goals yet, automatically fall back to target-bearing indicators
    if (primary.length === 0 && scope === 'goals') {
      return buildGoalComparisonItems(goals, indicators, entries, year, month, true);
    }
    return primary;
  }, [goals, indicators, entries, year, month, scope]);

  useEffect(() => {
    if (items.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !items.some((i) => i.key === selectedKey)) {
      const preferred = items.find((i) => i.indicatorId !== null) ?? items[0];
      setSelectedKey(preferred.key);
    }
  }, [items, selectedKey]);

  const activeItem = useMemo(
    () => items.find((i) => i.key === selectedKey) ?? items[0] ?? null,
    [items, selectedKey]
  );

  const historical = useMemo(() => {
    if (!activeItem) return null;
    return buildHistoricalGoalTrendSeries(activeItem, entries, year, month, horizon);
  }, [activeItem, entries, year, month, horizon]);

  const summaryStats = useMemo(() => {
    const evaluated = items.filter((i) => i.attainmentPercent !== null);
    const onTarget = evaluated.filter((i) => i.sentiment === 'positive').length;
    const avgAttainment =
      evaluated.length > 0
        ? evaluated.reduce((acc, i) => acc + Math.min(120, i.attainmentPercent ?? 0), 0) /
          evaluated.length
        : null;
    return {
      total: items.length,
      onTarget,
      avgAttainment,
    };
  }, [items]);

  const yDomain = useMemo<[number | 'auto', number | 'auto']>(() => {
    if (!historical || !activeItem) return ['auto', 'auto'];
    const nums: number[] = [];
    for (const pt of historical.points) {
      if (pt.realized !== null) nums.push(pt.realized);
      if (pt.target !== null) nums.push(pt.target);
      if (showTrendLine && pt.trendLine !== null) nums.push(pt.trendLine);
      if (showMovingAvg && pt.movingAvg3m !== null) nums.push(pt.movingAvg3m);
      if (pt.rangeMin !== null) nums.push(pt.rangeMin);
      if (pt.rangeMax !== null) nums.push(pt.rangeMax);
    }
    if (nums.length === 0) return ['auto', 'auto'];
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const pad = Math.max((max - min) * 0.14, Math.abs(max) * 0.06, 1);
    const lower = min >= 0 ? Math.max(0, Math.floor((min - pad) * 10) / 10) : min - pad;
    const upper = Math.ceil((max + pad) * 10) / 10;
    return [lower, upper];
  }, [historical, activeItem, showTrendLine, showMovingAvg]);

  if (items.length === 0) {
    return (
      <section
        aria-label="Comparação de metas versus realizado"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0">
            <Target className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Metas vs Realizado e Tendência Histórica
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Cadastre metas gerenciais ou defina valores-alvo nos indicadores da empresa para
              visualizar a comparação de atingimento e a curva histórica mensal.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const comparisonChartHeight = Math.max(228, items.length * 38 + 42);
  const maxBarVal = items.reduce((m, it) => Math.max(m, it.attainmentBarValue), 100);
  const xMaxDomain = maxBarVal > 115 ? 140 : 120;
  const xTicks = xMaxDomain === 140 ? [0, 25, 50, 75, 100, 125, 140] : [0, 25, 50, 75, 100, 120];

  return (
    <section
      aria-label="Comparação de metas versus realizado e tendência histórica"
      data-testid="goals-performance-section"
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Top Header & Global Controls */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white tracking-tight">
            Metas vs Realizado e Tendência Histórica
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {MONTHS_PT_FULL[month - 1]} de {year} ·{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
              {summaryStats.onTarget}/{summaryStats.total}
            </span>{' '}
            no alvo
            {summaryStats.avgAttainment !== null && (
              <>
                {' '}
                · Atingimento médio:{' '}
                <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
                  {formatPercentBR(summaryStats.avgAttainment, 1)}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Toggle (only meaningful when company has Goals) */}
          {goals.length > 0 && (
            <div
              role="group"
              aria-label="Escopo da comparação de metas"
              className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950"
            >
              <button
                type="button"
                aria-pressed={scope === 'goals'}
                onClick={() => setScope('goals')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'goals'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Metas ({goals.length})
              </button>
              <button
                type="button"
                aria-pressed={scope === 'all'}
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Todos KPIs c/ meta
              </button>
            </div>
          )}

          {/* Horizon Toggle */}
          <div
            role="group"
            aria-label="Horizonte histórico"
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950"
          >
            {(
              [
                { id: '6m', label: '6 meses' },
                { id: '12m', label: `Ano ${year}` },
                { id: '24m', label: 'Histórico 24M' },
              ] as { id: TrendHorizon; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={horizon === opt.id}
                onClick={() => setHorizon(opt.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  horizon === opt.id
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Split Grid: Left = Metas vs Realizado Comparison | Right = Historical Trend */}
      <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Left Pane: Normalized Metas vs Realizado Bar Chart + Accessible Selector List */}
        <div className="xl:col-span-5 p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Comparação de Atingimento (% vs Meta)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Clique em uma meta para explorar sua tendência histórica
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                No alvo
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-amber-500" />
                Atenção
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-rose-500" />
                Abaixo
              </span>
            </div>
          </div>

          <div className="max-h-[300px] overflow-y-auto pr-1">
            <div
              data-testid="goals-comparison-chart"
              className="text-slate-500 dark:text-slate-400"
              style={{ height: comparisonChartHeight }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={items}
                  layout="vertical"
                  margin={{ top: 24, right: 20, left: 4, bottom: 6 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.14} horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, xMaxDomain]}
                    ticks={xTicks}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: 'currentColor', fontSize: 11 }}
                    axisLine={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortTitle"
                    width={154}
                    interval={0}
                    tick={{ fill: 'currentColor', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }}
                    content={<ComparisonTooltip />}
                  />
                  <ReferenceLine
                    x={100}
                    stroke="#6366F1"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Meta 100%',
                      position: 'top',
                      dy: -4,
                      fill: '#6366F1',
                      fontSize: 11,
                      fontWeight: 600,
                    }}
                  />
                  <Bar
                    dataKey="attainmentBarValue"
                    name="Atingimento (%)"
                    radius={[0, 5, 5, 0]}
                    barSize={18}
                    onClick={(barData) => {
                      const key = (barData as unknown as { key?: string; payload?: GoalComparisonItem })
                        ?.key ?? (barData as unknown as { payload?: GoalComparisonItem })?.payload?.key;
                      if (key) setSelectedKey(key);
                    }}
                    className="cursor-pointer"
                  >
                    {items.map((item) => {
                      const isSelected = activeItem?.key === item.key;
                      return (
                        <Cell
                          key={item.key}
                          fill={sentimentBarColor(item.sentiment)}
                          fillOpacity={isSelected ? 1 : 0.65}
                          stroke={isSelected ? '#6366F1' : 'none'}
                          strokeWidth={isSelected ? 2 : 0}
                        />
                      );
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Interactive Goal Selector Rows (real unit values + keyboard accessible) */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1 max-h-44 overflow-y-auto pr-1">
            {items.map((item) => {
              const isSelected = activeItem?.key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedKey(item.key)}
                  className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50/90 dark:bg-indigo-950/50 text-slate-900 dark:text-white ring-1 ring-indigo-500/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{item.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate mt-0.5">
                      Real:{' '}
                      {formatIndicatorValue(item.actualValue, item.unit, item.decimals, item.customUnit)}{' '}
                      · Meta: {formatTargetSummary(item)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`font-mono tabular-nums text-xs font-bold ${sentimentTextClass(item.sentiment)}`}>
                      {item.attainmentPercent !== null
                        ? formatPercentBR(item.attainmentPercent, 1)
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {item.statusLabel}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Pane: Historical Trend Chart for Active Goal/Indicator */}
        <div className="xl:col-span-7 p-5 flex flex-col gap-4">
          {activeItem && historical ? (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                    Tendência Histórica — {activeItem.title}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {activeItem.category} · {DIRECTION_SHORT[activeItem.direction]}
                    {activeItem.ownerName ? ` · Resp.: ${activeItem.ownerName}` : ''}
                    {historical.monthsEvaluated > 0
                      ? ` · ${historical.monthsHit}/${historical.monthsEvaluated} meses no alvo (${historical.hitRatePercent}%)`
                      : ''}
                  </p>
                </div>

                {/* Chart Overlay & Visual Style Controls */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <div
                    role="group"
                    aria-label="Estilo da série realizada"
                    className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950"
                  >
                    <button
                      type="button"
                      aria-pressed={visualMode === 'bar'}
                      onClick={() => setVisualMode('bar')}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                        visualMode === 'bar'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Colunas
                    </button>
                    <button
                      type="button"
                      aria-pressed={visualMode === 'area'}
                      onClick={() => setVisualMode('area')}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                        visualMode === 'area'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Área
                    </button>
                  </div>

                  <button
                    type="button"
                    aria-pressed={showTrendLine}
                    onClick={() => setShowTrendLine((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                      showTrendLine
                        ? 'border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Tendência
                  </button>
                  <button
                    type="button"
                    aria-pressed={showMovingAvg}
                    onClick={() => setShowMovingAvg((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                      showMovingAvg
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    MM 3M
                  </button>
                </div>
              </div>

              {/* Compact 4-Metric Inline Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-2.5 px-3.5 rounded-lg bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Realizado ({MONTHS_PT_FULL[month - 1].slice(0, 3)})
                  </div>
                  <div className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {formatIndicatorValue(
                      activeItem.actualValue,
                      activeItem.unit,
                      activeItem.decimals,
                      activeItem.customUnit
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeItem.direction === 'target_range' ? 'Faixa ideal' : 'Meta do mês'}
                  </div>
                  <div className="font-mono tabular-nums text-sm font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                    {formatTargetSummary(activeItem)}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Atingimento</div>
                  <div
                    className={`font-mono tabular-nums text-sm font-bold mt-0.5 ${sentimentTextClass(
                      activeItem.sentiment
                    )}`}
                  >
                    {activeItem.attainmentPercent !== null
                      ? formatPercentBR(activeItem.attainmentPercent, 1)
                      : '—'}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ritmo histórico
                  </div>
                  <div
                    className={`font-mono tabular-nums text-xs font-bold mt-1 inline-flex items-center gap-1 ${sentimentTextClass(
                      historical.trendSentiment
                    )}`}
                  >
                    {historical.trendDirection === 'up' && <TrendingUp className="w-3.5 h-3.5 shrink-0" />}
                    {historical.trendDirection === 'down' && <TrendingDown className="w-3.5 h-3.5 shrink-0" />}
                    {(historical.trendDirection === 'flat' || historical.trendDirection === 'none') && (
                      <Minus className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {formatSignedSlope(
                        historical.slopePerMonth,
                        activeItem.unit,
                        activeItem.decimals,
                        activeItem.customUnit
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* Historical Recharts ComposedChart */}
              {activeItem.indicatorId === null ? (
                <div className="h-[290px] rounded-lg border border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center text-center px-6">
                  <Target className="w-5 h-5 text-slate-400 mb-2" />
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Meta sem indicador mensal vinculado
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    Vincule esta meta a um indicador no módulo de Metas para gerar automaticamente a
                    curva mensal de realizado, meta progressiva e linha de tendência histórica.
                  </p>
                </div>
              ) : (
                <div
                  data-testid="goals-historical-trend-chart"
                  className="text-slate-500 dark:text-slate-400 h-[290px]"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={historical.points}
                      margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.14} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: 'currentColor', fontSize: 11 }}
                        axisLine={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
                        tickLine={false}
                        interval={horizon === '24m' ? 2 : 0}
                      />
                      <YAxis
                        width={76}
                        domain={yDomain}
                        tick={{ fill: 'currentColor', fontSize: 11 }}
                        tickFormatter={(v) => formatCompactBR(Number(v), activeItem.unit)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        content={
                          <TrendTooltip
                            item={activeItem}
                            showTrendLine={showTrendLine}
                            showMovingAvg={showMovingAvg}
                          />
                        }
                      />

                      {/* Target Range Ideal Band */}
                      {activeItem.direction === 'target_range' &&
                        activeItem.rangeMin !== null &&
                        activeItem.rangeMax !== null && (
                          <ReferenceArea
                            y1={activeItem.rangeMin}
                            y2={activeItem.rangeMax}
                            fill="#10B981"
                            fillOpacity={0.12}
                            stroke="#10B981"
                            strokeOpacity={0.35}
                            strokeDasharray="3 3"
                          />
                        )}

                      {/* Highlight Active Competence Month */}
                      {historical.selectedPoint && (
                        <ReferenceLine
                          x={historical.selectedPoint.label}
                          stroke="#6366F1"
                          strokeOpacity={0.45}
                          strokeDasharray="3 3"
                        />
                      )}

                      {/* Realized Series: Column or Area */}
                      {visualMode === 'bar' ? (
                        <Bar
                          dataKey="realized"
                          name="Realizado"
                          radius={[4, 4, 0, 0]}
                          maxBarSize={horizon === '24m' ? 16 : 30}
                        >
                          {historical.points.map((pt) => (
                            <Cell
                              key={pt.key}
                              fill={sentimentBarColor(pt.sentiment)}
                              fillOpacity={pt.isSelectedMonth ? 1 : 0.78}
                            />
                          ))}
                        </Bar>
                      ) : (
                        <Area
                          type="monotone"
                          dataKey="realized"
                          name="Realizado"
                          stroke="#6366F1"
                          strokeWidth={2.2}
                          fill="#6366F1"
                          fillOpacity={0.14}
                          dot={{ r: 3, fill: '#6366F1', strokeWidth: 0 }}
                          activeDot={{ r: 5 }}
                          connectNulls
                        />
                      )}

                      {/* Target Curve (supports progressive monthlyTargets or steady target) */}
                      {activeItem.direction !== 'target_range' && (
                        <Line
                          type="monotone"
                          dataKey="target"
                          name="Meta"
                          stroke="#6366F1"
                          strokeWidth={2.2}
                          strokeDasharray="6 4"
                          dot={{ r: 2.5, fill: '#6366F1' }}
                          activeDot={{ r: 4 }}
                          connectNulls
                        />
                      )}

                      {/* Historical Linear Trendline */}
                      {showTrendLine && (
                        <Line
                          type="linear"
                          dataKey="trendLine"
                          name="Tendência histórica"
                          stroke="#0EA5E9"
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 4, fill: '#0EA5E9' }}
                          connectNulls
                        />
                      )}

                      {/* Optional 3-Month Moving Average */}
                      {showMovingAvg && (
                        <Line
                          type="monotone"
                          dataKey="movingAvg3m"
                          name="Média móvel (3M)"
                          stroke="#F59E0B"
                          strokeWidth={1.8}
                          strokeDasharray="3 3"
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}

              {/* Clean Custom Legend Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Realizado {visualMode === 'bar' ? '(cor por status da meta)' : ''}
                  </span>
                  {activeItem.direction === 'target_range' ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-2.5 rounded-xs bg-emerald-500/20 border border-emerald-500/60" />
                      Faixa ideal ({formatTargetSummary(activeItem)})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t-2 border-dashed border-indigo-500" />
                      Meta mensal
                    </span>
                  )}
                  {showTrendLine && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t-2 border-sky-500" />
                      Tendência histórica (linear)
                    </span>
                  )}
                  {showMovingAvg && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t-2 border-dashed border-amber-500" />
                      Média móvel 3M
                    </span>
                  )}
                </div>

                {historical.averageRealized !== null && (
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    Média no período:{' '}
                    <strong>
                      {formatIndicatorValue(
                        historical.averageRealized,
                        activeItem.unit,
                        activeItem.decimals,
                        activeItem.customUnit
                      )}
                    </strong>
                  </span>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
};

/**
 * Reusable upgraded Recharts body for the customizable `realized_vs_target` widget
 * inside CompanyDashboardModule: displays direction-aware Realized bars, progressive Goal/Indicator
 * target line (or target_range band), and historical linear Trendline.
 */
export const RealizedVsTargetWidgetChart: React.FC<{
  indicator: Indicator;
  linkedGoal: Goal | null;
  entries: MonthlyEntry[];
  year: number;
  month: number;
  periodMode: 'selected_month' | 'ytd' | 'last_6m' | 'full_year' | 'yoy';
  heightPx: number;
}> = ({ indicator, linkedGoal, entries, year, month, periodMode, heightPx }) => {
  const horizon: TrendHorizon = periodMode === 'last_6m' ? '6m' : '12m';

  const item = useMemo<GoalComparisonItem>(() => {
    const list = linkedGoal
      ? buildGoalComparisonItems([linkedGoal], [indicator], entries, year, month, false)
      : buildGoalComparisonItems([], [indicator], entries, year, month, true);
    if (list[0]) return list[0];
    return {
      key: `ind-${indicator.id}`,
      source: 'indicator',
      goalId: null,
      indicatorId: indicator.id,
      title: indicator.name,
      shortTitle: indicator.name,
      category: indicator.category,
      ownerName: indicator.ownerName,
      direction: indicator.direction,
      unit: indicator.unit,
      decimals: indicator.decimals,
      customUnit: indicator.customUnit,
      actualValue: null,
      targetValue: indicator.targetValue,
      rangeMin: indicator.targetRangeMin,
      rangeMax: indicator.targetRangeMax,
      tolerancePercent: 10,
      attainmentPercent: null,
      attainmentBarValue: 0,
      gapAbsolute: null,
      sentiment: 'neutral',
      statusLabel: 'Sem medição',
      monthsHitInYear: 0,
      monthsEvaluatedInYear: 0,
      goal: null,
      indicator,
    };
  }, [indicator, linkedGoal, entries, year, month]);

  const historical = useMemo(
    () => buildHistoricalGoalTrendSeries(item, entries, year, month, horizon),
    [item, entries, year, month, horizon]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          Meta:{' '}
          <strong className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {formatTargetSummary(item)}
          </strong>
          {historical.monthsEvaluated > 0 && (
            <>
              {' '}
              ·{' '}
              <span className="font-mono tabular-nums">
                {historical.monthsHit}/{historical.monthsEvaluated} meses no alvo
              </span>
            </>
          )}
        </span>
        {historical.slopePerMonth !== null && (
          <span
            className={`inline-flex items-center gap-0.5 font-mono tabular-nums font-semibold ${sentimentTextClass(
              historical.trendSentiment
            )}`}
          >
            {historical.trendDirection === 'up' && <ArrowUpRight className="w-3.5 h-3.5" />}
            {historical.trendDirection === 'down' && <ArrowDownRight className="w-3.5 h-3.5" />}
            Tendência:{' '}
            {formatSignedSlope(
              historical.slopePerMonth,
              item.unit,
              item.decimals,
              item.customUnit
            )}
          </span>
        )}
      </div>

      <div className="text-slate-500 dark:text-slate-400" style={{ height: heightPx }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={historical.points}
            margin={{ top: 6, right: 12, left: 0, bottom: 2 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.14} />
            <XAxis
              dataKey="label"
              tick={{ fill: 'currentColor', fontSize: 11 }}
              axisLine={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
              tickLine={false}
            />
            <YAxis
              width={72}
              tick={{ fill: 'currentColor', fontSize: 11 }}
              tickFormatter={(v) => formatCompactBR(Number(v), item.unit)}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              content={
                <TrendTooltip item={item} showTrendLine={true} showMovingAvg={false} />
              }
            />

            {item.direction === 'target_range' &&
              item.rangeMin !== null &&
              item.rangeMax !== null && (
                <ReferenceArea
                  y1={item.rangeMin}
                  y2={item.rangeMax}
                  fill="#10B981"
                  fillOpacity={0.12}
                />
              )}

            <Bar dataKey="realized" name="Realizado" radius={[4, 4, 0, 0]} maxBarSize={28}>
              {historical.points.map((pt) => (
                <Cell
                  key={pt.key}
                  fill={sentimentBarColor(pt.sentiment)}
                  fillOpacity={pt.isSelectedMonth ? 1 : 0.78}
                />
              ))}
            </Bar>

            {item.direction !== 'target_range' && (
              <Line
                type="monotone"
                dataKey="target"
                name="Meta"
                stroke="#6366F1"
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={{ r: 2, fill: '#6366F1' }}
                connectNulls
              />
            )}

            <Line
              type="linear"
              dataKey="trendLine"
              name="Tendência"
              stroke="#0EA5E9"
              strokeWidth={2}
              dot={false}
              connectNulls
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

/**
 * Compact standalone Recharts widget for comparing all active company Goals vs Actuals (% attainment)
 * inside customizable dashboard layouts.
 */
export const GoalsComparisonWidgetChart: React.FC<{
  goals: Goal[];
  indicators: Indicator[];
  entries: MonthlyEntry[];
  year: number;
  month: number;
  heightPx: number;
}> = ({ goals, indicators, entries, year, month, heightPx }) => {
  const items = useMemo(() => {
    const list = buildGoalComparisonItems(goals, indicators, entries, year, month, false);
    return list.length > 0
      ? list
      : buildGoalComparisonItems(goals, indicators, entries, year, month, true);
  }, [goals, indicators, entries, year, month]);

  if (items.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-400">
        Nenhuma meta ou indicador com valor-alvo definido nesta empresa.
      </div>
    );
  }

  return (
    <div className="text-slate-500 dark:text-slate-400" style={{ height: heightPx }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={items}
          layout="vertical"
          margin={{ top: 6, right: 18, left: 4, bottom: 4 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="currentColor"
            strokeOpacity={0.14}
            horizontal={false}
          />
          <XAxis
            type="number"
            domain={[0, (dataMax: number) => Math.max(115, Math.ceil(dataMax / 10) * 10)]}
            tickFormatter={(v) => `${v}%`}
            tick={{ fill: 'currentColor', fontSize: 11 }}
            axisLine={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="shortTitle"
            width={145}
            tick={{ fill: 'currentColor', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<ComparisonTooltip />} />
          <ReferenceLine x={100} stroke="#6366F1" strokeDasharray="4 4" strokeWidth={1.5} />
          <Bar dataKey="attainmentBarValue" name="Atingimento (%)" radius={[0, 5, 5, 0]} barSize={18}>
            {items.map((item) => (
              <Cell key={item.key} fill={sentimentBarColor(item.sentiment)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};
