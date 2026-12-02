import { Router, type Response } from 'express';
import type { SQLInputValue } from 'node:sqlite';
import { z } from 'zod';
import { db, logAudit, recalculateCompanyFormulas } from './db.ts';

type DbRow = Record<string, SQLInputValue>;
import {
  assertCompanyOwnership,
  createSessionToken,
  getUserById,
  hasEnvAdminPasscode,
  hashSecret,
  requireAuth,
  requireConsultant,
  revokeSessionToken,
  verifyEnvAdminPasscode,
  verifySecret,
  type AuthRequest,
} from './auth.ts';
import { bootstrapCompanyDefaults, seedOwnerDefaults } from './seed.ts';
import { validateFormula } from '../src/utils/formulaEngine.ts';
import {
  calculateGoalProgress,
  evaluateTargetSentiment,
} from '../src/utils/analyticsEngine.ts';
import { PREDEFINED_INDICATORS } from '../src/utils/predefinedLibrary.ts';
import {
  DEFAULT_INITIAL_ANALYSIS_INPUT,
  calculateInitialAnalysis,
  inferActivityFromSegment,
  mapCompanyTaxRegimeToKey,
  mapTaxRegimeKeyToLabel,
} from '../src/utils/initialAnalysisEngine.ts';
import type { InitialAnalysisInput, MindMapEdge, MindMapNode, NavModule } from '../src/types.ts';
import {
  parseAndNormalizeMindMapImport,
  type MindMapLlmContextPayload,
} from '../src/utils/mindMapLlmBridge.ts';
import { gamificationRouter } from './gamificationRoutes.ts';
import {
  clientDashboardAdminRouter,
  clientPortalReadRouter,
} from './clientPortalRoutes.ts';
import {
  computePortfolioAlertsForOwner,
  phase3Router,
  resolveIndicatorCurrentValues,
  snapshotIndicatorBaseline,
} from './phase3Routes.ts';
import { backupRouter } from './backupRoutes.ts';
import { dataAdapter } from './dal/index.ts';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  const dbOk = dataAdapter.healthCheck();
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    database: dbOk ? 'ok' : 'error',
    engine: dataAdapter.dialect,
  });
});

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseCompanyId(req: AuthRequest, res: Response): number | null {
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

// =============================
// AUTHENTICATION ROUTES
// =============================
apiRouter.get('/auth/status', (_req, res) => {
  const row = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  res.json({
    initialized: row.c > 0,
    envPasscodeActive: hasEnvAdminPasscode(),
  });
});

const setupSchema = z.object({
  name: z.string().min(2, 'Informe seu nome completo.').max(120),
  email: z.string().email('E-mail inválido.').max(160),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.').max(128),
  recoveryPhrase: z.string().min(4, 'Informe uma frase de recuperação (mín. 4 caracteres).').max(160),
  title: z.string().max(100).optional(),
});

apiRouter.post('/auth/setup', (req, res) => {
  const existing = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  if (existing.c > 0) {
    res.status(409).json({
      error: 'O administrador já foi configurado. Utilize a tela de login.',
    });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const { name, email, password, recoveryPhrase, title } = parsed.data;
  const cleanEmail = email.trim().toLowerCase();
  const result = db
    .prepare(
      `INSERT INTO users (name, email, password_hash, recovery_hash, role, title) VALUES (?, ?, ?, ?, 'ADMIN', ?)`
    )
    .run(
      name.trim(),
      cleanEmail,
      hashSecret(password),
      hashSecret(recoveryPhrase.trim().toLowerCase()),
      title?.trim() || 'Consultor Empresarial Sênior'
    );

  const userId = Number(result.lastInsertRowid);
  seedOwnerDefaults(userId);
  const user = getUserById(userId)!;
  const token = createSessionToken(user.id, user.role);
  res.status(201).json({ token, user });
});

const loginSchema = z.object({
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(1, 'Informe a senha.'),
});

apiRouter.post('/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Credenciais inválidas.' });
    return;
  }

  const cleanEmail = parsed.data.email.trim().toLowerCase();
  const row = db
    .prepare(`SELECT id, email, password_hash, role, is_active FROM users WHERE email = ?`)
    .get(cleanEmail) as
    | { id: number; email: string; password_hash: string; role: string; is_active: number | null }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    return;
  }

  if (row.is_active === 0) {
    res.status(403).json({ error: 'Acesso desativado pelo consultor.' });
    return;
  }

  // ADMIN_PASSCODE overrides fallback hash ONLY for admin/consultant accounts, never for CLIENT accounts
  const isConsultantAccount = row.role === 'ADMIN' || row.role === 'CONSULTANT';
  const valid =
    isConsultantAccount && hasEnvAdminPasscode()
      ? verifyEnvAdminPasscode(parsed.data.password)
      : verifySecret(parsed.data.password, row.password_hash);

  if (!valid) {
    res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    return;
  }

  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(row.id);

  const user = getUserById(row.id)!;
  const token = createSessionToken(user.id, user.role);
  res.json({ token, user });
});

const recoverSchema = z.object({
  email: z.string().email('E-mail inválido.'),
  recoveryPhrase: z.string().min(2, 'Informe a frase de recuperação.'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.').max(128),
});

apiRouter.post('/auth/recover', (req, res) => {
  if (hasEnvAdminPasscode()) {
    res.status(403).json({
      error:
        'A senha administrativa é controlada por variável de ambiente (ADMIN_PASSCODE) no servidor.',
    });
    return;
  }

  const parsed = recoverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const cleanEmail = parsed.data.email.trim().toLowerCase();
  const row = db
    .prepare(`SELECT id, role, recovery_hash FROM users WHERE email = ?`)
    .get(cleanEmail) as { id: number; role: string; recovery_hash: string } | undefined;

  if (row?.role === 'CLIENT') {
    res.status(403).json({
      error: 'A redefinição de senha do Portal do Cliente é realizada pelo seu consultor.',
    });
    return;
  }

  if (
    !row ||
    !verifySecret(parsed.data.recoveryPhrase.trim().toLowerCase(), row.recovery_hash)
  ) {
    res.status(401).json({ error: 'E-mail ou frase de recuperação não conferem.' });
    return;
  }

  db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(
    hashSecret(parsed.data.newPassword),
    row.id
  );
  res.json({ ok: true, message: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.token) revokeSessionToken(req.token);
  res.json({ ok: true });
});

apiRouter.put('/auth/profile', requireAuth, requireConsultant, (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).max(120),
    title: z.string().max(100).optional(),
    phone: z.string().max(40).optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().min(6).max(128).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const { name, title, phone, currentPassword, newPassword } = parsed.data;
  if (newPassword) {
    if (hasEnvAdminPasscode()) {
      res.status(403).json({
        error: 'A senha é gerenciada pela variável ADMIN_PASSCODE no servidor.',
      });
      return;
    }
    const row = db
      .prepare(`SELECT password_hash FROM users WHERE id = ?`)
      .get(req.user!.id) as { password_hash: string };
    if (!currentPassword || !verifySecret(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Senha atual incorreta.' });
      return;
    }
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(
      hashSecret(newPassword),
      req.user!.id
    );
  }

  db.prepare(`UPDATE users SET name = ?, title = ?, phone = ? WHERE id = ?`).run(
    name.trim(),
    title?.trim() || '',
    phone?.trim() || '',
    req.user!.id
  );

  res.json({ user: getUserById(req.user!.id) });
});

// =============================
// CLIENT PORTAL (READ-ONLY)
// =============================
apiRouter.use(clientPortalReadRouter);

// Strict RBAC barrier: every route below requires a consultant/admin account (CLIENT receives 403)
apiRouter.use(requireAuth, requireConsultant);

// Consultant routes for Client Dashboard builder & Client User access management
apiRouter.use(clientDashboardAdminRouter);

// Consultant routes for Phase 3 workflow connections (auto-agenda, meeting->report, diagnostic suggestions)
apiRouter.use(phase3Router);

// Consultant routes for Phase 4 backups & production readiness
apiRouter.use(backupRouter);

// =============================
// PORTFOLIO OVERVIEW
// =============================
apiRouter.get('/portfolio/summary', requireAuth, (req: AuthRequest, res) => {
  const ownerId = req.user!.id;
  const year = Number(req.query.year) || new Date().getFullYear();
  const month = Number(req.query.month) || new Date().getMonth() + 1;

  const companies = db
    .prepare(
      `SELECT id, trade_name, status, is_demo FROM companies WHERE owner_id = ? AND archived_at IS NULL`
    )
    .all(ownerId) as { id: number; trade_name: string; status: string; is_demo: number }[];

  const activeCompanies = companies.filter((c) => c.status === 'ativo').length;
  const monitoringCompanies = companies.filter(
    (c) => c.status === 'ativo' || c.status === 'implantacao' || c.status === 'atencao'
  ).length;

  let pendingEntriesCompanies = 0;
  let criticalIndicatorsCount = 0;
  let overdueGoalsCount = 0;
  let pendingActionsCount = 0;
  let totalGoals = 0;
  let achievedGoals = 0;

  const attentionCompanies: {
    id: number;
    tradeName: string;
    isDemo: boolean;
    status: string;
    pendingEntries: number;
    overdueGoals: number;
    pendingActions: number;
    reasons: string[];
  }[] = [];

  for (const comp of companies) {
    const manualInds = db
      .prepare(
        `SELECT id, target_value, target_range_min, target_range_max, direction, type
         FROM indicators WHERE company_id = ? AND archived_at IS NULL AND status = 'ativo'`
      )
      .all(comp.id) as {
      id: number;
      target_value: number | null;
      target_range_min: number | null;
      target_range_max: number | null;
      direction: 'higher_better' | 'lower_better' | 'target_range';
      type: string;
    }[];

    const entries = db
      .prepare(
        `SELECT indicator_id, value FROM monthly_entries WHERE company_id = ? AND year = ? AND month = ?`
      )
      .all(comp.id, year, month) as { indicator_id: number; value: number | null }[];
    const entryMap = new Map(entries.map((e) => [e.indicator_id, e.value]));

    let pendingEntries = 0;
    let compCritical = 0;
    for (const ind of manualInds) {
      const val = entryMap.get(ind.id) ?? null;
      if (ind.type === 'manual' && val === null) {
        pendingEntries++;
      }
      if (val !== null && (ind.target_value !== null || ind.direction === 'target_range')) {
        const sent = evaluateTargetSentiment(
          val,
          ind.target_value,
          ind.direction,
          ind.target_range_min,
          ind.target_range_max
        );
        if (sent === 'critical') compCritical++;
      }
    }

    if (pendingEntries > 0) pendingEntriesCompanies++;
    criticalIndicatorsCount += compCritical;

    const compGoals = db
      .prepare(`SELECT status FROM goals WHERE company_id = ? AND archived_at IS NULL`)
      .all(comp.id) as { status: string }[];
    totalGoals += compGoals.length;
    achievedGoals += compGoals.filter((g) => g.status === 'atingida').length;
    const compOverdue = compGoals.filter((g) => g.status === 'em_atraso').length;
    overdueGoalsCount += compOverdue;

    const compPendingActions = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM action_plans WHERE company_id = ? AND archived_at IS NULL AND status != 'done'`
        )
        .get(comp.id) as { c: number }
    ).c;
    pendingActionsCount += compPendingActions;

    const reasons: string[] = [];
    if (comp.status === 'atencao') reasons.push('Status de atenção');
    if (pendingEntries > 0) reasons.push(`${pendingEntries} lançamento(s) pendente(s)`);
    if (compOverdue > 0) reasons.push(`${compOverdue} meta(s) em atraso`);
    if (compCritical > 0) reasons.push(`${compCritical} indicador(es) crítico(s)`);

    if (reasons.length > 0) {
      attentionCompanies.push({
        id: comp.id,
        tradeName: comp.trade_name,
        isDemo: Boolean(comp.is_demo),
        status: comp.status,
        pendingEntries,
        overdueGoals: compOverdue,
        pendingActions: compPendingActions,
        reasons,
      });
    }
  }

  const upcomingMeetings = db
    .prepare(`
      SELECT m.id, m.company_id, c.trade_name, c.is_demo, m.title, m.next_meeting_date as date
      FROM meetings m
      INNER JOIN companies c ON c.id = m.company_id
      WHERE c.owner_id = ? AND c.archived_at IS NULL AND m.next_meeting_date != ''
      ORDER BY m.next_meeting_date ASC
      LIMIT 8
    `)
    .all(ownerId) as {
    id: number;
    company_id: number;
    trade_name: string;
    is_demo: number;
    title: string;
    date: string;
  }[];

  const recentActivities = db
    .prepare(`
      SELECT a.id, a.company_id, COALESCE(c.trade_name, 'Carteira') as company_name,
             a.action, a.entity, a.summary, a.created_at
      FROM audit_logs a
      LEFT JOIN companies c ON c.id = a.company_id
      WHERE a.owner_id = ?
      ORDER BY a.id DESC
      LIMIT 12
    `)
    .all(ownerId) as {
    id: number;
    company_id: number | null;
    company_name: string;
    action: string;
    entity: string;
    summary: string;
    created_at: string;
  }[];

  const alerts = computePortfolioAlertsForOwner(ownerId, year, month);

  res.json({
    totalCompanies: companies.length,
    activeCompanies,
    monitoringCompanies,
    pendingEntriesCompanies,
    criticalIndicatorsCount,
    overdueGoalsCount,
    pendingActionsCount,
    goalsAchievedPercent: totalGoals > 0 ? Math.round((achievedGoals / totalGoals) * 100) : 0,
    upcomingMeetings: upcomingMeetings.map((m) => ({
      id: m.id,
      companyId: m.company_id,
      companyName: m.trade_name,
      isDemo: Boolean(m.is_demo),
      title: m.title,
      date: m.date,
    })),
    attentionCompanies,
    recentActivities: recentActivities.map((a) => ({
      id: a.id,
      companyId: a.company_id,
      companyName: a.company_name,
      action: a.action,
      entity: a.entity,
      summary: a.summary,
      createdAt: a.created_at,
    })),
    alerts,
  });
});

// =============================
// COMPANIES CRUD & CONSULTING TYPES
// =============================
function mapCompanyRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    ownerId: r.owner_id,
    legalName: r.legal_name,
    tradeName: r.trade_name,
    cnpj: r.cnpj || '',
    logoUrl: r.logo_url || '',
    segment: r.segment || '',
    taxRegime: r.tax_regime || 'Lucro Presumido',
    contactName: r.contact_name || '',
    phone: r.phone || '',
    email: r.email || '',
    city: r.city || '',
    state: r.state || '',
    consultingStartDate: r.consulting_start_date || '',
    consultingTypes: safeJson<string[]>(r.consulting_types_json, []),
    monitoringFrequency: r.monitoring_frequency || 'Mensal',
    description: r.description || '',
    notes: r.notes || '',
    status: r.status || 'ativo',
    isDemo: Boolean(r.is_demo),
    usarBsc: Boolean(r.usar_bsc),
    mission: r.mission || '',
    vision: r.vision || '',
    valuesText: r.values_text || '',
    archivedAt: r.archived_at || null,
    createdAt: r.created_at,
  };
}

apiRouter.get('/consulting-types', requireAuth, (req: AuthRequest, res) => {
  const rows = db
    .prepare(`SELECT id, name FROM consulting_types WHERE owner_id = ? ORDER BY name ASC`)
    .all(req.user!.id);
  res.json(rows);
});

apiRouter.post('/consulting-types', requireAuth, (req: AuthRequest, res) => {
  const name = String(req.body?.name || '').trim();
  if (name.length < 2) {
    res.status(400).json({ error: 'Informe um nome válido para o tipo de consultoria.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO consulting_types (owner_id, name) VALUES (?, ?)`).run(
    req.user!.id,
    name
  );
  const rows = db
    .prepare(`SELECT id, name FROM consulting_types WHERE owner_id = ? ORDER BY name ASC`)
    .all(req.user!.id);
  res.status(201).json(rows);
});

apiRouter.get('/companies', requireAuth, (req: AuthRequest, res) => {
  const includeArchived = req.query.includeArchived === '1';
  const rows = db
    .prepare(
      `SELECT * FROM companies WHERE owner_id = ? ${
        includeArchived ? '' : 'AND archived_at IS NULL'
      } ORDER BY is_demo ASC, trade_name ASC`
    )
    .all(req.user!.id) as Record<string, unknown>[];
  res.json(rows.map(mapCompanyRow));
});

const safeOptionalUrl = z
  .string()
  .optional()
  .default('')
  .refine(
    (v) => {
      const trimmed = v.trim();
      if (!trimmed) return true;
      return /^https?:\/\//i.test(trimmed) || (trimmed.startsWith('/') && !trimmed.startsWith('//'));
    },
    { message: 'URL de logotipo inválida. Use http://, https:// ou caminho relativo.' }
  );

const safeOptionalEmail = z
  .string()
  .optional()
  .default('')
  .refine(
    (v) => {
      const trimmed = v.trim();
      if (!trimmed) return true;
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    },
    { message: 'Informe um e-mail de contato válido.' }
  );

const companySchema = z.object({
  legalName: z.string().trim().min(2, 'Informe a razão social.'),
  tradeName: z.string().trim().min(2, 'Informe o nome fantasia.'),
  cnpj: z.string().optional().default(''),
  logoUrl: safeOptionalUrl,
  segment: z.string().optional().default(''),
  taxRegime: z.string().optional().default('Lucro Presumido'),
  contactName: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  email: safeOptionalEmail,
  city: z.string().optional().default(''),
  state: z.string().optional().default(''),
  consultingStartDate: z.string().optional().default(''),
  consultingTypes: z.array(z.string()).optional().default([]),
  monitoringFrequency: z.string().optional().default('Mensal'),
  description: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  status: z.enum(['ativo', 'implantacao', 'atencao', 'pausado', 'arquivado']).optional().default('ativo'),
  mission: z.string().optional().default(''),
  vision: z.string().optional().default(''),
  valuesText: z.string().optional().default(''),
  usarBsc: z.boolean().optional().default(false),
  templateId: z.number().int().positive().optional().nullable(),
});

apiRouter.post('/companies', requireAuth, (req: AuthRequest, res) => {
  const parsed = companySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO companies (
        owner_id, legal_name, trade_name, cnpj, logo_url, segment, tax_regime,
        contact_name, phone, email, city, state, consulting_start_date,
        consulting_types_json, monitoring_frequency, description, notes, status,
        is_demo, usar_bsc, mission, vision, values_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `)
    .run(
      req.user!.id,
      d.legalName.trim(),
      d.tradeName.trim(),
      d.cnpj.trim(),
      d.logoUrl.trim(),
      d.segment.trim(),
      d.taxRegime,
      d.contactName.trim(),
      d.phone.trim(),
      d.email.trim(),
      d.city.trim(),
      d.state.trim().toUpperCase(),
      d.consultingStartDate || new Date().toISOString().slice(0, 10),
      JSON.stringify(d.consultingTypes),
      d.monitoringFrequency,
      d.description.trim(),
      d.notes.trim(),
      d.status,
      d.usarBsc ? 1 : 0,
      d.mission,
      d.vision,
      d.valuesText
    );
  const companyId = Number(r.lastInsertRowid);
  bootstrapCompanyDefaults(companyId);

  // Create default blank executive dashboard
  db.prepare(
    `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, '[]', 1)`
  ).run(companyId, 'Dashboard Executivo', 'Diretoria', 'Painel principal personalizável da empresa.');

  if (d.templateId) {
    applyTemplateToCompany(d.templateId, req.user!.id, companyId);
  }

  logAudit(req.user!.id, companyId, 'CREATE', 'company', `Empresa cadastrada: ${d.tradeName}`);
  const created = db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as Record<string, unknown>;
  res.status(201).json(mapCompanyRow(created));
});

apiRouter.put('/companies/:companyId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = companySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const current = db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as DbRow;
  const d = parsed.data;
  db.prepare(`
    UPDATE companies SET
      legal_name = ?, trade_name = ?, cnpj = ?, logo_url = ?, segment = ?, tax_regime = ?,
      contact_name = ?, phone = ?, email = ?, city = ?, state = ?, consulting_start_date = ?,
      consulting_types_json = ?, monitoring_frequency = ?, description = ?, notes = ?,
      status = ?, usar_bsc = ?, mission = ?, vision = ?, values_text = ?
    WHERE id = ? AND owner_id = ?
  `).run(
    d.legalName !== undefined ? d.legalName.trim() : current.legal_name,
    d.tradeName !== undefined ? d.tradeName.trim() : current.trade_name,
    d.cnpj !== undefined ? d.cnpj.trim() : current.cnpj,
    d.logoUrl !== undefined ? d.logoUrl.trim() : current.logo_url,
    d.segment !== undefined ? d.segment.trim() : current.segment,
    d.taxRegime ?? current.tax_regime,
    d.contactName !== undefined ? d.contactName.trim() : current.contact_name,
    d.phone !== undefined ? d.phone.trim() : current.phone,
    d.email !== undefined ? d.email.trim() : current.email,
    d.city !== undefined ? d.city.trim() : current.city,
    d.state !== undefined ? d.state.trim().toUpperCase() : current.state,
    d.consultingStartDate ?? current.consulting_start_date,
    d.consultingTypes ? JSON.stringify(d.consultingTypes) : current.consulting_types_json,
    d.monitoringFrequency ?? current.monitoring_frequency,
    d.description !== undefined ? d.description.trim() : current.description,
    d.notes !== undefined ? d.notes.trim() : current.notes,
    d.status ?? current.status,
    d.usarBsc !== undefined ? (d.usarBsc ? 1 : 0) : (current.usar_bsc ?? 0),
    d.mission ?? current.mission,
    d.vision ?? current.vision,
    d.valuesText ?? current.values_text,
    companyId,
    req.user!.id
  );
  logAudit(req.user!.id, companyId, 'UPDATE', 'company', `Cadastro da empresa atualizado.`);
  const updated = db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as Record<string, unknown>;
  res.json(mapCompanyRow(updated));
});

apiRouter.post('/companies/:companyId/archive', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const restore = Boolean(req.body?.restore);
  db.prepare(
    `UPDATE companies SET archived_at = ?, status = ? WHERE id = ? AND owner_id = ?`
  ).run(restore ? null : new Date().toISOString(), restore ? 'ativo' : 'arquivado', companyId, req.user!.id);
  logAudit(
    req.user!.id,
    companyId,
    restore ? 'RESTORE' : 'ARCHIVE',
    'company',
    restore ? 'Empresa restaurada.' : 'Empresa arquivada (histórico preservado).'
  );
  res.json({ ok: true });
});

apiRouter.delete('/companies/:companyId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const existing = db
    .prepare(`SELECT id, trade_name FROM companies WHERE id = ? AND owner_id = ?`)
    .get(companyId, req.user!.id) as { id: number; trade_name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  try {
    db.exec('BEGIN');
    db.prepare(`UPDATE audit_logs SET company_id = NULL WHERE company_id = ? AND owner_id = ?`).run(
      companyId,
      req.user!.id
    );
    db.prepare(`DELETE FROM companies WHERE id = ? AND owner_id = ?`).run(companyId, req.user!.id);
    logAudit(
      req.user!.id,
      null,
      'DELETE',
      'company',
      `Empresa excluída permanentemente: ${existing.trade_name}`
    );
    db.exec('COMMIT');
    res.json({ ok: true, deletedId: companyId });
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if not in transaction
    }
    console.error('[DELETE /companies/:companyId] failed:', err);
    res.status(500).json({
      error: 'Não foi possível excluir a empresa. Tente novamente.',
    });
  }
});

// =============================
// CATEGORIES & DEPARTMENTS
// =============================
apiRouter.get('/companies/:companyId/categories', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT id, company_id as companyId, name, color FROM indicator_categories WHERE company_id = ? ORDER BY name ASC`)
    .all(companyId);
  res.json(rows);
});

apiRouter.post('/companies/:companyId/categories', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const name = String(req.body?.name || '').trim();
  const color = String(req.body?.color || '#6366F1').trim();
  if (name.length < 2) {
    res.status(400).json({ error: 'Nome da categoria muito curto.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO indicator_categories (company_id, name, color) VALUES (?, ?, ?)`).run(
    companyId,
    name,
    color
  );
  const rows = db
    .prepare(`SELECT id, company_id as companyId, name, color FROM indicator_categories WHERE company_id = ? ORDER BY name ASC`)
    .all(companyId);
  res.status(201).json(rows);
});

apiRouter.get('/companies/:companyId/departments', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT id, company_id as companyId, name, manager FROM departments WHERE company_id = ? ORDER BY name ASC`)
    .all(companyId);
  res.json(rows);
});

apiRouter.post('/companies/:companyId/departments', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const name = String(req.body?.name || '').trim();
  const manager = String(req.body?.manager || '').trim();
  if (name.length < 2) {
    res.status(400).json({ error: 'Informe o nome do departamento.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO departments (company_id, name, manager) VALUES (?, ?, ?)`).run(
    companyId,
    name,
    manager
  );
  const rows = db
    .prepare(`SELECT id, company_id as companyId, name, manager FROM departments WHERE company_id = ? ORDER BY name ASC`)
    .all(companyId);
  res.status(201).json(rows);
});

