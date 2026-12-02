import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Gauge,
  Globe,
  GripVertical,
  KeyRound,
  ListChecks,
  MessageSquareText,
  PauseCircle,
  Save,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  ActionPlan,
  ClientBlockType,
  ClientDashboardBlock,
  ClientDashboardConfig,
  ClientMonthlyNoteContent,
  ClientPortalPayload,
  Goal,
  Indicator,
} from '../../types';
import { apiFetch } from '../../services/api';
import { useToast } from '../ui/Toast';
import { SkeletonBlock } from '../ui/EmptyState';
import { MONTHS_PT_FULL } from '../../utils/brNumber';
import { formatPeriodKey } from '../../utils/goalTargetResolver';
import {
  buildSuggestedClientBlocks,
  getDefaultFriendlyIndicatorMeta,
  hasDraftDiffFromPublished,
  moveClientBlock,
  reorderClientBlocks,
} from '../../utils/clientPortalEngine';
import { ClientPortalView } from '../portal/ClientPortalView';
import { ClientAccessModal } from './ClientAccessModal';

interface ClientDashboardBuilderProps {
  companyId: number;
  companyName: string;
  year: number;
  month: number;
  indicators: Indicator[];
  goals: Goal[];
}

const BLOCK_CATALOG: {
  type: ClientBlockType;
  label: string;
  description: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    type: 'kpi_card',
    label: 'Cartão KPI',
    description: 'Indicador + valor do mês + comparação + semáforo',
    icon: Gauge,
  },
  {
    type: 'evolution_chart',
    label: 'Gráfico de evolução',
    description: 'Últimos 12 meses com linha de meta',
    icon: BarChart2,
  },
  {
    type: 'goals_vs_realized',
    label: 'Meta vs Realizado',
    description: 'Progresso de uma ou mais metas',
    icon: Target,
  },
  {
    type: 'action_plans',
    label: 'Planos de ação',
    description: 'Ação, responsável, prazo e status',
    icon: ListChecks,
  },
  {
    type: 'consultant_note',
    label: 'Recado do consultor',
    description: 'O que aconteceu, por quê e o que fazer',
    icon: MessageSquareText,
  },
];

const BLOCK_LABEL_BY_TYPE: Record<ClientBlockType, string> = {
  kpi_card: 'Cartão KPI',
  evolution_chart: 'Gráfico de evolução (12M)',
  goals_vs_realized: 'Meta vs Realizado',
  action_plans: 'Planos de ação',
  consultant_note: 'Recado do consultor',
};

