import { Router, type Response } from 'express';
import { z } from 'zod';
import { db, logAudit } from './db.ts';
import { assertCompanyOwnership, requireAuth, type AuthRequest } from './auth.ts';
import {
  XP_REWARDS,
  applyChallengeStep,
  calculateStreakMultiplier,
  computeOperationsSummary,
  evaluateAchievements,
} from '../src/utils/gamificationEngine.ts';
import type {
  CommercialDeal,
  DealStage,
  GamificationActivityEvent,
  GamificationChallenge,
  GamificationMember,
  GamificationSquad,
  SupportTicket,
} from '../src/types.ts';

export const gamificationRouter = Router();

function parseOwnedCompanyId(req: AuthRequest, res: Response): number | null {
  const companyId = Number(req.params.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    res.status(400).json({ error: 'ID de empresa inválido.' });
    return null;
  }
  if (!req.user || !assertCompanyOwnership(companyId, req.user.id)) {
    res.status(403).json({ error: 'Acesso negado a esta empresa.' });
    return null;
  }
  return companyId;
}

function ensureCompanyGamificationSeed(companyId: number): void {
  const existing = db
    .prepare(`SELECT COUNT(*) as c FROM gamification_squads WHERE company_id = ?`)
    .get(companyId) as { c: number };
  if (existing.c > 0) return;

  const insertSquad = db.prepare(`
    INSERT INTO gamification_squads (company_id, name, department, xp, target_xp, goal_attainment_pct)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const sCom = Number(insertSquad.run(companyId, 'Comercial B2B', 'Comercial', 4180, 5200, 91.5).lastInsertRowid);
  const sCs = Number(insertSquad.run(companyId, 'Atendimento & CS', 'Atendimento', 3760, 4400, 94.2).lastInsertRowid);
  const sFin = Number(insertSquad.run(companyId, 'Controladoria & Finanças', 'Financeiro', 2940, 3600, 86.0).lastInsertRowid);

  const insertMember = db.prepare(`
    INSERT INTO gamification_members (
      company_id, squad_id, name, role, initials, xp, streak_days,
      quota_attainment_pct, deals_won_count, tickets_resolved_count, sla_rate_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const m1 = Number(insertMember.run(companyId, sCom, 'Marina Vasconcelos', 'Executiva de Contas Sênior', 'MV', 2840, 11, 108, 3, 2, 100).lastInsertRowid);
  const m2 = Number(insertMember.run(companyId, sCom, 'Rafael Mendonça', 'Especialista Comercial', 'RM', 1920, 6, 89, 2, 1, 96).lastInsertRowid);
  const m3 = Number(insertMember.run(companyId, sCs, 'Camila Nogueira', 'Líder de Atendimento & CS', 'CN', 2460, 14, 97, 0, 18, 96.5).lastInsertRowid);
  const m4 = Number(insertMember.run(companyId, sCs, 'Lucas Ferreira', 'Analista de Suporte N2', 'LF', 1640, 8, 92, 0, 14, 92.8).lastInsertRowid);
  const m5 = Number(insertMember.run(companyId, sFin, 'Beatriz Almeida', 'Analista de Controladoria', 'BA', 2180, 9, 94, 0, 6, 100).lastInsertRowid);

  const insertChallenge = db.prepare(`
    INSERT INTO gamification_challenges (
      company_id, title, description, scope, category, squad_id, owner_member_id, owner_name,
      metric_unit, current_value, target_value, xp_reward, due_date, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertChallenge.run(
    companyId,
    'Fechar 4 contratos B2B no ciclo de Novembro',
    'Acelerar propostas em negociação avançada com margem de contribuição acima de 34%.',
    'equipe',
    'comercial',
    sCom,
    m1,
    'Comercial B2B',
    'contratos',
    2,
    4,
    350,
    '2026-11-30',
    'ativo'
  );
  insertChallenge.run(
    companyId,
    'Resolver 6 chamados críticos dentro do SLA (< 20 min)',
    'Garantir primeira resposta ágil e resolução definitiva para contas prioritárias.',
    'equipe',
    'atendimento',
    sCs,
    m3,
    'Atendimento & CS',
    'chamados',
    4,
    6,
    280,
    '2026-11-30',
    'ativo'
  );
  insertChallenge.run(
    companyId,
    'Qualificar 5 novas oportunidades corporativas',
    'Avançar leads B2B da prospecção para diagnóstico comercial estruturado.',
    'individual',
    'comercial',
    sCom,
    m2,
    'Rafael Mendonça',
    'leads',
    3,
    5,
    220,
    '2026-11-28',
    'ativo'
  );
  insertChallenge.run(
    companyId,
    'Fechamento de lançamentos mensais sem pendências',
    'Conciliar 100% dos indicadores financeiros e operacionais antes da reunião de comitê.',
    'individual',
    'financeiro',
    sFin,
    m5,
    'Beatriz Almeida',
    'blocos',
    3,
    4,
    240,
    '2026-11-29',
    'ativo'
  );
  insertChallenge.run(
    companyId,
    'NPS & CSAT acima de 4,7 na revisão trimestral',
    'Conduzir check-ins proativos com os 5 maiores clientes da carteira.',
    'equipe',
    'atendimento',
    sCs,
    m3,
    'Atendimento & CS',
    'contas',
    5,
    5,
    300,
    '2026-11-20',
    'concluido'
  );
  insertChallenge.run(
    companyId,
    'Revisão de tabela de precificação e margem',
    'Atualizar markup mínimo e repassar política comercial para o time.',
    'individual',
    'financeiro',
    sFin,
    m5,
    'Beatriz Almeida',
    'etapas',
    3,
    3,
    200,
    '2026-11-15',
    'concluido'
  );

  const insertDeal = db.prepare(`
    INSERT INTO commercial_deals (
      company_id, title, client_name, stage, value, probability,
      owner_member_id, owner_name, expected_close_date, next_action
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertDeal.run(companyId, 'Expansão Distribuição Regional', 'Grupo Meridiano Logística', 'negociacao', 54000, 80, m1, 'Marina Vasconcelos', '2026-11-29', 'Validar cláusula de SLA e assinatura final');
  insertDeal.run(companyId, 'Fornecimento Recorrente Q4', 'Rede Horizonte Varejo', 'proposta', 36500, 60, m1, 'Marina Vasconcelos', '2026-12-05', 'Apresentar comparativo de margem para diretoria');
  insertDeal.run(companyId, 'Contrato de Implantação Anual', 'Indústria Sol Nascente', 'qualificacao', 42000, 35, m2, 'Rafael Mendonça', '2026-12-12', 'Reunião técnica de escopo e volume mensal');
  insertDeal.run(companyId, 'Renovação + Upsell Mix Premium', 'Supermercados Aliança', 'prospeccao', 28400, 20, m2, 'Rafael Mendonça', '2026-12-18', 'Enviar diagnóstico preliminar de giro');
  insertDeal.run(companyId, 'Contrato Corporativo Anual', 'Clínica Integrada Vitale', 'ganho', 46800, 100, m1, 'Marina Vasconcelos', '2026-11-14', 'Onboarding concluído com CS');
  insertDeal.run(companyId, 'Pacote Comercial Automação', 'Atacadão Serrana', 'ganho', 29200, 100, m2, 'Rafael Mendonça', '2026-11-09', 'Faturamento iniciado');

  const insertTicket = db.prepare(`
    INSERT INTO support_tickets (
      company_id, protocol, client_name, subject, category, priority, status,
      owner_member_id, owner_name, sla_target_minutes, first_response_minutes, within_sla, csat_score
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertTicket.run(companyId, 'ATD-2401', 'Grupo Meridiano Logística', 'Ajuste urgente de faturamento em lote (NF-e)', 'Financeiro', 'critica', 'em_atendimento', m3, 'Camila Nogueira', 15, 9, 1, null);
  insertTicket.run(companyId, 'ATD-2402', 'Rede Horizonte Varejo', 'Divergência no prazo de entrega pedido #8842', 'Logística', 'alta', 'aberto', m4, 'Lucas Ferreira', 30, 14, 1, null);
  insertTicket.run(companyId, 'ATD-2403', 'Clínica Integrada Vitale', 'Liberação de novos acessos no portal cliente', 'Suporte Técnico', 'media', 'aguardando_cliente', m4, 'Lucas Ferreira', 60, 19, 1, null);
  insertTicket.run(companyId, 'ATD-2404', 'Atacadão Serrana', 'Revisão de limite de crédito e boleto 30/60d', 'Comercial', 'alta', 'resolvido', m3, 'Camila Nogueira', 30, 11, 1, 5.0);
  insertTicket.run(companyId, 'ATD-2405', 'Supermercados Aliança', 'Treinamento rápido para equipe de compras', 'Onboarding', 'normal', 'resolvido', m3, 'Camila Nogueira', 120, 22, 1, 4.8);
  insertTicket.run(companyId, 'ATD-2406', 'Indústria Sol Nascente', 'Relatório de rastreabilidade de lote outubro', 'Operação', 'media', 'resolvido', m4, 'Lucas Ferreira', 45, 28, 1, 4.6);

  const insertEvent = db.prepare(`
    INSERT INTO gamification_events (company_id, member_id, member_name, squad_name, event_type, title, xp_delta)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertEvent.run(companyId, m1, 'Marina Vasconcelos', 'Comercial B2B', 'deal_won', 'Fechou Contrato Corporativo Anual (Clínica Vitale · R$ 46.800)', 250);
  insertEvent.run(companyId, m3, 'Camila Nogueira', 'Atendimento & CS', 'ticket_resolved', 'Resolveu ATD-2404 dentro do SLA com avaliação CSAT 5,0', 110);
  insertEvent.run(companyId, m5, 'Beatriz Almeida', 'Controladoria & Finanças', 'challenge_completed', 'Concluiu desafio: Revisão de tabela de precificação e margem', 200);
  insertEvent.run(companyId, m2, 'Rafael Mendonça', 'Comercial B2B', 'kudos', 'Reconhecimento de equipe por apoio técnico na proposta Rede Horizonte', 25);
}

function buildOverviewPayload(companyId: number) {
  ensureCompanyGamificationSeed(companyId);

  const squadRows = db
    .prepare(`SELECT * FROM gamification_squads WHERE company_id = ? ORDER BY xp DESC`)
    .all(companyId) as Record<string, unknown>[];

  const memberRows = db
    .prepare(`
      SELECT m.*, s.name as squad_name
      FROM gamification_members m
      JOIN gamification_squads s ON s.id = m.squad_id
      WHERE m.company_id = ?
      ORDER BY m.xp DESC
    `)
    .all(companyId) as Record<string, unknown>[];

  const challengeRows = db
    .prepare(`
      SELECT * FROM gamification_challenges
      WHERE company_id = ?
      ORDER BY CASE WHEN status = 'ativo' THEN 0 ELSE 1 END, due_date ASC, id DESC
    `)
    .all(companyId) as Record<string, unknown>[];

  const dealRows = db
    .prepare(`SELECT * FROM commercial_deals WHERE company_id = ? ORDER BY updated_at DESC, id DESC`)
    .all(companyId) as Record<string, unknown>[];

  const ticketRows = db
    .prepare(`
      SELECT * FROM support_tickets
      WHERE company_id = ?
      ORDER BY CASE WHEN status = 'resolvido' THEN 1 ELSE 0 END,
               CASE priority WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END,
               id DESC
    `)
    .all(companyId) as Record<string, unknown>[];

  const eventRows = db
    .prepare(`SELECT * FROM gamification_events WHERE company_id = ? ORDER BY id DESC LIMIT 30`)
    .all(companyId) as Record<string, unknown>[];

  const activeChallengesBySquad = new Map<number, number>();
  for (const ch of challengeRows) {
    if (ch.status === 'ativo' && ch.squad_id) {
      const sid = Number(ch.squad_id);
      activeChallengesBySquad.set(sid, (activeChallengesBySquad.get(sid) || 0) + 1);
    }
  }

  const memberCountBySquad = new Map<number, number>();
  for (const m of memberRows) {
    const sid = Number(m.squad_id);
    memberCountBySquad.set(sid, (memberCountBySquad.get(sid) || 0) + 1);
  }

  const squads: GamificationSquad[] = squadRows.map((s) => ({
    id: Number(s.id),
    companyId: Number(s.company_id),
    name: String(s.name),
    department: String(s.department) as GamificationSquad['department'],
    xp: Number(s.xp),
    targetXp: Number(s.target_xp),
    goalAttainmentPct: Number(s.goal_attainment_pct),
    memberCount: memberCountBySquad.get(Number(s.id)) || 0,
    activeChallengesCount: activeChallengesBySquad.get(Number(s.id)) || 0,
  }));

  const members: GamificationMember[] = memberRows.map((m) => ({
    id: Number(m.id),
    companyId: Number(m.company_id),
    squadId: Number(m.squad_id),
    squadName: String(m.squad_name),
    name: String(m.name),
    role: String(m.role),
    initials: String(m.initials),
    xp: Number(m.xp),
    streakDays: Number(m.streak_days),
    quotaAttainmentPct: Number(m.quota_attainment_pct),
    dealsWonCount: Number(m.deals_won_count),
    ticketsResolvedCount: Number(m.tickets_resolved_count),
    slaRatePct: Number(m.sla_rate_pct),
  }));

  const challenges: GamificationChallenge[] = challengeRows.map((c) => ({
    id: Number(c.id),
    companyId: Number(c.company_id),
    title: String(c.title),
    description: String(c.description || ''),
    scope: String(c.scope) as GamificationChallenge['scope'],
    category: String(c.category) as GamificationChallenge['category'],
    squadId: c.squad_id ? Number(c.squad_id) : null,
    ownerMemberId: c.owner_member_id ? Number(c.owner_member_id) : null,
    ownerName: String(c.owner_name || ''),
    metricUnit: String(c.metric_unit || 'un'),
    currentValue: Number(c.current_value),
    targetValue: Number(c.target_value),
    xpReward: Number(c.xp_reward),
    dueDate: String(c.due_date || ''),
    status: String(c.status) as GamificationChallenge['status'],
    updatedAt: String(c.updated_at || ''),
  }));

  const deals: CommercialDeal[] = dealRows.map((d) => ({
    id: Number(d.id),
    companyId: Number(d.company_id),
    title: String(d.title),
    clientName: String(d.client_name),
    stage: String(d.stage) as DealStage,
    value: Number(d.value),
    probability: Number(d.probability),
    ownerMemberId: d.owner_member_id ? Number(d.owner_member_id) : null,
    ownerName: String(d.owner_name || ''),
    expectedCloseDate: String(d.expected_close_date || ''),
    nextAction: String(d.next_action || ''),
    updatedAt: String(d.updated_at || ''),
  }));

  const tickets: SupportTicket[] = ticketRows.map((t) => ({
    id: Number(t.id),
    companyId: Number(t.company_id),
    protocol: String(t.protocol),
    clientName: String(t.client_name),
    subject: String(t.subject),
    category: String(t.category || 'Operação'),
    priority: String(t.priority) as SupportTicket['priority'],
    status: String(t.status) as SupportTicket['status'],
    ownerMemberId: t.owner_member_id ? Number(t.owner_member_id) : null,
    ownerName: String(t.owner_name || ''),
    slaTargetMinutes: Number(t.sla_target_minutes),
    firstResponseMinutes: Number(t.first_response_minutes),
    withinSla: Boolean(t.within_sla),
    csatScore: t.csat_score !== null && t.csat_score !== undefined ? Number(t.csat_score) : null,
    updatedAt: String(t.updated_at || ''),
  }));

  const events: GamificationActivityEvent[] = eventRows.map((e) => ({
    id: Number(e.id),
    companyId: Number(e.company_id),
    memberId: e.member_id ? Number(e.member_id) : null,
    memberName: String(e.member_name || ''),
    squadName: String(e.squad_name || ''),
    eventType: String(e.event_type) as GamificationActivityEvent['eventType'],
    title: String(e.title),
    xpDelta: Number(e.xp_delta),
    createdAt: String(e.created_at || ''),
  }));

  const kudosCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM gamification_events WHERE company_id = ? AND event_type = 'kudos'`)
      .get(companyId) as { c: number }
  ).c;

  const today = new Date().toISOString().slice(0, 10);
  const leadMember = memberRows[0];
  const dailyCheckinDone = Boolean(leadMember && String(leadMember.last_checkin_date || '') === today);

  const operationsSummary = computeOperationsSummary(deals, tickets);
  const achievements = evaluateAchievements({
    members,
    squads,
    challenges,
    deals,
    tickets,
    kudosCount,
  });

  const totalCompanyXp = squads.reduce((acc, s) => acc + s.xp, 0);

  return {
    companyId,
    seasonLabel: 'Temporada Q4 · 2026',
    totalCompanyXp,
    squads,
    members,
    challenges,
    achievements,
    events,
    operationsSummary,
    deals,
    tickets,
    dailyCheckinDone,
  };
}

function awardMemberAndSquadXp(params: {
  companyId: number;
  memberId: number | null;
  squadId: number | null;
  baseXp: number;
  eventType: GamificationActivityEvent['eventType'];
  title: string;
}): number {
  const { companyId, memberId, squadId, baseXp, eventType, title } = params;
  if (baseXp <= 0) return 0;

  let resolvedMemberName = 'Equipe';
  let resolvedSquadId = squadId;
  let resolvedSquadName = 'Operação';
  let finalXp = baseXp;

  if (memberId) {
    const member = db
      .prepare(`
        SELECT m.id, m.name, m.squad_id, m.streak_days, s.name as squad_name
        FROM gamification_members m
        JOIN gamification_squads s ON s.id = m.squad_id
        WHERE m.id = ? AND m.company_id = ?
      `)
      .get(memberId, companyId) as {
      id: number;
      name: string;
      squad_id: number;
      streak_days: number;
      squad_name: string;
    } | undefined;

    if (member) {
      resolvedMemberName = member.name;
      resolvedSquadId = member.squad_id;
      resolvedSquadName = member.squad_name;
      finalXp = Math.round(baseXp * calculateStreakMultiplier(member.streak_days));
      db.prepare(`UPDATE gamification_members SET xp = xp + ? WHERE id = ? AND company_id = ?`).run(
        finalXp,
        member.id,
        companyId
      );
    }
  } else if (resolvedSquadId) {
    const sq = db
      .prepare(`SELECT id, name FROM gamification_squads WHERE id = ? AND company_id = ?`)
      .get(resolvedSquadId, companyId) as { id: number; name: string } | undefined;
    if (sq) {
      resolvedSquadName = sq.name;
      resolvedMemberName = sq.name;
    }
  }

  if (resolvedSquadId) {
    db.prepare(`
      UPDATE gamification_squads
      SET xp = xp + ?,
          goal_attainment_pct = MIN(120, ROUND(goal_attainment_pct + ?, 1))
      WHERE id = ? AND company_id = ?
    `).run(finalXp, Math.min(3.5, Number((finalXp / 120).toFixed(1))), resolvedSquadId, companyId);
  }

  db.prepare(`
    INSERT INTO gamification_events (company_id, member_id, member_name, squad_name, event_type, title, xp_delta)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(companyId, memberId, resolvedMemberName, resolvedSquadName, eventType, title, finalXp);

  return finalXp;
}

// =============================
// GET FULL OVERVIEW
// =============================
gamificationRouter.get('/companies/:companyId/gamification/overview', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;
  res.json(buildOverviewPayload(companyId));
});

// =============================
// DAILY CHECK-IN (CADENCE BONUS)
// =============================
const checkinSchema = z.object({
  memberId: z.number().int().positive().optional(),
});

gamificationRouter.post('/companies/:companyId/gamification/checkin', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;
  ensureCompanyGamificationSeed(companyId);

  const parsed = checkinSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }

  const targetMember = parsed.data.memberId
    ? (db
        .prepare(`SELECT id, squad_id, name, last_checkin_date FROM gamification_members WHERE id = ? AND company_id = ?`)
        .get(parsed.data.memberId, companyId) as { id: number; squad_id: number; name: string; last_checkin_date: string | null } | undefined)
    : (db
        .prepare(`SELECT id, squad_id, name, last_checkin_date FROM gamification_members WHERE company_id = ? ORDER BY xp DESC LIMIT 1`)
        .get(companyId) as { id: number; squad_id: number; name: string; last_checkin_date: string | null } | undefined);

  if (!targetMember) {
    res.status(404).json({ error: 'Membro não encontrado.' });
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  if (targetMember.last_checkin_date === today) {
    res.json({ xpAwarded: 0, alreadyDone: true, overview: buildOverviewPayload(companyId) });
    return;
  }

  db.prepare(
    `UPDATE gamification_members SET streak_days = streak_days + 1, last_checkin_date = ? WHERE id = ? AND company_id = ?`
  ).run(today, targetMember.id, companyId);

  const xpAwarded = awardMemberAndSquadXp({
    companyId,
    memberId: targetMember.id,
    squadId: targetMember.squad_id,
    baseXp: XP_REWARDS.DAILY_CHECKIN,
    eventType: 'checkin',
    title: `Check-in diário de cadência operacional (${targetMember.name})`,
  });

  res.json({ xpAwarded, alreadyDone: false, overview: buildOverviewPayload(companyId) });
});

// =============================
// CREATE CHALLENGE
// =============================
const createChallengeSchema = z.object({
  title: z.string().min(3, 'Informe um título para o desafio.').max(140),
  description: z.string().max(400).optional(),
  scope: z.enum(['individual', 'equipe']),
  category: z.enum(['comercial', 'atendimento', 'financeiro', 'disciplina']),
  squadId: z.number().int().positive().nullable().optional(),
  ownerMemberId: z.number().int().positive().nullable().optional(),
  metricUnit: z.string().min(1).max(30).optional(),
  targetValue: z.number().positive('A meta deve ser maior que zero.').max(1_000_000),
  xpReward: z.number().int().min(50).max(2000),
  dueDate: z.string().max(20).optional(),
});

gamificationRouter.post('/companies/:companyId/gamification/challenges', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;
  ensureCompanyGamificationSeed(companyId);

  const parsed = createChallengeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const d = parsed.data;
  let ownerName = 'Equipe';
  let resolvedSquadId = d.squadId ?? null;

  if (d.ownerMemberId) {
    const member = db
      .prepare(`SELECT name, squad_id FROM gamification_members WHERE id = ? AND company_id = ?`)
      .get(d.ownerMemberId, companyId) as { name: string; squad_id: number } | undefined;
    if (member) {
      ownerName = member.name;
      if (!resolvedSquadId) resolvedSquadId = member.squad_id;
    }
  } else if (resolvedSquadId) {
    const squad = db
      .prepare(`SELECT name FROM gamification_squads WHERE id = ? AND company_id = ?`)
      .get(resolvedSquadId, companyId) as { name: string } | undefined;
    if (squad) ownerName = squad.name;
  }

  db.prepare(`
    INSERT INTO gamification_challenges (
      company_id, title, description, scope, category, squad_id, owner_member_id, owner_name,
      metric_unit, current_value, target_value, xp_reward, due_date, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'ativo')
  `).run(
    companyId,
    d.title.trim(),
    d.description?.trim() || '',
    d.scope,
    d.category,
    resolvedSquadId,
    d.ownerMemberId ?? null,
    ownerName,
    d.metricUnit?.trim() || 'un',
    d.targetValue,
    d.xpReward,
    d.dueDate?.trim() || '2026-12-15'
  );

  logAudit(req.user!.id, companyId, 'create', 'gamification_challenge', `Desafio criado: ${d.title.trim()}`);
  res.status(201).json({ overview: buildOverviewPayload(companyId) });
});

// =============================
// ADVANCE CHALLENGE PROGRESS
// =============================
const progressChallengeSchema = z.object({
  increment: z.number().positive().max(1_000_000).default(1),
  completeAll: z.boolean().optional(),
});

gamificationRouter.post(
  '/companies/:companyId/gamification/challenges/:challengeId/progress',
  requireAuth,
  (req: AuthRequest, res) => {
    const companyId = parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const challengeId = Number(req.params.challengeId);
    if (!Number.isInteger(challengeId) || challengeId <= 0) {
      res.status(400).json({ error: 'ID de desafio inválido.' });
      return;
    }

    const parsed = progressChallengeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Valor de progresso inválido.' });
      return;
    }

    const row = db
      .prepare(`SELECT * FROM gamification_challenges WHERE id = ? AND company_id = ?`)
      .get(challengeId, companyId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Desafio não encontrado.' });
      return;
    }

    const currentValue = Number(row.current_value);
    const targetValue = Number(row.target_value);
    const stepDelta = parsed.data.completeAll ? Math.max(0, targetValue - currentValue) : parsed.data.increment;

    const result = applyChallengeStep(
      {
        currentValue,
        targetValue,
        status: String(row.status) as 'ativo' | 'concluido',
        xpReward: Number(row.xp_reward),
      },
      stepDelta
    );

    db.prepare(`
      UPDATE gamification_challenges
      SET current_value = ?, status = ?, updated_at = datetime('now')
      WHERE id = ? AND company_id = ?
    `).run(result.nextValue, result.nextStatus, challengeId, companyId);

    let xpAwarded = 0;
    if (result.xpAwarded > 0) {
      xpAwarded = awardMemberAndSquadXp({
        companyId,
        memberId: row.owner_member_id ? Number(row.owner_member_id) : null,
        squadId: row.squad_id ? Number(row.squad_id) : null,
        baseXp: result.xpAwarded,
        eventType: result.completedNow ? 'challenge_completed' : 'challenge_step',
        title: result.completedNow
          ? `Concluiu desafio: ${String(row.title)}`
          : `Avanço registrado em "${String(row.title)}" (${result.nextValue}/${targetValue})`,
      });
    }

    res.json({
      xpAwarded,
      completedNow: result.completedNow,
      overview: buildOverviewPayload(companyId),
    });
  }
);

// =============================
// SEND PEER KUDOS
// =============================
const kudosSchema = z.object({
  memberId: z.number().int().positive('Selecione o profissional.'),
  message: z.string().min(4, 'Escreva um breve motivo do reconhecimento.').max(220),
});

gamificationRouter.post('/companies/:companyId/gamification/kudos', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;

  const parsed = kudosSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const member = db
    .prepare(`SELECT id, squad_id, name FROM gamification_members WHERE id = ? AND company_id = ?`)
    .get(parsed.data.memberId, companyId) as { id: number; squad_id: number; name: string } | undefined;

  if (!member) {
    res.status(404).json({ error: 'Membro não encontrado.' });
    return;
  }

  const xpAwarded = awardMemberAndSquadXp({
    companyId,
    memberId: member.id,
    squadId: member.squad_id,
    baseXp: XP_REWARDS.PEER_KUDOS,
    eventType: 'kudos',
    title: `Reconhecimento para ${member.name}: ${parsed.data.message.trim()}`,
  });

  res.status(201).json({ xpAwarded, overview: buildOverviewPayload(companyId) });
});

