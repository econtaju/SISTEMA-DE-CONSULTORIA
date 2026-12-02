import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  CheckSquare,
  Compass,
  FileSpreadsheet,
  GitBranch,
  LayoutGrid,
  Layers,
  Link2,
  RefreshCw,
  Save,
  Scale,
  SlidersHorizontal,
  Stethoscope,
  Target,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  BusinessActivityType,
  Company,
  InitialAnalysisInput,
  InitialAnalysisRecord,
  NavModule,
  TaxRegimeKey,
} from '../types';
import { apiFetch } from '../services/api';
import {
  DEFAULT_INITIAL_ANALYSIS_INPUT,
  calculateInitialAnalysis,
  mapTaxRegimeKeyToLabel,
} from '../utils/initialAnalysisEngine';
import {
  MONTHS_PT_FULL,
  MONTHS_PT_SHORT,
  formatBRNumber,
  formatCompactBR,
  formatCurrencyBR,
  formatPercentBR,
} from '../utils/brNumber';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { SkeletonBlock } from '../components/ui/EmptyState';
import { CompanyJourneyBar } from '../components/ui/CompanyJourneyBar';
import { InteractiveDiscoveryGuide } from '../components/initial-analysis/InteractiveDiscoveryGuide';
import {
  SME_PROFILE_PRESETS,
  generateProfileSuggestedActions,
} from '../utils/initialAnalysisGuide';

interface InitialAnalysisModuleProps {
  company: Company;
  year: number;
  month: number;
  refreshTick: number;
  onDataChanged: () => void;
  onCompanyUpdated: () => Promise<void> | void;
  onNavigate: (mod: NavModule) => void;
}

interface ApplySummary {
  indicatorsEnsured: number;
  entriesUpserted: number;
  diagnosticsCreated: number;
  mindMapNodesAdded: number;
  goalsCreated: number;
  actionsCreated: number;
  taxRegimeUpdated: boolean;
}

type InputStep = 'revenue' | 'costs' | 'working_capital';

const ACTIVITY_OPTIONS: { value: BusinessActivityType; label: string; description: string }[] = [
  { value: 'comercio', label: 'Comércio / Varejo', description: 'Simples Anexo I · Presumido 8% IRPJ / 12% CSLL' },
  { value: 'servicos', label: 'Serviços', description: 'Simples Anexo III/V (Fator R) · Presumido 32%' },
  { value: 'industria', label: 'Indústria / Produção', description: 'Simples Anexo II · Presumido 8% IRPJ / 12% CSLL' },
  { value: 'misto', label: 'Misto (Comércio + Serviços)', description: 'Alíquotas médias ponderadas' },
];

const TAX_REGIME_OPTIONS: { value: TaxRegimeKey; label: string }[] = [
  { value: 'simples_nacional', label: 'Simples Nacional' },
  { value: 'lucro_presumido', label: 'Lucro Presumido' },
  { value: 'lucro_real', label: 'Lucro Real' },
  { value: 'mei', label: 'MEI' },
];

const SEVERITY_STYLES: Record<
  'critica' | 'alta' | 'media' | 'oportunidade',
  { label: string; text: string; bg: string }
> = {
  critica: {
    label: 'Crítica',
    text: 'text-rose-700 dark:text-rose-300',
    bg: 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-200 dark:border-rose-900/50',
  },
  alta: {
    label: 'Alta',
    text: 'text-amber-700 dark:text-amber-300',
    bg: 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-900/50',
  },
  media: {
    label: 'Atenção',
    text: 'text-slate-700 dark:text-slate-200',
    bg: 'bg-slate-50/80 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700',
  },
  oportunidade: {
    label: 'Oportunidade',
    text: 'text-emerald-700 dark:text-emerald-300',
    bg: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-900/50',
  },
};

