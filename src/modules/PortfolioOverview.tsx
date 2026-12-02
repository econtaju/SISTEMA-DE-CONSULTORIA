import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  FileSpreadsheet,
  Globe,
  Plus,
  ScanSearch,
  Target,
  TrendingDown,
} from 'lucide-react';
import type {
  Company,
  NavModule,
  PortfolioAlertType,
  PortfolioCompanyAlert,
  PortfolioSummary,
} from '../types';
import { apiFetch } from '../services/api';
import { MONTHS_PT_FULL } from '../utils/brNumber';
import { SkeletonBlock } from '../components/ui/EmptyState';

interface PortfolioOverviewProps {
  year: number;
  month: number;
  companies: Company[];
  onSelectCompany: (
    companyId: number,
    targetModule?: NavModule,
    opts?: { dashboardTab?: 'executive' | 'goals' | 'client_portal' }
  ) => void;
  onNavigate: (mod: NavModule) => void;
  onCreateCompany?: () => void;
  onEditCompany?: (companyId: number) => void;
}

const ALERT_TYPE_META: Record<
  PortfolioAlertType,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  missing_entries: { label: 'Lançamentos', icon: FileSpreadsheet },
  indicator_out_of_range: { label: 'Indicadores', icon: TrendingDown },
  goal_attention_or_overdue: { label: 'Metas', icon: Target },
  overdue_action_plan: { label: 'Plano 5W2H', icon: ClipboardList },
  upcoming_meeting_7d: { label: 'Reunião 7d', icon: Calendar },
  closed_month_unpublished: { label: 'Portal', icon: Globe },
};

