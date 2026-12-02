import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info } from 'lucide-react';
import type {
  Indicator,
  ProjectionBehavior,
  ProjectionConfig,
  SensitivityConfig,
  SimulationIndicatorResult,
  SimulationVariable,
  VariableBehaviorRule,
} from '../../types';
import {
  computeMultiMonthProjection,
  computeSensitivityMatrix,
  computeWaterfallSteps,
} from '../../utils/simulationEngine';
import {
  formatCompactBR,
  formatCurrencyBR,
  formatIndicatorValue,
  formatPercentBR,
} from '../../utils/brNumber';
import { SearchableSelect } from '../ui/SearchableSelect';
import { BrNumericInput } from '../ui/BrNumericInput';

/* ==========================================
   1. WATERFALL & IMPACT CHARTS PANEL
   ========================================== */
export const SimulationChartsPanel: React.FC<{
  indicators: Indicator[];
  baseValuesByCode: Record<string, number | null>;
  variables: SimulationVariable[];
  behaviorRules: VariableBehaviorRule[];
  conflictMode: 'keep_formula' | 'override_calculated';
  resultsByCode: Record<string, SimulationIndicatorResult>;
}> = ({
  indicators,
  baseValuesByCode,
  variables,
  behaviorRules,
  conflictMode,
  resultsByCode,
}) => {
  const defaultTarget =
    indicators.find((i) => i.code === 'EBITDA')?.code ||
    indicators.find((i) => i.code === 'LUCRO_LIQUIDO')?.code ||
    indicators.find((i) => i.formula)?.code ||
    indicators[0]?.code ||
    '';

  const [waterfallTarget, setWaterfallTarget] = useState(defaultTarget);
  const targetInd = indicators.find((i) => i.code === waterfallTarget) || indicators[0];

  const waterfallSteps = useMemo(() => {
    if (!waterfallTarget) return [];
    return computeWaterfallSteps(
      indicators,
      baseValuesByCode,
      variables,
      waterfallTarget,
      behaviorRules,
      conflictMode
    );
  }, [baseValuesByCode, behaviorRules, conflictMode, indicators, variables, waterfallTarget]);

  // Convert waterfall steps to stacked invisible-base + bar-height format for Recharts
  const waterfallData = useMemo(() => {
    return waterfallSteps.map((s) => {
      if (s.kind === 'base' || s.kind === 'total') {
        return {
          name: s.label.length > 22 ? s.label.slice(0, 20) + '…' : s.label,
          fullName: s.label,
          offset: Math.min(0, s.delta),
          barVal: Math.abs(s.delta),
          rawDelta: s.delta,
          endValue: s.cumulativeEnd,
          kind: s.kind,
        };
      }
      const low = Math.min(s.cumulativeStart, s.cumulativeEnd);
      const height = Math.abs(s.delta);
      return {
        name: s.label.length > 22 ? s.label.slice(0, 20) + '…' : s.label,
        fullName: s.label,
        offset: low,
        barVal: height,
        rawDelta: s.delta,
        endValue: s.cumulativeEnd,
        kind: s.delta >= 0 ? 'pos' : 'neg',
      };
    });
  }, [waterfallSteps]);

  // Comparative chart: key currency KPIs Real vs Projected
  const comparativeData = useMemo(() => {
    const priorityCodes = [
      'FAT_BRUTO',
      'RECEITA_LIQUIDA',
      'CMV',
      'MARGEM_CONTRIB',
      'DESPESAS_FIXAS',
      'EBITDA',
      'LUCRO_LIQUIDO',
    ];
    const picked = priorityCodes
      .map((c) => resultsByCode[c])
      .filter((r): r is SimulationIndicatorResult => Boolean(r && r.baseValue !== null));

    const list =
      picked.length >= 2
        ? picked
        : Object.values(resultsByCode)
            .filter((r) => r.unit === 'currency' && r.baseValue !== null)
            .slice(0, 6);

    return list.map((r) => ({
      name: r.name.length > 18 ? r.name.slice(0, 16) + '…' : r.name,
      fullName: r.name,
      Real: r.baseValue ?? 0,
      Projetado: r.projectedValue ?? 0,
    }));
  }, [resultsByCode]);

  // Margin comparison chart (% indicators)
  const marginData = useMemo(() => {
    return Object.values(resultsByCode)
      .filter((r) => r.unit === 'percent' && r.baseValue !== null)
      .slice(0, 6)
      .map((r) => ({
        name: r.name.length > 18 ? r.name.slice(0, 16) + '…' : r.name,
        fullName: r.name,
        Real: Number((r.baseValue ?? 0).toFixed(2)),
        Projetado: Number((r.projectedValue ?? 0).toFixed(2)),
        Meta: r.targetValue !== null ? Number(r.targetValue.toFixed(2)) : undefined,
      }));
  }, [resultsByCode]);

  // Break-even comparison (if fixed expenses & contribution margin % exist)
  const breakEven = useMemo(() => {
    const df = resultsByCode['DESPESAS_FIXAS'];
    const mc = resultsByCode['MARGEM_CONTRIB_PCT'];
    if (!df || !mc) return null;
    const realPe =
      df.baseValue !== null && mc.baseValue && mc.baseValue > 0
        ? df.baseValue / (mc.baseValue / 100)
        : null;
    const projPe =
      df.projectedValue !== null && mc.projectedValue && mc.projectedValue > 0
        ? df.projectedValue / (mc.projectedValue / 100)
        : null;
    if (realPe === null || projPe === null) return null;
    return { realPe, projPe, delta: projPe - realPe };
  }, [resultsByCode]);

  return (
    <div className="space-y-5">
      {/* 1. Waterfall Chart */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Gráfico de Cascata (Waterfall) — Composição do Impacto
            </h3>
            <p className="text-xs text-slate-500">
              Cada barra representa a contribuição sequencial exata de cada variável ativa (soma
              idêntica à variação total).
            </p>
          </div>
          <div className="w-60">
            <SearchableSelect
              ariaLabel="Indicador alvo do Waterfall"
              clearable={false}
              value={waterfallTarget}
              onChange={setWaterfallTarget}
              options={indicators.map((i) => ({
                value: i.code,
                label: i.name,
                description: i.code,
              }))}
            />
          </div>
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={waterfallData} margin={{ top: 12, right: 16, left: 8, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis
                tick={{ fontSize: 11 }}
                tickFormatter={(v) =>
                  targetInd?.unit === 'percent'
                    ? `${v}%`
                    : formatCompactBR(Number(v), targetInd?.unit || 'currency')
                }
              />
              <Tooltip
                formatter={(_value: unknown, _name: unknown, props: { payload?: { rawDelta?: number; endValue?: number; kind?: string } }) => {
                  const p = props?.payload;
                  if (!p || p.rawDelta === undefined) return ['—', ''];
                  const fmt = (val: number) =>
                    targetInd
                      ? formatIndicatorValue(val, targetInd.unit, targetInd.decimals, targetInd.customUnit)
                      : formatCurrencyBR(val);
                  if (p.kind === 'base') return [fmt(p.rawDelta), 'Base Atual'];
                  if (p.kind === 'total') return [fmt(p.rawDelta), 'Projetado Final'];
                  return [
                    `${p.rawDelta >= 0 ? '+' : ''}${fmt(p.rawDelta)} (Acum.: ${fmt(p.endValue || 0)})`,
                    'Impacto da variável',
                  ];
                }}
              />
              <ReferenceLine y={0} stroke="#94A3B8" />
              <Bar dataKey="offset" stackId="wf" fill="transparent" isAnimationActive={false} />
              <Bar dataKey="barVal" stackId="wf" radius={[6, 6, 0, 0]} maxBarSize={56}>
                {waterfallData.map((entry, idx) => {
                  const fill =
                    entry.kind === 'base'
                      ? '#64748B'
                      : entry.kind === 'total'
                      ? '#4F46E5'
                      : entry.kind === 'pos'
                      ? '#10B981'
                      : '#EF4444';
                  return <Cell key={idx} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 2. Comparative Real vs Projected & Margins Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <h4 className="font-display font-bold text-xs text-slate-900 dark:text-white">
            Comparativo Financeiro: Real vs Projetado
          </h4>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparativeData} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => formatCompactBR(Number(v), 'currency')} />
                <Tooltip formatter={(val) => formatCurrencyBR(Number(val ?? 0))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Real" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Projetado" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <h4 className="font-display font-bold text-xs text-slate-900 dark:text-white">
            Margens e Taxas (%): Real vs Projetado
          </h4>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={marginData} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `${v}%`} />
                <Tooltip formatter={(val) => formatPercentBR(Number(val ?? 0), 2)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Real" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Projetado" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 3. Break-Even Card */}
      {breakEven && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <div className="text-slate-500">Ponto de Equilíbrio Atual</div>
            <div className="text-lg font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              {formatCurrencyBR(breakEven.realPe)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Ponto de Equilíbrio Projetado</div>
            <div className="text-lg font-display font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-0.5">
              {formatCurrencyBR(breakEven.projPe)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Variação no Ponto de Equilíbrio</div>
            <div
              className={`text-lg font-display font-bold font-mono tabular-nums mt-0.5 ${
                breakEven.delta <= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {breakEven.delta > 0 ? '+' : ''}
              {formatCurrencyBR(breakEven.delta)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==========================================
   2. SENSITIVITY MATRIX (1D / 2D HEATMAP)
   ========================================== */
export const SimulationSensitivityPanel: React.FC<{
  indicators: Indicator[];
  baseValuesByCode: Record<string, number | null>;
  variables: SimulationVariable[];
  behaviorRules: VariableBehaviorRule[];
}> = ({ indicators, baseValuesByCode, variables, behaviorRules }) => {
  const inputIndicators = useMemo(
    () => indicators.filter((i) => !i.formula?.trim()),
    [indicators]
  );

  const [config, setConfig] = useState<SensitivityConfig>(() => ({
    targetIndicatorCode:
      indicators.find((i) => i.code === 'EBITDA')?.code ||
      indicators.find((i) => i.formula)?.code ||
      indicators[0]?.code ||
      '',
    xIndicatorCode:
      inputIndicators.find((i) => i.code === 'FAT_BRUTO')?.code ||
      inputIndicators[0]?.code ||
      '',
    xMode: 'pct',
    xMin: -10,
    xMax: 15,
    xSteps: 6,
    yIndicatorCode:
      inputIndicators.find((i) => i.code === 'CMV')?.code ||
      inputIndicators[1]?.code ||
      '',
    yMode: 'pct',
    yMin: -8,
    yMax: 8,
    ySteps: 5,
  }));

  const matrix = useMemo(() => {
    if (!config.targetIndicatorCode || !config.xIndicatorCode) return null;
    return computeSensitivityMatrix(
      indicators,
      baseValuesByCode,
      variables,
      config,
      behaviorRules
    );
  }, [baseValuesByCode, behaviorRules, config, indicators, variables]);

  const targetInd = indicators.find((i) => i.code === config.targetIndicatorCode);
  const xInd = indicators.find((i) => i.code === config.xIndicatorCode);
  const yInd = indicators.find((i) => i.code === config.yIndicatorCode);

  const fmtAxis = (v: number, mode: 'pct' | 'abs' | 'pp' | 'replace') => {
    if (mode === 'pct') return `${v > 0 ? '+' : ''}${v}%`;
    if (mode === 'pp') return `${v > 0 ? '+' : ''}${v} p.p.`;
    return `${v > 0 && mode === 'abs' ? '+' : ''}${formatCompactBR(v, 'decimal')}`;
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div>
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Indicador de resultado (Alvo)
          </label>
          <SearchableSelect
            ariaLabel="Indicador alvo sensibilidade"
            clearable={false}
            value={config.targetIndicatorCode}
            onChange={(v) => setConfig((c) => ({ ...c, targetIndicatorCode: v }))}
            options={indicators.map((i) => ({ value: i.code, label: i.name, description: i.code }))}
          />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Variável Eixo X (Colunas)
          </label>
          <SearchableSelect
            ariaLabel="Variável eixo X"
            clearable={false}
            value={config.xIndicatorCode}
            onChange={(v) => setConfig((c) => ({ ...c, xIndicatorCode: v }))}
            options={inputIndicators.map((i) => ({ value: i.code, label: i.name, description: i.code }))}
          />
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <BrNumericInput
              ariaLabel="X mínimo"
              unit="decimal"
              decimals={1}
              value={config.xMin}
              onConfirm={(v) => {
                if (v !== null) setConfig((c) => ({ ...c, xMin: v }));
              }}
              placeholder="Min"
            />
            <BrNumericInput
              ariaLabel="X máximo"
              unit="decimal"
              decimals={1}
              value={config.xMax}
              onConfirm={(v) => {
                if (v !== null) setConfig((c) => ({ ...c, xMax: v }));
              }}
              placeholder="Max"
            />
          </div>
          <select
            value={config.xMode}
            onChange={(e) =>
              setConfig((c) => ({ ...c, xMode: e.target.value as SensitivityConfig['xMode'] }))
            }
            className="mt-1.5 w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="pct">Variação percentual (%)</option>
            <option value="pp">Pontos percentuais (p.p.)</option>
            <option value="abs">Variação absoluta</option>
          </select>
        </div>
        <div>
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Variável Eixo Y (Opcional — 2D)
          </label>
          <SearchableSelect
            ariaLabel="Variável eixo Y"
            placeholder="Nenhuma (análise 1D)"
            value={config.yIndicatorCode || ''}
            onChange={(v) => setConfig((c) => ({ ...c, yIndicatorCode: v || undefined }))}
            options={inputIndicators
              .filter((i) => i.code !== config.xIndicatorCode)
              .map((i) => ({ value: i.code, label: i.name, description: i.code }))}
          />
          {config.yIndicatorCode && (
            <>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <BrNumericInput
                  ariaLabel="Y mínimo"
                  unit="decimal"
                  decimals={1}
                  value={config.yMin ?? -8}
                  onConfirm={(v) => {
                    if (v !== null) setConfig((c) => ({ ...c, yMin: v }));
                  }}
                  placeholder="Min"
                />
                <BrNumericInput
                  ariaLabel="Y máximo"
                  unit="decimal"
                  decimals={1}
                  value={config.yMax ?? 8}
                  onConfirm={(v) => {
                    if (v !== null) setConfig((c) => ({ ...c, yMax: v }));
                  }}
                  placeholder="Max"
                />
              </div>
              <select
                value={config.yMode || 'pct'}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, yMode: e.target.value as SensitivityConfig['xMode'] }))
                }
                className="mt-1.5 w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="pct">Variação percentual (%)</option>
                <option value="pp">Pontos percentuais (p.p.)</option>
                <option value="abs">Variação absoluta</option>
              </select>
            </>
          )}
        </div>
      </div>

      {/* Heatmap Table */}
      {matrix && targetInd && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              Mapa de Calor: {targetInd.name} ({xInd?.name}
              {yInd ? ` × ${yInd.name}` : ''})
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded bg-emerald-500/25 border border-emerald-500" />
                Atinge meta / Melhor
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded bg-rose-500/25 border border-rose-500" />
                Déficit / Crítico
              </span>
            </div>
          </div>

          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th className="p-2 text-left bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold">
                  {yInd ? `${yInd.name} \\ ${xInd?.name}` : xInd?.name}
                </th>
                {matrix.xValues.map((xv) => (
                  <th
                    key={xv}
                    className="p-2 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                  >
                    {fmtAxis(xv, config.xMode)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.cells.map((row, rIdx) => (
                <tr key={rIdx}>
                  <td className="p-2 font-mono font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    {yInd ? fmtAxis(matrix.yValues[rIdx], config.yMode || 'pct') : targetInd.name}
                  </td>
                  {row.map((cell, cIdx) => {
                    const isBest =
                      matrix.bestCell &&
                      cell.resultValue !== null &&
                      cell.resultValue === matrix.bestCell.resultValue;
                    const bg = cell.isDeficit
                      ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                      : cell.hitsTarget
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200'
                      : cell.sentiment === 'positive'
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-slate-800 dark:text-slate-100'
                      : cell.sentiment === 'critical'
                      ? 'bg-amber-50 dark:bg-amber-950/30 text-slate-800 dark:text-slate-100'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300';

                    return (
                      <td
                        key={cIdx}
                        className={`p-2 text-center font-mono tabular-nums border border-slate-200 dark:border-slate-700 ${bg} ${
                          isBest ? 'ring-2 ring-inset ring-emerald-600 font-bold' : ''
                        }`}
                      >
                        {formatIndicatorValue(
                          cell.resultValue,
                          targetInd.unit,
                          targetInd.decimals,
                          targetInd.customUnit
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* ==========================================
   3. MULTI-MONTH PROJECTION PANEL
   ========================================== */
export const SimulationProjectionPanel: React.FC<{
  indicators: Indicator[];
  baseValuesByCode: Record<string, number | null>;
  variables: SimulationVariable[];
  behaviorRules: VariableBehaviorRule[];
  projectionConfig: ProjectionConfig;
  onChangeProjectionConfig: (next: ProjectionConfig) => void;
}> = ({
  indicators,
  baseValuesByCode,
  variables,
  behaviorRules,
  projectionConfig,
  onChangeProjectionConfig,
}) => {
  const [chartCode, setChartCode] = useState(
    indicators.find((i) => i.code === 'EBITDA')?.code ||
      indicators.find((i) => i.code === 'RECEITA_LIQUIDA')?.code ||
      indicators[0]?.code ||
      ''
  );

  const projection = useMemo(
    () =>
      computeMultiMonthProjection(
        indicators,
        baseValuesByCode,
        variables,
        projectionConfig,
        behaviorRules
      ),
    [baseValuesByCode, behaviorRules, indicators, projectionConfig, variables]
  );

  const selectedInd = indicators.find((i) => i.code === chartCode) || indicators[0];

  const chartData = useMemo(
    () =>
      projection.months.map((pt) => ({
        label: pt.label,
        Valor: pt.valuesByCode[chartCode] ?? 0,
        Base: baseValuesByCode[chartCode] ?? 0,
      })),
    [baseValuesByCode, chartCode, projection.months]
  );

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-end gap-3 text-xs">
        <div>
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Horizonte de projeção
          </label>
          <div className="flex items-center gap-1">
            {[1, 3, 6, 12, 24].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() =>
                  onChangeProjectionConfig({ ...projectionConfig, horizonMonths: m })
                }
                className={`h-9 px-3 rounded-lg border font-semibold cursor-pointer ${
                  projectionConfig.horizonMonths === m
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {m}M
              </button>
            ))}
          </div>
        </div>

        <div className="w-52">
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Curva temporal padrão
          </label>
          <select
            value={projectionConfig.defaultBehavior}
            onChange={(e) =>
              onChangeProjectionConfig({
                ...projectionConfig,
                defaultBehavior: e.target.value as ProjectionBehavior,
              })
            }
            className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="constant">Constante (mesmo impacto/mês)</option>
            <option value="progressive_ramp">Implementação progressiva (rampa)</option>
            <option value="compound_pct">Crescimento percentual composto</option>
            <option value="linear_step">Crescimento linear mensal</option>
            <option value="seasonal">Sazonal (curva anual)</option>
            <option value="one_time_shock">Evento / Choque pontual (Mês 1)</option>
          </select>
        </div>

        <div className="flex-1 min-w-[200px]">
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Indicador exibido no gráfico
          </label>
          <SearchableSelect
            ariaLabel="Indicador projeção"
            clearable={false}
            value={chartCode}
            onChange={setChartCode}
            options={indicators.map((i) => ({ value: i.code, label: i.name, description: i.code }))}
          />
        </div>
      </div>

      {/* Info banner about Flow vs Position */}
      <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/60 text-xs text-indigo-900 dark:text-indigo-200 flex items-start gap-2">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600" />
        <span>
          <strong>Regra de consolidação:</strong> indicadores de <em>fluxo</em> (Receita, CMV,
          EBITDA) são somados no horizonte; indicadores de <em>posição/saldo</em> (Estoque, Saldo
          de Caixa, Base de Clientes) exibem apenas a <strong>posição final</strong> e nunca são
          somados; percentuais são recalculados sobre os acumulados.
        </span>
      </div>

      {/* Evolution Chart */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <h4 className="font-display font-bold text-xs text-slate-900 dark:text-white mb-3">
          Evolução Projetada ({projection.horizonMonths} meses) — {selectedInd?.name}
        </h4>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 16, left: 8, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis
                tick={{ fontSize: 11 }}
                tickFormatter={(v) =>
                  selectedInd?.unit === 'percent'
                    ? `${v}%`
                    : formatCompactBR(Number(v), selectedInd?.unit || 'currency')
                }
              />
              <Tooltip
                formatter={(val) => {
                  const num = Number(val ?? 0);
                  return selectedInd
                    ? formatIndicatorValue(num, selectedInd.unit, selectedInd.decimals, selectedInd.customUnit)
                    : formatCurrencyBR(num);
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Area
                type="monotone"
                dataKey="Valor"
                name="Projetado"
                stroke="#6366F1"
                fill="#6366F1"
                fillOpacity={0.18}
                strokeWidth={2.5}
              />
              <Area
                type="monotone"
                dataKey="Base"
                name="Base Atual"
                stroke="#94A3B8"
                fill="transparent"
                strokeDasharray="5 5"
                strokeWidth={1.5}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Summary Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2.5 px-3 text-left font-semibold">Indicador</th>
              <th className="py-2.5 px-3 text-left font-semibold">Natureza</th>
              <th className="py-2.5 px-3 text-right font-semibold">Média Mensal</th>
              <th className="py-2.5 px-3 text-right font-semibold">Posição Final (Mês {projection.horizonMonths})</th>
              <th className="py-2.5 px-3 text-right font-semibold">Acumulado ({projection.horizonMonths}M)</th>
              <th className="py-2.5 px-3 text-right font-semibold">Anualizado (Mês 1 × 12)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {indicators
              .filter((ind) => baseValuesByCode[ind.code] !== null && baseValuesByCode[ind.code] !== undefined)
              .map((ind) => {
                const sum = projection.summariesByCode[ind.code];
                if (!sum) return null;
                const fmt = (v: number | null) =>
                  formatIndicatorValue(v, ind.unit, ind.decimals, ind.customUnit);
                return (
                  <tr key={ind.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                      {ind.name}
                    </td>
                    <td className="py-2 px-3">
                      {sum.isPositionIndicator ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                          Posição (não soma)
                        </span>
                      ) : sum.isFlowIndicator ? (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold">
                          Fluxo
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
                          Taxa / Índice
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {fmt(sum.averageMonthly)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-indigo-700 dark:text-indigo-300">
                      {fmt(sum.finalMonthValue)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {sum.accumulatedTotal !== null ? fmt(sum.accumulatedTotal) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                      {sum.simpleAnnualized !== null ? fmt(sum.simpleAnnualized) : '—'}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
