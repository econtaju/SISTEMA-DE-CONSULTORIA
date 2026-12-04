import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Building2,
  Edit3,
  KeyRound,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { Company, NavModule, ReusableTemplate } from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { useToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import { ClientAccessModal } from '../components/dashboard/ClientAccessModal';
import { CompanyResponsiblesModal } from '../components/CompanyResponsiblesModal';

export type CompanyModalIntent =
  | { mode: 'create' }
  | { mode: 'edit'; companyId: number }
  | null;

interface CompaniesModuleProps {
  companies: Company[];
  activeCompanyId: number | null;
  onRefreshCompanies: (selectId?: number) => Promise<void>;
  onSelectCompany: (companyId: number, targetModule?: NavModule) => void;
  initialIntent?: CompanyModalIntent;
  onConsumeIntent?: () => void;
}

function formatCnpjInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 14);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

const TAX_REGIMES = [
  'Simples Nacional',
  'Lucro Presumido',
  'Lucro Real',
  'MEI',
  'Imune / Isenta',
];

const FREQUENCIES = ['Semanal', 'Quinzenal', 'Mensal', 'Bimestral', 'Trimestral'];

const STATUS_OPTIONS = [
  { value: 'ativo', label: 'Ativo' },
  { value: 'implantacao', label: 'Em implantação' },
  { value: 'atencao', label: 'Requer atenção' },
  { value: 'pausado', label: 'Pausado' },
];

const STATUS_LABELS: Record<string, string> = {
  ativo: 'Ativo',
  implantacao: 'Em implantação',
  atencao: 'Requer atenção',
  pausado: 'Pausado',
  arquivado: 'Arquivado',
};

const EMPTY_FORM = {
  legalName: '',
  tradeName: '',
  cnpj: '',
  logoUrl: '',
  segment: '',
  taxRegime: 'Lucro Presumido',
  contactName: '',
  phone: '',
  email: '',
  city: '',
  state: '',
  consultingStartDate: new Date().toISOString().slice(0, 10),
  consultingTypes: ['Financeira'] as string[],
  monitoringFrequency: 'Mensal',
  description: '',
  notes: '',
  status: 'ativo' as Company['status'],
  usarBsc: false,
  templateId: '' as string,
};

