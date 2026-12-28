import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Database,
  GripHorizontal,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type {
  CalcCardData,
  CalcCardOperation,
  CalcFormat,
  CompanyIndicatorSnapshot,
  MindMapNode,
} from '../../types';
import {
  formatCalcValue,
  indicatorUnitToCalcFormat,
  parseLocalizedNumber,
  type EvaluatedCalcCard,
} from '../../utils/calcEngine';
import { ScientificCalculatorView } from './ScientificCalculatorView';

interface CalcCardNodeViewProps {
  node: MindMapNode;
  selected: boolean;
  evaluated: EvaluatedCalcCard;
  indicatorSnapshots: CompanyIndicatorSnapshot[];
  onUpdateNode: (id: string, patch: Partial<MindMapNode>) => void;
  onCreateConnectedCalcCard: (sourceId: string) => void;
  onSpawnCalcValueCard?: (
    sourceId: string,
    value: number,
    label: string,
    format: Exclude<CalcFormat, 'auto' | 'text'>
  ) => void;
}

const OP_BUTTONS: { id: CalcCardOperation; label: string; title: string }[] = [
  { id: 'sum', label: '+', title: 'Somar cards conectados' },
  { id: 'subtract', label: '−', title: 'Subtrair cards conectados (A − B)' },
  { id: 'multiply', label: '×', title: 'Multiplicar cards conectados' },
  { id: 'divide', label: '÷', title: 'Dividir cards conectados (A ÷ B)' },
  { id: 'percent_of', label: '%', title: 'Percentual (A ÷ B em %)' },
  { id: 'percent_change', label: 'Var%', title: 'Variação % (B vs A)' },
  { id: 'formula', label: 'fx', title: 'Fórmula livre com códigos (ex.: =V1*15%)' },
];

