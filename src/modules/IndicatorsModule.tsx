import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  Edit3,
  Gauge,
  History,
  Plus,
  Search,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import type {
  AggregationType,
  BscPerspectiveKey,
  Department,
  Indicator,
  IndicatorCategory,
  IndicatorDirection,
  IndicatorType,
  IndicatorUnit,
  StrategicObjective,
} from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { useToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import { IndicatorHistoryDrawer } from '../components/shared/IndicatorHistoryDrawer';
import {
  BSC_PERSPECTIVES,
  PREDEFINED_INDICATORS,
} from '../utils/predefinedLibrary';
import { formatFormulaHuman, validateFormula } from '../utils/formulaEngine';
import { formatIndicatorValue } from '../utils/brNumber';

interface IndicatorsModuleProps {
  companyId: number;
  year?: number;
  month?: number;
  onDataChanged: () => void;
}

const UNIT_OPTIONS: { value: IndicatorUnit; label: string }[] = [
  { value: 'currency', label: 'Moeda (R$)' },
  { value: 'percent', label: 'Percentual (%)' },
  { value: 'integer', label: 'Número inteiro' },
  { value: 'decimal', label: 'Número decimal' },
  { value: 'days', label: 'Dias' },
  { value: 'hours', label: 'Horas' },
  { value: 'units', label: 'Unidades' },
  { value: 'index', label: 'Índice (x)' },
  { value: 'custom', label: 'Unidade personalizada' },
];

const TYPE_OPTIONS: { value: IndicatorType; label: string; desc: string }[] = [
  { value: 'manual', label: 'Manual', desc: 'Lançado diretamente pelo consultor' },
  { value: 'calculated', label: 'Calculado', desc: 'Calculado automaticamente por fórmula' },
  { value: 'accumulated', label: 'Acumulado', desc: 'Agregação de período (ex.: YTD)' },
  { value: 'comparative', label: 'Comparativo', desc: 'Comparação entre períodos (ex.: PREV)' },
  { value: 'progress', label: 'Progresso', desc: 'Acompanhamento percentual de meta' },
];

const AGG_OPTIONS: { value: AggregationType; label: string }[] = [
  { value: 'sum', label: 'Soma no período' },
  { value: 'avg', label: 'Média simples' },
  { value: 'last', label: 'Último valor registrado' },
  { value: 'min', label: 'Menor valor' },
  { value: 'max', label: 'Maior valor' },
  { value: 'formula_recalc', label: 'Recalcular fórmula sobre agregados (recomendado p/ margens)' },
];

const DIRECTION_OPTIONS: { value: IndicatorDirection; label: string }[] = [
  { value: 'higher_better', label: 'Quanto maior, melhor' },
  { value: 'lower_better', label: 'Quanto menor, melhor' },
  { value: 'target_range', label: 'Permanecer dentro de uma faixa ideal' },
];

const DEFAULT_FORM = {
  code: '',
  name: '',
  description: '',
  category: 'Financeiros',
  department: 'Financeiro',
  perspective: 'financeira' as BscPerspectiveKey,
  objectiveId: '' as string,
  unit: 'currency' as IndicatorUnit,
  customUnit: '',
  type: 'manual' as IndicatorType,
  formula: '',
  aggregation: 'sum' as AggregationType,
  frequency: 'mensal' as Indicator['frequency'],
  source: '',
  ownerName: '',
  referenceValue: null as number | null,
  targetValue: null as number | null,
  targetRangeMin: null as number | null,
  targetRangeMax: null as number | null,
  direction: 'higher_better' as IndicatorDirection,
  decimals: 2,
  notes: '',
  status: 'ativo' as Indicator['status'],
};

export const IndicatorsModule: React.FC<IndicatorsModuleProps> = ({
  companyId,
  year = new Date().getFullYear(),
  month = new Date().getMonth() + 1,
  onDataChanged,
}) => {
  const { notify } = useToast();
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [categories, setCategories] = useState<IndicatorCategory[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [objectives, setObjectives] = useState<StrategicObjective[]>([]);
  const [loading, setLoading] = useState(true);
  const [inspectedIndicator, setInspectedIndicator] = useState<Indicator | null>(null);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);

  // New category quick modal
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  // Library modal
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [selectedLibraryCodes, setSelectedLibraryCodes] = useState<string[]>([]);
  const [libraryGroup, setLibraryGroup] = useState<string>('Todos');

  const loadData = async () => {
    setLoading(true);
    try {
      const [inds, cats, depts, bsc] = await Promise.all([
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<IndicatorCategory[]>(`/api/companies/${companyId}/categories`),
        apiFetch<Department[]>(`/api/companies/${companyId}/departments`),
        apiFetch<{ objectives: StrategicObjective[] }>(`/api/companies/${companyId}/bsc`),
      ]);
      setIndicators(inds);
      setCategories(cats);
      setDepartments(depts);
      setObjectives(bsc.objectives);
    } catch {
      notify('Erro ao carregar indicadores.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [companyId]);

  const codeToName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const i of indicators) map[i.code] = i.name;
    return map;
  }, [indicators]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return indicators.filter((ind) => {
      if (catFilter && ind.category !== catFilter) return false;
      if (typeFilter && ind.type !== typeFilter) return false;
      if (q) {
        const hay = `${ind.name} ${ind.code} ${ind.category} ${ind.department}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [indicators, search, catFilter, typeFilter]);

  const formulaValidation = useMemo(() => {
    if (form.type === 'manual' || !form.formula.trim()) {
      return { valid: true, error: undefined as string | undefined };
    }
    const targetCode =
      form.code.trim().toUpperCase() ||
      form.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_') ||
      'NOVO_IND';
    return validateFormula(targetCode, form.formula, indicators);
  }, [form.type, form.formula, form.code, form.name, indicators]);

  const openCreate = () => {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setModalOpen(true);
  };

  const openEdit = (ind: Indicator) => {
    setEditingId(ind.id);
    setForm({
      code: ind.code,
      name: ind.name,
      description: ind.description,
      category: ind.category,
      department: ind.department,
      perspective: ind.perspective,
      objectiveId: ind.objectiveId ? String(ind.objectiveId) : '',
      unit: ind.unit,
      customUnit: ind.customUnit,
      type: ind.type,
      formula: ind.formula,
      aggregation: ind.aggregation,
      frequency: ind.frequency,
      source: ind.source,
      ownerName: ind.ownerName,
      referenceValue: ind.referenceValue,
      targetValue: ind.targetValue,
      targetRangeMin: ind.targetRangeMin,
      targetRangeMax: ind.targetRangeMax,
      direction: ind.direction,
      decimals: ind.decimals,
      notes: ind.notes,
      status: ind.status,
    });
    setModalOpen(true);
  };

  const insertTokenToFormula = (token: string) => {
    setForm((prev) => ({
      ...prev,
      formula: prev.formula ? `${prev.formula.trim()} ${token}` : token,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      notify('Informe o nome do indicador.', 'error');
      return;
    }
    if (form.type !== 'manual' && form.formula.trim() && !formulaValidation.valid) {
      notify(formulaValidation.error || 'Corrija a fórmula antes de salvar.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        objectiveId: form.objectiveId ? Number(form.objectiveId) : null,
      };
      if (editingId) {
        await apiFetch(`/api/companies/${companyId}/indicators/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Indicador atualizado e fórmulas dependentes recalculadas.');
      } else {
        await apiFetch(`/api/companies/${companyId}/indicators`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Indicador criado com sucesso.');
      }
      setModalOpen(false);
      await loadData();
      onDataChanged();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar indicador.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ind: Indicator) => {
    try {
      await apiFetch(`/api/companies/${companyId}/indicators/${ind.id}`, { method: 'DELETE' });
      notify(`Indicador "${ind.name}" arquivado.`);
      await loadData();
      onDataChanged();
    } catch {
      notify('Erro ao arquivar indicador.', 'error');
    }
  };

  const handleAddCategory = async () => {
    if (newCatName.trim().length < 2) return;
    try {
      const updated = await apiFetch<IndicatorCategory[]>(
        `/api/companies/${companyId}/categories`,
        {
          method: 'POST',
          body: JSON.stringify({ name: newCatName.trim(), color: '#6366F1' }),
        }
      );
      setCategories(updated);
      setForm((f) => ({ ...f, category: newCatName.trim() }));
      setNewCatName('');
      setNewCatOpen(false);
      notify('Categoria adicionada.');
    } catch {
      notify('Erro ao criar categoria.', 'error');
    }
  };

  const handleImportLibrary = async () => {
    if (selectedLibraryCodes.length === 0) {
      notify('Selecione ao menos um indicador da biblioteca.', 'info');
      return;
    }
    try {
      const res = await apiFetch<{ added: number; indicators: Indicator[] }>(
        `/api/companies/${companyId}/indicators/import-library`,
        {
          method: 'POST',
          body: JSON.stringify({ codes: selectedLibraryCodes }),
        }
      );
      setIndicators(res.indicators);
      setSelectedLibraryCodes([]);
      setLibraryOpen(false);
      notify(`${res.added} indicador(es) adicionado(s) com fórmulas prontas.`);
      onDataChanged();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao importar indicadores.', 'error');
    }
  };

  const existingCodeSet = useMemo(() => new Set(indicators.map((i) => i.code)), [indicators]);
  const libraryItems = useMemo(
    () =>
      PREDEFINED_INDICATORS.filter(
        (p) => libraryGroup === 'Todos' || p.group === libraryGroup
      ),
    [libraryGroup]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Indicadores personalizados & fórmulas
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Crie indicadores manuais ou calculados com fórmulas dinâmicas e validação contra
            referências circulares.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <span>Biblioteca predefinida</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Novo indicador</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por nome, código, categoria ou departamento..."
            aria-label="Pesquisar indicadores"
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <SearchableSelect
          className="w-48"
          placeholder="Todas as categorias"
          value={catFilter}
          onChange={setCatFilter}
          options={categories.map((c) => ({ value: c.name, label: c.name }))}
        />

        <SearchableSelect
          className="w-44"
          placeholder="Todos os tipos"
          value={typeFilter}
          onChange={setTypeFilter}
          options={TYPE_OPTIONS.map((t) => ({ value: t.value, label: t.label }))}
        />

        <div className="text-xs text-slate-500 ml-auto font-mono">
          {filtered.length} de {indicators.length} indicadores
        </div>
      </div>

      {/* Indicators Table */}
      {!loading && filtered.length === 0 ? (
        <EmptyState
          icon={<Gauge className="w-5 h-5" />}
          title="Nenhum indicador cadastrado"
          description="Crie um indicador sob medida ou importe modelos prontos da biblioteca de controladoria, vendas e estoque."
          action={
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setLibraryOpen(true)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-semibold cursor-pointer"
              >
                Abrir biblioteca
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
              >
                Criar indicador
              </button>
            </div>
          }
        />
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Indicador</th>
                <th className="py-3 px-4">Categoria / Área</th>
                <th className="py-3 px-4">Tipo & Fórmula</th>
                <th className="py-3 px-4">Perspectiva BSC</th>
                <th className="py-3 px-4 text-right">Meta</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((ind) => {
                const persp = BSC_PERSPECTIVES.find((p) => p.key === ind.perspective);
                return (
                  <tr
                    key={ind.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => setInspectedIndicator(ind)}
                        aria-label={`Ver histórico e evolução de ${ind.name}`}
                        className="text-left group cursor-pointer"
                      >
                        <div className="font-semibold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                          {ind.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {ind.code} · {UNIT_OPTIONS.find((u) => u.value === ind.unit)?.label}
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      <div className="font-medium">{ind.category}</div>
                      <div className="text-slate-400">{ind.department}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        {ind.type !== 'manual' && (
                          <Calculator className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        )}
                        <span>{TYPE_OPTIONS.find((t) => t.value === ind.type)?.label}</span>
                      </div>
                      {ind.formula && (
                        <div className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 mt-0.5 max-w-xs truncate">
                          = {formatFormulaHuman(ind.formula, codeToName)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {persp?.shortLabel || ind.perspective}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200">
                      {ind.direction === 'target_range' &&
                      ind.targetRangeMin !== null &&
                      ind.targetRangeMax !== null
                        ? `${formatIndicatorValue(ind.targetRangeMin, ind.unit, ind.decimals, ind.customUnit)} a ${formatIndicatorValue(ind.targetRangeMax, ind.unit, ind.decimals, ind.customUnit)}`
                        : formatIndicatorValue(ind.targetValue, ind.unit, ind.decimals, ind.customUnit)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectedIndicator(ind)}
                          aria-label={`Ver histórico de ${ind.name}`}
                          title="Ver evolução e histórico"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <History className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(ind)}
                          aria-label={`Editar indicador ${ind.name}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(ind)}
                          aria-label={`Arquivar indicador ${ind.name}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Indicator + Visual Formula Builder Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Editar indicador' : 'Criar novo indicador personalizado'}
        subtitle="Defina metadados gerenciais, unidade, direção desejada e fórmula visual de cálculo."
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="indicator-form"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? 'Salvando...' : editingId ? 'Salvar indicador' : 'Criar indicador'}
            </button>
          </>
        }
      >
        <form id="indicator-form" onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label
                htmlFor="ind-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Nome do indicador *
              </label>
              <input
                id="ind-name"
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Margem de Contribuição Percentual"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="ind-code"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Código interno (opcional)
              </label>
              <input
                id="ind-code"
                type="text"
                value={form.code}
                disabled={Boolean(editingId)}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="Gerado automaticamente"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Categoria
                </span>
                <button
                  type="button"
                  onClick={() => setNewCatOpen(true)}
                  className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  + Nova categoria
                </button>
              </div>
              <SearchableSelect
                clearable={false}
                value={form.category}
                onChange={(v) => setForm({ ...form, category: v })}
                options={categories.map((c) => ({ value: c.name, label: c.name }))}
              />
            </div>

            <SearchableSelect
              label="Departamento"
              clearable={false}
              value={form.department}
              onChange={(v) => setForm({ ...form, department: v })}
              options={departments.map((d) => ({ value: d.name, label: d.name }))}
            />

            <SearchableSelect
              label="Perspectiva do Balanced Scorecard"
              clearable={false}
              value={form.perspective}
              onChange={(v) => setForm({ ...form, perspective: v as BscPerspectiveKey })}
              options={BSC_PERSPECTIVES.map((p) => ({ value: p.key, label: p.label }))}
            />

            <SearchableSelect
              label="Tipo de indicador"
              clearable={false}
              value={form.type}
              onChange={(v) => setForm({ ...form, type: v as IndicatorType })}
              options={TYPE_OPTIONS.map((t) => ({
                value: t.value,
                label: t.label,
                description: t.desc,
              }))}
            />

            <SearchableSelect
              label="Unidade de medida"
              clearable={false}
              value={form.unit}
              onChange={(v) => {
                const u = v as IndicatorUnit;
                setForm({
                  ...form,
                  unit: u,
                  decimals: u === 'integer' ? 0 : 2,
                  aggregation:
                    u === 'percent' && form.aggregation === 'sum'
                      ? form.type !== 'manual'
                        ? 'formula_recalc'
                        : 'avg'
                      : form.aggregation,
                });
              }}
              options={UNIT_OPTIONS}
            />

            <SearchableSelect
              label="Forma de agregação (acumulado)"
              clearable={false}
              value={form.aggregation}
              onChange={(v) => setForm({ ...form, aggregation: v as AggregationType })}
              options={AGG_OPTIONS}
            />

            {form.unit === 'custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Rótulo da unidade personalizada
                </label>
                <input
                  type="text"
                  value={form.customUnit}
                  onChange={(e) => setForm({ ...form, customUnit: e.target.value })}
                  placeholder="Ex.: kg, m², chamados"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            )}

            <SearchableSelect
              label="Direção desejada"
              clearable={false}
              value={form.direction}
              onChange={(v) => setForm({ ...form, direction: v as IndicatorDirection })}
              options={DIRECTION_OPTIONS}
            />

            <SearchableSelect
              label="Objetivo estratégico vinculado"
              placeholder="Opcional..."
              value={form.objectiveId}
              onChange={(v) => setForm({ ...form, objectiveId: v })}
              options={objectives.map((o) => ({
                value: String(o.id),
                label: o.name,
                group: BSC_PERSPECTIVES.find((p) => p.key === o.perspective)?.label,
              }))}
            />

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Responsável
              </label>
              <input
                type="text"
                value={form.ownerName}
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                placeholder="Nome do responsável"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              />
            </div>

            {form.direction === 'target_range' ? (
              <>
                <BrNumericInput
                  label="Faixa ideal — mínimo"
                  unit={form.unit}
                  decimals={form.decimals}
                  value={form.targetRangeMin}
                  onConfirm={(val) => setForm((f) => ({ ...f, targetRangeMin: val }))}
                />
                <BrNumericInput
                  label="Faixa ideal — máximo"
                  unit={form.unit}
                  decimals={form.decimals}
                  value={form.targetRangeMax}
                  onConfirm={(val) => setForm((f) => ({ ...f, targetRangeMax: val }))}
                />
              </>
            ) : (
              <div>
                <BrNumericInput
                  label="Meta mensal (sincronizada com a aba Metas)"
                  unit={form.unit}
                  decimals={form.decimals}
                  value={form.targetValue}
                  onConfirm={(val) => setForm((f) => ({ ...f, targetValue: val }))}
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Fonte única: alterações aqui sincronizam automaticamente a meta vinculada, Lançamentos e Dashboard.
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Fonte da informação
              </label>
              <input
                type="text"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                placeholder="Ex.: ERP / DRE Contábil"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* VISUAL FORMULA BUILDER */}
          {form.type !== 'manual' && (
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Construtor visual de fórmulas
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500">
                  Operadores: + − × ÷ ( ) · Funções: PREV, YTD, AVG
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-6">
                  <SearchableSelect
                    label="Inserir indicador na fórmula"
                    placeholder="Pesquisar e clicar para inserir..."
                    value=""
                    onChange={(code) => {
                      if (code) insertTokenToFormula(`{${code}}`);
                    }}
                    options={indicators
                      .filter((i) => i.id !== editingId)
                      .map((i) => ({
                        value: i.code,
                        label: i.name,
                        description: i.code,
                        group: i.category,
                      }))}
                  />
                </div>
                <div className="md:col-span-6 flex flex-wrap gap-1.5">
                  {['+', '-', '*', '/', '(', ')', '100'].map((op) => (
                    <button
                      key={op}
                      type="button"
                      onClick={() => insertTokenToFormula(op)}
                      className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {op === '*' ? '×' : op === '/' ? '÷' : op}
                    </button>
                  ))}
                  {(['PREV', 'YTD', 'AVG'] as const).map((fn) => (
                    <button
                      key={fn}
                      type="button"
                      onClick={() => insertTokenToFormula(`${fn}()`)}
                      className="px-2.5 py-2 rounded-lg bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-700 dark:text-indigo-300 text-xs font-mono font-semibold cursor-pointer"
                    >
                      {fn}( )
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="ind-formula"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Expressão da fórmula
                </label>
                <input
                  id="ind-formula"
                  type="text"
                  value={form.formula}
                  onChange={(e) => setForm({ ...form, formula: e.target.value })}
                  placeholder="Ex.: ({LUCRO_BRUTO} / {RECEITA_LIQUIDA}) * 100"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {form.formula.trim() && (
                <div className="flex items-start justify-between gap-3 text-xs pt-1">
                  <div className="text-slate-600 dark:text-slate-300">
                    <span className="font-semibold">Leitura:</span>{' '}
                    {formatFormulaHuman(form.formula, codeToName)}
                  </div>
                  {formulaValidation.valid ? (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Fórmula válida
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold shrink-0">
                      <AlertCircle className="w-3.5 h-3.5" />
                      {formulaValidation.error}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Descrição e observações metodológicas
            </label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Explique o critério contábil/gerencial adotado para este indicador..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
            />
          </div>
        </form>
      </Modal>

      {/* Quick Add Category Modal */}
      <Modal
        open={newCatOpen}
        onClose={() => setNewCatOpen(false)}
        title="Nova categoria de indicador"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewCatOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleAddCategory()}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Criar categoria
            </button>
          </>
        }
      >
        <input
          type="text"
          value={newCatName}
          onChange={(e) => setNewCatName(e.target.value)}
          placeholder="Ex.: Logística, ESG, Qualidade..."
          className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        />
      </Modal>

      {/* Predefined Library Modal */}
      <Modal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        title="Biblioteca de indicadores predefinidos"
        subtitle="Selecione indicadores financeiros, comerciais ou de estoque (opcionais, editáveis e com fórmulas prontas)."
        size="xl"
        footer={
          <>
            <span className="text-xs text-slate-500 mr-auto">
              {selectedLibraryCodes.length} selecionado(s)
            </span>
            <button
              type="button"
              onClick={() => setLibraryOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={() => void handleImportLibrary()}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              Adicionar selecionados
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {['Todos', 'Financeiros e Contábeis', 'Comerciais', 'Estoque'].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setLibraryGroup(g)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    libraryGroup === g
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const avail = libraryItems
                  .filter((p) => !existingCodeSet.has(p.code))
                  .map((p) => p.code);
                setSelectedLibraryCodes((prev) => Array.from(new Set([...prev, ...avail])));
              }}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Selecionar todos deste grupo
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[52vh] overflow-y-auto pr-1">
            {libraryItems.map((spec) => {
              const alreadyAdded = existingCodeSet.has(spec.code);
              const checked = selectedLibraryCodes.includes(spec.code);
              return (
                <label
                  key={spec.code}
                  className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                    alreadyAdded
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 opacity-60 cursor-not-allowed'
                      : checked
                        ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={alreadyAdded}
                    checked={checked || alreadyAdded}
                    onChange={() => {
                      setSelectedLibraryCodes((prev) =>
                        prev.includes(spec.code)
                          ? prev.filter((c) => c !== spec.code)
                          : [...prev, spec.code]
                      );
                    }}
                    className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {spec.name}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {alreadyAdded ? 'Já existe' : spec.type === 'calculated' ? 'Fórmula' : 'Manual'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {spec.description}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </Modal>

      <IndicatorHistoryDrawer
        open={Boolean(inspectedIndicator)}
        onClose={() => setInspectedIndicator(null)}
        companyId={companyId}
        indicator={inspectedIndicator}
        allIndicators={indicators}
        year={year}
        selectedMonth={month}
      />
    </div>
  );
};
