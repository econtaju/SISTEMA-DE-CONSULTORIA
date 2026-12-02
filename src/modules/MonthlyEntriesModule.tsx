import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Calculator,
  ClipboardPaste,
  Eye,
  FileSpreadsheet,
  History,
  LineChart,
  MessageSquare,
  Search,
  Upload,
} from 'lucide-react';
import type {
  Department,
  EntryHistoryItem,
  Goal,
  Indicator,
  IndicatorCategory,
  MonthlyEntry,
  NavModule,
} from '../types';
import { apiFetch } from '../services/api';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import { IndicatorHistoryDrawer } from '../components/shared/IndicatorHistoryDrawer';
import {
  BR_MINUS,
  MONTHS_PT_SHORT,
  formatBRNumber,
  formatIndicatorValue,
  parseBRNumber,
} from '../utils/brNumber';
import { aggregateIndicatorValues, evaluateTargetSentiment } from '../utils/analyticsEngine';
import { formatFormulaHuman } from '../utils/formulaEngine';
import { resolveUnifiedIndicatorTarget } from '../utils/goalTargetResolver';

interface MonthlyEntriesModuleProps {
  companyId: number;
  year: number;
  month: number;
  onChangeYear: (y: number) => void;
  onDataChanged: () => void;
  onNavigate?: (mod: NavModule) => void;
  onEditGoalForIndicator?: (indicatorId: number) => void;
}

const AGGREGATION_SHORT: Record<Indicator['aggregation'], string> = {
  sum: 'Soma 12m',
  avg: 'Média',
  last: 'Último mês',
  min: 'Mínimo',
  max: 'Máximo',
  formula_recalc: 'Fórmula',
};

const UNIT_SHORT: Record<Indicator['unit'], string> = {
  currency: 'R$',
  percent: '%',
  integer: 'int',
  decimal: 'dec',
  days: 'dias',
  hours: 'h',
  units: 'un.',
  index: 'índice',
  custom: 'un.',
};

/**
 * Compact tabular formatter designed specifically for the 12-month single-screen view:
 * - Removes repetitive "R$" prefixes (unit is clearly labeled in the row header)
 * - Displays integer currency with pt-BR thousand separators (e.g. "485.000", "1.250.000")
 *   so all 12 months fit uniformly on screen without truncation; switches to M only >= 10M.
 */
function formatGridCellValue(
  value: number | null | undefined,
  ind: Indicator,
  compact: boolean
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const normalized = Object.is(value, -0) ? 0 : value;
  if (!compact) {
    return formatIndicatorValue(normalized, ind.unit, ind.decimals, ind.customUnit);
  }

  const isNeg = normalized < 0;
  const abs = Math.abs(normalized);
  const sign = isNeg ? BR_MINUS : '';

  switch (ind.unit) {
    case 'currency':
      if (abs >= 10_000_000) {
        return `${sign}${(abs / 1_000_000).toLocaleString('pt-BR', {
          minimumFractionDigits: 1,
          maximumFractionDigits: 2,
        })}M`;
      }
      return `${sign}${Math.round(abs).toLocaleString('pt-BR')}`;
    case 'percent':
      return `${formatBRNumber(normalized, Math.min(1, ind.decimals))}%`;
    case 'integer':
      return formatBRNumber(Math.round(normalized), 0);
    case 'days':
      return `${formatBRNumber(normalized, 0)}d`;
    case 'hours':
      return `${formatBRNumber(normalized, 0)}h`;
    case 'index':
      return `${formatBRNumber(normalized, Math.min(2, ind.decimals))}x`;
    case 'units':
      return formatBRNumber(Math.round(normalized), 0);
    default:
      return formatBRNumber(normalized, Math.min(1, ind.decimals));
  }
}