// =============================
// INDICATORS & FORMULAS
// =============================
function mapIndicatorRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    companyId: r.company_id,
    code: r.code,
    name: r.name,
    description: r.description || '',
    category: r.category,
    department: r.department || '',
    perspective: r.perspective,
    objectiveId: r.objective_id ?? null,
    unit: r.unit,
    customUnit: r.custom_unit || '',
    type: r.type,
    formula: r.formula || '',
    aggregation: r.aggregation || 'sum',
    frequency: r.frequency || 'mensal',
    source: r.source || '',
    ownerName: r.owner_name || '',
    referenceValue: r.reference_value ?? null,
    targetValue: r.target_value ?? null,
    targetRangeMin: r.target_range_min ?? null,
    targetRangeMax: r.target_range_max ?? null,
    performanceBands: safeJson(r.performance_bands_json, {}),
    direction: r.direction || 'higher_better',
    decimals: r.decimals ?? 2,
    notes: r.notes || '',
    status: r.status || 'ativo',
    sortOrder: r.sort_order ?? 0,
  };
}

apiRouter.get('/companies/:companyId/indicators', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(
      `SELECT * FROM indicators WHERE company_id = ? AND archived_at IS NULL ORDER BY sort_order ASC, id ASC`
    )
    .all(companyId) as Record<string, unknown>[];
  res.json(rows.map(mapIndicatorRow));
});

const indicatorSchema = z.object({
  code: z.string().min(2).max(40).optional(),
  name: z.string().min(2, 'Informe o nome do indicador.').max(140),
  description: z.string().optional().default(''),
  category: z.string().optional().default('Financeiros'),
  department: z.string().optional().default('Financeiro'),
  perspective: z.enum(['financeira', 'clientes', 'processos', 'aprendizado']).optional().default('financeira'),
  objectiveId: z.number().int().positive().nullable().optional().default(null),
  unit: z
    .enum(['currency', 'percent', 'integer', 'decimal', 'days', 'hours', 'units', 'index', 'custom'])
    .optional()
    .default('currency'),
  customUnit: z.string().optional().default(''),
  type: z
    .enum(['manual', 'calculated', 'accumulated', 'comparative', 'progress'])
    .optional()
    .default('manual'),
  formula: z.string().optional().default(''),
  aggregation: z
    .enum(['sum', 'avg', 'last', 'min', 'max', 'formula_recalc'])
    .optional()
    .default('sum'),
  frequency: z.enum(['mensal', 'semanal', 'trimestral', 'anual']).optional().default('mensal'),
  source: z.string().optional().default(''),
  ownerName: z.string().optional().default(''),
  referenceValue: z.number().nullable().optional().default(null),
  targetValue: z.number().nullable().optional().default(null),
  targetRangeMin: z.number().nullable().optional().default(null),
  targetRangeMax: z.number().nullable().optional().default(null),
  performanceBands: z.record(z.string(), z.number().optional()).optional().default({}),
  direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better'),
  decimals: z.number().int().min(0).max(4).optional().default(2),
  notes: z.string().optional().default(''),
  status: z.enum(['ativo', 'inativo']).optional().default('ativo'),
});

function slugCode(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28);
  return base || `IND_${Date.now().toString(36).toUpperCase()}`;
}

apiRouter.post('/companies/:companyId/indicators', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = indicatorSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  let code = (d.code ? slugCode(d.code) : slugCode(d.name));
  // Ensure unique code within company
  const existingCodes = (
    db
      .prepare(`SELECT code, formula, type FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
      .all(companyId) as { code: string; formula: string; type: string }[]
  );
  const codeSet = new Set(existingCodes.map((x) => x.code));
  if (codeSet.has(code)) {
    code = `${code}_${Math.floor(Math.random() * 90 + 10)}`;
  }

  if (d.type !== 'manual' && d.formula.trim()) {
    const check = validateFormula(code, d.formula, existingCodes);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
  }

  const agg =
    d.unit === 'percent' && d.aggregation === 'sum'
      ? d.formula.trim()
        ? 'formula_recalc'
        : 'avg'
      : d.aggregation;

  const maxSort = (
    db.prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`).get(companyId) as {
      m: number;
    }
  ).m;

  const r = db
    .prepare(`
      INSERT INTO indicators (
        company_id, code, name, description, category, department, perspective, objective_id,
        unit, custom_unit, type, formula, aggregation, frequency, source, owner_name,
        reference_value, target_value, target_range_min, target_range_max,
        performance_bands_json, direction, decimals, notes, status, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      code,
      d.name.trim(),
      d.description,
      d.category,
      d.department,
      d.perspective,
      d.objectiveId,
      d.unit,
      d.customUnit,
      d.type,
      d.formula.trim(),
      agg,
      d.frequency,
      d.source,
      d.ownerName,
      d.referenceValue,
      d.targetValue,
      d.targetRangeMin,
      d.targetRangeMax,
      JSON.stringify(d.performanceBands),
      d.direction,
      d.decimals,
      d.notes,
      d.status,
      maxSort + 1
    );

  if (d.formula.trim()) {
    recalculateCompanyFormulas(companyId);
  }
  logAudit(req.user!.id, companyId, 'CREATE', 'indicator', `Indicador criado: ${d.name}`);
  const created = db
    .prepare(`SELECT * FROM indicators WHERE id = ?`)
    .get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json(mapIndicatorRow(created));
});

apiRouter.post('/companies/:companyId/indicators/import-library', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const codes = Array.isArray(req.body?.codes) ? (req.body.codes as string[]) : [];
  if (codes.length === 0) {
    res.status(400).json({ error: 'Selecione ao menos um indicador da biblioteca.' });
    return;
  }
  const existing = new Set(
    (
      db
        .prepare(`SELECT code FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
        .all(companyId) as { code: string }[]
    ).map((r) => r.code)
  );
  let maxSort = (
    db.prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`).get(companyId) as {
      m: number;
    }
  ).m;

  const ins = db.prepare(`
    INSERT INTO indicators (
      company_id, code, name, description, category, department, perspective,
      unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
  `);

  let added = 0;
  for (const code of codes) {
    if (existing.has(code)) continue;
    const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
    if (!spec) continue;
    maxSort++;
    ins.run(
      companyId,
      spec.code,
      spec.name,
      spec.description,
      spec.category,
      spec.department,
      spec.perspective,
      spec.unit,
      spec.type,
      spec.formula,
      spec.aggregation,
      spec.source,
      spec.direction,
      spec.decimals,
      maxSort
    );
    added++;
  }
  if (added > 0) {
    recalculateCompanyFormulas(companyId);
    logAudit(req.user!.id, companyId, 'IMPORT', 'indicator', `${added} indicador(es) importado(s) da biblioteca.`);
  }
  const all = db
    .prepare(`SELECT * FROM indicators WHERE company_id = ? AND archived_at IS NULL ORDER BY sort_order ASC, id ASC`)
    .all(companyId) as Record<string, unknown>[];
  res.json({ added, indicators: all.map(mapIndicatorRow) });
});

apiRouter.put('/companies/:companyId/indicators/:indicatorId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const indicatorId = Number(req.params.indicatorId);
  const current = db
    .prepare(`SELECT * FROM indicators WHERE id = ? AND company_id = ?`)
    .get(indicatorId, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Indicador não encontrado.' });
    return;
  }

  const parsed = indicatorSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const nextFormula = (d.formula ?? String(current.formula || '')).trim();
  const nextType = d.type ?? String(current.type);

  if (nextType !== 'manual' && nextFormula) {
    const existing = db
      .prepare(`SELECT code, formula, type FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
      .all(companyId) as { code: string; formula: string; type: string }[];
    const check = validateFormula(String(current.code), nextFormula, existing);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
  }

  db.prepare(`
    UPDATE indicators SET
      name = ?, description = ?, category = ?, department = ?, perspective = ?, objective_id = ?,
      unit = ?, custom_unit = ?, type = ?, formula = ?, aggregation = ?, frequency = ?, source = ?,
      owner_name = ?, reference_value = ?, target_value = ?, target_range_min = ?, target_range_max = ?,
      performance_bands_json = ?, direction = ?, decimals = ?, notes = ?, status = ?
    WHERE id = ? AND company_id = ?
  `).run(
    d.name ?? current.name,
    d.description ?? current.description,
    d.category ?? current.category,
    d.department ?? current.department,
    d.perspective ?? current.perspective,
    d.objectiveId !== undefined ? d.objectiveId : current.objective_id,
    d.unit ?? current.unit,
    d.customUnit ?? current.custom_unit,
    nextType,
    nextFormula,
    d.aggregation ?? current.aggregation,
    d.frequency ?? current.frequency,
    d.source ?? current.source,
    d.ownerName ?? current.owner_name,
    d.referenceValue !== undefined ? d.referenceValue : current.reference_value,
    d.targetValue !== undefined ? d.targetValue : current.target_value,
    d.targetRangeMin !== undefined ? d.targetRangeMin : current.target_range_min,
    d.targetRangeMax !== undefined ? d.targetRangeMax : current.target_range_max,
    d.performanceBands ? JSON.stringify(d.performanceBands) : current.performance_bands_json,
    d.direction ?? current.direction,
    d.decimals ?? current.decimals,
    d.notes ?? current.notes,
    d.status ?? current.status,
    indicatorId,
    companyId
  );

  // Keep linked active Goals synchronized with Indicator target (single source of truth)
  if (d.targetValue !== undefined && d.targetValue !== null && Number.isFinite(d.targetValue)) {
    const linkedGoals = db
      .prepare(
        `SELECT id, initial_value, current_value, target_value, range_min, range_max, direction
         FROM goals WHERE company_id = ? AND indicator_id = ? AND archived_at IS NULL`
      )
      .all(companyId, indicatorId) as {
      id: number;
      initial_value: number;
      current_value: number | null;
      target_value: number;
      range_min: number | null;
      range_max: number | null;
      direction: 'higher_better' | 'lower_better' | 'target_range';
    }[];

    for (const lg of linkedGoals) {
      if (Math.abs(lg.target_value - d.targetValue) > 0.0001) {
        const prog = calculateGoalProgress({
          initialValue: lg.initial_value,
          currentValue: lg.current_value,
          targetValue: d.targetValue,
          rangeMin: lg.range_min,
          rangeMax: lg.range_max,
          direction: lg.direction,
        });
        db.prepare(
          `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          lg.id,
          companyId,
          lg.target_value,
          d.targetValue,
          lg.current_value,
          lg.current_value,
          'Sincronizado via atualização de meta do indicador'
        );
        db.prepare(
          `UPDATE goals SET target_value = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`
        ).run(d.targetValue, prog.status, lg.id, companyId);
      }
    }
  }

  recalculateCompanyFormulas(companyId);
  logAudit(req.user!.id, companyId, 'UPDATE', 'indicator', `Indicador atualizado: ${d.name ?? current.name}`);
  const updated = db.prepare(`SELECT * FROM indicators WHERE id = ?`).get(indicatorId) as Record<string, unknown>;
  res.json(mapIndicatorRow(updated));
});

apiRouter.delete('/companies/:companyId/indicators/:indicatorId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const indicatorId = Number(req.params.indicatorId);
  db.prepare(`UPDATE indicators SET archived_at = datetime('now'), status = 'inativo' WHERE id = ? AND company_id = ?`).run(
    indicatorId,
    companyId
  );
  logAudit(req.user!.id, companyId, 'ARCHIVE', 'indicator', `Indicador arquivado (#${indicatorId}).`);
  res.json({ ok: true });
});

// =============================
// MONTHLY ENTRIES (LANÇAMENTOS)
// =============================
apiRouter.get('/companies/:companyId/entries', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const year = req.query.year ? Number(req.query.year) : null;
  const includePrevYear = req.query.includePrevYear === '1';

  let rows: Record<string, unknown>[];
  if (year && includePrevYear) {
    rows = db
      .prepare(
        `SELECT * FROM monthly_entries WHERE company_id = ? AND year IN (?, ?) ORDER BY year ASC, month ASC`
      )
      .all(companyId, year - 1, year) as Record<string, unknown>[];
  } else if (year) {
    rows = db
      .prepare(
        `SELECT * FROM monthly_entries WHERE company_id = ? AND year = ? ORDER BY month ASC`
      )
      .all(companyId, year) as Record<string, unknown>[];
  } else {
    rows = db
      .prepare(`SELECT * FROM monthly_entries WHERE company_id = ? ORDER BY year ASC, month ASC`)
      .all(companyId) as Record<string, unknown>[];
  }

  res.json(
    rows.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      indicatorId: r.indicator_id,
      year: r.year,
      month: r.month,
      value: r.value ?? null,
      source: r.source || '',
      notes: r.notes || '',
      isCalculated: Boolean(r.is_calculated),
      updatedAt: r.updated_at,
    }))
  );
});

const batchEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        indicatorId: z.number().int().positive(),
        year: z.number().int().min(2000).max(2100),
        month: z.number().int().min(1).max(12),
        value: z.number().nullable(),
        source: z.string().optional(),
        notes: z.string().optional(),
      })
    )
    .min(1),
});

apiRouter.post('/companies/:companyId/entries/batch', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = batchEntriesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Lançamentos inválidos.' });
    return;
  }

  // Block manual edits on calculated indicators
  const indRows = db
    .prepare(`SELECT id, type, formula FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
    .all(companyId) as { id: number; type: string; formula: string }[];
  const indMap = new Map(indRows.map((i) => [i.id, i]));

  const affectedYears = new Set<number>();
  const upsert = db.prepare(`
    INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
    ON CONFLICT(company_id, indicator_id, year, month)
    DO UPDATE SET
      value = excluded.value,
      source = CASE WHEN excluded.source != '' THEN excluded.source ELSE monthly_entries.source END,
      notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE monthly_entries.notes END,
      is_calculated = 0,
      updated_at = datetime('now')
  `);
  const insertHist = db.prepare(`
    INSERT INTO entry_history (company_id, indicator_id, year, month, old_value, new_value, changed_by, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let savedCount = 0;
  for (const item of parsed.data.entries) {
    const ind = indMap.get(item.indicatorId);
    if (!ind) continue;
    if (ind.type === 'calculated' && ind.formula.trim()) {
      continue; // Locked calculated indicator
    }
    const prev = db
      .prepare(
        `SELECT value FROM monthly_entries WHERE company_id = ? AND indicator_id = ? AND year = ? AND month = ?`
      )
      .get(companyId, item.indicatorId, item.year, item.month) as { value: number | null } | undefined;

    upsert.run(
      companyId,
      item.indicatorId,
      item.year,
      item.month,
      item.value,
      item.source ?? '',
      item.notes ?? ''
    );
    insertHist.run(
      companyId,
      item.indicatorId,
      item.year,
      item.month,
      prev?.value ?? null,
      item.value,
      req.user!.name,
      item.notes ?? ''
    );
    affectedYears.add(item.year);
    savedCount++;
  }

  if (affectedYears.size > 0) {
    recalculateCompanyFormulas(companyId, Array.from(affectedYears));
    // Also sync goals linked to indicators with latest month value
    syncCompanyGoalsFromEntries(companyId);
    logAudit(
      req.user!.id,
      companyId,
      'UPSERT',
      'monthly_entries',
      `${savedCount} lançamento(s) confirmado(s) e fórmulas recalculadas.`
    );
  }

  const yearsArr = Array.from(affectedYears);
  const refreshed = db
    .prepare(
      `SELECT * FROM monthly_entries WHERE company_id = ? AND year IN (${yearsArr.map(() => '?').join(',') || '0'})`
    )
    .all(companyId, ...yearsArr) as Record<string, unknown>[];

  res.json({
    savedCount,
    entries: refreshed.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      indicatorId: r.indicator_id,
      year: r.year,
      month: r.month,
      value: r.value ?? null,
      source: r.source || '',
      notes: r.notes || '',
      isCalculated: Boolean(r.is_calculated),
      updatedAt: r.updated_at,
    })),
  });
});

apiRouter.get('/companies/:companyId/entries/history', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const indicatorIdParam = req.query.indicatorId ? Number(req.query.indicatorId) : null;
  if (indicatorIdParam !== null && (!Number.isInteger(indicatorIdParam) || indicatorIdParam <= 0)) {
    res.status(400).json({ error: 'ID de indicador inválido.' });
    return;
  }
  const rows = indicatorIdParam
    ? db
        .prepare(`
          SELECT h.id, h.company_id as companyId, h.indicator_id as indicatorId,
                 i.name as indicatorName, h.year, h.month, h.old_value as oldValue,
                 h.new_value as newValue, h.changed_by as changedBy, h.notes, h.created_at as createdAt
          FROM entry_history h
          LEFT JOIN indicators i ON i.id = h.indicator_id
          WHERE h.company_id = ? AND h.indicator_id = ?
          ORDER BY h.id DESC
          LIMIT 80
        `)
        .all(companyId, indicatorIdParam)
    : db
        .prepare(`
          SELECT h.id, h.company_id as companyId, h.indicator_id as indicatorId,
                 i.name as indicatorName, h.year, h.month, h.old_value as oldValue,
                 h.new_value as newValue, h.changed_by as changedBy, h.notes, h.created_at as createdAt
          FROM entry_history h
          LEFT JOIN indicators i ON i.id = h.indicator_id
          WHERE h.company_id = ?
          ORDER BY h.id DESC
          LIMIT 80
        `)
        .all(companyId);
  res.json(rows);
});

function recomputeGoalSummary(goalId: number, companyId: number): { currentValue: number | null; status: string } | null {
  const g = db
    .prepare(`SELECT * FROM goals WHERE id = ? AND company_id = ?`)
    .get(goalId, companyId) as {
    id: number;
    indicator_id: number | null;
    initial_value: number;
    current_value: number | null;
    target_value: number;
    range_min: number | null;
    range_max: number | null;
    start_date: string;
    tracking_mode: string;
    direction: 'higher_better' | 'lower_better' | 'target_range';
  } | undefined;
  if (!g) return null;

  const manualRows = db
    .prepare(
      `SELECT year, month, value FROM goal_monthly_progress
       WHERE goal_id = ? AND company_id = ? AND value IS NOT NULL
       ORDER BY year ASC, month ASC`
    )
    .all(goalId, companyId) as { year: number; month: number; value: number }[];

  const merged = new Map<string, { year: number; month: number; value: number }>();

  if (g.indicator_id) {
    const indRows = db
      .prepare(
        `SELECT year, month, value FROM monthly_entries
         WHERE company_id = ? AND indicator_id = ? AND value IS NOT NULL
         ORDER BY year ASC, month ASC`
      )
      .all(companyId, g.indicator_id) as { year: number; month: number; value: number }[];
    for (const r of indRows) {
      merged.set(`${r.year}-${String(r.month).padStart(2, '0')}`, r);
    }
  }
  for (const r of manualRows) {
    merged.set(`${r.year}-${String(r.month).padStart(2, '0')}`, r);
  }

  const ordered = Array.from(merged.values()).sort((a, b) =>
    a.year !== b.year ? a.year - b.year : a.month - b.month
  );

  // Filter from start_date month onward if start_date is set
  let startYmIdx: number | null = null;
  if (g.start_date) {
    const m = /^(\d{4})-(\d{2})/.exec(g.start_date.trim());
    if (m) {
      startYmIdx = Number(m[1]) * 12 + (Number(m[2]) - 1);
    }
  }
  const activePoints =
    startYmIdx !== null
      ? ordered.filter((p) => p.year * 12 + (p.month - 1) >= startYmIdx!)
      : ordered;

  if (activePoints.length === 0) {
    return { currentValue: g.current_value, status: 'atencao' };
  }

  const mode = g.tracking_mode || 'snapshot';
  let computedCurrent: number;
  if (mode === 'cumulative') {
    const sum = activePoints.reduce((acc, p) => acc + p.value, 0);
    computedCurrent = Number((g.initial_value + sum).toFixed(4));
  } else if (mode === 'average') {
    const sum = activePoints.reduce((acc, p) => acc + p.value, 0);
    computedCurrent = Number((sum / activePoints.length).toFixed(4));
  } else {
    computedCurrent = activePoints[activePoints.length - 1].value;
  }

  const prog = calculateGoalProgress({
    initialValue: g.initial_value,
    currentValue: computedCurrent,
    targetValue: g.target_value,
    rangeMin: g.range_min,
    rangeMax: g.range_max,
    direction: g.direction,
  });

  db.prepare(
    `UPDATE goals SET current_value = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`
  ).run(computedCurrent, prog.status, goalId, companyId);

  return { currentValue: computedCurrent, status: prog.status };
}