export const InitialAnalysisModule: React.FC<InitialAnalysisModuleProps> = ({
  company,
  year,
  month,
  refreshTick,
  onDataChanged,
  onCompanyUpdated,
  onNavigate,
}) => {
  const { notify } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);

  const [input, setInput] = useState<InitialAnalysisInput>(DEFAULT_INITIAL_ANALYSIS_INPUT);
  const [recordMeta, setRecordMeta] = useState<{
    lastAppliedAt: string | null;
    appliedYear: number | null;
    appliedMonth: number | null;
    updatedAt: string | null;
  }>({ lastAppliedAt: null, appliedYear: null, appliedMonth: null, updatedAt: null });

  const [viewMode, setViewMode] = useState<'guide' | 'full'>('guide');
  const [activeStep, setActiveStep] = useState<InputStep>('revenue');
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applyYear, setApplyYear] = useState(year);
  const [applyMonth, setApplyMonth] = useState(month);
  const [syncOptions, setSyncOptions] = useState({
    syncIndicatorsAndEntries: true,
    syncDiagnostics: true,
    syncMindMap: true,
    syncGoalsAndActions: true,
    updateCompanyTaxRegime: false,
  });
  const [lastApplySummary, setLastApplySummary] = useState<ApplySummary | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);
  const [actionOverrides, setActionOverrides] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setApplyYear(year);
    setApplyMonth(month);
  }, [year, month]);

  const loadRecord = async () => {
    setLoading(true);
    try {
      const rec = await apiFetch<InitialAnalysisRecord>(
        `/api/companies/${company.id}/initial-analysis`
      );
      setInput({ ...DEFAULT_INITIAL_ANALYSIS_INPUT, ...rec.input });
      setRecordMeta({
        lastAppliedAt: rec.lastAppliedAt,
        appliedYear: rec.appliedYear,
        appliedMonth: rec.appliedMonth,
        updatedAt: rec.updatedAt,
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar análise inicial.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRecord();
  }, [company.id]);

  const analysis = useMemo(() => calculateInitialAnalysis(input), [input]);
  const suggestedActions = useMemo(
    () => generateProfileSuggestedActions(input, analysis),
    [input, analysis]
  );
  const selectedActionIds = useMemo(() => {
    const set = new Set<string>();
    for (const act of suggestedActions) {
      const explicit = actionOverrides[act.id];
      if (explicit === true || (explicit === undefined && act.defaultSelected)) {
        set.add(act.id);
      }
    }
    return set;
  }, [suggestedActions, actionOverrides]);

  const handleToggleAction = (id: string) => {
    setActionOverrides((prev) => {
      const current = selectedActionIds.has(id);
      return { ...prev, [id]: !current };
    });
  };

  const handleSelectAllActions = (mode: 'all' | 'priority') => {
    const next: Record<string, boolean> = {};
    for (const act of suggestedActions) {
      next[act.id] = mode === 'all' ? true : act.defaultSelected;
    }
    setActionOverrides(next);
  };

  const handleApplyProfileSample = (activityType: BusinessActivityType) => {
    const preset = SME_PROFILE_PRESETS[activityType];
    setInput((prev) => ({
      ...prev,
      ...preset.sampleInput,
      activityType,
    }));
    setActionOverrides({});
    notify(`Exemplo de ${preset.label} preenchido para simulação guiada.`, 'info');
  };

  const updateField = <K extends keyof InitialAnalysisInput>(
    key: K,
    value: InitialAnalysisInput[K]
  ) => {
    setInput((prev) => ({ ...prev, [key]: value }));
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const saved = await apiFetch<InitialAnalysisRecord>(
        `/api/companies/${company.id}/initial-analysis`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        }
      );
      setRecordMeta({
        lastAppliedAt: saved.lastAppliedAt,
        appliedYear: saved.appliedYear,
        appliedMonth: saved.appliedMonth,
        updatedAt: saved.updatedAt,
      });
      setLocalRefresh((t) => t + 1);
      onDataChanged();
      notify('Raio-X inicial salvo com sucesso.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar Raio-X.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyToCompany = async () => {
    if (input.monthlyRevenue <= 0) {
      notify('Informe o faturamento bruto mensal antes de conectar o Raio-X à empresa.', 'error');
      return;
    }
    setApplying(true);
    try {
      const chosenActions = suggestedActions
        .filter((a) => selectedActionIds.has(a.id))
        .map((a) => ({
          title: a.title,
          what: a.what,
          why: a.why,
          whereText: a.whereText,
          who: a.who,
          how: a.how,
          priority: a.priority,
          linkedIndicatorCode: a.linkedIndicatorCode,
          relatedFindingId: a.relatedFindingId,
        }));

      const res = await apiFetch<{ ok: boolean; summary: ApplySummary }>(
        `/api/companies/${company.id}/initial-analysis/apply`,
        {
          method: 'POST',
          body: JSON.stringify({
            input,
            year: applyYear,
            month: applyMonth,
            ...syncOptions,
            selectedActions: chosenActions.length > 0 ? chosenActions : undefined,
          }),
        }
      );
      setLastApplySummary(res.summary);
      setRecordMeta((prev) => ({
        ...prev,
        lastAppliedAt: new Date().toISOString(),
        appliedYear: applyYear,
        appliedMonth: applyMonth,
      }));
      setApplyModalOpen(false);
      setLocalRefresh((t) => t + 1);
      onDataChanged();
      if (syncOptions.updateCompanyTaxRegime) {
        await onCompanyUpdated();
      }
      notify(
        `Raio-X conectado à empresa (${MONTHS_PT_SHORT[applyMonth - 1]}/${applyYear})! Todas as abas foram atualizadas.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao aplicar Raio-X na empresa.', 'error');
    } finally {
      setApplying(false);
    }
  };

  const breakEvenChartData = useMemo(() => {
    return [
      {
        name: 'Faturamento Atual',
        value: Math.round(analysis.monthlyRevenue),
        color: '#D4AF37',
      },
      {
        name: 'PE Operacional',
        value: Math.round(analysis.breakEvenOperational ?? 0),
        color: '#E89B2D',
      },
      {
        name: 'PE Financeiro',
        value: Math.round(analysis.breakEvenFinancial ?? 0),
        color: '#94A3B8',
      },
      {
        name: 'PE Econômico',
        value: Math.round(analysis.breakEvenEconomic ?? 0),
        color: '#10B981',
      },
    ];
  }, [analysis]);

  const hasData = analysis.monthlyRevenue > 0;

  const dreRows = useMemo(() => {
    const rev = analysis.monthlyRevenue;
    const pct = (v: number) => (rev > 0 ? (v / rev) * 100 : 0);
    const variableExCmv =
      input.cardAndMarketplaceFees + input.salesCommissions + input.otherVariableCosts;
    return [
      { label: 'Faturamento Bruto Mensal', value: rev, pct: 100, bold: true, tone: 'neutral' },
      {
        label: `Impostos Estimados (${formatPercentBR(analysis.effectiveTaxRatePct, 1)})`,
        value: -analysis.estimatedTaxValue,
        pct: -pct(analysis.estimatedTaxValue),
        bold: false,
        tone: 'expense',
      },
      ...(analysis.deductionsValue > 0
        ? [
            {
              label: 'Devoluções e Descontos',
              value: -analysis.deductionsValue,
              pct: -pct(analysis.deductionsValue),
              bold: false,
              tone: 'expense',
            },
          ]
        : []),
      {
        label: '(=) Receita Líquida',
        value: analysis.netRevenue,
        pct: pct(analysis.netRevenue),
        bold: true,
        tone: 'neutral',
      },
      {
        label: '(-) CMV / Custo Direto',
        value: -input.cmvOrDirectCost,
        pct: -pct(input.cmvOrDirectCost),
        bold: false,
        tone: 'expense',
      },
      {
        label: '(=) Lucro Bruto',
        value: analysis.grossProfit,
        pct: analysis.grossMarginPct,
        bold: true,
        tone: analysis.grossProfit >= 0 ? 'neutral' : 'negative',
      },
      {
        label: '(-) Despesas Variáveis (Cartão, Comissões, Outras)',
        value: -variableExCmv,
        pct: -pct(variableExCmv),
        bold: false,
        tone: 'expense',
      },
      {
        label: '(=) Margem de Contribuição (MC)',
        value: analysis.contributionMargin,
        pct: analysis.contributionMarginPct,
        bold: true,
        tone: analysis.contributionMargin > 0 ? 'accent' : 'negative',
      },
      {
        label: '(-) Estrutura Fixa Total (Despesas + Folha + Pró-labore)',
        value: -analysis.totalFixedCosts,
        pct: -analysis.fixedCostRatioPct,
        bold: false,
        tone: 'expense',
      },
      {
        label: '(=) Lucro Líquido Operacional (EBITDA)',
        value: analysis.netProfit,
        pct: analysis.netMarginPct,
        bold: true,
        tone: analysis.netProfit >= 0 ? 'positive' : 'negative',
      },
      ...(input.debtServiceMonthly > 0
        ? [
            {
              label: '(-) Parcelas de Dívidas / Financiamentos',
              value: -input.debtServiceMonthly,
              pct: -pct(input.debtServiceMonthly),
              bold: false,
              tone: 'expense',
            },
            {
              label: '(=) Caixa Livre após Dívidas',
              value: analysis.freeCashFlowAfterDebt,
              pct: pct(analysis.freeCashFlowAfterDebt),
              bold: true,
              tone: analysis.freeCashFlowAfterDebt >= 0 ? 'positive' : 'negative',
            },
          ]
        : []),
    ];
  }, [analysis, input]);

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-[520px]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Connected Consulting Journey Bar */}
      <CompanyJourneyBar
        companyId={company.id}
        year={year}
        activeModule="initial_analysis"
        refreshTick={refreshTick + localRefresh}
        onNavigate={onNavigate}
      />

      {/* Module Header */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Raio&#8209;X Financeiro &amp; Tributário
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Análise inicial · {company.tradeName} · {company.segment || 'Pequena / Média Empresa'} · Regime atual:{' '}
            <strong className="font-semibold text-slate-800 dark:text-slate-200">
              {mapTaxRegimeKeyToLabel(input.currentTaxRegime)}
            </strong>
            {recordMeta.lastAppliedAt && recordMeta.appliedMonth && recordMeta.appliedYear && (
              <>
                {' '}
                · Conectado em {MONTHS_PT_SHORT[recordMeta.appliedMonth - 1]}/{recordMeta.appliedYear}
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Modo da Análise Inicial"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
          >
            <button
              type="button"
              data-testid="mode-guide-btn"
              onClick={() => setViewMode('guide')}
              className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'guide'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Guia Interativo</span>
            </button>
            <button
              type="button"
              data-testid="mode-full-btn"
              onClick={() => setViewMode('full')}
              className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'full'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Painel Completo</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadRecord()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Recarregar</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveDraft()}
            disabled={saving}
            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Salvando...' : 'Salvar Raio-X'}</span>
          </button>
          <button
            type="button"
            onClick={() => setApplyModalOpen(true)}
            disabled={!hasData}
            data-testid="open-apply-raiox-btn"
            className="h-9 px-4 rounded-lg btn-gold-primary text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Aplicar e Conectar à Empresa</span>
          </button>
        </div>
      </div>

      {/* Post-Apply Connected Next Steps Banner */}
      {lastApplySummary && (
        <div
          data-testid="raiox-applied-banner"
          className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
            <div className="text-xs text-emerald-900 dark:text-emerald-200">
              <div className="font-semibold">
                Raio-X conectado à empresa ({MONTHS_PT_SHORT[applyMonth - 1]}/{applyYear})
              </div>
              <div className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90 font-mono tabular-nums">
                {lastApplySummary.entriesUpserted} lançamentos · {lastApplySummary.indicatorsEnsured} novos KPIs ·{' '}
                {lastApplySummary.diagnosticsCreated} diagnósticos · {lastApplySummary.mindMapNodesAdded} nós no mapa ·{' '}
                {lastApplySummary.goalsCreated} metas · {lastApplySummary.actionsCreated} ações 5W2H
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('entries')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-500" />
              <span>Lançamentos</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('diagnostics')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Stethoscope className="w-3.5 h-3.5 text-indigo-500" />
              <span>Diagnóstico</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('mindmap')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5 text-indigo-500" />
              <span>Mapa Mental</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('goals')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Target className="w-3.5 h-3.5 text-indigo-500" />
              <span>Metas</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('actions')}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
              <span>Planos 5W2H</span>
            </button>
          </div>
        </div>
      )}

      {/* Top 5 Executive Discovery KPI Strip (Oversized tabular figures, single elevation) */}
      <div className="surface-executive rounded-xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/70 dark:divide-white/[0.07]">
        <div className="p-4 min-w-0">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Margem de Contribuição
          </div>
          <div className="mt-1.5 text-lg xl:text-[21px] font-bold font-mono tabular-nums tracking-tight whitespace-nowrap text-slate-900 dark:text-[#F5E09B]">
            {hasData ? formatPercentBR(analysis.contributionMarginPct, 1) : '—'}
          </div>
          <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {hasData ? formatCurrencyBR(analysis.contributionMargin) : 'Informe o faturamento'}
          </div>
        </div>

        <div className="p-4 min-w-0">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Ponto de Equilíbrio
          </div>
          <div className="mt-1.5 text-lg xl:text-[21px] font-bold font-mono tabular-nums tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
            {hasData && analysis.breakEvenOperational !== null
              ? formatCurrencyBR(analysis.breakEvenOperational)
              : '—'}
          </div>
          <div
            className={`mt-0.5 text-xs font-mono tabular-nums ${
              analysis.safetyMarginPct !== null && analysis.safetyMarginPct < 0
                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                : analysis.safetyMarginPct !== null && analysis.safetyMarginPct < 15
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {analysis.safetyMarginPct !== null
              ? `Margem seg.: ${formatPercentBR(analysis.safetyMarginPct, 1)}`
              : 'Sem margem positiva'}
          </div>
        </div>

        <div className="p-4 min-w-0">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Lucro Líquido Mensal
          </div>
          <div
            className={`mt-1.5 text-lg xl:text-[21px] font-bold font-mono tabular-nums tracking-tight whitespace-nowrap ${
              !hasData
                ? 'text-slate-900 dark:text-white'
                : analysis.netProfit >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {hasData ? formatCurrencyBR(analysis.netProfit) : '—'}
          </div>
          <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {hasData ? `Margem líquida: ${formatPercentBR(analysis.netMarginPct, 1)}` : '—'}
          </div>
        </div>

        <div className="p-4 min-w-0">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Capital de Giro (NCG)
          </div>
          <div className="mt-1.5 text-lg xl:text-[21px] font-bold font-mono tabular-nums tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
            {hasData ? formatCurrencyBR(analysis.ncgValue) : '—'}
          </div>
          <div
            className={`mt-0.5 text-xs font-mono tabular-nums ${
              analysis.treasuryBalance < 0
                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {hasData
              ? `Ciclo fin.: ${analysis.financialCycleDays}d · Tesouraria ${formatCompactBR(analysis.treasuryBalance, 'currency')}`
              : '—'}
          </div>
        </div>

        <div className="p-4 min-w-0 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Alíquota Efetiva
          </div>
          <div className="mt-1.5 text-lg xl:text-[21px] font-bold font-mono tabular-nums tracking-tight whitespace-nowrap text-[#8F6710] dark:text-[#E5C158]">
            {hasData ? formatPercentBR(analysis.effectiveTaxRatePct, 2) : '—'}
          </div>
          <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {hasData
              ? `${formatCurrencyBR(analysis.estimatedTaxValue)}/mês${
                  analysis.potentialAnnualTaxSavings > 1200
                    ? ` · Econ. ${formatCompactBR(analysis.potentialAnnualTaxSavings, 'currency')}/ano`
                    : ''
                }`
              : '—'}
          </div>
        </div>
      </div>

      {/* Interactive Guided Discovery Mode OR Full Panel Workspace */}
      {viewMode === 'guide' ? (
        <InteractiveDiscoveryGuide
          company={company}
          input={input}
          analysis={analysis}
          suggestedActions={suggestedActions}
          selectedActionIds={selectedActionIds}
          onToggleAction={handleToggleAction}
          onSelectAllActions={handleSelectAllActions}
          onUpdateField={updateField}
          onApplyProfileSample={handleApplyProfileSample}
          applyYear={applyYear}
          applyMonth={applyMonth}
          onChangeApplyPeriod={(y, m) => {
            setApplyYear(y);
            setApplyMonth(m);
          }}
          syncOptions={syncOptions}
          onChangeSyncOptions={setSyncOptions}
          applying={applying}
          onFinishAndConnect={() => void handleApplyToCompany()}
          onOpenFullPanel={() => setViewMode('full')}
        />
      ) : (
        <>
          {/* Main Split Workspace: Left Inputs (5 cols) | Right Live Discovery & Tax Planning (7 cols) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Structured Data Collection */}
        <section className="xl:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Coleta de Dados Iniciais da Empresa
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Preencha os números médios mensais do cliente. Os indicadores, ponto de equilíbrio, NCG e tributos recalculam em tempo real.
            </p>

            {/* 3 Segmented Input Steps */}
            <div className="mt-3 grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
              {[
                { id: 'revenue' as InputStep, label: '1. Receita & Fisco' },
                { id: 'costs' as InputStep, label: '2. Custos & Folha' },
                { id: 'working_capital' as InputStep, label: '3. Giro & Caixa' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveStep(tab.id)}
                  className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    activeStep === tab.id
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 space-y-4">
            {activeStep === 'revenue' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Atividade principal
                    </label>
                    <SearchableSelect
                      ariaLabel="Atividade principal"
                      clearable={false}
                      value={input.activityType}
                      onChange={(v) => updateField('activityType', v as BusinessActivityType)}
                      options={ACTIVITY_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Regime tributário atual
                    </label>
                    <SearchableSelect
                      ariaLabel="Regime tributário atual"
                      clearable={false}
                      value={input.currentTaxRegime}
                      onChange={(v) => updateField('currentTaxRegime', v as TaxRegimeKey)}
                      options={TAX_REGIME_OPTIONS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <BrNumericInput
                    label="Faturamento bruto mensal médio"
                    ariaLabel="Faturamento bruto mensal médio"
                    unit="currency"
                    value={input.monthlyRevenue}
                    onConfirm={(v) => updateField('monthlyRevenue', Math.max(0, v ?? 0))}
                  />
                  <BrNumericInput
                    label="Faturamento últimos 12 meses (RBT12)"
                    ariaLabel="Faturamento últimos 12 meses"
                    unit="currency"
                    placeholder="Automático (12× mensal)"
                    value={input.rbt12}
                    onConfirm={(v) => updateField('rbt12', v !== null && v > 0 ? v : null)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <BrNumericInput
                    label="Qtde. de vendas / atendimentos no mês"
                    ariaLabel="Quantidade de vendas no mês"
                    unit="integer"
                    value={input.monthlySalesCount}
                    onConfirm={(v) => updateField('monthlySalesCount', Math.max(0, Math.round(v ?? 0)))}
                  />
                  <BrNumericInput
                    label="Devoluções e descontos (%)"
                    ariaLabel="Devoluções e descontos"
                    unit="percent"
                    decimals={1}
                    value={input.salesDeductionsPct}
                    onConfirm={(v) => updateField('salesDeductionsPct', Math.min(50, Math.max(0, v ?? 0)))}
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Parâmetros Fiscais (opcional — refine a simulação)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <BrNumericInput
                      label="Alíquota real atual (%)"
                      ariaLabel="Alíquota real atual"
                      unit="percent"
                      decimals={2}
                      placeholder="Auto tabela"
                      value={input.customEffectiveTaxPct}
                      onConfirm={(v) =>
                        updateField(
                          'customEffectiveTaxPct',
                          v !== null && v >= 0 ? Math.min(60, v) : null
                        )
                      }
                    />
                    <BrNumericInput
                      label="ISS municipal (%)"
                      ariaLabel="ISS municipal"
                      unit="percent"
                      decimals={1}
                      value={input.issRatePct}
                      onConfirm={(v) => updateField('issRatePct', Math.min(5, Math.max(2, v ?? 3)))}
                    />
                    <BrNumericInput
                      label="ICMS líquido (%)"
                      ariaLabel="ICMS líquido"
                      unit="percent"
                      decimals={1}
                      value={input.icmsEffectivePct}
                      onConfirm={(v) => updateField('icmsEffectivePct', Math.min(25, Math.max(0, v ?? 7)))}
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveStep('costs')}
                    className="h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Avançar para Custos & Folha</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}

            {activeStep === 'costs' && (
              <>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Custos e Despesas Variáveis (crescem com as vendas)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <BrNumericInput
                    label="CMV / Custo Direto dos Produtos/Serviços"
                    ariaLabel="CMV ou custo direto"
                    unit="currency"
                    value={input.cmvOrDirectCost}
                    onConfirm={(v) => updateField('cmvOrDirectCost', Math.max(0, v ?? 0))}
                  />
                  <BrNumericInput
                    label="Taxas de Cartão / Marketplace / Meios"
                    ariaLabel="Taxas de cartão e marketplace"
                    unit="currency"
                    value={input.cardAndMarketplaceFees}
                    onConfirm={(v) => updateField('cardAndMarketplaceFees', Math.max(0, v ?? 0))}
                  />
                  <BrNumericInput
                    label="Comissões sobre Vendas"
                    ariaLabel="Comissões sobre vendas"
                    unit="currency"
                    value={input.salesCommissions}
                    onConfirm={(v) => updateField('salesCommissions', Math.max(0, v ?? 0))}
                  />
                  <BrNumericInput
                    label="Outros Custos Variáveis (frete, embalagem)"
                    ariaLabel="Outros custos variáveis"
                    unit="currency"
                    value={input.otherVariableCosts}
                    onConfirm={(v) => updateField('otherVariableCosts', Math.max(0, v ?? 0))}
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Estrutura Fixa, Folha e Metas de Resultado
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <BrNumericInput
                      label="Despesas Fixas (aluguel, luz, sistemas, etc.)"
                      ariaLabel="Despesas fixas operacionais"
                      unit="currency"
                      value={input.fixedExpenses}
                      onConfirm={(v) => updateField('fixedExpenses', Math.max(0, v ?? 0))}
                    />
                    <BrNumericInput
                      label="Folha de Pagamento + Encargos"
                      ariaLabel="Folha de pagamento e encargos"
                      unit="currency"
                      value={input.payrollTotal}
                      onConfirm={(v) => updateField('payrollTotal', Math.max(0, v ?? 0))}
                    />
                    <BrNumericInput
                      label="Pró-labore dos Sócios (entra no Fator R)"
                      ariaLabel="Pró-labore dos sócios"
                      unit="currency"
                      value={input.proLabore}
                      onConfirm={(v) => updateField('proLabore', Math.max(0, v ?? 0))}
                    />
                    <BrNumericInput
                      label="Parcelas de Empréstimos / Dívidas (mês)"
                      ariaLabel="Parcelas mensais de dívidas"
                      unit="currency"
                      value={input.debtServiceMonthly}
                      onConfirm={(v) => updateField('debtServiceMonthly', Math.max(0, v ?? 0))}
                    />
                  </div>

                  <BrNumericInput
                    label="Lucro Líquido Mensal Desejado (calcula PE Econômico e meta)"
                    ariaLabel="Lucro líquido mensal desejado"
                    unit="currency"
                    value={input.desiredProfit}
                    onConfirm={(v) => updateField('desiredProfit', Math.max(0, v ?? 0))}
                  />
                </div>

                <div className="pt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveStep('revenue')}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveStep('working_capital')}
                    className="h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Avançar para Giro & Caixa</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}

            {activeStep === 'working_capital' && (
              <>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Prazos Operacionais (para descobrir Ciclo Financeiro e NCG)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <BrNumericInput
                    label="PMR (Recebimento)"
                    ariaLabel="Prazo médio de recebimento em dias"
                    unit="days"
                    decimals={0}
                    value={input.pmrDays}
                    onConfirm={(v) => updateField('pmrDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))}
                  />
                  <BrNumericInput
                    label="PME (Estoque)"
                    ariaLabel="Prazo médio de estoque em dias"
                    unit="days"
                    decimals={0}
                    value={input.pmeDays}
                    onConfirm={(v) => updateField('pmeDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))}
                  />
                  <BrNumericInput
                    label="PMP (Fornecedores)"
                    ariaLabel="Prazo médio de pagamento em dias"
                    unit="days"
                    decimals={0}
                    value={input.pmpDays}
                    onConfirm={(v) => updateField('pmpDays', Math.min(365, Math.max(0, Math.round(v ?? 0))))}
                  />
                </div>

                <BrNumericInput
                  label="Saldo de Caixa e Bancos Atual"
                  ariaLabel="Saldo de caixa atual"
                  unit="currency"
                  value={input.currentCashBalance}
                  onConfirm={(v) => updateField('currentCashBalance', Math.max(0, v ?? 0))}
                />

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Saldos Patrimoniais Reais (opcional — se vazio, estima pelos prazos)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <BrNumericInput
                      label="Contas a Receber"
                      ariaLabel="Saldo de contas a receber"
                      unit="currency"
                      placeholder="Auto PMR"
                      value={input.accountsReceivable}
                      onConfirm={(v) => updateField('accountsReceivable', v !== null && v >= 0 ? v : null)}
                    />
                    <BrNumericInput
                      label="Estoque Atual"
                      ariaLabel="Saldo de estoque atual"
                      unit="currency"
                      placeholder="Auto PME"
                      value={input.inventoryValue}
                      onConfirm={(v) => updateField('inventoryValue', v !== null && v >= 0 ? v : null)}
                    />
                    <BrNumericInput
                      label="Contas a Pagar"
                      ariaLabel="Saldo de contas a pagar"
                      unit="currency"
                      placeholder="Auto PMP"
                      value={input.accountsPayable}
                      onConfirm={(v) => updateField('accountsPayable', v !== null && v >= 0 ? v : null)}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Notas da entrevista inicial com o empresário
                  </label>
                  <textarea
                    rows={3}
                    value={input.notes}
                    onChange={(e) => updateField('notes', e.target.value)}
                    placeholder="Ex.: Mistura de conta PF/PJ, sazonalidade no 4º trimestre, antecipação frequente de recebíveis..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="pt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveStep('costs')}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyModalOpen(true)}
                    disabled={!hasData}
                    className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Aplicar e Conectar à Empresa</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Live Discovery Results */}
        <div className="xl:col-span-7 space-y-5">
          {/* SECTION 1: Ponto de Equilíbrio, DRE Gerencial & Precificação */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Ponto de Equilíbrio, Margens & DRE Gerencial
                </h2>
              </div>
              {hasData && (
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Ticket médio:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {analysis.ticketMedio !== null ? formatCurrencyBR(analysis.ticketMedio) : '—'}
                  </strong>{' '}
                  · Markup:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {analysis.suggestedMarkupMultiplier !== null
                      ? `${formatBRNumber(analysis.suggestedMarkupMultiplier, 2)}x`
                      : '—'}
                  </strong>
                </div>
              )}
            </div>

            {!hasData ? (
              <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Informe o faturamento bruto mensal e os custos à esquerda para calcular automaticamente Ponto de Equilíbrio, Margem de Contribuição, Lucro Líquido e DRE.
              </div>
            ) : (
              <>
                {/* Break-Even Bar Chart */}
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={breakEvenChartData}
                      margin={{ top: 8, right: 16, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.45} />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(v) => formatCompactBR(Number(v), 'currency')}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        width={74}
                      />
                      <Tooltip
                        formatter={(val: unknown) => [formatCurrencyBR(Number(val)), 'Valor mensal']}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={56}>
                        {breakEvenChartData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Secondary Break-Even & Pricing Indicators */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Margem Bruta</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatPercentBR(analysis.grossMarginPct, 1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">PE c/ Dívidas</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {analysis.breakEvenFinancial !== null
                        ? formatCurrencyBR(analysis.breakEvenFinancial)
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">PE c/ Lucro Alvo</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {analysis.breakEvenEconomic !== null
                        ? formatCurrencyBR(analysis.breakEvenEconomic)
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Vendas p/ Equilibrar
                    </div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {analysis.breakEvenSalesCount !== null
                        ? `${formatBRNumber(analysis.breakEvenSalesCount, 0)} vendas`
                        : '—'}
                    </div>
                  </div>
                </div>

                {/* Compact DRE Gerencial Gradient Table */}
                <div className="table-gradient-shell overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="table-gradient-head text-left text-[11px] font-semibold text-slate-600 dark:text-[#F0D078]">
                        <th className="py-2.5 px-3">Linha da DRE Gerencial (Mensal)</th>
                        <th className="py-2.5 px-2.5 text-right">Valor (R$)</th>
                        <th className="py-2.5 px-3 text-right">% Receita</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                      {dreRows.map((row) => (
                        <tr
                          key={row.label}
                          className={
                            row.bold ? 'table-gradient-calc font-semibold' : 'table-gradient-row'
                          }
                        >
                          <td className="py-2 px-3 text-slate-700 dark:text-slate-200">
                            {row.label}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                              row.tone === 'positive'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : row.tone === 'negative'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : row.tone === 'accent'
                                    ? 'text-[#8F6710] dark:text-[#E5C158]'
                                    : row.tone === 'expense'
                                      ? 'text-slate-600 dark:text-slate-400'
                                      : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {formatCurrencyBR(row.value)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatPercentBR(row.pct, 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* SECTION 2: Capital de Giro (NCG), Ciclo Financeiro & Fôlego de Caixa */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Capital de Giro (NCG), Ciclo Financeiro & Fôlego de Caixa
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                PME {input.pmeDays}d + PMR {input.pmrDays}d − PMP {input.pmpDays}d ={' '}
                <strong className="text-slate-900 dark:text-white">
                  {analysis.financialCycleDays} dias
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  ACO (Receber + Estoque)
                </div>
                <div className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatCurrencyBR(analysis.acoEstimated)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  PCO (Fornecedores)
                </div>
                <div className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatCurrencyBR(analysis.pcoEstimated)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  NCG (ACO − PCO)
                </div>
                <div
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    analysis.ncgValue > 0
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatCurrencyBR(analysis.ncgValue)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {hasData ? `${formatPercentBR(analysis.ncgPctRevenue, 1)} da receita` : '—'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Saldo de Tesouraria
                </div>
                <div
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    analysis.treasuryBalance < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatCurrencyBR(analysis.treasuryBalance)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Fôlego:{' '}
                  {analysis.cashRunwayMonths !== null
                    ? `${formatBRNumber(analysis.cashRunwayMonths, 1)} meses`
                    : '—'}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* FULL-WIDTH SECTION 3: Planejamento Tributário Comparativo */}
      <section
        data-testid="tax-planning-section"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4"
      >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Planejamento Tributário Comparativo
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                RBT12 base: {formatCurrencyBR(analysis.rbt12Effective)}
                {analysis.fatorRApplicable && ` · Fator R: ${formatPercentBR(analysis.fatorRPct, 1)}`}
              </span>
            </div>

            {/* Fator R Alert for Services */}
            {hasData &&
              analysis.fatorRApplicable &&
              analysis.fatorRPct < 28 &&
              analysis.fatorRAnnualNetSavings > 0 && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200">
                  <div className="font-semibold">
                    Oportunidade de Fator R (Anexo V → Anexo III do Simples Nacional)
                  </div>
                  <p className="mt-1 leading-relaxed">
                    A razão Folha + Pró-labore / Receita está em{' '}
                    <strong className="font-mono">{formatPercentBR(analysis.fatorRPct, 1)}</strong>{' '}
                    (abaixo de 28%). Ajustar o pró-labore em aproximadamente{' '}
                    <strong className="font-mono">
                      {formatCurrencyBR(analysis.fatorRAdditionalPayrollNeeded)}/mês
                    </strong>{' '}
                    enquadra a empresa no Anexo III, gerando economia líquida estimada de{' '}
                    <strong className="font-mono">
                      {formatCurrencyBR(analysis.fatorRAnnualNetSavings)}/ano
                    </strong>{' '}
                    (já descontando INSS de 11% sobre o ajuste).
                  </p>
                </div>
              )}

            {/* Best Regime Callout */}
            {hasData &&
              analysis.bestRegime &&
              analysis.bestRegime.regime !== input.currentTaxRegime &&
              analysis.potentialAnnualTaxSavings > 1200 && (
                <div className="rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 p-3 text-xs text-indigo-900 dark:text-indigo-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong>Menor carga estimada: {analysis.bestRegime.label}</strong>
                    {analysis.bestRegime.anexoLabel ? ` (${analysis.bestRegime.anexoLabel})` : ''} — economia potencial de{' '}
                    <strong className="font-mono">
                      {formatCurrencyBR(analysis.potentialAnnualTaxSavings)}/ano
                    </strong>{' '}
                    frente ao regime atual.
                  </div>
                </div>
              )}

            <div className="table-gradient-shell overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="table-gradient-head text-left text-[11px] font-semibold text-slate-600 dark:text-[#F0D078]">
                    <th className="py-2.5 px-3">Regime Tributário</th>
                    <th className="py-2.5 px-2.5 text-right">Impostos s/ Venda</th>
                    <th className="py-2.5 px-2.5 text-right">IRPJ / CSLL</th>
                    <th className="py-2.5 px-2.5 text-right">INSS Patronal</th>
                    <th className="py-2.5 px-2.5 text-right">Carga Total/Mês</th>
                    <th className="py-2.5 px-2.5 text-right">% Efetiva</th>
                    <th className="py-2.5 px-3 text-right">Economia/Ano</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {analysis.taxComparison.map((item) => {
                    const isCurrent = item.regime === input.currentTaxRegime;
                    const isBest = analysis.bestRegime?.regime === item.regime && item.eligible;
                    return (
                      <tr
                        key={item.regime}
                        className={
                          !item.eligible
                            ? 'opacity-50'
                            : isBest
                              ? 'bg-emerald-50/50 dark:bg-emerald-500/[0.08]'
                              : isCurrent
                                ? 'table-gradient-calc'
                                : 'table-gradient-row'
                        }
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{item.label}</span>
                            {isCurrent && (
                              <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                · Atual
                              </span>
                            )}
                            {isBest && (
                              <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                · Menor carga
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {item.eligible
                              ? item.anexoLabel || item.notes
                              : item.ineligibilityReason}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {item.eligible ? formatCurrencyBR(item.monthlySalesTax) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {item.eligible ? formatCurrencyBR(item.monthlyProfitTax) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {item.eligible ? formatCurrencyBR(item.monthlyPayrollInssEstimate) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-slate-900 dark:text-white">
                          {item.eligible ? formatCurrencyBR(item.monthlyTotalBurden) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-slate-800 dark:text-slate-200">
                          {item.eligible ? formatPercentBR(item.effectiveTotalBurdenPct, 1) : '—'}
                        </td>
                        <td
                          className={`py-2.5 pl-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            !item.eligible || isCurrent
                              ? 'text-slate-400'
                              : item.annualSavingsVsCurrent > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {!item.eligible
                            ? 'Inelegível'
                            : isCurrent
                              ? 'Base atual'
                              : item.annualSavingsVsCurrent >= 0
                                ? `+${formatCurrencyBR(item.annualSavingsVsCurrent)}`
                                : formatCurrencyBR(item.annualSavingsVsCurrent)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Estimativa gerencial baseada na LC 123/2006 (Simples Nacional) e regras gerais de Lucro Presumido e Lucro Real (incluindo estimativa de INSS patronal de 27,8% sobre folha). Valide enquadramento por CNAE, produtos monofásicos, ICMS-ST e benefícios estaduais com a contabilidade antes da migração.
            </p>
          </section>

          {/* SECTION 4: Diagnóstico Automático & Conexões com as Demais Abas */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Diagnóstico Automático ({analysis.findings.length} achados prioritários)
                </h2>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Sincronizável com Diagnóstico, Mapa Mental, Metas e 5W2H
              </span>
            </div>

            {analysis.findings.length === 0 ? (
              <div className="py-5 text-xs text-slate-500 dark:text-slate-400">
                {hasData
                  ? 'Nenhum gargalo crítico detectado nos números informados. Você já pode conectar o Raio-X para acompanhar a evolução mensal.'
                  : 'Preencha o faturamento e custos para gerar achados e recomendações automáticas.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {analysis.findings.map((finding) => {
                  const style = SEVERITY_STYLES[finding.severity];
                  return (
                    <div
                      key={finding.id}
                      className={`rounded-lg border p-3.5 ${style.bg}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${style.text}`} />
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {finding.title}
                          </span>
                          <span className={`text-[11px] font-semibold ${style.text}`}>
                            · {style.label}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {finding.metricLabel}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {finding.description}
                      </p>
                      <div className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                        <strong className="text-slate-800 dark:text-slate-200">Ação sugerida:</strong>{' '}
                        {finding.recommendedAction}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quick Connected Tabs Bar */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Continuar evolução da empresa em:
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { mod: 'entries' as NavModule, label: 'Lançamentos 12M', icon: FileSpreadsheet },
                  { mod: 'dashboard' as NavModule, label: 'Dashboard', icon: BarChart3 },
                  { mod: 'simulations' as NavModule, label: 'Simulações', icon: SlidersHorizontal },
                  {
                    mod: (company.usarBsc ? 'bsc' : 'strategy') as NavModule,
                    label: company.usarBsc ? 'Mapa BSC' : 'Estratégia',
                    icon: Layers,
                  },
                  { mod: 'goals' as NavModule, label: 'Metas', icon: Target },
                ].map((link) => {
                  const Icon = link.icon;
                  return (
                    <button
                      key={link.mod}
                      type="button"
                      onClick={() => onNavigate(link.mod)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{link.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </>
      )}

      {/* Apply & Connect Modal */}
      <Modal
        open={applyModalOpen}
        onClose={() => setApplyModalOpen(false)}
        title="Aplicar e Conectar Raio-X à Empresa"
        subtitle={`Propaga os indicadores descobertos de ${company.tradeName} para todo o sistema sem duplicar registros existentes.`}
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              onClick={() => setApplyModalOpen(false)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleApplyToCompany()}
              disabled={applying}
              data-testid="confirm-apply-raiox-btn"
              className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{applying ? 'Conectando...' : 'Confirmar e Propagar'}</span>
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Mês da linha de base
              </label>
              <SearchableSelect
                ariaLabel="Mês da linha de base"
                clearable={false}
                value={String(applyMonth)}
                onChange={(v) => setApplyMonth(Number(v))}
                options={MONTHS_PT_FULL.map((m, idx) => ({
                  value: String(idx + 1),
                  label: m,
                }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Ano da linha de base
              </label>
              <SearchableSelect
                ariaLabel="Ano da linha de base"
                clearable={false}
                value={String(applyYear)}
                onChange={(v) => setApplyYear(Number(v))}
                options={[2024, 2025, 2026, 2027].map((y) => ({
                  value: String(y),
                  label: String(y),
                }))}
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {[
              {
                key: 'syncIndicatorsAndEntries' as const,
                title: 'Indicadores, Lançamentos & Dashboard Executivo',
                desc: 'Garante os 23 KPIs essenciais (MC, PE, NCG, Alíquota Efetiva, Lucro), grava a linha de base do mês e recalcula todas as fórmulas.',
              },
              {
                key: 'syncDiagnostics' as const,
                title: 'Diagnóstico Empresarial',
                desc: `Registra os ${analysis.findings.length} achados prioritários (margem, PE, NCG e tributos) na matriz GUT sem duplicar.`,
              },
              {
                key: 'syncMindMap' as const,
                title: 'Mapa Mental Estratégico',
                desc: 'Adiciona o ramo "Raio-X Financeiro & Tributário" com os achados conectados ao mapa principal da empresa.',
              },
              {
                key: 'syncGoalsAndActions' as const,
                title: 'Metas Iniciais & Planos de Ação 5W2H',
                desc: 'Cria metas de evolução (Lucro Alvo, PE, NCG) e ações 5W2H vinculadas aos principais gargalos.',
              },
              {
                key: 'updateCompanyTaxRegime' as const,
                title: 'Atualizar Regime Tributário no Cadastro da Empresa',
                desc: `Define o regime cadastrado da empresa como "${mapTaxRegimeKeyToLabel(input.currentTaxRegime)}".`,
              },
            ].map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={syncOptions[opt.key]}
                  onChange={(e) =>
                    setSyncOptions((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                  }
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900 dark:text-white">{opt.title}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
};