export const MonthlyEntriesModule: React.FC<MonthlyEntriesModuleProps> = ({
  companyId,
  year,
  month,
  onChangeYear,
  onDataChanged,
  onNavigate,
  onEditGoalForIndicator,
}) => {
  const { notify } = useToast();
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [categories, setCategories] = useState<IndicatorCategory[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [history, setHistory] = useState<EntryHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [showSubtotals, setShowSubtotals] = useState(true);
  const [densityMode, setDensityMode] = useState<'compact12' | 'exact'>('compact12');
  const [clientMode, setClientMode] = useState(false);

  // Instant indicator history & evolution drawer
  const [inspectedIndicator, setInspectedIndicator] = useState<Indicator | null>(null);

  // Note / source modal for a specific cell
  const [cellNoteTarget, setCellNoteTarget] = useState<{
    indicator: Indicator;
    month: number;
    notes: string;
    source: string;
  } | null>(null);

  // Global History modal
  const [historyOpen, setHistoryOpen] = useState(false);

  // Quick paste row modal
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteIndicatorId, setPasteIndicatorId] = useState('');
  const [pasteStartMonth, setPasteStartMonth] = useState('1');
  const [pasteText, setPasteText] = useState('');

  // CSV/Excel Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRows, setImportRows] = useState<Record<string, unknown>[]>([]);
  const [importMonthCol, setImportMonthCol] = useState('');
  const [importMapping, setImportMapping] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [inds, ents, cats, depts, goalsRes] = await Promise.all([
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<MonthlyEntry[]>(`/api/companies/${companyId}/entries?year=${year}`),
        apiFetch<IndicatorCategory[]>(`/api/companies/${companyId}/categories`),
        apiFetch<Department[]>(`/api/companies/${companyId}/departments`),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${companyId}/goals`),
      ]);
      setIndicators(inds);
      setEntries(ents);
      setCategories(cats);
      setDepartments(depts);
      setGoals(goalsRes.goals || []);
    } catch {
      notify('Erro ao carregar lançamentos mensais.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [companyId, year]);

  const codeToName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const i of indicators) map[i.code] = i.name;
    return map;
  }, [indicators]);

  const entryMap = useMemo(() => {
    const map = new Map<string, MonthlyEntry>();
    for (const e of entries) {
      map.set(`${e.indicatorId}-${e.month}`, e);
    }
    return map;
  }, [entries]);

  // Compute annual consolidated aggregate for every indicator (respecting formula_recalc so % are never summed!)
  const ytdByIndicator = useMemo(() => {
    const byCode: Record<string, number | null> = {};
    const byId = new Map<number, number | null>();

    for (const ind of indicators) {
      const vals = Array.from({ length: 12 }, (_, idx) => {
        const e = entryMap.get(`${ind.id}-${idx + 1}`);
        return e ? e.value : null;
      });
      if (ind.aggregation !== 'formula_recalc') {
        const agg = aggregateIndicatorValues(ind, vals);
        byCode[ind.code] = agg;
        byId.set(ind.id, agg);
      }
    }
    for (const ind of indicators) {
      if (ind.aggregation === 'formula_recalc') {
        const vals = Array.from({ length: 12 }, (_, idx) => {
          const e = entryMap.get(`${ind.id}-${idx + 1}`);
          return e ? e.value : null;
        });
        const agg = aggregateIndicatorValues(ind, vals, indicators, byCode);
        byCode[ind.code] = agg;
        byId.set(ind.id, agg);
      }
    }
    return byId;
  }, [indicators, entryMap]);

  const filteredIndicators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return indicators.filter((ind) => {
      if (catFilter && ind.category !== catFilter) return false;
      if (deptFilter && ind.department !== deptFilter) return false;
      if (q && !`${ind.name} ${ind.code} ${ind.category}`.toLowerCase().includes(q)) return false;
      if (onlyPending) {
        if (ind.type === 'calculated' && ind.formula) return false;
        const hasMissing = Array.from({ length: 12 }, (_, idx) => {
          const e = entryMap.get(`${ind.id}-${idx + 1}`);
          return !e || e.value === null;
        }).some(Boolean);
        if (!hasMissing) return false;
      }
      return true;
    });
  }, [indicators, catFilter, deptFilter, search, onlyPending, entryMap]);

  const groupedIndicators = useMemo(() => {
    const groups = new Map<string, Indicator[]>();
    for (const ind of filteredIndicators) {
      const cat = ind.category || 'Outros';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat)!.push(ind);
    }
    return Array.from(groups.entries());
  }, [filteredIndicators]);

  const saveCell = async (
    indicator: Indicator,
    monthNum: number,
    value: number | null,
    extra?: { notes?: string; source?: string }
  ) => {
    try {
      const res = await apiFetch<{ savedCount: number; entries: MonthlyEntry[] }>(
        `/api/companies/${companyId}/entries/batch`,
        {
          method: 'POST',
          body: JSON.stringify({
            entries: [
              {
                indicatorId: indicator.id,
                year,
                month: monthNum,
                value,
                notes: extra?.notes,
                source: extra?.source,
              },
            ],
          }),
        }
      );
      setEntries(res.entries.filter((e) => e.year === year));
      notify(`${indicator.name} (${MONTHS_PT_SHORT[monthNum - 1]}/${year}) salvo e recalculado.`);
      onDataChanged();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar lançamento.', 'error');
    }
  };

  const openHistory = async () => {
    try {
      const rows = await apiFetch<EntryHistoryItem[]>(
        `/api/companies/${companyId}/entries/history`
      );
      setHistory(rows);
      setHistoryOpen(true);
    } catch {
      notify('Erro ao carregar histórico.', 'error');
    }
  };

  const handlePasteBatch = async () => {
    const indId = Number(pasteIndicatorId);
    const startM = Number(pasteStartMonth) || 1;
    if (!indId || !pasteText.trim()) {
      notify('Selecione o indicador e cole os valores separados por Tab, ponto e vírgula ou quebra de linha.', 'error');
      return;
    }
    const rawTokens = pasteText
      .trim()
      .split(/[\t;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const payload: { indicatorId: number; year: number; month: number; value: number | null }[] = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const m = startM + i;
      if (m > 12) break;
      const parsed = parseBRNumber(rawTokens[i]);
      if (!parsed.valid) {
        notify(`Valor inválido na posição ${i + 1}: "${rawTokens[i]}".`, 'error');
        return;
      }
      payload.push({ indicatorId: indId, year, month: m, value: parsed.value });
    }
    if (payload.length === 0) return;

    try {
      const res = await apiFetch<{ entries: MonthlyEntry[] }>(
        `/api/companies/${companyId}/entries/batch`,
        {
          method: 'POST',
          body: JSON.stringify({ entries: payload }),
        }
      );
      setEntries(res.entries.filter((e) => e.year === year));
      setPasteOpen(false);
      setPasteText('');
      notify(`${payload.length} mês(es) colado(s) e recalculado(s) com sucesso.`);
      onDataChanged();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao colar dados.', 'error');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify('Arquivo excede o limite de 5 MB.', 'error');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, {
        type: 'array',
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      if (rawRows.length === 0) {
        notify('A planilha está vazia.', 'error');
        return;
      }
      const blocked = new Set(['__proto__', 'constructor', 'prototype']);
      const headers = Object.keys(rawRows[0]).filter((h) => !blocked.has(h));
      const rows = rawRows.slice(0, 500).map((r) => {
        const clean: Record<string, unknown> = Object.create(null);
        for (const h of headers) {
          clean[h] = r[h];
        }
        return clean;
      });
      setImportHeaders(headers);
      setImportRows(rows);
      const guessMonth =
        headers.find((h) => /m[eê]s|month|compet/i.test(h)) || headers[0] || '';
      setImportMonthCol(guessMonth);

      const autoMap: Record<string, string> = {};
      const manualInds = indicators.filter((i) => !(i.type === 'calculated' && i.formula));
      for (const h of headers) {
        if (h === guessMonth) continue;
        const normH = h.toLowerCase().trim();
        const match = manualInds.find(
          (ind) =>
            ind.name.toLowerCase() === normH ||
            ind.code.toLowerCase() === normH ||
            ind.name.toLowerCase().includes(normH)
        );
        if (match) autoMap[h] = String(match.id);
      }
      setImportMapping(autoMap);
    } catch {
      notify('Não foi possível ler o arquivo CSV/Excel.', 'error');
    }
  };

  const parseMonthNumber = (raw: unknown): number | null => {
    const s = String(raw || '').trim().toLowerCase();
    const num = Number(s);
    if (Number.isInteger(num) && num >= 1 && num <= 12) return num;
    const idx = MONTHS_PT_SHORT.findIndex((m) => s.startsWith(m.toLowerCase()));
    if (idx >= 0) return idx + 1;
    const mMatch = s.match(/(\d{1,2})[/-](\d{4})/) || s.match(/(\d{4})[/-](\d{1,2})/);
    if (mMatch) {
      const a = Number(mMatch[1]);
      const b = Number(mMatch[2]);
      return a > 12 ? (b >= 1 && b <= 12 ? b : null) : a >= 1 && a <= 12 ? a : null;
    }
    return null;
  };

  const importPreviewEntries = useMemo(() => {
    const list: {
      indicatorId: number;
      indicatorName: string;
      month: number;
      value: number | null;
      valid: boolean;
      raw: string;
    }[] = [];
    for (const row of importRows) {
      const m = parseMonthNumber(row[importMonthCol]);
      if (!m) continue;
      for (const [col, indIdStr] of Object.entries(importMapping)) {
        if (!indIdStr) continue;
        const ind = indicators.find((i) => String(i.id) === indIdStr);
        if (!ind) continue;
        const rawStr = String(row[col] ?? '').trim();
        if (rawStr === '') continue;
        const parsed = parseBRNumber(rawStr);
        list.push({
          indicatorId: ind.id,
          indicatorName: ind.name,
          month: m,
          value: parsed.value,
          valid: parsed.valid,
          raw: rawStr,
        });
      }
    }
    return list;
  }, [importRows, importMonthCol, importMapping, indicators]);

  const confirmImport = async () => {
    const validItems = importPreviewEntries.filter((x) => x.valid);
    if (validItems.length === 0) {
      notify('Nenhum lançamento válido encontrado na prévia.', 'error');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch<{ savedCount: number; entries: MonthlyEntry[] }>(
        `/api/companies/${companyId}/entries/batch`,
        {
          method: 'POST',
          body: JSON.stringify({
            entries: validItems.map((v) => ({
              indicatorId: v.indicatorId,
              year,
              month: v.month,
              value: v.value,
              source: 'Importação CSV/Excel',
            })),
          }),
        }
      );
      setEntries(res.entries.filter((e) => e.year === year));
      setImportOpen(false);
      setImportRows([]);
      setImportHeaders([]);
      notify(`${res.savedCount} lançamento(s) importado(s) e fórmulas recalculadas.`);
      onDataChanged();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro na importação.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const manualIndicators = indicators.filter((i) => !(i.type === 'calculated' && i.formula));
  const isCompact = densityMode === 'compact12';

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Lançamentos mensais ({year})
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Visão anual de Jan a Dez com colunas uniformes — clique no indicador para histórico ou na
            célula para lançar.
            {onNavigate && (
              <span className="ml-2 inline-flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onNavigate('initial_analysis')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Raio-X Inicial
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Ver no Dashboard
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('goals')}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Metas
                </button>
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Density segmented switch */}
          <div
            role="group"
            aria-label="Modo de exibição da tabela"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700"
          >
            <button
              type="button"
              onClick={() => setDensityMode('compact12')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isCompact
                  ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              12 meses na tela
            </button>
            <button
              type="button"
              onClick={() => setDensityMode('exact')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                !isCompact
                  ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Exato (R$ 0,00)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setClientMode((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              clientMode
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{clientMode ? 'Sair do modo cliente' : 'Modo cliente'}</span>
          </button>

          {!clientMode && (
            <>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-indigo-500" />
                <span>Colar em lote</span>
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-600" />
                <span>Importar</span>
              </button>
              <button
                type="button"
                onClick={() => void openHistory()}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5 text-slate-500" />
                <span>Histórico geral</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center gap-2.5">
        <div className="w-24">
          <SearchableSelect
            ariaLabel="Selecionar ano dos lançamentos"
            clearable={false}
            value={String(year)}
            onChange={(v) => onChangeYear(Number(v))}
            options={[2024, 2025, 2026, 2027].map((y) => ({ value: String(y), label: String(y) }))}
          />
        </div>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar indicador..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <SearchableSelect
          className="w-40"
          placeholder="Categoria"
          value={catFilter}
          onChange={setCatFilter}
          options={categories.map((c) => ({ value: c.name, label: c.name }))}
        />

        <SearchableSelect
          className="w-40"
          placeholder="Departamento"
          value={deptFilter}
          onChange={setDeptFilter}
          options={departments.map((d) => ({ value: d.name, label: d.name }))}
        />

        {!clientMode && (
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={onlyPending}
              onChange={(e) => setOnlyPending(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 accent-[#D4AF37]"
            />
            <span>Pendentes</span>
          </label>
        )}

        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
          <input
            type="checkbox"
            checked={showSubtotals}
            onChange={(e) => setShowSubtotals(e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-600 accent-[#D4AF37]"
          />
          <span>Agrupar categorias</span>
        </label>
      </div>

      {/* Visual legend bar for clarity with clients */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
            <span>Linha manual (editável)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800" />
            <span className="font-medium text-indigo-700 dark:text-indigo-300">
              Linha calculada / totalizador automático (com fórmula visível)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <LineChart className="w-3.5 h-3.5 text-indigo-500" />
            <span>Clique no nome do indicador para abrir gráfico e histórico</span>
          </span>
        </div>
        {isCompact && (
          <span className="text-slate-400 dark:text-slate-500">
            Valores em R$ sem centavos na grade 12m — passe o mouse ou clique para ver centavos
          </span>
        )}
      </div>

      {/* Spreadsheet Grid */}
      {!loading && filteredIndicators.length === 0 ? (
        <EmptyState
          icon={<FileSpreadsheet className="w-5 h-5" />}
          title="Nenhum indicador para lançamento"
          description="Cadastre indicadores na aba Indicadores ou ajuste os filtros acima."
        />
      ) : (
        <div className="table-gradient-shell overflow-x-auto">
          <table
            className={`w-full border-collapse ${
              isCompact ? 'table-fixed min-w-[1060px]' : 'min-w-[1860px]'
            }`}
          >
            {isCompact && (
              <colgroup>
                <col className="w-[186px]" />
                {MONTHS_PT_SHORT.map((m) => (
                  <col key={m} />
                ))}
                <col className="w-[84px]" />
                <col className="w-[74px]" />
              </colgroup>
            )}
            <thead>
              <tr className="table-gradient-head">
                <th
                  className={`sticky left-0 z-20 bg-[#F5F1E6] dark:bg-[#15141A] text-left font-semibold text-slate-800 dark:text-[#F0D078] border-r border-slate-200 dark:border-[#D4AF37]/20 ${
                    isCompact ? 'py-2.5 px-2.5 text-[11px]' : 'py-3 px-4 text-xs min-w-[240px]'
                  }`}
                >
                  Indicador / Composição
                </th>
                {MONTHS_PT_SHORT.map((m, idx) => {
                  const mNum = idx + 1;
                  const isActiveMonth = mNum === month;
                  return (
                    <th
                      key={m}
                      className={`text-right font-semibold tabular-nums transition-colors ${
                        isCompact ? 'py-2.5 px-1 text-[11px]' : 'py-3 px-2 text-xs min-w-[116px]'
                      } ${
                        isActiveMonth
                          ? 'bg-[#D4AF37]/20 dark:bg-[#D4AF37]/18 text-[#75530B] dark:text-[#F5E09B]'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isCompact ? m : `${m}/${String(year).slice(-2)}`}
                      <span className="sr-only"> mês {mNum}</span>
                    </th>
                  );
                })}
                <th
                  className={`text-right font-semibold text-[#75530B] dark:text-[#F0D078] bg-[#D4AF37]/15 dark:bg-[#D4AF37]/14 border-l border-[#D4AF37]/25 ${
                    isCompact ? 'py-2.5 px-1.5 text-[11px]' : 'py-3 px-3 text-xs min-w-[124px]'
                  }`}
                >
                  Consolidado
                </th>
                <th
                  className={`text-right font-semibold text-slate-600 dark:text-slate-300 border-l border-slate-200/70 dark:border-white/[0.06] ${
                    isCompact ? 'py-2.5 px-1.5 text-[11px]' : 'py-3 px-3 text-xs min-w-[104px]'
                  }`}
                >
                  Meta
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {(showSubtotals
                ? groupedIndicators
                : ([['Todos os Indicadores', filteredIndicators]] as [string, Indicator[]][])
              ).map(([groupName, list]) => {
                const manualCount = list.filter((i) => !(i.type === 'calculated' && i.formula)).length;
                const calcCount = list.length - manualCount;
                return (
                  <React.Fragment key={groupName}>
                    {showSubtotals && (
                      <tr className="table-gradient-group">
                        <td
                          colSpan={15}
                          className={`sticky left-0 font-display font-bold text-[#75530B] dark:text-[#F0D078] ${
                            isCompact ? 'py-1.5 px-2.5 text-[11px]' : 'py-2 px-4 text-xs'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>{groupName}</span>
                            <span className="font-sans font-normal text-[10.5px] text-slate-500 dark:text-slate-400">
                              {manualCount} manual(is) · {calcCount} calculado(s)
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {list.map((ind) => {
                      const isCalc = ind.type === 'calculated' && Boolean(ind.formula);
                      const ytdVal = ytdByIndicator.get(ind.id) ?? null;
                      const humanFormula = isCalc
                        ? formatFormulaHuman(ind.formula, codeToName)
                        : '';
                      const unitTag =
                        ind.unit === 'custom' && ind.customUnit
                          ? ind.customUnit
                          : UNIT_SHORT[ind.unit];
                      const aggTag = AGGREGATION_SHORT[ind.aggregation] || 'Soma 12m';

                      // Compare active month (or latest filled) vs unified single-source target
                      const unifiedTarget = resolveUnifiedIndicatorTarget(ind, goals, year, month);
                      const activeEntryVal = entryMap.get(`${ind.id}-${month}`)?.value ?? null;
                      const refValForMeta = activeEntryVal ?? ytdVal;
                      const targetSentiment = evaluateTargetSentiment(
                        refValForMeta,
                        unifiedTarget.value,
                        ind.direction,
                        ind.targetRangeMin,
                        ind.targetRangeMax
                      );

                      return (
                        <tr
                          key={ind.id}
                          className={`group transition-colors ${
                            isCalc
                              ? 'table-gradient-calc border-t border-[#D4AF37]/20'
                              : 'table-gradient-row'
                          }`}
                        >
                          <td
                            className={`sticky left-0 z-10 border-r border-slate-200 dark:border-white/[0.07] align-middle ${
                              isCalc
                                ? 'bg-[#F8F3E4] dark:bg-[#17140D]'
                                : 'bg-white dark:bg-[#0D0D11] group-hover:bg-[#FAF8F2] dark:group-hover:bg-[#141318]'
                            } ${isCompact ? 'py-1.5 px-2.5' : 'py-2 px-4'}`}
                          >
                            <button
                              type="button"
                              onClick={() => setInspectedIndicator(ind)}
                              title={
                                isCalc
                                  ? `${ind.name} — Fórmula: = ${humanFormula} (Clique para ver evolução e histórico)`
                                  : `${ind.name} (${unitTag} · ${aggTag}) — Clique para ver evolução e histórico`
                              }
                              className="w-full text-left group/label cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                            >
                              <div className="flex items-center gap-1 min-w-0">
                                {isCalc && (
                                  <Calculator className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                )}
                                <span
                                  className={`truncate block leading-tight group-hover/label:text-indigo-600 dark:group-hover/label:text-indigo-400 transition-colors ${
                                    isCompact ? 'text-[11.5px]' : 'text-xs'
                                  } ${
                                    isCalc
                                      ? 'font-bold text-indigo-950 dark:text-indigo-200'
                                      : 'font-medium text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {ind.name}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[10px] leading-tight truncate text-slate-400 dark:text-slate-500">
                                {isCalc ? (
                                  <span className="font-mono text-indigo-600/90 dark:text-indigo-400/90">
                                    = {humanFormula}
                                  </span>
                                ) : (
                                  <span>
                                    {unitTag} · {aggTag}
                                  </span>
                                )}
                              </div>
                            </button>
                          </td>

                          {MONTHS_PT_SHORT.map((mLabel, idx) => {
                            const monthNum = idx + 1;
                            const entry = entryMap.get(`${ind.id}-${monthNum}`);
                            const val = entry ? entry.value : null;
                            const isPending = !isCalc && val === null;
                            const isActiveMonth = monthNum === month;
                            const fullExact =
                              val !== null
                                ? formatIndicatorValue(val, ind.unit, ind.decimals, ind.customUnit)
                                : 'Pendente';
                            const cellTooltip = [
                              `${ind.name} · ${mLabel}/${year}: ${fullExact}`,
                              isCalc && humanFormula ? `Fórmula: = ${humanFormula}` : null,
                              entry?.notes ? `Obs.: ${entry.notes}` : null,
                              entry?.source && !isCalc ? `Fonte: ${entry.source}` : null,
                            ]
                              .filter(Boolean)
                              .join('\n');

                            return (
                              <td
                                key={monthNum}
                                className={`align-middle relative ${
                                  isCompact ? 'p-0.5' : 'p-1'
                                } ${
                                  isActiveMonth
                                    ? 'bg-indigo-50/40 dark:bg-indigo-950/25'
                                    : !clientMode && isPending
                                      ? 'bg-amber-50/30 dark:bg-amber-500/5'
                                      : ''
                                }`}
                              >
                                <div className="relative flex items-center">
                                  <div className="flex-1 min-w-0">
                                    <BrNumericInput
                                      variant="cell"
                                      compact={isCompact}
                                      unit={ind.unit}
                                      customUnit={ind.customUnit}
                                      decimals={ind.decimals}
                                      value={val}
                                      readOnly={isCalc || clientMode}
                                      ariaLabel={`${ind.name} ${mLabel}/${year}`}
                                      placeholder="—"
                                      tooltip={cellTooltip}
                                      displayFormatter={(v) => formatGridCellValue(v, ind, isCompact)}
                                      className={
                                        isCalc
                                          ? 'font-semibold text-indigo-950 dark:text-indigo-200'
                                          : ''
                                      }
                                      onConfirm={(nextVal) => saveCell(ind, monthNum, nextVal)}
                                    />
                                  </div>
                                  {!isCalc && !clientMode && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCellNoteTarget({
                                          indicator: ind,
                                          month: monthNum,
                                          notes: entry?.notes || '',
                                          source: entry?.source || ind.source || '',
                                        })
                                      }
                                      title={
                                        entry?.notes
                                          ? `Obs.: ${entry.notes}`
                                          : 'Adicionar observação ou fonte'
                                      }
                                      aria-label={`Observação ${ind.name} ${mLabel}`}
                                      className={`${
                                        isCompact
                                          ? 'absolute left-0.5 top-0.5 p-0.5 rounded'
                                          : 'p-1 rounded'
                                      } transition-opacity cursor-pointer ${
                                        entry?.notes
                                          ? 'text-indigo-500 opacity-100'
                                          : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-indigo-500'
                                      }`}
                                    >
                                      <MessageSquare className={isCompact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
                                    </button>
                                  )}
                                </div>
                              </td>
                            );
                          })}

                          <td
                            title={`${ind.name} — Consolidado (${aggTag}): ${formatIndicatorValue(
                              ytdVal,
                              ind.unit,
                              ind.decimals,
                              ind.customUnit
                            )}`}
                            className={`text-right font-mono tabular-nums font-bold text-indigo-900 dark:text-indigo-200 bg-indigo-50/45 dark:bg-indigo-950/30 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap ${
                              isCompact ? 'py-1.5 px-1.5 text-[11px]' : 'py-2 px-3 text-xs'
                            }`}
                          >
                            <div>{formatGridCellValue(ytdVal, ind, isCompact)}</div>
                            {isCompact && (
                              <div className="font-sans font-normal text-[9px] text-indigo-600/75 dark:text-indigo-400/80 leading-none mt-0.5">
                                {aggTag}
                              </div>
                            )}
                          </td>

                          <td
                            title={`Meta (${MONTHS_PT_SHORT[month - 1]}/${year}): ${formatIndicatorValue(
                              unifiedTarget.value,
                              ind.unit,
                              ind.decimals,
                              ind.customUnit
                            )} — somente leitura`}
                            className={`text-right font-mono tabular-nums border-l border-slate-100 dark:border-slate-800/70 whitespace-nowrap ${
                              isCompact ? 'py-1.5 px-1.5 text-[11px]' : 'py-2 px-3 text-xs'
                            } ${
                              unifiedTarget.value === null
                                ? 'text-slate-400 dark:text-slate-500'
                                : targetSentiment === 'positive'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : targetSentiment === 'critical'
                                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <div>{formatGridCellValue(unifiedTarget.value, ind, isCompact)}</div>
                            {!clientMode && (onEditGoalForIndicator || onNavigate) && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (onEditGoalForIndicator) {
                                    onEditGoalForIndicator(ind.id);
                                  } else {
                                    onNavigate?.('goals');
                                  }
                                }}
                                aria-label={`Editar meta de ${ind.name}`}
                                className="font-sans font-medium text-[9px] text-[#8F6710] dark:text-[#E5C158]/80 hover:underline leading-none mt-0.5 cursor-pointer block ml-auto"
                              >
                                editar meta
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Instant Indicator History & Evolution Drawer */}
      <IndicatorHistoryDrawer
        open={Boolean(inspectedIndicator)}
        onClose={() => setInspectedIndicator(null)}
        companyId={companyId}
        indicator={inspectedIndicator}
        allIndicators={indicators}
        year={year}
        selectedMonth={month}
        entriesOverride={entries}
      />

      {/* Cell Note & Source Modal */}
      <Modal
        open={Boolean(cellNoteTarget)}
        onClose={() => setCellNoteTarget(null)}
        title={
          cellNoteTarget
            ? `Detalhes — ${cellNoteTarget.indicator.name} (${MONTHS_PT_SHORT[cellNoteTarget.month - 1]}/${year})`
            : ''
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCellNoteTarget(null)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (!cellNoteTarget) return;
                const current = entryMap.get(
                  `${cellNoteTarget.indicator.id}-${cellNoteTarget.month}`
                );
                void saveCell(cellNoteTarget.indicator, cellNoteTarget.month, current?.value ?? null, {
                  notes: cellNoteTarget.notes,
                  source: cellNoteTarget.source,
                });
                setCellNoteTarget(null);
              }}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar detalhes
            </button>
          </>
        }
      >
        {cellNoteTarget && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Fonte da informação
              </label>
              <input
                type="text"
                value={cellNoteTarget.source}
                onChange={(e) => setCellNoteTarget({ ...cellNoteTarget, source: e.target.value })}
                placeholder="Ex.: ERP Omie / Balancete Contábil"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Observações do lançamento
              </label>
              <textarea
                rows={3}
                value={cellNoteTarget.notes}
                onChange={(e) => setCellNoteTarget({ ...cellNoteTarget, notes: e.target.value })}
                placeholder="Anote eventos extraordinários, reajustes ou ressalvas deste mês..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Paste Batch Modal */}
      <Modal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Colar lançamentos em lote"
        subtitle="Copie uma linha ou coluna do Excel/ERP e cole abaixo para preencher múltiplos meses de uma vez."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handlePasteBatch()}
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Confirmar e salvar lote
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <SearchableSelect
                label="Indicador manual"
                placeholder="Selecione o indicador..."
                value={pasteIndicatorId}
                onChange={setPasteIndicatorId}
                options={manualIndicators.map((i) => ({
                  value: String(i.id),
                  label: i.name,
                  group: i.category,
                }))}
              />
            </div>
            <SearchableSelect
              label="Mês inicial"
              clearable={false}
              value={pasteStartMonth}
              onChange={setPasteStartMonth}
              options={MONTHS_PT_SHORT.map((m, idx) => ({
                value: String(idx + 1),
                label: `${m}/${year}`,
              }))}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Valores (separados por Tab, ponto e vírgula ou quebra de linha)
            </label>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Ex.: 150.000,00; 162.500,50; 171.200,00"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
            />
          </div>
        </div>
      </Modal>

      {/* CSV / Excel Import Wizard */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={`Importar lançamentos via CSV ou Excel (${year})`}
        subtitle="Associe as colunas do arquivo aos indicadores cadastrados e confira a prévia validada antes de confirmar."
        size="xl"
        footer={
          <>
            <span className="text-xs text-slate-500 mr-auto">
              {importPreviewEntries.filter((x) => x.valid).length} valor(es) válido(s) pronto(s)
            </span>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={importing || importPreviewEntries.filter((x) => x.valid).length === 0}
              onClick={() => void confirmImport()}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {importing ? 'Importando...' : 'Confirmar importação'}
            </button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center">
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => void handleFileUpload(e)}
              className="text-sm text-slate-600 dark:text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
            />
            <p className="text-xs text-slate-500 mt-2">
              Esperado: 1 coluna indicando o mês (1–12 ou Jan–Dez) e colunas numéricas para cada
              indicador.
            </p>
          </div>

          {importHeaders.length > 0 && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SearchableSelect
                  label="Coluna que identifica o mês"
                  clearable={false}
                  value={importMonthCol}
                  onChange={setImportMonthCol}
                  options={importHeaders.map((h) => ({ value: h, label: h }))}
                />
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Mapeamento de colunas para indicadores manuais
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {importHeaders
                    .filter((h) => h !== importMonthCol)
                    .map((col) => (
                      <div
                        key={col}
                        className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 w-36 truncate">
                          {col}
                        </span>
                        <div className="flex-1">
                          <SearchableSelect
                            placeholder="Ignorar coluna"
                            value={importMapping[col] || ''}
                            onChange={(v) => setImportMapping((m) => ({ ...m, [col]: v }))}
                            options={manualIndicators.map((i) => ({
                              value: String(i.id),
                              label: i.name,
                              group: i.category,
                            }))}
                          />
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {importPreviewEntries.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Prévia validada ({importPreviewEntries.length} registros)
                  </h3>
                  <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-left">
                          <th className="py-2 px-3">Mês</th>
                          <th className="py-2 px-3">Indicador</th>
                          <th className="py-2 px-3 text-right">Valor bruto</th>
                          <th className="py-2 px-3 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {importPreviewEntries.slice(0, 40).map((item, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-3 font-mono">
                              {MONTHS_PT_SHORT[item.month - 1]}/{year}
                            </td>
                            <td className="py-1.5 px-3">{item.indicatorName}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{item.raw}</td>
                            <td className="py-1.5 px-3 text-right">
                              {item.valid ? (
                                <span className="text-emerald-600 font-semibold">Válido</span>
                              ) : (
                                <span className="text-rose-600 font-semibold inline-flex items-center gap-1">
                                  <AlertCircle className="w-3 h-3" /> Inválido
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Modal>

      {/* Global Audit History Modal */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Histórico geral de alterações de lançamentos"
        size="lg"
      >
        {history.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            Nenhuma alteração manual registrada ainda para esta empresa.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 px-3">Data</th>
                  <th className="py-2 px-3">Indicador</th>
                  <th className="py-2 px-3">Competência</th>
                  <th className="py-2 px-3 text-right">Anterior</th>
                  <th className="py-2 px-3 text-right">Novo valor</th>
                  <th className="py-2 px-3">Usuário</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 px-3 font-mono text-slate-500">{h.createdAt}</td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                      {h.indicatorName || `#${h.indicatorId}`}
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {MONTHS_PT_SHORT[h.month - 1]}/{h.year}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-500">
                      {h.oldValue ?? '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {h.newValue ?? '—'}
                    </td>
                    <td className="py-2 px-3">{h.changedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
};