function syncCompanyGoalsFromEntries(companyId: number): void {
  const goals = db
    .prepare(`SELECT id FROM goals WHERE company_id = ? AND archived_at IS NULL AND indicator_id IS NOT NULL`)
    .all(companyId) as { id: number }[];

  for (const g of goals) {
    recomputeGoalSummary(g.id, companyId);
  }
}

// =============================
// CUSTOM DASHBOARDS
// =============================
apiRouter.get('/companies/:companyId/dashboards', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT * FROM dashboards WHERE company_id = ? ORDER BY is_default DESC, id ASC`)
    .all(companyId) as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      name: r.name,
      department: r.department || 'Executivo',
      description: r.description || '',
      widgets: safeJson(r.widgets_json, []),
      isDefault: Boolean(r.is_default),
      updatedAt: r.updated_at,
    }))
  );
});

apiRouter.post('/companies/:companyId/dashboards', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const name = String(req.body?.name || '').trim();
  if (name.length < 2) {
    res.status(400).json({ error: 'Informe o nome do dashboard.' });
    return;
  }
  const department = String(req.body?.department || 'Diretoria').trim();
  const description = String(req.body?.description || '').trim();
  const widgets = Array.isArray(req.body?.widgets) ? req.body.widgets : [];
  const r = db
    .prepare(
      `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 0)`
    )
    .run(companyId, name, department, description, JSON.stringify(widgets));
  logAudit(req.user!.id, companyId, 'CREATE', 'dashboard', `Dashboard criado: ${name}`);
  const row = db.prepare(`SELECT * FROM dashboards WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json({
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    department: row.department,
    description: row.description,
    widgets: safeJson(row.widgets_json, []),
    isDefault: Boolean(row.is_default),
    updatedAt: row.updated_at,
  });
});

apiRouter.put('/companies/:companyId/dashboards/:dashboardId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const dashboardId = Number(req.params.dashboardId);
  const current = db
    .prepare(`SELECT * FROM dashboards WHERE id = ? AND company_id = ?`)
    .get(dashboardId, companyId) as Record<string, unknown> | undefined;
  if (!current) {
    res.status(404).json({ error: 'Dashboard não encontrado.' });
    return;
  }
  const name = req.body?.name !== undefined ? String(req.body.name).trim() : String(current.name);
  const department =
    req.body?.department !== undefined ? String(req.body.department).trim() : String(current.department);
  const description =
    req.body?.description !== undefined ? String(req.body.description).trim() : String(current.description);
  const widgetsJson = Array.isArray(req.body?.widgets)
    ? JSON.stringify(req.body.widgets)
    : String(current.widgets_json);

  db.prepare(
    `UPDATE dashboards SET name = ?, department = ?, description = ?, widgets_json = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`
  ).run(name, department, description, widgetsJson, dashboardId, companyId);

  logAudit(req.user!.id, companyId, 'UPDATE', 'dashboard', `Layout do dashboard salvo: ${name}`);
  const updated = db.prepare(`SELECT * FROM dashboards WHERE id = ?`).get(dashboardId) as Record<string, unknown>;
  res.json({
    id: updated.id,
    companyId: updated.company_id,
    name: updated.name,
    department: updated.department,
    description: updated.description,
    widgets: safeJson(updated.widgets_json, []),
    isDefault: Boolean(updated.is_default),
    updatedAt: updated.updated_at,
  });
});

apiRouter.delete('/companies/:companyId/dashboards/:dashboardId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const dashboardId = Number(req.params.dashboardId);
  db.prepare(`DELETE FROM dashboards WHERE id = ? AND company_id = ?`).run(dashboardId, companyId);
  res.json({ ok: true });
});

// Clone dashboard model to another company WITHOUT copying financial values
apiRouter.post('/companies/:companyId/dashboards/:dashboardId/clone', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const targetCompanyId = Number(req.body?.targetCompanyId);
  if (!Number.isInteger(targetCompanyId) || !assertCompanyOwnership(targetCompanyId, req.user!.id)) {
    res.status(403).json({ error: 'Empresa de destino inválida.' });
    return;
  }
  const sourceDash = db
    .prepare(`SELECT * FROM dashboards WHERE id = ? AND company_id = ?`)
    .get(Number(req.params.dashboardId), companyId) as DbRow | undefined;
  if (!sourceDash) {
    res.status(404).json({ error: 'Dashboard de origem não encontrado.' });
    return;
  }

  // Map source indicator IDs -> codes -> target company indicator IDs (structure only!)
  const sourceInds = db
    .prepare(`SELECT id, code FROM indicators WHERE company_id = ?`)
    .all(companyId) as { id: number; code: string }[];
  const targetInds = db
    .prepare(`SELECT id, code FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
    .all(targetCompanyId) as { id: number; code: string }[];
  const sourceCodeById = new Map(sourceInds.map((i) => [i.id, i.code]));
  const targetIdByCode = new Map(targetInds.map((i) => [i.code, i.id]));

  const sourceWidgets = safeJson<{ indicatorIds?: number[]; [k: string]: unknown }[]>(
    sourceDash.widgets_json,
    []
  );
  const clonedWidgets = sourceWidgets.map((w, idx) => ({
    ...w,
    id: `w-clone-${Date.now()}-${idx}`,
    indicatorIds: (w.indicatorIds || [])
      .map((id) => {
        const code = sourceCodeById.get(id);
        return code ? targetIdByCode.get(code) : undefined;
      })
      .filter((x): x is number => typeof x === 'number'),
  }));

  const r = db
    .prepare(
      `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 0)`
    )
    .run(
      targetCompanyId,
      `${sourceDash.name} (Modelo)`,
      sourceDash.department,
      sourceDash.description,
      JSON.stringify(clonedWidgets)
    );
  logAudit(
    req.user!.id,
    targetCompanyId,
    'CLONE',
    'dashboard',
    `Modelo de dashboard "${sourceDash.name}" replicado sem dados de resultados.`
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

// =============================
// DIAGNOSTICS
// =============================
function mapDiagnosticRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    companyId: r.company_id,
    title: r.title,
    description: r.description || '',
    kind: r.kind || 'problema',
    area: r.area || '',
    perspective: r.perspective || 'financeira',
    cause: r.cause || '',
    impact: r.impact ?? 3,
    gravity: r.gravity ?? 3,
    urgency: r.urgency ?? 3,
    priority: r.priority || 'alta',
    evidences: r.evidences || '',
    notes: r.notes || '',
    identifiedDate: r.identified_date,
    status: r.status || 'aberto',
    attachments: safeJson(r.attachments_json, []),
    mindMapNodeId: r.mind_map_node_id || null,
    indicatorId: r.indicator_id ? Number(r.indicator_id) : null,
    createdAt: r.created_at,
  };
}

apiRouter.get('/companies/:companyId/diagnostics', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT * FROM diagnostics WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`)
    .all(companyId) as Record<string, unknown>[];
  res.json(rows.map(mapDiagnosticRow));
});

const diagnosticSchema = z.object({
  title: z.string().min(2, 'Informe o título do diagnóstico.'),
  description: z.string().optional().default(''),
  kind: z.enum(['problema', 'oportunidade', 'atencao']).optional().default('problema'),
  area: z.string().optional().default('Financeiro'),
  perspective: z.enum(['financeira', 'clientes', 'processos', 'aprendizado']).optional().default('financeira'),
  cause: z.string().optional().default(''),
  impact: z.number().int().min(1).max(5).optional().default(3),
  gravity: z.number().int().min(1).max(5).optional().default(3),
  urgency: z.number().int().min(1).max(5).optional().default(3),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta'),
  evidences: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  identifiedDate: z.string().optional(),
  status: z.enum(['aberto', 'em_analise', 'em_tratamento', 'resolvido']).optional().default('aberto'),
  attachments: z.array(z.object({ name: z.string(), note: z.string().optional().default('') })).optional().default([]),
  mindMapNodeId: z.string().nullable().optional().default(null),
  indicatorId: z.number().int().positive().nullable().optional().default(null),
});

apiRouter.post('/companies/:companyId/diagnostics', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = diagnosticSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO diagnostics (
        company_id, title, description, kind, area, perspective, cause,
        impact, gravity, urgency, priority, evidences, notes, identified_date,
        status, attachments_json, mind_map_node_id, indicator_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.title.trim(),
      d.description,
      d.kind,
      d.area,
      d.perspective,
      d.cause,
      d.impact,
      d.gravity,
      d.urgency,
      d.priority,
      d.evidences,
      d.notes,
      d.identifiedDate || new Date().toISOString().slice(0, 10),
      d.status,
      JSON.stringify(d.attachments),
      d.mindMapNodeId,
      d.indicatorId
    );
  logAudit(req.user!.id, companyId, 'CREATE', 'diagnostic', `Diagnóstico registrado: ${d.title}`);
  const row = db.prepare(`SELECT * FROM diagnostics WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapDiagnosticRow(row));
});

apiRouter.put('/companies/:companyId/diagnostics/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const current = db
    .prepare(`SELECT * FROM diagnostics WHERE id = ? AND company_id = ?`)
    .get(id, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Diagnóstico não encontrado.' });
    return;
  }
  const parsed = diagnosticSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE diagnostics SET
      title = ?, description = ?, kind = ?, area = ?, perspective = ?, cause = ?,
      impact = ?, gravity = ?, urgency = ?, priority = ?, evidences = ?, notes = ?,
      identified_date = ?, status = ?, attachments_json = ?, indicator_id = ?
    WHERE id = ? AND company_id = ?
  `).run(
    d.title ?? current.title,
    d.description ?? current.description,
    d.kind ?? current.kind,
    d.area ?? current.area,
    d.perspective ?? current.perspective,
    d.cause ?? current.cause,
    d.impact ?? current.impact,
    d.gravity ?? current.gravity,
    d.urgency ?? current.urgency,
    d.priority ?? current.priority,
    d.evidences ?? current.evidences,
    d.notes ?? current.notes,
    d.identifiedDate ?? current.identified_date,
    d.status ?? current.status,
    d.attachments ? JSON.stringify(d.attachments) : current.attachments_json,
    d.indicatorId !== undefined ? d.indicatorId : current.indicator_id,
    id,
    companyId
  );
  const updated = db.prepare(`SELECT * FROM diagnostics WHERE id = ?`).get(id) as Record<string, unknown>;
  res.json(mapDiagnosticRow(updated));
});

apiRouter.delete('/companies/:companyId/diagnostics/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`UPDATE diagnostics SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    Number(req.params.id),
    companyId
  );
  res.json({ ok: true });
});

// =============================
// MIND MAPS (MULTI-MAP, VERSIONING & BSC TRANSFORMATION)
// =============================
function mapMindMapRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    description: row.description || '',
    purpose: row.purpose || '',
    layoutMode: (row.layout_mode as string) || 'free',
    layoutType: (row.layout_type as string) || 'radial',
    viewport: safeJson(row.viewport_json, { x: 0, y: 0, zoom: 0.85 }),
    nodes: safeJson(row.nodes_json, []),
    edges: safeJson(row.edges_json, []),
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at || row.updated_at,
    updatedAt: row.updated_at,
  };
}

// Legacy single-map endpoints kept for backward compatibility
apiRouter.get('/companies/:companyId/mindmap', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  let row = db
    .prepare(`SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
    .get(companyId) as Record<string, unknown> | undefined;
  if (!row) {
    bootstrapCompanyDefaults(companyId);
    row = db
      .prepare(`SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
      .get(companyId) as Record<string, unknown>;
  }
  res.json(mapMindMapRow(row));
});

apiRouter.put('/companies/:companyId/mindmap', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const nodes = Array.isArray(req.body?.nodes) ? req.body.nodes : [];
  const edges = Array.isArray(req.body?.edges) ? req.body.edges : [];
  const name = String(req.body?.name || 'Mapa Mental de Diagnóstico BSC').trim();

  const existing = db
    .prepare(`SELECT id FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
    .get(companyId) as { id: number } | undefined;
  if (existing) {
    db.prepare(
      `UPDATE mind_maps SET name = ?, nodes_json = ?, edges_json = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(name, JSON.stringify(nodes), JSON.stringify(edges), existing.id);
  } else {
    db.prepare(
      `INSERT INTO mind_maps (company_id, name, nodes_json, edges_json, created_at) VALUES (?, ?, ?, ?, datetime('now'))`
    ).run(companyId, name, JSON.stringify(nodes), JSON.stringify(edges));
  }
  const updated = db
    .prepare(`SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
    .get(companyId) as Record<string, unknown>;
  res.json(mapMindMapRow(updated));
});

// Multi-map endpoints
apiRouter.get('/companies/:companyId/mindmaps', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  let rows = db
    .prepare(`SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`)
    .all(companyId) as Record<string, unknown>[];
  if (rows.length === 0) {
    bootstrapCompanyDefaults(companyId);
    rows = db
      .prepare(`SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`)
      .all(companyId) as Record<string, unknown>[];
  }
  res.json(rows.map(mapMindMapRow));
});

const createMindMapSchema = z.object({
  name: z.string().min(1, 'Informe o nome do mapa mental.').max(140),
  description: z.string().max(500).optional(),
  purpose: z.string().max(240).optional(),
  template: z.enum(['blank', 'bsc']).optional(),
  layoutMode: z.enum(['auto', 'free']).optional(),
  layoutType: z.enum(['radial', 'right', 'left', 'bilateral', 'vertical', 'org', 'tree', 'free']).optional(),
});

apiRouter.post('/companies/:companyId/mindmaps', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = createMindMapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const { name, description, purpose, template, layoutMode, layoutType } = parsed.data;
  const isBsc = template === 'bsc';

  const nodes = isBsc
    ? [
        { id: 'root', label: name.trim(), description: description || 'Mapa estratégico BSC', category: 'root', color: '#0F172A', icon: 'compass', x: 460, y: 260, parentId: null },
        { id: 'persp-fin', label: 'Financeira', description: 'Rentabilidade, margens, caixa e custos.', category: 'perspective', perspective: 'financeira', color: '#6366F1', icon: 'dollar-sign', x: 140, y: 100, parentId: 'root' },
        { id: 'persp-cli', label: 'Clientes e Mercado', description: 'Aquisição, retenção e ticket médio.', category: 'perspective', perspective: 'clientes', color: '#06B6D4', icon: 'users', x: 780, y: 100, parentId: 'root' },
        { id: 'persp-proc', label: 'Processos Internos', description: 'Eficiência operacional, estoque e qualidade.', category: 'perspective', perspective: 'processos', color: '#10B981', icon: 'layers', x: 140, y: 420, parentId: 'root' },
        { id: 'persp-apr', label: 'Aprendizado e Crescimento', description: 'Pessoas, cultura, rituais e tecnologia.', category: 'perspective', perspective: 'aprendizado', color: '#F59E0B', icon: 'sparkles', x: 780, y: 420, parentId: 'root' },
      ]
    : [
        { id: 'root', label: name.trim(), description: description || 'Tópico central — pressione Tab para ramificar.', category: 'root', color: '#0F172A', icon: 'compass', x: 360, y: 240, parentId: null },
      ];

  const edges = isBsc
    ? [
        { id: 'e-root-fin', source: 'root', target: 'persp-fin', edgeStyle: 'bezier' },
        { id: 'e-root-cli', source: 'root', target: 'persp-cli', edgeStyle: 'bezier' },
        { id: 'e-root-proc', source: 'root', target: 'persp-proc', edgeStyle: 'bezier' },
        { id: 'e-root-apr', source: 'root', target: 'persp-apr', edgeStyle: 'bezier' },
      ]
    : [];

  const r = db
    .prepare(
      `INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type, nodes_json, edges_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
    )
    .run(
      companyId,
      name.trim(),
      description || '',
      purpose || '',
      layoutMode || 'free',
      layoutType || (isBsc ? 'bilateral' : 'right'),
      JSON.stringify(nodes),
      JSON.stringify(edges)
    );
  const created = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  logAudit(req.user!.id, companyId, 'CREATE', 'mind_map', `Mapa mental "${name.trim()}" criado.`);
  res.status(201).json(mapMindMapRow(created));
});