export const PortfolioOverview: React.FC<PortfolioOverviewProps> = ({
  year,
  month,
  companies,
  onSelectCompany,
  onNavigate,
  onCreateCompany,
  onEditCompany,
}) => {
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [alertFilter, setAlertFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');

  useEffect(() => {
    setLoading(true);
    apiFetch<PortfolioSummary>(`/api/portfolio/summary?year=${year}&month=${month}`)
      .then(setSummary)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [year, month, companies.length]);

  const demoCount = companies.filter((c) => c.isDemo).length;
  const realCount = companies.filter((c) => !c.isDemo).length;

  const attentionById = useMemo(() => {
    const map = new Map<number, PortfolioSummary['attentionCompanies'][number]>();
    if (summary) {
      for (const item of summary.attentionCompanies) {
        map.set(item.id, item);
      }
    }
    return map;
  }, [summary]);

  const allAlerts: PortfolioCompanyAlert[] = summary?.alerts ?? [];
  const filteredAlerts = useMemo(() => {
    if (alertFilter === 'all') return allAlerts;
    return allAlerts.filter((a) => a.severity === alertFilter);
  }, [allAlerts, alertFilter]);

  const alertCounts = useMemo(
    () => ({
      all: allAlerts.length,
      critical: allAlerts.filter((a) => a.severity === 'critical').length,
      warning: allAlerts.filter((a) => a.severity === 'warning').length,
      info: allAlerts.filter((a) => a.severity === 'info').length,
    }),
    [allAlerts]
  );

  return (
    <div className="space-y-5">
      {/* Minimalist Executive Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl xl:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight">
            Visão geral da carteira
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {MONTHS_PT_FULL[month - 1]} de {year} · {realCount} empresa(s) real(is) · {demoCount}{' '}
            demonstrativo(s) · Dados financeiros isolados por CNPJ
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('companies')}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-[#C59B27] dark:text-[#E5C158]" />
            <span>Gerenciar empresas</span>
          </button>
          <button
            type="button"
            onClick={() => (onCreateCompany ? onCreateCompany() : onNavigate('companies'))}
            className="px-4 py-2 rounded-lg btn-gold-primary text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova empresa</span>
          </button>
        </div>
      </div>

      {/* Oversized Hero KPI Strip (4 Dominant Numbers) */}
      {loading || !summary ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="surface-kpi-gold rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                <span>Empresas ativas</span>
                <Building2 className="w-4 h-4 text-[#B6881D] dark:text-[#E5C158]" />
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="font-mono tabular-nums text-4xl font-bold tracking-tight text-slate-900 dark:text-[#F5E09B]">
                  {summary.activeCompanies}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  / {summary.monitoringCompanies} em acompanhamento
                </span>
              </div>
            </div>

            <div className="surface-executive rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                <span>Metas atingidas</span>
                <Target className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="font-mono tabular-nums text-4xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                  {summary.goalsAchievedPercent}%
                </span>
                <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {summary.overdueGoalsCount} em atraso
                </span>
              </div>
            </div>

            <div className="surface-executive rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                <span>Lançamentos pendentes ({MONTHS_PT_FULL[month - 1].slice(0, 3)})</span>
                <FileSpreadsheet className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="font-mono tabular-nums text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {summary.pendingEntriesCompanies}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  empresa(s) em aberto
                </span>
              </div>
            </div>

            <div className="surface-executive rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                <span>Alertas e execução</span>
                <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400" />
              </div>
              <div className="mt-2.5 flex items-baseline gap-3">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono tabular-nums text-3xl xl:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {alertCounts.all}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">alertas</span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono tabular-nums text-3xl xl:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {summary.pendingActionsCount}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">ações</span>
                </div>
              </div>
            </div>
          </div>

          {/* Calculated Portfolio Alerts Center (Zero manual setup) */}
          <section
            aria-label="Alertas automáticos da carteira"
            className="surface-executive rounded-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <BellRing className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158] shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F5F5F7]">
                    Alertas automáticos da carteira ({alertCounts.all})
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Calculados em tempo real para {MONTHS_PT_FULL[month - 1]}/{year}: lançamentos, indicadores, metas, ações, reuniões e Portal do Cliente
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] self-start sm:self-auto">
                {(
                  [
                    { key: 'all', label: `Todos (${alertCounts.all})` },
                    { key: 'critical', label: `Críticos (${alertCounts.critical})` },
                    { key: 'warning', label: `Atenção (${alertCounts.warning})` },
                    { key: 'info', label: `Reuniões (${alertCounts.info})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setAlertFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      alertFilter === tab.key
                        ? 'bg-white dark:bg-[#17171B] text-[#8F6710] dark:text-[#F0D078] shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredAlerts.length === 0 ? (
              <div className="px-5 py-6 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  {alertCounts.all === 0
                    ? `Nenhum alerta pendente para ${MONTHS_PT_FULL[month - 1]}/${year}. Todas as empresas estão em dia.`
                    : 'Nenhum alerta nesta categoria de filtro.'}
                </span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.05] max-h-[340px] overflow-y-auto">
                {filteredAlerts.map((alert) => {
                  const meta = ALERT_TYPE_META[alert.type];
                  const Icon = meta.icon;
                  const accentBorder =
                    alert.severity === 'critical'
                      ? 'border-l-rose-500'
                      : alert.severity === 'warning'
                        ? 'border-l-[#D4AF37]'
                        : 'border-l-cyan-500';
                  const iconColor =
                    alert.severity === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : alert.severity === 'warning'
                        ? 'text-amber-600 dark:text-[#E5C158]'
                        : 'text-cyan-600 dark:text-cyan-400';

                  return (
                    <div
                      key={alert.id}
                      data-alert-type={alert.type}
                      className={`px-5 py-3 border-l-2 ${accentBorder} hover:bg-slate-50/80 dark:hover:bg-white/[0.025] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {alert.companyName}
                            </span>
                            {alert.isDemo && (
                              <span className="text-[11px] font-medium text-[#8F6710] dark:text-[#E5C158]">
                                · Demo
                              </span>
                            )}
                            <span className="text-slate-300 dark:text-slate-700">|</span>
                            <span className={`font-semibold ${iconColor}`}>{alert.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            {alert.detail}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onSelectCompany(
                            alert.companyId,
                            alert.targetModule,
                            alert.targetDashboardTab
                              ? { dashboardTab: alert.targetDashboardTab }
                              : undefined
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.03] hover:border-[#D4AF37]/60 hover:text-[#8F6710] dark:hover:text-[#F0D078] text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                      >
                        <span>{alert.ctaLabel}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Single-Screen Command Split: Gradient Portfolio Table (8 cols) + Agenda & Activity (4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 8 cols: Unified Executive Gradient Table */}
            <section className="lg:col-span-8 table-gradient-shell">
              <div className="px-5 py-3.5 table-gradient-head flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F5F5F7]">
                    Carteira de Empresas ({companies.length})
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Acesso direto ao ambiente isolado, status operacional e pendências de {MONTHS_PT_FULL[month - 1]}
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#8F6710] dark:text-[#E5C158] shrink-0">
                  {summary.attentionCompanies.length} em atenção
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-white/[0.07] text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 w-[36%]">Empresa</th>
                      <th className="py-2.5 px-3 w-[34%]">Situação no período</th>
                      <th className="py-2.5 px-4 text-right w-[30%]">Acesso rápido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {companies.map((c) => {
                      const attn = attentionById.get(c.id);
                      return (
                        <tr key={c.id} className="table-gradient-row">
                          <td className="py-3.5 px-4 align-middle max-w-[230px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-semibold text-[13px] text-slate-900 dark:text-white truncate">
                                {c.tradeName}
                              </span>
                              {c.isDemo && (
                                <span className="text-[11px] font-medium text-[#8F6710] dark:text-[#E5C158] shrink-0">
                                  · Demo
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {c.segment || 'Segmento não informado'}
                              {c.city ? ` · ${c.city}${c.state ? `/${c.state}` : ''}` : ''}
                            </div>
                          </td>

                          <td className="py-3.5 px-3 align-middle">
                            {attn ? (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1.5 text-amber-700 dark:text-[#E5C158] font-semibold whitespace-nowrap">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Requer atenção</span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                                  {attn.reasons.join(' · ')}
                                </div>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Operação em dia</span>
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-middle">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectCompany(c.id, 'initial_analysis')}
                                title="Abrir Raio-X Financeiro"
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] hover:border-[#D4AF37]/50 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:text-[#8F6710] dark:hover:text-[#F0D078] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <ScanSearch className="w-3.5 h-3.5" />
                                <span>Raio-X</span>
                              </button>
                              {attn && attn.pendingEntries > 0 && (
                                <button
                                  type="button"
                                  onClick={() => onSelectCompany(c.id, 'entries')}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] hover:border-[#D4AF37]/50 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap"
                                >
                                  Lançar
                                </button>
                              )}
                              {onEditCompany && (
                                <button
                                  type="button"
                                  onClick={() => onEditCompany(c.id)}
                                  aria-label={`Editar ${c.tradeName}`}
                                  title="Editar cadastro"
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-500 dark:text-slate-400 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onSelectCompany(c.id, 'dashboard')}
                                className="px-3 py-1.5 rounded-lg btn-gold-primary text-[11px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <span>Dashboard</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Right 4 cols: Compact Meetings & Recent Updates */}
            <div className="lg:col-span-4 space-y-4">
              <section className="surface-executive rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Próximas reuniões
                  </h2>
                  <Calendar className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {summary.upcomingMeetings.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-500">
                      Nenhuma próxima reunião agendada.
                    </div>
                  ) : (
                    summary.upcomingMeetings.slice(0, 4).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onSelectCompany(m.companyId, 'meetings')}
                        className="w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {m.companyName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {m.title}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-[#8F6710] dark:text-[#E5C158] shrink-0">
                          {m.date.split('-').reverse().join('/')}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </section>

              <section className="surface-executive rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Atividades recentes
                  </h2>
                  <Clock className="w-4 h-4 text-slate-400" />
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/[0.05] max-h-60 overflow-y-auto">
                  {summary.recentActivities.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-500">
                      Nenhuma atividade registrada ainda.
                    </div>
                  ) : (
                    summary.recentActivities.slice(0, 6).map((act) => (
                      <div key={act.id} className="px-4 py-2.5 flex items-start gap-2.5">
                        <ClipboardList className="w-3.5 h-3.5 text-[#C59B27] dark:text-[#E5C158] mt-0.5 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {act.companyName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            {act.summary}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
