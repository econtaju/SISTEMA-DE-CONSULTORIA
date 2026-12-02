import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  Clock,
  Headphones,
  Plus,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  CommercialDeal,
  DealStage,
  GamificationOverviewPayload,
  NavModule,
  SupportTicket,
  TicketPriority,
  TicketStatus,
} from '../types';
import { apiFetch } from '../services/api';
import { useToast } from '../components/ui/Toast';
import { formatCompactBR, formatCurrencyBR, formatPercentBR } from '../utils/brNumber';

interface OperationsHubModuleProps {
  companyId: number;
  refreshTick: number;
  onDataChanged: () => void;
  onNavigate: (mod: NavModule) => void;
}

type OpsTab = 'comercial' | 'atendimento';

const PIPELINE_STAGES: { key: DealStage; label: string; accent: string }[] = [
  { key: 'prospeccao', label: 'Prospecção', accent: 'text-slate-500 dark:text-slate-400' },
  { key: 'qualificacao', label: 'Qualificação', accent: 'text-sky-700 dark:text-sky-400' },
  { key: 'proposta', label: 'Proposta', accent: 'text-[#8F6710] dark:text-[#E5C158]' },
  { key: 'negociacao', label: 'Negociação', accent: 'text-amber-600 dark:text-amber-400' },
  { key: 'ganho', label: 'Fechado (Ganho)', accent: 'text-emerald-600 dark:text-emerald-400' },
];

const PRIORITY_META: Record<TicketPriority, { label: string; cls: string }> = {
  critica: { label: 'Crítica', cls: 'text-rose-600 dark:text-rose-400 font-semibold' },
  alta: { label: 'Alta', cls: 'text-amber-600 dark:text-[#E5C158] font-semibold' },
  media: { label: 'Média', cls: 'text-sky-700 dark:text-sky-400 font-medium' },
  normal: { label: 'Normal', cls: 'text-slate-500 dark:text-slate-400' },
};

const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  aberto: 'Aberto',
  em_atendimento: 'Em atendimento',
  aguardando_cliente: 'Aguardando cliente',
  resolvido: 'Resolvido',
};