// Export full company planning context for generating an LLM-ready Mind Map guide
apiRouter.get('/companies/:companyId/mindmaps/llm-context', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const companyRow = db
    .prepare(`SELECT * FROM companies WHERE id = ? AND archived_at IS NULL`)
    .get(companyId) as Record<string, unknown> | undefined;
  if (!companyRow) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const initRow = db
    .prepare(`SELECT input_json FROM company_initial_analyses WHERE company_id = ?`)
    .get(companyId) as { input_json: string } | undefined;

  let initialAnalysis: MindMapLlmContextPayload['initialAnalysis'] = { hasData: false };
  if (initRow?.input_json) {
    const savedInput = safeJson<Partial<InitialAnalysisInput>>(initRow.input_json, {});
    const mergedInput: InitialAnalysisInput = { ...DEFAULT_INITIAL_ANALYSIS_INPUT, ...savedInput };
    const calc = calculateInitialAnalysis(mergedInput);
    initialAnalysis = {
      hasData: true,
      monthlyRevenue: calc.monthlyRevenue,
      netMarginPct: calc.netMarginPct,
      contributionMarginPct: calc.contributionMarginPct,
      breakEvenOperational: calc.breakEvenOperational,
      ncgValue: calc.ncgValue,
      effectiveTaxRatePct: calc.effectiveTaxRatePct,
      notes: mergedInput.notes || '',
    };
  }

  const objectiveRows = db
    .prepare(
      `SELECT id, name, perspective, department, priority, status, owner_name
       FROM strategic_objectives
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const indicatorRows = db
    .prepare(
      `SELECT id, code, name, category, perspective, unit, direction, target_value
       FROM indicators
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY sort_order ASC, id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const latestEntries = db
    .prepare(
      `SELECT indicator_id, year, month, value
       FROM monthly_entries
       WHERE company_id = ? AND value IS NOT NULL
       ORDER BY year DESC, month DESC`
    )
    .all(companyId) as { indicator_id: number; year: number; month: number; value: number }[];

  const latestByIndicator = new Map<number, { value: number; period: string }>();
  for (const e of latestEntries) {
    if (!latestByIndicator.has(e.indicator_id)) {
      latestByIndicator.set(e.indicator_id, {
        value: Number(e.value),
        period: `${String(e.month).padStart(2, '0')}/${e.year}`,
      });
    }
  }

  const goalRows = db
    .prepare(
      `SELECT id, name, indicator_id, objective_id, target_value, current_value, status, due_date, owner_name
       FROM goals
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const diagnosticRows = db
    .prepare(
      `SELECT id, title, kind, area, perspective, cause, priority, gravity, urgency, impact, status
       FROM diagnostics
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY (gravity * urgency * impact) DESC, id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const actionRows = db
    .prepare(
      `SELECT id, title, status, priority, who, due_date, objective_id, indicator_id, goal_id
       FROM action_plans
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const mapRows = db
    .prepare(
      `SELECT id, name, nodes_json
       FROM mind_maps
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  const payload: MindMapLlmContextPayload = {
    company: {
      id: Number(companyRow.id),
      tradeName: String(companyRow.trade_name || ''),
      legalName: String(companyRow.legal_name || ''),
      segment: String(companyRow.segment || ''),
      taxRegime: String(companyRow.tax_regime || ''),
      city: String(companyRow.city || ''),
      state: String(companyRow.state || ''),
      monitoringFrequency: String(companyRow.monitoring_frequency || 'Mensal'),
      usarBsc: Boolean(companyRow.usar_bsc),
      mission: String(companyRow.mission || ''),
      vision: String(companyRow.vision || ''),
      valuesText: String(companyRow.values_text || ''),
      description: String(companyRow.description || ''),
      notes: String(companyRow.notes || ''),
    },
    initialAnalysis,
    objectives: objectiveRows.map((o) => ({
      id: Number(o.id),
      name: String(o.name || ''),
      perspective: String(o.perspective || ''),
      department: String(o.department || ''),
      priority: String(o.priority || ''),
      status: String(o.status || ''),
      ownerName: String(o.owner_name || ''),
    })),
    indicators: indicatorRows.map((i) => {
      const id = Number(i.id);
      const latest = latestByIndicator.get(id);
      return {
        id,
        code: String(i.code || ''),
        name: String(i.name || ''),
        category: String(i.category || ''),
        perspective: String(i.perspective || ''),
        unit: String(i.unit || ''),
        direction: String(i.direction || ''),
        targetValue: i.target_value === null || i.target_value === undefined ? null : Number(i.target_value),
        latestValue: latest ? latest.value : null,
        latestPeriod: latest ? latest.period : null,
      };
    }),
    goals: goalRows.map((g) => ({
      id: Number(g.id),
      name: String(g.name || ''),
      indicatorId: g.indicator_id === null || g.indicator_id === undefined ? null : Number(g.indicator_id),
      objectiveId: g.objective_id === null || g.objective_id === undefined ? null : Number(g.objective_id),
      targetValue: Number(g.target_value ?? 0),
      currentValue: g.current_value === null || g.current_value === undefined ? null : Number(g.current_value),
      status: String(g.status || ''),
      dueDate: String(g.due_date || ''),
      ownerName: String(g.owner_name || ''),
    })),
    diagnostics: diagnosticRows.map((d) => ({
      id: Number(d.id),
      title: String(d.title || ''),
      kind: String(d.kind || ''),
      area: String(d.area || ''),
      perspective: String(d.perspective || ''),
      cause: String(d.cause || ''),
      priority: String(d.priority || ''),
      gutScore: Number(d.gravity || 1) * Number(d.urgency || 1) * Number(d.impact || 1),
      status: String(d.status || ''),
    })),
    actions: actionRows.map((a) => ({
      id: Number(a.id),
      title: String(a.title || ''),
      status: String(a.status || ''),
      priority: String(a.priority || ''),
      who: String(a.who || ''),
      dueDate: String(a.due_date || ''),
      objectiveId: a.objective_id === null || a.objective_id === undefined ? null : Number(a.objective_id),
      indicatorId: a.indicator_id === null || a.indicator_id === undefined ? null : Number(a.indicator_id),
      goalId: a.goal_id === null || a.goal_id === undefined ? null : Number(a.goal_id),
    })),
    existingMaps: mapRows.map((m) => {
      const parsedNodes = safeJson<unknown[]>(m.nodes_json, []);
      return {
        id: Number(m.id),
        name: String(m.name || ''),
        nodeCount: Array.isArray(parsedNodes) ? parsedNodes.length : 0,
      };
    }),
  };

  res.json(payload);
});

const importMindMapSchema = z.object({
  mode: z.enum(['new', 'replace']).default('new'),
  targetMapId: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(140).optional(),
  description: z.string().max(500).optional(),
  purpose: z.string().max(240).optional(),
  layoutType: z.enum(['radial', 'right', 'left', 'bilateral', 'vertical', 'org', 'tree', 'free']).optional(),
  autoLayout: z.boolean().optional(),
  nodes: z.array(z.record(z.string(), z.unknown())).min(1, 'O mapa precisa conter ao menos 1 tópico.').max(250),
  edges: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
});

apiRouter.post('/companies/:companyId/mindmaps/import', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const parsed = importMindMapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Estrutura JSON inválida para importação.' });
    return;
  }

  const { mode, targetMapId, name, description, purpose, layoutType, autoLayout, nodes, edges } = parsed.data;

  // Fetch company-scoped valid entity IDs so cross-company references can never be persisted
  const getIdSet = (table: 'strategic_objectives' | 'indicators' | 'goals' | 'action_plans' | 'diagnostics') => {
    const rows = db
      .prepare(`SELECT id FROM ${table} WHERE company_id = ? AND archived_at IS NULL`)
      .all(companyId) as { id: number }[];
    return new Set(rows.map((r) => Number(r.id)));
  };

  const normalized = parseAndNormalizeMindMapImport(
    {
      name,
      description,
      purpose,
      layoutType,
      nodes,
      edges: edges || [],
    },
    {
      validIds: {
        objectiveIds: getIdSet('strategic_objectives'),
        indicatorIds: getIdSet('indicators'),
        goalIds: getIdSet('goals'),
        actionIds: getIdSet('action_plans'),
        diagnosticIds: getIdSet('diagnostics'),
      },
      autoLayout: autoLayout !== false,
      fallbackName: name || 'Mapa Mental Importado',
    }
  );

  if (!normalized.ok) {
    res.status(400).json({ error: normalized.error });
    return;
  }

  const finalMap = normalized.map;

  if (mode === 'replace') {
    if (!targetMapId) {
      res.status(400).json({ error: 'Informe o mapa de destino para substituir.' });
      return;
    }
    const existing = db
      .prepare(`SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
      .get(targetMapId, companyId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Mapa mental de destino não encontrado.' });
      return;
    }

    // Save automatic backup version before overwriting
    db.prepare(
      `INSERT INTO mind_map_versions (mind_map_id, company_id, label, nodes_json, edges_json, viewport_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      targetMapId,
      companyId,
      'Backup automático antes de importar JSON',
      String(existing.nodes_json || '[]'),
      String(existing.edges_json || '[]'),
      String(existing.viewport_json || '{"x":0,"y":0,"zoom":0.85}')
    );

    const updatedName = name?.trim() || String(existing.name || finalMap.name);
    db.prepare(
      `UPDATE mind_maps SET
        name = ?, description = ?, purpose = ?, layout_mode = ?, layout_type = ?,
        nodes_json = ?, edges_json = ?, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`
    ).run(
      updatedName,
      finalMap.description || String(existing.description || ''),
      finalMap.purpose || String(existing.purpose || ''),
      'free',
      finalMap.layoutType,
      JSON.stringify(finalMap.nodes),
      JSON.stringify(finalMap.edges),
      targetMapId,
      companyId
    );

    const updated = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(targetMapId) as Record<string, unknown>;
    logAudit(
      req.user!.id,
      companyId,
      'UPDATE',
      'mind_map',
      `Mapa mental "${updatedName}" substituído via importação JSON (${finalMap.nodes.length} tópicos).`
    );
    res.status(200).json({
      map: mapMindMapRow(updated),
      stats: normalized.stats,
      warnings: normalized.warnings,
    });
    return;
  }

  const r = db
    .prepare(
      `INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type,
        nodes_json, edges_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
    )
    .run(
      companyId,
      finalMap.name,
      finalMap.description,
      finalMap.purpose,
      'free',
      finalMap.layoutType,
      JSON.stringify(finalMap.nodes),
      JSON.stringify(finalMap.edges)
    );

  const created = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  logAudit(
    req.user!.id,
    companyId,
    'CREATE',
    'mind_map',
    `Mapa mental "${finalMap.name}" importado via JSON (${finalMap.nodes.length} tópicos).`
  );
  res.status(201).json({
    map: mapMindMapRow(created),
    stats: normalized.stats,
    warnings: normalized.warnings,
  });
});

apiRouter.put('/companies/:companyId/mindmaps/:mapId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  const existing = db
    .prepare(`SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(mapId, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Mapa mental não encontrado.' });
    return;
  }

  const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : String(existing.name);
  const description = typeof req.body?.description === 'string' ? req.body.description : String(existing.description || '');
  const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose : String(existing.purpose || '');
  const layoutMode = typeof req.body?.layoutMode === 'string' ? req.body.layoutMode : String(existing.layout_mode || 'free');
  const layoutType = typeof req.body?.layoutType === 'string' ? req.body.layoutType : String(existing.layout_type || 'radial');
  const nodesJson = Array.isArray(req.body?.nodes) ? JSON.stringify(req.body.nodes) : String(existing.nodes_json || '[]');
  const edgesJson = Array.isArray(req.body?.edges) ? JSON.stringify(req.body.edges) : String(existing.edges_json || '[]');
  const viewportJson =
    req.body?.viewport && typeof req.body.viewport === 'object'
      ? JSON.stringify(req.body.viewport)
      : String(existing.viewport_json || '{"x":0,"y":0,"zoom":0.85}');

  db.prepare(`
    UPDATE mind_maps SET
      name = ?, description = ?, purpose = ?, layout_mode = ?, layout_type = ?,
      nodes_json = ?, edges_json = ?, viewport_json = ?, updated_at = datetime('now')
    WHERE id = ? AND company_id = ?
  `).run(name, description, purpose, layoutMode, layoutType, nodesJson, edgesJson, viewportJson, mapId, companyId);

  const updated = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(mapId) as Record<string, unknown>;
  res.json(mapMindMapRow(updated));
});

apiRouter.post('/companies/:companyId/mindmaps/:mapId/duplicate', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  const orig = db
    .prepare(`SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(mapId, companyId) as Record<string, unknown> | undefined;
  if (!orig) {
    res.status(404).json({ error: 'Mapa mental não encontrado.' });
    return;
  }
  const copyName = `${orig.name} (Cópia)`;
  const r = db
    .prepare(`
      INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type,
        nodes_json, edges_json, viewport_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    `)
    .run(
      companyId,
      copyName,
      String(orig.description || ''),
      String(orig.purpose || ''),
      String(orig.layout_mode || 'free'),
      String(orig.layout_type || 'radial'),
      String(orig.nodes_json || '[]'),
      String(orig.edges_json || '[]'),
      String(orig.viewport_json || '{"x":0,"y":0,"zoom":0.85}')
    );
  const created = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json(mapMindMapRow(created));
});

apiRouter.delete('/companies/:companyId/mindmaps/:mapId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  db.prepare(`UPDATE mind_maps SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    mapId,
    companyId
  );
  res.json({ ok: true });
});

// Mind Map Version History
apiRouter.get('/companies/:companyId/mindmaps/:mapId/versions', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  const rows = db
    .prepare(
      `SELECT * FROM mind_map_versions WHERE mind_map_id = ? AND company_id = ? ORDER BY id DESC LIMIT 30`
    )
    .all(mapId, companyId) as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      mindMapId: r.mind_map_id,
      companyId: r.company_id,
      label: r.label,
      nodes: safeJson(r.nodes_json, []),
      edges: safeJson(r.edges_json, []),
      viewport: safeJson(r.viewport_json, { x: 0, y: 0, zoom: 0.85 }),
      createdAt: r.created_at,
    }))
  );
});

apiRouter.post('/companies/:companyId/mindmaps/:mapId/versions', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  const mapRow = db
    .prepare(`SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(mapId, companyId) as Record<string, unknown> | undefined;
  if (!mapRow) {
    res.status(404).json({ error: 'Mapa mental não encontrado.' });
    return;
  }
  const label = String(req.body?.label || `Snapshot ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`).trim();
  const nodesJson = Array.isArray(req.body?.nodes) ? JSON.stringify(req.body.nodes) : String(mapRow.nodes_json || '[]');
  const edgesJson = Array.isArray(req.body?.edges) ? JSON.stringify(req.body.edges) : String(mapRow.edges_json || '[]');
  const viewportJson = req.body?.viewport ? JSON.stringify(req.body.viewport) : String(mapRow.viewport_json || '{"x":0,"y":0,"zoom":0.85}');

  const r = db
    .prepare(
      `INSERT INTO mind_map_versions (mind_map_id, company_id, label, nodes_json, edges_json, viewport_json) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(mapId, companyId, label, nodesJson, edgesJson, viewportJson);
  const created = db.prepare(`SELECT * FROM mind_map_versions WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json({
    id: created.id,
    mindMapId: created.mind_map_id,
    companyId: created.company_id,
    label: created.label,
    nodes: safeJson(created.nodes_json, []),
    edges: safeJson(created.edges_json, []),
    viewport: safeJson(created.viewport_json, { x: 0, y: 0, zoom: 0.85 }),
    createdAt: created.created_at,
  });
});

// Batch Transform Mind Map Topics into Strategic Artifacts (keeping permanent traceability)
const transformTopicsSchema = z.object({
  targetType: z.enum(['diagnostic', 'objective', 'indicator', 'goal', 'initiative', 'action_plan']),
  perspective: z.enum(['financeira', 'clientes', 'processos', 'aprendizado']).optional(),
  objectiveId: z.number().nullable().optional(),
  indicatorId: z.number().nullable().optional(),
  items: z
    .array(
      z.object({
        nodeId: z.string().min(1),
        title: z.string().min(1).max(200),
        description: z.string().max(1500).optional(),
        perspective: z.enum(['financeira', 'clientes', 'processos', 'aprendizado']).nullable().optional(),
        priority: z.enum(['critica', 'alta', 'media', 'baixa']).nullable().optional(),
        ownerName: z.string().max(120).optional(),
        dueDate: z.string().max(30).optional(),
      })
    )
    .min(1),
});

apiRouter.post('/companies/:companyId/mindmaps/:mapId/transform', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const mapId = Number(req.params.mapId);
  const mapRow = db
    .prepare(`SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(mapId, companyId) as Record<string, unknown> | undefined;
  if (!mapRow) {
    res.status(404).json({ error: 'Mapa mental não encontrado.' });
    return;
  }

  const parsed = transformTopicsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos para transformação.' });
    return;
  }

  const { targetType, perspective: defaultPersp, objectiveId, indicatorId, items } = parsed.data;
  const nodes = safeJson<Record<string, unknown>[]>(mapRow.nodes_json, []);
  const createdIds: { nodeId: string; entityId: number; targetType: string }[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const defaultDue = `${new Date().getFullYear()}-12-31`;

  for (const item of items) {
    const persp = item.perspective || defaultPersp || 'processos';
    const prio = item.priority || 'alta';
    const desc = item.description || '';
    const owner = item.ownerName || '';
    const due = item.dueDate || defaultDue;

    let entityId = 0;

    if (targetType === 'diagnostic') {
      const r = db
        .prepare(`
          INSERT INTO diagnostics (
            company_id, title, description, kind, area, perspective, cause,
            impact, gravity, urgency, priority, evidences, notes, identified_date, status, mind_map_node_id
          ) VALUES (?, ?, ?, 'problema', 'Gestão Estratégica', ?, '', 4, 4, 4, ?, '', 'Originado do Mapa Mental', ?, 'aberto', ?)
        `)
        .run(companyId, item.title.trim(), desc, persp, prio, today, item.nodeId);
      entityId = Number(r.lastInsertRowid);
    } else if (targetType === 'objective') {
      const r = db
        .prepare(`
          INSERT INTO strategic_objectives (
            company_id, name, description, perspective, department, justification,
            owner_name, start_date, due_date, priority, status, weight, mind_map_node_id, initiatives_json
          ) VALUES (?, ?, ?, ?, 'Diretoria', 'Originado do Mapa Mental', ?, ?, ?, ?, 'em_andamento', 10, ?, '[]')
        `)
        .run(companyId, item.title.trim(), desc, persp, owner, today, due, prio, item.nodeId);
      entityId = Number(r.lastInsertRowid);
    } else if (targetType === 'initiative') {
      if (objectiveId) {
        const objRow = db
          .prepare(`SELECT id, initiatives_json FROM strategic_objectives WHERE id = ? AND company_id = ?`)
          .get(objectiveId, companyId) as { id: number; initiatives_json: string } | undefined;
        if (objRow) {
          const list = safeJson<string[]>(objRow.initiatives_json, []);
          if (!list.includes(item.title.trim())) list.push(item.title.trim());
          db.prepare(`UPDATE strategic_objectives SET initiatives_json = ? WHERE id = ?`).run(
            JSON.stringify(list),
            objRow.id
          );
          entityId = objRow.id;
        }
      }
      if (!entityId) {
        const r = db
          .prepare(`
            INSERT INTO strategic_objectives (
              company_id, name, description, perspective, department, justification,
              owner_name, start_date, due_date, priority, status, weight, mind_map_node_id, initiatives_json
            ) VALUES (?, ?, ?, ?, 'Diretoria', 'Iniciativa originada do Mapa Mental', ?, ?, ?, ?, 'em_andamento', 10, ?, ?)
          `)
          .run(companyId, item.title.trim(), desc, persp, owner, today, due, prio, item.nodeId, JSON.stringify([item.title.trim()]));
        entityId = Number(r.lastInsertRowid);
      }
    } else if (targetType === 'indicator') {
      const baseCode = item.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 18) || 'IND_MM';
      const uniqueCode = `${baseCode}_${Date.now().toString().slice(-4)}`;
      const r = db
        .prepare(`
          INSERT INTO indicators (
            company_id, code, name, description, category, department, perspective,
            objective_id, unit, type, formula, aggregation, frequency, source, owner_name,
            direction, decimals, notes, status, sort_order
          ) VALUES (?, ?, ?, ?, 'Estratégico', 'Diretoria', ?, ?, 'decimal', 'manual', '', 'avg', 'mensal', 'Mapa Mental', ?, 'higher_better', 2, 'Originado do Mapa Mental', 'ativo', 99)
        `)
        .run(companyId, uniqueCode, item.title.trim(), desc, persp, objectiveId ?? null, owner);
      entityId = Number(r.lastInsertRowid);
    } else if (targetType === 'goal') {
      const r = db
        .prepare(`
          INSERT INTO goals (
            company_id, name, objective_id, indicator_id, initial_value, current_value,
            target_value, tolerance_percent, start_date, due_date, owner_name, priority, direction, status, notes
          ) VALUES (?, ?, ?, ?, 0, 0, 100, 10, ?, ?, ?, ?, 'higher_better', 'no_prazo', ?)
        `)
        .run(companyId, item.title.trim(), objectiveId ?? null, indicatorId ?? null, today, due, owner, prio, desc || 'Meta originada do Mapa Mental.');
      entityId = Number(r.lastInsertRowid);
    } else if (targetType === 'action_plan') {
      const r = db
        .prepare(`
          INSERT INTO action_plans (
            company_id, title, what, why, where_text, when_date, who, how, how_much,
            objective_id, indicator_id, priority, start_date, due_date, completion_percent, checklist_json, notes, status
          ) VALUES (?, ?, ?, 'Desdobramento do Mapa Mental', 'Empresa', ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, '[]', 'Originado do Mapa Mental', 'todo')
        `)
        .run(companyId, item.title.trim(), desc || item.title.trim(), due, owner || 'A definir', desc, objectiveId ?? null, indicatorId ?? null, prio, today, due);
      entityId = Number(r.lastInsertRowid);
    }

    createdIds.push({ nodeId: item.nodeId, entityId, targetType });

    // Attach permanent traceability link back onto the Mind Map node without deleting it
    const targetNode = nodes.find((n) => n.id === item.nodeId);
    if (targetNode && entityId > 0) {
      if (targetType === 'diagnostic') {
        targetNode.diagnosticId = entityId;
      } else if (targetType === 'objective' || targetType === 'initiative') {
        const list = Array.isArray(targetNode.objectiveIds) ? (targetNode.objectiveIds as number[]) : [];
        if (!list.includes(entityId)) list.push(entityId);
        targetNode.objectiveIds = list;
      } else if (targetType === 'indicator') {
        const list = Array.isArray(targetNode.linkedIndicatorIds) ? (targetNode.linkedIndicatorIds as number[]) : [];
        if (!list.includes(entityId)) list.push(entityId);
        targetNode.linkedIndicatorIds = list;
      } else if (targetType === 'goal') {
        const list = Array.isArray(targetNode.linkedGoalIds) ? (targetNode.linkedGoalIds as number[]) : [];
        if (!list.includes(entityId)) list.push(entityId);
        targetNode.linkedGoalIds = list;
      } else if (targetType === 'action_plan') {
        const list = Array.isArray(targetNode.linkedActionIds) ? (targetNode.linkedActionIds as number[]) : [];
        if (!list.includes(entityId)) list.push(entityId);
        targetNode.linkedActionIds = list;
      }
    }
  }

  db.prepare(`UPDATE mind_maps SET nodes_json = ?, updated_at = datetime('now') WHERE id = ?`).run(
    JSON.stringify(nodes),
    mapId
  );

  logAudit(
    req.user!.id,
    companyId,
    'TRANSFORM',
    'mind_map',
    `${createdIds.length} tópico(s) do Mapa Mental transformados em ${targetType}.`
  );

  const updatedMap = db.prepare(`SELECT * FROM mind_maps WHERE id = ?`).get(mapId) as Record<string, unknown>;
  res.status(201).json({
    created: createdIds,
    mindMap: mapMindMapRow(updatedMap),
  });
});

// =============================
// CORPORATE SCENARIO SIMULATIONS (STRICTLY ISOLATED FROM MONTHLY_ENTRIES)
// =============================
function mapScenarioRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    modelType: row.model_type || 'personalizado',
    description: row.description || '',
    objective: row.objective || '',
    basePeriodMode: row.base_period_mode || 'month',
    baseYear: Number(row.base_year || 2026),
    baseMonth: Number(row.base_month || 11),
    baseCustomStart: row.base_custom_start || '',
    baseCustomEnd: row.base_custom_end || '',
    baselineSnapshot: safeJson<Record<string, number | null>>(row.baseline_snapshot_json, {}),
    variables: safeJson(row.variables_json, []),
    behaviorRules: safeJson(row.behavior_rules_json, []),
    dreConfig: safeJson(row.dre_config_json, []),
    projectionConfig: safeJson(row.projection_config_json, {
      horizonMonths: 12,
      startYear: 2026,
      startMonth: 12,
      defaultBehavior: 'constant',
    }),
    conflictMode: (row.conflict_mode as string) || 'keep_formula',
    notes: row.notes || '',
    status: row.status || 'ativo',
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const scenarioSchema = z.object({
  name: z.string().min(1, 'Informe o nome do cenário.').max(160),
  modelType: z.string().max(60).optional(),
  description: z.string().max(1000).optional(),
  objective: z.string().max(500).optional(),
  basePeriodMode: z.string().max(40).optional(),
  baseYear: z.number().int().min(2000).max(2100).optional(),
  baseMonth: z.number().int().min(1).max(12).optional(),
  baseCustomStart: z.string().max(20).optional(),
  baseCustomEnd: z.string().max(20).optional(),
  baselineSnapshot: z.record(z.string(), z.number().nullable()).optional(),
  variables: z.array(z.any()).optional(),
  behaviorRules: z.array(z.any()).optional(),
  dreConfig: z.array(z.any()).optional(),
  projectionConfig: z.any().optional(),
  conflictMode: z.enum(['keep_formula', 'override_calculated']).optional(),
  notes: z.string().max(2000).optional(),
  status: z.enum(['rascunho', 'ativo', 'aprovado', 'arquivado']).optional(),
});

apiRouter.get('/companies/:companyId/simulations', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(
      `SELECT * FROM simulation_scenarios WHERE company_id = ? AND archived_at IS NULL ORDER BY updated_at DESC, id DESC`
    )
    .all(companyId) as Record<string, unknown>[];
  res.json(rows.map(mapScenarioRow));
});

apiRouter.post('/companies/:companyId/simulations', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = scenarioSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO simulation_scenarios (
        company_id, name, model_type, description, objective, base_period_mode,
        base_year, base_month, base_custom_start, base_custom_end,
        baseline_snapshot_json, variables_json, behavior_rules_json, dre_config_json,
        projection_config_json, conflict_mode, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.name.trim(),
      d.modelType || 'personalizado',
      d.description || '',
      d.objective || '',
      d.basePeriodMode || 'month',
      d.baseYear ?? 2026,
      d.baseMonth ?? 11,
      d.baseCustomStart || '',
      d.baseCustomEnd || '',
      JSON.stringify(d.baselineSnapshot || {}),
      JSON.stringify(d.variables || []),
      JSON.stringify(d.behaviorRules || []),
      JSON.stringify(d.dreConfig || []),
      JSON.stringify(
        d.projectionConfig || {
          horizonMonths: 12,
          startYear: d.baseYear ?? 2026,
          startMonth: Math.min(12, (d.baseMonth ?? 11) + 1),
          defaultBehavior: 'constant',
        }
      ),
      d.conflictMode || 'keep_formula',
      d.notes || '',
      d.status || 'ativo'
    );
  const created = db
    .prepare(`SELECT * FROM simulation_scenarios WHERE id = ?`)
    .get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  logAudit(req.user!.id, companyId, 'CREATE', 'simulation_scenario', `Cenário "${d.name.trim()}" salvo.`);
  res.status(201).json(mapScenarioRow(created));
});

