import type {
  AchievementDefinition,
  CommercialDeal,
  GamificationChallenge,
  GamificationMember,
  GamificationSquad,
  LevelProgressInfo,
  OperationsSummary,
  SupportTicket,
} from '../types';

export interface RankTier {
  level: number;
  title: string;
  minXp: number;
  nextLevelXp: number | null;
}

export const RANK_TIERS: RankTier[] = [
  { level: 1, title: 'Operador Base', minXp: 0, nextLevelXp: 500 },
  { level: 2, title: 'Especialista', minXp: 500, nextLevelXp: 1200 },
  { level: 3, title: 'Analista Tático', minXp: 1200, nextLevelXp: 2400 },
  { level: 4, title: 'Estrategista', minXp: 2400, nextLevelXp: 4200 },
  { level: 5, title: 'Diretor de Alta Performance', minXp: 4200, nextLevelXp: 6800 },
  { level: 6, title: 'Comandante Elite', minXp: 6800, nextLevelXp: null },
];

export const XP_REWARDS = {
  DEAL_STAGE_ADVANCE: 35,
  DEAL_WON_BASE: 150,
  DEAL_WON_HIGH_TICKET_BONUS: 100, // deals >= R$ 30.000
  TICKET_RESOLVED_ON_SLA: 80,
  TICKET_RESOLVED_LATE: 25,
  TICKET_CSAT_5_BONUS: 30,
  CHALLENGE_PROGRESS_STEP: 25,
  PEER_KUDOS: 25,
  DAILY_CHECKIN: 40,
} as const;

export function computeLevelFromXp(rawXp: number): LevelProgressInfo {
  const xp = Math.max(0, Math.round(Number.isFinite(rawXp) ? rawXp : 0));
  let current = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (xp >= tier.minXp) {
      current = tier;
    }
  }
  if (current.nextLevelXp === null) {
    return {
      level: current.level,
      title: current.title,
      currentXp: xp,
      tierMinXp: current.minXp,
      nextLevelXp: null,
      xpIntoLevel: xp - current.minXp,
      xpNeededForNext: 0,
      progressPct: 100,
    };
  }
  const span = Math.max(1, current.nextLevelXp - current.minXp);
  const xpIntoLevel = Math.max(0, xp - current.minXp);
  const progressPct = Math.min(100, Math.max(0, Math.round((xpIntoLevel / span) * 100)));
  return {
    level: current.level,
    title: current.title,
    currentXp: xp,
    tierMinXp: current.minXp,
    nextLevelXp: current.nextLevelXp,
    xpIntoLevel,
    xpNeededForNext: Math.max(0, current.nextLevelXp - xp),
    progressPct,
  };
}

export function calculateStreakMultiplier(streakDays: number): number {
  const days = Math.max(0, Math.floor(streakDays));
  if (days >= 15) return 1.25;
  if (days >= 7) return 1.15;
  if (days >= 3) return 1.05;
  return 1.0;
}

export function applyChallengeStep(
  challenge: Pick<GamificationChallenge, 'currentValue' | 'targetValue' | 'status' | 'xpReward'>,
  increment: number
): {
  nextValue: number;
  completedNow: boolean;
  nextStatus: GamificationChallenge['status'];
  xpAwarded: number;
  progressPct: number;
} {
  const target = Math.max(1, challenge.targetValue);
  const delta = Math.max(0, Number.isFinite(increment) ? increment : 0);
  if (challenge.status === 'concluido') {
    return {
      nextValue: challenge.currentValue,
      completedNow: false,
      nextStatus: 'concluido',
      xpAwarded: 0,
      progressPct: 100,
    };
  }

  const nextValue = Math.min(target, Number((challenge.currentValue + delta).toFixed(2)));
  const completedNow = nextValue >= target;
  const nextStatus: GamificationChallenge['status'] = completedNow ? 'concluido' : 'ativo';
  const xpAwarded = completedNow
    ? challenge.xpReward
    : delta > 0
      ? XP_REWARDS.CHALLENGE_PROGRESS_STEP
      : 0;
  const progressPct = Math.min(100, Math.round((nextValue / target) * 100));

  return {
    nextValue,
    completedNow,
    nextStatus,
    xpAwarded,
    progressPct,
  };
}