// =============================
// COMMERCIAL PIPELINE ROUTES
// =============================
const DEAL_STAGES_ORDER: DealStage[] = ['prospeccao', 'qualificacao', 'proposta', 'negociacao', 'ganho'];
const STAGE_PROBABILITY: Record<DealStage, number> = {
  prospeccao: 20,
  qualificacao: 40,
  proposta: 65,
  negociacao: 85,
  ganho: 100,
  perdido: 0,
};

const createDealSchema = z.object({
  title: z.string().min(3, 'Informe o título da oportunidade.').max(140),
  clientName: z.string().min(2, 'Informe o cliente.').max(120),
  value: z.number().positive('O valor deve ser maior que zero.').max(100_000_000),
  stage: z.enum(['prospeccao', 'qualificacao', 'proposta', 'negociacao', 'ganho', 'perdido']).default('prospeccao'),
  ownerMemberId: z.number().int().positive().nullable().optional(),
  expectedCloseDate: z.string().max(20).optional(),
  nextAction: z.string().max(200).optional(),
});

gamificationRouter.post('/companies/:companyId/operations/deals', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;
  ensureCompanyGamificationSeed(companyId);

  const parsed = createDealSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const d = parsed.data;
  let ownerName = 'Comercial';
  let memberId = d.ownerMemberId ?? null;
  if (memberId) {
    const m = db
      .prepare(`SELECT id, name FROM gamification_members WHERE id = ? AND company_id = ?`)
      .get(memberId, companyId) as { id: number; name: string } | undefined;
    if (m) ownerName = m.name;
    else memberId = null;
  } else {
    const firstCom = db
      .prepare(`
        SELECT m.id, m.name FROM gamification_members m
        JOIN gamification_squads s ON s.id = m.squad_id
        WHERE m.company_id = ? AND s.department = 'Comercial'
        LIMIT 1
      `)
      .get(companyId) as { id: number; name: string } | undefined;
    if (firstCom) {
      memberId = firstCom.id;
      ownerName = firstCom.name;
    }
  }

  db.prepare(`
    INSERT INTO commercial_deals (
      company_id, title, client_name, stage, value, probability,
      owner_member_id, owner_name, expected_close_date, next_action
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    d.title.trim(),
    d.clientName.trim(),
    d.stage,
    d.value,
    STAGE_PROBABILITY[d.stage],
    memberId,
    ownerName,
    d.expectedCloseDate?.trim() || '2026-12-20',
    d.nextAction?.trim() || 'Agendar reunião de alinhamento'
  );

  res.status(201).json({ overview: buildOverviewPayload(companyId) });
});

const patchDealSchema = z.object({
  stage: z.enum(['prospeccao', 'qualificacao', 'proposta', 'negociacao', 'ganho', 'perdido']).optional(),
  advance: z.boolean().optional(),
  nextAction: z.string().max(200).optional(),
});

gamificationRouter.patch('/companies/:companyId/operations/deals/:dealId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;

  const dealId = Number(req.params.dealId);
  if (!Number.isInteger(dealId) || dealId <= 0) {
    res.status(400).json({ error: 'ID de oportunidade inválido.' });
    return;
  }

  const parsed = patchDealSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Atualização inválida.' });
    return;
  }

  const deal = db
    .prepare(`SELECT * FROM commercial_deals WHERE id = ? AND company_id = ?`)
    .get(dealId, companyId) as Record<string, unknown> | undefined;
  if (!deal) {
    res.status(404).json({ error: 'Oportunidade não encontrada.' });
    return;
  }

  const prevStage = String(deal.stage) as DealStage;
  let nextStage: DealStage = parsed.data.stage || prevStage;
  if (parsed.data.advance) {
    const idx = DEAL_STAGES_ORDER.indexOf(prevStage);
    if (idx >= 0 && idx < DEAL_STAGES_ORDER.length - 1) {
      nextStage = DEAL_STAGES_ORDER[idx + 1];
    }
  }

  const nextProb = STAGE_PROBABILITY[nextStage];
  const nextAction = parsed.data.nextAction !== undefined ? parsed.data.nextAction.trim() : String(deal.next_action || '');

  db.prepare(`
    UPDATE commercial_deals
    SET stage = ?, probability = ?, next_action = ?, updated_at = datetime('now')
    WHERE id = ? AND company_id = ?
  `).run(nextStage, nextProb, nextAction, dealId, companyId);

  let xpAwarded = 0;
  const memberId = deal.owner_member_id ? Number(deal.owner_member_id) : null;
  const dealVal = Number(deal.value);

  if (nextStage === 'ganho' && prevStage !== 'ganho') {
    const baseXp =
      XP_REWARDS.DEAL_WON_BASE + (dealVal >= 30000 ? XP_REWARDS.DEAL_WON_HIGH_TICKET_BONUS : 0);
    if (memberId) {
      db.prepare(`
        UPDATE gamification_members
        SET deals_won_count = deals_won_count + 1,
            quota_attainment_pct = MIN(150, ROUND(quota_attainment_pct + 9, 1))
        WHERE id = ? AND company_id = ?
      `).run(memberId, companyId);
    }
    xpAwarded = awardMemberAndSquadXp({
      companyId,
      memberId,
      squadId: null,
      baseXp,
      eventType: 'deal_won',
      title: `Negócio ganho: ${String(deal.title)} (${String(deal.client_name)})`,
    });

    // Auto-advance active commercial challenges
    const activeComChallenge = db
      .prepare(`
        SELECT * FROM gamification_challenges
        WHERE company_id = ? AND category = 'comercial' AND status = 'ativo'
        ORDER BY id ASC LIMIT 1
      `)
      .get(companyId) as Record<string, unknown> | undefined;
    if (activeComChallenge) {
      const step = applyChallengeStep(
        {
          currentValue: Number(activeComChallenge.current_value),
          targetValue: Number(activeComChallenge.target_value),
          status: 'ativo',
          xpReward: Number(activeComChallenge.xp_reward),
        },
        1
      );
      db.prepare(
        `UPDATE gamification_challenges SET current_value = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(step.nextValue, step.nextStatus, Number(activeComChallenge.id));
    }
  } else if (nextStage !== prevStage && nextStage !== 'perdido') {
    xpAwarded = awardMemberAndSquadXp({
      companyId,
      memberId,
      squadId: null,
      baseXp: XP_REWARDS.DEAL_STAGE_ADVANCE,
      eventType: 'deal_stage',
      title: `Oportunidade avançou para ${nextStage}: ${String(deal.title)}`,
    });
  }

  res.json({ xpAwarded, overview: buildOverviewPayload(companyId) });
});

