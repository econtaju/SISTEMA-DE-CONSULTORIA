import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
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
  Calculator,
  History,
  Minus,
  X,
} from 'lucide-react';
import type { EntryHistoryItem, Indicator, MonthlyEntry } from '../../types';
import { apiFetch } from '../../services/api';
import {
  MONTHS_PT_SHORT,
  formatCompactBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../../utils/brNumber';
import {
  aggregateIndicatorValues,
  evaluateTargetSentiment,
  evaluateVariationSentiment,
} from '../../utils/analyticsEngine';
import { formatFormulaHuman } from '../../utils/formulaEngine';

interface IndicatorHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  companyId: number;
  indicator: Indicator | null;
  allIndicators: Indicator[];
  year: number;
  selectedMonth?: number;
  entriesOverride?: MonthlyEntry[];
}

const AGGREGATION_DESCRIPTIONS: Record<Indicator['aggregation'], string> = {
  sum: 'Soma acumulada dos 12 meses',
  avg: 'Média dos meses lançados',
  last: 'Último mês lançado (posição)',
  min: 'Menor valor no período',
  max: 'Maior valor no período',
  formula_recalc: 'Fórmula recalculada sobre acumulados',
};

export const IndicatorHistoryDrawer: React.FC<IndicatorHistoryDrawerProps> = ({
  open,
  onClose,
  companyId,
  indicator,
  allIndicators,
  year,
  selectedMonth,
  entriesOverride,
}) => {
  const [tab, setTab] = useState<'monthly' | 'audit'>('monthly');
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [history, setHistory] = useState<EntryHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !indicator) return;
    setTab('monthly');
    let cancelled = false;
    setLoading(true);
    const promises: [Promise<EntryHistoryItem[]>, Promise<MonthlyEntry[]>] = [
      apiFetch<EntryHistoryItem[]>(
        `/api/companies/${companyId}/entries/history?indicatorId=${indicator.id}`
      ),
      entriesOverride
        ? Promise.resolve(entriesOverride)
        : apiFetch<MonthlyEntry[]>(`/api/companies/${companyId}/entries?year=${year}`),
    ];
    Promise.all(promises)
      .then(([histRows, entRows]) => {
        if (cancelled) return;
        setHistory(histRows);
        setEntries(entRows.filter((e) => e.year === year));
      })
      .catch(() => {
        if (!cancelled) {
          setHistory([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, indicator, companyId, year, entriesOverride]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const codeToName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const i of allIndicators) map[i.code] = i.name;
    return map;
  }, [allIndicators]);

  const monthlySeries = useMemo(() => {
    if (!indicator) return [];
    const byMonth = new Map<number, MonthlyEntry>();
    for (const e of entries) {
      if (e.indicatorId === indicator.id) byMonth.set(e.month, e);
    }

    let prevValue: number | null = null;
    return MONTHS_PT_SHORT.map((label, idx) => {
      const m = idx + 1;
      const entry = byMonth.get(m);
      const val = entry ? entry.value : null;
      let momDelta: number | null = null;
      let momPct: number | null = null;
      if (val !== null && prevValue !== null) {
        momDelta = val - prevValue;
        if (Math.abs(prevValue) > 0.00001) {
          momPct = (momDelta / Math.abs(prevValue)) * 100;
        }
      }
      const momSentiment = evaluateVariationSentiment(
        val,
        prevValue,
        indicator.direction,
        indicator.targetRangeMin,
        indicator.targetRangeMax
      );
      const targetSentiment = evaluateTargetSentiment(
        val,
        indicator.targetValue,
        indicator.direction,
        indicator.targetRangeMin,
        indicator.targetRangeMax
      );
      if (val !== null) prevValue = val;
      return {
        month: m,
        label: `${label}/${String(year).slice(-2)}`,
        shortLabel: label,
        value: val,
        target: indicator.targetValue,
        momDelta,
        momPct,
        momSentiment,
        targetSentiment,
        notes: entry?.notes || '',
        source: entry?.source || '',
        updatedAt: entry?.updatedAt || '',
      };
    });
  }, [indicator, entries, year]);

  const ytdConsolidated = useMemo(() => {
    if (!indicator) return null;
    if (indicator.aggregation === 'formula_recalc') {
      const aggByCode: Record<string, number | null> = {};
      for (const ind of allIndicators) {
        if (ind.aggregation === 'formula_recalc') continue;
        const vals = Array.from({ length: 12 }, (_, idx) => {
          const found = entries.find((e) => e.indicatorId === ind.id && e.month === idx + 1);
          return found ? found.value : null;
        });
        aggByCode[ind.code] = aggregateIndicatorValues(ind, vals);
      }
      return aggregateIndicatorValues(
        indicator,
        monthlySeries.map((p) => p.value),
        allIndicators,
        aggByCode
      );
    }
    return aggregateIndicatorValues(
      indicator,
      monthlySeries.map((p) => p.value)
    );
  }, [indicator, allIndicators, entries, monthlySeries]);

  if (!open || !indicator) return null;

  const isCalc = indicator.type === 'calculated' && Boolean(indicator.formula);
  const filledCount = monthlySeries.filter((p) => p.value !== null).length;
  const activeMonthPoint =
    selectedMonth ? monthlySeries.find((p) => p.month === selectedMonth) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/45"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Histórico e evolução — ${indicator.name}`}
        className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isCalc && <Calculator className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />}
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
                {indicator.name}
              </h2>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono">{indicator.code}</span>
              <span aria-hidden="true">·</span>
              <span>{indicator.category}</span>
              <span aria-hidden="true">·</span>
              <span>{AGGREGATION_DESCRIPTIONS[indicator.aggregation]}</span>
            </div>
            {isCalc && indicator.formula && (
              <div className="mt-1.5 text-xs font-mono text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40 rounded-md px-2.5 py-1 inline-block">
                = {formatFormulaHuman(indicator.formula, codeToName)}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de histórico"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* KPI summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Consolidado {year}</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-bold text-indigo-700 dark:text-indigo-300">
                {formatIndicatorValue(ytdConsolidated, indicator.unit, indicator.decimals, indicator.customUnit)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeMonthPoint ? `Mês (${activeMonthPoint.label})` : 'Último valor'}
              </div>
              <div className="mt-1 font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                {formatIndicatorValue(
                  activeMonthPoint?.value ??
                    [...monthlySeries].reverse().find((p) => p.value !== null)?.value ??
                    null,
                  indicator.unit,
                  indicator.decimals,
                  indicator.customUnit
                )}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Meta referência</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-700 dark:text-slate-200">
                {formatIndicatorValue(indicator.targetValue, indicator.unit, indicator.decimals, indicator.customUnit)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Preenchimento</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                {filledCount} / 12 meses
              </div>
            </div>
          </div>

          {/* 12-Month Evolution Chart */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-xs font-bold text-slate-800 dark:text-slate-200">
                Evolução mensal ({year}) — Realizado vs Meta
              </h3>
              <span className="text-[11px] text-slate-400">
                {indicator.direction === 'lower_better'
                  ? 'Quanto menor, melhor'
                  : indicator.direction === 'target_range'
                    ? 'Faixa ideal'
                    : 'Quanto maior, melhor'}
              </span>
            </div>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={monthlySeries} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                  <XAxis dataKey="shortLabel" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    width={64}
                    tickFormatter={(v) => formatCompactBR(Number(v), indicator.unit)}
                  />
                  <Tooltip
                    formatter={(val, name) => [
                      formatIndicatorValue(
                        typeof val === 'number' ? val : null,
                        indicator.unit,
                        indicator.decimals,
                        indicator.customUnit
                      ),
                      String(name ?? ''),
                    ]}
                  />
                  {indicator.unit === 'percent' ? (
                    <Line
                      type="monotone"
                      dataKey="value"
                      name="Realizado"
                      stroke="#4F46E5"
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: '#4F46E5' }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  ) : (
                    <Bar
                      dataKey="value"
                      name="Realizado"
                      fill="#4F46E5"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  )}
                  {indicator.targetValue !== null && (
                    <ReferenceLine
                      y={indicator.targetValue}
                      stroke="#10B981"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Segmented Tabs */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit">
            <button
              type="button"
              onClick={() => setTab('monthly')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'monthly'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Detalhamento mensal ({filledCount}/12)
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'audit'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Histórico de alterações ({history.length})</span>
            </button>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-400">Carregando histórico...</div>
          ) : tab === 'monthly' ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2.5 px-3 font-semibold">Mês</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Realizado</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Variação m/m</th>
                    <th className="py-2.5 px-3 font-semibold">Observação / Fonte</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {monthlySeries.map((pt) => {
                    const isSelected = selectedMonth === pt.month;
                    const deltaColor =
                      pt.momSentiment === 'positive'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : pt.momSentiment === 'critical'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-400';
                    return (
                      <tr
                        key={pt.month}
                        className={
                          isSelected
                            ? 'bg-indigo-50/50 dark:bg-indigo-950/25'
                            : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                        }
                      >
                        <td className="py-2 px-3 font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {pt.label}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatIndicatorValue(
                            pt.value,
                            indicator.unit,
                            indicator.decimals,
                            indicator.customUnit
                          )}
                        </td>
                        <td className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${deltaColor}`}>
                          {pt.momDelta !== null ? (
                            <span className="inline-flex items-center justify-end gap-0.5">
                              {pt.momDelta > 0 ? (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              ) : pt.momDelta < 0 ? (
                                <ArrowDownRight className="w-3.5 h-3.5" />
                              ) : (
                                <Minus className="w-3 h-3" />
                              )}
                              {pt.momPct !== null
                                ? `${pt.momDelta > 0 ? '+' : ''}${formatPercentBR(pt.momPct, 1)}`
                                : formatIndicatorValue(pt.momDelta, indicator.unit, indicator.decimals)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400">
                          {pt.notes ? (
                            <span className="text-slate-700 dark:text-slate-200">{pt.notes}</span>
                          ) : pt.source ? (
                            <span>{pt.source}</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : history.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500">
              Nenhuma edição manual registrada ainda no log de auditoria deste indicador.
            </div>
          ) : (
            <div className="space-y-2.5">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-slate-500">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {MONTHS_PT_SHORT[h.month - 1]}/{h.year}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{h.changedBy || 'Consultor'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px]">{h.createdAt}</span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      <span>
                        {formatIndicatorValue(
                          h.oldValue,
                          indicator.unit,
                          indicator.decimals,
                          indicator.customUnit
                        )}
                      </span>
                      <span className="mx-2 text-slate-400">→</span>
                      <span className="font-bold text-indigo-700 dark:text-indigo-300">
                        {formatIndicatorValue(
                          h.newValue,
                          indicator.unit,
                          indicator.decimals,
                          indicator.customUnit
                        )}
                      </span>
                    </div>
                    {h.notes && (
                      <p className="text-slate-600 dark:text-slate-400">{h.notes}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