export const ClientDashboardBuilder: React.FC<ClientDashboardBuilderProps> = ({
  companyId,
  companyName,
  year,
  month,
  indicators,
  goals,
}) => {
  const { notify } = useToast();
  const [config, setConfig] = useState<ClientDashboardConfig | null>(null);
  const [draftBlocks, setDraftBlocks] = useState<ClientDashboardBlock[]>([]);
  const [actions, setActions] = useState<ActionPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [accessModalOpen, setAccessModalOpen] = useState(false);

  // Faithful Client Preview overlay
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPayload, setPreviewPayload] = useState<ClientPortalPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewYear, setPreviewYear] = useState(year);
  const [previewMonth, setPreviewMonth] = useState(month);

  const periodKey = formatPeriodKey(year, month);

  const loadBuilderData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, acts] = await Promise.all([
        apiFetch<ClientDashboardConfig>(`/api/companies/${companyId}/client-dashboard`),
        apiFetch<ActionPlan[]>(`/api/companies/${companyId}/action-plans`),
      ]);
      setConfig(cfg);
      setDraftBlocks(cfg.draftBlocks || []);
      setActions(acts || []);
      if (cfg.draftBlocks?.length && !expandedId) {
        setExpandedId(cfg.draftBlocks[0].id);
      }
    } catch {
      notify('Erro ao carregar configuração do Dashboard do Cliente.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, notify]);

  useEffect(() => {
    void loadBuilderData();
  }, [loadBuilderData]);

  useEffect(() => {
    setPreviewYear(year);
    setPreviewMonth(month);
  }, [year, month]);

  const indicatorById = useMemo(
    () => new Map(indicators.map((i) => [i.id, i])),
    [indicators]
  );

  const hasUnsavedDraftChanges = useMemo(() => {
    if (!config) return false;
    return JSON.stringify(draftBlocks) !== JSON.stringify(config.draftBlocks);
  }, [draftBlocks, config]);

  const hasUnpublishedChanges = useMemo(() => {
    if (!config) return false;
    return hasDraftDiffFromPublished(draftBlocks, config.publishedBlocks, config.status);
  }, [draftBlocks, config]);

  const addBlock = (type: ClientBlockType) => {
    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextOrder = draftBlocks.length;
    let block: ClientDashboardBlock;

    if (type === 'kpi_card' || type === 'evolution_chart') {
      const firstInd = indicators[0] || null;
      const meta = firstInd
        ? getDefaultFriendlyIndicatorMeta(firstInd)
        : { friendlyName: '', shortExplanation: '' };
      block = {
        id,
        type,
        order: nextOrder,
        indicatorId: firstInd?.id ?? null,
        friendlyName:
          type === 'evolution_chart' && meta.friendlyName
            ? `Evolução: ${meta.friendlyName}`
            : meta.friendlyName,
        shortExplanation: meta.shortExplanation,
      };
    } else if (type === 'goals_vs_realized') {
      block = {
        id,
        type,
        order: nextOrder,
        friendlyName: 'Metas vs Realizado',
        goalIds: goals.slice(0, 3).map((g) => g.id),
      };
    } else if (type === 'action_plans') {
      block = {
        id,
        type,
        order: nextOrder,
        friendlyName: 'Planos de ação combinados',
        actionPlanIds: actions.filter((a) => a.status !== 'done').slice(0, 5).map((a) => a.id),
      };
    } else {
      block = {
        id,
        type: 'consultant_note',
        order: nextOrder,
        friendlyName: 'Recado do consultor',
        monthlyNotes: {
          [periodKey]: {
            title: `Resumo de ${MONTHS_PT_FULL[month - 1]}`,
            happened: '',
            why: '',
            nextStep: '',
          },
        },
      };
    }

    setDraftBlocks((prev) => [...prev, block]);
    setExpandedId(id);
  };

  const applySuggestedTemplate = () => {
    const suggested = buildSuggestedClientBlocks(indicators, goals, actions, year, month);
    setDraftBlocks(suggested);
    setExpandedId(suggested[0]?.id ?? null);
    notify('Sugestão inicial criada no rascunho. Ajuste os textos e clique em Publicar.', 'success');
  };

  const updateBlock = (
    blockId: string,
    updater: (prev: ClientDashboardBlock) => ClientDashboardBlock
  ) => {
    setDraftBlocks((prev) => prev.map((b) => (b.id === blockId ? updater(b) : b)));
  };

  const removeBlock = (blockId: string) => {
    setDraftBlocks((prev) =>
      prev.filter((b) => b.id !== blockId).map((b, idx) => ({ ...b, order: idx }))
    );
    if (expandedId === blockId) setExpandedId(null);
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    setSaving(true);
    try {
      const updated = await apiFetch<ClientDashboardConfig>(
        `/api/companies/${companyId}/client-dashboard`,
        {
          method: 'PUT',
          body: JSON.stringify({ blocks: draftBlocks }),
        }
      );
      setConfig(updated);
      setDraftBlocks(updated.draftBlocks);
      notify('Rascunho salvo com sucesso.', 'success');
      return true;
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar rascunho.', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (draftBlocks.length === 0) {
      notify('Adicione pelo menos um bloco antes de publicar para o cliente.', 'error');
      return;
    }
    setPublishing(true);
    try {
      const updated = await apiFetch<ClientDashboardConfig>(
        `/api/companies/${companyId}/client-dashboard/publish`,
        {
          method: 'POST',
          body: JSON.stringify({ blocks: draftBlocks }),
        }
      );
      setConfig(updated);
      setDraftBlocks(updated.draftBlocks);
      notify('Dashboard publicado! O cliente já vê esta versão no Portal.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao publicar dashboard.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    setPublishing(true);
    try {
      const updated = await apiFetch<ClientDashboardConfig>(
        `/api/companies/${companyId}/client-dashboard/unpublish`,
        { method: 'POST' }
      );
      setConfig(updated);
      notify('Publicação pausada. O dashboard voltou para rascunho.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao pausar publicação.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const loadPreview = async (targetYear: number, targetMonth: number) => {
    setPreviewLoading(true);
    try {
      const payload = await apiFetch<ClientPortalPayload>(
        `/api/companies/${companyId}/client-dashboard/preview?year=${targetYear}&month=${targetMonth}&source=draft`
      );
      setPreviewPayload(payload);
    } catch {
      notify('Não foi possível abrir a pré-visualização do cliente.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleOpenPreview = async () => {
    // Auto-save draft silently before preview so preview matches current unsaved edits
    if (hasUnsavedDraftChanges) {
      const ok = await handleSaveDraft();
      if (!ok) return;
    }
    setPreviewOpen(true);
    void loadPreview(previewYear, previewMonth);
  };

  const getNoteForPeriod = (block: ClientDashboardBlock): ClientMonthlyNoteContent => {
    const map = block.monthlyNotes || {};
    return (
      map[periodKey] || {
        title: block.friendlyName || `Resumo de ${MONTHS_PT_FULL[month - 1]}`,
        happened: '',
        why: '',
        nextStep: '',
      }
    );
  };

  const updateNoteField = (
    blockId: string,
    field: keyof ClientMonthlyNoteContent,
    value: string
  ) => {
    updateBlock(blockId, (prev) => {
      const currentMap = prev.monthlyNotes || {};
      const currentNote = currentMap[periodKey] || {
        title: prev.friendlyName || `Resumo de ${MONTHS_PT_FULL[month - 1]}`,
        happened: '',
        why: '',
        nextStep: '',
      };
      return {
        ...prev,
        monthlyNotes: {
          ...currentMap,
          [periodKey]: {
            ...currentNote,
            [field]: value,
          },
        },
      };
    });
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-20" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  return (
    <div data-testid="client-dashboard-builder" className="space-y-5">
      {/* Top Status & Publish Toolbar */}
      <div className="rounded-xl bg-white dark:bg-[#0D0D12] border border-slate-200 dark:border-white/[0.08] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Montador do Dashboard do Cliente
            </h2>
            <span className="text-slate-400" aria-hidden="true">·</span>
            {config?.status === 'published' ? (
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Publicado</span>
              </span>
            ) : (
              <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                Rascunho (não visível para o cliente)
              </span>
            )}
            {hasUnpublishedChanges && config?.status === 'published' && (
              <>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="text-xs text-amber-600 dark:text-amber-400">
                  Há alterações pendentes de publicação
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Escolha os blocos, traduza os indicadores para linguagem simples, arraste para ordenar e
            publique para o Portal do Cliente ({companyName}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="open-client-access-btn"
            onClick={() => setAccessModalOpen(true)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.07] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#E5C158]" />
            <span>Acessos do cliente</span>
          </button>

          <button
            type="button"
            data-testid="preview-as-client-btn"
            onClick={() => void handleOpenPreview()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.07] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Visualizar como cliente</span>
          </button>

          <button
            type="button"
            data-testid="save-client-draft-btn"
            disabled={saving}
            onClick={() => void handleSaveDraft()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.07] disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Salvando...' : 'Salvar rascunho'}</span>
          </button>

          {config?.status === 'published' && (
            <button
              type="button"
              disabled={publishing}
              onClick={() => void handleUnpublish()}
              title="Pausar exibição no Portal do Cliente"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-500 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              <span>Pausar</span>
            </button>
          )}

          <button
            type="button"
            data-testid="publish-client-dashboard-btn"
            disabled={publishing || draftBlocks.length === 0}
            onClick={() => void handlePublish()}
            className="h-9 px-4 rounded-lg btn-gold-primary disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{publishing ? 'Publicando...' : 'Publicar para o cliente'}</span>
          </button>
        </div>
      </div>

      {/* Add Block Palette */}
      <div className="rounded-xl bg-white dark:bg-[#0D0D12] border border-slate-200 dark:border-white/[0.08] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Adicionar bloco ao painel do cliente
          </span>
          {draftBlocks.length === 0 && (
            <button
              type="button"
              data-testid="generate-suggested-client-dashboard"
              onClick={applySuggestedTemplate}
              className="text-xs font-semibold text-[#B6881D] dark:text-[#E5C158] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Gerar sugestão inicial automaticamente</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {BLOCK_CATALOG.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.type}
                type="button"
                data-testid={`add-block-${item.type}`}
                onClick={() => addBlock(item.type)}
                className="text-left p-3 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] hover:border-[#D4AF37]/60 hover:bg-slate-100/70 dark:hover:bg-white/[0.05] transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <Icon className="w-4 h-4 text-[#B6881D] dark:text-[#E5C158] shrink-0" />
                  <span>+ {item.label}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                  {item.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ordered Draggable Blocks List */}
      {draftBlocks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.12] bg-white/60 dark:bg-[#0D0D12]/60 p-10 text-center">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Monte o dashboard sob medida para {companyName}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 max-w-lg mx-auto">
            Clique em qualquer bloco acima ou gere uma sugestão inicial pronta com nomes amigáveis
            e explicações para o empresário. Nada aparece para o cliente até você clicar em{' '}
            <strong>Publicar para o cliente</strong>.
          </p>
          <button
            type="button"
            onClick={applySuggestedTemplate}
            className="mt-5 h-9 px-4 rounded-lg btn-gold-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Gerar sugestão inicial</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {draftBlocks.map((block, index) => {
            const isExpanded = expandedId === block.id;
            const linkedInd = block.indicatorId ? indicatorById.get(block.indicatorId) : null;
            const summaryTitle =
              block.friendlyName?.trim() ||
              linkedInd?.name ||
              BLOCK_LABEL_BY_TYPE[block.type];

            return (
              <div
                key={block.id}
                draggable
                onDragStart={() => setDragBlockId(block.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragBlockId && dragBlockId !== block.id) {
                    setDraftBlocks((prev) => reorderClientBlocks(prev, dragBlockId, block.id));
                  }
                  setDragBlockId(null);
                }}
                onDragEnd={() => setDragBlockId(null)}
                className={`rounded-xl bg-white dark:bg-[#0D0D12] border transition-colors ${
                  dragBlockId === block.id
                    ? 'border-[#E5C158] opacity-70'
                    : 'border-slate-200 dark:border-white/[0.08]'
                }`}
              >
                {/* Block Header Row */}
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      title="Arraste para reordenar"
                      className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-grab active:cursor-grabbing shrink-0"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : block.id)}
                      className="text-left min-w-0 cursor-pointer"
                    >
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {index + 1}. {summaryTitle}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                        <span>{BLOCK_LABEL_BY_TYPE[block.type]}</span>
                        {linkedInd && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Indicador: {linkedInd.name}</span>
                          </>
                        )}
                        {block.type === 'goals_vs_realized' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{block.goalIds?.length || 0} meta(s) selecionada(s)</span>
                          </>
                        )}
                        {block.type === 'action_plans' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{block.actionPlanIds?.length || 0} ação(ões) visível(is)</span>
                          </>
                        )}
                        {block.type === 'consultant_note' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Competência: {MONTHS_PT_FULL[month - 1]}/{year}</span>
                          </>
                        )}
                      </div>
                    </button>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => setDraftBlocks((prev) => moveClientBlock(prev, block.id, 'up'))}
                      aria-label="Mover bloco para cima"
                      className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === draftBlocks.length - 1}
                      onClick={() =>
                        setDraftBlocks((prev) => moveClientBlock(prev, block.id, 'down'))
                      }
                      aria-label="Mover bloco para baixo"
                      className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : block.id)}
                      aria-label={isExpanded ? 'Recolher configuração' : 'Editar bloco'}
                      className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeBlock(block.id)}
                      aria-label="Remover bloco"
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Block Expanded Configuration */}
                {isExpanded && (
                  <div className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-3.5">
                    {(block.type === 'kpi_card' || block.type === 'evolution_chart') && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Indicador do sistema
                          </label>
                          <select
                            value={block.indicatorId ?? ''}
                            onChange={(e) => {
                              const nextId = e.target.value ? Number(e.target.value) : null;
                              const nextInd = nextId ? indicatorById.get(nextId) : undefined;
                              const meta = nextInd ? getDefaultFriendlyIndicatorMeta(nextInd) : null;
                              updateBlock(block.id, (prev) => ({
                                ...prev,
                                indicatorId: nextId,
                                friendlyName: meta
                                  ? prev.type === 'evolution_chart'
                                    ? `Evolução: ${meta.friendlyName}`
                                    : meta.friendlyName
                                  : prev.friendlyName,
                                shortExplanation: meta?.shortExplanation ?? prev.shortExplanation,
                              }));
                            }}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          >
                            <option value="">Selecione um indicador...</option>
                            {indicators.map((ind) => (
                              <option key={ind.id} value={ind.id}>
                                {ind.name} ({ind.code})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Nome amigável exibido ao cliente
                          </label>
                          <input
                            type="text"
                            value={block.friendlyName || ''}
                            onChange={(e) =>
                              updateBlock(block.id, (prev) => ({
                                ...prev,
                                friendlyName: e.target.value,
                              }))
                            }
                            placeholder='Ex.: "Quanto sobrou no mês"'
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Explicação curta (aparece como dica `?` no Portal do Cliente)
                          </label>
                          <input
                            type="text"
                            value={block.shortExplanation || ''}
                            onChange={(e) =>
                              updateBlock(block.id, (prev) => ({
                                ...prev,
                                shortExplanation: e.target.value,
                              }))
                            }
                            placeholder='Ex.: "O que fica na empresa depois de pagar todas as contas e impostos."'
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>
                    )}

                    {block.type === 'goals_vs_realized' && (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Título do bloco
                          </label>
                          <input
                            type="text"
                            value={block.friendlyName || ''}
                            onChange={(e) =>
                              updateBlock(block.id, (prev) => ({
                                ...prev,
                                friendlyName: e.target.value,
                              }))
                            }
                            placeholder="Ex.: Acompanhamento de Metas"
                            className="w-full max-w-md h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        </div>

                        <div>
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                            Escolha quais metas o cliente verá
                          </div>
                          {goals.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Nenhuma meta cadastrada para esta empresa ainda.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {goals.map((g) => {
                                const checked = (block.goalIds || []).includes(g.id);
                                return (
                                  <label
                                    key={g.id}
                                    className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.03] text-xs cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        const isOn = e.target.checked;
                                        updateBlock(block.id, (prev) => {
                                          const current = prev.goalIds || [];
                                          const next = isOn
                                            ? Array.from(new Set([...current, g.id]))
                                            : current.filter((id) => id !== g.id);
                                          return { ...prev, goalIds: next };
                                        });
                                      }}
                                      className="rounded border-slate-300"
                                    />
                                    <span className="text-slate-800 dark:text-slate-200 truncate">
                                      {g.name}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {block.type === 'action_plans' && (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Título do bloco
                          </label>
                          <input
                            type="text"
                            value={block.friendlyName || ''}
                            onChange={(e) =>
                              updateBlock(block.id, (prev) => ({
                                ...prev,
                                friendlyName: e.target.value,
                              }))
                            }
                            placeholder="Ex.: Próximas ações combinadas"
                            className="w-full max-w-md h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        </div>

                        <div>
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                            Escolha quais planos de ação (5W2H) serão exibidos ao cliente
                          </div>
                          {actions.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Nenhum plano de ação cadastrado para esta empresa.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                              {actions.map((a) => {
                                const checked = (block.actionPlanIds || []).includes(a.id);
                                return (
                                  <label
                                    key={a.id}
                                    className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.03] text-xs cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        const isOn = e.target.checked;
                                        updateBlock(block.id, (prev) => {
                                          const current = prev.actionPlanIds || [];
                                          const next = isOn
                                            ? Array.from(new Set([...current, a.id]))
                                            : current.filter((id) => id !== a.id);
                                          return { ...prev, actionPlanIds: next };
                                        });
                                      }}
                                      className="rounded border-slate-300 mt-0.5"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                        {a.title}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                        {a.who || 'Sem responsável'} · {a.dueDate || 'Sem prazo'}
                                      </div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {block.type === 'consultant_note' && (() => {
                      const note = getNoteForPeriod(block);
                      return (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Recado para {MONTHS_PT_FULL[month - 1]} de {year}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Para escrever o recado de outro mês, altere o período no topo da tela.
                            </span>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                              Título do recado
                            </label>
                            <input
                              type="text"
                              value={note.title || ''}
                              onChange={(e) => updateNoteField(block.id, 'title', e.target.value)}
                              placeholder="Ex.: Resumo executivo de Novembro"
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                            />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                                O que aconteceu
                              </label>
                              <textarea
                                rows={3}
                                value={note.happened}
                                onChange={(e) =>
                                  updateNoteField(block.id, 'happened', e.target.value)
                                }
                                placeholder="Resuma os principais resultados do mês em linguagem direta..."
                                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-y"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                                Por quê
                              </label>
                              <textarea
                                rows={3}
                                value={note.why}
                                onChange={(e) => updateNoteField(block.id, 'why', e.target.value)}
                                placeholder="Explique as principais causas que puxaram o resultado..."
                                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-y"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                                O que fazer agora
                              </label>
                              <textarea
                                rows={3}
                                value={note.nextStep}
                                onChange={(e) =>
                                  updateNoteField(block.id, 'nextStep', e.target.value)
                                }
                                placeholder="Liste o foco prático do próximo mês..."
                                className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-y"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Client Access Modal */}
      <ClientAccessModal
        open={accessModalOpen}
        companyId={companyId}
        companyName={companyName}
        onClose={() => setAccessModalOpen(false)}
      />

      {/* Fullscreen Faithful Client Preview Overlay */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pré-visualização do Portal do Cliente"
          className="fixed inset-0 z-50 overflow-y-auto bg-[#F6F8FB]"
        >
          {previewPayload ? (
            <ClientPortalView
              payload={previewPayload}
              loading={previewLoading}
              onChangePeriod={(nextY, nextM) => {
                setPreviewYear(nextY);
                setPreviewMonth(nextM);
                void loadPreview(nextY, nextM);
              }}
              onExitPreview={() => setPreviewOpen(false)}
            />
          ) : (
            <div className="min-h-screen flex items-center justify-center text-sm text-slate-600">
              Carregando pré-visualização do cliente...
            </div>
          )}
        </div>
      )}
    </div>
  );
};