// =============================
// SUPPORT QUEUE & SLA ROUTES
// =============================
const createTicketSchema = z.object({
  clientName: z.string().min(2, 'Informe o cliente.').max(120),
  subject: z.string().min(3, 'Descreva o assunto do chamado.').max(160),
  category: z.string().min(2).max(60).default('Operação'),
  priority: z.enum(['critica', 'alta', 'media', 'normal']).default('media'),
  ownerMemberId: z.number().int().positive().nullable().optional(),
  slaTargetMinutes: z.number().int().min(5).max(1440).default(30),
});

gamificationRouter.post('/companies/:companyId/operations/tickets', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;
  ensureCompanyGamificationSeed(companyId);

  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const d = parsed.data;
  const countRow = db
    .prepare(`SELECT COUNT(*) as c FROM support_tickets WHERE company_id = ?`)
    .get(companyId) as { c: number };
  const protocol = `ATD-${2401 + countRow.c}`;

  let memberId = d.ownerMemberId ?? null;
  let ownerName = 'Atendimento';
  if (memberId) {
    const m = db
      .prepare(`SELECT id, name FROM gamification_members WHERE id = ? AND company_id = ?`)
      .get(memberId, companyId) as { id: number; name: string } | undefined;
    if (m) ownerName = m.name;
    else memberId = null;
  } else {
    const firstCs = db
      .prepare(`
        SELECT m.id, m.name FROM gamification_members m
        JOIN gamification_squads s ON s.id = m.squad_id
        WHERE m.company_id = ? AND s.department = 'Atendimento'
        LIMIT 1
      `)
      .get(companyId) as { id: number; name: string } | undefined;
    if (firstCs) {
      memberId = firstCs.id;
      ownerName = firstCs.name;
    }
  }

  db.prepare(`
    INSERT INTO support_tickets (
      company_id, protocol, client_name, subject, category, priority, status,
      owner_member_id, owner_name, sla_target_minutes, first_response_minutes, within_sla
    ) VALUES (?, ?, ?, ?, ?, ?, 'aberto', ?, ?, ?, 8, 1)
  `).run(
    companyId,
    protocol,
    d.clientName.trim(),
    d.subject.trim(),
    d.category.trim(),
    d.priority,
    memberId,
    ownerName,
    d.slaTargetMinutes
  );

  res.status(201).json({ overview: buildOverviewPayload(companyId) });
});

