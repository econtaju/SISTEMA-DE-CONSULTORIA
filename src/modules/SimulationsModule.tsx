import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Calculator,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  GitCompare,
  Grid3X3,
  Layers,
  Loader2,
  Maximize,
  Minimize,
  PanelLeft,
  PanelRight,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  BasePeriodMode,
  Company,
  DreLineConfig,
  Indicator,
  MonthlyEntry,
  NavModule,
  ProjectionConfig,
  ScenarioModelType,
  SimulationScenario,
  SimulationVariable,
  VariableAdjustmentType,
  VariableBehaviorRule,
} from '../types';
import { apiFetch } from '../services/api';
import { useToast } from '../components/ui/Toast';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import {
  formatCurrencyBR,
  formatIndicatorValue,
  formatPercentBR,
  MONTHS_PT_SHORT,
} from '../utils/brNumber';
import { computeBaseValues, runSimulation } from '../utils/simulationEngine';
import { SimulationDrePanel } from '../components/simulations/SimulationDrePanel';
import {
  SimulationChartsPanel,
  SimulationProjectionPanel,
  SimulationSensitivityPanel,
} from '../components/simulations/SimulationAnalyticsPanels';
import {
  BehaviorRulesModal,
  CompareScenariosModal,
  SimulationGoalSeekModal,
  TransformScenarioModal,
} from '../components/simulations/SimulationModals';

interface SimulationsModuleProps {
  company: Company;
  year: number;
  month: number;
  onDataChanged?: () => void;
  onNavigate?: (mod: NavModule) => void;
}

const MODEL_OPTIONS: { id: ScenarioModelType; label: string }[] = [
  { id: 'personalizado', label: 'Personalizado' },
  { id: 'conservador', label: 'Conservador' },
  { id: 'realista', label: 'Realista' },
  { id: 'otimista', label: 'Otimista' },
  { id: 'pessimista', label: 'Pessimista' },
  { id: 'reducao_custos', label: 'Redução de custos' },
  { id: 'crescimento_vendas', label: 'Crescimento de vendas' },
  { id: 'melhoria_rentabilidade', label: 'Melhoria de rentabilidade' },
  { id: 'reestruturacao_financeira', label: 'Reestruturação financeira' },
];

const ADJUSTMENT_LABELS: { id: VariableAdjustmentType; label: string; short: string }[] = [
  { id: 'pct_increase', label: 'Aumentar em %', short: '+%' },
  { id: 'pct_decrease', label: 'Reduzir em %', short: '-%' },
  { id: 'abs_increase', label: 'Aumentar em valor absoluto', short: '+Abs' },
  { id: 'abs_decrease', label: 'Reduzir em valor absoluto', short: '-Abs' },
  { id: 'replace', label: 'Substituir por valor', short: '=Valor' },
  { id: 'pp_increase', label: 'Aumentar em pontos percentuais (p.p.)', short: '+p.p.' },
  { id: 'pp_decrease', label: 'Reduzir em pontos percentuais (p.p.)', short: '-p.p.' },
  { id: 'proportion_of', label: 'Proporção (%) de outro indicador', short: '% de...' },
  { id: 'target_value', label: 'Meta direta de resultado', short: 'Alvo' },
];

function buildDefaultDreConfig(indicators: Indicator[]): DreLineConfig[] {
  const byCode = new Map(indicators.map((i) => [i.code, i]));
  const template: Omit<DreLineConfig, 'id'>[] = [
    { indicatorCode: 'FAT_BRUTO', label: 'Faturamento Bruto', kind: 'revenue', sign: 1, isBold: true },
    { indicatorCode: 'DEDUCOES_VENDAS', label: '(-) Deduções sobre Vendas', kind: 'deduction', sign: -1 },
    { indicatorCode: 'RECEITA_LIQUIDA', label: '(=) Receita Líquida', kind: 'subtotal', sign: 1, isBold: true },
    { indicatorCode: 'CMV', label: '(-) CMV / Custo Direto', kind: 'cost', sign: -1 },
    { indicatorCode: 'LUCRO_BRUTO', label: '(=) Lucro Bruto', kind: 'subtotal', sign: 1, isBold: true },
    { indicatorCode: 'DESPESAS_VARIAVEIS', label: '(-) Despesas Variáveis', kind: 'expense', sign: -1 },
    { indicatorCode: 'MARGEM_CONTRIB', label: '(=) Margem de Contribuição', kind: 'subtotal', sign: 1, isBold: true },
    { indicatorCode: 'DESPESAS_FIXAS', label: '(-) Despesas Fixas Operacionais', kind: 'expense', sign: -1 },
    { indicatorCode: 'EBITDA', label: '(=) Resultado Operacional / EBITDA', kind: 'subtotal', sign: 1, isBold: true },
  ];
  const matched = template
    .filter((t) => byCode.has(t.indicatorCode))
    .map((t, idx) => ({ ...t, id: `dre-def-${idx}` }));
  if (matched.length > 0) return matched;

  return indicators
    .filter((i) => i.unit === 'currency')
    .slice(0, 6)
    .map((i, idx) => ({
      id: `dre-auto-${idx}`,
      indicatorCode: i.code,
      label: i.name,
      kind: i.formula ? 'subtotal' : 'revenue',
      sign: 1,
      isBold: Boolean(i.formula),
    }));
}

