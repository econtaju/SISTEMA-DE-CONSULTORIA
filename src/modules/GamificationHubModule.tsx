import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Flame,
  Plus,
  Send,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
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
import type {
  GamificationChallenge,
  GamificationOverviewPayload,
  NavModule,
} from '../types';
import { apiFetch } from '../services/api';
import { useToast } from '../components/ui/Toast';
import { HudRadialGauge } from '../components/ui/HudRadialGauge';
import { AchievementCrest } from '../components/gamification/AchievementCrest';
import {
  calculateStreakMultiplier,
  computeLevelFromXp,
} from '../utils/gamificationEngine';
import { formatCompactBR, formatCurrencyBR, formatPercentBR } from '../utils/brNumber';

interface GamificationHubModuleProps {
  companyId: number;
  refreshTick: number;
  onDataChanged: () => void;
  onNavigate: (mod: NavModule) => void;
}

type HubTab = 'tatica' | 'equipes' | 'conquistas' | 'reconhecimento';
type ChallengeFilter = 'todos' | 'individual' | 'equipe' | 'comercial' | 'atendimento';

const CATEGORY_LABELS: Record<GamificationChallenge['category'], string> = {
  comercial: 'Comercial',
  atendimento: 'Atendimento',
  financeiro: 'Financeiro',
  disciplina: 'Disciplina',
};

const TIER_LABELS: Record<'prata' | 'ouro' | 'platina', string> = {
  prata: 'Prata',
  ouro: 'Ouro',
  platina: 'Platina',
};

