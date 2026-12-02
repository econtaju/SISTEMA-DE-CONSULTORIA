import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileBarChart2,
  Maximize2,
  Printer,
  Save,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import * as XLSX from 'xlsx';
import type {
  ActionPlan,
  Company,
  Diagnostic,
  Goal,
  Indicator,
  MonthlyEntry,
  ReportMeetingBlocks,
  SavedReport,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import {
  formatCompactBR,
  formatCurrencyBR,
  formatIndicatorValue,
  formatPercentBR,
  MONTHS_PT_FULL,
  MONTHS_PT_SHORT,
} from '../utils/brNumber';
import { calculateGoalProgress, computeIndicatorAnalytics } from '../utils/analyticsEngine';
import { BSC_PERSPECTIVES } from '../utils/predefinedLibrary';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { useToast } from '../components/ui/Toast';

interface ReportsModuleProps {
  company: Company;
  year: number;
  month: number;
  initialReportId?: number | null;
  onConsumeInitialReport?: () => void;
}

const REPORT_TYPES: { value: SavedReport['reportType']; label: string }[] = [
  { value: 'mensal', label: 'Relatório Executivo Mensal' },
  { value: 'reuniao', label: 'Relatório de Reunião de Acompanhamento' },
  { value: 'financeiro', label: 'Relatório Financeiro & DRE' },
  { value: 'comercial', label: 'Relatório Comercial & Vendas' },
  { value: 'estoque', label: 'Relatório de Estoque & Giro' },
  { value: 'estrategico', label: 'Relatório Estratégico (BSC)' },
  { value: 'metas', label: 'Relatório de Metas' },
  { value: 'planos_acao', label: 'Relatório de Planos de Ação 5W2H' },
];

export const ReportsModule: React.FC<ReportsModuleProps> = ({
  company,
  year,
  month,
  initialReportId,
  onConsumeInitialReport,
}) => {
  const { notify } = useToast();
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [loading, setLoading] = useState(true);

  // Report Builder Config
  const [reportType, setReportType] = useState<SavedReport['reportType']>('mensal');
  const [title, setTitle] = useState(
    `Relatório Executivo — ${MONTHS_PT_FULL[month - 1]} ${year}`
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [includeCharts, setIncludeCharts] = useState(true);
  const [includeObjectives, setIncludeObjectives] = useState(true);
  const [includeGoals, setIncludeGoals] = useState(true);
  const [includeActions, setIncludeActions] = useState(true);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [observations, setObservations] = useState(
    'Consolidado gerencial com foco em geração de caixa, margem operacional e avanço dos objetivos estratégicos do ciclo.'
  );
  const [consultantConclusion, setConsultantConclusion] = useState(
    'Manter disciplina nos lançamentos mensais, priorizar ações corretivas nos indicadores abaixo da meta e revisar o desdobramento BSC no próximo comitê.'
  );
  const [meetingId, setMeetingId] = useState<number | null>(null);
  const [meetingBlocks, setMeetingBlocks] = useState<ReportMeetingBlocks | null>(null);
  const [customTitleLocked, setCustomTitleLocked] = useState(false);
  const [saving, setSaving] = useState(false);

  // Presentation Mode
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [indData, entData, bscData, goalData, actData, diagData, repData] = await Promise.all([
        apiFetch<Indicator[]>(`/api/companies/${company.id}/indicators`),
        apiFetch<MonthlyEntry[]>(
          `/api/companies/${company.id}/entries?year=${year}&includePrevYear=1`
        ),
        apiFetch<{ objectives: StrategicObjective[] }>(`/api/companies/${company.id}/bsc`),
        apiFetch<{ goals: Goal[] }>(`/api/companies/${company.id}/goals`),
        apiFetch<ActionPlan[]>(`/api/companies/${company.id}/action-plans`),
        apiFetch<Diagnostic[]>(`/api/companies/${company.id}/diagnostics`),
        apiFetch<SavedReport[]>(`/api/companies/${company.id}/reports`),
      ]);
      setIndicators(indData);
      setEntries(entData);
      setObjectives(bscData.objectives || []);
      setGoals(goalData.goals || []);
      setActions(actData);
      setDiagnostics(diagData);
      setSavedReports(repData);
      setSelectedIds(indData.slice(0, 8).map((i) => String(i.id)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar dados do relatório.', 'error');
    } finally {
      setLoading(false);
    }
  }, [company.id, year, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (customTitleLocked) return;
    const label = REPORT_TYPES.find((r) => r.value === reportType)?.label || 'Relatório Executivo';
    setTitle(`${label} — ${MONTHS_PT_FULL[month - 1]} ${year}`);
  }, [reportType, month, year, customTitleLocked]);

  const applySavedReport = useCallback((rep: SavedReport) => {
    setCustomTitleLocked(true);
    setReportType(rep.reportType);
    setTitle(rep.title);
    setSelectedIds(rep.selectedIndicatorIds.map(String));
    setIncludeCharts(rep.includeCharts);
    setIncludeObjectives(rep.includeObjectives);
    setIncludeGoals(rep.includeGoals);
    setIncludeActions(rep.includeActions);
    setIncludeDiagnostics(rep.includeDiagnostics);
    setObservations(rep.observations);
    setConsultantConclusion(rep.consultantConclusion);
    setMeetingId(rep.meetingId ?? null);
    setMeetingBlocks(rep.meetingBlocks ?? null);
  }, []);

  useEffect(() => {
    if (!initialReportId || savedReports.length === 0) return;
    const found = savedReports.find((r) => r.id === initialReportId);
    if (found) {
      applySavedReport(found);
      notify(`Relatório "${found.title}" pronto para revisão e exportação em PDF.`);
      onConsumeInitialReport?.();
    }
  }, [initialReportId, savedReports, applySavedReport, notify, onConsumeInitialReport]);

  // Keyboard navigation in Presentation Mode
  useEffect(() => {
    if (!presentationOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresentationOpen(false);
      if (e.key === 'ArrowRight') setSlideIndex((s) => Math.min(4, s + 1));
      if (e.key === 'ArrowLeft') setSlideIndex((s) => Math.max(0, s - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentationOpen]);

  const activeIndicators = useMemo(() => {
    if (selectedIds.length > 0) {
      const set = new Set(selectedIds);
      return indicators.filter((i) => set.has(String(i.id)));
    }
    if (reportType === 'financeiro') {
      return indicators.filter((i) => i.category.toLowerCase().includes('financ') || i.category.toLowerCase().includes('dre'));
    }
    if (reportType === 'comercial') {
      return indicators.filter((i) => i.category.toLowerCase().includes('comerc'));
    }
    if (reportType === 'estoque') {
      return indicators.filter((i) => i.category.toLowerCase().includes('estoq'));
    }
    return indicators.slice(0, 10);
  }, [indicators, selectedIds, reportType]);

  const indicatorAnalytics = useMemo(() => {
    return activeIndicators.map((ind) => {
      const analytics = computeIndicatorAnalytics(ind, entries, indicators, year, month);
      return { ind, analytics };
    });
  }, [activeIndicators, entries, indicators, year, month]);

  const primaryChartIndicator = activeIndicators[0] || null;
  const chartSeries = useMemo(() => {
    if (!primaryChartIndicator) return [];
    return MONTHS_PT_SHORT.map((mLabel, idx) => {
      const mNum = idx + 1;
      const cur = entries.find(
        (e) => e.indicatorId === primaryChartIndicator.id && e.year === year && e.month === mNum
      );
      const prev = entries.find(
        (e) =>
          e.indicatorId === primaryChartIndicator.id && e.year === year - 1 && e.month === mNum
      );
      return {
        month: mLabel,
        atual: cur?.value ?? 0,
        anterior: prev?.value ?? 0,
      };
    });
  }, [primaryChartIndicator, entries, year]);

  const handleSaveReport = async () => {
    setSaving(true);
    try {
      await apiFetch(`/api/companies/${company.id}/reports`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          reportType,
          year,
          month,
          selectedIndicatorIds: selectedIds.map(Number),
          includeCharts,
          includeObjectives,
          includeGoals,
          includeActions,
          includeDiagnostics,
          observations,
          consultantConclusion,
          meetingId,
          meetingBlocks,
        }),
      });
      const repData = await apiFetch<SavedReport[]>(`/api/companies/${company.id}/reports`);
      setSavedReports(repData);
      notify('Configuração de relatório salva no histórico.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar relatório.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const summaryRows = [
      ['Relatório', title],
      ['Empresa', company.tradeName],
      ['Razão Social', company.legalName],
      ['CNPJ', company.cnpj || '—'],
      ['Período', `${MONTHS_PT_FULL[month - 1]} / ${year}`],
      ['Observações', observations],
      ['Conclusões da Consultoria', consultantConclusion],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Resumo');

    if (meetingBlocks) {
      const meetingRows = [
        ['Reunião', meetingBlocks.meetingTitle || title],
        ['Data', meetingBlocks.meetingDate || '—'],
        ['Participantes', meetingBlocks.participants || '—'],
        ['Pauta', meetingBlocks.agenda || '—'],
        ['Decisões tomadas', meetingBlocks.decisions || '—'],
        ['Pendências', meetingBlocks.pendingItems || '—'],
        ['Próximos passos', meetingBlocks.nextSteps || '—'],
        ['Próxima reunião', meetingBlocks.nextMeetingDate || '—'],
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meetingRows), 'Ata da Reuniao');
    }

    const kpiRows = indicatorAnalytics.map(({ ind, analytics }) => ({
      Indicador: ind.name,
      Categoria: ind.category,
      Unidade: ind.unit,
      'Realizado Mês': analytics.currentValue ?? '',
      'Meta': ind.targetValue ?? '',
      'Acumulado Ano': analytics.ytdValue ?? '',
      'Var. Mês Anterior (%)':
        analytics.momPercent !== null ? Number(analytics.momPercent.toFixed(2)) : '',
      'Var. Ano Anterior (%)':
        analytics.yoyPercent !== null ? Number(analytics.yoyPercent.toFixed(2)) : '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(kpiRows), 'Indicadores');

    if (includeObjectives && objectives.length > 0) {
      const objRows = objectives.map((o) => ({
        Perspectiva: BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label || o.perspective,
        Objetivo: o.name,
        Responsavel: o.ownerName,
        Prioridade: o.priority,
        Status: o.status,
        Prazo: o.dueDate,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(objRows), 'Objetivos BSC');
    }

    if (includeGoals && goals.length > 0) {
      const goalRows = goals.map((g) => ({
        Meta: g.name,
        Inicial: g.initialValue,
        Atual: g.currentValue ?? '',
        Alvo: g.targetValue,
        Status: g.status,
        Prazo: g.dueDate,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(goalRows), 'Metas');
    }

    if (includeActions && actions.length > 0) {
      const actRows = actions.map((a) => ({
        Acao: a.title,
        Responsavel: a.who,
        Prazo: a.dueDate,
        Custo_BRL: a.howMuch,
        Status: a.status,
        Avanco_Pct: a.completionPercent,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(actRows), 'Planos de Acao');
    }

    const safeFile = `${company.tradeName.replace(/[^a-zA-Z0-9]+/g, '_')}_${year}_${String(month).padStart(2, '0')}.xlsx`;
    XLSX.writeFile(wb, safeFile);
    notify('Planilha Excel (.xlsx) exportada com sucesso.');
  };

  const handleLoadSaved = (rep: SavedReport) => {
    applySavedReport(rep);
    notify(`Relatório "${rep.title}" carregado.`);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Relatórios Executivos
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Personalize entregas gerenciais, exporte em PDF ou Excel e apresente em tela cheia.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveReport}
            disabled={saving}
            className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Salvar modelo</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Exportar PDF</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSlideIndex(0);
              setPresentationOpen(true);
            }}
            className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
            <span>Modo apresentação</span>
          </button>
        </div>
      </div>

      {/* Config Panel (hidden in print) */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 no-print">
        <div className="grid md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Tipo de relatório
            </label>
            <SearchableSelect
              clearable={false}
              value={reportType}
              onChange={(v) => {
                setCustomTitleLocked(false);
                setReportType(v as SavedReport['reportType']);
              }}
              options={REPORT_TYPES}
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Título do documento
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setCustomTitleLocked(true);
                setTitle(e.target.value);
              }}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Indicadores exibidos
            </label>
            <SearchableSelect
              multiple
              placeholder="Selecionar indicadores..."
              value={selectedIds}
              onChange={(v) => setSelectedIds(Array.isArray(v) ? v : [])}
              options={indicators.map((i) => ({
                value: String(i.id),
                label: i.name,
                group: i.category,
              }))}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700 dark:text-slate-300">
          {[
            { label: 'Gráficos', val: includeCharts, set: setIncludeCharts },
            { label: 'Objetivos BSC', val: includeObjectives, set: setIncludeObjectives },
            { label: 'Metas', val: includeGoals, set: setIncludeGoals },
            { label: 'Planos de ação', val: includeActions, set: setIncludeActions },
            { label: 'Diagnósticos', val: includeDiagnostics, set: setIncludeDiagnostics },
          ].map((chk) => (
            <label key={chk.label} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={chk.val}
                onChange={(e) => chk.set(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>{chk.label}</span>
            </label>
          ))}
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Observações executivas
            </label>
            <textarea
              rows={2}
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Conclusões e recomendações da consultoria
            </label>
            <textarea
              rows={2}
              value={consultantConclusion}
              onChange={(e) => setConsultantConclusion(e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
        </div>

        {meetingBlocks && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#8F6710] dark:text-[#E5C158]">
                Blocos importados da reunião (editáveis antes de exportar em PDF)
              </span>
              <button
                type="button"
                onClick={() => {
                  setMeetingBlocks(null);
                  setMeetingId(null);
                }}
                className="text-[11px] text-slate-500 hover:text-rose-500 cursor-pointer"
              >
                Remover blocos de reunião
              </button>
            </div>
            <div className="grid md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Pauta abordada
                </label>
                <textarea
                  rows={3}
                  value={meetingBlocks.agenda}
                  onChange={(e) =>
                    setMeetingBlocks((prev) => (prev ? { ...prev, agenda: e.target.value } : prev))
                  }
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Decisões tomadas
                </label>
                <textarea
                  rows={3}
                  value={meetingBlocks.decisions}
                  onChange={(e) =>
                    setMeetingBlocks((prev) =>
                      prev ? { ...prev, decisions: e.target.value } : prev
                    )
                  }
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Pendências
                </label>
                <textarea
                  rows={2}
                  value={meetingBlocks.pendingItems}
                  onChange={(e) =>
                    setMeetingBlocks((prev) =>
                      prev ? { ...prev, pendingItems: e.target.value } : prev
                    )
                  }
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Próximos passos
                </label>
                <textarea
                  rows={2}
                  value={meetingBlocks.nextSteps}
                  onChange={(e) =>
                    setMeetingBlocks((prev) =>
                      prev ? { ...prev, nextSteps: e.target.value } : prev
                    )
                  }
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {savedReports.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
            <span className="text-xs font-medium text-slate-500 shrink-0">Salvos:</span>
            {savedReports.slice(0, 6).map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => handleLoadSaved(rep)}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
              >
                {rep.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live Printable Executive Report Preview */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          Montando relatório executivo...
        </div>
      ) : (
        <article className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-8">
          {/* Document Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <FileBarChart2 className="w-4 h-4" />
                <span>Business Performance Hub</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-2">
                {title}
              </h2>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {company.tradeName} · {company.legalName}
                {company.cnpj ? ` · CNPJ ${company.cnpj}` : ''}
              </div>
            </div>
            <div className="text-left sm:text-right text-xs text-slate-500 font-mono tabular-nums">
              <div>
                Referência: {MONTHS_PT_FULL[month - 1]} / {year}
              </div>
              <div className="mt-0.5">Emitido em {new Date().toLocaleDateString('pt-BR')}</div>
            </div>
          </div>

          {observations && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="text-xs font-semibold text-slate-500">Sumário Executivo</div>
              <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                {observations}
              </p>
            </div>
          )}

          {/* Meeting Report Blocks (Pauta, Decisões, Pendências, Próximos Passos) */}
          {meetingBlocks && (
            <section data-report-meeting-blocks="true" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Ata da Reunião — Pauta, Decisões e Próximos Passos
                </h3>
                {meetingBlocks.participants && (
                  <span className="text-xs text-slate-500">
                    Participantes: {meetingBlocks.participants}
                  </span>
                )}
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                {[
                  { title: 'Pauta da reunião', content: meetingBlocks.agenda },
                  { title: 'Decisões tomadas', content: meetingBlocks.decisions },
                  { title: 'Pendências registradas', content: meetingBlocks.pendingItems },
                  { title: 'Próximos passos', content: meetingBlocks.nextSteps },
                ]
                  .filter((b) => b.content && b.content.trim().length > 0)
                  .map((block) => (
                    <div
                      key={block.title}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4"
                    >
                      <div className="text-xs font-bold text-[#8F6710] dark:text-[#E5C158]">
                        {block.title}
                      </div>
                      <p className="mt-2 text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                        {block.content}
                      </p>
                    </div>
                  ))}
              </div>
            </section>
          )}

          {/* Indicators Table */}
          <section>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
              Desempenho dos Indicadores-Chave
            </h3>
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2.5 px-4 font-semibold">Indicador</th>
                    <th className="py-2.5 px-3 font-semibold">Categoria</th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      {MONTHS_PT_SHORT[month - 1]}/{year}
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">Meta</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Acum. Ano</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Var. Mês</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {indicatorAnalytics.map(({ ind, analytics }) => (
                    <tr key={ind.id}>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                        {ind.name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{ind.category}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatIndicatorValue(
                          analytics.currentValue,
                          ind.unit,
                          ind.decimals,
                          ind.customUnit
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                        {ind.targetValue !== null
                          ? formatIndicatorValue(
                              ind.targetValue,
                              ind.unit,
                              ind.decimals,
                              ind.customUnit
                            )
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatIndicatorValue(
                          analytics.ytdValue,
                          ind.unit,
                          ind.decimals,
                          ind.customUnit
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                          analytics.momSentiment === 'positive'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : analytics.momSentiment === 'critical'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {analytics.momPercent !== null
                          ? `${analytics.momPercent > 0 ? '+' : ''}${formatPercentBR(analytics.momPercent, 1)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Primary Chart */}
          {includeCharts && primaryChartIndicator && (
            <section>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
                Evolução Comparativa ({year} vs {year - 1}) — {primaryChartIndicator.name}
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis
                      width={74}
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => formatCompactBR(Number(v), primaryChartIndicator.unit)}
                    />
                    <Tooltip
                      formatter={(val: unknown) =>
                        formatIndicatorValue(
                          Number(val),
                          primaryChartIndicator.unit,
                          primaryChartIndicator.decimals,
                          primaryChartIndicator.customUnit
                        )
                      }
                    />
                    <Bar dataKey="anterior" name={String(year - 1)} fill="#94A3B8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="atual" name={String(year)} fill="#6366F1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* BSC Objectives */}
          {includeObjectives && objectives.length > 0 && (
            <section>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
                Mapa de Objetivos Estratégicos (BSC)
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {objectives.map((o) => {
                  const p = BSC_PERSPECTIVES.find((x) => x.key === o.perspective);
                  return (
                    <div
                      key={o.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs"
                    >
                      <div className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                        {p?.label} · {o.ownerName || o.department}
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-1">
                        {o.name}
                      </div>
                      {o.description && (
                        <p className="text-slate-500 mt-1 line-clamp-2">{o.description}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Goals */}
          {includeGoals && goals.length > 0 && (
            <section>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
                Acompanhamento de Metas
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {goals.map((g) => {
                  const prog = calculateGoalProgress({
                    initialValue: g.initialValue,
                    currentValue: g.currentValue,
                    targetValue: g.targetValue,
                    rangeMin: g.rangeMin,
                    rangeMax: g.rangeMax,
                    direction: g.direction,
                  });
                  return (
                    <div
                      key={g.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white">{g.name}</div>
                      <div className="mt-2 flex justify-between font-mono tabular-nums text-slate-500">
                        <span>Avanço</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {prog.percent.toFixed(0)}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 rounded-full"
                          style={{ width: `${Math.min(100, Math.max(0, prog.percent))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Action Plans */}
          {includeActions && actions.length > 0 && (
            <section>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
                Planos de Ação Prioritários (5W2H)
              </h3>
              <div className="space-y-2">
                {actions.slice(0, 8).map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{a.title}</span>
                      <span className="text-slate-500">
                        {' '}
                        · {a.who || 'Sem responsável'} · Orçamento: {formatCurrencyBR(a.howMuch)}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
                      {a.completionPercent}%
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Diagnostics */}
          {includeDiagnostics && diagnostics.length > 0 && (
            <section>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-3">
                Principais Pontos de Diagnóstico
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {diagnostics.slice(0, 6).map((d) => (
                  <div
                    key={d.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 text-xs"
                  >
                    <div className="font-semibold text-slate-900 dark:text-white">{d.title}</div>
                    <div className="text-slate-500 mt-1">
                      {d.area} · Prioridade {d.priority} · GUT {d.gravity * d.urgency * d.impact}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Consultant Conclusion */}
          {consultantConclusion && (
            <section className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60 p-5">
              <div className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                Conclusões e Recomendações da Consultoria
              </div>
              <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                {consultantConclusion}
              </p>
            </section>
          )}
        </article>
      )}

      {/* Fullscreen Presentation Mode Overlay (Zero Edit Controls) */}
      {presentationOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Modo apresentação executiva"
          className="fixed inset-0 z-50 bg-[#0B1120] text-white flex flex-col"
        >
          <div className="h-16 px-8 border-b border-slate-800 flex items-center justify-between shrink-0">
            <div className="text-sm font-semibold text-slate-300">
              {company.tradeName} · {MONTHS_PT_FULL[month - 1]} {year}
            </div>
            <div className="flex items-center gap-4">
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Slide {slideIndex + 1} / 5
              </span>
              <button
                type="button"
                onClick={() => setPresentationOpen(false)}
                aria-label="Sair do modo apresentação"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-8 sm:px-16 py-10 flex items-center justify-center">
            <div className="w-full max-w-5xl">
              {slideIndex === 0 && (
                <div className="space-y-6">
                  <div className="text-sm font-semibold text-cyan-400">
                    Apresentação Executiva de Resultados
                  </div>
                  <h2 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight leading-tight">
                    {title}
                  </h2>
                  <p className="text-lg text-slate-300 max-w-3xl leading-relaxed">{observations}</p>
                  <div className="pt-8 border-t border-slate-800 grid sm:grid-cols-3 gap-6 text-sm">
                    <div>
                      <div className="text-slate-400">Empresa</div>
                      <div className="font-semibold text-white mt-1">{company.tradeName}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Segmento</div>
                      <div className="font-semibold text-white mt-1">{company.segment || '—'}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Referência</div>
                      <div className="font-semibold font-mono text-white mt-1">
                        {MONTHS_PT_FULL[month - 1]} / {year}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {slideIndex === 1 && (
                <div className="space-y-6">
                  <h2 className="font-display text-3xl font-bold">Indicadores-Chave do Período</h2>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {indicatorAnalytics.slice(0, 6).map(({ ind, analytics }) => (
                      <div
                        key={ind.id}
                        className="rounded-xl bg-slate-900 border border-slate-800 p-5"
                      >
                        <div className="text-xs text-slate-400">{ind.name}</div>
                        <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-white">
                          {formatIndicatorValue(
                            analytics.currentValue,
                            ind.unit,
                            ind.decimals,
                            ind.customUnit
                          )}
                        </div>
                        <div className="mt-2 text-xs font-mono tabular-nums text-slate-400">
                          Acum. ano:{' '}
                          {formatIndicatorValue(
                            analytics.ytdValue,
                            ind.unit,
                            ind.decimals,
                            ind.customUnit
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {slideIndex === 2 && primaryChartIndicator && (
                <div className="space-y-6">
                  <h2 className="font-display text-3xl font-bold">
                    Evolução Anual — {primaryChartIndicator.name}
                  </h2>
                  <div className="h-96 rounded-2xl bg-slate-900 border border-slate-800 p-6">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                        <XAxis dataKey="month" stroke="#94A3B8" />
                        <YAxis width={78} stroke="#94A3B8" tickFormatter={(v) => formatCompactBR(Number(v), primaryChartIndicator.unit)} />
                        <Tooltip
                          contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155' }}
                          formatter={(val: unknown) =>
                            formatIndicatorValue(
                              Number(val),
                              primaryChartIndicator.unit,
                              primaryChartIndicator.decimals,
                              primaryChartIndicator.customUnit
                            )
                          }
                        />
                        <Bar dataKey="anterior" name={String(year - 1)} fill="#64748B" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="atual" name={String(year)} fill="#6366F1" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {slideIndex === 3 && (
                <div className="space-y-6">
                  <h2 className="font-display text-3xl font-bold">
                    Objetivos Estratégicos BSC & Metas
                  </h2>
                  <div className="grid sm:grid-cols-2 gap-4">
                    {objectives.slice(0, 6).map((o) => (
                      <div
                        key={o.id}
                        className="rounded-xl bg-slate-900 border border-slate-800 p-5"
                      >
                        <div className="text-xs text-cyan-400 font-semibold">
                          {BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label}
                        </div>
                        <div className="mt-1 text-base font-bold text-white">{o.name}</div>
                        <div className="mt-2 text-xs text-slate-400">
                          Responsável: {o.ownerName || o.department}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {slideIndex === 4 && (
                <div className="space-y-6">
                  <h2 className="font-display text-3xl font-bold">
                    Planos de Ação & Conclusões Executivas
                  </h2>
                  <div className="rounded-2xl bg-indigo-950/60 border border-indigo-700/60 p-6">
                    <div className="text-xs font-semibold text-indigo-300">
                      Recomendações da Consultoria
                    </div>
                    <p className="mt-2 text-lg text-white leading-relaxed">{consultantConclusion}</p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {actions.slice(0, 4).map((a) => (
                      <div
                        key={a.id}
                        className="rounded-xl bg-slate-900 border border-slate-800 p-4 flex items-center justify-between"
                      >
                        <div>
                          <div className="text-sm font-semibold text-white">{a.title}</div>
                          <div className="text-xs text-slate-400 mt-0.5">{a.who || '—'}</div>
                        </div>
                        <span className="font-mono text-sm font-bold text-cyan-400">
                          {a.completionPercent}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="h-16 px-8 border-t border-slate-800 flex items-center justify-between shrink-0">
            <button
              type="button"
              disabled={slideIndex === 0}
              onClick={() => setSlideIndex((s) => Math.max(0, s - 1))}
              className="h-10 px-4 rounded-lg border border-slate-700 text-sm font-medium disabled:opacity-40 hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Anterior</span>
            </button>
            <div className="flex items-center gap-2">
              {[0, 1, 2, 3, 4].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`Ir para slide ${idx + 1}`}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    slideIndex === idx ? 'w-7 bg-indigo-500' : 'w-2 bg-slate-700'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              disabled={slideIndex === 4}
              onClick={() => setSlideIndex((s) => Math.min(4, s + 1))}
              className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>Próximo</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
