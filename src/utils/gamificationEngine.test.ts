import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyChallengeStep,
  calculateStreakMultiplier,
  computeLevelFromXp,
  computeOperationsSummary,
  evaluateAchievements,
} from './gamificationEngine';
import type { CommercialDeal, SupportTicket } from '../types';

test('computeLevelFromXp maps XP boundaries and clamps negative XP', () => {
  const base = computeLevelFromXp(-50);
  assert.equal(base.level, 1);
  assert.equal(base.title, 'Operador Base');
  assert.equal(base.progressPct, 0);

  const mid = computeLevelFromXp(1800);
  assert.equal(mid.level, 3);
  assert.equal(mid.title, 'Analista Tático');
  assert.equal(mid.progressPct, 50);
  assert.equal(mid.xpNeededForNext, 600);

  const max = computeLevelFromXp(9500);
  assert.equal(max.level, 6);
  assert.equal(max.title, 'Comandante Elite');
  assert.equal(max.progressPct, 100);
  assert.equal(max.nextLevelXp, null);
});

test('calculateStreakMultiplier applies executive cadence tiers', () => {
  assert.equal(calculateStreakMultiplier(0), 1.0);
  assert.equal(calculateStreakMultiplier(4), 1.05);
  assert.equal(calculateStreakMultiplier(9), 1.15);
  assert.equal(calculateStreakMultiplier(20), 1.25);
});

test('applyChallengeStep clamps at target and awards full XP once on completion', () => {
  const step1 = applyChallengeStep(
    { currentValue: 1, targetValue: 3, status: 'ativo', xpReward: 300 },
    1
  );
  assert.equal(step1.nextValue, 2);
  assert.equal(step1.completedNow, false);
  assert.equal(step1.xpAwarded, 25);

  const step2 = applyChallengeStep(
    { currentValue: 2, targetValue: 3, status: 'ativo', xpReward: 300 },
    5
  );
  assert.equal(step2.nextValue, 3);
  assert.equal(step2.completedNow, true);
  assert.equal(step2.nextStatus, 'concluido');
  assert.equal(step2.xpAwarded, 300);

  const step3 = applyChallengeStep(
    { currentValue: 3, targetValue: 3, status: 'concluido', xpReward: 300 },
    1
  );
  assert.equal(step3.xpAwarded, 0);
  assert.equal(step3.completedNow, false);
});

test('computeOperationsSummary calculates pipeline, conversion, SLA, and CSAT accurately', () => {
  const deals: CommercialDeal[] = [
    {
      id: 1,
      companyId: 1,
      title: 'Contrato A',
      clientName: 'Cliente A',
      stage: 'proposta',
      value: 40000,
      probability: 50,
      ownerMemberId: 1,
      ownerName: 'Ana',
      expectedCloseDate: '2026-11-30',
      nextAction: 'Reunião',
      updatedAt: '2026-11-26',
    },
    {
      id: 2,
      companyId: 1,
      title: 'Contrato B',
      clientName: 'Cliente B',
      stage: 'ganho',
      value: 35000,
      probability: 100,
      ownerMemberId: 1,
      ownerName: 'Ana',
      expectedCloseDate: '2026-11-10',
      nextAction: 'Onboarding',
      updatedAt: '2026-11-10',
    },
    {
      id: 3,
      companyId: 1,
      title: 'Contrato C',
      clientName: 'Cliente C',
      stage: 'perdido',
      value: 20000,
      probability: 0,
      ownerMemberId: 1,
      ownerName: 'Ana',
      expectedCloseDate: '2026-11-08',
      nextAction: 'Follow-up',
      updatedAt: '2026-11-08',
    },
  ];

  const tickets: SupportTicket[] = [
    {
      id: 1,
      companyId: 1,
      protocol: 'ATD-101',
      clientName: 'Cliente A',
      subject: 'Dúvida fiscal',
      category: 'Financeiro',
      priority: 'alta',
      status: 'resolvido',
      ownerMemberId: 2,
      ownerName: 'Bruno',
      slaTargetMinutes: 30,
      firstResponseMinutes: 12,
      withinSla: true,
      csatScore: 5,
      updatedAt: '2026-11-26',
    },
    {
      id: 2,
      companyId: 1,
      protocol: 'ATD-102',
      clientName: 'Cliente B',
      subject: 'Ajuste de entrega',
      category: 'Operação',
      priority: 'critica',
      status: 'em_atendimento',
      ownerMemberId: 2,
      ownerName: 'Bruno',
      slaTargetMinutes: 15,
      firstResponseMinutes: 18,
      withinSla: false,
      csatScore: null,
      updatedAt: '2026-11-26',
    },
  ];

  const summary = computeOperationsSummary(deals, tickets);
  assert.equal(summary.activePipelineValue, 40000);
  assert.equal(summary.weightedPipelineValue, 20000);
  assert.equal(summary.wonRevenue, 35000);
  assert.equal(summary.conversionRatePct, 50);
  assert.equal(summary.openTicketsCount, 1);
  assert.equal(summary.resolvedTicketsCount, 1);
  assert.equal(summary.slaCompliancePct, 100);
  assert.equal(summary.slaBreachedOpenCount, 1);
  assert.equal(summary.avgCsat, 5);
});