const patchTicketSchema = z.object({
  status: z.enum(['aberto', 'em_atendimento', 'aguardando_cliente', 'resolvido']),
  csatScore: z.number().min(1).max(5).nullable().optional(),
});

gamificationRouter.patch(
  '/companies/:companyId/operations/tickets/:ticketId',
  requireAuth,
  (req: AuthRequest, res) => {
    const companyId = parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const ticketId = Number(req.params.ticketId);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ error: 'ID de chamado inválido.' });
      return;
    }

    const parsed = patchTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Status inválido.' });
      return;
    }

    const ticket = db
      .prepare(`SELECT * FROM support_tickets WHERE id = ? AND company_id = ?`)
      .get(ticketId, companyId) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Chamado não encontrado.' });
      return;
    }

    const prevStatus = String(ticket.status);
    const nextStatus = parsed.data.status;
    const csat =
      parsed.data.csatScore !== undefined
        ? parsed.data.csatScore
        : nextStatus === 'resolvido' && ticket.csat_score === null
          ? 4.9
          : ticket.csat_score !== null
            ? Number(ticket.csat_score)
            : null;

    db.prepare(`
      UPDATE support_tickets
      SET status = ?, csat_score = ?, updated_at = datetime('now')
      WHERE id = ? AND company_id = ?
    `).run(nextStatus, csat, ticketId, companyId);

    let xpAwarded = 0;
    const memberId = ticket.owner_member_id ? Number(ticket.owner_member_id) : null;
    const withinSla = Boolean(ticket.within_sla);

    if (nextStatus === 'resolvido' && prevStatus !== 'resolvido') {
      const baseXp =
        (withinSla ? XP_REWARDS.TICKET_RESOLVED_ON_SLA : XP_REWARDS.TICKET_RESOLVED_LATE) +
        (csat !== null && csat >= 4.9 ? XP_REWARDS.TICKET_CSAT_5_BONUS : 0);

      if (memberId) {
        db.prepare(`
          UPDATE gamification_members
          SET tickets_resolved_count = tickets_resolved_count + 1
          WHERE id = ? AND company_id = ?
        `).run(memberId, companyId);
      }

      xpAwarded = awardMemberAndSquadXp({
        companyId,
        memberId,
        squadId: null,
        baseXp,
        eventType: 'ticket_resolved',
        title: `Resolveu ${String(ticket.protocol)} (${String(ticket.client_name)}) ${withinSla ? 'dentro do SLA' : 'com recuperação'}`,
      });

      // Auto-advance active support challenge
      const activeCsChallenge = db
        .prepare(`
          SELECT * FROM gamification_challenges
          WHERE company_id = ? AND category = 'atendimento' AND status = 'ativo'
          ORDER BY id ASC LIMIT 1
        `)
        .get(companyId) as Record<string, unknown> | undefined;
      if (activeCsChallenge) {
        const step = applyChallengeStep(
          {
            currentValue: Number(activeCsChallenge.current_value),
            targetValue: Number(activeCsChallenge.target_value),
            status: 'ativo',
            xpReward: Number(activeCsChallenge.xp_reward),
          },
          1
        );
        db.prepare(
          `UPDATE gamification_challenges SET current_value = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(step.nextValue, step.nextStatus, Number(activeCsChallenge.id));
      }
    }

    res.json({ xpAwarded, overview: buildOverviewPayload(companyId) });
  }
);