export function computeOperationsSummary(
  deals: CommercialDeal[],
  tickets: SupportTicket[]
): OperationsSummary {
  const activeStages = new Set(['prospeccao', 'qualificacao', 'proposta', 'negociacao']);
  let activePipelineValue = 0;
  let weightedPipelineValue = 0;
  let wonRevenue = 0;
  let wonCount = 0;
  let lostCount = 0;
  let activeDealsCount = 0;

  for (const d of deals) {
    if (d.stage === 'ganho') {
      wonRevenue += d.value;
      wonCount += 1;
    } else if (d.stage === 'perdido') {
      lostCount += 1;
    } else if (activeStages.has(d.stage)) {
      activeDealsCount += 1;
      activePipelineValue += d.value;
      weightedPipelineValue += d.value * (Math.min(100, Math.max(0, d.probability)) / 100);
    }
  }

  const decidedDeals = wonCount + lostCount;
  const conversionRatePct =
    decidedDeals > 0 ? Number(((wonCount / decidedDeals) * 100).toFixed(1)) : 0;
  const avgTicketWon = wonCount > 0 ? Math.round(wonRevenue / wonCount) : 0;

  let openTicketsCount = 0;
  let resolvedTicketsCount = 0;
  let resolvedWithinSlaCount = 0;
  let slaBreachedOpenCount = 0;
  let csatSum = 0;
  let csatCount = 0;
  let avgResponseSum = 0;

  for (const t of tickets) {
    avgResponseSum += t.firstResponseMinutes;
    if (t.status === 'resolvido') {
      resolvedTicketsCount += 1;
      if (t.withinSla) resolvedWithinSlaCount += 1;
      if (t.csatScore !== null && t.csatScore > 0) {
        csatSum += t.csatScore;
        csatCount += 1;
      }
    } else {
      openTicketsCount += 1;
      if (!t.withinSla) slaBreachedOpenCount += 1;
    }
  }

  const slaCompliancePct =
    resolvedTicketsCount > 0
      ? Number(((resolvedWithinSlaCount / resolvedTicketsCount) * 100).toFixed(1))
      : 100;
  const avgCsat = csatCount > 0 ? Number((csatSum / csatCount).toFixed(2)) : 0;
  const avgFirstResponseMinutes =
    tickets.length > 0 ? Math.round(avgResponseSum / tickets.length) : 0;

  return {
    activePipelineValue: Math.round(activePipelineValue),
    weightedPipelineValue: Math.round(weightedPipelineValue),
    wonRevenue: Math.round(wonRevenue),
    wonCount,
    lostCount,
    activeDealsCount,
    conversionRatePct,
    avgTicketWon,
    openTicketsCount,
    resolvedTicketsCount,
    slaCompliancePct,
    slaBreachedOpenCount,
    avgCsat,
    avgFirstResponseMinutes,
  };
}

