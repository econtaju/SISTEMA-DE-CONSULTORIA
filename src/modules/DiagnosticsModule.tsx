import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightCircle,
  Edit3,
  GitBranch,
  Grid2x2,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BscPerspectiveKey,
  Diagnostic,
  DiagnosticSuggestion,
  Indicator,
  NavModule,
} from '../types';
import { apiFetch } from '../services/api';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { BrNumericInput } from '../components/ui/BrNumericInput';
import { useToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import type { DiagnosticsViewMode } from '../utils/navigation';
import { BSC_PERSPECTIVES } from '../utils/predefinedLibrary';
import { formatIndicatorValue } from '../utils/brNumber';
import { MindMapModule } from './MindMapModule';

interface DiagnosticsModuleProps {
  companyId: number;
  year: number;
  month: number;
  activeView?: DiagnosticsViewMode;
  onChangeView?: (view: DiagnosticsViewMode) => void;
  onNavigate: (mod: NavModule) => void;
}

const EMPTY_DIAG = {
  title: '',
  description: '',
  kind: 'problema' as Diagnostic['kind'],
  area: 'Financeiro',
  perspective: 'financeira' as BscPerspectiveKey,
  cause: '',
  impact: 4,
  gravity: 4,
  urgency: 4,
  priority: 'alta' as Diagnostic['priority'],
  evidences: '',
  notes: '',
  identifiedDate: new Date().toISOString().slice(0, 10),
  status: 'aberto' as Diagnostic['status'],
  indicatorId: null as number | null,
};

const PRIORITY_LABELS: Record<Diagnostic['priority'], string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

const STATUS_LABELS: Record<Diagnostic['status'], string> = {
  aberto: 'Aberto',
  em_analise: 'Em análise',
  em_tratamento: 'Em tratamento',
  resolvido: 'Resolvido',
};

export const DiagnosticsModule: React.FC<DiagnosticsModuleProps> = ({
  companyId,
  year,
  month,
  activeView = 'gut',
  onChangeView,
  onNavigate,
}) => {
  const { notify } = useToast();
  const [localView, setLocalView] = useState<DiagnosticsViewMode>(activeView);
  const currentMainView = onChangeView ? activeView : localView;
  const setMainView = (next: DiagnosticsViewMode) => {
    if (onChangeView) onChangeView(next);
    else setLocalView(next);
  };
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [suggestions, setSuggestions] = useState<DiagnosticSuggestion[]>([]);
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);
  const [viewMode, setViewMode] = useState<'cards' | 'list' | 'matrix'>('list');
  const [search, setSearch] = useState('');
  const [perspFilter, setPerspFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_DIAG);

  // Transform into Strategic Objective modal
  const [transformDiag, setTransformDiag] = useState<Diagnostic | null>(null);
  const [objName, setObjName] = useState('');
  const [objJustification, setObjJustification] = useState('');
  const [objPerspective, setObjPerspective] = useState<BscPerspectiveKey>('financeira');
  const [objOwner, setObjOwner] = useState('');
  const [objIndicatorId, setObjIndicatorId] = useState('');
  const [objGoalTarget, setObjGoalTarget] = useState<number | null>(null);
  const [objActionTitle, setObjActionTitle] = useState('');

  const loadData = async () => {
    try {
      const [diags, inds, suggs] = await Promise.all([
        apiFetch<Diagnostic[]>(`/api/companies/${companyId}/diagnostics`),
        apiFetch<Indicator[]>(`/api/companies/${companyId}/indicators`),
        apiFetch<DiagnosticSuggestion[]>(
          `/api/companies/${companyId}/diagnostics/suggestions?year=${year}&month=${month}`
        ),
      ]);
      setDiagnostics(diags);
      setIndicators(inds);
      setSuggestions(suggs);
    } catch {
      notify('Erro ao carregar diagnósticos.', 'error');
    }
  };

  useEffect(() => {
    void loadData();
  }, [companyId, year, month]);

  const visibleSuggestions = useMemo(
    () => suggestions.filter((s) => !dismissedIds.includes(s.indicatorId)),
    [suggestions, dismissedIds]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return diagnostics.filter((d) => {
      if (perspFilter && d.perspective !== perspFilter) return false;
      if (q && !`${d.title} ${d.description} ${d.area} ${d.cause}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [diagnostics, search, perspFilter]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_DIAG);
    setModalOpen(true);
  };

  const openFromSuggestion = (s: DiagnosticSuggestion) => {
    setEditingId(null);
    setForm({
      ...EMPTY_DIAG,
      title: s.suggestedDiagnostic.title,
      description: s.suggestedDiagnostic.description,
      kind: s.suggestedDiagnostic.kind,
      area: s.suggestedDiagnostic.area,
      perspective: s.suggestedDiagnostic.perspective,
      cause: s.suggestedDiagnostic.cause,
      evidences: s.suggestedDiagnostic.evidences,
      priority: s.suggestedDiagnostic.priority,
      gravity: s.suggestedDiagnostic.gravity,
      urgency: s.suggestedDiagnostic.urgency,
      impact: s.suggestedDiagnostic.impact,
      indicatorId: s.suggestedDiagnostic.indicatorId,
    });
    setModalOpen(true);
  };

  const openEdit = (d: Diagnostic) => {
    setEditingId(d.id);
    setForm({
      title: d.title,
      description: d.description,
      kind: d.kind,
      area: d.area,
      perspective: d.perspective,
      cause: d.cause,
      impact: d.impact,
      gravity: d.gravity,
      urgency: d.urgency,
      priority: d.priority,
      evidences: d.evidences,
      notes: d.notes,
      identifiedDate: d.identifiedDate,
      status: d.status,
      indicatorId: d.indicatorId ?? null,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    try {
      if (editingId) {
        await apiFetch(`/api/companies/${companyId}/diagnostics/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        notify('Diagnóstico atualizado.');
      } else {
        await apiFetch(`/api/companies/${companyId}/diagnostics`, {
          method: 'POST',
          body: JSON.stringify(form),
        });
        notify('Diagnóstico registrado.');
      }
      setModalOpen(false);
      await loadData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar diagnóstico.', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/companies/${companyId}/diagnostics/${id}`, { method: 'DELETE' });
      notify('Diagnóstico arquivado.');
      await loadData();
    } catch {
      notify('Erro ao arquivar.', 'error');
    }
  };

  const openTransform = (d: Diagnostic) => {
    setTransformDiag(d);
    setObjName(`Superar: ${d.title}`);
    setObjJustification(
      `${d.description}${d.cause ? ` | Causa raiz: ${d.cause}` : ''}`
    );
    setObjPerspective(d.perspective);
    setObjOwner('');
    setObjIndicatorId('');
    setObjGoalTarget(null);
    setObjActionTitle('');
  };

  const handleConfirmTransform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transformDiag || !objName.trim()) return;
    try {
      const selectedInd = indicators.find((i) => String(i.id) === objIndicatorId);
      await apiFetch(`/api/companies/${companyId}/bsc/objectives`, {
        method: 'POST',
        body: JSON.stringify({
          name: objName.trim(),
          description: transformDiag.description,
          perspective: objPerspective,
          department: transformDiag.area || 'Diretoria',
          justification: objJustification,
          ownerName: objOwner,
          priority: transformDiag.priority,
          diagnosticId: transformDiag.id,
          mindMapNodeId: transformDiag.mindMapNodeId ?? null,
          linkedIndicatorIds: selectedInd ? [selectedInd.id] : [],
          createGoal:
            objGoalTarget !== null
              ? {
                  name: `Meta — ${objName.trim()}`,
                  indicatorId: selectedInd?.id ?? null,
                  initialValue: 0,
                  targetValue: objGoalTarget,
                  direction: selectedInd?.direction || 'higher_better',
                }
              : undefined,
          createActionTitle: objActionTitle.trim() || undefined,
        }),
      });
      setTransformDiag(null);
      notify('Diagnóstico transformado em Objetivo Estratégico vinculado ao BSC.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro na transformação.', 'error');
    }
  };

  if (currentMainView === 'mindmap') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white tracking-tight">
              Diagnóstico
            </h1>
            <div
              role="tablist"
              aria-label="Visão do diagnóstico"
              className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => setMainView('gut')}
                className="h-7 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <List className="w-3.5 h-3.5" />
                <span>Lista GUT</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={true}
                onClick={() => setMainView('mindmap')}
                className="h-7 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 btn-gold-primary cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Mapa mental</span>
              </button>
            </div>
          </div>
        </div>
        <MindMapModule companyId={companyId} onNavigate={onNavigate} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Diagnóstico
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Priorize problemas, causas raiz e oportunidades na Lista GUT ou organize visualmente no Mapa mental.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Visão do diagnóstico"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={true}
              onClick={() => setMainView('gut')}
              className="h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 btn-gold-primary cursor-pointer"
            >
              <List className="w-3.5 h-3.5" />
              <span>Lista GUT</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => setMainView('mindmap')}
              className="h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Mapa mental</span>
            </button>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo diagnóstico</span>
          </button>
        </div>
      </div>

      {/* Automatic Diagnostic Suggestions (2 consecutive months out of range — NEVER auto-created) */}
      {visibleSuggestions.length > 0 && (
        <section
          data-diagnostic-suggestions="true"
          className="rounded-xl border border-[#D4AF37]/40 bg-amber-50/70 dark:bg-[#D4AF37]/[0.06] p-4 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-[#B6881D] dark:text-[#E5C158] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Sugestões de diagnóstico ({visibleSuggestions.length})
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Indicadores que ficaram fora da faixa por 2 meses seguidos. Nada foi criado automaticamente — revise e confirme os itens que desejar registrar.
              </p>
            </div>
          </div>
          <div className="space-y-2.5">
            {visibleSuggestions.map((s) => (
              <div
                key={s.indicatorId}
                data-suggestion-indicator={s.indicatorId}
                className="rounded-lg bg-white dark:bg-[#141418] border border-slate-200/90 dark:border-white/[0.08] p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span className="font-bold text-slate-900 dark:text-white">
                      {s.indicatorName}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {s.category}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {s.monthsOutOfRange.map((m) => (
                      <span key={`${m.year}-${m.month}`}>
                        <strong>{m.label}:</strong>{' '}
                        <span
                          className={
                            m.sentiment === 'critical'
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-amber-600 dark:text-[#E5C158] font-semibold'
                          }
                        >
                          {formatIndicatorValue(m.value, s.unit, s.decimals, s.customUnit)}
                        </span>{' '}
                        <span className="text-slate-400">(meta {m.targetLabel})</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openFromSuggestion(s)}
                    className="px-3 py-1.5 rounded-lg btn-gold-primary text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Revisar e criar diagnóstico</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedIds((prev) => [...prev, s.indicatorId])}
                    aria-label={`Dispensar sugestão de ${s.indicatorName}`}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Dispensar</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filters & View Mode */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar diagnósticos, causas ou áreas..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm"
          />
        </div>
        <SearchableSelect
          className="w-52"
          placeholder="Perspectiva BSC"
          value={perspFilter}
          onChange={setPerspFilter}
          options={BSC_PERSPECTIVES.map((p) => ({ value: p.key, label: p.label }))}
        />
        <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            aria-label="Cards"
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'cards' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Cards</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="Lista"
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'list' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Lista</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('matrix')}
            aria-label="Matriz de prioridade"
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'matrix' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            <span>Matriz</span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Stethoscope className="w-5 h-5" />}
          title="Nenhum diagnóstico registrado"
          description="Mapeie dores, riscos e oportunidades da empresa para alimentar o Balanced Scorecard e os planos de ação."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Registrar diagnóstico
            </button>
          }
        />
      ) : viewMode === 'matrix' ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-4">
            Matriz de Prioridade (Impacto × Urgência)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                title: 'Ação imediata (Alto impacto · Alta urgência)',
                items: filtered.filter((d) => d.impact >= 4 && d.urgency >= 4),
                tone: 'border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20',
              },
              {
                title: 'Projetos estratégicos (Alto impacto · Menor urgência)',
                items: filtered.filter((d) => d.impact >= 4 && d.urgency < 4),
                tone: 'border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20',
              },
              {
                title: 'Ganhos rápidos (Menor impacto · Alta urgência)',
                items: filtered.filter((d) => d.impact < 4 && d.urgency >= 4),
                tone: 'border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20',
              },
              {
                title: 'Monitorar (Menor impacto · Menor urgência)',
                items: filtered.filter((d) => d.impact < 4 && d.urgency < 4),
                tone: 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40',
              },
            ].map((quad) => (
              <div key={quad.title} className={`rounded-xl border p-4 min-h-[180px] ${quad.tone}`}>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mb-3">
                  {quad.title} ({quad.items.length})
                </div>
                <div className="space-y-2">
                  {quad.items.map((d) => (
                    <div
                      key={d.id}
                      className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {d.title}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          G:{d.gravity} · U:{d.urgency} · I:{d.impact} (GUT {d.gravity * d.urgency * d.impact})
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openTransform(d)}
                        className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                      >
                        Virar objetivo
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((d) => {
            const gut = d.gravity * d.urgency * d.impact;
            return (
              <div
                key={d.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {d.title}
                    </h3>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        d.priority === 'critica'
                          ? 'text-rose-600 dark:text-rose-400'
                          : d.priority === 'alta'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {PRIORITY_LABELS[d.priority]} · GUT {gut}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {d.area} · {BSC_PERSPECTIVES.find((p) => p.key === d.perspective)?.label} ·{' '}
                    {STATUS_LABELS[d.status]}
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                    {d.description}
                  </p>
                  {d.cause && (
                    <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                      <strong className="text-slate-700 dark:text-slate-200">Causa raiz:</strong>{' '}
                      {d.cause}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(d)}
                      aria-label={`Editar ${d.title}`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(d.id)}
                      aria-label={`Arquivar ${d.title}`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => openTransform(d)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRightCircle className="w-3.5 h-3.5" />
                    <span>Transformar em objetivo estratégico</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-3 px-4">Título</th>
                <th className="py-3 px-4">Área / BSC</th>
                <th className="py-3 px-4 text-center">GUT</th>
                <th className="py-3 px-4">Prioridade</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                    {d.title}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                    {d.area} · {BSC_PERSPECTIVES.find((p) => p.key === d.perspective)?.shortLabel}
                  </td>
                  <td className="py-3 px-4 text-center font-mono font-bold">
                    {d.gravity * d.urgency * d.impact}
                  </td>
                  <td className="py-3 px-4 font-semibold">{PRIORITY_LABELS[d.priority]}</td>
                  <td className="py-3 px-4">{STATUS_LABELS[d.status]}</td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => openTransform(d)}
                      className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline mr-3 cursor-pointer"
                    >
                      Transformar em objetivo
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(d)}
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Diagnostic Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Editar diagnóstico' : 'Novo registro de diagnóstico'}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="diag-form"
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Salvar diagnóstico
            </button>
          </>
        }
      >
        <form id="diag-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Título do problema, risco ou oportunidade *
              </label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Classificação"
              clearable={false}
              value={form.kind}
              onChange={(v) => setForm({ ...form, kind: v as Diagnostic['kind'] })}
              options={[
                { value: 'problema', label: 'Problema' },
                { value: 'oportunidade', label: 'Oportunidade' },
                { value: 'atencao', label: 'Ponto de atenção' },
              ]}
            />

            <SearchableSelect
              label="Perspectiva BSC relacionada"
              clearable={false}
              value={form.perspective}
              onChange={(v) => setForm({ ...form, perspective: v as BscPerspectiveKey })}
              options={BSC_PERSPECTIVES.map((p) => ({ value: p.key, label: p.label }))}
            />

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Área afetada
              </label>
              <input
                type="text"
                value={form.area}
                onChange={(e) => setForm({ ...form, area: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Prioridade"
              clearable={false}
              value={form.priority}
              onChange={(v) => setForm({ ...form, priority: v as Diagnostic['priority'] })}
              options={[
                { value: 'critica', label: 'Crítica' },
                { value: 'alta', label: 'Alta' },
                { value: 'media', label: 'Média' },
                { value: 'baixa', label: 'Baixa' },
              ]}
            />

            <div className="md:col-span-2 grid grid-cols-3 gap-3">
              {(
                [
                  ['gravity', 'Gravidade (1–5)'],
                  ['urgency', 'Urgência (1–5)'],
                  ['impact', 'Impacto (1–5)'],
                ] as const
              ).map(([field, label]) => (
                <SearchableSelect
                  key={field}
                  label={label}
                  clearable={false}
                  value={String(form[field])}
                  onChange={(v) => setForm({ ...form, [field]: Number(v) })}
                  options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}` }))}
                />
              ))}
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Descrição detalhada
              </label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Causa identificada
              </label>
              <input
                type="text"
                value={form.cause}
                onChange={(e) => setForm({ ...form, cause: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Evidências
              </label>
              <input
                type="text"
                value={form.evidences}
                onChange={(e) => setForm({ ...form, evidences: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <SearchableSelect
              label="Status"
              clearable={false}
              value={form.status}
              onChange={(v) => setForm({ ...form, status: v as Diagnostic['status'] })}
              options={[
                { value: 'aberto', label: 'Aberto' },
                { value: 'em_analise', label: 'Em análise' },
                { value: 'em_tratamento', label: 'Em tratamento' },
                { value: 'resolvido', label: 'Resolvido' },
              ]}
            />

            <div className="md:col-span-2">
              <SearchableSelect
                label="Indicador relacionado (opcional)"
                placeholder="Vincular indicador que originou este diagnóstico..."
                value={form.indicatorId ? String(form.indicatorId) : ''}
                onChange={(v) => setForm({ ...form, indicatorId: v ? Number(v) : null })}
                options={indicators.map((i) => ({
                  value: String(i.id),
                  label: i.name,
                  group: i.category,
                }))}
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Transform Diagnostic -> Strategic Objective Modal */}
      <Modal
        open={Boolean(transformDiag)}
        onClose={() => setTransformDiag(null)}
        title="Transformar diagnóstico em objetivo estratégico"
        subtitle="O vínculo permanente entre diagnóstico, objetivo BSC, indicador, meta e plano de ação será preservado."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setTransformDiag(null)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="transform-diag-form"
              className="px-5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold cursor-pointer"
            >
              Criar objetivo estratégico
            </button>
          </>
        }
      >
        <form id="transform-diag-form" onSubmit={handleConfirmTransform} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Nome do objetivo estratégico *
            </label>
            <input
              type="text"
              required
              value={objName}
              onChange={(e) => setObjName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <SearchableSelect
            label="Perspectiva do Balanced Scorecard"
            clearable={false}
            value={objPerspective}
            onChange={(v) => setObjPerspective(v as BscPerspectiveKey)}
            options={BSC_PERSPECTIVES.map((p) => ({ value: p.key, label: p.label }))}
          />
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Justificativa (reaproveitada do diagnóstico)
            </label>
            <textarea
              rows={2}
              value={objJustification}
              onChange={(e) => setObjJustification(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Vincular indicador (opcional)"
              placeholder="Selecionar indicador..."
              value={objIndicatorId}
              onChange={setObjIndicatorId}
              options={indicators.map((i) => ({ value: String(i.id), label: i.name, group: i.category }))}
            />
            <BrNumericInput
              label="Meta alvo inicial (opcional)"
              unit={indicators.find((i) => String(i.id) === objIndicatorId)?.unit || 'percent'}
              value={objGoalTarget}
              onConfirm={setObjGoalTarget}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Iniciativa / Plano de ação inicial (opcional)
            </label>
            <input
              type="text"
              value={objActionTitle}
              onChange={(e) => setObjActionTitle(e.target.value)}
              placeholder="Ex.: Revisar tabela de preços e negociar fornecedores"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
