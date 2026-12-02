import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  DreLineConfig,
  Indicator,
  SimulationIndicatorResult,
} from '../../types';
import { formatCurrencyBR, formatIndicatorValue, formatPercentBR } from '../../utils/brNumber';
import { SearchableSelect } from '../ui/SearchableSelect';

interface SimulationDrePanelProps {
  indicators: Indicator[];
  resultsByCode: Record<string, SimulationIndicatorResult>;
  dreConfig: DreLineConfig[];
  onChangeDreConfig: (next: DreLineConfig[]) => void;
  onResetDefaultDre: () => void;
}

export const SimulationDrePanel: React.FC<SimulationDrePanelProps> = ({
  indicators,
  resultsByCode,
  dreConfig,
  onChangeDreConfig,
  onResetDefaultDre,
}) => {
  const [addingCode, setAddingCode] = useState('');
  const [addingKind, setAddingKind] = useState<DreLineConfig['kind']>('expense');

  const revBaseCode =
    dreConfig.find((l) => l.indicatorCode === 'RECEITA_LIQUIDA')?.indicatorCode ||
    dreConfig.find((l) => l.kind === 'revenue')?.indicatorCode ||
    dreConfig[0]?.indicatorCode ||
    '';

  const avDenomBase = revBaseCode ? resultsByCode[revBaseCode]?.baseValue ?? null : null;
  const avDenomProj = revBaseCode ? resultsByCode[revBaseCode]?.projectedValue ?? null : null;

  const hasNetProfitLine = dreConfig.some(
    (l) => l.indicatorCode === 'LUCRO_LIQUIDO' || /lucro l[ií]quido/i.test(l.label)
  );
  const hasEbitdaLine = dreConfig.some(
    (l) => l.indicatorCode === 'EBITDA' || /ebitda|operacional/i.test(l.label)
  );

  const handleAddLine = () => {
    if (!addingCode) return;
    const ind = indicators.find((i) => i.code === addingCode);
    if (!ind) return;
    const sign: 1 | -1 =
      addingKind === 'deduction' || addingKind === 'cost' || addingKind === 'expense' ? -1 : 1;
    const prefix =
      addingKind === 'subtotal' ? '(=) ' : sign === -1 ? '(-) ' : '';
    const next: DreLineConfig = {
      id: `dre-${Date.now()}`,
      indicatorCode: ind.code,
      label: `${prefix}${ind.name}`,
      kind: addingKind,
      sign,
      isBold: addingKind === 'revenue' || addingKind === 'subtotal',
    };
    onChangeDreConfig([...dreConfig, next]);
    setAddingCode('');
  };

  const moveLine = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= dreConfig.length) return;
    const copy = [...dreConfig];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onChangeDreConfig(copy);
  };

  const removeLine = (id: string) => {
    onChangeDreConfig(dreConfig.filter((l) => l.id !== id));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
            DRE Gerencial Projetado (Real vs Simulado)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Análise Vertical (AV%) sobre{' '}
            <strong>{resultsByCode[revBaseCode]?.name || 'Receita Base'}</strong> e Análise
            Horizontal (AH%) sem dupla contagem.
          </p>
        </div>
        <button
          type="button"
          onClick={onResetDefaultDre}
          className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Restaurar estrutura padrão</span>
        </button>
      </div>

      {hasEbitdaLine && !hasNetProfitLine && (
        <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Transparência contábil:</strong> este DRE exibe até o{' '}
            <strong>Resultado Operacional / EBITDA</strong>. Como impostos sobre o lucro e
            despesas/receitas financeiras não estão mapeados como linhas separadas, o EBITDA não é
            rotulado como Lucro Líquido.
          </span>
        </div>
      )}

      {/* DRE Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <th className="py-2.5 px-3 text-left font-semibold">Conta / Linha DRE</th>
              <th className="py-2.5 px-3 text-right font-semibold">Real (Base)</th>
              <th className="py-2.5 px-2 text-right font-semibold">AV%</th>
              <th className="py-2.5 px-3 text-right font-semibold text-indigo-600 dark:text-indigo-400">
                Projetado
              </th>
              <th className="py-2.5 px-2 text-right font-semibold">AV% Proj.</th>
              <th className="py-2.5 px-3 text-right font-semibold">Variação (R$)</th>
              <th className="py-2.5 px-2 text-right font-semibold">AH%</th>
              <th className="py-2.5 px-2 text-center font-semibold no-print">Ordem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {dreConfig.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-400">
                  Nenhuma linha configurada no DRE. Adicione indicadores abaixo.
                </td>
              </tr>
            ) : (
              dreConfig.map((line, idx) => {
                const res = resultsByCode[line.indicatorCode];
                const realVal = res?.baseValue ?? null;
                const projVal = res?.projectedValue ?? null;
                const deltaAbs = res?.absDelta ?? null;
                const deltaPct = res?.pctDelta ?? null;

                const avReal =
                  realVal !== null && avDenomBase && avDenomBase !== 0 && res?.unit !== 'percent'
                    ? (realVal / Math.abs(avDenomBase)) * 100
                    : null;
                const avProj =
                  projVal !== null && avDenomProj && avDenomProj !== 0 && res?.unit !== 'percent'
                    ? (projVal / Math.abs(avDenomProj)) * 100
                    : null;

                const isSubtotal = line.kind === 'subtotal';
                const rowBg = isSubtotal
                  ? 'bg-slate-50/90 dark:bg-slate-800/40 font-semibold'
                  : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/20';

                const deltaColor =
                  res?.variationSentiment === 'positive'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : res?.variationSentiment === 'critical'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-500';

                const fmt = (v: number | null) =>
                  res
                    ? formatIndicatorValue(v, res.unit, res.decimals, res.customUnit)
                    : v !== null
                    ? formatCurrencyBR(v)
                    : '—';

                return (
                  <tr key={line.id} className={rowBg}>
                    <td className={`py-2.5 px-3 text-slate-900 dark:text-slate-100 ${line.isBold ? 'font-bold' : ''}`}>
                      <div>{line.label}</div>
                      {!res && (
                        <span className="text-[10px] text-amber-600">
                          Indicador {line.indicatorCode} não encontrado
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {fmt(realVal)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                      {avReal !== null ? formatPercentBR(avReal, 1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-indigo-700 dark:text-indigo-300">
                      {fmt(projVal)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                      {avProj !== null ? formatPercentBR(avProj, 1) : '—'}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${deltaColor}`}>
                      {deltaAbs !== null
                        ? `${deltaAbs > 0 ? '+' : ''}${fmt(deltaAbs)}`
                        : '—'}
                    </td>
                    <td className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${deltaColor}`}>
                      {deltaPct !== null
                        ? `${deltaPct > 0 ? '+' : ''}${formatPercentBR(deltaPct, 1)}`
                        : '—'}
                    </td>
                    <td className="py-2 px-2 text-center no-print">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveLine(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Mover acima"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveLine(idx, 1)}
                          disabled={idx === dreConfig.length - 1}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Mover abaixo"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeLine(line.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remover linha"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add custom DRE line */}
      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 no-print">
        <div className="flex-1 min-w-[200px]">
          <SearchableSelect
            ariaLabel="Adicionar indicador ao DRE"
            placeholder="Adicionar conta / indicador ao DRE..."
            searchPlaceholder="Buscar indicador..."
            value={addingCode}
            onChange={setAddingCode}
            options={indicators.map((ind) => ({
              value: ind.code,
              label: ind.name,
              description: `${ind.code} · ${ind.category}`,
            }))}
          />
        </div>
        <select
          value={addingKind}
          onChange={(e) => setAddingKind(e.target.value as DreLineConfig['kind'])}
          className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
        >
          <option value="revenue">Receita (+)</option>
          <option value="deduction">Dedução (-)</option>
          <option value="cost">Custo (-)</option>
          <option value="expense">Despesa (-)</option>
          <option value="subtotal">Subtotal (=)</option>
          <option value="margin">Margem (%)</option>
        </select>
        <button
          type="button"
          disabled={!addingCode}
          onClick={handleAddLine}
          className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Adicionar linha</span>
        </button>
      </div>
    </div>
  );
};
