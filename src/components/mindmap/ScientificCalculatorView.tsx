import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Delete,
  GripHorizontal,
  History,
  PlusSquare,
} from 'lucide-react';
import type { CalcCardData, CalcFormat, MindMapNode } from '../../types';
import {
  evaluateScientificExpression,
  formatCalcValue,
} from '../../utils/calcEngine';

interface ScientificCalculatorViewProps {
  node: MindMapNode;
  selected: boolean;
  onUpdateNode: (id: string, patch: Partial<MindMapNode>) => void;
  onSpawnValueCard?: (
    sourceId: string,
    value: number,
    label: string,
    format: Exclude<CalcFormat, 'auto' | 'text'>
  ) => void;
}

export const ScientificCalculatorView: React.FC<ScientificCalculatorViewProps> = ({
  node,
  selected,
  onUpdateNode,
  onSpawnValueCard,
}) => {
  const data: CalcCardData = node.calcData || {
    code: 'V1',
    mode: 'scientific',
    value: 0,
    operation: 'manual',
    expression: '',
    angleMode: 'deg',
    history: [],
    format: 'number',
    decimals: 2,
  };

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.label);
  const [expr, setExpr] = useState<string>(data.expression || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [cardLabelDraft, setCardLabelDraft] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTitleDraft(node.label);
  }, [node.label]);

  useEffect(() => {
    if (typeof data.expression === 'string' && data.expression !== expr) {
      setExpr(data.expression);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.expression]);

  const angleMode = data.angleMode || 'deg';
  const activeFormat: Exclude<CalcFormat, 'auto' | 'text'> = data.format || 'number';
  const history = data.history || [];

  const updateCalc = (patch: Partial<CalcCardData>, nodePatch?: Partial<MindMapNode>) => {
    onUpdateNode(node.id, {
      ...nodePatch,
      calcData: { ...data, mode: 'scientific', ...patch },
    });
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const clean = titleDraft.trim() || `Calculadora Científica (${data.code})`;
    if (clean !== node.label) {
      onUpdateNode(node.id, { label: clean });
    }
  };

  // Live preview of current expression
  const liveEval = useMemo(() => {
    if (!expr.trim()) return { value: data.value ?? 0, error: undefined };
    return evaluateScientificExpression(expr, angleMode);
  }, [expr, angleMode, data.value]);

  const displayNumber =
    liveEval.value !== null && !liveEval.error
      ? liveEval.value
      : typeof data.value === 'number'
      ? data.value
      : 0;

  const formattedDisplay = formatCalcValue(
    displayNumber,
    activeFormat,
    activeFormat === 'number' ? undefined : activeFormat === 'percent' ? 2 : 2
  );

  const insertToken = (token: string) => {
    setErrorMsg(null);
    const input = inputRef.current;
    if (input && document.activeElement === input && input.selectionStart !== null) {
      const start = input.selectionStart;
      const end = input.selectionEnd ?? start;
      const next = expr.slice(0, start) + token + expr.slice(end);
      setExpr(next);
      requestAnimationFrame(() => {
        input.focus();
        const pos = start + token.length;
        input.setSelectionRange(pos, pos);
      });
      return;
    }
    setExpr((prev) => prev + token);
  };

  const wrapUnaryFn = (fnPrefix: string, suffix = ')') => {
    setErrorMsg(null);
    const trimmed = expr.trim();
    if (!trimmed) {
      setExpr(`${fnPrefix}`);
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    // If the user already typed a number/expression, wrap it immediately and evaluate!
    const wrapped = `${fnPrefix}${trimmed}${suffix}`;
    const res = evaluateScientificExpression(wrapped, angleMode);
    if (res.value !== null && !res.error) {
      const formatted = formatCalcValue(res.value, activeFormat);
      const nextHistory = [
        { expr: wrapped, result: res.value, formatted },
        ...history,
      ].slice(0, 10);
      setExpr(String(res.value).replace('.', ','));
      updateCalc({
        value: res.value,
        expression: String(res.value).replace('.', ','),
        history: nextHistory,
      });
    } else {
      setExpr(wrapped);
    }
  };

  const handleEvaluate = () => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    const res = evaluateScientificExpression(trimmed, angleMode);
    if (res.error || res.value === null) {
      setErrorMsg(res.error || '#ERRO!');
      return;
    }
    setErrorMsg(null);
    const formatted = formatCalcValue(res.value, activeFormat);
    const nextHistory = [
      { expr: trimmed, result: res.value, formatted },
      ...history,
    ].slice(0, 10);
    const resultStr = String(res.value).replace('.', ',');
    setExpr(resultStr);
    updateCalc({
      value: res.value,
      expression: resultStr,
      history: nextHistory,
    });
  };

  const handleClearAll = () => {
    setExpr('');
    setErrorMsg(null);
    updateCalc({ value: 0, expression: '' });
  };

  const handleClearEntry = () => {
    setExpr('');
    setErrorMsg(null);
  };

  const handleBackspace = () => {
    setErrorMsg(null);
    setExpr((prev) => prev.slice(0, -1));
  };

  const handleToggleSign = () => {
    setErrorMsg(null);
    const trimmed = expr.trim();
    if (!trimmed) {
      setExpr('-');
      return;
    }
    if (trimmed.startsWith('-(') && trimmed.endsWith(')')) {
      setExpr(trimmed.slice(2, -1));
    } else if (trimmed.startsWith('-')) {
      setExpr(trimmed.slice(1));
    } else {
      setExpr(`-(${trimmed})`);
    }
  };

  const handleSpawnCard = () => {
    if (!onSpawnValueCard) return;
    // Evaluate current expression if present so latest result is captured
    let finalVal = displayNumber;
    if (expr.trim()) {
      const res = evaluateScientificExpression(expr, angleMode);
      if (res.value !== null && !res.error) {
        finalVal = res.value;
        updateCalc({ value: finalVal, expression: expr });
      }
    }
    const label =
      cardLabelDraft.trim() ||
      (expr.trim() && expr.trim().length <= 24
        ? `Cálculo: ${expr.trim()}`
        : `Resultado (${data.code})`);
    onSpawnValueCard(node.id, finalVal, label, activeFormat);
    setCardLabelDraft('');
  };

  const accent = node.color || '#C99D2E';

  const sciBtnCls =
    'h-7 rounded-md bg-slate-100 dark:bg-white/[0.06] hover:bg-[#C99D2E]/20 hover:text-[#9A7214] dark:hover:text-[#F0D078] text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer flex items-center justify-center';
  const statBtnCls =
    'h-7 rounded-md bg-amber-50 dark:bg-[#C99D2E]/12 hover:bg-[#C99D2E]/25 text-[10px] font-semibold text-amber-900 dark:text-[#F0D078] border border-amber-200/70 dark:border-[#C99D2E]/25 transition-colors cursor-pointer flex items-center justify-center';
  const numBtnCls =
    'h-8 rounded-md bg-white dark:bg-[#181820] hover:bg-slate-100 dark:hover:bg-white/10 border border-slate-200/80 dark:border-white/10 text-xs font-mono font-bold text-slate-900 dark:text-white transition-colors cursor-pointer flex items-center justify-center';
  const opBtnCls =
    'h-8 rounded-md bg-slate-200/80 dark:bg-white/10 hover:bg-[#C99D2E]/25 hover:text-[#9A7214] dark:hover:text-[#F0D078] text-xs font-mono font-bold text-slate-800 dark:text-slate-100 transition-colors cursor-pointer flex items-center justify-center';

  return (
    <div
      data-scientific-calc="true"
      data-calc-code={data.code}
      className="w-full min-w-[320px] rounded-xl bg-white dark:bg-[#0D0D11] border text-slate-900 dark:text-slate-100 shadow-lg overflow-hidden transition-shadow"
      style={{
        borderColor: selected ? accent : undefined,
        boxShadow: selected ? `0 0 0 2px ${accent}55` : undefined,
      }}
    >
      {/* Draggable Header */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#14141A] flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <Calculator className="w-3.5 h-3.5 shrink-0" style={{ color: accent }} />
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
              {node.label || 'Calculadora Científica'}
            </span>
          )}
        </div>

        <div className="nodrag nopan flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-sci-angle-toggle
            onClick={() => updateCalc({ angleMode: angleMode === 'deg' ? 'rad' : 'deg' })}
            title="Alternar Graus (DEG) / Radianos (RAD)"
            className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-200/80 dark:bg-white/10 text-slate-700 dark:text-slate-200 hover:bg-[#C99D2E] hover:text-slate-950 cursor-pointer"
          >
            {angleMode.toUpperCase()}
          </button>
          <button
            type="button"
            data-sci-history-toggle
            onClick={() => setShowHistory((h) => !h)}
            title="Histórico de cálculos"
            className={`p-1 rounded cursor-pointer transition-colors ${
              showHistory
                ? 'bg-[#C99D2E] text-slate-950'
                : 'text-slate-500 hover:bg-slate-200/80 dark:hover:bg-white/10'
            }`}
          >
            <History className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Display Screen */}
      <div className="nodrag nopan p-2.5 bg-slate-50/80 dark:bg-[#08090D] border-b border-slate-200 dark:border-white/10 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-bold text-[#C99D2E]">
            {data.code}
          </span>
          <div className="flex items-center gap-0.5">
            {(
              [
                { id: 'number', label: '123' },
                { id: 'currency', label: 'R$' },
                { id: 'percent', label: '%' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-sci-format={f.id}
                onClick={() => updateCalc({ format: f.id })}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                  activeFormat === f.id
                    ? 'bg-[#C99D2E] text-slate-950'
                    : 'text-slate-500 hover:bg-slate-200 dark:hover:bg-white/10'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Editable expression line */}
        <input
          ref={inputRef}
          type="text"
          data-sci-expr-input
          value={expr}
          onChange={(e) => {
            setErrorMsg(null);
            setExpr(e.target.value);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              handleEvaluate();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              handleClearEntry();
            }
          }}
          placeholder="Ex: MEDIA(120; 150; 180) ou (500+10%)*2"
          className="w-full bg-white dark:bg-[#121218] border border-slate-200 dark:border-white/10 focus:border-[#C99D2E] rounded-lg px-2 py-1.5 text-right font-mono text-xs text-slate-700 dark:text-slate-200 outline-none placeholder:text-slate-400"
        />

        {/* Big Tabular Result Readout */}
        <div className="flex items-baseline justify-between gap-2 px-1">
          <span className="text-[10px] text-slate-400 font-mono">
            {errorMsg ? 'Erro' : expr.trim() ? 'Resultado' : 'Valor atual'}
          </span>
          <div
            data-sci-display-result
            className={`font-mono tabular-nums text-2xl font-bold tracking-tight truncate ${
              errorMsg
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {errorMsg || formattedDisplay}
          </div>
        </div>

        {/* Optional Collapsible History Tape */}
        {showHistory && (
          <div className="mt-1 pt-1.5 border-t border-slate-200 dark:border-white/10 max-h-28 overflow-y-auto space-y-1">
            {history.length === 0 ? (
              <div className="text-[10px] text-slate-400 text-center py-1">
                Nenhum cálculo no histórico ainda.
              </div>
            ) : (
              history.map((item, idx) => (
                <button
                  key={`${item.expr}-${idx}`}
                  type="button"
                  onClick={() => {
                    setExpr(String(item.result).replace('.', ','));
                    setShowHistory(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-slate-200/70 dark:hover:bg-white/10 text-[11px] font-mono cursor-pointer text-left"
                >
                  <span className="truncate text-slate-500 dark:text-slate-400">
                    {item.expr}
                  </span>
                  <span className="font-bold text-[#C99D2E] shrink-0">
                    = {item.formatted}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Scientific + Statistical + Arithmetic Keypad */}
      <div className="nodrag nopan p-2.5 space-y-1.5">
        {/* Row 1: Consulting / Statistical Functions */}
        <div className="grid grid-cols-5 gap-1">
          <button type="button" onClick={() => insertToken('MEDIA(')} title="Média aritmética: MEDIA(10; 20; 30)" className={statBtnCls}>
            Média
          </button>
          <button type="button" onClick={() => insertToken('SOMA(')} title="Soma de valores: SOMA(10; 20; 30)" className={statBtnCls}>
            Soma
          </button>
          <button type="button" onClick={() => insertToken('MIN(')} title="Valor mínimo: MIN(10; 20; 30)" className={statBtnCls}>
            Mín
          </button>
          <button type="button" onClick={() => insertToken('MAX(')} title="Valor máximo: MAX(10; 20; 30)" className={statBtnCls}>
            Máx
          </button>
          <button type="button" onClick={() => insertToken(';')} title="Separador de valores para Média/Soma/Mín/Máx" className={statBtnCls}>
            ;
          </button>
        </div>

        {/* Row 2: Trig & Logs */}
        <div className="grid grid-cols-5 gap-1">
          <button type="button" onClick={() => insertToken('SIN(')} title="Seno" className={sciBtnCls}>sin</button>
          <button type="button" onClick={() => insertToken('COS(')} title="Cosseno" className={sciBtnCls}>cos</button>
          <button type="button" onClick={() => insertToken('TAN(')} title="Tangente" className={sciBtnCls}>tan</button>
          <button type="button" onClick={() => insertToken('LOG(')} title="Logaritmo base 10" className={sciBtnCls}>log</button>
          <button type="button" onClick={() => insertToken('LN(')} title="Logaritmo natural" className={sciBtnCls}>ln</button>
        </div>

        {/* Row 3: Roots, Powers & Factorial */}
        <div className="grid grid-cols-5 gap-1">
          <button type="button" onClick={() => wrapUnaryFn('SQRT(')} title="Raiz quadrada" className={sciBtnCls}>√x</button>
          <button type="button" onClick={() => wrapUnaryFn('(', ')^2')} title="Ao quadrado (x²)" className={sciBtnCls}>x²</button>
          <button type="button" onClick={() => insertToken('^')} title="Potência (xʸ)" className={sciBtnCls}>xʸ</button>
          <button type="button" onClick={() => wrapUnaryFn('1/(', ')')} title="Inverso (1/x)" className={sciBtnCls}>1/x</button>
          <button type="button" onClick={() => wrapUnaryFn('FAT(')} title="Fatorial (n!)" className={sciBtnCls}>n!</button>
        </div>

        {/* Row 4: Grouping, Pi, Clear */}
        <div className="grid grid-cols-5 gap-1">
          <button type="button" onClick={() => insertToken('(')} className={sciBtnCls}>(</button>
          <button type="button" onClick={() => insertToken(')')} className={sciBtnCls}>)</button>
          <button type="button" onClick={() => insertToken('π')} title="Pi (3,14159...)" className={sciBtnCls}>π</button>
          <button type="button" onClick={handleClearEntry} title="Limpar entrada (Esc)" className="h-7 rounded-md bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-[11px] font-mono font-bold text-rose-700 dark:text-rose-300 cursor-pointer">
            CE
          </button>
          <button type="button" onClick={handleClearAll} title="Limpar tudo" className="h-7 rounded-md bg-rose-100 dark:bg-rose-500/25 hover:bg-rose-200 dark:hover:bg-rose-500/35 text-[11px] font-mono font-bold text-rose-800 dark:text-rose-200 cursor-pointer">
            C
          </button>
        </div>

        {/* Rows 5-8: Standard Arithmetic Keypad */}
        <div className="grid grid-cols-5 gap-1">
          <button type="button" onClick={() => insertToken('7')} className={numBtnCls}>7</button>
          <button type="button" onClick={() => insertToken('8')} className={numBtnCls}>8</button>
          <button type="button" onClick={() => insertToken('9')} className={numBtnCls}>9</button>
          <button type="button" onClick={() => insertToken('/')} className={opBtnCls}>÷</button>
          <button type="button" onClick={handleBackspace} title="Apagar último caractere" className={opBtnCls}>
            <Delete className="w-3.5 h-3.5" />
          </button>

          <button type="button" onClick={() => insertToken('4')} className={numBtnCls}>4</button>
          <button type="button" onClick={() => insertToken('5')} className={numBtnCls}>5</button>
          <button type="button" onClick={() => insertToken('6')} className={numBtnCls}>6</button>
          <button type="button" onClick={() => insertToken('*')} className={opBtnCls}>×</button>
          <button type="button" onClick={() => insertToken('%')} title="Porcentagem" className={opBtnCls}>%</button>

          <button type="button" onClick={() => insertToken('1')} className={numBtnCls}>1</button>
          <button type="button" onClick={() => insertToken('2')} className={numBtnCls}>2</button>
          <button type="button" onClick={() => insertToken('3')} className={numBtnCls}>3</button>
          <button type="button" onClick={() => insertToken('-')} className={opBtnCls}>−</button>
          <button type="button" onClick={handleToggleSign} title="Inverter sinal" className={opBtnCls}>±</button>

          <button type="button" onClick={() => insertToken('0')} className={numBtnCls}>0</button>
          <button type="button" onClick={() => insertToken(',')} className={numBtnCls}>,</button>
          <button type="button" onClick={() => insertToken('E')} title="Constante de Euler (e)" className={sciBtnCls}>e</button>
          <button type="button" onClick={() => insertToken('+')} className={opBtnCls}>+</button>
          <button
            type="button"
            data-sci-equals
            onClick={handleEvaluate}
            title="Calcular (= / Enter)"
            className="h-8 rounded-md bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 text-sm font-mono font-extrabold shadow-xs cursor-pointer flex items-center justify-center"
          >
            =
          </button>
        </div>
      </div>

      {/* Convert Result to Connectable Card Footer */}
      {onSpawnValueCard && (
        <div className="nodrag nopan px-2.5 py-2 border-t border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#14141A] flex items-center gap-1.5">
          <input
            type="text"
            data-sci-card-label
            value={cardLabelDraft}
            onChange={(e) => setCardLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSpawnCard();
              }
            }}
            placeholder="Nome do card (opcional)..."
            className="flex-1 min-w-0 h-7 px-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#08090D] text-[11px] text-slate-800 dark:text-slate-100 outline-none focus:border-[#C99D2E]"
          />
          <button
            type="button"
            data-sci-spawn-card
            onClick={handleSpawnCard}
            title="Transformar o valor calculado em um card conectável no mapa mental"
            className="h-7 px-2.5 rounded-lg bg-[#C99D2E] hover:bg-[#b58a24] text-slate-950 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <PlusSquare className="w-3.5 h-3.5" />
            <span>Gerar Card</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
};