apiRouter.put('/companies/:companyId/simulations/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const existing = db
    .prepare(`SELECT * FROM simulation_scenarios WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Cenário não encontrado.' });
    return;
  }
  const parsed = scenarioSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE simulation_scenarios SET
      name = ?, model_type = ?, description = ?, objective = ?, base_period_mode = ?,
      base_year = ?, base_month = ?, base_custom_start = ?, base_custom_end = ?,
      baseline_snapshot_json = ?, variables_json = ?, behavior_rules_json = ?, dre_config_json = ?,
      projection_config_json = ?, conflict_mode = ?, notes = ?, status = ?, updated_at = datetime('now')
    WHERE id = ? AND company_id = ?
  `).run(
    d.name ? d.name.trim() : String(existing.name || ''),
    String(d.modelType ?? existing.model_type ?? 'geral'),
    String(d.description ?? existing.description ?? ''),
    String(d.objective ?? existing.objective ?? ''),
    String(d.basePeriodMode ?? existing.base_period_mode ?? 'last_filled'),
    (d.baseYear !== undefined ? d.baseYear : (existing.base_year as number | null)) ?? null,
    (d.baseMonth !== undefined ? d.baseMonth : (existing.base_month as number | null)) ?? null,
    (d.baseCustomStart !== undefined ? d.baseCustomStart : (existing.base_custom_start as string | null)) ?? null,
    (d.baseCustomEnd !== undefined ? d.baseCustomEnd : (existing.base_custom_end as string | null)) ?? null,
    d.baselineSnapshot !== undefined ? JSON.stringify(d.baselineSnapshot) : ((existing.baseline_snapshot_json as string | null) ?? null),
    d.variables !== undefined ? JSON.stringify(d.variables) : String(existing.variables_json || '[]'),
    d.behaviorRules !== undefined ? JSON.stringify(d.behaviorRules) : String(existing.behavior_rules_json || '[]'),
    d.dreConfig !== undefined ? JSON.stringify(d.dreConfig) : String(existing.dre_config_json || '[]'),
    d.projectionConfig !== undefined ? JSON.stringify(d.projectionConfig) : String(existing.projection_config_json || '{}'),
    String(d.conflictMode ?? existing.conflict_mode ?? 'keep_formula'),
    String(d.notes ?? existing.notes ?? ''),
    String(d.status ?? existing.status ?? 'rascunho'),
    id,
    companyId
  );
  const updated = db.prepare(`SELECT * FROM simulation_scenarios WHERE id = ?`).get(id) as Record<string, unknown>;
  res.json(mapScenarioRow(updated));
});

apiRouter.post('/companies/:companyId/simulations/:id/duplicate', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const orig = db
    .prepare(`SELECT * FROM simulation_scenarios WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!orig) {
    res.status(404).json({ error: 'Cenário não encontrado.' });
    return;
  }
  const r = db
    .prepare(`
      INSERT INTO simulation_scenarios (
        company_id, name, model_type, description, objective, base_period_mode,
        base_year, base_month, base_custom_start, base_custom_end,
        baseline_snapshot_json, variables_json, behavior_rules_json, dre_config_json,
        projection_config_json, conflict_mode, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho')
    `)
    .run(
      companyId,
      `${String(orig.name || '')} (Cópia)`,
      String(orig.model_type || 'geral'),
      String(orig.description || ''),
      String(orig.objective || ''),
      String(orig.base_period_mode || 'last_filled'),
      (orig.base_year as number | null) ?? null,
      (orig.base_month as number | null) ?? null,
      (orig.base_custom_start as string | null) ?? null,
      (orig.base_custom_end as string | null) ?? null,
      (orig.baseline_snapshot_json as string | null) ?? null,
      String(orig.variables_json || '[]'),
      String(orig.behavior_rules_json || '[]'),
      String(orig.dre_config_json || '[]'),
      String(orig.projection_config_json || '{}'),
      String(orig.conflict_mode || 'keep_formula'),
      String(orig.notes || '')
    );
  const created = db
    .prepare(`SELECT * FROM simulation_scenarios WHERE id = ?`)
    .get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json(mapScenarioRow(created));
});

apiRouter.delete('/companies/:companyId/simulations/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  db.prepare(`UPDATE simulation_scenarios SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    id,
    companyId
  );
  res.json({ ok: true });
});

// Explicit transformation of Simulation Scenario into Objectives, Goals & Action Plans (NEVER alters monthly_entries!)
const transformScenarioPlanSchema = z.object({
  scenarioName: z.string().min(1).max(160),
  objectives: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        description: z.string().max(1000).optional(),
        perspective: z.enum(['financeira', 'clientes', 'processos', 'aprendizado']).optional(),
        ownerName: z.string().max(120).optional(),
        dueDate: z.string().max(30).optional(),
      })
    )
    .optional(),
  goals: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        indicatorId: z.number().nullable().optional(),
        initialValue: z.number(),
        targetValue: z.number(),
        direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional(),
        ownerName: z.string().max(120).optional(),
        dueDate: z.string().max(30).optional(),
        notes: z.string().max(800).optional(),
      })
    )
    .optional(),
  actions: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        what: z.string().max(1000).optional(),
        why: z.string().max(800).optional(),
        who: z.string().max(120).optional(),
        dueDate: z.string().max(30).optional(),
        indicatorId: z.number().nullable().optional(),
      })
    )
    .optional(),
});

apiRouter.post('/companies/:companyId/simulations/:id/transform-plan', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const scenarioId = Number(req.params.id);
  const parsed = transformScenarioPlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const { scenarioName, objectives = [], goals = [], actions = [] } = parsed.data;
  const today = new Date().toISOString().slice(0, 10);
  const defaultDue = `${new Date().getFullYear()}-12-31`;

  const createdObjectiveIds: number[] = [];
  const createdGoalIds: number[] = [];
  const createdActionIds: number[] = [];

  for (const obj of objectives) {
    const r = db
      .prepare(`
        INSERT INTO strategic_objectives (
          company_id, name, description, perspective, department, justification,
          owner_name, start_date, due_date, priority, status, weight, scenario_id, initiatives_json
        ) VALUES (?, ?, ?, ?, 'Diretoria', ?, ?, ?, ?, 'alta', 'em_andamento', 15, ?, '[]')
      `)
      .run(
        companyId,
        obj.name.trim(),
        obj.description || '',
        obj.perspective || 'financeira',
        `Originado da simulação: ${scenarioName}`,
        obj.ownerName || 'Diretoria',
        today,
        obj.dueDate || defaultDue,
        scenarioId > 0 ? scenarioId : null
      );
    createdObjectiveIds.push(Number(r.lastInsertRowid));
  }

  const primaryObjectiveId = createdObjectiveIds[0] ?? null;

  for (const g of goals) {
    const r = db
      .prepare(`
        INSERT INTO goals (
          company_id, name, objective_id, indicator_id, initial_value, current_value,
          target_value, tolerance_percent, start_date, due_date, owner_name, priority, direction, status, notes, scenario_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 10, ?, ?, ?, 'alta', ?, 'no_prazo', ?, ?)
      `)
      .run(
        companyId,
        g.name.trim(),
        primaryObjectiveId,
        g.indicatorId ?? null,
        g.initialValue,
        g.initialValue,
        g.targetValue,
        today,
        g.dueDate || defaultDue,
        g.ownerName || 'Gestor',
        g.direction || 'higher_better',
        g.notes || `Meta derivada do cenário "${scenarioName}"`,
        scenarioId > 0 ? scenarioId : null
      );
    createdGoalIds.push(Number(r.lastInsertRowid));
  }

  for (const act of actions) {
    const r = db
      .prepare(`
        INSERT INTO action_plans (
          company_id, title, what, why, where_text, when_date, who, how, how_much,
          objective_id, indicator_id, priority, start_date, due_date, completion_percent, checklist_json, notes, status, scenario_id
        ) VALUES (?, ?, ?, ?, 'Empresa', ?, ?, '', 0, ?, ?, 'alta', ?, ?, 0, '[]', ?, 'todo', ?)
      `)
      .run(
        companyId,
        act.title.trim(),
        act.what || act.title.trim(),
        act.why || `Alcançar premissa do cenário "${scenarioName}"`,
        act.dueDate || defaultDue,
        act.who || 'A definir',
        primaryObjectiveId,
        act.indicatorId ?? null,
        today,
        act.dueDate || defaultDue,
        `Originado da simulação "${scenarioName}"`,
        scenarioId > 0 ? scenarioId : null
      );
    createdActionIds.push(Number(r.lastInsertRowid));
  }

  logAudit(
    req.user!.id,
    companyId,
    'TRANSFORM',
    'simulation_scenario',
    `Cenário "${scenarioName}" transformado em ${createdObjectiveIds.length} objetivo(s), ${createdGoalIds.length} meta(s) e ${createdActionIds.length} plano(s) de ação.`
  );

  res.status(201).json({
    ok: true,
    createdObjectiveIds,
    createdGoalIds,
    createdActionIds,
  });
});

// =============================
// BSC: STRATEGIC OBJECTIVES & CAUSE-EFFECT RELATIONS
// =============================
function mapObjectiveRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    companyId: r.company_id,
    name: r.name,
    description: r.description || '',
    perspective: r.perspective,
    department: r.department || 'Diretoria',
    justification: r.justification || '',
    ownerName: r.owner_name || '',
    startDate: r.start_date || '',
    dueDate: r.due_date || '',
    priority: r.priority || 'alta',
    status: r.status || 'em_andamento',
    weight: r.weight ?? 1,
    diagnosticId: r.diagnostic_id ?? null,
    mindMapNodeId: r.mind_map_node_id ?? null,
    parentObjectiveId: r.parent_objective_id ?? null,
    initiatives: safeJson<string[]>(r.initiatives_json, []),
    createdAt: r.created_at,
  };
}

apiRouter.get('/companies/:companyId/bsc', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const objectives = (
    db
      .prepare(
        `SELECT * FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`
      )
      .all(companyId) as Record<string, unknown>[]
  ).map(mapObjectiveRow);

  const relations = db
    .prepare(
      `SELECT id, company_id as companyId, source_objective_id as sourceObjectiveId, target_objective_id as targetObjectiveId, description FROM objective_relations WHERE company_id = ?`
    )
    .all(companyId);

  res.json({ objectives, relations });
});

const objectiveSchema = z.object({
  name: z.string().min(2, 'Informe o nome do objetivo estratégico.'),
  description: z.string().optional().default(''),
  perspective: z.enum(['', 'financeira', 'clientes', 'processos', 'aprendizado']).optional().default(''),
  department: z.string().optional().default('Diretoria'),
  justification: z.string().optional().default(''),
  ownerName: z.string().optional().default(''),
  startDate: z.string().optional().default(''),
  dueDate: z.string().optional().default(''),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta'),
  status: z.enum(['nao_iniciado', 'em_andamento', 'em_risco', 'concluido']).optional().default('em_andamento'),
  weight: z.number().min(0).max(100).optional().default(10),
  diagnosticId: z.number().int().positive().nullable().optional().default(null),
  mindMapNodeId: z.string().nullable().optional().default(null),
  parentObjectiveId: z.number().int().positive().nullable().optional().default(null),
  initiatives: z.array(z.string()).optional().default([]),
  // Optional immediate links when transforming from Mind Map / Diagnostic
  linkedIndicatorIds: z.array(z.number().int().positive()).optional(),
  createGoal: z
    .object({
      name: z.string().min(2),
      indicatorId: z.number().int().positive().nullable().optional(),
      initialValue: z.number().optional().default(0),
      targetValue: z.number(),
      direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better'),
      dueDate: z.string().optional().default(''),
    })
    .optional(),
  createActionTitle: z.string().optional(),
});

apiRouter.post('/companies/:companyId/bsc/objectives', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = objectiveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO strategic_objectives (
        company_id, name, description, perspective, department, justification,
        owner_name, start_date, due_date, priority, status, weight,
        diagnostic_id, mind_map_node_id, parent_objective_id, initiatives_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.name.trim(),
      d.description,
      d.perspective,
      d.department,
      d.justification,
      d.ownerName,
      d.startDate || new Date().toISOString().slice(0, 10),
      d.dueDate || `${new Date().getFullYear()}-12-31`,
      d.priority,
      d.status,
      d.weight,
      d.diagnosticId,
      d.mindMapNodeId,
      d.parentObjectiveId,
      JSON.stringify(d.initiatives)
    );
  const objectiveId = Number(r.lastInsertRowid);

  // Link indicators if provided
  if (d.linkedIndicatorIds && d.linkedIndicatorIds.length > 0) {
    const updInd = db.prepare(`UPDATE indicators SET objective_id = ? WHERE id = ? AND company_id = ?`);
    for (const indId of d.linkedIndicatorIds) {
      updInd.run(objectiveId, indId, companyId);
    }
  }

  // Create linked goal if requested (Mind Map -> Objective -> Goal flow)
  let createdGoalId: number | null = null;
  if (d.createGoal) {
    const gr = db
      .prepare(`
        INSERT INTO goals (
          company_id, name, objective_id, indicator_id, initial_value, current_value,
          target_value, start_date, due_date, owner_name, priority, direction, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'no_prazo')
      `)
      .run(
        companyId,
        d.createGoal.name.trim(),
        objectiveId,
        d.createGoal.indicatorId ?? null,
        d.createGoal.initialValue,
        d.createGoal.initialValue,
        d.createGoal.targetValue,
        d.startDate || new Date().toISOString().slice(0, 10),
        d.createGoal.dueDate || d.dueDate || `${new Date().getFullYear()}-12-31`,
        d.ownerName,
        d.priority,
        d.createGoal.direction
      );
    createdGoalId = Number(gr.lastInsertRowid);
    if (d.createGoal.indicatorId) {
      db.prepare(`UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`).run(
        d.createGoal.targetValue,
        d.createGoal.indicatorId,
        companyId
      );
    }
  }

  // Create linked 5W2H Action Plan if requested
  if (d.createActionTitle && d.createActionTitle.trim()) {
    db.prepare(`
      INSERT INTO action_plans (
        company_id, title, what, why, who, when_date, objective_id, indicator_id,
        goal_id, diagnostic_id, priority, start_date, due_date, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo')
    `).run(
      companyId,
      d.createActionTitle.trim(),
      d.createActionTitle.trim(),
      d.justification || d.description || d.name,
      d.ownerName,
      d.dueDate || `${new Date().getFullYear()}-12-31`,
      objectiveId,
      d.linkedIndicatorIds?.[0] ?? null,
      createdGoalId,
      d.diagnosticId,
      d.priority,
      new Date().toISOString().slice(0, 10),
      d.dueDate || `${new Date().getFullYear()}-12-31`
    );
  }

  // Update Mind Map node link permanently if mindMapNodeId is present
  if (d.mindMapNodeId) {
    const mm = db.prepare(`SELECT id, nodes_json FROM mind_maps WHERE company_id = ? LIMIT 1`).get(companyId) as
      | { id: number; nodes_json: string }
      | undefined;
    if (mm) {
      const nodes = safeJson<{ id: string; objectiveIds?: number[]; [k: string]: unknown }[]>(mm.nodes_json, []);
      const updatedNodes = nodes.map((n) =>
        n.id === d.mindMapNodeId
          ? { ...n, objectiveIds: Array.from(new Set([...(n.objectiveIds || []), objectiveId])) }
          : n
      );
      db.prepare(`UPDATE mind_maps SET nodes_json = ?, updated_at = datetime('now') WHERE id = ?`).run(
        JSON.stringify(updatedNodes),
        mm.id
      );
    }
  }

  logAudit(req.user!.id, companyId, 'CREATE', 'strategic_objective', `Objetivo estratégico criado: ${d.name}`);
  const row = db
    .prepare(`SELECT * FROM strategic_objectives WHERE id = ?`)
    .get(objectiveId) as Record<string, unknown>;
  res.status(201).json(mapObjectiveRow(row));
});

apiRouter.put('/companies/:companyId/bsc/objectives/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const current = db
    .prepare(`SELECT * FROM strategic_objectives WHERE id = ? AND company_id = ?`)
    .get(id, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Objetivo não encontrado.' });
    return;
  }
  const parsed = objectiveSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE strategic_objectives SET
      name = ?, description = ?, perspective = ?, department = ?, justification = ?,
      owner_name = ?, start_date = ?, due_date = ?, priority = ?, status = ?, weight = ?,
      parent_objective_id = ?, initiatives_json = ?
    WHERE id = ? AND company_id = ?
  `).run(
    d.name ?? current.name,
    d.description ?? current.description,
    d.perspective ?? current.perspective,
    d.department ?? current.department,
    d.justification ?? current.justification,
    d.ownerName ?? current.owner_name,
    d.startDate ?? current.start_date,
    d.dueDate ?? current.due_date,
    d.priority ?? current.priority,
    d.status ?? current.status,
    d.weight ?? current.weight,
    d.parentObjectiveId !== undefined ? d.parentObjectiveId : current.parent_objective_id,
    d.initiatives ? JSON.stringify(d.initiatives) : current.initiatives_json,
    id,
    companyId
  );

  if (d.linkedIndicatorIds) {
    db.prepare(`UPDATE indicators SET objective_id = NULL WHERE objective_id = ? AND company_id = ?`).run(
      id,
      companyId
    );
    const updInd = db.prepare(`UPDATE indicators SET objective_id = ? WHERE id = ? AND company_id = ?`);
    for (const indId of d.linkedIndicatorIds) {
      updInd.run(id, indId, companyId);
    }
  }

  const updated = db.prepare(`SELECT * FROM strategic_objectives WHERE id = ?`).get(id) as Record<string, unknown>;
  res.json(mapObjectiveRow(updated));
});

apiRouter.delete('/companies/:companyId/bsc/objectives/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`UPDATE strategic_objectives SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    Number(req.params.id),
    companyId
  );
  res.json({ ok: true });
});

apiRouter.post('/companies/:companyId/bsc/relations', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const sourceObjectiveId = Number(req.body?.sourceObjectiveId);
  const targetObjectiveId = Number(req.body?.targetObjectiveId);
  const description = String(req.body?.description || '').trim();
  if (!sourceObjectiveId || !targetObjectiveId || sourceObjectiveId === targetObjectiveId) {
    res.status(400).json({ error: 'Selecione dois objetivos distintos para conectar.' });
    return;
  }
  db.prepare(`
    INSERT OR REPLACE INTO objective_relations (company_id, source_objective_id, target_objective_id, description)
    VALUES (?, ?, ?, ?)
  `).run(companyId, sourceObjectiveId, targetObjectiveId, description);
  const relations = db
    .prepare(
      `SELECT id, company_id as companyId, source_objective_id as sourceObjectiveId, target_objective_id as targetObjectiveId, description FROM objective_relations WHERE company_id = ?`
    )
    .all(companyId);
  res.status(201).json(relations);
});

apiRouter.delete('/companies/:companyId/bsc/relations/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`DELETE FROM objective_relations WHERE id = ? AND company_id = ?`).run(
    Number(req.params.id),
    companyId
  );
  res.json({ ok: true });
});

// =============================
// GOALS & HISTORY
// =============================
function mapGoalRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    companyId: r.company_id,
    name: r.name,
    objectiveId: r.objective_id ?? null,
    indicatorId: r.indicator_id ?? null,
    initialValue: r.initial_value ?? 0,
    currentValue: r.current_value ?? null,
    targetValue: r.target_value ?? 0,
    rangeMin: r.range_min ?? null,
    rangeMax: r.range_max ?? null,
    tolerancePercent: r.tolerance_percent ?? 10,
    startDate: r.start_date || '',
    dueDate: r.due_date || '',
    monthlyTargets: safeJson<Record<string, number>>(r.monthly_targets_json, {}),
    trackingMode: (r.tracking_mode as string) || 'snapshot',
    ownerName: r.owner_name || '',
    priority: r.priority || 'alta',
    direction: r.direction || 'higher_better',
    status: r.status || 'no_prazo',
    notes: r.notes || '',
    updatedAt: r.updated_at,
  };
}

function mapGoalProgressRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    goalId: r.goal_id,
    companyId: r.company_id,
    year: r.year,
    month: r.month,
    value: r.value ?? null,
    notes: r.notes || '',
    updatedBy: r.updated_by || '',
    updatedAt: r.updated_at,
  };
}