test('evaluateAchievements unlocks achievements when real thresholds are met', () => {
  const achievements = evaluateAchievements({
    members: [
      {
        id: 1,
        companyId: 1,
        squadId: 1,
        squadName: 'Comercial B2B',
        name: 'Marina Costa',
        role: 'Executiva de Contas',
        initials: 'MC',
        xp: 2600,
        streakDays: 12,
        quotaAttainmentPct: 108,
        dealsWonCount: 2,
        ticketsResolvedCount: 0,
        slaRatePct: 100,
      },
    ],
    squads: [
      { id: 1, companyId: 1, name: 'Comercial B2B', department: 'Comercial', xp: 4200, targetXp: 5000, goalAttainmentPct: 92, memberCount: 2, activeChallengesCount: 1 },
      { id: 2, companyId: 1, name: 'Atendimento & CS', department: 'Atendimento', xp: 3900, targetXp: 4500, goalAttainmentPct: 88, memberCount: 2, activeChallengesCount: 1 },
    ],
    challenges: [
      { id: 1, companyId: 1, title: 'M1', description: '', scope: 'individual', category: 'comercial', squadId: 1, ownerMemberId: 1, ownerName: 'Marina', metricUnit: 'un', currentValue: 3, targetValue: 3, xpReward: 200, dueDate: '2026-11-30', status: 'concluido', updatedAt: '' },
      { id: 2, companyId: 1, title: 'M2', description: '', scope: 'equipe', category: 'atendimento', squadId: 2, ownerMemberId: null, ownerName: 'Equipe', metricUnit: 'un', currentValue: 1, targetValue: 1, xpReward: 200, dueDate: '2026-11-30', status: 'concluido', updatedAt: '' },
      { id: 3, companyId: 1, title: 'M3', description: '', scope: 'equipe', category: 'financeiro', squadId: 1, ownerMemberId: null, ownerName: 'Equipe', metricUnit: 'un', currentValue: 1, targetValue: 1, xpReward: 200, dueDate: '2026-11-30', status: 'concluido', updatedAt: '' },
    ],
    deals: [
      { id: 1, companyId: 1, title: 'D1', clientName: 'C1', stage: 'ganho', value: 45000, probability: 100, ownerMemberId: 1, ownerName: 'Marina', expectedCloseDate: '', nextAction: '', updatedAt: '' },
      { id: 2, companyId: 1, title: 'D2', clientName: 'C2', stage: 'ganho', value: 18000, probability: 100, ownerMemberId: 1, ownerName: 'Marina', expectedCloseDate: '', nextAction: '', updatedAt: '' },
    ],
    tickets: [],
    kudosCount: 3,
  });

  const unlockedIds = achievements.filter((a) => a.unlocked).map((a) => a.id);
  assert.ok(unlockedIds.includes('ach_first_close'));
  assert.ok(unlockedIds.includes('ach_high_ticket'));
  assert.ok(unlockedIds.includes('ach_mission_master'));
  assert.ok(unlockedIds.includes('ach_streak_10'));
  assert.ok(unlockedIds.includes('ach_squad_synergy'));
  assert.ok(unlockedIds.includes('ach_culture_kudos'));
  assert.ok(!unlockedIds.includes('ach_sla_shield'));
});