export const SimulationsModule: React.FC<SimulationsModuleProps> = ({
  company,
  year,
  month,
  onDataChanged,
  onNavigate,
}) => {
  const toast = useToast();

  // Remote company data (strictly read-only for entries!)
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [scenarios, setScenarios] = useState<SimulationScenario[]>([]);
  const [loading, setLoading] = useState(true);

  // Active scenario state
  const [activeScenarioId, setActiveScenarioId] = useState<number | null>(null);
  const [scenarioName, setScenarioName] = useState('Novo Cenário Estratégico');
  const [modelType, setModelType] = useState<ScenarioModelType>('personalizado');
  const [description, setDescription] = useState('');
  const [objective, setObjective] = useState('');
  const [basePeriodMode, setBasePeriodMode] = useState<BasePeriodMode>('month');
  const [baseYear, setBaseYear] = useState<number>(year);
  const [baseMonth, setBaseMonth] = useState<number>(month);
  const [baseCustomStart, setBaseCustomStart] = useState(`${year}-01`);
  const [baseCustomEnd, setBaseCustomEnd] = useState(`${year}-${String(month).padStart(2, '0')}`);
  const [frozenSnapshot, setFrozenSnapshot] = useState<Record<string, number | null> | null>(null);
  const [variables, setVariables] = useState<SimulationVariable[]>([]);
  const [behaviorRules, setBehaviorRules] = useState<VariableBehaviorRule[]>([
    { indicatorCode: 'DESPESAS_FIXAS', behavior: 'fixed' },
  ]);
  const [dreConfig, setDreConfig] = useState<DreLineConfig[]>([]);
  const [projectionConfig, setProjectionConfig] = useState<ProjectionConfig>({
    horizonMonths: 12,
    startYear: year,
    startMonth: Math.min(12, month + 1),
    defaultBehavior: 'constant',
  });
  const [conflictMode, setConflictMode] = useState<'keep_formula' | 'override_calculated'>(
    'keep_formula'
  );
  const [notes, setNotes] = useState('');

  // UI workspace state (right impact panel collapsed by default on standard laptops so center tables/charts have full breathing room)
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'dre' | 'charts' | 'sensitivity' | 'projection'
  >('overview');
  const [addVarIndicatorId, setAddVarIndicatorId] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const [tableFilterChangedOnly, setTableFilterChangedOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  // Modals
  const [goalSeekOpen, setGoalSeekOpen] = useState(false);
  const [behaviorModalOpen, setBehaviorModalOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [transformOpen, setTransformOpen] = useState(false);

  // Close open simulator modals or presentation mode on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (goalSeekOpen) setGoalSeekOpen(false);
      else if (behaviorModalOpen) setBehaviorModalOpen(false);
      else if (compareOpen) setCompareOpen(false);
      else if (transformOpen) setTransformOpen(false);
      else if (presentationMode) setPresentationMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [behaviorModalOpen, compareOpen, goalSeekOpen, presentationMode, transformOpen]);

  const loadScenarioIntoWorkspace = useCallback(
    (sc: SimulationScenario, indList: Indicator[]) => {
      setActiveScenarioId(sc.id);
      setScenarioName(sc.name);
      setModelType(sc.modelType || 'personalizado');
      setDescription(sc.description || '');
      setObjective(sc.objective || '');
      setBasePeriodMode(sc.basePeriodMode || 'month');
      setBaseYear(sc.baseYear || year);
      setBaseMonth(sc.baseMonth || month);
      setBaseCustomStart(sc.baseCustomStart || `${year}-01`);
      setBaseCustomEnd(sc.baseCustomEnd || `${year}-${String(month).padStart(2, '0')}`);
      setFrozenSnapshot(
        sc.baselineSnapshot && Object.keys(sc.baselineSnapshot).length > 0
          ? sc.baselineSnapshot
          : null
      );
      setVariables(sc.variables || []);
      setBehaviorRules(
        sc.behaviorRules && sc.behaviorRules.length > 0
          ? sc.behaviorRules
          : [{ indicatorCode: 'DESPESAS_FIXAS', behavior: 'fixed' }]
      );
      setDreConfig(
        sc.dreConfig && sc.dreConfig.length > 0
          ? sc.dreConfig
          : buildDefaultDreConfig(indList)
      );
      setProjectionConfig(
        sc.projectionConfig || {
          horizonMonths: 12,
          startYear: year,
          startMonth: Math.min(12, month + 1),
          defaultBehavior: 'constant',
        }
      );
      setConflictMode(sc.conflictMode || 'keep_formula');
      setNotes(sc.notes || '');
    },
    [month, year]
  );

  const loadScenarioRef = useRef(loadScenarioIntoWorkspace);
  loadScenarioRef.current = loadScenarioIntoWorkspace;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // Load company indicators, 2 years of monthly entries, and saved scenarios
  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<Indicator[]>(`/api/companies/${company.id}/indicators`),
      apiFetch<MonthlyEntry[]>(`/api/companies/${company.id}/entries?year=${year}`),
      apiFetch<MonthlyEntry[]>(`/api/companies/${company.id}/entries?year=${year - 1}`),
      apiFetch<SimulationScenario[]>(`/api/companies/${company.id}/simulations`),
    ])
      .then(([inds, entCur, entPrev, scens]) => {
        if (!active) return;
        setIndicators(inds);
        setEntries([...entPrev, ...entCur]);
        setScenarios(scens);
        if (scens.length > 0) {
          loadScenarioRef.current(scens[0], inds);
        } else {
          setDreConfig(buildDefaultDreConfig(inds));
        }
      })
      .catch((err) => {
        if (active)
          toastRef.current.error(err instanceof Error ? err.message : 'Erro ao carregar simulador.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [company.id, year]);

  // Compute live baseline values from real company entries
  const liveBase = useMemo(
    () =>
      computeBaseValues(indicators, entries, {
        mode: basePeriodMode === 'saved_scenario' ? 'month' : basePeriodMode,
        year: baseYear,
        month: baseMonth,
        customStart: baseCustomStart,
        customEnd: baseCustomEnd,
      }),
    [baseCustomEnd, baseCustomStart, baseMonth, basePeriodMode, baseYear, entries, indicators]
  );

  // Use frozen snapshot if active scenario stored one (prevents silent drift), unless user clicked Refresh Base
  const activeBaseValues = useMemo(
    () => (frozenSnapshot ? frozenSnapshot : liveBase.valuesByCode),
    [frozenSnapshot, liveBase.valuesByCode]
  );

  // Run pure simulation engine
  const simResult = useMemo(
    () =>
      runSimulation(indicators, activeBaseValues, variables, behaviorRules, {
        conflictMode,
      }),
    [activeBaseValues, behaviorRules, conflictMode, indicators, variables]
  );

  // Apply scenario preset template intelligently
  const applyModelPreset = (preset: ScenarioModelType) => {
    setModelType(preset);
    if (preset === 'personalizado') return;
    const byCode = new Map(indicators.map((i) => [i.code, i]));
    const mkVar = (
      code: string,
      adjustmentType: VariableAdjustmentType,
      value: number,
      note: string
    ): SimulationVariable | null => {
      const ind = byCode.get(code);
      if (!ind) return null;
      return {
        id: `preset-${code}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        indicatorId: ind.id,
        indicatorCode: ind.code,
        adjustmentType,
        value,
        active: true,
        note,
      };
    };

    let list: (SimulationVariable | null)[] = [];
    if (preset === 'conservador') {
      list = [
        mkVar('FAT_BRUTO', 'pct_increase', 3, 'Crescimento orgânico conservador'),
        mkVar('DESPESAS_FIXAS', 'pct_increase', 2, 'Reajuste inflacionário moderado'),
      ];
    } else if (preset === 'realista') {
      list = [
        mkVar('FAT_BRUTO', 'pct_increase', 6, 'Expansão comercial planejada'),
        mkVar('CMV', 'pct_decrease', 2, 'Ganho incremental de compras'),
      ];
    } else if (preset === 'otimista') {
      list = [
        mkVar('FAT_BRUTO', 'pct_increase', 15, 'Aceleração comercial e novos canais'),
        mkVar('CMV', 'pct_decrease', 4, 'Poder de barganha por volume'),
      ];
    } else if (preset === 'pessimista') {
      list = [
        mkVar('FAT_BRUTO', 'pct_decrease', 12, 'Retração de demanda de mercado'),
        mkVar('INADIMPLENCIA', 'pp_increase', 1.5, 'Aumento de atrasos na carteira'),
      ];
    } else if (preset === 'reducao_custos') {
      list = [
        mkVar('CMV', 'pct_decrease', 5, 'Renegociação de fornecedores'),
        mkVar('DESPESAS_FIXAS', 'pct_decrease', 8, 'Revisão de orçamento base zero'),
      ];
    } else if (preset === 'crescimento_vendas') {
      list = [
        mkVar('FAT_BRUTO', 'pct_increase', 12, 'Campanha de aquisição B2B'),
        mkVar('TAXA_CONVERSAO', 'pp_increase', 3, 'Melhoria de funil comercial'),
      ];
    } else if (preset === 'melhoria_rentabilidade') {
      list = [
        mkVar('FAT_BRUTO', 'pct_increase', 5, 'Reajuste seletivo de precificação'),
        mkVar('CMV', 'pct_decrease', 3.5, 'Otimização do mix de produtos'),
        mkVar('DESPESAS_VARIAVEIS', 'pct_decrease', 5, 'Eficiência logística e descontos'),
      ];
    } else if (preset === 'reestruturacao_financeira') {
      list = [
        mkVar('DESPESAS_FIXAS', 'pct_decrease', 15, 'Redução estrutural de despesas fixas'),
        mkVar('ESTOQUE_PARADO', 'pct_decrease', 40, 'Liquidação de estoque sem giro'),
        mkVar('INADIMPLENCIA', 'pp_decrease', 1.0, 'Régua preventiva de cobrança'),
      ];
    }

    const valid = list.filter((v): v is SimulationVariable => Boolean(v));
    if (valid.length > 0) {
      setVariables(valid);
      toast.info(`Premissas do modelo "${MODEL_OPTIONS.find((m) => m.id === preset)?.label}" aplicadas.`);
    }
  };

  // Variable CRUD
  const handleAddVariable = (indicatorIdStr?: string) => {
    const targetId = Number(indicatorIdStr || addVarIndicatorId);
    if (!targetId) return;
    const ind = indicators.find((i) => i.id === targetId);
    if (!ind) return;

    const newVar: SimulationVariable = {
      id: `var-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      indicatorId: ind.id,
      indicatorCode: ind.code,
      adjustmentType: ind.unit === 'percent' ? 'pp_increase' : 'pct_increase',
      value: ind.unit === 'percent' ? 1 : 5,
      active: true,
      note: '',
    };
    setVariables((prev) => [...prev, newVar]);
    setAddVarIndicatorId('');
  };

  const updateVariable = (id: string, patch: Partial<SimulationVariable>) => {
    setVariables((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  };

  const removeVariable = (id: string) => {
    setVariables((prev) => prev.filter((v) => v.id !== id));
  };

  const moveVariable = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= variables.length) return;
    setVariables((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  // Save / New / Duplicate / Archive Scenarios
  const handleSaveScenario = async () => {
    if (!scenarioName.trim()) {
      toast.warning('Informe um nome para salvar o cenário.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: scenarioName.trim(),
        modelType,
        description,
        objective,
        basePeriodMode,
        baseYear,
        baseMonth,
        baseCustomStart,
        baseCustomEnd,
        baselineSnapshot: activeBaseValues,
        variables,
        behaviorRules,
        dreConfig,
        projectionConfig,
        conflictMode,
        notes,
        status: 'ativo' as const,
      };
      if (activeScenarioId) {
        const updated = await apiFetch<SimulationScenario>(
          `/api/companies/${company.id}/simulations/${activeScenarioId}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        );
        setScenarios((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        toast.success(`Cenário "${updated.name}" atualizado com snapshot de base preservado.`);
      } else {
        const created = await apiFetch<SimulationScenario>(
          `/api/companies/${company.id}/simulations`,
          { method: 'POST', body: JSON.stringify(payload) }
        );
        setScenarios((prev) => [created, ...prev]);
        setActiveScenarioId(created.id);
        toast.success(`Cenário "${created.name}" salvo com sucesso.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar cenário.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNewWorkspace = () => {
    setActiveScenarioId(null);
    setScenarioName(`Cenário ${scenarios.length + 1} — ${MONTHS_PT_SHORT[month - 1]}/${year}`);
    setModelType('personalizado');
    setDescription('');
    setObjective('');
    setFrozenSnapshot(null);
    setVariables([]);
    setBehaviorRules([{ indicatorCode: 'DESPESAS_FIXAS', behavior: 'fixed' }]);
    setDreConfig(buildDefaultDreConfig(indicators));
    setNotes('');
    toast.info('Novo cenário em branco iniciado com base real atual.');
  };

  const handleDuplicateScenario = async () => {
    if (!activeScenarioId) {
      toast.info('Salve o cenário antes de duplicar.');
      return;
    }
    try {
      const copy = await apiFetch<SimulationScenario>(
        `/api/companies/${company.id}/simulations/${activeScenarioId}/duplicate`,
        { method: 'POST' }
      );
      setScenarios((prev) => [copy, ...prev]);
      loadScenarioIntoWorkspace(copy, indicators);
      toast.success(`Cenário duplicado como "${copy.name}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao duplicar cenário.');
    }
  };

  const handleArchiveScenario = async () => {
    if (!activeScenarioId) return;
    try {
      await apiFetch(`/api/companies/${company.id}/simulations/${activeScenarioId}`, {
        method: 'DELETE',
      });
      const remaining = scenarios.filter((s) => s.id !== activeScenarioId);
      setScenarios(remaining);
      if (remaining[0]) {
        loadScenarioIntoWorkspace(remaining[0], indicators);
      } else {
        handleCreateNewWorkspace();
      }
      toast.success('Cenário arquivado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao arquivar cenário.');
    }
  };

  const handleRefreshBaseline = () => {
    setFrozenSnapshot(null);
    toast.success('Base da simulação atualizada com os lançamentos reais mais recentes.');
  };

  const handleApplyGoalSeek = (ind: Indicator, requiredValue: number) => {
    setVariables((prev) => {
      const without = prev.filter((v) => v.indicatorId !== ind.id);
      return [
        ...without,
        {
          id: `gs-${Date.now()}`,
          indicatorId: ind.id,
          indicatorCode: ind.code,
          adjustmentType: 'replace',
          value: Math.round(requiredValue * 100) / 100,
          active: true,
          note: 'Calculado via Simulação Reversa (Goal Seek)',
        },
      ];
    });
    toast.success(`Ajuste de "${ind.name}" aplicado ao cenário atual.`);
  };

  const handleTransformPlan = async (payload: {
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
  }) => {
    const idForRoute = activeScenarioId || 0;
    const res = await apiFetch<{
      createdObjectiveIds: number[];
      createdGoalIds: number[];
      createdActionIds: number[];
    }>(`/api/companies/${company.id}/simulations/${idForRoute}/transform-plan`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    onDataChanged?.();
    toast.success(
      `Planejamento criado: ${res.createdObjectiveIds.length} objetivo(s), ${res.createdGoalIds.length} meta(s) e ${res.createdActionIds.length} plano(s) de ação.`
    );
  };

  // Export Excel (.xlsx) clearly watermarked as PROJEÇÃO / SIMULAÇÃO
  const handleExportExcel = () => {
    const headerRows = [
      ['PROJEÇÃO / SIMULAÇÃO — NÃO REALIZADO (DADOS OFICIAIS NÃO ALTERADOS)'],
      ['Empresa:', company.tradeName, 'Cenário:', scenarioName],
      ['Base de referência:', liveBase.periodLabel, 'Modelo:', modelType],
      [],
      [
        'Código',
        'Indicador',
        'Tipo',
        'Real (Base)',
        'Projetado (Simulação)',
        'Variação Abs.',
        'Variação %',
        'Variação p.p.',
        'Meta',
        'Impacto Anualizado',
      ],
    ];

    const dataRows = simResult.resultsList
      .filter((r) => r.baseValue !== null || r.projectedValue !== null)
      .map((r) => [
        r.code,
        r.name,
        r.isCalculated ? 'Calculado' : 'Entrada',
        r.baseValue,
        r.projectedValue,
        r.absDelta,
        r.pctDelta !== null ? Number(r.pctDelta.toFixed(2)) : null,
        r.ppDelta !== null ? Number(r.ppDelta.toFixed(2)) : null,
        r.targetValue,
        r.annualizedImpact,
      ]);

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([...headerRows, ...dataRows]);
    XLSX.utils.book_append_sheet(wb, ws, 'Simulacao_Comparativo');

    const varRows = [
      ['PROJEÇÃO / SIMULAÇÃO — PREMISSAS APLICADAS'],
      ['Indicador', 'Tipo de Ajuste', 'Valor', 'Ativo', 'Observação'],
      ...variables.map((v) => {
        const ind = indicators.find((i) => i.id === v.indicatorId);
        return [ind?.name || v.indicatorCode, v.adjustmentType, v.value, v.active ? 'Sim' : 'Não', v.note || ''];
      }),
    ];
    const wsVars = XLSX.utils.aoa_to_sheet(varRows);
    XLSX.utils.book_append_sheet(wb, wsVars, 'Premissas');

    const slug = scenarioName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    XLSX.writeFile(wb, `simulacao-${slug}.xlsx`);
    toast.success('Relatório Excel (.xlsx) da simulação exportado.');
  };

  // Top KPI cards for center header
  const heroKpis = useMemo(() => {
    const preferred = ['RECEITA_LIQUIDA', 'MARGEM_CONTRIB_PCT', 'EBITDA', 'MARGEM_EBITDA'];
    const picked = preferred
      .map((c) => simResult.resultsByCode[c])
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
    if (picked.length >= 2) return picked;
    return simResult.resultsList.filter((r) => r.baseValue !== null).slice(0, 4);
  }, [simResult]);

  // Filtered comparison table rows
  const filteredResults = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return simResult.resultsList.filter((r) => {
      if (tableFilterChangedOnly && (r.absDelta === null || Math.abs(r.absDelta) < 0.0001)) {
        return false;
      }
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q);
    });
  }, [simResult.resultsList, tableFilterChangedOnly, tableSearch]);

  // Top impacted indicators for Right Panel
  const topImpacted = useMemo(() => {
    return [...simResult.resultsList]
      .filter((r) => r.pctDelta !== null && Math.abs(r.pctDelta) > 0.01)
      .sort((a, b) => Math.abs(b.pctDelta || 0) - Math.abs(a.pctDelta || 0))
      .slice(0, 5);
  }, [simResult.resultsList]);

  const goalsStatus = useMemo(() => {
    const withTarget = simResult.resultsList.filter((r) => r.targetValue !== null);
    const achieved = withTarget.filter((r) => r.hitTargetInProjection);
    const pending = withTarget.filter((r) => !r.hitTargetInProjection);
    return { achieved, pending };
  }, [simResult.resultsList]);

  const primaryProfitResult =
    simResult.resultsByCode['EBITDA'] ||
    simResult.resultsByCode['LUCRO_LIQUIDO'] ||
    simResult.resultsByCode['MARGEM_CONTRIB'] ||
    simResult.resultsList[0];

  if (loading) {
    return (
      <div className="h-[68vh] flex items-center justify-center gap-2 text-slate-500 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
        <span>Carregando dados reais da empresa para simulação...</span>
      </div>
    );
  }

  return (
    <div
      className={
        presentationMode
          ? 'fixed inset-0 z-50 flex flex-col bg-[#F8FAFC] dark:bg-[#0B1120] overflow-y-auto p-4 sm:p-6'
          : 'space-y-4'
      }
    >
      {/* Clear Non-Official Simulation Watermark Banner (always visible & printed!) */}
      <div className="px-4 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-200">
          <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold tracking-wide">
            PROJEÇÃO / SIMULAÇÃO — NÃO REALIZADO
          </span>
          <span>
            Base: <strong>{frozenSnapshot ? `Snapshot salvo (${liveBase.periodLabel})` : liveBase.periodLabel}</strong>
            {' · '}Seus lançamentos mensais oficiais permanecem intactos.
          </span>
        </div>
        <div className="flex items-center gap-2 no-print">
          {frozenSnapshot && (
            <button
              type="button"
              onClick={handleRefreshBaseline}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1 cursor-pointer hover:bg-indigo-50"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Atualizar base com dados recentes</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setPresentationMode((p) => !p)}
            className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold flex items-center gap-1 cursor-pointer"
          >
            {presentationMode ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
            <span>{presentationMode ? 'Sair da Apresentação' : 'Modo Apresentação'}</span>
          </button>
        </div>
      </div>

      {/* Top Scenario Command Bar */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-xs space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <input
              type="text"
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
              aria-label="Nome do cenário"
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 font-display font-bold text-sm text-slate-900 dark:text-white flex-1 min-w-[220px]"
            />

            <div className="w-56">
              <SearchableSelect
                ariaLabel="Carregar cenário salvo"
                placeholder="Carregar cenário salvo..."
                value={activeScenarioId ? String(activeScenarioId) : ''}
                onChange={(v) => {
                  const found = scenarios.find((s) => String(s.id) === v);
                  if (found) loadScenarioIntoWorkspace(found, indicators);
                }}
                options={scenarios.map((s) => ({
                  value: String(s.id),
                  label: s.name,
                  description: `${s.variables?.length || 0} variáveis · ${s.modelType}`,
                }))}
              />
            </div>

            <select
              value={modelType}
              onChange={(e) => applyModelPreset(e.target.value as ScenarioModelType)}
              aria-label="Modelo de cenário"
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              {MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  Modelo: {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Primary Scenario Actions */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={handleCreateNewWorkspace}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo</span>
            </button>
            <button
              type="button"
              onClick={handleSaveScenario}
              disabled={saving}
              className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Salvando...' : 'Salvar cenário'}</span>
            </button>
            <button
              type="button"
              onClick={handleDuplicateScenario}
              title="Duplicar cenário"
              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            {activeScenarioId && (
              <button
                type="button"
                onClick={handleArchiveScenario}
                title="Arquivar cenário"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Second row: Base Period Selector + Analytical Tools */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-500">Cenário Base:</span>
            <select
              value={basePeriodMode}
              onChange={(e) => {
                setBasePeriodMode(e.target.value as BasePeriodMode);
                setFrozenSnapshot(null);
              }}
              aria-label="Modo do cenário base"
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
            >
              <option value="month">Mês/Ano específico</option>
              <option value="last_filled">Último mês preenchido</option>
              <option value="avg_3m">Média últimos 3 meses</option>
              <option value="avg_6m">Média últimos 6 meses</option>
              <option value="avg_12m">Média últimos 12 meses</option>
              <option value="ytd">Acumulado no ano (YTD)</option>
              <option value="custom_range">Período personalizado</option>
            </select>

            {basePeriodMode !== 'last_filled' && basePeriodMode !== 'custom_range' && (
              <>
                <select
                  value={baseMonth}
                  onChange={(e) => {
                    setBaseMonth(Number(e.target.value));
                    setFrozenSnapshot(null);
                  }}
                  aria-label="Mês base"
                  className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {MONTHS_PT_SHORT.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={baseYear}
                  onChange={(e) => {
                    setBaseYear(Number(e.target.value));
                    setFrozenSnapshot(null);
                  }}
                  aria-label="Ano base"
                  className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {[year - 1, year, year + 1].map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </>
            )}

            {basePeriodMode === 'custom_range' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="month"
                  value={baseCustomStart}
                  onChange={(e) => {
                    setBaseCustomStart(e.target.value);
                    setFrozenSnapshot(null);
                  }}
                  className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <span>até</span>
                <input
                  type="month"
                  value={baseCustomEnd}
                  onChange={(e) => {
                    setBaseCustomEnd(e.target.value);
                    setFrozenSnapshot(null);
                  }}
                  className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGoalSeekOpen(true)}
              className="h-8 px-2.5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1 cursor-pointer hover:bg-indigo-100"
            >
              <Target className="w-3.5 h-3.5" />
              <span>Simulação Reversa</span>
            </button>
            <button
              type="button"
              onClick={() => setBehaviorModalOpen(true)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Regras ({behaviorRules.filter((r) => r.behavior !== 'fixed').length})</span>
            </button>
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Comparar</span>
            </button>
            <button
              type="button"
              onClick={() => setTransformOpen(true)}
              className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Transformar em planejamento</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              title="Exportar simulação para Excel (.xlsx)"
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              title="Imprimir / Exportar PDF"
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftOpen((o) => !o)}
              title="Alternar painel de variáveis"
              className={`h-8 px-2 rounded-lg border cursor-pointer ${
                leftOpen
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setRightOpen((o) => !o)}
              title="Alternar painel de impacto e notas"
              className={`h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                rightOpen
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
              <span>Impacto</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3-PANEL MODERN EXECUTIVE WORKSPACE */}
      <div className="flex flex-col xl:flex-row gap-4 items-start">
        {/* LEFT PANEL: VARIABLE CONFIGURATION */}
        {leftOpen && (
          <section
            aria-label="Painel de variáveis simuladas"
            className="w-full xl:w-[300px] shrink-0 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 space-y-3.5 shadow-xs no-print"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                Variáveis da Simulação ({variables.filter((v) => v.active).length})
              </h2>
              {variables.length > 0 && (
                <button
                  type="button"
                  onClick={() => setVariables([])}
                  className="text-[11px] text-rose-600 hover:underline font-semibold cursor-pointer"
                >
                  Limpar todas
                </button>
              )}
            </div>

            {/* Add ANY Company Indicator */}
            <div className="space-y-1.5">
              <SearchableSelect
                ariaLabel="Adicionar indicador para simular"
                placeholder="+ Selecionar qualquer indicador..."
                searchPlaceholder="Buscar por nome, código ou área..."
                value={addVarIndicatorId}
                onChange={(val) => {
                  if (val) handleAddVariable(val);
                }}
                options={indicators.map((ind) => ({
                  value: String(ind.id),
                  label: ind.name,
                  description: `${ind.formula?.trim() ? 'Calculado' : 'Entrada'} · ${ind.code} · Atual: ${formatIndicatorValue(
                    activeBaseValues[ind.code] ?? null,
                    ind.unit,
                    ind.decimals,
                    ind.customUnit
                  )}`,
                  group: ind.formula?.trim() ? 'Indicadores Calculados' : 'Indicadores de Entrada',
                }))}
              />
            </div>

            {/* Variable Cards */}
            <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-0.5">
              {variables.length === 0 ? (
                <div className="py-8 px-3 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500">
                  Selecione qualquer indicador acima para começar a simular cenários What-If em
                  tempo real.
                </div>
              ) : (
                variables.map((v, idx) => {
                  const ind = indicators.find((i) => i.id === v.indicatorId);
                  if (!ind) return null;
                  const res = simResult.resultsByCode[ind.code];
                  const isPercentAdj =
                    v.adjustmentType === 'pct_increase' ||
                    v.adjustmentType === 'pct_decrease' ||
                    v.adjustmentType === 'pp_increase' ||
                    v.adjustmentType === 'pp_decrease' ||
                    v.adjustmentType === 'proportion_of';

                  const inputUnit = isPercentAdj ? 'percent' : ind.unit;

                  return (
                    <div
                      key={v.id}
                      className={`p-3 rounded-xl border space-y-2.5 transition-colors ${
                        v.active
                          ? 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/70'
                          : 'border-slate-200/60 dark:border-slate-800 bg-slate-50/30 dark:bg-slate-900/30 opacity-60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={v.active}
                            onChange={(e) => updateVariable(v.id, { active: e.target.checked })}
                            className="mt-0.5 w-4 h-4 accent-indigo-600 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {ind.name}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span
                                className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                                  ind.formula?.trim()
                                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                                }`}
                              >
                                {ind.formula?.trim() ? 'Calculado' : 'Entrada'}
                              </span>
                              <span className="text-[10px] text-slate-500 font-mono">
                                Atual:{' '}
                                {formatIndicatorValue(
                                  res?.baseValue ?? null,
                                  ind.unit,
                                  ind.decimals,
                                  ind.customUnit
                                )}
                              </span>
                            </div>
                          </div>
                        </label>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveVariable(idx, -1)}
                            disabled={idx === 0}
                            title="Subir ordem no Waterfall"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveVariable(idx, 1)}
                            disabled={idx === variables.length - 1}
                            title="Descer ordem no Waterfall"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeVariable(v.id)}
                            title="Remover variável"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Adjustment type */}
                      <select
                        value={v.adjustmentType}
                        onChange={(e) =>
                          updateVariable(v.id, {
                            adjustmentType: e.target.value as VariableAdjustmentType,
                          })
                        }
                        aria-label={`Tipo de ajuste de ${ind.name}`}
                        className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {ADJUSTMENT_LABELS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      {v.adjustmentType === 'proportion_of' && (
                        <select
                          value={v.referenceIndicatorCode || ''}
                          onChange={(e) =>
                            updateVariable(v.id, { referenceIndicatorCode: e.target.value })
                          }
                          className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        >
                          <option value="">Selecionar indicador de referência...</option>
                          {indicators
                            .filter((x) => x.code !== ind.code)
                            .map((x) => (
                              <option key={x.code} value={x.code}>
                                {x.name} ({x.code})
                              </option>
                            ))}
                        </select>
                      )}

                      {/* Strict Brazilian Numeric Input (zero wheel/arrow accidental change!) */}
                      <BrNumericInput
                        ariaLabel={`Valor do ajuste de ${ind.name}`}
                        unit={inputUnit}
                        decimals={isPercentAdj ? 2 : ind.decimals}
                        value={v.value}
                        onConfirm={(val) => updateVariable(v.id, { value: val })}
                        placeholder="Digite e Enter..."
                      />

                      {/* Intentional optional range slider for % adjustments (explicitly ignores wheel scroll) */}
                      {(v.adjustmentType === 'pct_increase' ||
                        v.adjustmentType === 'pct_decrease') && (
                        <input
                          type="range"
                          min={0}
                          max={50}
                          step={0.5}
                          value={Math.min(50, Math.max(0, v.value ?? 0))}
                          onWheel={(e) => e.currentTarget.blur()}
                          onChange={(e) =>
                            updateVariable(v.id, { value: Number(e.target.value) })
                          }
                          aria-label={`Ajuste rápido percentual de ${ind.name}`}
                          className="w-full accent-indigo-600 h-1.5 cursor-pointer"
                        />
                      )}

                      {/* Live projected value preview */}
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/70 dark:border-slate-800">
                        <span className="text-slate-500">Projetado:</span>
                        <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                          {formatIndicatorValue(
                            res?.projectedValue ?? null,
                            ind.unit,
                            ind.decimals,
                            ind.customUnit
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* CENTER PANEL: PROJECTED RESULTS & ANALYTICAL VIEWS */}
        <section className="flex-1 min-w-0 space-y-4">
          {/* Executive KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {heroKpis.map((kpi) => {
              const deltaColor =
                kpi.variationSentiment === 'positive'
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40'
                  : kpi.variationSentiment === 'critical'
                  ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40'
                  : 'text-slate-500 bg-slate-100 dark:bg-slate-800';
              const deltaLabel =
                kpi.unit === 'percent' && kpi.ppDelta !== null
                  ? `${kpi.ppDelta > 0 ? '+' : ''}${kpi.ppDelta.toFixed(2).replace('.', ',')} p.p.`
                  : kpi.pctDelta !== null
                  ? `${kpi.pctDelta > 0 ? '+' : ''}${formatPercentBR(kpi.pctDelta, 1)}`
                  : '0,0%';
              return (
                <div
                  key={kpi.code}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-xs space-y-1.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                      {kpi.name}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${deltaColor}`}>
                      {deltaLabel}
                    </span>
                  </div>
                  <div className="text-base lg:text-[17px] font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatIndicatorValue(kpi.projectedValue, kpi.unit, kpi.decimals, kpi.customUnit)}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono truncate">
                    Real:{' '}
                    {formatIndicatorValue(kpi.baseValue, kpi.unit, kpi.decimals, kpi.customUnit)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Center Tabs */}
          <div className="flex items-center gap-0.5 overflow-x-auto pb-0.5 border-b border-slate-200 dark:border-slate-800 no-print">
            {(
              [
                { id: 'overview', label: 'Tabela Comparativa', icon: Layers },
                { id: 'dre', label: 'DRE Projetado', icon: Calculator },
                { id: 'charts', label: 'Gráficos & Waterfall', icon: BarChart3 },
                { id: 'sensitivity', label: 'Sensibilidade (Heatmap)', icon: Grid3X3 },
                { id: 'projection', label: 'Projeção Multi-Meses', icon: TrendingUp },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                    activeTab === t.id
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: COMPARISON TABLE */}
          {activeTab === 'overview' && (
            <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filtrar indicadores..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 text-xs"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tableFilterChangedOnly}
                    onChange={(e) => setTableFilterChangedOnly(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  <span>Mostrar apenas indicadores impactados</span>
                </label>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2.5 px-3 text-left font-semibold">Indicador</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Real (Base)</th>
                      <th className="py-2.5 px-3 text-right font-semibold text-indigo-600 dark:text-indigo-400">
                        Projetado
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold">Δ Absoluta</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Δ % / p.p.</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Meta</th>
                      <th className="py-2.5 px-3 text-center font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredResults.map((r) => {
                      const fmt = (v: number | null) =>
                        formatIndicatorValue(v, r.unit, r.decimals, r.customUnit);
                      const deltaClass =
                        r.variationSentiment === 'positive'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : r.variationSentiment === 'critical'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500';
                      const statusBadge =
                        r.formulaError
                          ? 'bg-rose-100 text-rose-700'
                          : r.projectedTargetSentiment === 'positive'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : r.projectedTargetSentiment === 'warning'
                          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                          : r.projectedTargetSentiment === 'critical'
                          ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

                      return (
                        <tr
                          key={r.code}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>{r.name}</span>
                              {r.isCalculated && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500">
                                  {r.isFormulaOverridden ? 'Override' : 'fx'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {fmt(r.baseValue)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                            {fmt(r.projectedValue)}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${deltaClass}`}>
                            {r.absDelta !== null
                              ? `${r.absDelta > 0 ? '+' : ''}${fmt(r.absDelta)}`
                              : '—'}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${deltaClass}`}>
                            {r.unit === 'percent' && r.ppDelta !== null
                              ? `${r.ppDelta > 0 ? '+' : ''}${r.ppDelta.toFixed(2).replace('.', ',')} p.p.`
                              : r.pctDelta !== null
                              ? `${r.pctDelta > 0 ? '+' : ''}${formatPercentBR(r.pctDelta, 1)}`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                            {r.targetValue !== null ? fmt(r.targetValue) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${statusBadge}`}>
                              {r.formulaError
                                ? 'Erro fórmula'
                                : r.targetValue !== null
                                ? r.hitTargetInProjection
                                  ? 'Meta atingida'
                                  : r.projectedTargetSentiment === 'warning'
                                  ? 'Próximo'
                                  : 'Abaixo'
                                : r.variationSentiment === 'positive'
                                ? 'Melhora'
                                : r.variationSentiment === 'critical'
                                ? 'Piora'
                                : 'Estável'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: PROJECTED DRE */}
          {activeTab === 'dre' && (
            <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
              <SimulationDrePanel
                indicators={indicators}
                resultsByCode={simResult.resultsByCode}
                dreConfig={dreConfig}
                onChangeDreConfig={setDreConfig}
                onResetDefaultDre={() => setDreConfig(buildDefaultDreConfig(indicators))}
              />
            </div>
          )}

          {/* TAB 3: CHARTS & WATERFALL */}
          {activeTab === 'charts' && (
            <SimulationChartsPanel
              indicators={indicators}
              baseValuesByCode={activeBaseValues}
              variables={variables}
              behaviorRules={behaviorRules}
              conflictMode={conflictMode}
              resultsByCode={simResult.resultsByCode}
            />
          )}

          {/* TAB 4: SENSITIVITY MATRIX */}
          {activeTab === 'sensitivity' && (
            <SimulationSensitivityPanel
              indicators={indicators}
              baseValuesByCode={activeBaseValues}
              variables={variables}
              behaviorRules={behaviorRules}
            />
          )}

          {/* TAB 5: MULTI-MONTH PROJECTION */}
          {activeTab === 'projection' && (
            <SimulationProjectionPanel
              indicators={indicators}
              baseValuesByCode={activeBaseValues}
              variables={variables}
              behaviorRules={behaviorRules}
              projectionConfig={projectionConfig}
              onChangeProjectionConfig={setProjectionConfig}
            />
          )}
        </section>

        {/* RIGHT PANEL: IMPACT ANALYSIS & ALERTS */}
        {rightOpen && (
          <aside
            aria-label="Análise de impacto do cenário"
            className="w-full xl:w-[310px] shrink-0 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 space-y-4 shadow-xs text-xs"
          >
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Análise de Impacto
            </h2>

            {/* Primary Result Summary Card */}
            {primaryProfitResult && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500">
                  Impacto em {primaryProfitResult.name}
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-slate-500">Mensal:</span>
                  <span
                    className={`font-mono font-bold text-sm ${
                      (primaryProfitResult.monthlyImpact ?? 0) >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {primaryProfitResult.monthlyImpact !== null
                      ? `${primaryProfitResult.monthlyImpact > 0 ? '+' : ''}${formatIndicatorValue(
                          primaryProfitResult.monthlyImpact,
                          primaryProfitResult.unit,
                          primaryProfitResult.decimals
                        )}`
                      : '—'}
                  </span>
                </div>
                {primaryProfitResult.annualizedImpact !== null && (
                  <div className="flex items-baseline justify-between pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="text-slate-500">Anualizado (×12):</span>
                    <span
                      className={`font-mono font-bold text-base ${
                        primaryProfitResult.annualizedImpact >= 0
                          ? 'text-indigo-700 dark:text-indigo-300'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {primaryProfitResult.annualizedImpact > 0 ? '+' : ''}
                      {formatCurrencyBR(primaryProfitResult.annualizedImpact)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Conflict & Inconsistency Alerts */}
            {simResult.conflicts.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  <span>Alertas de Consistência ({simResult.conflicts.length})</span>
                </div>
                {simResult.conflicts.map((c) => (
                  <div
                    key={c.id}
                    className={`p-2.5 rounded-xl border text-[11px] space-y-1.5 ${
                      c.severity === 'error'
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    <p className="leading-relaxed">{c.message}</p>
                    {c.type === 'calculated_and_upstream_conflict' && (
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setConflictMode('keep_formula')}
                          className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                            conflictMode === 'keep_formula'
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white dark:bg-slate-900 border border-slate-300'
                          }`}
                        >
                          Manter fórmula
                        </button>
                        <button
                          type="button"
                          onClick={() => setConflictMode('override_calculated')}
                          className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                            conflictMode === 'override_calculated'
                              ? 'bg-amber-600 text-white'
                              : 'bg-white dark:bg-slate-900 border border-slate-300'
                          }`}
                        >
                          Sobrescrever
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Most Affected KPIs */}
            <div className="space-y-1.5">
              <div className="font-bold text-slate-700 dark:text-slate-300">
                Indicadores mais impactados
              </div>
              {topImpacted.length === 0 ? (
                <div className="text-slate-400">Nenhum indicador alterado ainda.</div>
              ) : (
                <div className="space-y-1.5">
                  {topImpacted.map((r) => (
                    <div
                      key={r.code}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900"
                    >
                      <span className="text-slate-700 dark:text-slate-200 truncate">{r.name}</span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          r.variationSentiment === 'positive'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : r.variationSentiment === 'critical'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {r.pctDelta !== null
                          ? `${r.pctDelta > 0 ? '+' : ''}${formatPercentBR(r.pctDelta, 1)}`
                          : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Goals Attainment Summary */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="font-bold text-slate-700 dark:text-slate-300">
                Metas no cenário projetado
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50">
                  <div className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Atingidas</span>
                  </div>
                  <div className="text-lg font-display font-bold text-emerald-800 dark:text-emerald-200 mt-0.5">
                    {goalsStatus.achieved.length}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50">
                  <div className="flex items-center gap-1 text-amber-800 dark:text-amber-300 font-semibold">
                    <Target className="w-3.5 h-3.5" />
                    <span>Pendentes</span>
                  </div>
                  <div className="text-lg font-display font-bold text-amber-900 dark:text-amber-200 mt-0.5">
                    {goalsStatus.pending.length}
                  </div>
                </div>
              </div>
            </div>

            {/* Consultant Notes */}
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="block font-bold text-slate-700 dark:text-slate-300">
                Premissas e notas executivas
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Registre premissas, riscos e recomendações deste cenário..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            {onNavigate && (
              <div className="pt-1 flex gap-2 no-print">
                <button
                  type="button"
                  onClick={() => onNavigate('goals')}
                  className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Ver Metas
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('actions')}
                  className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Ver Planos
                </button>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Modals */}
      <SimulationGoalSeekModal
        open={goalSeekOpen}
        indicators={indicators}
        baseValuesByCode={activeBaseValues}
        variables={variables}
        behaviorRules={behaviorRules}
        onClose={() => setGoalSeekOpen(false)}
        onApplyVariable={handleApplyGoalSeek}
      />
      <BehaviorRulesModal
        open={behaviorModalOpen}
        indicators={indicators}
        rules={behaviorRules}
        onChangeRules={setBehaviorRules}
        onClose={() => setBehaviorModalOpen(false)}
      />
      <CompareScenariosModal
        open={compareOpen}
        scenarios={scenarios}
        indicators={indicators}
        baseValuesByCode={activeBaseValues}
        onClose={() => setCompareOpen(false)}
      />
      <TransformScenarioModal
        open={transformOpen}
        scenarioName={scenarioName}
        variables={variables}
        indicators={indicators}
        resultsByCode={simResult.resultsByCode}
        onClose={() => setTransformOpen(false)}
        onConfirm={handleTransformPlan}
      />
    </div>
  );
};