apiRouter.get('/companies/:companyId/goals', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT * FROM goals WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`)
    .all(companyId) as Record<string, unknown>[];
  const history = db
    .prepare(
      `SELECT id, goal_id as goalId, company_id as companyId, previous_target as previousTarget, new_target as newTarget, previous_current as previousCurrent, new_current as newCurrent, reason, created_at as createdAt FROM goal_history WHERE company_id = ? ORDER BY id DESC`
    )
    .all(companyId);
  const progressRows = db
    .prepare(
      `SELECT * FROM goal_monthly_progress WHERE company_id = ? ORDER BY year ASC, month ASC`
    )
    .all(companyId) as Record<string, unknown>[];
  res.json({
    goals: rows.map(mapGoalRow),
    history,
    progress: progressRows.map(mapGoalProgressRow),
  });
});

const goalSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da meta.'),
  objectiveId: z.number().int().positive().nullable().optional().default(null),
  indicatorId: z.number().int().positive().nullable().optional().default(null),
  initialValue: z.number().finite().default(0),
  currentValue: z.number().finite().nullable().optional().default(null),
  targetValue: z.number().finite(),
  rangeMin: z.number().finite().nullable().optional().default(null),
  rangeMax: z.number().finite().nullable().optional().default(null),
  tolerancePercent: z.number().min(0).max(100).optional().default(10),
  startDate: z.string().optional().default(''),
  dueDate: z.string().optional().default(''),
  monthlyTargets: z.record(z.string(), z.number().finite()).optional().default({}),
  trackingMode: z.enum(['cumulative', 'snapshot', 'average']).optional().default('snapshot'),
  ownerName: z.string().optional().default(''),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta'),
  direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better'),
  notes: z.string().optional().default(''),
  changeReason: z.string().optional().default(''),
});

const goalProgressSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  value: z.number().finite().nullable(),
  notes: z.string().max(1000).optional().default(''),
});

apiRouter.post('/companies/:companyId/goals', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = goalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const prog = calculateGoalProgress({
    initialValue: d.initialValue,
    currentValue: d.currentValue ?? d.initialValue,
    targetValue: d.targetValue,
    rangeMin: d.rangeMin,
    rangeMax: d.rangeMax,
    direction: d.direction,
  });
  const r = db
    .prepare(`
      INSERT INTO goals (
        company_id, name, objective_id, indicator_id, initial_value, current_value,
        target_value, range_min, range_max, tolerance_percent, start_date, due_date,
        monthly_targets_json, tracking_mode, owner_name, priority, direction, status, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.name.trim(),
      d.objectiveId,
      d.indicatorId,
      d.initialValue,
      d.currentValue ?? d.initialValue,
      d.targetValue,
      d.rangeMin,
      d.rangeMax,
      d.tolerancePercent,
      d.startDate || new Date().toISOString().slice(0, 10),
      d.dueDate || `${new Date().getFullYear()}-12-31`,
      JSON.stringify(d.monthlyTargets),
      d.trackingMode,
      d.ownerName.trim(),
      d.priority,
      d.direction,
      prog.status,
      d.notes.trim()
    );
  const newGoalId = Number(r.lastInsertRowid);
  if (d.indicatorId) {
    // Keep indicator target_value synchronized with Goal (single source of truth)
    db.prepare(`UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`).run(
      d.targetValue,
      d.indicatorId,
      companyId
    );
    recomputeGoalSummary(newGoalId, companyId);
  }
  logAudit(req.user!.id, companyId, 'CREATE', 'goal', `Meta criada: ${d.name}`);
  const row = db.prepare(`SELECT * FROM goals WHERE id = ?`).get(newGoalId) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapGoalRow(row));
});

apiRouter.put('/companies/:companyId/goals/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de meta inválido.' });
    return;
  }
  const current = db
    .prepare(`SELECT * FROM goals WHERE id = ? AND company_id = ?`)
    .get(id, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Meta não encontrada.' });
    return;
  }
  const parsed = goalSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const nextTarget = d.targetValue ?? Number(current.target_value);
  const nextCurrent = d.currentValue !== undefined ? d.currentValue : (current.current_value as number | null);
  const nextInit = d.initialValue ?? Number(current.initial_value);
  const nextDir = (d.direction ?? current.direction) as 'higher_better' | 'lower_better' | 'target_range';
  const nextMin = d.rangeMin !== undefined ? d.rangeMin : (current.range_min as number | null);
  const nextMax = d.rangeMax !== undefined ? d.rangeMax : (current.range_max as number | null);

  // Preserve historical snapshot whenever target or current changes
  if (nextTarget !== Number(current.target_value) || nextCurrent !== current.current_value) {
    db.prepare(`
      INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      companyId,
      Number(current.target_value),
      nextTarget,
      current.current_value ?? null,
      nextCurrent ?? null,
      d.changeReason || 'Atualização de acompanhamento da meta'
    );
  }

  const prog = calculateGoalProgress({
    initialValue: nextInit,
    currentValue: nextCurrent,
    targetValue: nextTarget,
    rangeMin: nextMin,
    rangeMax: nextMax,
    direction: nextDir,
  });

  db.prepare(`
    UPDATE goals SET
      name = ?, objective_id = ?, indicator_id = ?, initial_value = ?, current_value = ?,
      target_value = ?, range_min = ?, range_max = ?, tolerance_percent = ?, start_date = ?,
      due_date = ?, monthly_targets_json = ?, tracking_mode = ?, owner_name = ?, priority = ?, direction = ?,
      status = ?, notes = ?, updated_at = datetime('now')
    WHERE id = ? AND company_id = ?
  `).run(
    d.name !== undefined ? d.name.trim() : current.name,
    d.objectiveId !== undefined ? d.objectiveId : current.objective_id,
    d.indicatorId !== undefined ? d.indicatorId : current.indicator_id,
    nextInit,
    nextCurrent,
    nextTarget,
    nextMin,
    nextMax,
    d.tolerancePercent ?? current.tolerance_percent,
    d.startDate ?? current.start_date,
    d.dueDate ?? current.due_date,
    d.monthlyTargets ? JSON.stringify(d.monthlyTargets) : current.monthly_targets_json,
    d.trackingMode ?? current.tracking_mode ?? 'snapshot',
    d.ownerName !== undefined ? d.ownerName.trim() : current.owner_name,
    d.priority ?? current.priority,
    nextDir,
    prog.status,
    d.notes !== undefined ? d.notes.trim() : current.notes,
    id,
    companyId
  );

  // Keep indicator target_value synchronized with Goal (single source of truth)
  const linkedIndicatorId =
    d.indicatorId !== undefined ? d.indicatorId : (current.indicator_id as number | null);
  if (linkedIndicatorId) {
    db.prepare(`UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`).run(
      nextTarget,
      linkedIndicatorId,
      companyId
    );
  }

  // Recompute summary if trackingMode changed and monthly progress exists
  if (d.trackingMode && d.trackingMode !== current.tracking_mode) {
    recomputeGoalSummary(id, companyId);
  }

  const updated = db.prepare(`SELECT * FROM goals WHERE id = ?`).get(id) as Record<string, unknown>;
  res.json(mapGoalRow(updated));
});

apiRouter.put('/companies/:companyId/goals/:id/progress', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const goalId = Number(req.params.id);
  if (!Number.isInteger(goalId) || goalId <= 0) {
    res.status(400).json({ error: 'ID de meta inválido.' });
    return;
  }

  const goalRow = db
    .prepare(`SELECT * FROM goals WHERE id = ? AND company_id = ? AND archived_at IS NULL`)
    .get(goalId, companyId) as DbRow | undefined;
  if (!goalRow) {
    res.status(404).json({ error: 'Meta não encontrada.' });
    return;
  }

  const parsed = goalProgressSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados de andamento inválidos.' });
    return;
  }

  const { year, month, value, notes } = parsed.data;
  const cleanNotes = notes.trim();
  const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const monthLabel = `${monthNames[month - 1]}/${year}`;

  try {
    db.exec('BEGIN');
    const prevProgress = db
      .prepare(
        `SELECT value, notes FROM goal_monthly_progress WHERE goal_id = ? AND company_id = ? AND year = ? AND month = ?`
      )
      .get(goalId, companyId, year, month) as { value: number | null; notes: string } | undefined;

    db.prepare(`
      INSERT INTO goal_monthly_progress (goal_id, company_id, year, month, value, notes, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(goal_id, year, month)
      DO UPDATE SET value = excluded.value, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = datetime('now')
    `).run(goalId, companyId, year, month, value, cleanNotes, req.user!.name);

    const prevVal = prevProgress ? prevProgress.value : null;
    if (prevVal !== value || (prevProgress?.notes || '') !== cleanNotes) {
      const reasonPrefix = `[${monthLabel}]`;
      const reasonBody = cleanNotes
        ? `${reasonPrefix} ${cleanNotes}`
        : value === null
          ? `${reasonPrefix} Andamento mensal limpo`
          : `${reasonPrefix} Andamento mensal registrado`;
      db.prepare(`
        INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        goalId,
        companyId,
        Number(goalRow.target_value),
        Number(goalRow.target_value),
        prevVal,
        value,
        reasonBody
      );
    }

    recomputeGoalSummary(goalId, companyId);
    logAudit(
      req.user!.id,
      companyId,
      'UPDATE',
      'goal_progress',
      `Andamento mensal (${monthLabel}) atualizado na meta: ${String(goalRow.name)}`
    );
    db.exec('COMMIT');

    const updatedGoal = db
      .prepare(`SELECT * FROM goals WHERE id = ? AND company_id = ?`)
      .get(goalId, companyId) as Record<string, unknown>;
    const progressRows = db
      .prepare(
        `SELECT * FROM goal_monthly_progress WHERE company_id = ? ORDER BY year ASC, month ASC`
      )
      .all(companyId) as Record<string, unknown>[];
    const history = db
      .prepare(
        `SELECT id, goal_id as goalId, company_id as companyId, previous_target as previousTarget, new_target as newTarget, previous_current as previousCurrent, new_current as newCurrent, reason, created_at as createdAt FROM goal_history WHERE company_id = ? ORDER BY id DESC`
      )
      .all(companyId);

    res.json({
      goal: mapGoalRow(updatedGoal),
      progress: progressRows.map(mapGoalProgressRow),
      history,
    });
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    console.error('[PUT /goals/:id/progress] failed:', err);
    res.status(500).json({ error: 'Não foi possível salvar o andamento mensal da meta.' });
  }
});

apiRouter.delete('/companies/:companyId/goals/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`UPDATE goals SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    Number(req.params.id),
    companyId
  );
  res.json({ ok: true });
});

// =============================
// ACTION PLANS (5W2H & KANBAN)
// =============================
function mapActionRow(
  r: Record<string, unknown>,
  currentLookup?: Map<number, { value: number | null; periodLabel: string }>
) {
  const indicatorId = r.indicator_id ? Number(r.indicator_id) : null;
  const currentInfo = indicatorId && currentLookup ? currentLookup.get(indicatorId) : undefined;
  return {
    id: r.id,
    companyId: r.company_id,
    title: r.title,
    what: r.what || '',
    why: r.why || '',
    whereText: r.where_text || '',
    whenDate: r.when_date || '',
    who: r.who || '',
    how: r.how || '',
    howMuch: r.how_much ?? 0,
    objectiveId: r.objective_id ?? null,
    indicatorId,
    baselineIndicatorValue:
      r.baseline_indicator_value === null || r.baseline_indicator_value === undefined
        ? null
        : Number(r.baseline_indicator_value),
    baselinePeriodLabel: String(r.baseline_period_label || ''),
    currentIndicatorValue: currentInfo ? currentInfo.value : null,
    currentIndicatorPeriod: currentInfo ? currentInfo.periodLabel : '',
    goalId: r.goal_id ?? null,
    diagnosticId: r.diagnostic_id ?? null,
    meetingId: r.meeting_id ?? null,
    priority: r.priority || 'alta',
    startDate: r.start_date || '',
    dueDate: r.due_date || '',
    completionPercent: r.completion_percent ?? 0,
    checklist: safeJson(r.checklist_json, []),
    attachments: safeJson(r.attachments_json, []),
    notes: r.notes || '',
    status: r.status || 'todo',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

apiRouter.get('/companies/:companyId/action-plans', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const rows = db
    .prepare(`SELECT * FROM action_plans WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`)
    .all(companyId) as Record<string, unknown>[];

  const indicatorIds = rows
    .map((r) => (r.indicator_id ? Number(r.indicator_id) : 0))
    .filter((id) => id > 0);
  const currentLookup = resolveIndicatorCurrentValues(
    companyId,
    indicatorIds,
    year && Number.isInteger(year) ? year : undefined,
    month && Number.isInteger(month) ? month : undefined
  );

  // Backfill baseline lazily in response for legacy actions that already had indicator_id before Phase 3
  const enriched = rows.map((r) => {
    const indId = r.indicator_id ? Number(r.indicator_id) : null;
    if (
      indId &&
      (r.baseline_indicator_value === null || r.baseline_indicator_value === undefined)
    ) {
      const snap = snapshotIndicatorBaseline(companyId, indId, String(r.start_date || ''));
      if (snap.value !== null) {
        return mapActionRow(
          {
            ...r,
            baseline_indicator_value: snap.value,
            baseline_period_label: snap.periodLabel,
          },
          currentLookup
        );
      }
    }
    return mapActionRow(r, currentLookup);
  });

  res.json(enriched);
});

const actionSchema = z.object({
  title: z.string().min(2, 'Informe o título do plano de ação.'),
  what: z.string().optional().default(''),
  why: z.string().optional().default(''),
  whereText: z.string().optional().default(''),
  whenDate: z.string().optional().default(''),
  who: z.string().optional().default(''),
  how: z.string().optional().default(''),
  howMuch: z.number().optional().default(0),
  objectiveId: z.number().int().positive().nullable().optional().default(null),
  indicatorId: z.number().int().positive().nullable().optional().default(null),
  baselineIndicatorValue: z.number().nullable().optional(),
  baselinePeriodLabel: z.string().max(40).optional(),
  goalId: z.number().int().positive().nullable().optional().default(null),
  diagnosticId: z.number().int().positive().nullable().optional().default(null),
  meetingId: z.number().int().positive().nullable().optional().default(null),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta'),
  startDate: z.string().optional().default(''),
  dueDate: z.string().optional().default(''),
  completionPercent: z.number().int().min(0).max(100).optional().default(0),
  checklist: z
    .array(z.object({ id: z.string(), text: z.string(), done: z.boolean() }))
    .optional()
    .default([]),
  attachments: z.array(z.object({ name: z.string(), url: z.string().optional() })).optional().default([]),
  notes: z.string().optional().default(''),
  status: z.enum(['backlog', 'todo', 'in_progress', 'waiting', 'done']).optional().default('todo'),
});

apiRouter.post('/companies/:companyId/action-plans', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = actionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const effectiveStartDate = d.startDate || new Date().toISOString().slice(0, 10);

  let baselineVal: number | null =
    d.baselineIndicatorValue !== undefined ? d.baselineIndicatorValue : null;
  let baselineLabel = d.baselinePeriodLabel ?? '';
  if (d.indicatorId && baselineVal === null) {
    const snap = snapshotIndicatorBaseline(companyId, d.indicatorId, effectiveStartDate);
    baselineVal = snap.value;
    if (!baselineLabel) baselineLabel = snap.periodLabel;
  }

  const r = db
    .prepare(`
      INSERT INTO action_plans (
        company_id, title, what, why, where_text, when_date, who, how, how_much,
        objective_id, indicator_id, baseline_indicator_value, baseline_period_label,
        goal_id, diagnostic_id, meeting_id,
        priority, start_date, due_date, completion_percent, checklist_json,
        attachments_json, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.title.trim(),
      d.what || d.title.trim(),
      d.why,
      d.whereText,
      d.whenDate || d.dueDate,
      d.who,
      d.how,
      d.howMuch,
      d.objectiveId,
      d.indicatorId,
      baselineVal,
      baselineLabel,
      d.goalId,
      d.diagnosticId,
      d.meetingId,
      d.priority,
      effectiveStartDate,
      d.dueDate || d.whenDate,
      d.status === 'done' ? 100 : d.completionPercent,
      JSON.stringify(d.checklist),
      JSON.stringify(d.attachments),
      d.notes,
      d.status
    );
  logAudit(req.user!.id, companyId, 'CREATE', 'action_plan', `Plano de ação criado: ${d.title}`);
  const row = db.prepare(`SELECT * FROM action_plans WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  const currentLookup = d.indicatorId
    ? resolveIndicatorCurrentValues(companyId, [d.indicatorId])
    : undefined;
  res.status(201).json(mapActionRow(row, currentLookup));
});

apiRouter.put('/companies/:companyId/action-plans/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const current = db
    .prepare(`SELECT * FROM action_plans WHERE id = ? AND company_id = ?`)
    .get(id, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Plano de ação não encontrado.' });
    return;
  }
  const parsed = actionSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const nextStatus = d.status ?? String(current.status);
  let nextCompletion = d.completionPercent ?? Number(current.completion_percent);
  if (nextStatus === 'done' && d.completionPercent === undefined) {
    nextCompletion = 100;
  }

  const nextIndicatorId =
    d.indicatorId !== undefined ? d.indicatorId : (current.indicator_id as number | null);
  const prevIndicatorId = current.indicator_id ? Number(current.indicator_id) : null;
  const nextStartDate = String(d.startDate ?? current.start_date ?? '');

  let nextBaselineValue: number | null =
    d.baselineIndicatorValue !== undefined
      ? d.baselineIndicatorValue
      : current.baseline_indicator_value !== null && current.baseline_indicator_value !== undefined
        ? Number(current.baseline_indicator_value)
        : null;
  let nextBaselineLabel =
    d.baselinePeriodLabel !== undefined
      ? d.baselinePeriodLabel
      : String(current.baseline_period_label ?? '');

  if (!nextIndicatorId) {
    nextBaselineValue = null;
    nextBaselineLabel = '';
  } else if (
    (nextIndicatorId !== prevIndicatorId && d.baselineIndicatorValue === undefined) ||
    (nextBaselineValue === null && d.baselineIndicatorValue === undefined)
  ) {
    const snap = snapshotIndicatorBaseline(companyId, nextIndicatorId, nextStartDate);
    nextBaselineValue = snap.value;
    nextBaselineLabel = snap.periodLabel;
  }

  db.prepare(`
    UPDATE action_plans SET
      title = ?, what = ?, why = ?, where_text = ?, when_date = ?, who = ?, how = ?, how_much = ?,
      objective_id = ?, indicator_id = ?, baseline_indicator_value = ?, baseline_period_label = ?,
      goal_id = ?, diagnostic_id = ?, meeting_id = ?,
      priority = ?, start_date = ?, due_date = ?, completion_percent = ?,
      checklist_json = ?, attachments_json = ?, notes = ?, status = ?, updated_at = datetime('now')
    WHERE id = ? AND company_id = ?
  `).run(
    d.title ?? current.title,
    d.what ?? current.what,
    d.why ?? current.why,
    d.whereText ?? current.where_text,
    d.whenDate ?? current.when_date,
    d.who ?? current.who,
    d.how ?? current.how,
    d.howMuch ?? current.how_much,
    d.objectiveId !== undefined ? d.objectiveId : current.objective_id,
    nextIndicatorId,
    nextBaselineValue,
    nextBaselineLabel,
    d.goalId !== undefined ? d.goalId : current.goal_id,
    d.diagnosticId !== undefined ? d.diagnosticId : current.diagnostic_id,
    d.meetingId !== undefined ? d.meetingId : current.meeting_id,
    d.priority ?? current.priority,
    nextStartDate,
    d.dueDate ?? current.due_date,
    nextCompletion,
    d.checklist ? JSON.stringify(d.checklist) : current.checklist_json,
    d.attachments ? JSON.stringify(d.attachments) : current.attachments_json,
    d.notes ?? current.notes,
    nextStatus,
    id,
    companyId
  );

  if (d.status && d.status !== current.status) {
    logAudit(
      req.user!.id,
      companyId,
      'MOVE',
      'action_plan',
      `Ação "${d.title ?? current.title}" movida para ${nextStatus}.`
    );
  }
  const updated = db.prepare(`SELECT * FROM action_plans WHERE id = ?`).get(id) as Record<string, unknown>;
  const currentLookup = nextIndicatorId
    ? resolveIndicatorCurrentValues(companyId, [nextIndicatorId])
    : undefined;
  res.json(mapActionRow(updated, currentLookup));
});

apiRouter.delete('/companies/:companyId/action-plans/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`UPDATE action_plans SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`).run(
    Number(req.params.id),
    companyId
  );
  res.json({ ok: true });
});

// =============================
// MEETINGS & FOLLOW-UPS
// =============================
function mapMeetingRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    companyId: r.company_id,
    meetingDate: r.meeting_date,
    title: r.title,
    participants: r.participants || '',
    agenda: r.agenda || '',
    resultsAnalyzed: r.results_analyzed || '',
    positives: r.positives || '',
    problemsIdentified: r.problems_identified || '',
    decisions: r.decisions || '',
    pendingItems: r.pending_items || '',
    recommendations: r.recommendations || '',
    nextSteps: r.next_steps || '',
    nextMeetingDate: r.next_meeting_date || '',
    createdAt: r.created_at,
  };
}

apiRouter.get('/companies/:companyId/meetings', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT * FROM meetings WHERE company_id = ? ORDER BY meeting_date DESC, id DESC`)
    .all(companyId) as Record<string, unknown>[];
  res.json(rows.map(mapMeetingRow));
});

const meetingSchema = z.object({
  meetingDate: z.string().min(4),
  title: z.string().min(2, 'Informe o título da reunião.'),
  participants: z.string().optional().default(''),
  agenda: z.string().optional().default(''),
  resultsAnalyzed: z.string().optional().default(''),
  positives: z.string().optional().default(''),
  problemsIdentified: z.string().optional().default(''),
  decisions: z.string().optional().default(''),
  pendingItems: z.string().optional().default(''),
  recommendations: z.string().optional().default(''),
  nextSteps: z.string().optional().default(''),
  nextMeetingDate: z.string().optional().default(''),
});

apiRouter.post('/companies/:companyId/meetings', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = meetingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO meetings (
        company_id, meeting_date, title, participants, agenda, results_analyzed,
        positives, problems_identified, decisions, pending_items, recommendations,
        next_steps, next_meeting_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.meetingDate,
      d.title.trim(),
      d.participants,
      d.agenda,
      d.resultsAnalyzed,
      d.positives,
      d.problemsIdentified,
      d.decisions,
      d.pendingItems,
      d.recommendations,
      d.nextSteps,
      d.nextMeetingDate
    );
  logAudit(req.user!.id, companyId, 'CREATE', 'meeting', `Acompanhamento registrado: ${d.title}`);
  const row = db.prepare(`SELECT * FROM meetings WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapMeetingRow(row));
});