export const CalcCardNodeView: React.FC<CalcCardNodeViewProps> = ({
  node,
  selected,
  evaluated,
  indicatorSnapshots,
  onUpdateNode,
  onCreateConnectedCalcCard,
  onSpawnCalcValueCard,
}) => {
  if (node.calcData?.mode === 'scientific') {
    return (
      <ScientificCalculatorView
        node={node}
        selected={selected}
        onUpdateNode={onUpdateNode}
        onSpawnValueCard={onSpawnCalcValueCard}
      />
    );
  }

  const data: CalcCardData = node.calcData || {
    code: 'V1',
    value: 0,
    operation: 'manual',
    format: 'currency',
    stepPct: 10,
  };

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.label);
  const [editingValue, setEditingValue] = useState(false);
  const [valueDraft, setValueDraft] = useState('');
  const [formulaDraft, setFormulaDraft] = useState(data.formula || '');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  useEffect(() => {
    setTitleDraft(node.label);
  }, [node.label]);

  useEffect(() => {
    setFormulaDraft(data.formula || '');
  }, [data.formula]);

  const updateCalc = (patch: Partial<CalcCardData>, nodePatch?: Partial<MindMapNode>) => {
    onUpdateNode(node.id, {
      ...nodePatch,
      calcData: { ...data, ...patch },
    });
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const clean = titleDraft.trim() || `Valor ${data.code}`;
    if (clean !== node.label) {
      onUpdateNode(node.id, { label: clean });
    }
  };

  const startValueEdit = () => {
    if (data.operation !== 'manual') return;
    if (data.value === null) {
      setValueDraft('');
    } else if (data.format === 'percent') {
      setValueDraft(String(Number((data.value * 100).toFixed(2))));
    } else {
      setValueDraft(String(data.value));
    }
    setEditingValue(true);
  };

  const commitValueEdit = () => {
    setEditingValue(false);
    const trimmed = valueDraft.trim();
    if (!trimmed) {
      updateCalc({ value: 0 });
      return;
    }
    const parsed = parseLocalizedNumber(trimmed);
    if (!parsed) return;
    // If card is percent format and user typed "15" without '%', store 0.15
    const nextVal =
      data.format === 'percent' && !parsed.isPercent ? parsed.value / 100 : parsed.value;
    updateCalc({ value: nextVal });
  };

  const nudgeValue = (pctDelta: number) => {
    if (data.operation !== 'manual') return;
    const base = data.value ?? 0;
    const next =
      data.format === 'percent'
        ? Number((base + pctDelta / 100).toFixed(4))
        : Number((base * (1 + pctDelta / 100)).toFixed(2));
    updateCalc({ value: next });
  };

  const applyIndicator = (ind: CompanyIndicatorSnapshot) => {
    setPickerOpen(false);
    setPickerSearch('');
    const fmt = indicatorUnitToCalcFormat(ind.unit);
    const rawVal = ind.latestValue ?? 0;
    const storedVal = fmt === 'percent' ? rawVal / 100 : rawVal;
    updateCalc(
      {
        operation: 'manual',
        value: storedVal,
        format: fmt,
        decimals: ind.decimals,
        sourceIndicatorId: ind.id,
        sourceLabel: ind.name,
        sourcePeriod: ind.latestPeriod,
        sourceValue: storedVal,
      },
      { label: ind.name }
    );
  };

  const filteredIndicators = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return indicatorSnapshots;
    return indicatorSnapshots.filter(
      (i) => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)
    );
  }, [indicatorSnapshots, pickerSearch]);

  const accent = node.color || '#C99D2E';
  const isCalculatedMode = data.operation !== 'manual' || evaluated.inputCount > 0;
  const isPositiveChange =
    data.operation === 'percent_change' &&
    evaluated.numericValue !== null &&
    evaluated.numericValue > 0;
  const isNegativeChange =
    data.operation === 'percent_change' &&
    evaluated.numericValue !== null &&
    evaluated.numericValue < 0;

  return (
    <div
      data-calc-card="true"
      data-calc-code={data.code}
      data-calc-op={data.operation}
      className="w-full min-w-[228px] rounded-xl bg-white dark:bg-[#0D0D11] border text-slate-900 dark:text-slate-100 shadow-sm relative transition-shadow"
      style={{
        borderColor: selected ? accent : undefined,
        boxShadow: selected ? `0 0 0 2px ${accent}55` : undefined,
      }}
    >
      {/* Draggable Header */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#14141A] rounded-t-xl flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span
            className="font-mono text-[11px] font-bold shrink-0"
            style={{ color: accent }}
          >
            {data.code}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(node.label);
                  setEditingTitle(false);
                }
              }}
              className="nodrag nopan flex-1 min-w-0 bg-white dark:bg-[#0D0D11] border border-[#C99D2E] rounded px-1 py-0.5 text-xs font-semibold outline-none"
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingTitle(true);
              }}
              title="Duplo clique para renomear"
              className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100"
            >
              {node.label}
            </span>
          )}
        </div>

        <button
          type="button"
          data-calc-spawn-next
          onClick={(e) => {
            e.stopPropagation();
            onCreateConnectedCalcCard(node.id);
          }}
          title="Criar card de resultado conectado por seta"
          className="nodrag nopan p-1 rounded-md text-slate-400 hover:text-[#C99D2E] hover:bg-[#C99D2E]/10 cursor-pointer shrink-0"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Body: Hero Tabular Metric + Interactive Controls */}
      <div className="nodrag nopan p-3 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          {editingValue ? (
            <input
              type="text"
              autoFocus
              data-calc-value-input
              value={valueDraft}
              onChange={(e) => setValueDraft(e.target.value)}
              onBlur={commitValueEdit}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitValueEdit();
                if (e.key === 'Escape') setEditingValue(false);
              }}
              className="w-full font-mono tabular-nums text-xl font-bold bg-slate-50 dark:bg-[#08090D] border border-[#C99D2E] rounded-lg px-2 py-1 text-slate-900 dark:text-white outline-none"
            />
          ) : (
            <button
              type="button"
              data-calc-display-value
              onClick={startValueEdit}
              title={
                data.operation === 'manual'
                  ? 'Clique para digitar um novo valor'
                  : evaluated.summary
              }
              className={`text-left font-mono tabular-nums text-2xl font-bold tracking-tight truncate ${
                data.operation === 'manual' ? 'cursor-text hover:opacity-80' : 'cursor-default'
              } ${
                evaluated.error
                  ? 'text-rose-600 dark:text-rose-400'
                  : isPositiveChange
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : isNegativeChange
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {isPositiveChange && !evaluated.displayValue.startsWith('+') ? '+' : ''}
              {evaluated.displayValue}
            </button>
          )}
        </div>

        {/* Formula Input when in 'formula' mode */}
        {data.operation === 'formula' && (
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#08090D] px-2 py-1 focus-within:border-[#C99D2E]">
            <Calculator className="w-3 h-3 text-[#C99D2E] shrink-0" />
            <input
              type="text"
              data-calc-formula-input
              value={formulaDraft}
              onChange={(e) => setFormulaDraft(e.target.value)}
              onBlur={() => updateCalc({ formula: formulaDraft.trim() })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  updateCalc({ formula: formulaDraft.trim() });
                  (e.target as HTMLInputElement).blur();
                }
              }}
              placeholder="=V1+V2 ou =V1*15%"
              className="flex-1 min-w-0 bg-transparent font-mono text-xs text-slate-900 dark:text-white outline-none"
            />
          </div>
        )}

        {/* Quiet Trace / Origin Line */}
        {evaluated.summary && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="truncate font-mono">{evaluated.summary}</span>
            {data.sourceIndicatorId &&
              data.sourceValue !== undefined &&
              data.value !== data.sourceValue && (
                <button
                  type="button"
                  onClick={() => updateCalc({ value: data.sourceValue ?? 0 })}
                  title="Voltar ao valor real do indicador"
                  className="text-[#C99D2E] hover:underline flex items-center gap-0.5 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Real</span>
                </button>
              )}
          </div>
        )}

        {/* Contextual Quick Action Row: Nudge % & Pull Indicator (Manual) OR Operation Switcher (Connected) */}
        {data.operation === 'manual' && !isCalculatedMode ? (
          <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-white/5">
            <div className="flex items-center gap-0.5">
              {[-10, -5, 5, 10].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  data-calc-nudge={delta}
                  onClick={() => nudgeValue(delta)}
                  className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] font-mono text-[10px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {delta > 0 ? `+${delta}%` : `${delta}%`}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-calc-pull-indicator
              onClick={() => setPickerOpen((o) => !o)}
              title="Puxar valor real de um indicador da empresa"
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/10 hover:border-[#C99D2E] text-[10px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer"
            >
              <Database className="w-2.5 h-2.5 text-[#C99D2E]" />
              <span>Indicador</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-0.5 pt-1 border-t border-slate-100 dark:border-white/5 flex-wrap">
            {OP_BUTTONS.map((op) => (
              <button
                key={op.id}
                type="button"
                data-calc-op-btn={op.id}
                onClick={() =>
                  updateCalc({
                    operation: op.id,
                    ...(op.id === 'percent_of' || op.id === 'percent_change'
                      ? { format: 'percent' }
                      : {}),
                  })
                }
                title={op.title}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold cursor-pointer transition-colors ${
                  data.operation === op.id
                    ? 'bg-[#C99D2E] text-slate-950'
                    : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                }`}
              >
                {op.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Searchable Company Indicator Picker Popover */}
      {pickerOpen && (
        <div
          data-testid="calc-indicator-popover"
          className="nodrag nopan absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl bg-white dark:bg-[#14141A] border border-slate-200 dark:border-white/15 shadow-2xl p-2 text-xs"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-semibold text-slate-900 dark:text-white">
              Puxar indicador real
            </span>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="relative mb-1.5">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Buscar indicador..."
              className="w-full h-7 pl-7 pr-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#08090D] text-xs outline-none focus:border-[#C99D2E]"
            />
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
            {filteredIndicators.length === 0 ? (
              <div className="py-3 text-center text-[11px] text-slate-500">
                Nenhum indicador encontrado.
              </div>
            ) : (
              filteredIndicators.map((ind) => {
                const fmt = indicatorUnitToCalcFormat(ind.unit);
                const previewVal =
                  ind.latestValue === null
                    ? 'Sem lançamento'
                    : formatCalcValue(
                        fmt === 'percent' ? ind.latestValue / 100 : ind.latestValue,
                        fmt,
                        ind.decimals
                      );
                return (
                  <button
                    key={ind.id}
                    type="button"
                    data-pick-calc-indicator={ind.id}
                    onClick={() => applyIndicator(ind)}
                    className="w-full py-1.5 px-1.5 text-left hover:bg-amber-50/70 dark:hover:bg-[#C99D2E]/10 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">
                        {ind.name}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {ind.code} {ind.latestPeriod ? `· ${ind.latestPeriod}` : ''}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] font-semibold text-[#C99D2E] shrink-0">
                      {previewVal}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
