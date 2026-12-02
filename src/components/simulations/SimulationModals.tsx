import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  GitCompare,
  Settings2,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type {
  GoalSeekResult,
  Indicator,
  SimulationIndicatorResult,
  SimulationScenario,
  SimulationVariable,
  VariableBehaviorRule,
  VariableBehaviorType,
} from '../../types';
import { runSimulation, solveReverseGoalSeek } from '../../utils/simulationEngine';
import { formatIndicatorValue, formatPercentBR } from '../../utils/brNumber';
import { SearchableSelect } from '../ui/SearchableSelect';
import { BrNumericInput } from '../ui/BrNumericInput';

/* ==========================================
   1. REVERSE GOAL SEEK MODAL
   ========================================== */
export const SimulationGoalSeekModal: React.FC<{
  open: boolean;
  indicators: Indicator[];
  baseValuesByCode: Record<string, number | null>;
  variables: SimulationVariable[];
  behaviorRules: VariableBehaviorRule[];
  onClose: () => void;
  onApplyVariable: (indicator: Indicator, requiredValue: number) => void;
}> = ({
  open,
  indicators,
  baseValuesByCode,
  variables,
  behaviorRules,
  onClose,
  onApplyVariable,
}) => {
  const inputIndicators = useMemo(
    () => indicators.filter((i) => !i.formula?.trim()),
    [indicators]
  );

  const [targetCode, setTargetCode] = useState(
    indicators.find((i) => i.code === 'EBITDA')?.code ||
      indicators.find((i) => i.formula)?.code ||
      indicators[0]?.code ||
      ''
  );
  const [adjustableCode, setAdjustableCode] = useState(
    inputIndicators.find((i) => i.code === 'FAT_BRUTO')?.code ||
      inputIndicators[0]?.code ||
      ''
  );
  const [desiredValue, setDesiredValue] = useState<number | null>(100000);
  const [minBound, setMinBound] = useState<number | null>(null);
  const [maxBound, setMaxBound] = useState<number | null>(null);
  const [result, setResult] = useState<GoalSeekResult | null>(null);

  if (!open) return null;

  const targetInd = indicators.find((i) => i.code === targetCode);
  const adjInd = indicators.find((i) => i.code === adjustableCode);

  const handleSolve = () => {
    if (!targetCode || !adjustableCode || desiredValue === null) return;
    const solved = solveReverseGoalSeek(
      indicators,
      baseValuesByCode,
      variables,
      {
        targetIndicatorCode: targetCode,
        desiredTargetValue: desiredValue,
        adjustableIndicatorCode: adjustableCode,
        minBound,
        maxBound,
      },
      behaviorRules
    );
    setResult(solved);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Simulação Reversa (Goal Seek) — Qual resultado preciso alcançar?
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              1. Indicador de resultado desejado
            </label>
            <SearchableSelect
              ariaLabel="Indicador desejado Goal Seek"
              clearable={false}
              value={targetCode}
              onChange={(v) => {
                setTargetCode(v);
                setResult(null);
              }}
              options={indicators.map((i) => ({
                value: i.code,
                label: i.name,
                description: `Atual: ${formatIndicatorValue(
                  baseValuesByCode[i.code] ?? null,
                  i.unit,
                  i.decimals,
                  i.customUnit
                )}`,
              }))}
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              2. Valor alvo que deseja atingir
            </label>
            <BrNumericInput
              ariaLabel="Valor alvo Goal Seek"
              unit={targetInd?.unit || 'currency'}
              decimals={targetInd?.decimals ?? 2}
              value={desiredValue}
              onConfirm={(v) => {
                setDesiredValue(v);
                setResult(null);
              }}
              placeholder="Informe o valor alvo..."
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              3. Variável ajustável para atingir esse resultado
            </label>
            <SearchableSelect
              ariaLabel="Variável ajustável Goal Seek"
              clearable={false}
              value={adjustableCode}
              onChange={(v) => {
                setAdjustableCode(v);
                setResult(null);
              }}
              options={inputIndicators.map((i) => ({
                value: i.code,
                label: i.name,
                description: `Atual: ${formatIndicatorValue(
                  baseValuesByCode[i.code] ?? null,
                  i.unit,
                  i.decimals,
                  i.customUnit
                )}`,
              }))}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Limite mínimo (opcional)
              </label>
              <BrNumericInput
                ariaLabel="Limite mínimo Goal Seek"
                unit={adjInd?.unit || 'currency'}
                decimals={adjInd?.decimals ?? 2}
                value={minBound}
                onConfirm={setMinBound}
                placeholder="Sem limite"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Limite máximo (opcional)
              </label>
              <BrNumericInput
                ariaLabel="Limite máximo Goal Seek"
                unit={adjInd?.unit || 'currency'}
                decimals={adjInd?.decimals ?? 2}
                value={maxBound}
                onConfirm={setMaxBound}
                placeholder="Sem limite"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSolve}
            className="w-full h-10 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
          >
            Calcular valor necessário
          </button>

          {result && (
            <div
              className={`p-4 rounded-xl border space-y-2 ${
                result.status === 'SOLVED'
                  ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                  : 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900'
              }`}
            >
              <div className="flex items-start gap-2">
                {result.status === 'SOLVED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="flex-1 space-y-1">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {result.status === 'SOLVED'
                      ? 'Solução matemática encontrada'
                      : result.status === 'OUT_OF_BOUNDS'
                      ? 'Solução fora dos limites definidos'
                      : result.status === 'NO_DEPENDENCY'
                      ? 'Sem dependência matemática'
                      : 'Sem solução válida'}
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {result.message}
                  </p>
                </div>
              </div>

              {result.requiredValue !== null && adjInd && (
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-black/5 dark:border-white/10">
                  <div>
                    <div className="text-[10px] text-slate-500">Valor Atual</div>
                    <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {formatIndicatorValue(
                        result.currentAdjustableValue,
                        adjInd.unit,
                        adjInd.decimals,
                        adjInd.customUnit
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Valor Necessário</div>
                    <div className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                      {formatIndicatorValue(
                        result.requiredValue,
                        adjInd.unit,
                        adjInd.decimals,
                        adjInd.customUnit
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Variação Exigida</div>
                    <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {result.pctDelta !== null
                        ? `${result.pctDelta > 0 ? '+' : ''}${formatPercentBR(result.pctDelta, 1)}`
                        : '—'}
                    </div>
                  </div>
                </div>
              )}

              {result.status === 'SOLVED' && result.requiredValue !== null && adjInd && (
                <button
                  type="button"
                  onClick={() => {
                    onApplyVariable(adjInd, result.requiredValue!);
                    onClose();
                  }}
                  className="w-full mt-2 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  Aplicar ajuste de {adjInd.name} no cenário atual
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   2. BEHAVIOR RULES MODAL (FIXED VS PROPORTIONAL)
   ========================================== */
export const BehaviorRulesModal: React.FC<{
  open: boolean;
  indicators: Indicator[];
  rules: VariableBehaviorRule[];
  onChangeRules: (next: VariableBehaviorRule[]) => void;
  onClose: () => void;
}> = ({ open, indicators, rules, onChangeRules, onClose }) => {
  if (!open) return null;

  const manualIndicators = indicators.filter((i) => !i.formula?.trim());
  const ruleMap = new Map(rules.map((r) => [r.indicatorCode, r]));

  const setRule = (code: string, behavior: VariableBehaviorType, refCode?: string) => {
    const filtered = rules.filter((r) => r.indicatorCode !== code);
    filtered.push({
      indicatorCode: code,
      behavior,
      referenceIndicatorCode: refCode,
      factor: 1,
    });
    onChangeRules(filtered);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Regras de Comportamento das Variáveis
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs">
          <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
            Configure quais variáveis permanecem <strong>fixas</strong> (ex.: Despesas Fixas não
            aumentam automaticamente quando o faturamento cresce) e quais variam{' '}
            <strong>proporcionalmente</strong> à receita, ao volume ou a outro indicador.
          </p>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {manualIndicators.map((ind) => {
              const current = ruleMap.get(ind.code)?.behavior || 'fixed';
              const refCode = ruleMap.get(ind.code)?.referenceIndicatorCode || '';
              return (
                <div
                  key={ind.id}
                  className="p-3 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white">{ind.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {ind.code} · {ind.category}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={current}
                      onChange={(e) =>
                        setRule(ind.code, e.target.value as VariableBehaviorType, refCode)
                      }
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="fixed">Fixa (não varia automaticamente)</option>
                      <option value="independent">Independente</option>
                      <option value="prop_revenue">Proporcional à Receita</option>
                      <option value="prop_volume">Proporcional ao Volume de Vendas</option>
                      <option value="prop_indicator">Proporcional a outro indicador</option>
                    </select>
                    {current === 'prop_indicator' && (
                      <select
                        value={refCode}
                        onChange={(e) => setRule(ind.code, 'prop_indicator', e.target.value)}
                        className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs max-w-[160px]"
                      >
                        <option value="">Selecionar...</option>
                        {indicators
                          .filter((x) => x.code !== ind.code)
                          .map((x) => (
                            <option key={x.code} value={x.code}>
                              {x.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   3. COMPARE SCENARIOS SIDE-BY-SIDE MODAL
   ========================================== */
export const CompareScenariosModal: React.FC<{
  open: boolean;
  scenarios: SimulationScenario[];
  indicators: Indicator[];
  baseValuesByCode: Record<string, number | null>;
  onClose: () => void;
}> = ({ open, scenarios, indicators, baseValuesByCode, onClose }) => {
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    scenarios.slice(0, 3).map((s) => s.id)
  );

  const compared = useMemo(() => {
    const picked = scenarios.filter((s) => selectedIds.includes(s.id));
    return picked.map((s) => {
      const snap =
        Object.keys(s.baselineSnapshot || {}).length > 0
          ? s.baselineSnapshot
          : baseValuesByCode;
      const run = runSimulation(indicators, snap, s.variables || [], s.behaviorRules || [], {
        conflictMode: s.conflictMode,
      });
      return { scenario: s, run };
    });
  }, [baseValuesByCode, indicators, scenarios, selectedIds]);

  if (!open) return null;

  const toggleId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-3), id]
    );
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Comparativo Lado a Lado de Cenários Salvos
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            {scenarios.map((s) => {
              const active = selectedIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleId(s.id)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                    active
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {s.name}
                </button>
              );
            })}
          </div>

          {compared.length === 0 ? (
            <div className="py-10 text-center text-slate-400">
              Selecione ao menos 1 cenário salvo acima para comparar.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-2.5 px-3 text-left font-semibold">Indicador</th>
                    <th className="py-2.5 px-3 text-right font-semibold text-slate-500">
                      Real (Base)
                    </th>
                    {compared.map((c) => (
                      <th
                        key={c.scenario.id}
                        className="py-2.5 px-3 text-right font-semibold text-indigo-700 dark:text-indigo-300"
                      >
                        {c.scenario.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {indicators
                    .filter((ind) => baseValuesByCode[ind.code] !== null && baseValuesByCode[ind.code] !== undefined)
                    .map((ind) => {
                      const vals = compared.map(
                        (c) => c.run.resultsByCode[ind.code]?.projectedValue ?? null
                      );
                      const numericVals = vals.filter((v): v is number => v !== null);
                      const bestVal =
                        numericVals.length > 0
                          ? ind.direction === 'lower_better'
                            ? Math.min(...numericVals)
                            : Math.max(...numericVals)
                          : null;

                      return (
                        <tr key={ind.id}>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                            {ind.name}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                            {formatIndicatorValue(
                              baseValuesByCode[ind.code] ?? null,
                              ind.unit,
                              ind.decimals,
                              ind.customUnit
                            )}
                          </td>
                          {compared.map((c, idx) => {
                            const val = vals[idx];
                            const isBest = bestVal !== null && val === bestVal && compared.length > 1;
                            return (
                              <td
                                key={c.scenario.id}
                                className={`py-2 px-3 text-right font-mono tabular-nums ${
                                  isBest
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-bold text-emerald-700 dark:text-emerald-300'
                                    : ''
                                }`}
                              >
                                {formatIndicatorValue(val, ind.unit, ind.decimals, ind.customUnit)}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==========================================
   4. TRANSFORM SCENARIO INTO PLANNING MODAL
   ========================================== */
export const TransformScenarioModal: React.FC<{
  open: boolean;
  scenarioName: string;
  variables: SimulationVariable[];
  indicators: Indicator[];
  resultsByCode: Record<string, SimulationIndicatorResult>;
  onClose: () => void;
  onConfirm: (payload: {
    scenarioName: string;
    objectives: { name: string; description: string; perspective: 'financeira' | 'clientes' | 'processos' | 'aprendizado' }[];
    goals: {
      name: string;
      indicatorId: number;
      initialValue: number;
      targetValue: number;
      direction: 'higher_better' | 'lower_better' | 'target_range';
    }[];
    actions: { title: string; what: string; why: string; indicatorId: number }[];
  }) => Promise<void>;
}> = ({
  open,
  scenarioName,
  variables,
  indicators,
  resultsByCode,
  onClose,
  onConfirm,
}) => {
  const activeVars = useMemo(() => variables.filter((v) => v.active), [variables]);
  const [includeObjective, setIncludeObjective] = useState(true);
  const [selectedGoalCodes, setSelectedGoalCodes] = useState<string[]>(() => {
    const defaults = ['EBITDA', 'MARGEM_CONTRIB_PCT', 'RECEITA_LIQUIDA'].filter(
      (c) => resultsByCode[c]?.projectedValue !== null
    );
    return defaults.length > 0 ? defaults : activeVars.slice(0, 2).map((v) => v.indicatorCode);
  });
  const [selectedActionVarIds, setSelectedActionVarIds] = useState<string[]>(() =>
    activeVars.map((v) => v.id)
  );
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const candidateGoalResults = Object.values(resultsByCode).filter(
    (r) =>
      r.baseValue !== null &&
      r.projectedValue !== null &&
      r.absDelta !== null &&
      Math.abs(r.absDelta) > 0.001
  );

  const toggleGoalCode = (code: string) => {
    setSelectedGoalCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };
  const toggleActionVar = (id: string) => {
    setSelectedActionVarIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const objectives = includeObjective
        ? [
            {
              name: `Executar cenário estratégico: ${scenarioName}`,
              description: `Objetivo gerado a partir da simulação "${scenarioName}" com ${activeVars.length} premissa(s) ativa(s).`,
              perspective: 'financeira' as const,
            },
          ]
        : [];

      const goals = candidateGoalResults
        .filter((r) => selectedGoalCodes.includes(r.code))
        .map((r) => ({
          name: `Alcançar ${r.name} projetado (${formatIndicatorValue(
            r.projectedValue,
            r.unit,
            r.decimals,
            r.customUnit
          )})`,
          indicatorId: r.indicatorId,
          initialValue: r.baseValue ?? 0,
          targetValue: r.projectedValue ?? 0,
          direction: r.direction,
        }));

      const actions = activeVars
        .filter((v) => selectedActionVarIds.includes(v.id))
        .map((v) => {
          const ind = indicators.find((i) => i.id === v.indicatorId);
          const res = ind ? resultsByCode[ind.code] : null;
          return {
            title: `Alavanca: ${ind?.name || v.indicatorCode} (${v.note || 'Executar premissa simulada'})`,
            what: `Implementar ações para levar ${ind?.name || v.indicatorCode} de ${formatIndicatorValue(
              res?.baseValue ?? null,
              ind?.unit || 'decimal',
              ind?.decimals ?? 2
            )} para ${formatIndicatorValue(
              res?.projectedValue ?? null,
              ind?.unit || 'decimal',
              ind?.decimals ?? 2
            )}.`,
            why: `Premissa crítica do cenário "${scenarioName}".`,
            indicatorId: v.indicatorId,
          };
        });

      await onConfirm({ scenarioName, objectives, goals, actions });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Transformar Cenário em Planejamento Estratégico
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <Compass className="w-4 h-4 shrink-0" />
            <span>
              Revise abaixo exatamente o que será criado nos módulos de <strong>BSC</strong>,{' '}
              <strong>Metas</strong> e <strong>Planos de Ação</strong>. Seus lançamentos mensais
              realizados <strong>nunca são alterados</strong>.
            </span>
          </div>

          {/* 1. Objective */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={includeObjective}
              onChange={(e) => setIncludeObjective(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-indigo-600"
            />
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Criar Objetivo Estratégico BSC
              </div>
              <div className="text-slate-500 mt-0.5">
                "Executar cenário estratégico: {scenarioName}" (Perspectiva Financeira)
              </div>
            </div>
          </label>

          {/* 2. Goals */}
          <div className="space-y-1.5">
            <div className="font-bold text-slate-700 dark:text-slate-300">
              Metas propostas com base nos valores projetados ({selectedGoalCodes.length} selecionadas)
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {candidateGoalResults.map((r) => (
                <label
                  key={r.code}
                  className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedGoalCodes.includes(r.code)}
                      onChange={() => toggleGoalCode(r.code)}
                      className="w-4 h-4 accent-indigo-600"
                    />
                    <span className="font-medium text-slate-900 dark:text-white truncate">
                      {r.name}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 shrink-0">
                    {formatIndicatorValue(r.baseValue, r.unit, r.decimals)} →{' '}
                    <strong>{formatIndicatorValue(r.projectedValue, r.unit, r.decimals)}</strong>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* 3. Actions */}
          <div className="space-y-1.5">
            <div className="font-bold text-slate-700 dark:text-slate-300">
              Planos de Ação 5W2H a partir das variáveis simuladas ({selectedActionVarIds.length}{' '}
              selecionados)
            </div>
            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {activeVars.map((v) => {
                const ind = indicators.find((i) => i.id === v.indicatorId);
                return (
                  <label
                    key={v.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedActionVarIds.includes(v.id)}
                        onChange={() => toggleActionVar(v.id)}
                        className="w-4 h-4 accent-indigo-600"
                      />
                      <span className="font-medium text-slate-900 dark:text-white truncate">
                        {ind?.name || v.indicatorCode}
                        {v.note ? ` — ${v.note}` : ''}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={
              busy ||
              (!includeObjective &&
                selectedGoalCodes.length === 0 &&
                selectedActionVarIds.length === 0)
            }
            onClick={handleConfirm}
            className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
          >
            {busy ? 'Criando planejamento...' : 'Confirmar e criar no planejamento'}
          </button>
        </div>
      </div>
    </div>
  );
};