export const OperationsHubModule: React.FC<OperationsHubModuleProps> = ({
  companyId,
  refreshTick,
  onDataChanged,
  onNavigate,
}) => {
  const { notify } = useToast();
  const [data, setData] = useState<GamificationOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<OpsTab>('comercial');
  const [ticketFilter, setTicketFilter] = useState<'todos' | 'abertos' | 'resolvidos'>('todos');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // New Deal modal
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [dealTitle, setDealTitle] = useState('');
  const [dealClient, setDealClient] = useState('');
  const [dealValue, setDealValue] = useState('32000');
  const [dealStage, setDealStage] = useState<DealStage>('prospeccao');
  const [dealOwnerId, setDealOwnerId] = useState('');
  const [dealNextAction, setDealNextAction] = useState('');
  const [savingDeal, setSavingDeal] = useState(false);

  // New Ticket modal
  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [tkClient, setTkClient] = useState('');
  const [tkSubject, setTkSubject] = useState('');
  const [tkCategory, setTkCategory] = useState('Operação');
  const [tkPriority, setTkPriority] = useState<TicketPriority>('alta');
  const [tkOwnerId, setTkOwnerId] = useState('');
  const [tkSla, setTkSla] = useState('30');
  const [savingTicket, setSavingTicket] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<GamificationOverviewPayload>(
        `/api/companies/${companyId}/gamification/overview`
      );
      setData(res);
      setDealOwnerId((prev) => prev || String(res.members[0]?.id ?? ''));
      setTkOwnerId((prev) => prev || String(res.members[2]?.id ?? res.members[0]?.id ?? ''));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar operação.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshTick]);

  const dealsByStage = useMemo(() => {
    const map = new Map<DealStage, CommercialDeal[]>();
    for (const s of PIPELINE_STAGES) map.set(s.key, []);
    for (const d of data?.deals || []) {
      const list = map.get(d.stage);
      if (list) list.push(d);
    }
    return map;
  }, [data]);

  const filteredTickets = useMemo(() => {
    const list = data?.tickets || [];
    if (ticketFilter === 'abertos') return list.filter((t) => t.status !== 'resolvido');
    if (ticketFilter === 'resolvidos') return list.filter((t) => t.status === 'resolvido');
    return list;
  }, [data, ticketFilter]);

  const handleDealUpdate = async (
    deal: CommercialDeal,
    payload: { advance?: boolean; stage?: DealStage }
  ) => {
    setBusyKey(`deal-${deal.id}`);
    try {
      const res = await apiFetch<{ xpAwarded: number; overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/operations/deals/${deal.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      setData(res.overview);
      onDataChanged();
      if (payload.stage === 'ganho' || (payload.advance && deal.stage === 'negociacao')) {
        notify(
          `Negócio ganho (${formatCurrencyBR(deal.value)})! +${res.xpAwarded} XP creditados e desafios atualizados.`,
          'success'
        );
      } else if (res.xpAwarded > 0) {
        notify(`Oportunidade avançou no funil (+${res.xpAwarded} XP).`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar oportunidade.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericValue = Number(dealValue);
    if (!dealTitle.trim() || !dealClient.trim() || !Number.isFinite(numericValue) || numericValue <= 0) {
      notify('Preencha título, cliente e valor válido.', 'error');
      return;
    }
    setSavingDeal(true);
    try {
      const res = await apiFetch<{ overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/operations/deals`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: dealTitle.trim(),
            clientName: dealClient.trim(),
            value: numericValue,
            stage: dealStage,
            ownerMemberId: dealOwnerId ? Number(dealOwnerId) : null,
            nextAction: dealNextAction.trim() || 'Reunião de diagnóstico comercial',
          }),
        }
      );
      setData(res.overview);
      setDealModalOpen(false);
      setDealTitle('');
      setDealClient('');
      setDealNextAction('');
      onDataChanged();
      notify('Oportunidade adicionada ao pipeline comercial.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar oportunidade.', 'error');
    } finally {
      setSavingDeal(false);
    }
  };

  const handleTicketUpdate = async (
    ticket: SupportTicket,
    status: TicketStatus,
    csatScore?: number
  ) => {
    setBusyKey(`tk-${ticket.id}`);
    try {
      const res = await apiFetch<{ xpAwarded: number; overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/operations/tickets/${ticket.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status, csatScore }),
        }
      );
      setData(res.overview);
      onDataChanged();
      if (status === 'resolvido') {
        notify(
          `Chamado ${ticket.protocol} resolvido! +${res.xpAwarded} XP creditados e SLA atualizado.`,
          'success'
        );
      } else {
        notify(`Chamado ${ticket.protocol} movido para "${TICKET_STATUS_LABEL[status]}".`, 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar chamado.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tkClient.trim() || !tkSubject.trim()) {
      notify('Informe cliente e assunto do chamado.', 'error');
      return;
    }
    setSavingTicket(true);
    try {
      const res = await apiFetch<{ overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/operations/tickets`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientName: tkClient.trim(),
            subject: tkSubject.trim(),
            category: tkCategory.trim() || 'Operação',
            priority: tkPriority,
            ownerMemberId: tkOwnerId ? Number(tkOwnerId) : null,
            slaTargetMinutes: Math.max(5, Number(tkSla) || 30),
          }),
        }
      );
      setData(res.overview);
      setTicketModalOpen(false);
      setTkClient('');
      setTkSubject('');
      onDataChanged();
      notify('Chamado registrado na fila de atendimento.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao registrar chamado.', 'error');
    } finally {
      setSavingTicket(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
        <div className="h-96 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  if (!data) return null;
  const ops = data.operationsSummary;

  return (
    <div className="space-y-5" data-testid="operations-hub">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Comercial & Atendimento
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Fluxos diários conectados em tempo real à pontuação XP, desafios táticos e metas da empresa
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('gamification')}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] hover:border-[#D4AF37]/50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Award className="w-3.5 h-3.5 text-[#C59B27] dark:text-[#E5C158]" />
            <span>Central de Performance</span>
          </button>

          {activeTab === 'comercial' ? (
            <button
              type="button"
              onClick={() => setDealModalOpen(true)}
              data-testid="new-deal-btn"
              className="btn-gold-primary h-9 px-3.5 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova oportunidade</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTicketModalOpen(true)}
              data-testid="new-ticket-btn"
              className="btn-gold-primary h-9 px-3.5 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo chamado</span>
            </button>
          )}
        </div>
      </div>

      {/* Top 4 Oversized Operational KPIs */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="surface-kpi-gold rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>Pipeline Ativo</span>
            <Briefcase className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[28px] font-bold tracking-tight text-slate-900 dark:text-[#F5E09B] whitespace-nowrap">
            {formatCurrencyBR(ops.activePipelineValue)}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Ponderado: {formatCompactBR(ops.weightedPipelineValue, 'currency')} · {ops.activeDealsCount} negócio(s)
          </div>
        </div>

        <div className="surface-executive rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>Receita Fechada</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div
            data-testid="ops-won-revenue"
            className="mt-2 font-mono tabular-nums text-2xl xl:text-[28px] font-bold tracking-tight text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
          >
            {formatCurrencyBR(ops.wonRevenue)}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {ops.wonCount} ganho(s) · Ticket {formatCompactBR(ops.avgTicketWon, 'currency')}
          </div>
        </div>

        <div className="hud-panel rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>SLA de Atendimento</span>
            <ShieldCheck className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[28px] font-bold tracking-tight text-sky-700 dark:text-sky-400">
            {formatPercentBR(ops.slaCompliancePct, 0)}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            1ª resposta média: {ops.avgFirstResponseMinutes} min
          </div>
        </div>

        <div className="surface-executive rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>Satisfação (CSAT)</span>
            <Headphones className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            {ops.avgCsat > 0 ? `${ops.avgCsat.toFixed(1)} / 5,0` : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {ops.openTicketsCount} aberto(s) · {ops.resolvedTicketsCount} resolvido(s)
          </div>
        </div>
      </div>

      {/* Segmented Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => setActiveTab('comercial')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'comercial'
                ? 'btn-gold-primary'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Fluxo Comercial (Pipeline)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('atendimento')}
            data-testid="tab-atendimento-btn"
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'atendimento'
                ? 'btn-gold-primary'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Central de Atendimento (SLA)
          </button>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#8F6710] dark:hover:text-[#E5C158] inline-flex items-center gap-1 cursor-pointer"
        >
          <span>Ver reflexo no Dashboard empresarial</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* FLOW A: COMMERCIAL PIPELINE */}
      {activeTab === 'comercial' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5 items-start">
          {PIPELINE_STAGES.map((stage) => {
            const list = dealsByStage.get(stage.key) || [];
            const colTotal = list.reduce((acc, d) => acc + d.value, 0);
            return (
              <section
                key={stage.key}
                className="surface-executive rounded-xl overflow-hidden flex flex-col"
              >
                <div className="px-3.5 py-3 table-gradient-head flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className={`font-display text-xs font-bold truncate ${stage.accent}`}>
                      {stage.label}
                    </h2>
                    <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      {formatCompactBR(colTotal, 'currency')} · {list.length}
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {list.length === 0 ? (
                    <div className="p-4 text-[11px] text-slate-400 dark:text-slate-500 text-center">
                      Nenhuma oportunidade nesta etapa.
                    </div>
                  ) : (
                    list.map((deal) => {
                      const isBusy = busyKey === `deal-${deal.id}`;
                      const isWon = deal.stage === 'ganho';
                      return (
                        <div key={deal.id} className="p-3.5 space-y-2 hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors">
                          <div>
                            <div className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                              {deal.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {deal.clientName}
                            </div>
                          </div>

                          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                            <span className="text-sm font-bold text-slate-900 dark:text-[#F5E09B]">
                              {formatCurrencyBR(deal.value)}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {deal.probability}%
                            </span>
                          </div>

                          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {deal.ownerName}
                            </span>
                            {deal.nextAction ? ` · ${deal.nextAction}` : ''}
                          </div>

                          {!isWon ? (
                            <div className="pt-1 flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDealUpdate(deal, { advance: true })}
                                data-testid={`advance-deal-${deal.id}`}
                                className="flex-1 h-7 px-2 rounded-md border border-slate-200 dark:border-white/[0.1] hover:border-sky-400/50 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                Avançar →
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDealUpdate(deal, { stage: 'ganho' })}
                                data-testid={`win-deal-${deal.id}`}
                                className="h-7 px-2.5 rounded-md bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                Ganho
                              </button>
                            </div>
                          ) : (
                            <div className="pt-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Receita contabilizada</span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* FLOW B: SUPPORT QUEUE & SLA */}
      {activeTab === 'atendimento' && (
        <section className="table-gradient-shell">
          <div className="px-5 py-3.5 table-gradient-head flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Fila de Atendimento & Controle de SLA ({filteredTickets.length})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Resoluções dentro do SLA pontuam automaticamente para a equipe de Atendimento & CS
              </p>
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'abertos', label: 'Em aberto' },
                  { id: 'resolvidos', label: 'Resolvidos' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTicketFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    ticketFilter === f.id
                      ? 'bg-[#D4AF37]/20 text-[#75530B] dark:text-[#F0D078] font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/[0.07] text-left text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Protocolo & Cliente</th>
                  <th className="py-2.5 px-3 font-semibold">Prioridade</th>
                  <th className="py-2.5 px-3 font-semibold">Especialista</th>
                  <th className="py-2.5 px-3 font-semibold text-right">SLA / 1ª Resp.</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {filteredTickets.map((tk) => {
                  const isBusy = busyKey === `tk-${tk.id}`;
                  const prio = PRIORITY_META[tk.priority];
                  const resolved = tk.status === 'resolvido';
                  return (
                    <tr key={tk.id} className="table-gradient-row">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#8F6710] dark:text-[#E5C158]">
                            {tk.protocol}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {tk.clientName}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {tk.subject} · {tk.category}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={prio.cls}>{prio.label}</span>
                      </td>

                      <td className="py-3 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {tk.ownerName}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className={tk.withinSla ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                          {tk.firstResponseMinutes} / {tk.slaTargetMinutes} min
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {tk.withinSla ? 'Dentro do SLA' : 'Acima do SLA'}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {resolved ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              Resolvido{tk.csatScore ? ` · CSAT ${tk.csatScore.toFixed(1)}` : ''}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 font-medium">
                            {tk.priority === 'critica' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            <span>{TICKET_STATUS_LABEL[tk.status]}</span>
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {!resolved ? (
                          <div className="inline-flex items-center gap-1.5">
                            {tk.status === 'aberto' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleTicketUpdate(tk, 'em_atendimento')}
                                className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-white/[0.1] hover:border-sky-400/50 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                              >
                                Assumir
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleTicketUpdate(tk, 'resolvido', 5.0)}
                              data-testid={`resolve-ticket-${tk.id}`}
                              className="h-7 px-3 rounded-md btn-gold-primary text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              Resolver (+80 XP)
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Encerrado</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Modal: Nova Oportunidade */}
      {dealModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDealModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-[#0E0E14] border border-slate-200 dark:border-[#D4AF37]/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 table-gradient-head flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Nova Oportunidade Comercial
              </h2>
              <button
                type="button"
                onClick={() => setDealModalOpen(false)}
                aria-label="Fechar modal"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateDeal} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Título da proposta
                </label>
                <input
                  type="text"
                  required
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  placeholder="Ex.: Contrato Anual de Abastecimento"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cliente
                </label>
                <input
                  type="text"
                  required
                  value={dealClient}
                  onChange={(e) => setDealClient(e.target.value)}
                  placeholder="Ex.: Grupo Atlântico"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Valor estimado (R$)
                  </label>
                  <input
                    type="number"
                    min="100"
                    required
                    value={dealValue}
                    onChange={(e) => setDealValue(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Etapa inicial
                  </label>
                  <select
                    value={dealStage}
                    onChange={(e) => setDealStage(e.target.value as DealStage)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  >
                    <option value="prospeccao">Prospecção</option>
                    <option value="qualificacao">Qualificação</option>
                    <option value="proposta">Proposta</option>
                    <option value="negociacao">Negociação</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Responsável
                </label>
                <select
                  value={dealOwnerId}
                  onChange={(e) => setDealOwnerId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                >
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.squadName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Próxima ação
                </label>
                <input
                  type="text"
                  value={dealNextAction}
                  onChange={(e) => setDealNextAction(e.target.value)}
                  placeholder="Ex.: Enviar proposta comercial revisada"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDealModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingDeal}
                  className="btn-gold-primary h-9 px-4 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingDeal ? 'Salvando...' : 'Criar oportunidade'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Novo Chamado */}
      {ticketModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTicketModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-[#0E0E14] border border-slate-200 dark:border-[#D4AF37]/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 table-gradient-head flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Abrir Novo Chamado de Atendimento
              </h2>
              <button
                type="button"
                onClick={() => setTicketModalOpen(false)}
                aria-label="Fechar modal"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTicket} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cliente
                </label>
                <input
                  type="text"
                  required
                  value={tkClient}
                  onChange={(e) => setTkClient(e.target.value)}
                  placeholder="Ex.: Grupo Meridiano Logística"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assunto
                </label>
                <input
                  type="text"
                  required
                  value={tkSubject}
                  onChange={(e) => setTkSubject(e.target.value)}
                  placeholder="Descreva objetivamente a solicitação"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Prioridade
                  </label>
                  <select
                    value={tkPriority}
                    onChange={(e) => setTkPriority(e.target.value as TicketPriority)}
                    className="w-full h-10 px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  >
                    <option value="critica">Crítica</option>
                    <option value="alta">Alta</option>
                    <option value="media">Média</option>
                    <option value="normal">Normal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Categoria
                  </label>
                  <input
                    type="text"
                    value={tkCategory}
                    onChange={(e) => setTkCategory(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    SLA (min)
                  </label>
                  <input
                    type="number"
                    min="5"
                    value={tkSla}
                    onChange={(e) => setTkSla(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Especialista responsável
                </label>
                <select
                  value={tkOwnerId}
                  onChange={(e) => setTkOwnerId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                >
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.squadName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTicketModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingTicket}
                  className="btn-gold-primary h-9 px-4 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingTicket ? 'Abrindo...' : 'Registrar chamado'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