apiRouter.put('/companies/:companyId/meetings/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const id = Number(req.params.id);
  const current = db
    .prepare(`SELECT * FROM meetings WHERE id = ? AND company_id = ?`)
    .get(id, companyId) as DbRow | undefined;
  if (!current) {
    res.status(404).json({ error: 'Reunião não encontrada.' });
    return;
  }
  const parsed = meetingSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE meetings SET
      meeting_date = ?, title = ?, participants = ?, agenda = ?, results_analyzed = ?,
      positives = ?, problems_identified = ?, decisions = ?, pending_items = ?,
      recommendations = ?, next_steps = ?, next_meeting_date = ?
    WHERE id = ? AND company_id = ?
  `).run(
    d.meetingDate ?? current.meeting_date,
    d.title ?? current.title,
    d.participants ?? current.participants,
    d.agenda ?? current.agenda,
    d.resultsAnalyzed ?? current.results_analyzed,
    d.positives ?? current.positives,
    d.problemsIdentified ?? current.problems_identified,
    d.decisions ?? current.decisions,
    d.pendingItems ?? current.pending_items,
    d.recommendations ?? current.recommendations,
    d.nextSteps ?? current.next_steps,
    d.nextMeetingDate ?? current.next_meeting_date,
    id,
    companyId
  );
  const updated = db.prepare(`SELECT * FROM meetings WHERE id = ?`).get(id) as Record<string, unknown>;
  res.json(mapMeetingRow(updated));
});

apiRouter.delete('/companies/:companyId/meetings/:id', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  db.prepare(`DELETE FROM meetings WHERE id = ? AND company_id = ?`).run(Number(req.params.id), companyId);
  res.json({ ok: true });
});

// =============================
// SAVED REPORTS
// =============================
const reportMeetingBlocksSchema = z
  .object({
    meetingDate: z.string().optional().default(''),
    meetingTitle: z.string().optional().default(''),
    participants: z.string().optional().default(''),
    agenda: z.string().optional().default(''),
    decisions: z.string().optional().default(''),
    pendingItems: z.string().optional().default(''),
    nextSteps: z.string().optional().default(''),
    nextMeetingDate: z.string().optional().default(''),
  })
  .nullable()
  .optional();

const savedReportSchema = z.object({
  title: z.string().trim().min(2, 'Informe o título do relatório.').max(220),
  reportType: z
    .enum([
      'mensal',
      'trimestral',
      'anual',
      'diagnostico',
      'financeiro',
      'comercial',
      'estoque',
      'estrategico',
      'metas',
      'planos_acao',
      'reuniao',
    ])
    .optional()
    .default('mensal'),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  selectedIndicatorIds: z.array(z.number().int().positive()).optional().default([]),
  includeCharts: z.boolean().optional().default(true),
  includeObjectives: z.boolean().optional().default(true),
  includeGoals: z.boolean().optional().default(true),
  includeActions: z.boolean().optional().default(true),
  includeDiagnostics: z.boolean().optional().default(true),
  observations: z.string().optional().default(''),
  consultantConclusion: z.string().optional().default(''),
  meetingId: z.number().int().positive().nullable().optional().default(null),
  meetingBlocks: reportMeetingBlocksSchema,
});

function mapSavedReportRow(r: Record<string, unknown>) {
  const parsedBlocks = safeJson<Record<string, unknown> | null>(r.meeting_blocks_json, null);
  const hasMeetingBlocks =
    parsedBlocks && typeof parsedBlocks === 'object' && Object.keys(parsedBlocks).length > 0;
  return {
    id: r.id,
    companyId: r.company_id,
    title: r.title,
    reportType: r.report_type,
    year: r.year,
    month: r.month,
    selectedIndicatorIds: safeJson(r.selected_indicator_ids_json, []),
    includeCharts: Boolean(r.include_charts),
    includeObjectives: Boolean(r.include_objectives),
    includeGoals: Boolean(r.include_goals),
    includeActions: Boolean(r.include_actions),
    includeDiagnostics: Boolean(r.include_diagnostics),
    observations: r.observations || '',
    consultantConclusion: r.consultant_conclusion || '',
    meetingId: r.meeting_id ? Number(r.meeting_id) : null,
    meetingBlocks: hasMeetingBlocks ? parsedBlocks : null,
    createdAt: r.created_at,
  };
}

apiRouter.get('/companies/:companyId/reports', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const rows = db
    .prepare(`SELECT * FROM saved_reports WHERE company_id = ? ORDER BY id DESC`)
    .all(companyId) as Record<string, unknown>[];
  res.json(rows.map(mapSavedReportRow));
});

apiRouter.post('/companies/:companyId/reports', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const parsed = savedReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados do relatório inválidos.' });
    return;
  }
  const d = parsed.data;
  const r = db
    .prepare(`
      INSERT INTO saved_reports (
        company_id, title, report_type, year, month, selected_indicator_ids_json,
        include_charts, include_objectives, include_goals, include_actions,
        include_diagnostics, observations, consultant_conclusion,
        meeting_id, meeting_blocks_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      companyId,
      d.title,
      d.reportType,
      d.year ?? new Date().getFullYear(),
      d.month ?? new Date().getMonth() + 1,
      JSON.stringify(d.selectedIndicatorIds),
      d.includeCharts ? 1 : 0,
      d.includeObjectives ? 1 : 0,
      d.includeGoals ? 1 : 0,
      d.includeActions ? 1 : 0,
      d.includeDiagnostics ? 1 : 0,
      d.observations,
      d.consultantConclusion,
      d.meetingId,
      JSON.stringify(d.meetingBlocks ?? {})
    );
  logAudit(req.user!.id, companyId, 'CREATE', 'report', `Relatório salvo: ${d.title}`);
  const row = db
    .prepare(`SELECT * FROM saved_reports WHERE id = ?`)
    .get(Number(r.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json(mapSavedReportRow(row));
});

// =============================
// REUSABLE TEMPLATES (STRUCTURE ONLY, NEVER CLIENT RESULTS)
// =============================
function applyTemplateToCompany(templateId: number, ownerId: number, targetCompanyId: number): number {
  const tpl = db
    .prepare(`SELECT * FROM templates WHERE id = ? AND owner_id = ?`)
    .get(templateId, ownerId) as { name: string; payload_json: string } | undefined;
  if (!tpl) return 0;

  const payload = safeJson<{
    indicators?: {
      code: string;
      name: string;
      description?: string;
      category?: string;
      department?: string;
      perspective?: string;
      unit?: string;
      type?: string;
      formula?: string;
      aggregation?: string;
      direction?: string;
      decimals?: number;
      source?: string;
    }[];
    objectives?: {
      name: string;
      description?: string;
      perspective?: string;
      department?: string;
      justification?: string;
      priority?: string;
      initiatives?: string[];
    }[];
  }>(tpl.payload_json, {});

  const existingCodes = new Set(
    (
      db
        .prepare(`SELECT code FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
        .all(targetCompanyId) as { code: string }[]
    ).map((x) => x.code)
  );
  let maxSort = (
    db
      .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`)
      .get(targetCompanyId) as { m: number }
  ).m;

  const insInd = db.prepare(`
    INSERT INTO indicators (
      company_id, code, name, description, category, department, perspective,
      unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
  `);

  let appliedCount = 0;
  for (const ind of payload.indicators || []) {
    if (!ind.code || existingCodes.has(ind.code)) continue;
    maxSort++;
    insInd.run(
      targetCompanyId,
      ind.code,
      ind.name,
      ind.description || '',
      ind.category || 'Financeiros',
      ind.department || 'Financeiro',
      ind.perspective || 'financeira',
      ind.unit || 'currency',
      ind.type || 'manual',
      ind.formula || '',
      ind.aggregation || 'sum',
      ind.source || '',
      ind.direction || 'higher_better',
      ind.decimals ?? 2,
      maxSort
    );
    existingCodes.add(ind.code);
    appliedCount++;
  }

  const insObj = db.prepare(`
    INSERT INTO strategic_objectives (
      company_id, name, description, perspective, department, justification, priority, status, initiatives_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'nao_iniciado', ?)
  `);
  for (const obj of payload.objectives || []) {
    insObj.run(
      targetCompanyId,
      obj.name,
      obj.description || '',
      obj.perspective || 'financeira',
      obj.department || 'Diretoria',
      obj.justification || '',
      obj.priority || 'alta',
      JSON.stringify(obj.initiatives || [])
    );
    appliedCount++;
  }

  logAudit(
    ownerId,
    targetCompanyId,
    'APPLY_TEMPLATE',
    'template',
    `Template "${tpl.name}" aplicado (apenas estruturas, sem dados financeiros).`
  );
  return appliedCount;
}

apiRouter.get('/templates', requireAuth, (req: AuthRequest, res) => {
  const rows = db
    .prepare(`SELECT * FROM templates WHERE owner_id = ? ORDER BY is_system DESC, id DESC`)
    .all(req.user!.id) as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      ownerId: r.owner_id,
      name: r.name,
      category: r.category,
      description: r.description || '',
      isSystem: Boolean(r.is_system),
      payload: safeJson(r.payload_json, {}),
      createdAt: r.created_at,
    }))
  );
});

apiRouter.post('/templates/from-company/:companyId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const name = String(req.body?.name || '').trim();
  const category = String(req.body?.category || 'Personalizado').trim();
  const description = String(req.body?.description || '').trim();
  if (name.length < 2) {
    res.status(400).json({ error: 'Informe um nome para o template.' });
    return;
  }

  // Extract ONLY structures (indicators + formulas + objectives), NEVER entries or results!
  const inds = db
    .prepare(
      `SELECT code, name, description, category, department, perspective, unit, type, formula, aggregation, direction, decimals, source
       FROM indicators WHERE company_id = ? AND archived_at IS NULL`
    )
    .all(companyId);

  const objs = db
    .prepare(
      `SELECT name, description, perspective, department, justification, priority, initiatives_json
       FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL`
    )
    .all(companyId) as Record<string, unknown>[];

  const payload = {
    indicators: inds,
    objectives: objs.map((o) => ({
      name: o.name,
      description: o.description,
      perspective: o.perspective,
      department: o.department,
      justification: o.justification,
      priority: o.priority,
      initiatives: safeJson(o.initiatives_json, []),
    })),
  };

  const r = db
    .prepare(
      `INSERT INTO templates (owner_id, name, category, description, is_system, payload_json) VALUES (?, ?, ?, ?, 0, ?)`
    )
    .run(req.user!.id, name, category, description, JSON.stringify(payload));
  logAudit(req.user!.id, companyId, 'CREATE', 'template', `Template reutilizável criado: ${name}`);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

apiRouter.post('/templates/:templateId/apply/:companyId', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;
  const appliedCount = applyTemplateToCompany(Number(req.params.templateId), req.user!.id, companyId);
  res.json({ ok: true, appliedCount });
});

apiRouter.delete('/templates/:templateId', requireAuth, (req: AuthRequest, res) => {
  db.prepare(`DELETE FROM templates WHERE id = ? AND owner_id = ? AND is_system = 0`).run(
    Number(req.params.templateId),
    req.user!.id
  );
  res.json({ ok: true });
});

// =============================
// GLOBAL SEARCH (SCOPED TO OWNER + ACTIVE COMPANY)
// =============================
apiRouter.get('/search', requireAuth, (req: AuthRequest, res) => {
  const q = String(req.query.q || '').trim();
  const companyId = req.query.companyId ? Number(req.query.companyId) : null;
  if (q.length < 2) {
    res.json({ companies: [], indicators: [], objectives: [], actions: [], diagnostics: [] });
    return;
  }
  const like = `%${q}%`;
  const companies = db
    .prepare(
      `SELECT id, trade_name as name, segment, is_demo as isDemo FROM companies
       WHERE owner_id = ? AND archived_at IS NULL AND (trade_name LIKE ? OR legal_name LIKE ? OR cnpj LIKE ?)
       LIMIT 6`
    )
    .all(req.user!.id, like, like, like);

  if (!companyId || !assertCompanyOwnership(companyId, req.user!.id)) {
    res.json({ companies, indicators: [], objectives: [], actions: [], diagnostics: [] });
    return;
  }

  const indicators = db
    .prepare(
      `SELECT id, name, category, code FROM indicators WHERE company_id = ? AND archived_at IS NULL AND (name LIKE ? OR code LIKE ? OR category LIKE ?) LIMIT 6`
    )
    .all(companyId, like, like, like);
  const objectives = db
    .prepare(
      `SELECT id, name, perspective FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL AND (name LIKE ? OR description LIKE ?) LIMIT 6`
    )
    .all(companyId, like, like);
  const actions = db
    .prepare(
      `SELECT id, title as name, status, who FROM action_plans WHERE company_id = ? AND archived_at IS NULL AND (title LIKE ? OR what LIKE ? OR who LIKE ?) LIMIT 6`
    )
    .all(companyId, like, like, like);
  const diagnostics = db
    .prepare(
      `SELECT id, title as name, priority FROM diagnostics WHERE company_id = ? AND archived_at IS NULL AND (title LIKE ? OR description LIKE ?) LIMIT 6`
    )
    .all(companyId, like, like);

  res.json({ companies, indicators, objectives, actions, diagnostics });
});

// =============================
// INITIAL FINANCIAL ANALYSIS (RAIO-X) & CROSS-MODULE SYNC
// =============================
const initialAnalysisInputSchema = z.object({
  activityType: z.enum(['comercio', 'servicos', 'industria', 'misto']),
  currentTaxRegime: z.enum(['simples_nacional', 'lucro_presumido', 'lucro_real', 'mei']),
  monthlyRevenue: z.number().finite().min(0).max(1e10),
  rbt12: z.number().finite().min(0).max(1e11).nullable(),
  monthlySalesCount: z.number().finite().min(0).max(1e8),
  salesDeductionsPct: z.number().finite().min(0).max(80),
  customEffectiveTaxPct: z.number().finite().min(0).max(80).nullable(),
  issRatePct: z.number().finite().min(2).max(5),
  icmsEffectivePct: z.number().finite().min(0).max(25),
  cmvOrDirectCost: z.number().finite().min(0).max(1e10),
  cardAndMarketplaceFees: z.number().finite().min(0).max(1e10),
  salesCommissions: z.number().finite().min(0).max(1e10),
  otherVariableCosts: z.number().finite().min(0).max(1e10),
  fixedExpenses: z.number().finite().min(0).max(1e10),
  payrollTotal: z.number().finite().min(0).max(1e10),
  proLabore: z.number().finite().min(0).max(1e10),
  debtServiceMonthly: z.number().finite().min(0).max(1e10),
  desiredProfit: z.number().finite().min(0).max(1e10),
  pmrDays: z.number().finite().min(0).max(365),
  pmeDays: z.number().finite().min(0).max(365),
  pmpDays: z.number().finite().min(0).max(365),
  currentCashBalance: z.number().finite().min(0).max(1e10),
  accountsReceivable: z.number().finite().min(0).max(1e10).nullable(),
  inventoryValue: z.number().finite().min(0).max(1e10).nullable(),
  accountsPayable: z.number().finite().min(0).max(1e10).nullable(),
  notes: z.string().max(4000).default(''),
});

function buildSmartInitialInputFromCompany(companyId: number): InitialAnalysisInput {
  const company = db
    .prepare(`SELECT segment, tax_regime FROM companies WHERE id = ?`)
    .get(companyId) as { segment: string; tax_regime: string } | undefined;

  const base: InitialAnalysisInput = {
    ...DEFAULT_INITIAL_ANALYSIS_INPUT,
    activityType: inferActivityFromSegment(company?.segment),
    currentTaxRegime: mapCompanyTaxRegimeToKey(company?.tax_regime),
  };
  if (base.activityType === 'servicos') {
    base.pmeDays = 0;
  }

  // Pull latest filled monthly_entries if available so existing clients pre-populate seamlessly
  const latestPeriod = db
    .prepare(
      `SELECT year, month FROM monthly_entries
       WHERE company_id = ? AND value IS NOT NULL
       ORDER BY year DESC, month DESC LIMIT 1`
    )
    .get(companyId) as { year: number; month: number } | undefined;

  if (latestPeriod) {
    const rows = db
      .prepare(
        `SELECT i.code, e.value
         FROM monthly_entries e
         JOIN indicators i ON i.id = e.indicator_id
         WHERE e.company_id = ? AND e.year = ? AND e.month = ? AND e.value IS NOT NULL`
      )
      .all(companyId, latestPeriod.year, latestPeriod.month) as { code: string; value: number }[];
    const byCode = new Map(rows.map((r) => [r.code, Number(r.value)]));
    if (byCode.has('FAT_BRUTO')) base.monthlyRevenue = Math.max(0, byCode.get('FAT_BRUTO')!);
    if (byCode.has('CMV')) base.cmvOrDirectCost = Math.max(0, byCode.get('CMV')!);
    if (byCode.has('DESPESAS_VARIAVEIS')) base.otherVariableCosts = Math.max(0, byCode.get('DESPESAS_VARIAVEIS')!);
    if (byCode.has('DESPESAS_FIXAS')) base.fixedExpenses = Math.max(0, byCode.get('DESPESAS_FIXAS')!);
    if (byCode.has('VOL_VENDAS')) base.monthlySalesCount = Math.max(0, byCode.get('VOL_VENDAS')!);
    if (byCode.has('CONTAS_RECEBER')) base.accountsReceivable = Math.max(0, byCode.get('CONTAS_RECEBER')!);
    if (byCode.has('CONTAS_PAGAR')) base.accountsPayable = Math.max(0, byCode.get('CONTAS_PAGAR')!);
    if (byCode.has('CAPITAL_GIRO')) base.currentCashBalance = Math.max(0, byCode.get('CAPITAL_GIRO')!);
  }

  return base;
}

apiRouter.get('/companies/:companyId/initial-analysis', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const row = db
    .prepare(
      `SELECT input_json, last_applied_at, applied_year, applied_month, updated_at
       FROM company_initial_analyses WHERE company_id = ?`
    )
    .get(companyId) as
    | {
        input_json: string;
        last_applied_at: string | null;
        applied_year: number | null;
        applied_month: number | null;
        updated_at: string | null;
      }
    | undefined;

  if (!row) {
    res.json({
      companyId,
      input: buildSmartInitialInputFromCompany(companyId),
      lastAppliedAt: null,
      appliedYear: null,
      appliedMonth: null,
      updatedAt: null,
    });
    return;
  }

  const savedInput = safeJson<Partial<InitialAnalysisInput>>(row.input_json, {});
  res.json({
    companyId,
    input: { ...DEFAULT_INITIAL_ANALYSIS_INPUT, ...savedInput },
    lastAppliedAt: row.last_applied_at,
    appliedYear: row.applied_year,
    appliedMonth: row.applied_month,
    updatedAt: row.updated_at,
  });
});

apiRouter.put('/companies/:companyId/initial-analysis', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const parsed = initialAnalysisInputSchema.safeParse(req.body?.input ?? req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados da análise inválidos.' });
    return;
  }

  db.prepare(
    `INSERT INTO company_initial_analyses (company_id, input_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(company_id) DO UPDATE SET
       input_json = excluded.input_json,
       updated_at = datetime('now')`
  ).run(companyId, JSON.stringify(parsed.data));

  logAudit(req.user!.id, companyId, 'UPDATE', 'initial_analysis', 'Raio-X inicial financeiro e tributário salvo.');

  const row = db
    .prepare(
      `SELECT last_applied_at, applied_year, applied_month, updated_at FROM company_initial_analyses WHERE company_id = ?`
    )
    .get(companyId) as {
    last_applied_at: string | null;
    applied_year: number | null;
    applied_month: number | null;
    updated_at: string | null;
  };

  res.json({
    companyId,
    input: parsed.data,
    lastAppliedAt: row.last_applied_at,
    appliedYear: row.applied_year,
    appliedMonth: row.applied_month,
    updatedAt: row.updated_at,
  });
});

const selectedActionSchema = z.object({
  title: z.string().trim().min(3).max(180),
  what: z.string().trim().max(600).default(''),
  why: z.string().trim().max(600).default(''),
  whereText: z.string().trim().max(120).default('Financeiro / Diretoria'),
  who: z.string().trim().max(120).default('Diretoria & Consultoria'),
  how: z.string().trim().max(800).default(''),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).default('alta'),
  linkedIndicatorCode: z.string().trim().max(40).optional(),
  relatedFindingId: z.string().trim().max(60).optional(),
});

const applyInitialAnalysisSchema = z.object({
  input: initialAnalysisInputSchema,
  year: z.number().int().min(2020).max(2035),
  month: z.number().int().min(1).max(12),
  syncIndicatorsAndEntries: z.boolean().default(true),
  syncDiagnostics: z.boolean().default(true),
  syncMindMap: z.boolean().default(true),
  syncGoalsAndActions: z.boolean().default(true),
  updateCompanyTaxRegime: z.boolean().default(false),
  selectedActions: z.array(selectedActionSchema).max(12).optional(),
});