export const GamificationHubModule: React.FC<GamificationHubModuleProps> = ({
  companyId,
  refreshTick,
  onDataChanged,
  onNavigate,
}) => {
  const { notify } = useToast();
  const [data, setData] = useState<GamificationOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<HubTab>('tatica');
  const [challengeFilter, setChallengeFilter] = useState<ChallengeFilter>('todos');
  const [achievementFilter, setAchievementFilter] = useState<'todas' | 'comercial' | 'atendimento' | 'disciplina' | 'equipe'>('todas');
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create challenge modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [chTitle, setChTitle] = useState('');
  const [chDesc, setChDesc] = useState('');
  const [chScope, setChScope] = useState<'individual' | 'equipe'>('equipe');
  const [chCategory, setChCategory] = useState<GamificationChallenge['category']>('comercial');
  const [chSquadId, setChSquadId] = useState<string>('');
  const [chMemberId, setChMemberId] = useState<string>('');
  const [chTarget, setChTarget] = useState('5');
  const [chUnit, setChUnit] = useState('entregas');
  const [chXp, setChXp] = useState('250');
  const [chDueDate, setChDueDate] = useState('2026-12-15');
  const [submittingChallenge, setSubmittingChallenge] = useState(false);

  // Kudos form state
  const [kudosMemberId, setKudosMemberId] = useState<string>('');
  const [kudosMessage, setKudosMessage] = useState('');
  const [sendingKudos, setSendingKudos] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<GamificationOverviewPayload>(
        `/api/companies/${companyId}/gamification/overview`
      );
      setData(res);
      setSelectedMemberId((prev) =>
        prev && res.members.some((m) => m.id === prev) ? prev : (res.members[0]?.id ?? null)
      );
      setChSquadId((prev) => prev || String(res.squads[0]?.id ?? ''));
      setChMemberId((prev) => prev || String(res.members[0]?.id ?? ''));
      setKudosMemberId((prev) => prev || String(res.members[1]?.id ?? res.members[0]?.id ?? ''));
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao carregar central de performance.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [companyId, notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshTick]);

  const activeMember = useMemo(() => {
    if (!data || data.members.length === 0) return null;
    return data.members.find((m) => m.id === selectedMemberId) || data.members[0];
  }, [data, selectedMemberId]);

  const memberLevel = useMemo(
    () => computeLevelFromXp(activeMember?.xp ?? 0),
    [activeMember]
  );

  const streakMult = useMemo(
    () => calculateStreakMultiplier(activeMember?.streakDays ?? 0),
    [activeMember]
  );

  const filteredChallenges = useMemo(() => {
    if (!data) return [];
    return data.challenges.filter((c) => {
      if (challengeFilter === 'todos') return true;
      if (challengeFilter === 'individual' || challengeFilter === 'equipe') {
        return c.scope === challengeFilter;
      }
      return c.category === challengeFilter;
    });
  }, [data, challengeFilter]);

  const filteredAchievements = useMemo(() => {
    if (!data) return [];
    if (achievementFilter === 'todas') return data.achievements;
    return data.achievements.filter((a) => a.category === achievementFilter);
  }, [data, achievementFilter]);

  const unlockedCount = useMemo(
    () => (data ? data.achievements.filter((a) => a.unlocked).length : 0),
    [data]
  );

  const handleDailyCheckin = async () => {
    if (!activeMember) return;
    setBusyId('checkin');
    try {
      const res = await apiFetch<{
        xpAwarded: number;
        alreadyDone: boolean;
        overview: GamificationOverviewPayload;
      }>(`/api/companies/${companyId}/gamification/checkin`, {
        method: 'POST',
        body: JSON.stringify({ memberId: activeMember.id }),
      });
      setData(res.overview);
      onDataChanged();
      if (res.alreadyDone) {
        notify('Check-in diário já registrado hoje.', 'info');
      } else {
        notify(`Check-in confirmado! +${res.xpAwarded} XP de cadência operacional.`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro no check-in.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvanceChallenge = async (ch: GamificationChallenge, completeAll = false) => {
    setBusyId(`ch-${ch.id}`);
    try {
      const res = await apiFetch<{
        xpAwarded: number;
        completedNow: boolean;
        overview: GamificationOverviewPayload;
      }>(`/api/companies/${companyId}/gamification/challenges/${ch.id}/progress`, {
        method: 'POST',
        body: JSON.stringify({ increment: 1, completeAll }),
      });
      setData(res.overview);
      onDataChanged();
      if (res.completedNow) {
        notify(`Desafio concluído! +${res.xpAwarded} XP creditados à operação.`, 'success');
      } else if (res.xpAwarded > 0) {
        notify(`Avanço registrado (+${res.xpAwarded} XP).`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar desafio.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chTitle.trim()) {
      notify('Informe o título do desafio.', 'error');
      return;
    }
    const targetVal = Number(chTarget);
    const xpVal = Number(chXp);
    if (!Number.isFinite(targetVal) || targetVal <= 0) {
      notify('Informe uma meta numérica maior que zero.', 'error');
      return;
    }
    setSubmittingChallenge(true);
    try {
      const res = await apiFetch<{ overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/gamification/challenges`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: chTitle.trim(),
            description: chDesc.trim(),
            scope: chScope,
            category: chCategory,
            squadId: chSquadId ? Number(chSquadId) : null,
            ownerMemberId: chScope === 'individual' && chMemberId ? Number(chMemberId) : null,
            metricUnit: chUnit.trim() || 'un',
            targetValue: targetVal,
            xpReward: Math.min(2000, Math.max(50, Math.round(xpVal || 200))),
            dueDate: chDueDate,
          }),
        }
      );
      setData(res.overview);
      setModalOpen(false);
      setChTitle('');
      setChDesc('');
      onDataChanged();
      notify('Novo desafio tático publicado com sucesso.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar desafio.', 'error');
    } finally {
      setSubmittingChallenge(false);
    }
  };

  const handleSendKudos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kudosMemberId || kudosMessage.trim().length < 4) {
      notify('Selecione um membro e escreva uma mensagem (mín. 4 caracteres).', 'error');
      return;
    }
    setSendingKudos(true);
    try {
      const res = await apiFetch<{ xpAwarded: number; overview: GamificationOverviewPayload }>(
        `/api/companies/${companyId}/gamification/kudos`,
        {
          method: 'POST',
          body: JSON.stringify({
            memberId: Number(kudosMemberId),
            message: kudosMessage.trim(),
          }),
        }
      );
      setData(res.overview);
      setKudosMessage('');
      onDataChanged();
      notify(`Reconhecimento enviado! +${res.xpAwarded} XP creditados.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao enviar reconhecimento.', 'error');
    } finally {
      setSendingKudos(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-28 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 h-80 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
          <div className="lg:col-span-5 h-80 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data || !activeMember) return null;

  const activeChallengesCount = data.challenges.filter((c) => c.status === 'ativo').length;
  const completedChallengesCount = data.challenges.filter((c) => c.status === 'concluido').length;

  return (
    <div className="space-y-5" data-testid="gamification-hub">
      {/* Header Row */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Central de Performance
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            {data.seasonLabel} · Progressão individual e por equipes conectada a vendas, SLA e metas
          </p>
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
          <select
            aria-label="Selecionar operador em foco"
            value={String(activeMember.id)}
            onChange={(e) => setSelectedMemberId(Number(e.target.value))}
            className="h-9 max-w-[205px] px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#101016] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
          >
            {data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.squadName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleDailyCheckin}
            disabled={busyId === 'checkin' || data.dailyCheckinDone}
            className="h-9 px-3 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/15 text-sky-700 dark:text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{data.dailyCheckinDone ? 'Check-in ativo' : 'Check-in (+40 XP)'}</span>
          </button>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            data-testid="new-challenge-btn"
            className="btn-gold-primary h-9 px-3.5 rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo desafio</span>
          </button>
        </div>
      </div>

      {/* Top Executive JARVIS HUD Strip: Individual Progression Ring + 4 Core Operational KPIs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Individual Telemetry Card */}
        <section className="xl:col-span-5 hud-panel rounded-xl p-4 flex items-center gap-4">
          <HudRadialGauge
            percent={memberLevel.progressPct}
            size={102}
            strokeWidth={6}
            tone="cyan"
            centerLabel={`Nível ${memberLevel.level}`}
            centerSublabel={`${memberLevel.progressPct}%`}
            ariaLabel={`Progresso de nível de ${activeMember.name}: Nível ${memberLevel.level}, ${memberLevel.progressPct}%`}
          />
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="text-xs font-medium text-sky-700 dark:text-sky-400">
                {memberLevel.title} · {activeMember.squadName}
              </div>
              <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                {activeMember.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeMember.role}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                <span className="font-bold text-[#8F6710] dark:text-[#E5C158]">
                  {activeMember.xp.toLocaleString('pt-BR')} XP
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {memberLevel.nextLevelXp
                    ? `Faltam ${memberLevel.xpNeededForNext.toLocaleString('pt-BR')} XP`
                    : 'Patente máxima'}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full hud-progress-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#D4AF37] via-[#E5C158] to-sky-400 transition-all duration-500"
                  style={{ width: `${memberLevel.progressPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-[#C59B27] dark:text-[#E5C158]" />
                {activeMember.streakDays}d sequência ({streakMult.toFixed(2)}x)
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span>Cota: {activeMember.quotaAttainmentPct}%</span>
            </div>
          </div>
        </section>

        {/* 4 Core KPI Tiles */}
        <div className="xl:col-span-7 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="surface-kpi-gold rounded-xl p-4 flex flex-col justify-between">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
              XP da Operação
            </div>
            <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[26px] font-bold tracking-tight text-slate-900 dark:text-[#F5E09B]">
              {data.totalCompanyXp.toLocaleString('pt-BR')}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {data.squads.length} squads · {data.members.length} membros
            </div>
          </div>

          <div className="surface-executive rounded-xl p-4 flex flex-col justify-between">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Desafios Táticos
            </div>
            <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[26px] font-bold tracking-tight text-slate-900 dark:text-white">
              {completedChallengesCount}/{data.challenges.length}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {activeChallengesCount} ativo(s) · {unlockedCount} conquistas
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('operations')}
            className="surface-executive rounded-xl p-4 flex flex-col justify-between text-left hover:border-[#D4AF37]/45 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
              <span>Receita Comercial</span>
              <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[24px] font-bold tracking-tight text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
              {formatCompactBR(data.operationsSummary.wonRevenue, 'currency')}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Pipeline {formatCompactBR(data.operationsSummary.activePipelineValue, 'currency')}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('operations')}
            className="surface-executive rounded-xl p-4 flex flex-col justify-between text-left hover:border-sky-400/45 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
              <span>SLA Atendimento</span>
              <ShieldCheck className="w-3.5 h-3.5 text-sky-500" />
            </div>
            <div className="mt-2 font-mono tabular-nums text-2xl xl:text-[26px] font-bold tracking-tight text-sky-700 dark:text-sky-400">
              {formatPercentBR(data.operationsSummary.slaCompliancePct, 0)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              CSAT {data.operationsSummary.avgCsat.toFixed(1)} · {data.operationsSummary.openTicketsCount} aberto(s)
            </div>
          </button>
        </div>
      </div>

      {/* Clean Segmented Tabs + Quick Link to Commercial & Support Operations */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08]">
          {(
            [
              { id: 'tatica', label: 'Visão Tática' },
              { id: 'equipes', label: 'Progressão & Equipes' },
              { id: 'conquistas', label: `Conquistas (${unlockedCount}/${data.achievements.length})` },
              { id: 'reconhecimento', label: 'Reconhecimento & Log' },
            ] as { id: HubTab; label: string }[]
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'btn-gold-primary'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('operations')}
          className="text-xs font-semibold text-[#8F6710] dark:text-[#E5C158] hover:underline inline-flex items-center gap-1 cursor-pointer"
        >
          <span>Abrir Fluxo Comercial & Atendimento</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* TAB 1: VISÃO TÁTICA (1-Screen Balance: Challenges Left + Squads & Contributors Right) */}
      {activeTab === 'tatica' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 7 cols: Active Tactical Challenges */}
          <section className="xl:col-span-7 surface-executive rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 table-gradient-head flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Desafios & Missões da Temporada
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Avance etapas manualmente ou automaticamente via fechamento comercial e resolução de SLA
                </p>
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'equipe', label: 'Equipe' },
                    { id: 'individual', label: 'Individual' },
                    { id: 'comercial', label: 'Comercial' },
                    { id: 'atendimento', label: 'Atendimento' },
                  ] as { id: ChallengeFilter; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setChallengeFilter(f.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      challengeFilter === f.id
                        ? 'bg-[#D4AF37]/20 text-[#75530B] dark:text-[#F0D078] font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {filteredChallenges.map((ch) => {
                const pct = Math.min(100, Math.round((ch.currentValue / Math.max(1, ch.targetValue)) * 100));
                const done = ch.status === 'concluido';
                const isBusy = busyId === `ch-${ch.id}`;
                return (
                  <div
                    key={ch.id}
                    className="p-4 hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-[#8F6710] dark:text-[#E5C158]">
                          {ch.scope === 'equipe' ? 'Equipe' : 'Individual'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{CATEGORY_LABELS[ch.category]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ch.ownerName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">+{ch.xpReward} XP</span>
                      </div>

                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {ch.title}
                      </div>
                      {ch.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                          {ch.description}
                        </p>
                      )}

                      <div className="flex items-center gap-3 pt-0.5">
                        <div className="flex-1 h-1.5 rounded-full hud-progress-track overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              done
                                ? 'bg-emerald-500'
                                : 'bg-gradient-to-r from-[#D4AF37] to-sky-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                          {ch.currentValue}/{ch.targetValue} {ch.metricUnit} ({pct}%)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {done ? (
                        <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" />
                          Concluído
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAdvanceChallenge(ch, false)}
                            data-testid={`advance-challenge-${ch.id}`}
                            className="h-8 px-3 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/10 hover:bg-[#D4AF37]/20 text-[#75530B] dark:text-[#F0D078] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            + Registrar avanço
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAdvanceChallenge(ch, true)}
                            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] hover:border-emerald-500/50 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            Concluir
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right 5 cols: Squads & Individual Ranking Gradient Table */}
          <div className="xl:col-span-5 space-y-4">
            <section className="table-gradient-shell">
              <div className="px-4 py-3.5 table-gradient-head flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Progressão por Equipe (Squads)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Atingimento de meta coletiva e pontuação acumulada
                  </p>
                </div>
                <Users className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
              </div>

              <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {data.squads.map((sq, index) => {
                  const xpPct = Math.min(100, Math.round((sq.xp / Math.max(1, sq.targetXp)) * 100));
                  return (
                    <div key={sq.id} className="px-4 py-3 table-gradient-row space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span className="font-mono text-[#8F6710] dark:text-[#E5C158]">
                              0{index + 1}
                            </span>
                            <span className="truncate">{sq.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {sq.memberCount} profissionais · {sq.activeChallengesCount} desafio(s) ativo(s)
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-[#F5E09B]">
                            {sq.xp.toLocaleString('pt-BR')} XP
                          </div>
                          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                            Meta {sq.goalAttainmentPct}%
                          </div>
                        </div>
                      </div>
                      <div className="h-1.5 rounded-full hud-progress-track overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#D4AF37] to-sky-400 transition-all duration-500"
                          style={{ width: `${xpPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Top Individual Contributors Table */}
            <section className="table-gradient-shell">
              <div className="px-4 py-3 table-gradient-head flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Destaques Individuais
                </h2>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Clique para focar HUD
                </span>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/[0.07] text-left text-[11px] text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-4 font-semibold">Profissional</th>
                    <th className="py-2 px-2 font-semibold text-right">Nível</th>
                    <th className="py-2 px-2 font-semibold text-right">Cota</th>
                    <th className="py-2 px-4 font-semibold text-right">XP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {data.members.map((m) => {
                    const lvl = computeLevelFromXp(m.xp);
                    const isFocused = m.id === activeMember.id;
                    return (
                      <tr
                        key={m.id}
                        onClick={() => setSelectedMemberId(m.id)}
                        className={`table-gradient-row cursor-pointer ${
                          isFocused ? 'bg-[#D4AF37]/10 dark:bg-[#D4AF37]/[0.09]' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {m.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {m.squadName} · {m.streakDays}d ativo
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-sky-700 dark:text-sky-400 font-semibold">
                          Nv.{lvl.level}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                          {m.quotaAttainmentPct}%
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-[#F5E09B]">
                          {m.xp.toLocaleString('pt-BR')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: PROGRESSÃO & EQUIPES */}
      {activeTab === 'equipes' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <section className="xl:col-span-5 surface-executive rounded-xl p-5">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Desempenho de XP por Squad (Realizado vs Meta)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
              Equilíbrio produtivo entre áreas comerciais, atendimento e controladoria
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.squads.map((s) => ({
                    name: s.department,
                    Realizado: s.xp,
                    Meta: s.targetXp,
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E0E13',
                      border: '1px solid rgba(212,175,55,0.35)',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#F5F5F7',
                    }}
                  />
                  <Bar dataKey="Realizado" fill="#E5C158" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Meta" fill="#38BDF8" fillOpacity={0.35} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="xl:col-span-7 table-gradient-shell">
            <div className="px-5 py-3.5 table-gradient-head flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Matriz Individual de Produtividade
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Métricas combinadas de cota comercial, chamados resolvidos, SLA e progressão
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/[0.07] text-left text-[11px] text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 font-semibold">Profissional</th>
                    <th className="py-2.5 px-3 font-semibold">Patente</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Negócios</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Chamados</th>
                    <th className="py-2.5 px-3 font-semibold text-right">SLA</th>
                    <th className="py-2.5 px-4 font-semibold text-right">XP Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {data.members.map((m) => {
                    const lvl = computeLevelFromXp(m.xp);
                    return (
                      <tr key={m.id} className="table-gradient-row">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {m.role} · {m.squadName}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-sky-700 dark:text-sky-400">
                            Nível {lvl.level}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {lvl.title}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {m.dealsWonCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {m.ticketsResolvedCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                          {m.slaRatePct}%
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-[#F5E09B]">
                          {m.xp.toLocaleString('pt-BR')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: CONQUISTAS */}
      {activeTab === 'conquistas' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Marcos desbloqueados automaticamente conforme resultados comerciais, SLA e metas de equipe evoluem.
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'todas', label: 'Todas' },
                  { id: 'comercial', label: 'Comercial' },
                  { id: 'atendimento', label: 'Atendimento' },
                  { id: 'disciplina', label: 'Disciplina' },
                  { id: 'equipe', label: 'Equipe' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setAchievementFilter(cat.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                    achievementFilter === cat.id
                      ? 'bg-[#D4AF37]/20 text-[#75530B] dark:text-[#F0D078] font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {filteredAchievements.map((ach) => {
              const pct = Math.min(100, Math.round((ach.currentProgress / Math.max(0.1, ach.targetProgress)) * 100));
              return (
                <div
                  key={ach.id}
                  className={`rounded-xl p-4 space-y-3 transition-colors ${
                    ach.unlocked ? 'hud-panel' : 'surface-executive opacity-75'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <AchievementCrest tier={ach.tier} category={ach.category} unlocked={ach.unlocked} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {TIER_LABELS[ach.tier]} · +{ach.xpValue} XP
                      </div>
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white leading-snug">
                        {ach.title}
                      </h3>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {ach.description}
                  </p>

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span
                        className={
                          ach.unlocked
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {ach.unlocked ? 'Conquistado' : 'Em andamento'}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">{ach.metricLabel}</span>
                    </div>
                    <div className="h-1.5 rounded-full hud-progress-track overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          ach.unlocked
                            ? 'bg-gradient-to-r from-[#D4AF37] to-sky-400'
                            : 'bg-slate-400/50 dark:bg-slate-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: RECONHECIMENTO & LOG */}
      {activeTab === 'reconhecimento' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <section className="xl:col-span-5 hud-panel rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Reconhecimento entre Pares (+25 XP)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Valorize entregas de alto impacto, colaboração entre áreas ou superação de metas.
              </p>
            </div>
            <form onSubmit={handleSendKudos} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Profissional reconhecido
                </label>
                <select
                  value={kudosMemberId}
                  onChange={(e) => setKudosMemberId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D0D12] text-sm text-slate-900 dark:text-white"
                >
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.squadName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Motivo do reconhecimento
                </label>
                <textarea
                  rows={3}
                  value={kudosMessage}
                  onChange={(e) => setKudosMessage(e.target.value)}
                  placeholder="Ex.: Apoio decisivo no fechamento da proposta com margem preservada."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D0D12] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
              </div>
              <button
                type="submit"
                disabled={sendingKudos}
                className="btn-gold-primary h-10 px-4 rounded-lg text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingKudos ? 'Enviando...' : 'Registrar reconhecimento (+25 XP)'}</span>
              </button>
            </form>
          </section>

          <section className="xl:col-span-7 table-gradient-shell">
            <div className="px-5 py-3.5 table-gradient-head flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Histórico de Pontuação & Entregas
              </h2>
              <Award className="w-4 h-4 text-[#C59B27] dark:text-[#E5C158]" />
            </div>
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06] max-h-[460px] overflow-y-auto">
              {data.events.map((ev) => (
                <div
                  key={ev.id}
                  className="px-5 py-3 table-gradient-row flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {ev.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {ev.memberName} · {ev.squadName}
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-bold text-[#8F6710] dark:text-[#E5C158] shrink-0">
                    +{ev.xpDelta} XP
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Modal: Novo Desafio Tático */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-[#0E0E14] border border-slate-200 dark:border-[#D4AF37]/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 table-gradient-head flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-[#B6881D] dark:text-[#E5C158]" />
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Criar Novo Desafio Tático
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar modal"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateChallenge} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Título do desafio
                </label>
                <input
                  type="text"
                  required
                  value={chTitle}
                  onChange={(e) => setChTitle(e.target.value)}
                  placeholder="Ex.: Fechar 3 contratos recorrentes acima de R$ 20 mil"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Critério / Descrição
                </label>
                <input
                  type="text"
                  value={chDesc}
                  onChange={(e) => setChDesc(e.target.value)}
                  placeholder="Detalhe o critério de qualidade ou margem esperada"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Escopo
                  </label>
                  <select
                    value={chScope}
                    onChange={(e) => setChScope(e.target.value as 'individual' | 'equipe')}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  >
                    <option value="equipe">Equipe (Squad)</option>
                    <option value="individual">Individual</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Área
                  </label>
                  <select
                    value={chCategory}
                    onChange={(e) =>
                      setChCategory(e.target.value as GamificationChallenge['category'])
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  >
                    <option value="comercial">Comercial</option>
                    <option value="atendimento">Atendimento</option>
                    <option value="financeiro">Financeiro</option>
                    <option value="disciplina">Disciplina</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Equipe vinculada
                  </label>
                  <select
                    value={chSquadId}
                    onChange={(e) => setChSquadId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  >
                    {data.squads.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                {chScope === 'individual' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Responsável
                    </label>
                    <select
                      value={chMemberId}
                      onChange={(e) => setChMemberId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                    >
                      {data.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Prazo
                    </label>
                    <input
                      type="date"
                      value={chDueDate}
                      onChange={(e) => setChDueDate(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Meta
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={chTarget}
                    onChange={(e) => setChTarget(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unidade
                  </label>
                  <input
                    type="text"
                    value={chUnit}
                    onChange={(e) => setChUnit(e.target.value)}
                    placeholder="contratos"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Recompensa XP
                  </label>
                  <input
                    type="number"
                    min="50"
                    max="2000"
                    step="10"
                    value={chXp}
                    onChange={(e) => setChXp(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#09090D] text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingChallenge}
                  className="btn-gold-primary h-9 px-4 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                >
                  {submittingChallenge ? 'Publicando...' : 'Publicar desafio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
