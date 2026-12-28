import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  GripHorizontal,
  Plus,
  RotateCcw,
  Search,
  Table2,
  X,
} from 'lucide-react';
import type {
  CalcFormat,
  CompanyIndicatorSnapshot,
  MindMapNode,
  SheetCellData,
  SheetNodeData,
} from '../../types';
import {
  buildQuickSheetFormula,
  colIndexToLetter,
  formatCalcValue,
  indicatorUnitToCalcFormat,
  mutateSheetStructure,
  toCellRef,
  type EvaluatedCell,
  type QuickSheetFormulaAction,
} from '../../utils/calcEngine';

interface SheetNodeViewProps {
  node: MindMapNode;
  selected: boolean;
  evaluatedCells: Record<string, EvaluatedCell>;
  indicatorSnapshots: CompanyIndicatorSnapshot[];
  onUpdateNode: (id: string, patch: Partial<MindMapNode>) => void;
}

const REF_HIGHLIGHT_COLORS = ['#C99D2E', '#06B6D4', '#10B981', '#8B5CF6', '#F59E0B'];

export const SheetNodeView: React.FC<SheetNodeViewProps> = ({
  node,
  selected,
  evaluatedCells,
  indicatorSnapshots,
  onUpdateNode,
}) => {
  const sheet: SheetNodeData = node.sheetData || { rows: 5, cols: 3, cells: {} };

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.label);
  const [activeRef, setActiveRef] = useState<string>('B2');
  const [isEditingCell, setIsEditingCell] = useState(false);
  const [inlineEditRef, setInlineEditRef] = useState<string | null>(null);
  const [formulaDraft, setFormulaDraft] = useState<string>('');
  const [indicatorPickerOpen, setIndicatorPickerOpen] = useState(false);
  const [indicatorSearch, setIndicatorSearch] = useState('');

  const formulaInputRef = useRef<HTMLInputElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTitleDraft(node.label);
  }, [node.label]);

  // Keep draft synced with selected cell when not actively typing
  const activeCellData: SheetCellData | undefined = sheet.cells[activeRef];
  const activeEval: EvaluatedCell | undefined = evaluatedCells[activeRef];

  useEffect(() => {
    if (!isEditingCell) {
      setFormulaDraft(activeCellData?.raw ?? '');
    }
  }, [activeRef, activeCellData?.raw, isEditingCell]);

  const isFormulaPickMode = isEditingCell && formulaDraft.trim().startsWith('=');

  // Highlight referenced cells while editing or inspecting a formula cell
  const refHighlightMap = useMemo(() => {
    const map = new Map<string, string>();
    const sourceText = isEditingCell ? formulaDraft : activeCellData?.raw || '';
    if (!sourceText.trim().startsWith('=')) return map;
    const matches = sourceText.toUpperCase().match(/\b[A-Z]{1,2}[1-9]\d*\b/g) || [];
    let idx = 0;
    for (const m of matches) {
      if (!map.has(m)) {
        map.set(m, REF_HIGHLIGHT_COLORS[idx % REF_HIGHLIGHT_COLORS.length]);
        idx++;
      }
    }
    return map;
  }, [activeCellData?.raw, formulaDraft, isEditingCell]);

  const commitTitle = () => {
    setEditingTitle(false);
    const clean = titleDraft.trim() || 'Mini-Planilha';
    if (clean !== node.label) {
      onUpdateNode(node.id, { label: clean });
    }
  };

  const updateCell = (ref: string, patch: Partial<SheetCellData>) => {
    const prev = sheet.cells[ref] || { raw: '' };
    const nextCell: SheetCellData = { ...prev, ...patch };
    const nextCells = { ...sheet.cells, [ref]: nextCell };
    onUpdateNode(node.id, { sheetData: { ...sheet, cells: nextCells } });
  };

  const commitCellEdit = (nextRawOverride?: string) => {
    const rawToSave = (nextRawOverride !== undefined ? nextRawOverride : formulaDraft).trim();
    const prevRaw = (activeCellData?.raw ?? '').trim();
    setIsEditingCell(false);
    setInlineEditRef(null);
    if (rawToSave !== prevRaw) {
      updateCell(activeRef, { raw: rawToSave });
    }
  };

  const startCellEdit = (
    ref: string,
    initialRaw?: string,
    target: 'inline' | 'bar' = 'inline'
  ) => {
    setActiveRef(ref);
    const cellRaw = initialRaw !== undefined ? initialRaw : sheet.cells[ref]?.raw ?? '';
    setFormulaDraft(cellRaw);
    setIsEditingCell(true);
    setInlineEditRef(target === 'inline' ? ref : null);
    requestAnimationFrame(() => {
      const el = target === 'inline' ? inlineInputRef.current : formulaInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
  };

  const insertTokenIntoFormula = (token: string) => {
    const input = inlineEditRef ? inlineInputRef.current : formulaInputRef.current;
    setIsEditingCell(true);
    setFormulaDraft((prev) => {
      const base = prev.trim().startsWith('=') ? prev : `=${prev}`;
      if (input && document.activeElement === input && input.selectionStart !== null) {
        const start = input.selectionStart;
        const end = input.selectionEnd ?? start;
        const updated = base.slice(0, start) + token + base.slice(end);
        requestAnimationFrame(() => {
          input.focus();
          const nextPos = start + token.length;
          input.setSelectionRange(nextPos, nextPos);
        });
        return updated;
      }
      requestAnimationFrame(() => {
        const targetInput = inlineEditRef ? inlineInputRef.current : formulaInputRef.current;
        targetInput?.focus();
      });
      return base + token;
    });
  };

  const handleQuickAction = (action: QuickSheetFormulaAction) => {
    const built = buildQuickSheetFormula(sheet, evaluatedCells, activeRef, action);
    setFormulaDraft(built.raw);
    setIsEditingCell(false);
    setInlineEditRef(null);
    updateCell(activeRef, {
      raw: built.raw,
      ...(built.format ? { format: built.format } : {}),
    });
  };

  const handleApplyIndicatorToCell = (ind: CompanyIndicatorSnapshot) => {
    setIndicatorPickerOpen(false);
    setIndicatorSearch('');
    const fmt = indicatorUnitToCalcFormat(ind.unit);
    const val = ind.latestValue ?? 0;
    // Store percent as decimal ratio so formulas work natively, or raw with '%'
    const rawStr = fmt === 'percent' ? `${val}%` : String(val);
    setFormulaDraft(rawStr);
    setIsEditingCell(false);
    updateCell(activeRef, {
      raw: rawStr,
      format: fmt,
      decimals: ind.decimals,
      sourceIndicatorId: ind.id,
      sourceLabel: ind.name,
      sourcePeriod: ind.latestPeriod,
      sourceValue: val,
    });
  };

  const handleRestoreIndicatorCell = () => {
    if (!activeCellData?.sourceIndicatorId || activeCellData.sourceValue == null) return;
    const rawStr =
      activeCellData.format === 'percent'
        ? `${activeCellData.sourceValue}%`
        : String(activeCellData.sourceValue);
    setFormulaDraft(rawStr);
    updateCell(activeRef, { raw: rawStr });
  };

  const moveSelection = (dr: number, dc: number) => {
    const m = /^([A-Z]{1,2})(\d+)$/.exec(activeRef);
    if (!m) return;
    const colIdx = m[1].charCodeAt(0) - 65;
    const rowNum = Number(m[2]);
    const nextR = Math.max(1, Math.min(sheet.rows, rowNum + dr));
    const nextC = Math.max(0, Math.min(sheet.cols - 1, colIdx + dc));
    setActiveRef(toCellRef(nextR, nextC));
  };

  const filteredIndicators = useMemo(() => {
    const q = indicatorSearch.trim().toLowerCase();
    if (!q) return indicatorSnapshots;
    return indicatorSnapshots.filter(
      (i) => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)
    );
  }, [indicatorSearch, indicatorSnapshots]);

  const accent = node.color || '#C99D2E';
  const activeFormat: CalcFormat = activeCellData?.format || 'auto';

  return (
    <div
      data-sheet-node="true"
      data-node-id={node.id}
      className="w-full h-full flex flex-col rounded-xl bg-white dark:bg-[#0D0D11] border text-slate-900 dark:text-slate-100 overflow-hidden shadow-sm transition-shadow"
      style={{
        borderColor: selected ? accent : undefined,
        boxShadow: selected ? `0 0 0 2px ${accent}55` : undefined,
      }}
    >
      {/* Draggable Header Bar (NO nodrag so user drags the sheet smoothly by the header!) */}
      <div className="h-9 px-3 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#14141A] flex items-center justify-between gap-2 shrink-0 cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <Table2 className="w-3.5 h-3.5 shrink-0" style={{ color: accent }} />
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
              className="nodrag nopan flex-1 min-w-0 bg-white dark:bg-[#0D0D11] border border-[#C99D2E] rounded px-1.5 py-0.5 text-xs font-semibold text-slate-900 dark:text-white outline-none"
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingTitle(true);
              }}
              title="Duplo clique para renomear a planilha"
              className="text-xs font-semibold truncate text-slate-900 dark:text-white"
            >
              {node.label || 'Mini-Planilha'}
            </span>
          )}
        </div>

        <div className="nodrag nopan flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span className="font-mono tabular-nums">
            {sheet.rows}×{sheet.cols}
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            data-sheet-add-row
            onClick={(e) => {
              e.stopPropagation();
              onUpdateNode(node.id, { sheetData: mutateSheetStructure(sheet, 'add_row') });
            }}
            title="Adicionar linha"
            className="px-1.5 py-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 font-medium flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Linha</span>
          </button>
          <button
            type="button"
            data-sheet-add-col
            onClick={(e) => {
              e.stopPropagation();
              onUpdateNode(node.id, { sheetData: mutateSheetStructure(sheet, 'add_col') });
            }}
            title="Adicionar coluna"
            className="px-1.5 py-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 font-medium flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Col</span>
          </button>
        </div>
      </div>

      {/* Integrated Formula & Quick-Math Bar */}
      <div className="nodrag nopan px-2.5 py-1.5 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#101016] flex flex-col gap-1.5 shrink-0 relative">
        <div className="flex items-center gap-1.5">
          <span
            data-sheet-active-ref
            className="w-8 h-6 rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-[#14141A] flex items-center justify-center font-mono text-[11px] font-bold text-[#C99D2E] shrink-0"
          >
            {activeRef}
          </span>

          <div className="flex-1 flex items-center h-6 rounded border border-slate-200 dark:border-white/15 bg-slate-50/70 dark:bg-[#08090D] focus-within:border-[#C99D2E] px-2 gap-1 min-w-0">
            <span className="font-mono text-[11px] font-semibold text-slate-400 select-none">fx</span>
            <input
              ref={formulaInputRef}
              type="text"
              data-sheet-formula-input
              value={isEditingCell ? formulaDraft : activeCellData?.raw ?? ''}
              onFocus={() => {
                setInlineEditRef(null);
                setFormulaDraft(activeCellData?.raw ?? '');
                setIsEditingCell(true);
              }}
              onChange={(e) => {
                setIsEditingCell(true);
                setFormulaDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitCellEdit();
                  moveSelection(1, 0);
                } else if (e.key === 'Tab') {
                  e.preventDefault();
                  commitCellEdit();
                  moveSelection(0, e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setFormulaDraft(activeCellData?.raw ?? '');
                  setIsEditingCell(false);
                  setInlineEditRef(null);
                  formulaInputRef.current?.blur();
                }
              }}
              onBlur={() => {
                if (isEditingCell && inlineEditRef === null) commitCellEdit();
              }}
              placeholder="Valor ou =B2+B3, =SOMA(B2:B4), =B2+10%"
              className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-900 dark:text-white outline-none placeholder:text-slate-400"
            />
            {isEditingCell && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitCellEdit();
                }}
                title="Confirmar (Enter)"
                className="p-0.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Pull Real Company Indicator Button */}
          <button
            type="button"
            data-sheet-pull-indicator
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              setIndicatorPickerOpen((o) => !o);
            }}
            title="Puxar valor real de um indicador da empresa para esta célula"
            className="h-6 px-2 rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 hover:border-[#C99D2E] text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-3 h-3 text-[#C99D2E]" />
            <span>Indicador</span>
          </button>
        </div>

        {/* Quick 1-click Operators, Functions & Format Strip */}
        <div className="flex items-center justify-between gap-1.5 flex-wrap">
          <div className="flex items-center gap-0.5">
            {isFormulaPickMode ? (
              <>
                {[
                  { label: '+', tok: '+' },
                  { label: '−', tok: '-' },
                  { label: '×', tok: '*' },
                  { label: '÷', tok: '/' },
                  { label: '%', tok: '%' },
                  { label: '(', tok: '(' },
                  { label: ')', tok: ')' },
                ].map((op) => (
                  <button
                    key={op.label}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertTokenIntoFormula(op.tok);
                    }}
                    className="w-6 h-5 rounded bg-slate-100 dark:bg-white/10 hover:bg-[#C99D2E] hover:text-slate-950 font-mono text-[11px] font-bold cursor-pointer"
                  >
                    {op.label}
                  </button>
                ))}
                <span className="ml-1.5 text-[10px] text-[#C99D2E] font-medium">
                  Clique nas células para inserir
                </span>
              </>
            ) : (
              <>
                <button
                  type="button"
                  data-sheet-quick="sum"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('sum')}
                  title="Somar células acima ou à esquerda automaticamente"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Σ Soma
                </button>
                <button
                  type="button"
                  data-sheet-quick="avg"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('avg')}
                  title="Calcular média das células acima ou à esquerda automaticamente"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  x̄ Média
                </button>
                <button
                  type="button"
                  data-sheet-quick="subtract"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('subtract')}
                  title="Subtrair as duas células anteriores"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  A−B
                </button>
                <button
                  type="button"
                  data-sheet-quick="multiply"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('multiply')}
                  title="Multiplicar as duas células anteriores"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  A×B
                </button>
                <button
                  type="button"
                  data-sheet-quick="divide"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('divide')}
                  title="Dividir as duas células anteriores"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  A÷B
                </button>
                <button
                  type="button"
                  data-sheet-quick="margin_pct"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('margin_pct')}
                  title="Calcular Margem % = (A−B)÷A"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  % Margem
                </button>
                <button
                  type="button"
                  data-sheet-quick="var_pct"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAction('var_pct')}
                  title="Calcular Variação % entre duas células"
                  className="px-1.5 h-5 rounded bg-slate-100 dark:bg-white/5 hover:bg-[#C99D2E]/20 hover:text-[#C99D2E] text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Var %
                </button>
              </>
            )}
          </div>

          {/* Cell Format Switcher */}
          <div className="flex items-center gap-0.5">
            {(
              [
                { id: 'currency', label: 'R$' },
                { id: 'percent', label: '%' },
                { id: 'number', label: '123' },
              ] as const
            ).map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                data-sheet-format={fmt.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  updateCell(activeRef, {
                    format: activeFormat === fmt.id ? 'auto' : fmt.id,
                  })
                }
                className={`px-1.5 h-5 rounded text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                  activeFormat === fmt.id
                    ? 'bg-[#C99D2E] text-slate-950'
                    : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                }`}
              >
                {fmt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Source Indicator Quiet Metadata Line (Zero pills!) */}
        {activeCellData?.sourceLabel && (
          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 pt-0.5">
            <span className="truncate">
              Ref. real: {activeCellData.sourceLabel}
              {activeCellData.sourcePeriod ? ` · ${activeCellData.sourcePeriod}` : ''}
            </span>
            <button
              type="button"
              onClick={handleRestoreIndicatorCell}
              className="text-[#C99D2E] hover:underline flex items-center gap-0.5 shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Restaurar real</span>
            </button>
          </div>
        )}

        {/* Inline Indicator Picker Popover */}
        {indicatorPickerOpen && (
          <div
            data-testid="sheet-indicator-popover"
            className="absolute right-2 top-9 z-40 w-72 rounded-xl bg-white dark:bg-[#14141A] border border-slate-200 dark:border-white/15 shadow-2xl p-2 text-xs"
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-semibold text-slate-900 dark:text-white">
                Puxar indicador para {activeRef}
              </span>
              <button
                type="button"
                onClick={() => setIndicatorPickerOpen(false)}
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
                value={indicatorSearch}
                onChange={(e) => setIndicatorSearch(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Buscar indicador..."
                className="w-full h-7 pl-7 pr-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#08090D] text-xs text-slate-900 dark:text-white outline-none focus:border-[#C99D2E]"
              />
            </div>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
              {filteredIndicators.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-slate-500">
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
                      data-pick-indicator-id={ind.id}
                      onClick={() => handleApplyIndicatorToCell(ind)}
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

      {/* High-Density Tabular Spreadsheet Grid */}
      <div className="nodrag nopan flex-1 overflow-auto bg-white dark:bg-[#0D0D11]">
        <table className="w-full border-collapse table-fixed text-xs">
          <thead>
            <tr className="bg-slate-50 dark:bg-[#14141A] text-[10px] font-mono text-slate-500 dark:text-slate-400">
              <th className="w-7 h-6 border-b border-r border-slate-200 dark:border-white/10 text-center font-normal select-none">
                #
              </th>
              {Array.from({ length: sheet.cols }, (_, c) => (
                <th
                  key={c}
                  className="h-6 border-b border-r border-slate-200 dark:border-white/10 last:border-r-0 text-center font-semibold select-none px-2"
                >
                  {colIndexToLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: sheet.rows }, (_, rIdx) => {
              const rowNum = rIdx + 1;
              return (
                <tr key={rowNum} className="group/row">
                  <td className="w-7 h-[34px] border-b border-r border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#14141A]/70 text-center font-mono text-[10px] text-slate-400 select-none">
                    {rowNum}
                  </td>
                  {Array.from({ length: sheet.cols }, (_, cIdx) => {
                    const ref = toCellRef(rowNum, cIdx);
                    const cell = sheet.cells[ref];
                    const ev = evaluatedCells[ref];
                    const isActive = activeRef === ref;
                    const isInlineEditing = isEditingCell && inlineEditRef === ref;
                    const refColor = refHighlightMap.get(ref);
                    const isNumeric = ev && (ev.numericValue !== null || Boolean(ev.error));
                    const isHeaderRow = rowNum === 1 && cell?.bold;

                    return (
                      <td
                        key={ref}
                        data-cell-ref={ref}
                        onMouseDown={(e) => {
                          if (isInlineEditing) {
                            e.stopPropagation();
                            return;
                          }
                          // Point-and-click cell reference insertion when typing a formula!
                          if (isFormulaPickMode && ref !== activeRef) {
                            e.preventDefault();
                            e.stopPropagation();
                            insertTokenIntoFormula(ref);
                            return;
                          }
                          e.stopPropagation();
                          if (isEditingCell && ref !== activeRef) {
                            commitCellEdit();
                          }
                          setActiveRef(ref);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (!isInlineEditing) {
                            startCellEdit(ref, undefined, 'inline');
                          }
                        }}
                        title={
                          ev?.error
                            ? `Erro na fórmula (${ev.error}): verifique a referência ou divisão por zero`
                            : ev?.isFormula
                            ? `Fórmula: ${ev.raw} (duplo clique para editar na célula)`
                            : 'Duplo clique para editar diretamente na célula'
                        }
                        className={`h-[34px] ${
                          isInlineEditing ? 'p-0' : 'px-2'
                        } border-b border-r border-slate-200/90 dark:border-white/10 last:border-r-0 relative transition-colors select-none cursor-cell ${
                          isHeaderRow
                            ? 'bg-slate-100/70 dark:bg-white/[0.04] text-slate-800 dark:text-slate-100 font-semibold'
                            : 'hover:bg-slate-50/80 dark:hover:bg-white/[0.03]'
                        }`}
                        style={{
                          boxShadow: isActive
                            ? `inset 0 0 0 1.5px ${accent}`
                            : refColor
                            ? `inset 0 0 0 1.5px ${refColor}`
                            : undefined,
                          backgroundColor: refColor && !isActive ? `${refColor}14` : undefined,
                        }}
                      >
                        {isInlineEditing ? (
                          <input
                            ref={inlineInputRef}
                            type="text"
                            autoFocus
                            data-sheet-inline-input={ref}
                            value={formulaDraft}
                            onMouseDown={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              setIsEditingCell(true);
                              setFormulaDraft(e.target.value);
                            }}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitCellEdit();
                                moveSelection(1, 0);
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                commitCellEdit();
                                moveSelection(0, e.shiftKey ? -1 : 1);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setFormulaDraft(activeCellData?.raw ?? '');
                                setIsEditingCell(false);
                                setInlineEditRef(null);
                              }
                            }}
                            onBlur={() => {
                              if (isEditingCell && inlineEditRef === ref) {
                                commitCellEdit();
                              }
                            }}
                            className={`w-full h-full px-2 bg-white dark:bg-[#08090D] text-xs font-mono text-slate-900 dark:text-white outline-none ${
                              isNumeric && !formulaDraft.trim().startsWith('=') ? 'text-right' : 'text-left'
                            }`}
                          />
                        ) : (
                          <>
                            <div
                              className={`truncate leading-tight ${
                                isNumeric ? 'text-right font-mono tabular-nums' : 'text-left'
                              } ${cell?.bold ? 'font-bold' : 'font-normal'} ${
                                ev?.error
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : ev?.isFormula
                                  ? 'text-slate-900 dark:text-[#F0D078]'
                                  : 'text-slate-800 dark:text-slate-100'
                              }`}
                            >
                              {ev?.displayValue ?? cell?.raw ?? ''}
                            </div>
                            {/* Quiet corner mark for formula cells */}
                            {ev?.isFormula && !ev.error && (
                              <span
                                className="absolute top-0.5 left-0.5 w-1 h-1 rounded-full opacity-60 pointer-events-none"
                                style={{ backgroundColor: accent }}
                              />
                            )}
                          </>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