apiRouter.post('/companies/:companyId/initial-analysis/apply', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const parsed = applyInitialAnalysisSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Parâmetros inválidos.' });
    return;
  }

  const {
    input,
    year,
    month,
    syncIndicatorsAndEntries,
    syncDiagnostics,
    syncMindMap,
    syncGoalsAndActions,
    updateCompanyTaxRegime,
    selectedActions,
  } = parsed.data;

  const analysis = calculateInitialAnalysis(input);

  // Persist the input + last_applied metadata
  db.prepare(
    `INSERT INTO company_initial_analyses (company_id, input_json, last_applied_at, applied_year, applied_month, updated_at)
     VALUES (?, ?, datetime('now'), ?, ?, datetime('now'))
     ON CONFLICT(company_id) DO UPDATE SET
       input_json = excluded.input_json,
       last_applied_at = datetime('now'),
       applied_year = excluded.applied_year,
       applied_month = excluded.applied_month,
       updated_at = datetime('now')`
  ).run(companyId, JSON.stringify(input), year, month);

  const summary = {
    indicatorsEnsured: 0,
    entriesUpserted: 0,
    diagnosticsCreated: 0,
    mindMapNodesAdded: 0,
    goalsCreated: 0,
    actionsCreated: 0,
    taxRegimeUpdated: false,
  };

  // 1) Update company tax regime if requested
  if (updateCompanyTaxRegime) {
    const regimeLabel = mapTaxRegimeKeyToLabel(input.currentTaxRegime);
    db.prepare(`UPDATE companies SET tax_regime = ? WHERE id = ?`).run(regimeLabel, companyId);
    summary.taxRegimeUpdated = true;
  }

  // 2) Ensure essential SME indicators exist and upsert baseline entries for (year, month)
  const indicatorIdByCode = new Map<string, number>();
  const existingInds = db
    .prepare(`SELECT id, code FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
    .all(companyId) as { id: number; code: string }[];
  for (const row of existingInds) {
    indicatorIdByCode.set(row.code, row.id);
  }

  if (syncIndicatorsAndEntries) {
    const coreCodes = [
      'FAT_BRUTO',
      'DEDUCOES_VENDAS',
      'RECEITA_LIQUIDA',
      'ALIQUOTA_EFETIVA',
      'CMV',
      'CMV_PCT',
      'LUCRO_BRUTO',
      'MARGEM_BRUTA',
      'DESPESAS_VARIAVEIS',
      'MARGEM_CONTRIB',
      'MARGEM_CONTRIB_PCT',
      'DESPESAS_FIXAS',
      'EBITDA',
      'MARGEM_EBITDA',
      'LUCRO_LIQUIDO',
      'MARGEM_LIQUIDA',
      'PONTO_EQUILIBRIO',
      'NCG',
      'CAPITAL_GIRO',
      'CONTAS_RECEBER',
      'CONTAS_PAGAR',
      'VOL_VENDAS',
      'TICKET_MEDIO',
    ];

    const insInd = db.prepare(`
      INSERT INTO indicators (
        company_id, code, name, description, category, department, perspective,
        unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
    `);

    let sortBase = existingInds.length + 1;
    for (const code of coreCodes) {
      if (indicatorIdByCode.has(code)) continue;
      const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
      if (!spec) continue;
      const r = insInd.run(
        companyId,
        spec.code,
        spec.name,
        spec.description,
        spec.category,
        spec.department,
        spec.perspective,
        spec.unit,
        spec.type,
        spec.formula,
        spec.aggregation,
        spec.source,
        spec.direction,
        spec.decimals,
        sortBase++
      );
      indicatorIdByCode.set(code, Number(r.lastInsertRowid));
      summary.indicatorsEnsured++;
    }

    const variableExCmv =
      input.cardAndMarketplaceFees + input.salesCommissions + input.otherVariableCosts;
    const manualValues: Record<string, number | null> = {
      FAT_BRUTO: analysis.monthlyRevenue,
      DEDUCOES_VENDAS: analysis.deductionsValue + analysis.estimatedTaxValue,
      CMV: input.cmvOrDirectCost,
      DESPESAS_VARIAVEIS: variableExCmv,
      DESPESAS_FIXAS: analysis.totalFixedCosts,
      LUCRO_LIQUIDO: analysis.netProfit,
      NCG: analysis.ncgValue,
      CAPITAL_GIRO: input.currentCashBalance,
      CONTAS_RECEBER:
        input.accountsReceivable !== null && input.accountsReceivable > 0
          ? input.accountsReceivable
          : Math.round((analysis.monthlyRevenue / 30) * input.pmrDays),
      CONTAS_PAGAR: analysis.pcoEstimated,
      VOL_VENDAS: input.monthlySalesCount > 0 ? input.monthlySalesCount : null,
    };

    const upsertEntry = db.prepare(`
      INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
      VALUES (?, ?, ?, ?, ?, 'Análise Inicial (Raio-X)', 'Linha de base gerada pelo Raio-X Financeiro', 0, datetime('now'))
      ON CONFLICT(company_id, indicator_id, year, month)
      DO UPDATE SET value = excluded.value, source = excluded.source, notes = excluded.notes, is_calculated = 0, updated_at = datetime('now')
    `);

    for (const [code, val] of Object.entries(manualValues)) {
      if (val === null || !Number.isFinite(val)) continue;
      const indId = indicatorIdByCode.get(code);
      if (!indId) continue;
      upsertEntry.run(companyId, indId, year, month, val);
      summary.entriesUpserted++;
    }

    recalculateCompanyFormulas(companyId, [year]);

    // Ensure at least a default executive dashboard exists for brand-new companies
    const dashCount = db
      .prepare(`SELECT COUNT(*) as c FROM dashboards WHERE company_id = ?`)
      .get(companyId) as { c: number };
    if (dashCount.c === 0) {
      const kpiIds = ['FAT_BRUTO', 'MARGEM_CONTRIB_PCT', 'LUCRO_LIQUIDO', 'PONTO_EQUILIBRIO']
        .map((c) => indicatorIdByCode.get(c))
        .filter((id): id is number => Boolean(id));
      const chartIds = ['FAT_BRUTO', 'MARGEM_CONTRIB', 'LUCRO_LIQUIDO']
        .map((c) => indicatorIdByCode.get(c))
        .filter((id): id is number => Boolean(id));
      const defaultWidgets = [
        ...kpiIds.map((indId, i) => ({
          id: `w-init-kpi-${i + 1}`,
          type: 'kpi_card',
          title:
            ['Faturamento Bruto', 'Margem de Contribuição %', 'Lucro Líquido', 'Ponto de Equilíbrio'][i] ||
            'Indicador',
          color: ['#6366F1', '#06B6D4', '#10B981', '#F59E0B'][i] || '#6366F1',
          colSpan: 3,
          rowHeight: 'sm',
          indicatorIds: [indId],
          periodMode: 'selected_month',
          showTarget: true,
          order: i + 1,
        })),
        ...(chartIds.length > 0
          ? [
              {
                id: 'w-init-chart-1',
                type: 'column_chart',
                title: 'Evolução Mensal — Receita, MC e Lucro',
                color: '#6366F1',
                colSpan: 12,
                rowHeight: 'md',
                indicatorIds: chartIds,
                periodMode: 'full_year',
                showTarget: false,
                order: 5,
              },
            ]
          : []),
      ];
      db.prepare(
        `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default)
         VALUES (?, 'Dashboard Executivo (Raio-X)', 'Diretoria', 'Painel inicial conectado aos indicadores do Raio-X Financeiro.', ?, 1)`
      ).run(companyId, JSON.stringify(defaultWidgets));
    }
  }

  // 3) Sync Findings -> Diagnostics (deduplicated by title)
  const createdDiagnosticIds: { findingId: string; diagnosticId: number; title: string }[] = [];
  if (syncDiagnostics && analysis.findings.length > 0) {
    const existingDiagRows = db
      .prepare(`SELECT id, title FROM diagnostics WHERE company_id = ? AND archived_at IS NULL`)
      .all(companyId) as { id: number; title: string }[];
    const existingDiagByTitle = new Map(
      existingDiagRows.map((d) => [d.title.trim().toLowerCase(), d.id])
    );

    const insDiag = db.prepare(`
      INSERT INTO diagnostics (
        company_id, title, description, kind, area, perspective, cause,
        impact, gravity, urgency, priority, evidences, notes, status
      ) VALUES (?, ?, ?, ?, 'Financeiro', ?, ?, ?, ?, ?, ?, ?, 'Gerado automaticamente a partir da Análise Inicial (Raio-X).', 'aberto')
    `);

    for (const f of analysis.findings) {
      const key = f.title.trim().toLowerCase();
      if (existingDiagByTitle.has(key)) {
        createdDiagnosticIds.push({
          findingId: f.id,
          diagnosticId: existingDiagByTitle.get(key)!,
          title: f.title,
        });
        continue;
      }
      const kind = f.severity === 'oportunidade' ? 'oportunidade' : f.severity === 'media' ? 'atencao' : 'problema';
      const score = f.severity === 'critica' ? 5 : f.severity === 'alta' ? 4 : 3;
      const priority = f.severity === 'oportunidade' ? 'alta' : f.severity;
      const r = insDiag.run(
        companyId,
        f.title,
        f.description,
        kind,
        f.perspective,
        f.cause,
        score,
        score,
        score,
        priority,
        f.metricLabel
      );
      const diagId = Number(r.lastInsertRowid);
      existingDiagByTitle.set(key, diagId);
      createdDiagnosticIds.push({ findingId: f.id, diagnosticId: diagId, title: f.title });
      summary.diagnosticsCreated++;
    }
  }

  // 4) Sync Findings -> Primary Mind Map (under "Financeira" or root, deduplicated by id)
  if (syncMindMap && analysis.findings.length > 0) {
    const mmRow = db
      .prepare(`SELECT id, nodes_json, edges_json FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
      .get(companyId) as { id: number; nodes_json: string; edges_json: string } | undefined;

    if (mmRow) {
      const mmNodes = safeJson<MindMapNode[]>(mmRow.nodes_json, []);
      const mmEdges = safeJson<MindMapEdge[]>(mmRow.edges_json, []);
      const existingIds = new Set(mmNodes.map((n) => n.id));
      const anchor =
        mmNodes.find((n) => n.id === 'persp-fin') ||
        mmNodes.find((n) => n.perspective === 'financeira') ||
        mmNodes.find((n) => n.category === 'root') ||
        mmNodes[0];

      if (anchor) {
        const branchId = 'raiox-financeiro-branch';
        if (!existingIds.has(branchId)) {
          mmNodes.push({
            id: branchId,
            label: 'Raio-X Financeiro & Tributário',
            description: `MC ${analysis.contributionMarginPct.toFixed(1)}% · PE R$ ${Math.round(analysis.breakEvenOperational ?? 0).toLocaleString('pt-BR')} · NCG R$ ${Math.round(analysis.ncgValue).toLocaleString('pt-BR')}`,
            category: 'custom',
            perspective: 'financeira',
            color: '#6366F1',
            shape: 'rounded',
            icon: 'target',
            x: Math.round(anchor.x - 270),
            y: Math.round(anchor.y + 120),
            parentId: anchor.id,
          });
          mmEdges.push({
            id: `e-${anchor.id}-${branchId}`,
            source: anchor.id,
            target: branchId,
            edgeStyle: 'bezier',
          });
          existingIds.add(branchId);
          summary.mindMapNodesAdded++;
        }

        const branchNode = mmNodes.find((n) => n.id === branchId)!;
        analysis.findings.slice(0, 5).forEach((f, idx) => {
          const nodeId = `raiox-${f.id}`;
          if (existingIds.has(nodeId)) return;
          const diagMatch = createdDiagnosticIds.find((d) => d.findingId === f.id);
          const color =
            f.severity === 'critica'
              ? '#EF4444'
              : f.severity === 'oportunidade'
                ? '#10B981'
                : '#F59E0B';
          mmNodes.push({
            id: nodeId,
            label: f.title,
            description: `${f.description}\nAção recomendada: ${f.recommendedAction}`,
            category: f.severity === 'oportunidade' ? 'oportunidade' : 'problema',
            classification: f.severity === 'oportunidade' ? 'oportunidade' : 'problema',
            perspective: f.perspective,
            priority: f.severity === 'oportunidade' ? 'alta' : f.severity,
            color,
            shape: 'rounded',
            icon: f.severity === 'oportunidade' ? 'trending-up' : 'alert-triangle',
            x: Math.round(branchNode.x - 350),
            y: Math.round(branchNode.y - 90 + idx * 148),
            parentId: branchId,
            diagnosticId: diagMatch?.diagnosticId ?? null,
          });
          mmEdges.push({
            id: `e-${branchId}-${nodeId}`,
            source: branchId,
            target: nodeId,
            edgeStyle: 'bezier',
            color,
          });
          existingIds.add(nodeId);
          summary.mindMapNodesAdded++;
        });

        db.prepare(
          `UPDATE mind_maps SET nodes_json = ?, edges_json = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(JSON.stringify(mmNodes), JSON.stringify(mmEdges), mmRow.id);
      }
    }
  }

  // 5) Sync Starter Goals & 5W2H Action Plans (deduplicated by name/title)
  if (syncGoalsAndActions && analysis.monthlyRevenue > 0) {
    const existingGoalNames = new Set(
      (
        db
          .prepare(`SELECT name FROM goals WHERE company_id = ? AND archived_at IS NULL`)
          .all(companyId) as { name: string }[]
      ).map((g) => g.name.trim().toLowerCase())
    );

    const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const dueDate = `${year}-12-31`;

    const insGoal = db.prepare(`
      INSERT INTO goals (
        company_id, name, indicator_id, initial_value, current_value, target_value,
        start_date, due_date, tracking_mode, owner_name, priority, direction, status, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'snapshot', 'Diretoria', ?, ?, 'no_prazo', ?)
    `);

    if (input.desiredProfit > 0 && indicatorIdByCode.has('LUCRO_LIQUIDO')) {
      const gName = 'Atingir Meta de Lucro Líquido Mensal (Raio-X)';
      if (!existingGoalNames.has(gName.toLowerCase())) {
        insGoal.run(
          companyId,
          gName,
          indicatorIdByCode.get('LUCRO_LIQUIDO')!,
          analysis.netProfit,
          analysis.netProfit,
          input.desiredProfit,
          startDate,
          dueDate,
          'critica',
          'higher_better',
          'Meta originada da Análise Inicial para acompanhar a evolução mensal do lucro.'
        );
        existingGoalNames.add(gName.toLowerCase());
        summary.goalsCreated++;
      }
    }

    if (analysis.breakEvenOperational && analysis.monthlyRevenue < analysis.breakEvenOperational && indicatorIdByCode.has('FAT_BRUTO')) {
      const gName = 'Superar o Ponto de Equilíbrio Operacional';
      if (!existingGoalNames.has(gName.toLowerCase())) {
        insGoal.run(
          companyId,
          gName,
          indicatorIdByCode.get('FAT_BRUTO')!,
          analysis.monthlyRevenue,
          analysis.monthlyRevenue,
          Math.ceil(analysis.breakEvenOperational * 1.1),
          startDate,
          dueDate,
          'critica',
          'higher_better',
          'Meta de faturamento com margem de segurança de 10% acima do Ponto de Equilíbrio.'
        );
        existingGoalNames.add(gName.toLowerCase());
        summary.goalsCreated++;
      }
    }

    if (analysis.ncgValue > 0 && analysis.treasuryBalance < 0 && indicatorIdByCode.has('NCG')) {
      const gName = 'Reduzir Necessidade de Capital de Giro (NCG)';
      if (!existingGoalNames.has(gName.toLowerCase())) {
        insGoal.run(
          companyId,
          gName,
          indicatorIdByCode.get('NCG')!,
          analysis.ncgValue,
          analysis.ncgValue,
          Math.round(analysis.ncgValue * 0.75),
          startDate,
          dueDate,
          'alta',
          'lower_better',
          'Meta de redução de 25% na NCG via encurtamento de PMR/PME e alongamento de PMP.'
        );
        existingGoalNames.add(gName.toLowerCase());
        summary.goalsCreated++;
      }
    }

    // Create 5W2H actions: prefer consultant-approved profile-tailored actions from the Interactive Guide
    const existingActionTitles = new Set(
      (
        db
          .prepare(`SELECT title FROM action_plans WHERE company_id = ? AND archived_at IS NULL`)
          .all(companyId) as { title: string }[]
      ).map((a) => a.title.trim().toLowerCase())
    );

    const insAction = db.prepare(`
      INSERT INTO action_plans (
        company_id, title, what, why, where_text, when_date, who, how, how_much,
        indicator_id, diagnostic_id, priority, start_date, due_date, completion_percent, status, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, 'todo', 'Ação sugerida pelo Guia Interativo do Raio-X Inicial.')
    `);

    if (Array.isArray(selectedActions) && selectedActions.length > 0) {
      for (const act of selectedActions) {
        const aTitle = act.title.trim();
        if (!aTitle || existingActionTitles.has(aTitle.toLowerCase())) continue;
        const diagMatch = act.relatedFindingId
          ? createdDiagnosticIds.find((d) => d.findingId === act.relatedFindingId)
          : undefined;
        const linkedIndId = act.linkedIndicatorCode
          ? (indicatorIdByCode.get(act.linkedIndicatorCode) ?? null)
          : null;
        insAction.run(
          companyId,
          aTitle,
          act.what || aTitle,
          act.why,
          act.whereText || 'Financeiro / Diretoria',
          dueDate,
          act.who || 'Diretoria & Consultoria',
          act.how || act.what || aTitle,
          linkedIndId,
          diagMatch?.diagnosticId ?? null,
          act.priority,
          startDate,
          dueDate
        );
        existingActionTitles.add(aTitle.toLowerCase());
        summary.actionsCreated++;
      }
    } else {
      for (const f of analysis.findings.slice(0, 3)) {
        const aTitle = `Tratar: ${f.title}`;
        if (existingActionTitles.has(aTitle.toLowerCase())) continue;
        const diagMatch = createdDiagnosticIds.find((d) => d.findingId === f.id);
        insAction.run(
          companyId,
          aTitle,
          f.recommendedAction,
          f.description,
          'Financeiro / Diretoria',
          dueDate,
          'Diretoria & Consultoria',
          f.recommendedAction,
          null,
          diagMatch?.diagnosticId ?? null,
          f.severity === 'oportunidade' ? 'alta' : f.severity,
          startDate,
          dueDate
        );
        existingActionTitles.add(aTitle.toLowerCase());
        summary.actionsCreated++;
      }
    }
  }

  logAudit(
    req.user!.id,
    companyId,
    'APPLY_INITIAL_ANALYSIS',
    'initial_analysis',
    `Raio-X conectado à empresa (${month}/${year}): ${summary.indicatorsEnsured} KPIs criados, ${summary.entriesUpserted} lançamentos, ${summary.diagnosticsCreated} diagnósticos, ${summary.goalsCreated} metas, ${summary.actionsCreated} ações.`
  );

  res.json({ ok: true, summary, analysis });
});

// =============================
// COMPANY CONSULTING JOURNEY (CONNECTED STAGE TRACKER)
// =============================
apiRouter.get('/companies/:companyId/journey', requireAuth, (req: AuthRequest, res) => {
  const companyId = parseCompanyId(req, res);
  if (!companyId) return;

  const year = Number(req.query.year) || new Date().getFullYear();

  const initRow = db
    .prepare(`SELECT last_applied_at, updated_at FROM company_initial_analyses WHERE company_id = ?`)
    .get(companyId) as { last_applied_at: string | null; updated_at: string | null } | undefined;

  const indicatorsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM indicators WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const filledMonthsCount = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT month) as c FROM monthly_entries
         WHERE company_id = ? AND year = ? AND value IS NOT NULL`
      )
      .get(companyId, year) as { c: number }
  ).c;

  const diagnosticsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM diagnostics WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const mmRow = db
    .prepare(`SELECT nodes_json FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`)
    .get(companyId) as { nodes_json: string } | undefined;
  const mindMapNodesCount = mmRow ? safeJson<unknown[]>(mmRow.nodes_json, []).length : 0;

  const objectivesCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const simulationsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM simulation_scenarios WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const goalsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM goals WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const actionsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM action_plans WHERE company_id = ? AND archived_at IS NULL`)
      .get(companyId) as { c: number }
  ).c;

  const meetingsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM meetings WHERE company_id = ?`)
      .get(companyId) as { c: number }
  ).c;

  const reportsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM saved_reports WHERE company_id = ?`)
      .get(companyId) as { c: number }
  ).c;

  const hasInitialAnalysis = Boolean(initRow?.updated_at);

  const companyBscRow = db
    .prepare(`SELECT usar_bsc FROM companies WHERE id = ?`)
    .get(companyId) as { usar_bsc?: number } | undefined;
  const companyUsarBsc = Boolean(companyBscRow?.usar_bsc);

  const stages = [
    {
      id: 'raiox',
      module: 'initial_analysis' as NavModule,
      label: '1. Análise Inicial (Raio-X)',
      shortLabel: '1. Raio-X',
      completed: hasInitialAnalysis,
      metricText: initRow?.last_applied_at
        ? 'Conectado à empresa'
        : hasInitialAnalysis
          ? 'Rascunho salvo'
          : 'Pendente',
      description: 'Descobrir MC, Ponto de Equilíbrio, NCG, Lucro e Planejamento Tributário.',
    },
    {
      id: 'entries',
      module: 'entries' as NavModule,
      label: '2. Indicadores & Lançamentos',
      shortLabel: '2. Lançamentos',
      completed: indicatorsCount > 0 && filledMonthsCount > 0,
      metricText: `${indicatorsCount} KPIs · ${filledMonthsCount}/12 meses`,
      description: 'Alimentar a evolução mensal de janeiro a dezembro e acompanhar no Dashboard.',
    },
    {
      id: 'diagnostics',
      module: 'diagnostics' as NavModule,
      label: '3. Diagnóstico & Mapa Mental',
      shortLabel: '3. Diagnóstico',
      completed: diagnosticsCount > 0,
      metricText: `${diagnosticsCount} achados · ${mindMapNodesCount} tópicos`,
      description: 'Priorizar gargalos, causas-raiz e oportunidades estratégicas.',
    },
    {
      id: 'strategy',
      module: (companyUsarBsc ? 'bsc' : 'strategy') as NavModule,
      label: '4. Estratégia & Simulações',
      shortLabel: '4. Estratégia',
      completed: objectivesCount > 0 || simulationsCount > 0,
      metricText: `${objectivesCount} objetivos · ${simulationsCount} cenários`,
      description: 'Definir identidade, objetivos estratégicos e simular impactos financeiros.',
    },
    {
      id: 'goals',
      module: 'goals' as NavModule,
      label: '5. Metas & Planos 5W2H',
      shortLabel: '5. Execução',
      completed: goalsCount > 0 || actionsCount > 0,
      metricText: `${goalsCount} metas · ${actionsCount} ações`,
      description: 'Acompanhar evolução mensal das metas e executar planos de melhoria.',
    },
    {
      id: 'reports',
      module: 'reports' as NavModule,
      label: '6. Reuniões & Relatórios',
      shortLabel: '6. Evolução',
      completed: meetingsCount > 0 || reportsCount > 0,
      metricText: `${meetingsCount} atas · ${reportsCount} relatórios`,
      description: 'Registrar acompanhamentos periódicos e apresentar a evolução ao cliente.',
    },
  ];

  const completedStages = stages.filter((s) => s.completed).length;
  const firstIncomplete = stages.find((s) => !s.completed);
  const nextRecommendedModule: NavModule = firstIncomplete ? firstIncomplete.module : 'dashboard';

  res.json({
    companyId,
    completedStages,
    totalStages: stages.length,
    hasInitialAnalysis,
    lastAppliedAt: initRow?.last_applied_at ?? null,
    indicatorsCount,
    filledMonthsCount,
    diagnosticsCount,
    mindMapNodesCount,
    objectivesCount,
    simulationsCount,
    goalsCount,
    actionsCount,
    meetingsCount,
    reportsCount,
    stages,
    nextRecommendedModule,
  });
});

// Read-only audit log of target divergences consolidated during Phase 1 migration
apiRouter.get('/migrations/meta-divergences', requireAuth, (req: AuthRequest, res) => {
  const rows = db
    .prepare(
      `SELECT l.id, l.company_id as companyId, c.trade_name as companyName,
              l.indicator_id as indicatorId, l.indicator_code as indicatorCode,
              l.indicator_name as indicatorName, l.goal_id as goalId, l.goal_name as goalName,
              l.previous_indicator_target as previousIndicatorTarget,
              l.consolidated_goal_target as consolidatedGoalTarget,
              l.created_at as createdAt
       FROM meta_migration_logs l
       INNER JOIN companies c ON c.id = l.company_id
       WHERE c.owner_id = ?
       ORDER BY l.id DESC`
    )
    .all(req.user!.id);
  res.json({ divergences: rows });
});

apiRouter.use(gamificationRouter);