export function evaluateAchievements(params: {
  members: GamificationMember[];
  squads: GamificationSquad[];
  challenges: GamificationChallenge[];
  deals: CommercialDeal[];
  tickets: SupportTicket[];
  kudosCount: number;
}): AchievementDefinition[] {
  const ops = computeOperationsSummary(params.deals, params.tickets);
  const completedChallenges = params.challenges.filter((c) => c.status === 'concluido').length;
  const maxStreak = params.members.reduce((acc, m) => Math.max(acc, m.streakDays), 0);
  const highTicketWins = params.deals.filter((d) => d.stage === 'ganho' && d.value >= 30000).length;
  const squadsAbove85 = params.squads.filter((s) => s.goalAttainmentPct >= 85).length;

  const defs: AchievementDefinition[] = [
    {
      id: 'ach_first_close',
      title: 'Fechamento Estratégico',
      description: 'Concluir ao menos 2 negócios no fluxo comercial do ciclo.',
      category: 'comercial',
      tier: 'ouro',
      xpValue: 180,
      currentProgress: ops.wonCount,
      targetProgress: 2,
      unlocked: ops.wonCount >= 2,
      metricLabel: `${ops.wonCount}/2 negócios ganhos`,
    },
    {
      id: 'ach_high_ticket',
      title: 'Negociação de Alto Valor',
      description: 'Fechar contrato corporativo igual ou superior a R$ 30.000.',
      category: 'comercial',
      tier: 'platina',
      xpValue: 260,
      currentProgress: highTicketWins,
      targetProgress: 1,
      unlocked: highTicketWins >= 1,
      metricLabel: `${highTicketWins}/1 contrato >= R$ 30k`,
    },
    {
      id: 'ach_sla_shield',
      title: 'SLA Blindado',
      description: 'Manter índice de atendimento dentro do SLA igual ou superior a 90%.',
      category: 'atendimento',
      tier: 'ouro',
      xpValue: 200,
      currentProgress: Math.round(ops.slaCompliancePct),
      targetProgress: 90,
      unlocked: ops.resolvedTicketsCount >= 2 && ops.slaCompliancePct >= 90,
      metricLabel: `${ops.slaCompliancePct}% SLA (meta 90%)`,
    },
    {
      id: 'ach_csat_excellence',
      title: 'Excelência em Experiência',
      description: 'Alcançar satisfação média (CSAT) igual ou superior a 4,6/5,0.',
      category: 'atendimento',
      tier: 'platina',
      xpValue: 240,
      currentProgress: Number(ops.avgCsat.toFixed(1)),
      targetProgress: 4.6,
      unlocked: ops.avgCsat >= 4.6 && ops.resolvedTicketsCount >= 2,
      metricLabel: `CSAT ${ops.avgCsat.toFixed(1)}/4,6`,
    },
    {
      id: 'ach_mission_master',
      title: 'Execução Consistente',
      description: 'Concluir pelo menos 3 desafios táticos no trimestre.',
      category: 'disciplina',
      tier: 'prata',
      xpValue: 160,
      currentProgress: completedChallenges,
      targetProgress: 3,
      unlocked: completedChallenges >= 3,
      metricLabel: `${completedChallenges}/3 desafios concluídos`,
    },
    {
      id: 'ach_streak_10',
      title: 'Ritmo Ininterrupto',
      description: 'Manter sequência operacional de 10 dias úteis sem quebra.',
      category: 'disciplina',
      tier: 'ouro',
      xpValue: 190,
      currentProgress: maxStreak,
      targetProgress: 10,
      unlocked: maxStreak >= 10,
      metricLabel: `${maxStreak}/10 dias ativos`,
    },
    {
      id: 'ach_squad_synergy',
      title: 'Sinergia de Squads',
      description: 'Ter ao menos 2 equipes acima de 85% de atingimento das metas.',
      category: 'equipe',
      tier: 'platina',
      xpValue: 300,
      currentProgress: squadsAbove85,
      targetProgress: 2,
      unlocked: squadsAbove85 >= 2,
      metricLabel: `${squadsAbove85}/2 equipes >= 85%`,
    },
    {
      id: 'ach_culture_kudos',
      title: 'Cultura de Reconhecimento',
      description: 'Registrar ao menos 3 reconhecimentos entre membros da operação.',
      category: 'equipe',
      tier: 'prata',
      xpValue: 120,
      currentProgress: params.kudosCount,
      targetProgress: 3,
      unlocked: params.kudosCount >= 3,
      metricLabel: `${params.kudosCount}/3 reconhecimentos`,
    },
  ];

  return defs;
}