export const CompaniesModule: React.FC<CompaniesModuleProps> = ({
  activeCompanyId,
  onRefreshCompanies,
  onSelectCompany,
  initialIntent,
  onConsumeIntent,
}) => {
  const { notify } = useToast();
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('table');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'date'>('name');
  const [showArchived, setShowArchived] = useState(false);

  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [consultingTypes, setConsultingTypes] = useState<{ id: number; name: string }[]>([]);
  const [templates, setTemplates] = useState<ReusableTemplate[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Company | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [clientAccessCompany, setClientAccessCompany] = useState<Company | null>(null);
  const [responsiblesCompany, setResponsiblesCompany] = useState<Company | null>(null);

  const loadList = async () => {
    try {
      const [comps, types, tpls] = await Promise.all([
        apiFetch<Company[]>(`/api/companies?includeArchived=${showArchived ? '1' : '0'}`),
        apiFetch<{ id: number; name: string }[]>('/api/consulting-types'),
        apiFetch<ReusableTemplate[]>('/api/templates'),
      ]);
      setAllCompanies(comps);
      setConsultingTypes(types);
      setTemplates(tpls);
    } catch {
      notify('Erro ao carregar empresas.', 'error');
    }
  };

  useEffect(() => {
    void loadList();
  }, [showArchived]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCompanies
      .filter((c) => {
        if (!showArchived && c.archivedAt) return false;
        if (statusFilter && c.status !== statusFilter) return false;
        if (typeFilter && !c.consultingTypes.includes(typeFilter)) return false;
        if (q) {
          const hay = `${c.tradeName} ${c.legalName} ${c.cnpj} ${c.segment} ${c.city}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'date') {
          return (b.consultingStartDate || '').localeCompare(a.consultingStartDate || '');
        }
        return a.tradeName.localeCompare(b.tradeName, 'pt-BR');
      });
  }, [allCompanies, search, statusFilter, typeFilter, sortBy, showArchived]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (c: Company) => {
    setEditingId(c.id);
    setForm({
      legalName: c.legalName,
      tradeName: c.tradeName,
      cnpj: c.cnpj,
      logoUrl: c.logoUrl,
      segment: c.segment,
      taxRegime: c.taxRegime,
      contactName: c.contactName,
      phone: c.phone,
      email: c.email,
      city: c.city,
      state: c.state,
      consultingStartDate: c.consultingStartDate,
      consultingTypes: c.consultingTypes,
      monitoringFrequency: c.monitoringFrequency,
      description: c.description,
      notes: c.notes,
      status: c.status === 'arquivado' ? 'ativo' : c.status,
      usarBsc: Boolean(c.usarBsc),
      templateId: '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.legalName.trim() || !form.tradeName.trim()) {
      notify('Informe a Razão Social e o Nome Fantasia.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        templateId: form.templateId ? Number(form.templateId) : null,
      };
      if (editingId) {
        await apiFetch(`/api/companies/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Empresa atualizada com sucesso.');
        await onRefreshCompanies();
      } else {
        const created = await apiFetch<Company>('/api/companies', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify(`Empresa "${created.tradeName}" cadastrada. Iniciando Raio-X Financeiro & Tributário.`);
        await onRefreshCompanies(created.id);
        setModalOpen(false);
        await loadList();
        onSelectCompany(created.id, 'initial_analysis');
        return;
      }
      setModalOpen(false);
      await loadList();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar empresa.', 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!initialIntent) return;
    if (initialIntent.mode === 'create') {
      openCreate();
      onConsumeIntent?.();
      return;
    }
    if (initialIntent.mode === 'edit' && allCompanies.length > 0) {
      const target = allCompanies.find((c) => c.id === initialIntent.companyId);
      if (target) {
        openEdit(target);
        onConsumeIntent?.();
      }
    }
  }, [initialIntent, allCompanies]);

  const handleArchiveToggle = async (c: Company) => {
    try {
      await apiFetch(`/api/companies/${c.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({ restore: Boolean(c.archivedAt) }),
      });
      notify(c.archivedAt ? 'Empresa restaurada.' : 'Empresa arquivada preservando o histórico.');
      if (deleteTarget?.id === c.id) {
        setDeleteTarget(null);
      }
      await onRefreshCompanies();
      await loadList();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao alterar status.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/companies/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      notify(`Empresa "${deleteTarget.tradeName}" excluída permanentemente.`);
      setDeleteTarget(null);
      setModalOpen(false);
      await onRefreshCompanies();
      await loadList();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir empresa.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Gestão de empresas
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Cada cliente possui indicadores, lançamentos, dashboards, estratégias e planos de ação
            totalmente isolados.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nova empresa</span>
        </button>
      </div>

      {/* Filters toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por nome fantasia, razão social, CNPJ ou cidade..."
            aria-label="Pesquisar empresas"
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <SearchableSelect
          className="w-44"
          placeholder="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={STATUS_OPTIONS}
        />

        <SearchableSelect
          className="w-48"
          placeholder="Tipo de consultoria"
          value={typeFilter}
          onChange={setTypeFilter}
          options={consultingTypes.map((t) => ({ value: t.name, label: t.name }))}
        />

        <SearchableSelect
          className="w-44"
          clearable={false}
          value={sortBy}
          onChange={(v) => setSortBy((v as 'name' | 'date') || 'name')}
          options={[
            { value: 'name', label: 'Ordenar: Nome A–Z' },
            { value: 'date', label: 'Ordenar: Início recente' },
          ]}
        />

        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 px-2 cursor-pointer">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>Mostrar arquivadas</span>
        </label>

        <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            aria-label="Visualizar em cards"
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              viewMode === 'cards'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            aria-label="Visualizar em tabela"
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              viewMode === 'table'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500'
            }`}
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Building2 className="w-5 h-5" />}
          title="Nenhuma empresa encontrada"
          description="Cadastre uma nova empresa cliente ou ajuste os filtros de busca acima."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
            >
              Cadastrar primeira empresa
            </button>
          }
        />
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((c) => {
            const isSelected = c.id === activeCompanyId;
            return (
              <div
                key={c.id}
                className={`rounded-xl bg-white dark:bg-slate-900 border p-5 flex flex-col justify-between transition-colors ${
                  isSelected
                    ? 'border-indigo-500 ring-1 ring-indigo-500/30'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                        {c.tradeName}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {c.legalName}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        c.status === 'ativo'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : c.status === 'atencao'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {STATUS_LABELS[c.status] || c.status}
                    </span>
                  </div>

                  <div className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">CNPJ</span>
                      <span className="font-mono">{c.cnpj || 'Não informado'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Segmento</span>
                      <span className="truncate">{c.segment || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Regime / Freq.</span>
                      <span>
                        {c.taxRegime} · {c.monitoringFrequency}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Responsável</span>
                      <span className="truncate">{c.contactName || '—'}</span>
                    </div>
                    <div className="pt-2 text-[11px] text-slate-500 dark:text-slate-400">
                      Escopo: {c.consultingTypes.join(' · ') || 'Geral'}
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      aria-label={`Editar ${c.tradeName}`}
                      className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                    {!c.archivedAt && (
                      <button
                        type="button"
                        onClick={() => setClientAccessCompany(c)}
                        aria-label={`Acesso do cliente ${c.tradeName}`}
                        title="Gerenciar acesso ao Portal do Cliente"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-[#B6881D] dark:hover:text-[#E5C158] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!c.archivedAt && (
                      <button
                        type="button"
                        onClick={() => setResponsiblesCompany(c)}
                        aria-label={`Responsáveis de ${c.tradeName}`}
                        title="Gerenciar responsáveis da empresa (OKRs e Ações)"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleArchiveToggle(c)}
                      aria-label={c.archivedAt ? `Restaurar ${c.tradeName}` : `Arquivar ${c.tradeName}`}
                      title={c.archivedAt ? 'Restaurar empresa' : 'Arquivar empresa'}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {c.archivedAt ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : (
                        <Archive className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      aria-label={`Excluir ${c.tradeName}`}
                      title="Excluir empresa permanentemente"
                      className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  </div>

                  {!c.archivedAt && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectCompany(c.id, 'initial_analysis')}
                        title="Abrir Análise Inicial (Raio-X Financeiro & Tributário)"
                        className="px-2 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <ScanSearch className="w-3.5 h-3.5" />
                        <span>Raio-X</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectCompany(c.id, 'dashboard')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>{isSelected ? 'Ativa' : 'Acessar'}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Empresa</th>
                <th className="py-3 px-4">CNPJ</th>
                <th className="py-3 px-4">Segmento</th>
                <th className="py-3 px-4">Consultoria</th>
                <th className="py-3 px-4">Cidade/UF</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((c) => (
                <tr
                  key={c.id}
                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-white">{c.tradeName}</div>
                    <div className="text-xs text-slate-500">{c.legalName}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {c.cnpj || '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {c.segment || '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {c.consultingTypes.join(', ') || '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {c.city ? `${c.city}/${c.state}` : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {STATUS_LABELS[c.status] || c.status}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        aria-label={`Editar ${c.tradeName}`}
                        className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleArchiveToggle(c)}
                        aria-label={c.archivedAt ? `Restaurar ${c.tradeName}` : `Arquivar ${c.tradeName}`}
                        className="text-xs font-medium text-slate-500 hover:text-amber-600 cursor-pointer"
                      >
                        {c.archivedAt ? 'Restaurar' : 'Arquivar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        aria-label={`Excluir ${c.tradeName}`}
                        className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        Excluir
                      </button>
                      {!c.archivedAt && (
                        <>
                          <button
                            type="button"
                            onClick={() => setClientAccessCompany(c)}
                            aria-label={`Acesso do cliente ${c.tradeName}`}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-white/[0.12] text-slate-700 dark:text-slate-200 hover:border-[#E5C158]/60 hover:text-[#B6881D] dark:hover:text-[#E5C158] text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>Portal</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCompany(c.id, 'initial_analysis')}
                            className="px-2 py-1 rounded-md border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Raio-X
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCompany(c.id, 'dashboard')}
                            className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Abrir
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create/Edit Company Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Editar cadastro da empresa' : 'Cadastrar nova empresa cliente'}
        subtitle="Todos os indicadores, lançamentos, metas e planos de ação desta empresa ficam isolados em seu ambiente próprio."
        size="lg"
        footer={
          <div className="w-full flex items-center justify-between gap-3">
            <div>
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    const current = allCompanies.find((c) => c.id === editingId);
                    if (current) setDeleteTarget(current);
                  }}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir empresa</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="company-form"
                disabled={saving}
                className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {saving ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Cadastrar empresa'}
              </button>
            </div>
          </div>
        }
      >
        <form id="company-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="comp-trade"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Nome fantasia *
              </label>
              <input
                id="comp-trade"
                type="text"
                required
                value={form.tradeName}
                onChange={(e) => setForm({ ...form, tradeName: e.target.value })}
                placeholder="Ex.: Horizonte Industrial"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="comp-legal"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Razão social *
              </label>
              <input
                id="comp-legal"
                type="text"
                required
                value={form.legalName}
                onChange={(e) => setForm({ ...form, legalName: e.target.value })}
                placeholder="Ex.: Horizonte Indústria e Comércio Ltda"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="comp-cnpj"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                CNPJ
              </label>
              <input
                id="comp-cnpj"
                type="text"
                value={form.cnpj}
                onChange={(e) => setForm({ ...form, cnpj: formatCnpjInput(e.target.value) })}
                placeholder="00.000.000/0001-00"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="comp-segment"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Segmento de atuação
              </label>
              <input
                id="comp-segment"
                type="text"
                value={form.segment}
                onChange={(e) => setForm({ ...form, segment: e.target.value })}
                placeholder="Ex.: Varejo, Indústria, Saúde, Serviços"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <SearchableSelect
              label="Regime tributário"
              clearable={false}
              value={form.taxRegime}
              onChange={(v) => setForm({ ...form, taxRegime: v })}
              options={TAX_REGIMES.map((r) => ({ value: r, label: r }))}
            />

            <SearchableSelect
              label="Status do cliente"
              clearable={false}
              value={form.status}
              onChange={(v) => setForm({ ...form, status: v as Company['status'] })}
              options={STATUS_OPTIONS}
            />

            <div className="md:col-span-2">
              <SearchableSelect
                multiple
                label="Tipos de consultoria contratados"
                placeholder="Selecione um ou mais tipos..."
                value={form.consultingTypes}
                onChange={(vals) => setForm({ ...form, consultingTypes: vals })}
                options={consultingTypes.map((t) => ({ value: t.name, label: t.name }))}
              />
            </div>

            <div>
              <label
                htmlFor="comp-contact"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Responsável pela empresa
              </label>
              <input
                id="comp-contact"
                type="text"
                value={form.contactName}
                onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                placeholder="Nome do sócio ou diretor"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="comp-phone"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Telefone
              </label>
              <input
                id="comp-phone"
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="(11) 99999-9999"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="comp-email"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                E-mail de contato
              </label>
              <input
                id="comp-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="diretoria@empresa.com.br"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label
                  htmlFor="comp-city"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Cidade
                </label>
                <input
                  id="comp-city"
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  placeholder="São Paulo"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label
                  htmlFor="comp-state"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  UF
                </label>
                <input
                  id="comp-state"
                  type="text"
                  maxLength={2}
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase() })}
                  placeholder="SP"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="comp-start"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Início da consultoria
              </label>
              <input
                id="comp-start"
                type="date"
                value={form.consultingStartDate}
                onChange={(e) => setForm({ ...form, consultingStartDate: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <SearchableSelect
              label="Periodicidade de acompanhamento"
              clearable={false}
              value={form.monitoringFrequency}
              onChange={(v) => setForm({ ...form, monitoringFrequency: v })}
              options={FREQUENCIES.map((f) => ({ value: f, label: f }))}
            />

            <div className="md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
              <label
                htmlFor="comp-usar-bsc"
                className="flex items-start gap-3 cursor-pointer"
              >
                <input
                  id="comp-usar-bsc"
                  type="checkbox"
                  checked={form.usarBsc}
                  onChange={(e) => setForm({ ...form, usarBsc: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-amber-500 focus:ring-amber-500 cursor-pointer"
                />
                <span className="text-xs leading-relaxed">
                  <strong className="block text-slate-800 dark:text-slate-100">
                    Usar BSC (Balanced Scorecard)
                  </strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    Quando ativado, exibe a aba Mapa BSC em Estratégia e o mapa de perspectivas de causa e efeito para esta empresa.
                  </span>
                </span>
              </label>
            </div>

            {!editingId && (
              <div className="md:col-span-2">
                <SearchableSelect
                  label="Aplicar template inicial (opcional — copia apenas estrutura de indicadores, sem resultados)"
                  placeholder="Começar com ambiente em branco..."
                  value={form.templateId}
                  onChange={(v) => setForm({ ...form, templateId: v })}
                  options={templates.map((t) => ({
                    value: String(t.id),
                    label: t.name,
                    description: t.description,
                    group: t.isSystem ? 'Templates do Sistema' : 'Meus Templates',
                  }))}
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label
                htmlFor="comp-desc"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Descrição da empresa
              </label>
              <textarea
                id="comp-desc"
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Contexto do negócio, principais desafios e objetivos iniciais da consultoria..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="comp-notes"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Observações internas da consultoria
              </label>
              <textarea
                id="comp-notes"
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Anotações gerenciais, combinados contratuais ou particularidades do acompanhamento..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Permanent Delete Company Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Excluir empresa permanentemente"
        size="md"
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <div className="flex items-center gap-2">
              {deleteTarget && !deleteTarget.archivedAt && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleArchiveToggle(deleteTarget)}
                  className="px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer whitespace-nowrap"
                >
                  Arquivar em vez de excluir
                </button>
              )}
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleting ? 'Excluindo...' : 'Excluir permanentemente'}</span>
              </button>
            </div>
          </div>
        }
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-900 dark:text-rose-200 space-y-1">
                <p className="font-semibold">Esta ação não pode ser desfeita.</p>
                <p className="text-rose-700 dark:text-rose-300 leading-relaxed">
                  Todos os indicadores, lançamentos mensais, dashboards, metas, simulações, mapa
                  mental, diagnósticos e planos de ação desta empresa serão removidos do banco de
                  dados.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1 text-xs">
              <div className="font-display font-bold text-sm text-slate-900 dark:text-white">
                {deleteTarget.tradeName}
              </div>
              <div className="text-slate-500 dark:text-slate-400">{deleteTarget.legalName}</div>
              {deleteTarget.cnpj && (
                <div className="font-mono text-slate-600 dark:text-slate-300 pt-0.5">
                  CNPJ: {deleteTarget.cnpj}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {clientAccessCompany && (
        <ClientAccessModal
          open={Boolean(clientAccessCompany)}
          companyId={clientAccessCompany.id}
          companyName={clientAccessCompany.tradeName}
          onClose={() => setClientAccessCompany(null)}
        />
      )}

      {responsiblesCompany && (
        <CompanyResponsiblesModal
          open={Boolean(responsiblesCompany)}
          companyId={responsiblesCompany.id}
          companyName={responsiblesCompany.tradeName}
          onClose={() => setResponsiblesCompany(null)}
        />
      )}
    </div>
  );
};
