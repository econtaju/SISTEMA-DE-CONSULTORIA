import { Router, type Response } from 'express';
import { z } from 'zod';
import { logAudit, recalculateCompanyFormulas } from './db.ts';
import { aiApiV1Router } from './aiApiV1Routes.ts';
import { mcpRouter } from './mcpServerRoutes.ts';

type DbRow = Record<string, unknown>;
import {
  assertCompanyOwnership,
  createSessionToken,
  getUserById,
  hasEnvAdminPasscode,
  hashSecret,
  requireAuth,
  requireConsultant,
  requireMasterAdmin,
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
import type {
  ActionPlan,
  Goal,
  InitialAnalysisInput,
  MindMapEdge,
  MindMapNode,
  NavModule,
} from '../src/types.ts';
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
import { okrRouter } from './okrRoutes.ts';
import { recomputeOkrCascadeForCompany, resolveGoalObjectiveId } from './okrCascadeService.ts';
import { computeKeyResultProgress } from '../src/utils/okrCascadeEngine.ts';
import {
  accessControlAdminRouter,
  accessControlPublicRouter,
} from './accessControlRoutes.ts';
import { evaluateSingleUserAccess, normalizeEmail } from './accessPolicy.ts';
import {
  getSoleAdminUser,
  isEmailApprovedForAccess,
  recordAccessEventAndNotify,
} from './notificationService.ts';
import { dataAdapter, type QueryExecutor } from './dal/index.ts';
import { asyncHandler } from './dal/asyncHandler.ts';
import { env } from './env.ts';

export const apiRouter = Router();

apiRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const dbOk = await dataAdapter.healthCheck();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'ok' : 'error',
      engine: dataAdapter.dialect,
      ...(dataAdapter.dialect === 'postgres'
        ? { schema: env.dbSchema, tablePrefix: env.dbTablePrefix }
        : {}),
    });
  })
);

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parsePositiveIntParam(
  raw: string | string[] | undefined,
  res: Response,
  label = 'registro'
): number | null {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n) || n <= 0) {
    res.status(400).json({ error: `ID de ${label} inválido.` });
    return null;
  }
  return n;
}

async function parseCompanyId(req: AuthRequest, res: Response): Promise<number | null> {
  const companyId = Number(req.params.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    res.status(400).json({ error: 'ID de empresa inválido.' });
    return null;
  }
  if (!req.user || !(await assertCompanyOwnership(companyId, req.user.id))) {
    res.status(403).json({ error: 'Acesso negado a esta empresa.' });
    return null;
  }
  return companyId;
}

type CompanyScopedReferenceTable =
  | 'strategic_objectives'
  | 'indicators'
  | 'goals'
  | 'action_plans'
  | 'diagnostics'
  | 'meetings'
  | 'company_responsibles';

const SOFT_DELETE_REFERENCE_TABLES = new Set<CompanyScopedReferenceTable>([
  'strategic_objectives',
  'indicators',
  'goals',
  'action_plans',
  'diagnostics',
]);

async function assertCompanyReferenceExists(
  res: Response,
  table: CompanyScopedReferenceTable,
  id: number | null | undefined,
  companyId: number,
  errorMessage: string,
  requireNotArchived = true
): Promise<boolean> {
  if (id == null) return true;
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: errorMessage });
    return false;
  }
  const useArchivedFilter = requireNotArchived && SOFT_DELETE_REFERENCE_TABLES.has(table);
  const sql = useArchivedFilter
    ? `SELECT id FROM ${table} WHERE id = ? AND company_id = ? AND archived_at IS NULL`
    : `SELECT id FROM ${table} WHERE id = ? AND company_id = ?`;
  const row = await dataAdapter.queryOne<{ id: number }>(sql, [id, companyId]);
  if (!row) {
    res.status(400).json({ error: errorMessage });
    return false;
  }
  return true;
}

function getClientIp(req: { ip?: string; headers?: Record<string, string | string[] | undefined> }): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return String(forwarded[0]).trim();
  }
  return req.ip || '';
}

function getRequestOrigin(req: {
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
  get?: (name: string) => string | undefined;
}): string {
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' && forwardedProto.trim()
      ? forwardedProto.split(',')[0].trim()
      : req.protocol || 'http';
  const host = req.get?.('host') || '';
  return host ? `${proto}://${host}` : '';
}

// =============================
// AUTHENTICATION ROUTES
// =============================
apiRouter.get(
  '/auth/status',
  asyncHandler(async (_req, res) => {
    const row = await dataAdapter.queryOne<{ c: number }>(`SELECT COUNT(*) as c FROM users`);
    res.json({
      initialized: Number(row?.c ?? 0) > 0,
      envPasscodeActive: hasEnvAdminPasscode(),
      singleUserMode: env.singleUserMode,
      restrictedEmailSetup: Boolean(env.adminAllowedEmail),
    });
  })
);

const setupSchema = z.object({
  name: z.string().min(2, 'Informe seu nome completo.').max(120),
  email: z.string().email('E-mail inválido.').max(160),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.').max(128),
  recoveryPhrase: z.string().min(4, 'Informe uma frase de recuperação (mín. 4 caracteres).').max(160),
  title: z.string().max(100).optional(),
});

apiRouter.post(
  '/auth/setup',
  asyncHandler(async (req, res) => {
    const parsed = setupSchema.safeParse(req.body);
    const cleanEmail = parsed.success ? normalizeEmail(parsed.data.email) : '';

    if (
      parsed.success &&
      env.singleUserMode &&
      env.adminAllowedEmail &&
      cleanEmail !== env.adminAllowedEmail
    ) {
      const existingCheck = await dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM users`
      );
      if (Number(existingCheck?.c ?? 0) === 0) {
        await recordAccessEventAndNotify({
          requestType: 'blocked_setup',
          requesterName: parsed.data.name,
          requesterEmail: cleanEmail,
          reason: 'Tentativa de cadastro inicial com e-mail diferente do ADMIN_ALLOWED_EMAIL configurado.',
          ipAddress: getClientIp(req),
          userAgent: String(req.headers['user-agent'] || ''),
          requestOrigin: getRequestOrigin(req),
        });
        res.status(403).json({
          error:
            'Este e-mail não está autorizado para configurar o acesso administrativo. O administrador foi notificado.',
        });
        return;
      }
    }

    const txResult = await dataAdapter.transaction(async (tx) => {
      const existing = await tx.queryOne<{ c: number }>(`SELECT COUNT(*) as c FROM users`);
      if (Number(existing?.c ?? 0) > 0) {
        return { kind: 'already_initialized' as const };
      }
      if (!parsed.success) {
        return {
          kind: 'invalid' as const,
          message: parsed.error.issues[0]?.message || 'Dados inválidos.',
        };
      }
      const { name, password, recoveryPhrase, title } = parsed.data;
      const result = await tx.execute(
        `INSERT INTO users (name, email, password_hash, recovery_hash, role, title) VALUES (?, ?, ?, ?, 'ADMIN', ?)`,
        [
          name.trim(),
          cleanEmail,
          hashSecret(password),
          hashSecret(recoveryPhrase.trim().toLowerCase()),
          title?.trim() || 'Consultor Empresarial Sênior',
        ]
      );
      return { kind: 'created' as const, userId: Number(result.lastInsertRowid) };
    });

    if (txResult.kind === 'already_initialized') {
      const attemptedEmail =
        typeof req.body?.email === 'string' && req.body.email.trim()
          ? req.body.email
          : 'tentativa-cadastro@bloqueado.local';
      await recordAccessEventAndNotify({
        requestType: 'blocked_setup',
        requesterName: typeof req.body?.name === 'string' ? req.body.name : '',
        requesterEmail: attemptedEmail,
        reason: 'Tentativa de criar novo administrador após o sistema já ter sido inicializado.',
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || ''),
        requestOrigin: getRequestOrigin(req),
      });
      res.status(409).json({
        error:
          'O administrador já foi configurado e novos cadastros estão bloqueados. O administrador foi notificado.',
      });
      return;
    }

    if (txResult.kind === 'invalid') {
      res.status(400).json({ error: txResult.message });
      return;
    }

    const userId = txResult.userId;
    await seedOwnerDefaults(userId);
    const user = (await getUserById(userId))!;
    const token = createSessionToken(user.id, user.role);
    res.status(201).json({ token, user });
  })
);

const loginSchema = z.object({
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(1, 'Informe a senha.'),
});

apiRouter.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Credenciais inválidas.' });
      return;
    }

    const cleanEmail = normalizeEmail(parsed.data.email);
    const row = await dataAdapter.queryOne<{
      id: number;
      email: string;
      password_hash: string;
      role: string;
      is_active: number | null;
    }>(`SELECT id, email, password_hash, role, is_active FROM users WHERE email = ?`, [cleanEmail]);

    if (!row) {
      await recordAccessEventAndNotify({
        requestType: 'blocked_login',
        requesterEmail: cleanEmail,
        reason: 'Tentativa de login com e-mail não cadastrado.',
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || ''),
        requestOrigin: getRequestOrigin(req),
      });
      res.status(env.singleUserMode ? 403 : 401).json({
        error: env.singleUserMode
          ? 'Acesso exclusivo ao administrador principal. Esta tentativa foi registrada e o administrador foi notificado.'
          : 'E-mail ou senha incorretos.',
      });
      return;
    }

    if (Number(row.is_active) === 0) {
      await recordAccessEventAndNotify({
        requestType: 'blocked_login',
        requesterEmail: cleanEmail,
        reason: 'Tentativa de login em conta desativada.',
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || ''),
        requestOrigin: getRequestOrigin(req),
      });
      res.status(403).json({
        error: 'Acesso desativado pelo consultor. O administrador foi notificado.',
      });
      return;
    }

    if (env.singleUserMode) {
      const soleAdmin = await getSoleAdminUser();
      const isApproved =
        row.role !== 'ADMIN' ? await isEmailApprovedForAccess(cleanEmail) : false;
      const accessDecision = evaluateSingleUserAccess({
        singleUserMode: env.singleUserMode,
        configuredAllowedEmail: env.adminAllowedEmail,
        existingAdminEmail: soleAdmin?.email,
        attemptedEmail: cleanEmail,
        userRole: row.role,
        isEmailApprovedRequest: isApproved,
      });

      if (!accessDecision.allowed) {
        await recordAccessEventAndNotify({
          requestType: accessDecision.eventType || 'blocked_login',
          requesterEmail: cleanEmail,
          reason: `Tentativa de login bloqueada pelo modo de usuário único (perfil: ${row.role}).`,
          ipAddress: getClientIp(req),
          userAgent: String(req.headers['user-agent'] || ''),
          requestOrigin: getRequestOrigin(req),
        });
        res.status(403).json({
          error:
            accessDecision.reason ||
            'Acesso restrito ao administrador principal. O administrador foi notificado.',
        });
        return;
      }
    }

    // ADMIN_PASSCODE overrides fallback hash ONLY for admin/consultant accounts, never for CLIENT accounts
    const isConsultantAccount = row.role === 'ADMIN' || row.role === 'CONSULTANT';
    const valid =
      isConsultantAccount && hasEnvAdminPasscode()
        ? verifyEnvAdminPasscode(parsed.data.password)
        : verifySecret(parsed.data.password, row.password_hash);

    if (!valid) {
      await recordAccessEventAndNotify({
        requestType: 'blocked_login',
        requesterEmail: cleanEmail,
        reason: 'Tentativa de login com senha incorreta.',
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || ''),
        requestOrigin: getRequestOrigin(req),
      });
      res.status(401).json({
        error: 'E-mail ou senha incorretos. O administrador foi notificado desta tentativa.',
      });
      return;
    }

    await dataAdapter.execute(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`, [
      Number(row.id),
    ]);

    const user = (await getUserById(Number(row.id)))!;
    const token = createSessionToken(user.id, user.role);
    res.json({ token, user });
  })
);

const recoverSchema = z.object({
  email: z.string().email('E-mail inválido.'),
  recoveryPhrase: z.string().min(2, 'Informe a frase de recuperação.'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.').max(128),
});

apiRouter.post(
  '/auth/recover',
  asyncHandler(async (req, res) => {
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
    const row = await dataAdapter.queryOne<{
      id: number;
      role: string;
      recovery_hash: string;
    }>(`SELECT id, role, recovery_hash FROM users WHERE email = ?`, [cleanEmail]);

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

    await dataAdapter.execute(`UPDATE users SET password_hash = ? WHERE id = ?`, [
      hashSecret(parsed.data.newPassword),
      Number(row.id),
    ]);
    res.json({ ok: true, message: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
  })
);

apiRouter.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.token) revokeSessionToken(req.token);
  res.json({ ok: true });
});

apiRouter.put(
  '/auth/profile',
  requireAuth,
  requireConsultant,
  asyncHandler(async (req: AuthRequest, res) => {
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
      const row = (await dataAdapter.queryOne<{ password_hash: string }>(
        `SELECT password_hash FROM users WHERE id = ?`,
        [req.user!.id]
      ))!;
      if (!currentPassword || !verifySecret(currentPassword, row.password_hash)) {
        res.status(400).json({ error: 'Senha atual incorreta.' });
        return;
      }
      await dataAdapter.execute(`UPDATE users SET password_hash = ? WHERE id = ?`, [
        hashSecret(newPassword),
        req.user!.id,
      ]);
    }

    await dataAdapter.execute(`UPDATE users SET name = ?, title = ?, phone = ? WHERE id = ?`, [
      name.trim(),
      title?.trim() || '',
      phone?.trim() || '',
      req.user!.id,
    ]);

    res.json({ user: await getUserById(req.user!.id) });
  })
);

// Public access request endpoint (does not require login)
apiRouter.use(accessControlPublicRouter);
apiRouter.use(aiApiV1Router);
apiRouter.use(mcpRouter);

// =============================
// CLIENT PORTAL (READ-ONLY)
// =============================
apiRouter.use(clientPortalReadRouter);

// Strict RBAC barrier: every route below requires a consultant/admin account (CLIENT receives 403)
apiRouter.use(requireAuth, requireConsultant);

// Master-only security notifications, access requests review, and backups/readiness
apiRouter.use('/admin', requireMasterAdmin);
apiRouter.use(accessControlAdminRouter);

// Consultant routes for Client Dashboard builder & Client User access management
apiRouter.use(clientDashboardAdminRouter);

// Consultant routes for Phase 3 workflow connections (auto-agenda, meeting->report, diagnostic suggestions)
apiRouter.use(phase3Router);

// Consultant routes for Company Responsibles & OKR Cascade
apiRouter.use(okrRouter);

// Master-only routes for Phase 4 backups & production readiness (scoped under /admin/*)
apiRouter.use(backupRouter);

// =============================
// PORTFOLIO OVERVIEW
// =============================
apiRouter.get(
  '/portfolio/summary',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const ownerId = req.user!.id;
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || new Date().getMonth() + 1;

    const companies = await dataAdapter.queryAll<{
      id: number;
      trade_name: string;
      status: string;
      is_demo: number;
    }>(
      `SELECT id, trade_name, status, is_demo FROM companies WHERE owner_id = ? AND archived_at IS NULL`,
      [ownerId]
    );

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
      const compId = Number(comp.id);
      const [manualInds, entries, compGoals, pendingActRow] = await Promise.all([
        dataAdapter.queryAll<{
          id: number;
          target_value: number | null;
          target_range_min: number | null;
          target_range_max: number | null;
          direction: 'higher_better' | 'lower_better' | 'target_range';
          type: string;
        }>(
          `SELECT id, target_value, target_range_min, target_range_max, direction, type
           FROM indicators WHERE company_id = ? AND archived_at IS NULL AND status = 'ativo'`,
          [compId]
        ),
        dataAdapter.queryAll<{ indicator_id: number; value: number | null }>(
          `SELECT indicator_id, value FROM monthly_entries WHERE company_id = ? AND year = ? AND month = ?`,
          [compId, year, month]
        ),
        dataAdapter.queryAll<{ status: string }>(
          `SELECT status FROM goals WHERE company_id = ? AND archived_at IS NULL`,
          [compId]
        ),
        dataAdapter.queryOne<{ c: number }>(
          `SELECT COUNT(*) as c FROM action_plans WHERE company_id = ? AND archived_at IS NULL AND status != 'done'`,
          [compId]
        ),
      ]);

      const entryMap = new Map(
        entries.map((e) => [
          Number(e.indicator_id),
          e.value === null || e.value === undefined ? null : Number(e.value),
        ])
      );

      let pendingEntries = 0;
      let compCritical = 0;
      for (const ind of manualInds) {
        const val = entryMap.get(Number(ind.id)) ?? null;
        if (ind.type === 'manual' && val === null) {
          pendingEntries++;
        }
        if (val !== null && (ind.target_value !== null || ind.direction === 'target_range')) {
          const sent = evaluateTargetSentiment(
            val,
            ind.target_value === null ? null : Number(ind.target_value),
            ind.direction,
            ind.target_range_min === null ? null : Number(ind.target_range_min),
            ind.target_range_max === null ? null : Number(ind.target_range_max)
          );
          if (sent === 'critical') compCritical++;
        }
      }

      if (pendingEntries > 0) pendingEntriesCompanies++;
      criticalIndicatorsCount += compCritical;

      totalGoals += compGoals.length;
      achievedGoals += compGoals.filter((g) => g.status === 'atingida').length;
      const compOverdue = compGoals.filter((g) => g.status === 'em_atraso').length;
      overdueGoalsCount += compOverdue;

      const compPendingActions = Number(pendingActRow?.c ?? 0);
      pendingActionsCount += compPendingActions;

      const reasons: string[] = [];
      if (comp.status === 'atencao') reasons.push('Status de atenção');
      if (pendingEntries > 0) reasons.push(`${pendingEntries} lançamento(s) pendente(s)`);
      if (compOverdue > 0) reasons.push(`${compOverdue} meta(s) em atraso`);
      if (compCritical > 0) reasons.push(`${compCritical} indicador(es) crítico(s)`);

      if (reasons.length > 0) {
        attentionCompanies.push({
          id: compId,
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

    const [upcomingMeetings, recentActivities, alerts] = await Promise.all([
      dataAdapter.queryAll<{
        id: number;
        company_id: number;
        trade_name: string;
        is_demo: number;
        title: string;
        date: string;
      }>(
        `SELECT m.id, m.company_id, c.trade_name, c.is_demo, m.title, m.next_meeting_date as date
         FROM meetings m
         INNER JOIN companies c ON c.id = m.company_id
         WHERE c.owner_id = ? AND c.archived_at IS NULL AND m.next_meeting_date != ''
         ORDER BY m.next_meeting_date ASC
         LIMIT 8`,
        [ownerId]
      ),
      dataAdapter.queryAll<{
        id: number;
        company_id: number | null;
        company_name: string;
        action: string;
        entity: string;
        summary: string;
        created_at: string;
      }>(
        `SELECT a.id, a.company_id, COALESCE(c.trade_name, 'Carteira') as company_name,
                a.action, a.entity, a.summary, a.created_at
         FROM audit_logs a
         LEFT JOIN companies c ON c.id = a.company_id
         WHERE a.owner_id = ?
         ORDER BY a.id DESC
         LIMIT 12`,
        [ownerId]
      ),
      computePortfolioAlertsForOwner(ownerId, year, month),
    ]);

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
        id: Number(m.id),
        companyId: Number(m.company_id),
        companyName: m.trade_name,
        isDemo: Boolean(m.is_demo),
        title: m.title,
        date: m.date,
      })),
      attentionCompanies,
      recentActivities: recentActivities.map((a) => ({
        id: Number(a.id),
        companyId: a.company_id === null ? null : Number(a.company_id),
        companyName: a.company_name,
        action: a.action,
        entity: a.entity,
        summary: a.summary,
        createdAt: a.created_at,
      })),
      alerts,
    });
  })
);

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

apiRouter.get(
  '/consulting-types',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const rows = await dataAdapter.queryAll(
      `SELECT id, name FROM consulting_types WHERE owner_id = ? ORDER BY name ASC`,
      [req.user!.id]
    );
    res.json(rows);
  })
);

apiRouter.post(
  '/consulting-types',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Informe um nome válido para o tipo de consultoria.' });
      return;
    }
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO consulting_types (owner_id, name) VALUES (?, ?)`,
      [req.user!.id, name]
    );
    const rows = await dataAdapter.queryAll(
      `SELECT id, name FROM consulting_types WHERE owner_id = ? ORDER BY name ASC`,
      [req.user!.id]
    );
    res.status(201).json(rows);
  })
);

apiRouter.get(
  '/companies',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const includeArchived = req.query.includeArchived === '1';
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM companies WHERE owner_id = ? ${
        includeArchived ? '' : 'AND archived_at IS NULL'
      } ORDER BY is_demo ASC, trade_name ASC`,
      [req.user!.id]
    );
    res.json(rows.map(mapCompanyRow));
  })
);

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

apiRouter.post(
  '/companies',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = companySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const r = await dataAdapter.execute(
      `INSERT INTO companies (
        owner_id, legal_name, trade_name, cnpj, logo_url, segment, tax_regime,
        contact_name, phone, email, city, state, consulting_start_date,
        consulting_types_json, monitoring_frequency, description, notes, status,
        is_demo, usar_bsc, mission, vision, values_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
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
        d.valuesText,
      ]
    );
    const companyId = Number(r.lastInsertRowid);
    await bootstrapCompanyDefaults(companyId);

    // Create default blank executive dashboard
    await dataAdapter.execute(
      `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, '[]', 1)`,
      [companyId, 'Dashboard Executivo', 'Diretoria', 'Painel principal personalizável da empresa.']
    );

    if (d.templateId) {
      await applyTemplateToCompany(d.templateId, req.user!.id, companyId);
    }

    await logAudit(req.user!.id, companyId, 'CREATE', 'company', `Empresa cadastrada: ${d.tradeName}`);
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM companies WHERE id = ?`,
      [companyId]
    ))!;
    res.status(201).json(mapCompanyRow(created));
  })
);

apiRouter.put(
  '/companies/:companyId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);
    const parsed = companySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const current = (await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM companies WHERE id = ?`,
      [companyId]
    ))!;
    const d = parsed.data;
    await dataAdapter.execute(
      `UPDATE companies SET
        legal_name = ?, trade_name = ?, cnpj = ?, logo_url = ?, segment = ?, tax_regime = ?,
        contact_name = ?, phone = ?, email = ?, city = ?, state = ?, consulting_start_date = ?,
        consulting_types_json = ?, monitoring_frequency = ?, description = ?, notes = ?,
        status = ?, usar_bsc = ?, mission = ?, vision = ?, values_text = ?
       WHERE id = ? AND owner_id = ?`,
      [
        hasField('legalName') && d.legalName !== undefined ? d.legalName.trim() : (current.legal_name as string),
        hasField('tradeName') && d.tradeName !== undefined ? d.tradeName.trim() : (current.trade_name as string),
        hasField('cnpj') && d.cnpj !== undefined ? d.cnpj.trim() : (current.cnpj as string),
        hasField('logoUrl') && d.logoUrl !== undefined ? d.logoUrl.trim() : (current.logo_url as string),
        hasField('segment') && d.segment !== undefined ? d.segment.trim() : (current.segment as string),
        hasField('taxRegime') && d.taxRegime !== undefined ? d.taxRegime : (current.tax_regime as string),
        hasField('contactName') && d.contactName !== undefined ? d.contactName.trim() : (current.contact_name as string),
        hasField('phone') && d.phone !== undefined ? d.phone.trim() : (current.phone as string),
        hasField('email') && d.email !== undefined ? d.email.trim() : (current.email as string),
        hasField('city') && d.city !== undefined ? d.city.trim() : (current.city as string),
        hasField('state') && d.state !== undefined ? d.state.trim().toUpperCase() : (current.state as string),
        hasField('consultingStartDate') && d.consultingStartDate !== undefined
          ? d.consultingStartDate
          : (current.consulting_start_date as string),
        hasField('consultingTypes') && d.consultingTypes !== undefined
          ? JSON.stringify(d.consultingTypes)
          : (current.consulting_types_json as string),
        hasField('monitoringFrequency') && d.monitoringFrequency !== undefined
          ? d.monitoringFrequency
          : (current.monitoring_frequency as string),
        hasField('description') && d.description !== undefined ? d.description.trim() : (current.description as string),
        hasField('notes') && d.notes !== undefined ? d.notes.trim() : (current.notes as string),
        hasField('status') && d.status !== undefined ? d.status : (current.status as string),
        hasField('usarBsc') && d.usarBsc !== undefined ? (d.usarBsc ? 1 : 0) : Number(current.usar_bsc ?? 0),
        hasField('mission') && d.mission !== undefined ? d.mission : (current.mission as string),
        hasField('vision') && d.vision !== undefined ? d.vision : (current.vision as string),
        hasField('valuesText') && d.valuesText !== undefined ? d.valuesText : (current.values_text as string),
        companyId,
        req.user!.id,
      ]
    );
    await logAudit(req.user!.id, companyId, 'UPDATE', 'company', `Cadastro da empresa atualizado.`);
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM companies WHERE id = ?`,
      [companyId]
    ))!;
    res.json(mapCompanyRow(updated));
  })
);

apiRouter.post(
  '/companies/:companyId/archive',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const restore = Boolean(req.body?.restore);
    await dataAdapter.execute(
      `UPDATE companies SET archived_at = ?, status = ? WHERE id = ? AND owner_id = ?`,
      [restore ? null : new Date().toISOString(), restore ? 'ativo' : 'arquivado', companyId, req.user!.id]
    );
    await logAudit(
      req.user!.id,
      companyId,
      restore ? 'RESTORE' : 'ARCHIVE',
      'company',
      restore ? 'Empresa restaurada.' : 'Empresa arquivada (histórico preservado).'
    );
    res.json({ ok: true });
  })
);

apiRouter.delete(
  '/companies/:companyId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const existing = await dataAdapter.queryOne<{ id: number; trade_name: string }>(
      `SELECT id, trade_name FROM companies WHERE id = ? AND owner_id = ?`,
      [companyId, req.user!.id]
    );

    if (!existing) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }

    try {
      await dataAdapter.transaction(async (tx) => {
        await tx.execute(
          `UPDATE audit_logs SET company_id = NULL WHERE company_id = ? AND owner_id = ?`,
          [companyId, req.user!.id]
        );
        await tx.execute(`DELETE FROM companies WHERE id = ? AND owner_id = ?`, [
          companyId,
          req.user!.id,
        ]);
        await logAudit(
          req.user!.id,
          null,
          'DELETE',
          'company',
          `Empresa excluída permanentemente: ${existing.trade_name}`
        );
      });
      res.json({ ok: true, deletedId: companyId });
    } catch (err) {
      console.error('[DELETE /companies/:companyId] failed:', err);
      res.status(500).json({
        error: 'Não foi possível excluir a empresa. Tente novamente.',
      });
    }
  })
);

// =============================
// CATEGORIES & DEPARTMENTS
// =============================
apiRouter.get(
  '/companies/:companyId/categories',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll(
      `SELECT id, company_id as "companyId", name, color FROM indicator_categories WHERE company_id = ? ORDER BY name ASC`,
      [companyId]
    );
    res.json(rows);
  })
);

apiRouter.post(
  '/companies/:companyId/categories',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const name = String(req.body?.name || '').trim();
    const color = String(req.body?.color || '#6366F1').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Nome da categoria muito curto.' });
      return;
    }
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO indicator_categories (company_id, name, color) VALUES (?, ?, ?)`,
      [companyId, name, color]
    );
    const rows = await dataAdapter.queryAll(
      `SELECT id, company_id as "companyId", name, color FROM indicator_categories WHERE company_id = ? ORDER BY name ASC`,
      [companyId]
    );
    res.status(201).json(rows);
  })
);

apiRouter.get(
  '/companies/:companyId/departments',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll(
      `SELECT id, company_id as "companyId", name, manager FROM departments WHERE company_id = ? ORDER BY name ASC`,
      [companyId]
    );
    res.json(rows);
  })
);

apiRouter.post(
  '/companies/:companyId/departments',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const name = String(req.body?.name || '').trim();
    const manager = String(req.body?.manager || '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Informe o nome do departamento.' });
      return;
    }
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO departments (company_id, name, manager) VALUES (?, ?, ?)`,
      [companyId, name, manager]
    );
    const rows = await dataAdapter.queryAll(
      `SELECT id, company_id as "companyId", name, manager FROM departments WHERE company_id = ? ORDER BY name ASC`,
      [companyId]
    );
    res.status(201).json(rows);
  })
);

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

apiRouter.get(
  '/companies/:companyId/indicators',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM indicators WHERE company_id = ? AND archived_at IS NULL ORDER BY sort_order ASC, id ASC`,
      [companyId]
    );
    res.json(rows.map(mapIndicatorRow));
  })
);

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

apiRouter.post(
  '/companies/:companyId/indicators',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = indicatorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    if (
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        d.objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasExplicitCode =
      Object.prototype.hasOwnProperty.call(rawBody, 'code') &&
      typeof d.code === 'string' &&
      d.code.trim().length > 0;
    const baseCode = hasExplicitCode ? slugCode(d.code!) : slugCode(d.name);
    // Ensure unique code across ALL company indicators (including archived, due to UNIQUE(company_id, code))
    const allCompanyIndicators = await dataAdapter.queryAll<{
      code: string;
      formula: string;
      type: string;
      archived_at: string | null;
    }>(`SELECT code, formula, type, archived_at FROM indicators WHERE company_id = ?`, [
      companyId,
    ]);
    const allCodeSet = new Set(allCompanyIndicators.map((x) => x.code));
    const activeCodes = allCompanyIndicators.filter((x) => x.archived_at == null);
    let code = baseCode;
    if (hasExplicitCode && allCodeSet.has(code)) {
      res.status(409).json({
        error: 'Já existe um indicador (ativo ou arquivado) com este código nesta empresa.',
      });
      return;
    }
    if (!hasExplicitCode && allCodeSet.has(code)) {
      let suffix = 2;
      while (allCodeSet.has(`${baseCode}_${suffix}`)) {
        suffix += 1;
      }
      code = `${baseCode}_${suffix}`;
    }

    if (d.type !== 'manual' && d.formula.trim()) {
      const check = validateFormula(code, d.formula, activeCodes);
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

    const maxSortRow = await dataAdapter.queryOne<{ m: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`,
      [companyId]
    );
    const maxSort = Number(maxSortRow?.m ?? 0);

    const r = await dataAdapter.execute(
      `INSERT INTO indicators (
        company_id, code, name, description, category, department, perspective, objective_id,
        unit, custom_unit, type, formula, aggregation, frequency, source, owner_name,
        reference_value, target_value, target_range_min, target_range_max,
        performance_bands_json, direction, decimals, notes, status, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        maxSort + 1,
      ]
    );

    if (d.formula.trim()) {
      await recalculateCompanyFormulas(companyId);
    }
    await logAudit(req.user!.id, companyId, 'CREATE', 'indicator', `Indicador criado: ${d.name}`);
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM indicators WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapIndicatorRow(created));
  })
);

apiRouter.post(
  '/companies/:companyId/indicators/import-library',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const codes = Array.isArray(req.body?.codes) ? (req.body.codes as string[]) : [];
    if (codes.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um indicador da biblioteca.' });
      return;
    }
    const existingRows = await dataAdapter.queryAll<{
      id: number;
      code: string;
      archived_at: string | null;
    }>(`SELECT id, code, archived_at FROM indicators WHERE company_id = ?`, [companyId]);
    const existingByCode = new Map(existingRows.map((r) => [r.code, r]));
    const maxSortRow = await dataAdapter.queryOne<{ m: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`,
      [companyId]
    );
    let maxSort = Number(maxSortRow?.m ?? 0);

    const insSql = `
      INSERT INTO indicators (
        company_id, code, name, description, category, department, perspective,
        unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
    `;
    const reactivateSql = `
      UPDATE indicators SET
        name = ?, description = ?, category = ?, department = ?, perspective = ?,
        unit = ?, type = ?, formula = ?, aggregation = ?, frequency = 'mensal',
        source = ?, direction = ?, decimals = ?, status = 'ativo', archived_at = NULL, sort_order = ?
      WHERE id = ? AND company_id = ?
    `;

    let added = 0;
    for (const code of codes) {
      const existing = existingByCode.get(code);
      if (existing && existing.archived_at == null) continue;
      const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
      if (!spec) continue;
      maxSort++;
      if (existing && existing.archived_at != null) {
        await dataAdapter.execute(reactivateSql, [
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
          maxSort,
          Number(existing.id),
          companyId,
        ]);
        existingByCode.set(code, { id: Number(existing.id), code, archived_at: null });
      } else {
        const insRes = await dataAdapter.execute(insSql, [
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
          maxSort,
        ]);
        existingByCode.set(code, { id: Number(insRes.lastInsertRowid), code, archived_at: null });
      }
      added++;
    }
    if (added > 0) {
      await recalculateCompanyFormulas(companyId);
      await logAudit(
        req.user!.id,
        companyId,
        'IMPORT',
        'indicator',
        `${added} indicador(es) importado(s) da biblioteca.`
      );
    }
    const all = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM indicators WHERE company_id = ? AND archived_at IS NULL ORDER BY sort_order ASC, id ASC`,
      [companyId]
    );
    res.json({ added, indicators: all.map(mapIndicatorRow) });
  })
);

apiRouter.put(
  '/companies/:companyId/indicators/:indicatorId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const indicatorId = parsePositiveIntParam(req.params.indicatorId, res, 'indicador');
    if (!indicatorId) return;
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM indicators WHERE id = ? AND company_id = ?`,
      [indicatorId, companyId]
    );
    if (!current) {
      res.status(404).json({ error: 'Indicador não encontrado.' });
      return;
    }

    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);

    const parsed = indicatorSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const prevObjectiveId = current.objective_id != null ? Number(current.objective_id) : null;
    if (
      hasField('objectiveId') &&
      d.objectiveId != null &&
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        d.objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.',
        d.objectiveId !== prevObjectiveId
      ))
    ) {
      return;
    }
    const nextFormula = (d.formula ?? String(current.formula || '')).trim();
    const nextType = d.type ?? String(current.type);

    if (nextType !== 'manual' && nextFormula) {
      const existing = await dataAdapter.queryAll<{
        code: string;
        formula: string;
        type: string;
      }>(`SELECT code, formula, type FROM indicators WHERE company_id = ? AND archived_at IS NULL`, [
        companyId,
      ]);
      const check = validateFormula(String(current.code), nextFormula, existing);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    await dataAdapter.execute(
      `UPDATE indicators SET
        name = ?, description = ?, category = ?, department = ?, perspective = ?, objective_id = ?,
        unit = ?, custom_unit = ?, type = ?, formula = ?, aggregation = ?, frequency = ?, source = ?,
        owner_name = ?, reference_value = ?, target_value = ?, target_range_min = ?, target_range_max = ?,
        performance_bands_json = ?, direction = ?, decimals = ?, notes = ?, status = ?
       WHERE id = ? AND company_id = ?`,
      [
        d.name ?? (current.name as string),
        d.description ?? (current.description as string),
        d.category ?? (current.category as string),
        d.department ?? (current.department as string),
        d.perspective ?? (current.perspective as string),
        d.objectiveId !== undefined ? d.objectiveId : (current.objective_id as number | null),
        d.unit ?? (current.unit as string),
        d.customUnit ?? (current.custom_unit as string),
        nextType,
        nextFormula,
        d.aggregation ?? (current.aggregation as string),
        d.frequency ?? (current.frequency as string),
        d.source ?? (current.source as string),
        d.ownerName ?? (current.owner_name as string),
        d.referenceValue !== undefined ? d.referenceValue : (current.reference_value as number | null),
        d.targetValue !== undefined ? d.targetValue : (current.target_value as number | null),
        d.targetRangeMin !== undefined ? d.targetRangeMin : (current.target_range_min as number | null),
        d.targetRangeMax !== undefined ? d.targetRangeMax : (current.target_range_max as number | null),
        d.performanceBands ? JSON.stringify(d.performanceBands) : (current.performance_bands_json as string),
        d.direction ?? (current.direction as string),
        d.decimals ?? Number(current.decimals ?? 2),
        d.notes ?? (current.notes as string),
        d.status ?? (current.status as string),
        indicatorId,
        companyId,
      ]
    );

    // Keep linked active metric Goals synchronized with Indicator target (single source of truth)
    // Never overwrite activity-driven goals or percentage/task goals (target_percent, task_indicator)
    if (d.targetValue !== undefined && d.targetValue !== null && Number.isFinite(d.targetValue)) {
      const linkedGoals = await dataAdapter.queryAll<{
        id: number;
        initial_value: number;
        current_value: number | null;
        target_value: number;
        range_min: number | null;
        range_max: number | null;
        direction: 'higher_better' | 'lower_better' | 'target_range';
        progress_source: string | null;
        goal_type: string | null;
      }>(
        `SELECT id, initial_value, current_value, target_value, range_min, range_max, direction, progress_source, goal_type
         FROM goals
         WHERE company_id = ? AND indicator_id = ? AND archived_at IS NULL
           AND (progress_source IS NULL OR progress_source != 'activities')
           AND (goal_type IS NULL OR goal_type NOT IN ('target_percent', 'task_indicator'))`,
        [companyId, indicatorId]
      );

      for (const lg of linkedGoals) {
        if (Math.abs(Number(lg.target_value) - d.targetValue) > 0.0001) {
          const prog = calculateGoalProgress({
            initialValue: Number(lg.initial_value),
            currentValue: lg.current_value === null ? null : Number(lg.current_value),
            targetValue: d.targetValue,
            rangeMin: lg.range_min === null ? null : Number(lg.range_min),
            rangeMax: lg.range_max === null ? null : Number(lg.range_max),
            direction: lg.direction,
          });
          await dataAdapter.execute(
            `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              Number(lg.id),
              companyId,
              Number(lg.target_value),
              d.targetValue,
              lg.current_value === null ? null : Number(lg.current_value),
              lg.current_value === null ? null : Number(lg.current_value),
              'Sincronizado via atualização de meta do indicador',
            ]
          );
          await dataAdapter.execute(
            `UPDATE goals SET target_value = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
            [d.targetValue, prog.status, Number(lg.id), companyId]
          );
        }
      }
    }

    await recalculateCompanyFormulas(companyId);
    await syncCompanyGoalsFromEntries(companyId);
    await recomputeOkrCascadeForCompany(companyId);
    await logAudit(
      req.user!.id,
      companyId,
      'UPDATE',
      'indicator',
      `Indicador atualizado: ${d.name ?? current.name}`
    );
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM indicators WHERE id = ?`,
      [indicatorId]
    ))!;
    res.json(mapIndicatorRow(updated));
  })
);

apiRouter.delete(
  '/companies/:companyId/indicators/:indicatorId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const indicatorId = parsePositiveIntParam(req.params.indicatorId, res, 'indicador');
    if (!indicatorId) return;
    await dataAdapter.execute(
      `UPDATE indicators SET archived_at = datetime('now'), status = 'inativo' WHERE id = ? AND company_id = ?`,
      [indicatorId, companyId]
    );
    await logAudit(req.user!.id, companyId, 'ARCHIVE', 'indicator', `Indicador arquivado (#${indicatorId}).`);
    res.json({ ok: true });
  })
);

// =============================
// MONTHLY ENTRIES (LANÇAMENTOS)
// =============================
apiRouter.get(
  '/companies/:companyId/entries',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const year = req.query.year ? Number(req.query.year) : null;
    const includePrevYear = req.query.includePrevYear === '1';

    let rows: Record<string, unknown>[];
    if (year && includePrevYear) {
      rows = await dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM monthly_entries WHERE company_id = ? AND year IN (?, ?) ORDER BY year ASC, month ASC`,
        [companyId, year - 1, year]
      );
    } else if (year) {
      rows = await dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM monthly_entries WHERE company_id = ? AND year = ? ORDER BY month ASC`,
        [companyId, year]
      );
    } else {
      rows = await dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM monthly_entries WHERE company_id = ? ORDER BY year ASC, month ASC`,
        [companyId]
      );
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
  })
);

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

apiRouter.post(
  '/companies/:companyId/entries/batch',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = batchEntriesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Lançamentos inválidos.' });
      return;
    }

    // Block manual edits on calculated indicators
    const indRows = await dataAdapter.queryAll<{ id: number; type: string; formula: string }>(
      `SELECT id, type, formula FROM indicators WHERE company_id = ? AND archived_at IS NULL`,
      [companyId]
    );
    const indMap = new Map(indRows.map((i) => [Number(i.id), i]));

    const affectedYears = new Set<number>();
    const upsertSql = `
      INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
      ON CONFLICT(company_id, indicator_id, year, month)
      DO UPDATE SET
        value = excluded.value,
        source = CASE WHEN excluded.source != '' THEN excluded.source ELSE monthly_entries.source END,
        notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE monthly_entries.notes END,
        is_calculated = 0,
        updated_at = datetime('now')
    `;
    const insertHistSql = `
      INSERT INTO entry_history (company_id, indicator_id, year, month, old_value, new_value, changed_by, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;

    let savedCount = 0;
    let hasNullValueUpdate = false;
    await dataAdapter.transaction(async (tx) => {
      for (const item of parsed.data.entries) {
        const ind = indMap.get(item.indicatorId);
        if (!ind) continue;
        if (ind.type === 'calculated' && ind.formula.trim()) {
          continue; // Locked calculated indicator
        }
        if (item.value === null) hasNullValueUpdate = true;
        const prev = await tx.queryOne<{ value: number | null }>(
          `SELECT value FROM monthly_entries WHERE company_id = ? AND indicator_id = ? AND year = ? AND month = ?`,
          [companyId, item.indicatorId, item.year, item.month]
        );

        await tx.execute(upsertSql, [
          companyId,
          item.indicatorId,
          item.year,
          item.month,
          item.value,
          item.source ?? '',
          item.notes ?? '',
        ]);
        await tx.execute(insertHistSql, [
          companyId,
          item.indicatorId,
          item.year,
          item.month,
          prev?.value ?? null,
          item.value,
          req.user!.name,
          item.notes ?? '',
        ]);
        affectedYears.add(item.year);
        savedCount++;
      }
    });

    if (affectedYears.size > 0) {
      await recalculateCompanyFormulas(companyId, Array.from(affectedYears));
      // Also sync goals linked to indicators with latest month value
      await syncCompanyGoalsFromEntries(companyId, hasNullValueUpdate);
      await recomputeOkrCascadeForCompany(companyId);
      await logAudit(
        req.user!.id,
        companyId,
        'UPSERT',
        'monthly_entries',
        `${savedCount} lançamento(s) confirmado(s) e fórmulas recalculadas.`
      );
    }

    const yearsArr = Array.from(affectedYears);
    const refreshed =
      yearsArr.length > 0
        ? await dataAdapter.queryAll<Record<string, unknown>>(
            `SELECT * FROM monthly_entries WHERE company_id = ? AND year IN (${yearsArr.map(() => '?').join(',')})`,
            [companyId, ...yearsArr]
          )
        : [];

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
  })
);

apiRouter.get(
  '/companies/:companyId/entries/history',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const indicatorIdParam = req.query.indicatorId ? Number(req.query.indicatorId) : null;
    if (indicatorIdParam !== null && (!Number.isInteger(indicatorIdParam) || indicatorIdParam <= 0)) {
      res.status(400).json({ error: 'ID de indicador inválido.' });
      return;
    }
    const rows = indicatorIdParam
      ? await dataAdapter.queryAll(
          `SELECT h.id, h.company_id as "companyId", h.indicator_id as "indicatorId",
                  i.name as "indicatorName", h.year, h.month, h.old_value as "oldValue",
                  h.new_value as "newValue", h.changed_by as "changedBy", h.notes, h.created_at as "createdAt"
           FROM entry_history h
           LEFT JOIN indicators i ON i.id = h.indicator_id
           WHERE h.company_id = ? AND h.indicator_id = ?
           ORDER BY h.id DESC
           LIMIT 80`,
          [companyId, indicatorIdParam]
        )
      : await dataAdapter.queryAll(
          `SELECT h.id, h.company_id as "companyId", h.indicator_id as "indicatorId",
                  i.name as "indicatorName", h.year, h.month, h.old_value as "oldValue",
                  h.new_value as "newValue", h.changed_by as "changedBy", h.notes, h.created_at as "createdAt"
           FROM entry_history h
           LEFT JOIN indicators i ON i.id = h.indicator_id
           WHERE h.company_id = ?
           ORDER BY h.id DESC
           LIMIT 80`,
          [companyId]
        );
    res.json(rows);
  })
);

async function recomputeGoalSummary(
  goalId: number,
  companyId: number,
  executor: QueryExecutor = dataAdapter,
  clearIfEmpty = false
): Promise<{ currentValue: number | null; status: string } | null> {
  const g = await executor.queryOne<{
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
    progress_source?: string | null;
    goal_type?: string | null;
    status?: string;
  }>(`SELECT * FROM goals WHERE id = ? AND company_id = ?`, [goalId, companyId]);
  if (!g) return null;

  if ((g.progress_source || 'metric') === 'activities') {
    return {
      currentValue: g.current_value === null ? null : Number(g.current_value),
      status: String(g.status || 'no_prazo'),
    };
  }

  if (g.goal_type === 'target_percent') {
    const linkedCnt = await executor.queryOne<{ c: number }>(
      `SELECT COUNT(*) as c FROM action_plans WHERE goal_id = ? AND company_id = ? AND archived_at IS NULL`,
      [goalId, companyId]
    );
    if (Number(linkedCnt?.c ?? 0) > 0) {
      return {
        currentValue: g.current_value === null ? null : Number(g.current_value),
        status: String(g.status || 'no_prazo'),
      };
    }
  }

  const manualRows = await executor.queryAll<{ year: number; month: number; value: number }>(
    `SELECT year, month, value FROM goal_monthly_progress
     WHERE goal_id = ? AND company_id = ? AND value IS NOT NULL
     ORDER BY year ASC, month ASC`,
    [goalId, companyId]
  );

  const merged = new Map<string, { year: number; month: number; value: number }>();

  if (g.indicator_id) {
    const indRows = await executor.queryAll<{ year: number; month: number; value: number }>(
      `SELECT year, month, value FROM monthly_entries
       WHERE company_id = ? AND indicator_id = ? AND value IS NOT NULL
       ORDER BY year ASC, month ASC`,
      [companyId, Number(g.indicator_id)]
    );
    for (const r of indRows) {
      merged.set(`${Number(r.year)}-${String(r.month).padStart(2, '0')}`, {
        year: Number(r.year),
        month: Number(r.month),
        value: Number(r.value),
      });
    }
  }
  for (const r of manualRows) {
    merged.set(`${Number(r.year)}-${String(r.month).padStart(2, '0')}`, {
      year: Number(r.year),
      month: Number(r.month),
      value: Number(r.value),
    });
  }

  const ordered = Array.from(merged.values()).sort((a, b) =>
    a.year !== b.year ? a.year - b.year : a.month - b.month
  );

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
    if (clearIfEmpty) {
      await executor.execute(
        `UPDATE goals SET current_value = NULL, status = 'atencao', updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
        [goalId, companyId]
      );
      return {
        currentValue: null,
        status: 'atencao',
      };
    }
    return {
      currentValue: g.current_value === null ? null : Number(g.current_value),
      status: 'atencao',
    };
  }

  const mode = g.tracking_mode || 'snapshot';
  let computedCurrent: number;
  if (mode === 'cumulative') {
    const sum = activePoints.reduce((acc, p) => acc + p.value, 0);
    computedCurrent = Number((Number(g.initial_value) + sum).toFixed(4));
  } else if (mode === 'average') {
    const sum = activePoints.reduce((acc, p) => acc + p.value, 0);
    computedCurrent = Number((sum / activePoints.length).toFixed(4));
  } else {
    computedCurrent = activePoints[activePoints.length - 1].value;
  }

  const prog = calculateGoalProgress({
    initialValue: Number(g.initial_value),
    currentValue: computedCurrent,
    targetValue: Number(g.target_value),
    rangeMin: g.range_min === null ? null : Number(g.range_min),
    rangeMax: g.range_max === null ? null : Number(g.range_max),
    direction: g.direction,
  });

  await executor.execute(
    `UPDATE goals SET current_value = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
    [computedCurrent, prog.status, goalId, companyId]
  );

  return { currentValue: computedCurrent, status: prog.status };
}

async function syncCompanyGoalsFromEntries(companyId: number, clearIfEmpty = false): Promise<void> {
  const goals = await dataAdapter.queryAll<{ id: number }>(
    `SELECT id FROM goals
     WHERE company_id = ? AND archived_at IS NULL
       AND indicator_id IS NOT NULL
       AND (progress_source IS NULL OR progress_source != 'activities')`,
    [companyId]
  );

  for (const g of goals) {
    await recomputeGoalSummary(Number(g.id), companyId, dataAdapter, clearIfEmpty);
  }
}

// =============================
// CUSTOM DASHBOARDS
// =============================
apiRouter.get(
  '/companies/:companyId/dashboards',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM dashboards WHERE company_id = ? ORDER BY is_default DESC, id ASC`,
      [companyId]
    );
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
  })
);

apiRouter.post(
  '/companies/:companyId/dashboards',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Informe o nome do dashboard.' });
      return;
    }
    const department = String(req.body?.department || 'Diretoria').trim();
    const description = String(req.body?.description || '').trim();
    const widgets = Array.isArray(req.body?.widgets) ? req.body.widgets : [];
    const r = await dataAdapter.execute(
      `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 0)`,
      [companyId, name, department, description, JSON.stringify(widgets)]
    );
    await logAudit(req.user!.id, companyId, 'CREATE', 'dashboard', `Dashboard criado: ${name}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM dashboards WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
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
  })
);

apiRouter.put(
  '/companies/:companyId/dashboards/:dashboardId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const dashboardId = parsePositiveIntParam(req.params.dashboardId, res, 'dashboard');
    if (!dashboardId) return;
    const current = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM dashboards WHERE id = ? AND company_id = ?`,
      [dashboardId, companyId]
    );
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

    await dataAdapter.execute(
      `UPDATE dashboards SET name = ?, department = ?, description = ?, widgets_json = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [name, department, description, widgetsJson, dashboardId, companyId]
    );

    await logAudit(req.user!.id, companyId, 'UPDATE', 'dashboard', `Layout do dashboard salvo: ${name}`);
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM dashboards WHERE id = ?`,
      [dashboardId]
    ))!;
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
  })
);

apiRouter.delete(
  '/companies/:companyId/dashboards/:dashboardId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const dashboardId = parsePositiveIntParam(req.params.dashboardId, res, 'dashboard');
    if (!dashboardId) return;
    await dataAdapter.execute(`DELETE FROM dashboards WHERE id = ? AND company_id = ?`, [
      dashboardId,
      companyId,
    ]);
    res.json({ ok: true });
  })
);

// Clone dashboard model to another company WITHOUT copying financial values
apiRouter.post(
  '/companies/:companyId/dashboards/:dashboardId/clone',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const dashboardId = parsePositiveIntParam(req.params.dashboardId, res, 'dashboard');
    if (!dashboardId) return;
    const targetCompanyId = Number(req.body?.targetCompanyId);
    if (!Number.isInteger(targetCompanyId) || !(await assertCompanyOwnership(targetCompanyId, req.user!.id))) {
      res.status(403).json({ error: 'Empresa de destino inválida.' });
      return;
    }
    const sourceDash = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM dashboards WHERE id = ? AND company_id = ?`,
      [dashboardId, companyId]
    );
    if (!sourceDash) {
      res.status(404).json({ error: 'Dashboard de origem não encontrado.' });
      return;
    }

    const [sourceInds, targetInds] = await Promise.all([
      dataAdapter.queryAll<{ id: number; code: string }>(
        `SELECT id, code FROM indicators WHERE company_id = ?`,
        [companyId]
      ),
      dataAdapter.queryAll<{ id: number; code: string }>(
        `SELECT id, code FROM indicators WHERE company_id = ? AND archived_at IS NULL`,
        [targetCompanyId]
      ),
    ]);
    const sourceCodeById = new Map(sourceInds.map((i) => [Number(i.id), i.code]));
    const targetIdByCode = new Map(targetInds.map((i) => [i.code, Number(i.id)]));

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

    const r = await dataAdapter.execute(
      `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 0)`,
      [
        targetCompanyId,
        `${sourceDash.name} (Modelo)`,
        sourceDash.department as string,
        sourceDash.description as string,
        JSON.stringify(clonedWidgets),
      ]
    );
    await logAudit(
      req.user!.id,
      targetCompanyId,
      'CLONE',
      'dashboard',
      `Modelo de dashboard "${sourceDash.name}" replicado sem dados de resultados.`
    );
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  })
);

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

apiRouter.get(
  '/companies/:companyId/diagnostics',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM diagnostics WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`,
      [companyId]
    );
    res.json(rows.map(mapDiagnosticRow));
  })
);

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

apiRouter.post(
  '/companies/:companyId/diagnostics',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = diagnosticSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    if (
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        d.indicatorId,
        companyId,
        'Indicador não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    const r = await dataAdapter.execute(
      `INSERT INTO diagnostics (
        company_id, title, description, kind, area, perspective, cause,
        impact, gravity, urgency, priority, evidences, notes, identified_date,
        status, attachments_json, mind_map_node_id, indicator_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        d.indicatorId,
      ]
    );
    await logAudit(req.user!.id, companyId, 'CREATE', 'diagnostic', `Diagnóstico registrado: ${d.title}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM diagnostics WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapDiagnosticRow(row));
  })
);

apiRouter.put(
  '/companies/:companyId/diagnostics/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'diagnóstico');
    if (!id) return;
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM diagnostics WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    if (!current) {
      res.status(404).json({ error: 'Diagnóstico não encontrado.' });
      return;
    }
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);
    const parsed = diagnosticSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const prevIndicatorId = current.indicator_id != null ? Number(current.indicator_id) : null;
    if (
      hasField('indicatorId') &&
      d.indicatorId != null &&
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        d.indicatorId,
        companyId,
        'Indicador não encontrado para esta empresa.',
        d.indicatorId !== prevIndicatorId
      ))
    ) {
      return;
    }
    await dataAdapter.execute(
      `UPDATE diagnostics SET
        title = ?, description = ?, kind = ?, area = ?, perspective = ?, cause = ?,
        impact = ?, gravity = ?, urgency = ?, priority = ?, evidences = ?, notes = ?,
        identified_date = ?, status = ?, attachments_json = ?, indicator_id = ?
       WHERE id = ? AND company_id = ?`,
      [
        d.title ?? (current.title as string),
        d.description ?? (current.description as string),
        d.kind ?? (current.kind as string),
        d.area ?? (current.area as string),
        d.perspective ?? (current.perspective as string),
        d.cause ?? (current.cause as string),
        d.impact ?? Number(current.impact),
        d.gravity ?? Number(current.gravity),
        d.urgency ?? Number(current.urgency),
        d.priority ?? (current.priority as string),
        d.evidences ?? (current.evidences as string),
        d.notes ?? (current.notes as string),
        d.identifiedDate ?? (current.identified_date as string),
        d.status ?? (current.status as string),
        d.attachments ? JSON.stringify(d.attachments) : (current.attachments_json as string),
        d.indicatorId !== undefined ? d.indicatorId : (current.indicator_id as number | null),
        id,
        companyId,
      ]
    );
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM diagnostics WHERE id = ?`,
      [id]
    ))!;
    res.json(mapDiagnosticRow(updated));
  })
);

apiRouter.delete(
  '/companies/:companyId/diagnostics/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'diagnóstico');
    if (!id) return;
    await dataAdapter.execute(
      `UPDATE diagnostics SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    res.json({ ok: true });
  })
);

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
apiRouter.get(
  '/companies/:companyId/mindmap',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    let row = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
      [companyId]
    );
    if (!row) {
      await bootstrapCompanyDefaults(companyId);
      row = (await dataAdapter.queryOne<Record<string, unknown>>(
        `SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
        [companyId]
      ))!;
    }
    res.json(mapMindMapRow(row));
  })
);

apiRouter.put(
  '/companies/:companyId/mindmap',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const nodes = Array.isArray(req.body?.nodes) ? req.body.nodes : [];
    const edges = Array.isArray(req.body?.edges) ? req.body.edges : [];
    const name = String(req.body?.name || 'Mapa Mental de Diagnóstico BSC').trim();

    const existing = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
      [companyId]
    );
    if (existing) {
      await dataAdapter.execute(
        `UPDATE mind_maps SET name = ?, nodes_json = ?, edges_json = ?, updated_at = datetime('now') WHERE id = ?`,
        [name, JSON.stringify(nodes), JSON.stringify(edges), Number(existing.id)]
      );
    } else {
      await dataAdapter.execute(
        `INSERT INTO mind_maps (company_id, name, nodes_json, edges_json, created_at) VALUES (?, ?, ?, ?, datetime('now'))`,
        [companyId, name, JSON.stringify(nodes), JSON.stringify(edges)]
      );
    }
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
      [companyId]
    ))!;
    res.json(mapMindMapRow(updated));
  })
);

// Multi-map endpoints
apiRouter.get(
  '/companies/:companyId/mindmaps',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    let rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`,
      [companyId]
    );
    if (rows.length === 0) {
      await bootstrapCompanyDefaults(companyId);
      rows = await dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`,
        [companyId]
      );
    }
    res.json(rows.map(mapMindMapRow));
  })
);

const createMindMapSchema = z.object({
  name: z.string().min(1, 'Informe o nome do mapa mental.').max(140),
  description: z.string().max(500).optional(),
  purpose: z.string().max(240).optional(),
  template: z.enum(['blank', 'bsc']).optional(),
  layoutMode: z.enum(['auto', 'free']).optional(),
  layoutType: z.enum(['radial', 'right', 'left', 'bilateral', 'vertical', 'org', 'tree', 'free']).optional(),
});

apiRouter.post(
  '/companies/:companyId/mindmaps',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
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

    const r = await dataAdapter.execute(
      `INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type, nodes_json, edges_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [
        companyId,
        name.trim(),
        description || '',
        purpose || '',
        layoutMode || 'free',
        layoutType || (isBsc ? 'bilateral' : 'right'),
        JSON.stringify(nodes),
        JSON.stringify(edges),
      ]
    );
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    await logAudit(req.user!.id, companyId, 'CREATE', 'mind_map', `Mapa mental "${name.trim()}" criado.`);
    res.status(201).json(mapMindMapRow(created));
  })
);

// Export full company planning context for generating an LLM-ready Mind Map guide
apiRouter.get(
  '/companies/:companyId/mindmaps/llm-context',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const companyRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM companies WHERE id = ? AND archived_at IS NULL`,
      [companyId]
    );
    if (!companyRow) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }

    const [
      initRow,
      objectiveRows,
      indicatorRows,
      latestEntries,
      goalRows,
      diagnosticRows,
      actionRows,
      mapRows,
    ] = await Promise.all([
      dataAdapter.queryOne<{ input_json: string }>(
        `SELECT input_json FROM company_initial_analyses WHERE company_id = ?`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, name, perspective, department, priority, status, owner_name
         FROM strategic_objectives
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, code, name, category, perspective, unit, direction, target_value
         FROM indicators
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY sort_order ASC, id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<{ indicator_id: number; year: number; month: number; value: number }>(
        `SELECT indicator_id, year, month, value
         FROM monthly_entries
         WHERE company_id = ? AND value IS NOT NULL
         ORDER BY year DESC, month DESC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, name, indicator_id, objective_id, target_value, current_value, status, due_date, owner_name
         FROM goals
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, title, kind, area, perspective, cause, priority, gravity, urgency, impact, status
         FROM diagnostics
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY (gravity * urgency * impact) DESC, id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, title, status, priority, who, due_date, objective_id, indicator_id, goal_id
         FROM action_plans
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, name, nodes_json
         FROM mind_maps
         WHERE company_id = ? AND archived_at IS NULL
         ORDER BY id ASC`,
        [companyId]
      ),
    ]);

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

    const latestByIndicator = new Map<number, { value: number; period: string }>();
    for (const e of latestEntries) {
      const indId = Number(e.indicator_id);
      if (!latestByIndicator.has(indId)) {
        latestByIndicator.set(indId, {
          value: Number(e.value),
          period: `${String(e.month).padStart(2, '0')}/${e.year}`,
        });
      }
    }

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
  })
);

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

apiRouter.post(
  '/companies/:companyId/mindmaps/import',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const parsed = importMindMapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Estrutura JSON inválida para importação.' });
      return;
    }

    const { mode, targetMapId, name, description, purpose, layoutType, autoLayout, nodes, edges } = parsed.data;

    const getIdSet = async (
      table: 'strategic_objectives' | 'indicators' | 'goals' | 'action_plans' | 'diagnostics'
    ) => {
      const rows = await dataAdapter.queryAll<{ id: number }>(
        `SELECT id FROM ${table} WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      );
      return new Set(rows.map((r) => Number(r.id)));
    };

    const [objectiveIds, indicatorIds, goalIds, actionIds, diagnosticIds] = await Promise.all([
      getIdSet('strategic_objectives'),
      getIdSet('indicators'),
      getIdSet('goals'),
      getIdSet('action_plans'),
      getIdSet('diagnostics'),
    ]);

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
          objectiveIds,
          indicatorIds,
          goalIds,
          actionIds,
          diagnosticIds,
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
      const existing = await dataAdapter.queryOne<Record<string, unknown>>(
        `SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
        [targetMapId, companyId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Mapa mental de destino não encontrado.' });
        return;
      }

      await dataAdapter.execute(
        `INSERT INTO mind_map_versions (mind_map_id, company_id, label, nodes_json, edges_json, viewport_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          targetMapId,
          companyId,
          'Backup automático antes de importar JSON',
          String(existing.nodes_json || '[]'),
          String(existing.edges_json || '[]'),
          String(existing.viewport_json || '{"x":0,"y":0,"zoom":0.85}'),
        ]
      );

      const updatedName = name?.trim() || String(existing.name || finalMap.name);
      await dataAdapter.execute(
        `UPDATE mind_maps SET
          name = ?, description = ?, purpose = ?, layout_mode = ?, layout_type = ?,
          nodes_json = ?, edges_json = ?, updated_at = datetime('now')
         WHERE id = ? AND company_id = ?`,
        [
          updatedName,
          finalMap.description || String(existing.description || ''),
          finalMap.purpose || String(existing.purpose || ''),
          'free',
          finalMap.layoutType,
          JSON.stringify(finalMap.nodes),
          JSON.stringify(finalMap.edges),
          targetMapId,
          companyId,
        ]
      );

      const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
        `SELECT * FROM mind_maps WHERE id = ?`,
        [targetMapId]
      ))!;
      await logAudit(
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

    const r = await dataAdapter.execute(
      `INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type,
        nodes_json, edges_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [
        companyId,
        finalMap.name,
        finalMap.description,
        finalMap.purpose,
        'free',
        finalMap.layoutType,
        JSON.stringify(finalMap.nodes),
        JSON.stringify(finalMap.edges),
      ]
    );

    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    await logAudit(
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
  })
);

apiRouter.put(
  '/companies/:companyId/mindmaps/:mapId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    const existing = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [mapId, companyId]
    );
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

    await dataAdapter.execute(
      `UPDATE mind_maps SET
        name = ?, description = ?, purpose = ?, layout_mode = ?, layout_type = ?,
        nodes_json = ?, edges_json = ?, viewport_json = ?, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`,
      [name, description, purpose, layoutMode, layoutType, nodesJson, edgesJson, viewportJson, mapId, companyId]
    );

    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ?`,
      [mapId]
    ))!;
    res.json(mapMindMapRow(updated));
  })
);

apiRouter.post(
  '/companies/:companyId/mindmaps/:mapId/duplicate',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    const orig = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [mapId, companyId]
    );
    if (!orig) {
      res.status(404).json({ error: 'Mapa mental não encontrado.' });
      return;
    }
    const copyName = `${orig.name} (Cópia)`;
    const r = await dataAdapter.execute(
      `INSERT INTO mind_maps (
        company_id, name, description, purpose, layout_mode, layout_type,
        nodes_json, edges_json, viewport_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      [
        companyId,
        copyName,
        String(orig.description || ''),
        String(orig.purpose || ''),
        String(orig.layout_mode || 'free'),
        String(orig.layout_type || 'radial'),
        String(orig.nodes_json || '[]'),
        String(orig.edges_json || '[]'),
        String(orig.viewport_json || '{"x":0,"y":0,"zoom":0.85}'),
      ]
    );
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapMindMapRow(created));
  })
);

apiRouter.delete(
  '/companies/:companyId/mindmaps/:mapId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    await dataAdapter.execute(
      `UPDATE mind_maps SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [mapId, companyId]
    );
    res.json({ ok: true });
  })
);

// Mind Map Version History
apiRouter.get(
  '/companies/:companyId/mindmaps/:mapId/versions',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM mind_map_versions WHERE mind_map_id = ? AND company_id = ? ORDER BY id DESC LIMIT 30`,
      [mapId, companyId]
    );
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
  })
);

apiRouter.post(
  '/companies/:companyId/mindmaps/:mapId/versions',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    const mapRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [mapId, companyId]
    );
    if (!mapRow) {
      res.status(404).json({ error: 'Mapa mental não encontrado.' });
      return;
    }
    const label = String(req.body?.label || `Snapshot ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`).trim();
    const nodesJson = Array.isArray(req.body?.nodes) ? JSON.stringify(req.body.nodes) : String(mapRow.nodes_json || '[]');
    const edgesJson = Array.isArray(req.body?.edges) ? JSON.stringify(req.body.edges) : String(mapRow.edges_json || '[]');
    const viewportJson = req.body?.viewport ? JSON.stringify(req.body.viewport) : String(mapRow.viewport_json || '{"x":0,"y":0,"zoom":0.85}');

    const r = await dataAdapter.execute(
      `INSERT INTO mind_map_versions (mind_map_id, company_id, label, nodes_json, edges_json, viewport_json) VALUES (?, ?, ?, ?, ?, ?)`,
      [mapId, companyId, label, nodesJson, edgesJson, viewportJson]
    );
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_map_versions WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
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
  })
);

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

apiRouter.post(
  '/companies/:companyId/mindmaps/:mapId/transform',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const mapId = parsePositiveIntParam(req.params.mapId, res, 'mapa mental');
    if (!mapId) return;
    const mapRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [mapId, companyId]
    );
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
    if (
      ['indicator', 'goal', 'action_plan', 'initiative'].includes(targetType) &&
      objectiveId != null &&
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    if (
      ['goal', 'action_plan'].includes(targetType) &&
      indicatorId != null &&
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        indicatorId,
        companyId,
        'Indicador não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    const nodes = safeJson<Record<string, unknown>[]>(mapRow.nodes_json, []);
    const createdIds: { nodeId: string; entityId: number; targetType: string }[] = [];
    const today = new Date().toISOString().slice(0, 10);
    const defaultDue = `${new Date().getFullYear()}-12-31`;

    const existingIndicatorCodes =
      targetType === 'indicator'
        ? new Set(
            (
              await dataAdapter.queryAll<{ code: string }>(
                `SELECT code FROM indicators WHERE company_id = ?`,
                [companyId]
              )
            ).map((row) => row.code)
          )
        : new Set<string>();

    for (const item of items) {
      const persp = item.perspective || defaultPersp || 'processos';
      const prio = item.priority || 'alta';
      const desc = item.description || '';
      const owner = item.ownerName || '';
      const due = item.dueDate || defaultDue;

      let entityId = 0;

      if (targetType === 'diagnostic') {
        const r = await dataAdapter.execute(
          `INSERT INTO diagnostics (
            company_id, title, description, kind, area, perspective, cause,
            impact, gravity, urgency, priority, evidences, notes, identified_date, status, mind_map_node_id
          ) VALUES (?, ?, ?, 'problema', 'Gestão Estratégica', ?, '', 4, 4, 4, ?, '', 'Originado do Mapa Mental', ?, 'aberto', ?)`,
          [companyId, item.title.trim(), desc, persp, prio, today, item.nodeId]
        );
        entityId = Number(r.lastInsertRowid);
      } else if (targetType === 'objective') {
        const r = await dataAdapter.execute(
          `INSERT INTO strategic_objectives (
            company_id, name, description, perspective, department, justification,
            owner_name, start_date, due_date, priority, status, weight, mind_map_node_id, initiatives_json
          ) VALUES (?, ?, ?, ?, 'Diretoria', 'Originado do Mapa Mental', ?, ?, ?, ?, 'em_andamento', 10, ?, '[]')`,
          [companyId, item.title.trim(), desc, persp, owner, today, due, prio, item.nodeId]
        );
        entityId = Number(r.lastInsertRowid);
      } else if (targetType === 'initiative') {
        if (objectiveId) {
          const objRow = await dataAdapter.queryOne<{ id: number; initiatives_json: string }>(
            `SELECT id, initiatives_json FROM strategic_objectives WHERE id = ? AND company_id = ?`,
            [objectiveId, companyId]
          );
          if (objRow) {
            const list = safeJson<string[]>(objRow.initiatives_json, []);
            if (!list.includes(item.title.trim())) list.push(item.title.trim());
            await dataAdapter.execute(
              `UPDATE strategic_objectives SET initiatives_json = ? WHERE id = ?`,
              [JSON.stringify(list), Number(objRow.id)]
            );
            entityId = Number(objRow.id);
          }
        }
        if (!entityId) {
          const r = await dataAdapter.execute(
            `INSERT INTO strategic_objectives (
              company_id, name, description, perspective, department, justification,
              owner_name, start_date, due_date, priority, status, weight, mind_map_node_id, initiatives_json
            ) VALUES (?, ?, ?, ?, 'Diretoria', 'Iniciativa originada do Mapa Mental', ?, ?, ?, ?, 'em_andamento', 10, ?, ?)`,
            [
              companyId,
              item.title.trim(),
              desc,
              persp,
              owner,
              today,
              due,
              prio,
              item.nodeId,
              JSON.stringify([item.title.trim()]),
            ]
          );
          entityId = Number(r.lastInsertRowid);
        }
      } else if (targetType === 'indicator') {
        const baseCode =
          item.title
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
            .slice(0, 18) || 'IND_MM';
        let uniqueCode = `${baseCode}_MM`;
        if (existingIndicatorCodes.has(uniqueCode)) {
          let suffix = 2;
          while (existingIndicatorCodes.has(`${baseCode}_MM_${suffix}`)) {
            suffix += 1;
          }
          uniqueCode = `${baseCode}_MM_${suffix}`;
        }
        existingIndicatorCodes.add(uniqueCode);
        const r = await dataAdapter.execute(
          `INSERT INTO indicators (
            company_id, code, name, description, category, department, perspective,
            objective_id, unit, type, formula, aggregation, frequency, source, owner_name,
            direction, decimals, notes, status, sort_order
          ) VALUES (?, ?, ?, ?, 'Estratégico', 'Diretoria', ?, ?, 'decimal', 'manual', '', 'avg', 'mensal', 'Mapa Mental', ?, 'higher_better', 2, 'Originado do Mapa Mental', 'ativo', 99)`,
          [companyId, uniqueCode, item.title.trim(), desc, persp, objectiveId ?? null, owner]
        );
        entityId = Number(r.lastInsertRowid);
      } else if (targetType === 'goal') {
        const r = await dataAdapter.execute(
          `INSERT INTO goals (
            company_id, name, objective_id, indicator_id, initial_value, current_value,
            target_value, tolerance_percent, start_date, due_date, owner_name, priority, direction, status, notes
          ) VALUES (?, ?, ?, ?, 0, 0, 100, 10, ?, ?, ?, ?, 'higher_better', 'no_prazo', ?)`,
          [
            companyId,
            item.title.trim(),
            objectiveId ?? null,
            indicatorId ?? null,
            today,
            due,
            owner,
            prio,
            desc || 'Meta originada do Mapa Mental.',
          ]
        );
        entityId = Number(r.lastInsertRowid);
      } else if (targetType === 'action_plan') {
        const r = await dataAdapter.execute(
          `INSERT INTO action_plans (
            company_id, title, what, why, where_text, when_date, who, how, how_much,
            objective_id, indicator_id, priority, start_date, due_date, completion_percent, checklist_json, notes, status
          ) VALUES (?, ?, ?, 'Desdobramento do Mapa Mental', 'Empresa', ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, '[]', 'Originado do Mapa Mental', 'todo')`,
          [
            companyId,
            item.title.trim(),
            desc || item.title.trim(),
            due,
            owner || 'A definir',
            desc,
            objectiveId ?? null,
            indicatorId ?? null,
            prio,
            today,
            due,
          ]
        );
        entityId = Number(r.lastInsertRowid);
      }

      createdIds.push({ nodeId: item.nodeId, entityId, targetType });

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

    await dataAdapter.execute(
      `UPDATE mind_maps SET nodes_json = ?, updated_at = datetime('now') WHERE id = ?`,
      [JSON.stringify(nodes), mapId]
    );

    if (targetType === 'goal' && indicatorId) {
      await syncCompanyGoalsFromEntries(companyId);
    }
    if (['objective', 'initiative', 'goal', 'action_plan'].includes(targetType)) {
      await recomputeOkrCascadeForCompany(companyId);
    }

    await logAudit(
      req.user!.id,
      companyId,
      'TRANSFORM',
      'mind_map',
      `${createdIds.length} tópico(s) do Mapa Mental transformados em ${targetType}.`
    );

    const updatedMap = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM mind_maps WHERE id = ?`,
      [mapId]
    ))!;
    res.status(201).json({
      created: createdIds,
      mindMap: mapMindMapRow(updatedMap),
    });
  })
);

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

apiRouter.get(
  '/companies/:companyId/simulations',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE company_id = ? AND archived_at IS NULL ORDER BY updated_at DESC, id DESC`,
      [companyId]
    );
    res.json(rows.map(mapScenarioRow));
  })
);

apiRouter.post(
  '/companies/:companyId/simulations',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = scenarioSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const r = await dataAdapter.execute(
      `INSERT INTO simulation_scenarios (
        company_id, name, model_type, description, objective, base_period_mode,
        base_year, base_month, base_custom_start, base_custom_end,
        baseline_snapshot_json, variables_json, behavior_rules_json, dre_config_json,
        projection_config_json, conflict_mode, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        d.status || 'ativo',
      ]
    );
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    await logAudit(req.user!.id, companyId, 'CREATE', 'simulation_scenario', `Cenário "${d.name.trim()}" salvo.`);
    res.status(201).json(mapScenarioRow(created));
  })
);

apiRouter.put(
  '/companies/:companyId/simulations/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'cenário');
    if (!id) return;
    const existing = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [id, companyId]
    );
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
    await dataAdapter.execute(
      `UPDATE simulation_scenarios SET
        name = ?, model_type = ?, description = ?, objective = ?, base_period_mode = ?,
        base_year = ?, base_month = ?, base_custom_start = ?, base_custom_end = ?,
        baseline_snapshot_json = ?, variables_json = ?, behavior_rules_json = ?, dre_config_json = ?,
        projection_config_json = ?, conflict_mode = ?, notes = ?, status = ?, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`,
      [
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
        companyId,
      ]
    );
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE id = ?`,
      [id]
    ))!;
    res.json(mapScenarioRow(updated));
  })
);

apiRouter.post(
  '/companies/:companyId/simulations/:id/duplicate',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'cenário');
    if (!id) return;
    const orig = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [id, companyId]
    );
    if (!orig) {
      res.status(404).json({ error: 'Cenário não encontrado.' });
      return;
    }
    const r = await dataAdapter.execute(
      `INSERT INTO simulation_scenarios (
        company_id, name, model_type, description, objective, base_period_mode,
        base_year, base_month, base_custom_start, base_custom_end,
        baseline_snapshot_json, variables_json, behavior_rules_json, dre_config_json,
        projection_config_json, conflict_mode, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho')`,
      [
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
        String(orig.notes || ''),
      ]
    );
    const created = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM simulation_scenarios WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapScenarioRow(created));
  })
);

apiRouter.delete(
  '/companies/:companyId/simulations/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'cenário');
    if (!id) return;
    await dataAdapter.execute(
      `UPDATE simulation_scenarios SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    res.json({ ok: true });
  })
);

// Explicit transformation of Simulation Scenario into Objectives, Goals & Action Plans (NEVER alters monthly_entries!)
const transformScenarioPlanSchema = z.object({
  scenarioName: z.string().min(1).max(160),
  objectiveId: z.number().int().positive().nullable().optional(),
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

apiRouter.post(
  '/companies/:companyId/simulations/:id/transform-plan',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const scenarioId = Number(req.params.id);
    if (!Number.isInteger(scenarioId) || scenarioId < 0) {
      res.status(400).json({ error: 'ID de cenário inválido.' });
      return;
    }
    if (scenarioId > 0) {
      const scenarioRow = await dataAdapter.queryOne<{ id: number }>(
        `SELECT id FROM simulation_scenarios WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
        [scenarioId, companyId]
      );
      if (!scenarioRow) {
        res.status(404).json({ error: 'Cenário de simulação não encontrado para esta empresa.' });
        return;
      }
    }
    const parsed = transformScenarioPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }

    const { scenarioName, objectiveId, objectives = [], goals = [], actions = [] } = parsed.data;
    if (
      objectiveId != null &&
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    for (const g of goals) {
      if (
        g.indicatorId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'indicators',
          g.indicatorId,
          companyId,
          'Indicador da meta não encontrado para esta empresa.'
        ))
      ) {
        return;
      }
    }
    for (const act of actions) {
      if (
        act.indicatorId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'indicators',
          act.indicatorId,
          companyId,
          'Indicador do plano de ação não encontrado para esta empresa.'
        ))
      ) {
        return;
      }
    }
    const today = new Date().toISOString().slice(0, 10);
    const defaultDue = `${new Date().getFullYear()}-12-31`;

    const createdObjectiveIds: number[] = [];
    const createdGoalIds: number[] = [];
    const createdActionIds: number[] = [];

    for (const obj of objectives) {
      const r = await dataAdapter.execute(
        `INSERT INTO strategic_objectives (
          company_id, name, description, perspective, department, justification,
          owner_name, start_date, due_date, priority, status, weight, scenario_id, initiatives_json
        ) VALUES (?, ?, ?, ?, 'Diretoria', ?, ?, ?, ?, 'alta', 'em_andamento', 15, ?, '[]')`,
        [
          companyId,
          obj.name.trim(),
          obj.description || '',
          obj.perspective || 'financeira',
          `Originado da simulação: ${scenarioName}`,
          obj.ownerName || 'Diretoria',
          today,
          obj.dueDate || defaultDue,
          scenarioId > 0 ? scenarioId : null,
        ]
      );
      createdObjectiveIds.push(Number(r.lastInsertRowid));
    }

    const primaryObjectiveId = createdObjectiveIds[0] ?? objectiveId ?? null;

    for (const g of goals) {
      const direction = g.direction || 'higher_better';
      const initialProg = calculateGoalProgress({
        initialValue: g.initialValue,
        currentValue: g.initialValue,
        targetValue: g.targetValue,
        direction,
      });
      const r = await dataAdapter.execute(
        `INSERT INTO goals (
          company_id, name, objective_id, indicator_id, initial_value, current_value,
          target_value, tolerance_percent, start_date, due_date, owner_name, priority, direction, status, notes, scenario_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 10, ?, ?, ?, 'alta', ?, ?, ?, ?)`,
        [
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
          direction,
          initialProg.status,
          g.notes || `Meta derivada do cenário "${scenarioName}"`,
          scenarioId > 0 ? scenarioId : null,
        ]
      );
      createdGoalIds.push(Number(r.lastInsertRowid));
    }

    for (const act of actions) {
      const r = await dataAdapter.execute(
        `INSERT INTO action_plans (
          company_id, title, what, why, where_text, when_date, who, how, how_much,
          objective_id, indicator_id, priority, start_date, due_date, completion_percent, checklist_json, notes, status, scenario_id
        ) VALUES (?, ?, ?, ?, 'Empresa', ?, ?, '', 0, ?, ?, 'alta', ?, ?, 0, '[]', ?, 'todo', ?)`,
        [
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
          scenarioId > 0 ? scenarioId : null,
        ]
      );
      createdActionIds.push(Number(r.lastInsertRowid));
    }

    if (createdGoalIds.length > 0) {
      await syncCompanyGoalsFromEntries(companyId);
    }
    await recomputeOkrCascadeForCompany(companyId);

    await logAudit(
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
  })
);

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
    responsibleId: r.responsible_id != null ? Number(r.responsible_id) : null,
    startDate: r.start_date || '',
    dueDate: r.due_date || '',
    priority: r.priority || 'alta',
    status: r.status || 'em_andamento',
    weight: r.weight ?? 1,
    progressPercent: Number(r.progress_percent ?? 0),
    diagnosticId: r.diagnostic_id ?? null,
    mindMapNodeId: r.mind_map_node_id ?? null,
    parentObjectiveId: r.parent_objective_id ?? null,
    initiatives: safeJson<string[]>(r.initiatives_json, []),
    createdAt: r.created_at,
  };
}

apiRouter.get(
  '/companies/:companyId/bsc',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const [objRows, relations] = await Promise.all([
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC`,
        [companyId]
      ),
      dataAdapter.queryAll(
        `SELECT id, company_id as "companyId", source_objective_id as "sourceObjectiveId", target_objective_id as "targetObjectiveId", description FROM objective_relations WHERE company_id = ?`,
        [companyId]
      ),
    ]);

    res.json({ objectives: objRows.map(mapObjectiveRow), relations });
  })
);

function normalizeGoalTypeConfig(input: {
  goalType?: Goal['goalType'];
  direction?: 'higher_better' | 'lower_better' | 'target_range';
  progressSource?: 'metric' | 'activities';
  targetValue?: number;
  targetPercent?: number | null;
  targetTaskCount?: number | null;
  targetActionId?: number | null;
  allowMetricTargetPercent?: boolean;
}) {
  const goalType = input.goalType ?? null;
  let direction: 'higher_better' | 'lower_better' | 'target_range' = input.direction ?? 'higher_better';
  let progressSource: 'metric' | 'activities' = input.progressSource ?? 'metric';
  let targetValue = input.targetValue ?? 100;
  let targetPercent =
    input.targetPercent != null && input.targetPercent > 0
      ? Math.min(100, input.targetPercent)
      : null;
  let targetTaskCount =
    input.targetTaskCount != null && input.targetTaskCount > 0
      ? Math.round(input.targetTaskCount)
      : null;
  let targetActionId =
    input.targetActionId != null && input.targetActionId > 0
      ? Math.round(input.targetActionId)
      : null;

  if (goalType === 'increase') {
    direction = 'higher_better';
    progressSource = 'metric';
    targetPercent = null;
    targetTaskCount = null;
    targetActionId = null;
  } else if (goalType === 'decrease') {
    direction = 'lower_better';
    progressSource = 'metric';
    targetPercent = null;
    targetTaskCount = null;
    targetActionId = null;
  } else if (goalType === 'target_range') {
    direction = 'target_range';
    progressSource = 'metric';
    targetPercent = null;
    targetTaskCount = null;
    targetActionId = null;
  } else if (goalType === 'task_indicator') {
    progressSource = 'activities';
    targetPercent = null;
    if (targetActionId != null) {
      targetTaskCount = null;
    }
    if (input.targetValue === undefined || input.targetValue <= 0) {
      targetValue = targetTaskCount ?? 100;
    }
  } else if (goalType === 'target_percent') {
    direction = 'higher_better';
    targetTaskCount = null;
    targetActionId = null;
    progressSource = input.allowMetricTargetPercent ? 'metric' : 'activities';
    const rawPct =
      targetPercent != null && targetPercent > 0
        ? targetPercent
        : input.targetValue != null && input.targetValue > 0
          ? Math.min(100, input.targetValue)
          : 100;
    targetPercent = Math.max(1, Math.min(100, rawPct));
    targetValue = targetPercent;
  }

  return {
    goalType,
    direction,
    progressSource,
    targetValue,
    targetPercent,
    targetTaskCount,
    targetActionId,
  };
}

const objectiveSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do objetivo estratégico.'),
  description: z.string().optional().default(''),
  perspective: z.enum(['', 'financeira', 'clientes', 'processos', 'aprendizado']).optional().default(''),
  department: z.string().optional().default('Diretoria'),
  justification: z.string().optional().default(''),
  ownerName: z.string().optional().default(''),
  responsibleId: z.number().int().positive().nullable().optional().default(null),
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
      targetValue: z.number().optional().default(100),
      direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better'),
      dueDate: z.string().optional().default(''),
      trackingMode: z.enum(['cumulative', 'snapshot', 'average']).optional().default('snapshot'),
      progressSource: z.enum(['metric', 'activities']).optional(),
      goalType: z
        .enum(['increase', 'decrease', 'task_indicator', 'target_percent', 'target_range'])
        .nullable()
        .optional(),
      targetPercent: z
        .number()
        .finite()
        .min(1, 'A porcentagem alvo deve estar entre 1% e 100%.')
        .max(100, 'A porcentagem alvo deve estar entre 1% e 100%.')
        .nullable()
        .optional(),
      targetTaskCount: z.number().int().min(0).nullable().optional(),
      targetActionId: z.number().int().positive().nullable().optional(),
    })
    .optional(),
  createActionTitle: z.string().optional(),
});

apiRouter.post(
  '/companies/:companyId/bsc/objectives',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = objectiveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    if (d.createGoal?.targetActionId != null) {
      res.status(400).json({
        error: 'A tarefa-alvo específica deve ser vinculada após a criação da meta, usando uma tarefa desta meta.',
      });
      return;
    }
    if (
      d.createGoal?.goalType === 'target_percent' &&
      d.createGoal.targetPercent == null &&
      d.createGoal.targetValue !== undefined &&
      (d.createGoal.targetValue < 1 || d.createGoal.targetValue > 100)
    ) {
      res.status(400).json({ error: 'A porcentagem alvo deve estar entre 1% e 100%.' });
      return;
    }
    if (
      !(await assertCompanyReferenceExists(
        res,
        'company_responsibles',
        d.responsibleId,
        companyId,
        'Responsável não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'diagnostics',
        d.diagnosticId,
        companyId,
        'Diagnóstico não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        d.parentObjectiveId,
        companyId,
        'Objetivo estratégico pai não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        d.createGoal?.indicatorId,
        companyId,
        'Indicador da meta não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    if (d.linkedIndicatorIds && d.linkedIndicatorIds.length > 0) {
      for (const indId of d.linkedIndicatorIds) {
        if (
          !(await assertCompanyReferenceExists(
            res,
            'indicators',
            indId,
            companyId,
            'Indicador vinculado não encontrado para esta empresa.'
          ))
        ) {
          return;
        }
      }
    }
    const r = await dataAdapter.execute(
      `INSERT INTO strategic_objectives (
        company_id, name, description, perspective, department, justification,
        owner_name, responsible_id, start_date, due_date, priority, status, weight,
        diagnostic_id, mind_map_node_id, parent_objective_id, initiatives_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        d.name.trim(),
        d.description,
        d.perspective,
        d.department,
        d.justification,
        d.ownerName,
        d.responsibleId,
        d.startDate || new Date().toISOString().slice(0, 10),
        d.dueDate || `${new Date().getFullYear()}-12-31`,
        d.priority,
        d.status,
        d.weight,
        d.diagnosticId,
        d.mindMapNodeId,
        d.parentObjectiveId,
        JSON.stringify(d.initiatives),
      ]
    );
    const objectiveId = Number(r.lastInsertRowid);

    if (d.linkedIndicatorIds && d.linkedIndicatorIds.length > 0) {
      for (const indId of d.linkedIndicatorIds) {
        await dataAdapter.execute(
          `UPDATE indicators SET objective_id = ? WHERE id = ? AND company_id = ?`,
          [objectiveId, indId, companyId]
        );
      }
    }

    let createdGoalId: number | null = null;
    if (d.createGoal) {
      const cg = d.createGoal;
      const normalized = normalizeGoalTypeConfig({
        goalType: cg.goalType ?? null,
        direction: cg.direction,
        progressSource: cg.progressSource,
        targetValue: cg.targetValue,
        targetPercent: cg.targetPercent ?? null,
        targetTaskCount: cg.targetTaskCount ?? null,
        targetActionId: cg.targetActionId ?? null,
        allowMetricTargetPercent: cg.progressSource === 'metric' && cg.indicatorId != null,
      });
      const initialCurrent =
        normalized.progressSource === 'activities' ? 0 : cg.initialValue;
      const initialProg =
        normalized.progressSource === 'activities'
          ? { status: 'no_prazo' as const }
          : calculateGoalProgress({
              initialValue: cg.initialValue,
              currentValue: initialCurrent,
              targetValue: normalized.targetValue,
              direction: normalized.direction,
            });
      const gr = await dataAdapter.execute(
        `INSERT INTO goals (
          company_id, name, objective_id, indicator_id, initial_value, current_value,
          target_value, start_date, due_date, tracking_mode, owner_name, priority, direction, status,
          progress_source, goal_type, target_percent, target_task_count, target_action_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          companyId,
          cg.name.trim(),
          objectiveId,
          cg.indicatorId ?? null,
          cg.initialValue,
          initialCurrent,
          normalized.targetValue,
          d.startDate || new Date().toISOString().slice(0, 10),
          cg.dueDate || d.dueDate || `${new Date().getFullYear()}-12-31`,
          cg.trackingMode,
          d.ownerName,
          d.priority,
          normalized.direction,
          initialProg.status,
          normalized.progressSource,
          normalized.goalType,
          normalized.targetPercent,
          normalized.targetTaskCount,
          normalized.targetActionId,
        ]
      );
      createdGoalId = Number(gr.lastInsertRowid);
      if (
        cg.indicatorId &&
        normalized.progressSource !== 'activities' &&
        normalized.goalType !== 'target_percent' &&
        normalized.goalType !== 'task_indicator'
      ) {
        await dataAdapter.execute(
          `UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`,
          [normalized.targetValue, cg.indicatorId, companyId]
        );
        await recomputeGoalSummary(createdGoalId, companyId);
      } else if (cg.indicatorId && normalized.progressSource !== 'activities') {
        await recomputeGoalSummary(createdGoalId, companyId);
      }
    }

    if (d.createActionTitle && d.createActionTitle.trim()) {
      await dataAdapter.execute(
        `INSERT INTO action_plans (
          company_id, title, what, why, who, when_date, objective_id, indicator_id,
          goal_id, diagnostic_id, priority, start_date, due_date, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo')`,
        [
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
          d.dueDate || `${new Date().getFullYear()}-12-31`,
        ]
      );
    }

    if (d.mindMapNodeId) {
      const mm = await dataAdapter.queryOne<{ id: number; nodes_json: string }>(
        `SELECT id, nodes_json FROM mind_maps WHERE company_id = ? LIMIT 1`,
        [companyId]
      );
      if (mm) {
        const nodes = safeJson<{ id: string; objectiveIds?: number[]; [k: string]: unknown }[]>(
          mm.nodes_json,
          []
        );
        const updatedNodes = nodes.map((n) =>
          n.id === d.mindMapNodeId
            ? { ...n, objectiveIds: Array.from(new Set([...(n.objectiveIds || []), objectiveId])) }
            : n
        );
        await dataAdapter.execute(
          `UPDATE mind_maps SET nodes_json = ?, updated_at = datetime('now') WHERE id = ?`,
          [JSON.stringify(updatedNodes), Number(mm.id)]
        );
      }
    }

    await recomputeOkrCascadeForCompany(companyId);
    await logAudit(
      req.user!.id,
      companyId,
      'CREATE',
      'strategic_objective',
      `Objetivo estratégico criado: ${d.name}`
    );
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM strategic_objectives WHERE id = ?`,
      [objectiveId]
    ))!;
    res.status(201).json(mapObjectiveRow(row));
  })
);

apiRouter.put(
  '/companies/:companyId/bsc/objectives/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'objetivo');
    if (!id) return;
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM strategic_objectives WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    if (!current) {
      res.status(404).json({ error: 'Objetivo não encontrado.' });
      return;
    }
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);

    const parsed = objectiveSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const prevResponsibleId = current.responsible_id != null ? Number(current.responsible_id) : null;
    const prevParentObjectiveId =
      current.parent_objective_id != null ? Number(current.parent_objective_id) : null;
    if (hasField('parentObjectiveId') && d.parentObjectiveId === id) {
      res.status(400).json({ error: 'Um objetivo estratégico não pode ser pai de si mesmo.' });
      return;
    }
    if (
      (hasField('responsibleId') &&
        d.responsibleId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'company_responsibles',
          d.responsibleId,
          companyId,
          'Responsável não encontrado para esta empresa.',
          d.responsibleId !== prevResponsibleId
        ))) ||
      (hasField('parentObjectiveId') &&
        d.parentObjectiveId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'strategic_objectives',
          d.parentObjectiveId,
          companyId,
          'Objetivo estratégico pai não encontrado para esta empresa.',
          d.parentObjectiveId !== prevParentObjectiveId
        )))
    ) {
      return;
    }
    if (hasField('linkedIndicatorIds') && d.linkedIndicatorIds && d.linkedIndicatorIds.length > 0) {
      const prevLinkedRows = await dataAdapter.queryAll<{ id: number }>(
        `SELECT id FROM indicators WHERE objective_id = ? AND company_id = ?`,
        [id, companyId]
      );
      const prevLinkedSet = new Set(prevLinkedRows.map((row) => Number(row.id)));
      for (const indId of d.linkedIndicatorIds) {
        if (
          !(await assertCompanyReferenceExists(
            res,
            'indicators',
            indId,
            companyId,
            'Indicador vinculado não encontrado para esta empresa.',
            !prevLinkedSet.has(indId)
          ))
        ) {
          return;
        }
      }
    }
    await dataAdapter.execute(
      `UPDATE strategic_objectives SET
        name = ?, description = ?, perspective = ?, department = ?, justification = ?,
        owner_name = ?, responsible_id = ?, start_date = ?, due_date = ?, priority = ?, status = ?, weight = ?,
        parent_objective_id = ?, initiatives_json = ?
       WHERE id = ? AND company_id = ?`,
      [
        hasField('name') && d.name !== undefined ? d.name : (current.name as string),
        hasField('description') && d.description !== undefined ? d.description : (current.description as string),
        hasField('perspective') && d.perspective !== undefined ? d.perspective : (current.perspective as string),
        hasField('department') && d.department !== undefined ? d.department : (current.department as string),
        hasField('justification') && d.justification !== undefined ? d.justification : (current.justification as string),
        hasField('ownerName') && d.ownerName !== undefined ? d.ownerName : (current.owner_name as string),
        hasField('responsibleId') && d.responsibleId !== undefined ? d.responsibleId : (current.responsible_id as number | null),
        hasField('startDate') && d.startDate !== undefined ? d.startDate : (current.start_date as string),
        hasField('dueDate') && d.dueDate !== undefined ? d.dueDate : (current.due_date as string),
        hasField('priority') && d.priority !== undefined ? d.priority : (current.priority as string),
        hasField('status') && d.status !== undefined ? d.status : (current.status as string),
        hasField('weight') && d.weight !== undefined ? d.weight : Number(current.weight),
        hasField('parentObjectiveId') && d.parentObjectiveId !== undefined
          ? d.parentObjectiveId
          : (current.parent_objective_id as number | null),
        hasField('initiatives') && d.initiatives !== undefined
          ? JSON.stringify(d.initiatives)
          : (current.initiatives_json as string),
        id,
        companyId,
      ]
    );
    await recomputeOkrCascadeForCompany(companyId);

    if (hasField('linkedIndicatorIds') && d.linkedIndicatorIds) {
      await dataAdapter.execute(
        `UPDATE indicators SET objective_id = NULL WHERE objective_id = ? AND company_id = ?`,
        [id, companyId]
      );
      for (const indId of d.linkedIndicatorIds) {
        await dataAdapter.execute(
          `UPDATE indicators SET objective_id = ? WHERE id = ? AND company_id = ?`,
          [id, indId, companyId]
        );
      }
    }

    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM strategic_objectives WHERE id = ?`,
      [id]
    ))!;
    res.json(mapObjectiveRow(updated));
  })
);

apiRouter.delete(
  '/companies/:companyId/bsc/objectives/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'objetivo');
    if (!id) return;
    await dataAdapter.execute(
      `UPDATE strategic_objectives SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    await recomputeOkrCascadeForCompany(companyId);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/companies/:companyId/bsc/relations',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const sourceObjectiveId = Number(req.body?.sourceObjectiveId);
    const targetObjectiveId = Number(req.body?.targetObjectiveId);
    const description = String(req.body?.description || '').trim();
    if (!sourceObjectiveId || !targetObjectiveId || sourceObjectiveId === targetObjectiveId) {
      res.status(400).json({ error: 'Selecione dois objetivos distintos para conectar.' });
      return;
    }
    if (
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        sourceObjectiveId,
        companyId,
        'Objetivo de origem não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        targetObjectiveId,
        companyId,
        'Objetivo de destino não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    await dataAdapter.execute(
      `INSERT INTO objective_relations (company_id, source_objective_id, target_objective_id, description)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (company_id, source_objective_id, target_objective_id)
       DO UPDATE SET description = excluded.description`,
      [companyId, sourceObjectiveId, targetObjectiveId, description]
    );
    const relations = await dataAdapter.queryAll(
      `SELECT id, company_id as "companyId", source_objective_id as "sourceObjectiveId", target_objective_id as "targetObjectiveId", description FROM objective_relations WHERE company_id = ?`,
      [companyId]
    );
    res.status(201).json(relations);
  })
);

apiRouter.delete(
  '/companies/:companyId/bsc/relations/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'relação');
    if (!id) return;
    await dataAdapter.execute(
      `DELETE FROM objective_relations WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    res.json({ ok: true });
  })
);

// =============================
// GOALS & HISTORY
// =============================
function mapGoalRow(
  r: Record<string, unknown>,
  linkedActionsSummary?: Goal['linkedActionsSummary']
) {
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
    responsibleId: r.responsible_id != null ? Number(r.responsible_id) : null,
    priority: r.priority || 'alta',
    direction: r.direction || 'higher_better',
    status: r.status || 'no_prazo',
    progressSource: (r.progress_source as string) || 'metric',
    goalType: (r.goal_type as Goal['goalType']) ?? null,
    targetPercent: r.target_percent != null ? Number(r.target_percent) : null,
    targetTaskCount: r.target_task_count != null ? Number(r.target_task_count) : null,
    targetActionId: r.target_action_id != null ? Number(r.target_action_id) : null,
    ...(linkedActionsSummary ? { linkedActionsSummary } : {}),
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

apiRouter.get(
  '/companies/:companyId/goals',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const [rows, history, progressRows, actionRows] = await Promise.all([
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM goals WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`,
        [companyId]
      ),
      dataAdapter.queryAll(
        `SELECT id, goal_id as "goalId", company_id as "companyId", previous_target as "previousTarget", new_target as "newTarget", previous_current as "previousCurrent", new_current as "newCurrent", reason, created_at as "createdAt" FROM goal_history WHERE company_id = ? ORDER BY id DESC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT * FROM goal_monthly_progress WHERE company_id = ? ORDER BY year ASC, month ASC`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, objective_id, goal_id, status, completion_percent
         FROM action_plans
         WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
    ]);

    const actions: ActionPlan[] = actionRows.map((a) => ({
      id: Number(a.id),
      companyId,
      title: '',
      what: '',
      why: '',
      whereText: '',
      whenDate: '',
      who: '',
      how: '',
      howMuch: 0,
      objectiveId: a.objective_id != null ? Number(a.objective_id) : null,
      indicatorId: null,
      goalId: a.goal_id != null ? Number(a.goal_id) : null,
      diagnosticId: null,
      meetingId: null,
      priority: 'media',
      startDate: '',
      dueDate: '',
      completionPercent: Number(a.completion_percent ?? 0),
      checklist: [],
      attachments: [],
      notes: '',
      status: (a.status as ActionPlan['status']) || 'todo',
      createdAt: '',
      updatedAt: '',
    }));

    const goals = rows.map((r) => {
      const mapped = mapGoalRow(r) as Goal;
      const summary = computeKeyResultProgress(mapped, actions);
      return mapGoalRow(r, summary.linkedActionsSummary);
    });

    res.json({
      goals,
      history,
      progress: progressRows.map(mapGoalProgressRow),
    });
  })
);

const goalSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da meta.'),
  objectiveId: z.number().int().positive().nullable().optional().default(null),
  indicatorId: z.number().int().positive().nullable().optional().default(null),
  initialValue: z.number().finite().default(0),
  currentValue: z.number().finite().nullable().optional().default(null),
  targetValue: z.number().finite().optional(),
  rangeMin: z.number().finite().nullable().optional().default(null),
  rangeMax: z.number().finite().nullable().optional().default(null),
  tolerancePercent: z.number().min(0).max(100).optional().default(10),
  startDate: z.string().optional().default(''),
  dueDate: z.string().optional().default(''),
  monthlyTargets: z.record(z.string(), z.number().finite()).optional().default({}),
  trackingMode: z.enum(['cumulative', 'snapshot', 'average']).optional().default('snapshot'),
  ownerName: z.string().optional().default(''),
  responsibleId: z.number().int().positive().nullable().optional().default(null),
  priority: z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta'),
  direction: z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better'),
  progressSource: z.enum(['metric', 'activities']).optional().default('metric'),
  goalType: z
    .enum(['increase', 'decrease', 'task_indicator', 'target_percent', 'target_range'])
    .nullable()
    .optional(),
  targetPercent: z
    .number()
    .finite()
    .min(1, 'A porcentagem alvo deve estar entre 1% e 100%.')
    .max(100, 'A porcentagem alvo deve estar entre 1% e 100%.')
    .nullable()
    .optional(),
  targetTaskCount: z.number().int().min(0).nullable().optional(),
  targetActionId: z.number().int().positive().nullable().optional(),
  notes: z.string().optional().default(''),
  changeReason: z.string().optional().default(''),
});

const goalProgressSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  value: z.number().finite().nullable(),
  notes: z.string().max(1000).optional().default(''),
});

apiRouter.post(
  '/companies/:companyId/goals',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);

    const parsed = goalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    if (d.targetActionId != null) {
      res.status(400).json({
        error: 'A tarefa-alvo específica deve ser vinculada após a criação da meta, usando uma tarefa desta meta.',
      });
      return;
    }

    const normalized = normalizeGoalTypeConfig({
      goalType: d.goalType ?? null,
      direction: d.direction,
      progressSource: hasField('progressSource') ? d.progressSource : undefined,
      targetValue: d.targetValue,
      targetPercent: d.targetPercent ?? null,
      targetTaskCount: d.targetTaskCount ?? null,
      targetActionId: d.targetActionId ?? null,
      allowMetricTargetPercent:
        hasField('progressSource') && d.progressSource === 'metric' && d.indicatorId != null,
    });

    if (
      normalized.goalType === 'target_range' &&
      d.rangeMin != null &&
      d.rangeMax != null &&
      d.rangeMin > d.rangeMax
    ) {
      res.status(400).json({ error: 'Na faixa ideal, o valor mínimo não pode ser maior que o valor máximo.' });
      return;
    }

    if (
      normalized.goalType === 'target_percent' &&
      d.targetPercent == null &&
      hasField('targetValue') &&
      d.targetValue !== undefined &&
      (d.targetValue < 1 || d.targetValue > 100)
    ) {
      res.status(400).json({ error: 'A porcentagem alvo deve estar entre 1% e 100%.' });
      return;
    }

    if (
      normalized.progressSource !== 'activities' &&
      d.targetValue === undefined &&
      normalized.goalType !== 'target_percent'
    ) {
      res.status(400).json({ error: 'Informe o valor alvo da meta.' });
      return;
    }

    if (
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        d.objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        d.indicatorId,
        companyId,
        'Indicador não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'company_responsibles',
        d.responsibleId,
        companyId,
        'Responsável não encontrado para esta empresa.'
      ))
    ) {
      return;
    }

    const initialCurrent =
      normalized.progressSource === 'activities'
        ? (d.currentValue ?? 0)
        : hasField('currentValue') && d.currentValue === null
          ? null
          : (d.currentValue ?? d.initialValue);

    const prog =
      normalized.progressSource === 'activities'
        ? { status: 'no_prazo' as const }
        : calculateGoalProgress({
            initialValue: d.initialValue,
            currentValue: initialCurrent,
            targetValue: normalized.targetValue,
            rangeMin: d.rangeMin,
            rangeMax: d.rangeMax,
            direction: normalized.direction,
          });

    const r = await dataAdapter.execute(
      `INSERT INTO goals (
        company_id, name, objective_id, indicator_id, initial_value, current_value,
        target_value, range_min, range_max, tolerance_percent, start_date, due_date,
        monthly_targets_json, tracking_mode, owner_name, responsible_id, priority, direction, status,
        progress_source, goal_type, target_percent, target_task_count, target_action_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        d.name.trim(),
        d.objectiveId,
        d.indicatorId,
        d.initialValue,
        initialCurrent,
        normalized.targetValue,
        d.rangeMin,
        d.rangeMax,
        d.tolerancePercent,
        d.startDate || new Date().toISOString().slice(0, 10),
        d.dueDate || `${new Date().getFullYear()}-12-31`,
        JSON.stringify(d.monthlyTargets),
        d.trackingMode,
        d.ownerName.trim(),
        d.responsibleId,
        d.priority,
        normalized.direction,
        prog.status,
        normalized.progressSource,
        normalized.goalType,
        normalized.targetPercent,
        normalized.targetTaskCount,
        normalized.targetActionId,
        d.notes.trim(),
      ]
    );
    const newGoalId = Number(r.lastInsertRowid);
    if (
      d.indicatorId &&
      normalized.progressSource !== 'activities' &&
      normalized.goalType !== 'target_percent' &&
      normalized.goalType !== 'task_indicator'
    ) {
      await dataAdapter.execute(
        `UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`,
        [normalized.targetValue, d.indicatorId, companyId]
      );
      await recomputeGoalSummary(newGoalId, companyId);
    } else if (d.indicatorId && normalized.progressSource !== 'activities') {
      await recomputeGoalSummary(newGoalId, companyId);
    }
    await recomputeOkrCascadeForCompany(companyId);
    await logAudit(req.user!.id, companyId, 'CREATE', 'goal', `Meta criada: ${d.name}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM goals WHERE id = ?`,
      [newGoalId]
    ))!;
    res.status(201).json(mapGoalRow(row));
  })
);

apiRouter.put(
  '/companies/:companyId/goals/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de meta inválido.' });
      return;
    }
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM goals WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    if (!current) {
      res.status(404).json({ error: 'Meta não encontrada.' });
      return;
    }

    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);

    const parsed = goalSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;

    const nextName =
      hasField('name') && d.name !== undefined ? d.name.trim() : String(current.name);
    const prevObjectiveId =
      current.objective_id != null ? Number(current.objective_id) : null;
    const nextObjectiveId =
      hasField('objectiveId') && d.objectiveId !== undefined ? d.objectiveId : prevObjectiveId;
    const prevIndicatorId =
      current.indicator_id != null ? Number(current.indicator_id) : null;
    const nextIndicatorId =
      hasField('indicatorId') && d.indicatorId !== undefined ? d.indicatorId : prevIndicatorId;
    const nextInit =
      hasField('initialValue') && d.initialValue !== undefined
        ? d.initialValue
        : Number(current.initial_value ?? 0);
    const prevCurrent =
      current.current_value === null || current.current_value === undefined
        ? null
        : Number(current.current_value);
    const nextCurrent =
      hasField('currentValue') && d.currentValue !== undefined ? d.currentValue : prevCurrent;
    const hasExplicitTargetValue = hasField('targetValue') && d.targetValue !== undefined;
    const rawTarget = hasExplicitTargetValue
      ? d.targetValue!
      : Number(current.target_value ?? 0);
    const nextMin =
      hasField('rangeMin') && d.rangeMin !== undefined
        ? d.rangeMin
        : (current.range_min != null ? Number(current.range_min) : null);
    const nextMax =
      hasField('rangeMax') && d.rangeMax !== undefined
        ? d.rangeMax
        : (current.range_max != null ? Number(current.range_max) : null);
    const nextTolerance =
      hasField('tolerancePercent') && d.tolerancePercent !== undefined
        ? d.tolerancePercent
        : Number(current.tolerance_percent ?? 10);
    const nextStartDate =
      hasField('startDate') && d.startDate !== undefined
        ? d.startDate
        : String(current.start_date || '');
    const nextDueDate =
      hasField('dueDate') && d.dueDate !== undefined
        ? d.dueDate
        : String(current.due_date || '');
    const nextMonthlyTargetsJson =
      hasField('monthlyTargets') && d.monthlyTargets !== undefined
        ? JSON.stringify(d.monthlyTargets)
        : String(current.monthly_targets_json || '{}');
    const nextTrackingMode =
      hasField('trackingMode') && d.trackingMode !== undefined
        ? d.trackingMode
        : String(current.tracking_mode || 'snapshot');
    const nextOwnerName =
      hasField('ownerName') && d.ownerName !== undefined
        ? d.ownerName.trim()
        : String(current.owner_name || '');
    const prevResponsibleId =
      current.responsible_id != null ? Number(current.responsible_id) : null;
    const nextResponsibleId =
      hasField('responsibleId') && d.responsibleId !== undefined
        ? d.responsibleId
        : prevResponsibleId;
    const nextPriority =
      hasField('priority') && d.priority !== undefined
        ? d.priority
        : String(current.priority || 'alta');
    const rawDir = (
      hasField('direction') && d.direction !== undefined
        ? d.direction
        : String(current.direction || 'higher_better')
    ) as 'higher_better' | 'lower_better' | 'target_range';
    const prevProgressSource = String(current.progress_source || 'metric');
    const rawProgressSource = (
      hasField('progressSource') && d.progressSource !== undefined
        ? d.progressSource
        : prevProgressSource
    ) as 'metric' | 'activities';
    const rawGoalType: Goal['goalType'] =
      hasField('goalType') && d.goalType !== undefined
        ? d.goalType
        : ((current.goal_type as Goal['goalType']) ?? null);
    const rawTargetPercent =
      hasField('targetPercent') && d.targetPercent !== undefined
        ? d.targetPercent
        : hasField('targetValue') && d.targetValue !== undefined && rawGoalType === 'target_percent'
          ? d.targetValue > 0
            ? Math.min(100, d.targetValue)
            : null
          : current.target_percent != null
            ? Number(current.target_percent)
            : null;
    const prevTargetTaskCount =
      current.target_task_count != null ? Number(current.target_task_count) : null;
    const prevTargetActionId =
      current.target_action_id != null ? Number(current.target_action_id) : null;
    const hasTaskCountField = hasField('targetTaskCount') && d.targetTaskCount !== undefined;
    const hasActionIdField = hasField('targetActionId') && d.targetActionId !== undefined;

    let rawTargetTaskCount = hasTaskCountField ? d.targetTaskCount! : prevTargetTaskCount;
    let rawTargetActionId = hasActionIdField ? d.targetActionId! : prevTargetActionId;

    if (hasActionIdField && d.targetActionId != null) {
      rawTargetTaskCount = null;
    } else if (hasTaskCountField && d.targetTaskCount != null) {
      rawTargetActionId = null;
    }
    const nextNotes =
      hasField('notes') && d.notes !== undefined ? d.notes.trim() : String(current.notes || '');

    if (
      (hasField('objectiveId') &&
        nextObjectiveId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'strategic_objectives',
          nextObjectiveId,
          companyId,
          'Objetivo estratégico não encontrado para esta empresa.',
          nextObjectiveId !== prevObjectiveId
        ))) ||
      (hasField('indicatorId') &&
        nextIndicatorId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'indicators',
          nextIndicatorId,
          companyId,
          'Indicador não encontrado para esta empresa.',
          nextIndicatorId !== prevIndicatorId
        ))) ||
      (hasField('responsibleId') &&
        nextResponsibleId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'company_responsibles',
          nextResponsibleId,
          companyId,
          'Responsável não encontrado para esta empresa.',
          nextResponsibleId !== prevResponsibleId
        )))
    ) {
      return;
    }

    if (hasField('targetActionId') && d.targetActionId != null) {
      const targetActRow = await dataAdapter.queryOne<{
        id: number;
        goal_id: number | null;
        archived_at: string | null;
      }>(`SELECT id, goal_id, archived_at FROM action_plans WHERE id = ? AND company_id = ?`, [
        d.targetActionId,
        companyId,
      ]);
      if (
        !targetActRow ||
        (d.targetActionId !== prevTargetActionId && targetActRow.archived_at != null)
      ) {
        res.status(400).json({ error: 'Plano de ação alvo não encontrado para esta empresa.' });
        return;
      }
      if (Number(targetActRow.goal_id) !== id) {
        res.status(400).json({
          error: 'A tarefa-alvo selecionada deve estar vinculada a esta mesma meta.',
        });
        return;
      }
    }

    const allowMetricTargetPercent =
      rawProgressSource === 'metric' &&
      nextIndicatorId != null &&
      (!hasField('goalType') ||
        d.goalType === current.goal_type ||
        (hasField('progressSource') && d.progressSource === 'metric'));

    const resetTaskIndicatorTarget =
      rawGoalType === 'task_indicator' &&
      !hasExplicitTargetValue &&
      (current.goal_type !== 'task_indicator' || hasTaskCountField || hasActionIdField);

    const normalized = normalizeGoalTypeConfig({
      goalType: rawGoalType,
      direction: rawDir,
      progressSource: rawProgressSource,
      targetValue: resetTaskIndicatorTarget ? undefined : rawTarget,
      targetPercent: rawTargetPercent,
      targetTaskCount: rawTargetTaskCount,
      targetActionId: rawTargetActionId,
      allowMetricTargetPercent,
    });

    if (
      (normalized.goalType === 'target_range' || normalized.direction === 'target_range') &&
      nextMin != null &&
      nextMax != null &&
      nextMin > nextMax
    ) {
      res.status(400).json({ error: 'Na faixa ideal, o valor mínimo não pode ser maior que o valor máximo.' });
      return;
    }

    if (
      normalized.goalType === 'target_percent' &&
      (!hasField('targetPercent') || d.targetPercent == null) &&
      hasField('targetValue') &&
      d.targetValue !== undefined &&
      (d.targetValue < 1 || d.targetValue > 100)
    ) {
      res.status(400).json({ error: 'A porcentagem alvo deve estar entre 1% e 100%.' });
      return;
    }

    const switchedActivitiesToMetric =
      prevProgressSource === 'activities' && normalized.progressSource === 'metric';
    const swappedIndicator = nextIndicatorId !== prevIndicatorId;
    const hasExplicitCurrent = hasField('currentValue') && d.currentValue !== undefined;
    const effectiveNextCurrent = hasExplicitCurrent
      ? d.currentValue!
      : switchedActivitiesToMetric || swappedIndicator
        ? null
        : nextCurrent;

    if (
      normalized.targetValue !== Number(current.target_value) ||
      effectiveNextCurrent !== prevCurrent
    ) {
      await dataAdapter.execute(
        `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          companyId,
          Number(current.target_value),
          normalized.targetValue,
          prevCurrent,
          effectiveNextCurrent ?? null,
          (hasField('changeReason') && d.changeReason) || 'Atualização de acompanhamento da meta',
        ]
      );
    }

    const nextStatus =
      normalized.progressSource === 'activities'
        ? String(current.status || 'no_prazo')
        : calculateGoalProgress({
            initialValue: nextInit,
            currentValue: effectiveNextCurrent === null ? null : Number(effectiveNextCurrent),
            targetValue: normalized.targetValue,
            rangeMin: nextMin === null ? null : Number(nextMin),
            rangeMax: nextMax === null ? null : Number(nextMax),
            direction: normalized.direction,
          }).status;

    await dataAdapter.execute(
      `UPDATE goals SET
        name = ?, objective_id = ?, indicator_id = ?, initial_value = ?, current_value = ?,
        target_value = ?, range_min = ?, range_max = ?, tolerance_percent = ?, start_date = ?,
        due_date = ?, monthly_targets_json = ?, tracking_mode = ?, owner_name = ?, responsible_id = ?, priority = ?, direction = ?,
        status = ?, progress_source = ?, goal_type = ?, target_percent = ?, target_task_count = ?, target_action_id = ?,
        notes = ?, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`,
      [
        nextName,
        nextObjectiveId,
        nextIndicatorId,
        nextInit,
        effectiveNextCurrent,
        normalized.targetValue,
        nextMin,
        nextMax,
        nextTolerance,
        nextStartDate,
        nextDueDate,
        nextMonthlyTargetsJson,
        nextTrackingMode,
        nextOwnerName,
        nextResponsibleId,
        nextPriority,
        normalized.direction,
        nextStatus,
        normalized.progressSource,
        normalized.goalType,
        normalized.targetPercent,
        normalized.targetTaskCount,
        normalized.targetActionId,
        nextNotes,
        id,
        companyId,
      ]
    );

    if (nextObjectiveId !== prevObjectiveId) {
      await dataAdapter.execute(
        `UPDATE action_plans
         SET objective_id = ?, updated_at = datetime('now')
         WHERE goal_id = ? AND company_id = ? AND archived_at IS NULL`,
        [nextObjectiveId, id, companyId]
      );
    }

    if (
      nextIndicatorId &&
      normalized.progressSource !== 'activities' &&
      normalized.goalType !== 'target_percent' &&
      normalized.goalType !== 'task_indicator'
    ) {
      await dataAdapter.execute(
        `UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`,
        [normalized.targetValue, Number(nextIndicatorId), companyId]
      );
    }

    const shouldRecomputeMetricSummary =
      normalized.progressSource !== 'activities' &&
      (nextIndicatorId !== prevIndicatorId ||
        nextTrackingMode !== String(current.tracking_mode || 'snapshot') ||
        normalized.targetValue !== Number(current.target_value) ||
        nextInit !== Number(current.initial_value) ||
        normalized.direction !== String(current.direction || 'higher_better') ||
        normalized.goalType !== ((current.goal_type as string | null) ?? null) ||
        nextMin !== (current.range_min != null ? Number(current.range_min) : null) ||
        nextMax !== (current.range_max != null ? Number(current.range_max) : null) ||
        nextStartDate !== String(current.start_date || '') ||
        nextDueDate !== String(current.due_date || '') ||
        normalized.progressSource !== prevProgressSource);

    const clearIfEmptyOnRecompute =
      (switchedActivitiesToMetric || swappedIndicator) &&
      (!hasExplicitCurrent || d.currentValue === null);

    if (shouldRecomputeMetricSummary) {
      await recomputeGoalSummary(id, companyId, dataAdapter, clearIfEmptyOnRecompute);
    }
    await recomputeOkrCascadeForCompany(companyId);

    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM goals WHERE id = ?`,
      [id]
    ))!;
    res.json(mapGoalRow(updated));
  })
);

apiRouter.put(
  '/companies/:companyId/goals/:id/progress',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const goalId = Number(req.params.id);
    if (!Number.isInteger(goalId) || goalId <= 0) {
      res.status(400).json({ error: 'ID de meta inválido.' });
      return;
    }

    const goalRow = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM goals WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [goalId, companyId]
    );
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
      await dataAdapter.transaction(async (tx) => {
        const prevProgress = await tx.queryOne<{ value: number | null; notes: string }>(
          `SELECT value, notes FROM goal_monthly_progress WHERE goal_id = ? AND company_id = ? AND year = ? AND month = ?`,
          [goalId, companyId, year, month]
        );

        await tx.execute(
          `INSERT INTO goal_monthly_progress (goal_id, company_id, year, month, value, notes, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(goal_id, year, month)
           DO UPDATE SET value = excluded.value, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = datetime('now')`,
          [goalId, companyId, year, month, value, cleanNotes, req.user!.name]
        );

        const prevVal = prevProgress ? prevProgress.value : null;
        if (prevVal !== value || (prevProgress?.notes || '') !== cleanNotes) {
          const reasonPrefix = `[${monthLabel}]`;
          const reasonBody = cleanNotes
            ? `${reasonPrefix} ${cleanNotes}`
            : value === null
              ? `${reasonPrefix} Andamento mensal limpo`
              : `${reasonPrefix} Andamento mensal registrado`;
          await tx.execute(
            `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              goalId,
              companyId,
              Number(goalRow.target_value),
              Number(goalRow.target_value),
              prevVal,
              value,
              reasonBody,
            ]
          );
        }

        await recomputeGoalSummary(goalId, companyId, tx, true);
      });

      await logAudit(
        req.user!.id,
        companyId,
        'UPDATE',
        'goal_progress',
        `Andamento mensal (${monthLabel}) atualizado na meta: ${String(goalRow.name)}`
      );
      await recomputeOkrCascadeForCompany(companyId);

      const [updatedGoal, progressRows, history] = await Promise.all([
        dataAdapter.queryOne<Record<string, unknown>>(
          `SELECT * FROM goals WHERE id = ? AND company_id = ?`,
          [goalId, companyId]
        ),
        dataAdapter.queryAll<Record<string, unknown>>(
          `SELECT * FROM goal_monthly_progress WHERE company_id = ? ORDER BY year ASC, month ASC`,
          [companyId]
        ),
        dataAdapter.queryAll(
          `SELECT id, goal_id as "goalId", company_id as "companyId", previous_target as "previousTarget", new_target as "newTarget", previous_current as "previousCurrent", new_current as "newCurrent", reason, created_at as "createdAt" FROM goal_history WHERE company_id = ? ORDER BY id DESC`,
          [companyId]
        ),
      ]);

      res.json({
        goal: mapGoalRow(updatedGoal!),
        progress: progressRows.map(mapGoalProgressRow),
        history,
      });
    } catch (err) {
      console.error('[PUT /goals/:id/progress] failed:', err);
      res.status(500).json({ error: 'Não foi possível salvar o andamento mensal da meta.' });
    }
  })
);

apiRouter.delete(
  '/companies/:companyId/goals/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const goalId = parsePositiveIntParam(req.params.id, res, 'meta');
    if (!goalId) return;

    await dataAdapter.transaction(async (tx) => {
      const goalRow = await tx.queryOne<{ id: number; objective_id: number | null }>(
        `SELECT id, objective_id FROM goals WHERE id = ? AND company_id = ?`,
        [goalId, companyId]
      );
      if (!goalRow) return;

      await tx.execute(
        `UPDATE goals SET archived_at = datetime('now'), target_action_id = NULL WHERE id = ? AND company_id = ?`,
        [goalId, companyId]
      );

      if (goalRow.objective_id != null) {
        await tx.execute(
          `UPDATE action_plans
           SET goal_id = NULL,
               objective_id = CASE WHEN objective_id = ? THEN NULL ELSE objective_id END,
               updated_at = datetime('now')
           WHERE goal_id = ? AND company_id = ? AND archived_at IS NULL`,
          [Number(goalRow.objective_id), goalId, companyId]
        );
      } else {
        await tx.execute(
          `UPDATE action_plans
           SET goal_id = NULL,
               updated_at = datetime('now')
           WHERE goal_id = ? AND company_id = ? AND archived_at IS NULL`,
          [goalId, companyId]
        );
      }
    });

    await recomputeOkrCascadeForCompany(companyId);
    res.json({ ok: true });
  })
);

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
    responsibleId: r.responsible_id != null ? Number(r.responsible_id) : null,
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

apiRouter.get(
  '/companies/:companyId/action-plans',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const year = req.query.year ? Number(req.query.year) : undefined;
    const month = req.query.month ? Number(req.query.month) : undefined;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM action_plans WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`,
      [companyId]
    );

    const indicatorIds = rows
      .map((r) => (r.indicator_id ? Number(r.indicator_id) : 0))
      .filter((id) => id > 0);
    const currentLookup = await resolveIndicatorCurrentValues(
      companyId,
      indicatorIds,
      year && Number.isInteger(year) ? year : undefined,
      month && Number.isInteger(month) ? month : undefined
    );

    const enriched = await Promise.all(
      rows.map(async (r) => {
        const indId = r.indicator_id ? Number(r.indicator_id) : null;
        if (
          indId &&
          (r.baseline_indicator_value === null || r.baseline_indicator_value === undefined)
        ) {
          const snap = await snapshotIndicatorBaseline(companyId, indId, String(r.start_date || ''));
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
      })
    );

    res.json(enriched);
  })
);

const actionSchema = z.object({
  title: z.string().trim().min(2, 'Informe o título do plano de ação.'),
  what: z.string().optional().default(''),
  why: z.string().optional().default(''),
  whereText: z.string().optional().default(''),
  whenDate: z.string().optional().default(''),
  who: z.string().optional().default(''),
  responsibleId: z.number().int().positive().nullable().optional().default(null),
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

apiRouter.post(
  '/companies/:companyId/action-plans',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    if (
      !(await assertCompanyReferenceExists(
        res,
        'strategic_objectives',
        d.objectiveId,
        companyId,
        'Objetivo estratégico não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'goals',
        d.goalId,
        companyId,
        'Meta não encontrada para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'indicators',
        d.indicatorId,
        companyId,
        'Indicador não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'diagnostics',
        d.diagnosticId,
        companyId,
        'Diagnóstico não encontrado para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'meetings',
        d.meetingId,
        companyId,
        'Reunião não encontrada para esta empresa.'
      )) ||
      !(await assertCompanyReferenceExists(
        res,
        'company_responsibles',
        d.responsibleId,
        companyId,
        'Responsável não encontrado para esta empresa.'
      ))
    ) {
      return;
    }
    const effectiveStartDate = d.startDate || new Date().toISOString().slice(0, 10);

    let baselineVal: number | null =
      d.baselineIndicatorValue !== undefined ? d.baselineIndicatorValue : null;
    let baselineLabel = d.baselinePeriodLabel ?? '';
    if (d.indicatorId && baselineVal === null) {
      const snap = await snapshotIndicatorBaseline(companyId, d.indicatorId, effectiveStartDate);
      baselineVal = snap.value;
      if (!baselineLabel) baselineLabel = snap.periodLabel;
    }

    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasObjectiveField = Object.prototype.hasOwnProperty.call(rawBody, 'objectiveId');

    let effectiveObjectiveId: number | null = d.objectiveId ?? null;
    if (d.goalId != null) {
      const goalObjId = await resolveGoalObjectiveId(companyId, d.goalId);
      if (hasObjectiveField && d.objectiveId !== undefined) {
        if (d.objectiveId != null && goalObjId !== d.objectiveId) {
          res.status(400).json({
            error: 'O objetivo estratégico informado diverge do objetivo vinculado à Meta selecionada.',
          });
          return;
        }
        if (d.objectiveId === null && goalObjId !== null) {
          res.status(400).json({
            error: 'Não é possível desvincular o objetivo enquanto a tarefa estiver vinculada a uma Meta pertencente a um objetivo.',
          });
          return;
        }
        effectiveObjectiveId = goalObjId;
      } else {
        effectiveObjectiveId = goalObjId;
      }
    }

    const r = await dataAdapter.execute(
      `INSERT INTO action_plans (
        company_id, title, what, why, where_text, when_date, who, responsible_id, how, how_much,
        objective_id, indicator_id, baseline_indicator_value, baseline_period_label,
        goal_id, diagnostic_id, meeting_id,
        priority, start_date, due_date, completion_percent, checklist_json,
        attachments_json, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        d.title.trim(),
        d.what || d.title.trim(),
        d.why,
        d.whereText,
        d.whenDate || d.dueDate,
        d.who,
        d.responsibleId,
        d.how,
        d.howMuch,
        effectiveObjectiveId,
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
        d.status,
      ]
    );
    await recomputeOkrCascadeForCompany(companyId);
    await logAudit(req.user!.id, companyId, 'CREATE', 'action_plan', `Plano de ação criado: ${d.title}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM action_plans WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    const currentLookup = d.indicatorId
      ? await resolveIndicatorCurrentValues(companyId, [d.indicatorId])
      : undefined;
    res.status(201).json(mapActionRow(row, currentLookup));
  })
);

apiRouter.put(
  '/companies/:companyId/action-plans/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'plano de ação');
    if (!id) return;
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM action_plans WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    if (!current) {
      res.status(404).json({ error: 'Plano de ação não encontrado.' });
      return;
    }
    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);

    const parsed = actionSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const prevObjectiveId =
      current.objective_id != null ? Number(current.objective_id) : null;
    const prevGoalId = current.goal_id != null ? Number(current.goal_id) : null;
    const prevIndicatorId = current.indicator_id != null ? Number(current.indicator_id) : null;
    const prevDiagnosticId =
      current.diagnostic_id != null ? Number(current.diagnostic_id) : null;
    const prevMeetingId = current.meeting_id != null ? Number(current.meeting_id) : null;
    const prevResponsibleId =
      current.responsible_id != null ? Number(current.responsible_id) : null;

    if (
      (hasField('objectiveId') &&
        d.objectiveId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'strategic_objectives',
          d.objectiveId,
          companyId,
          'Objetivo estratégico não encontrado para esta empresa.',
          d.objectiveId !== prevObjectiveId
        ))) ||
      (hasField('goalId') &&
        d.goalId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'goals',
          d.goalId,
          companyId,
          'Meta não encontrada para esta empresa.',
          d.goalId !== prevGoalId
        ))) ||
      (hasField('indicatorId') &&
        d.indicatorId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'indicators',
          d.indicatorId,
          companyId,
          'Indicador não encontrado para esta empresa.',
          d.indicatorId !== prevIndicatorId
        ))) ||
      (hasField('diagnosticId') &&
        d.diagnosticId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'diagnostics',
          d.diagnosticId,
          companyId,
          'Diagnóstico não encontrado para esta empresa.',
          d.diagnosticId !== prevDiagnosticId
        ))) ||
      (hasField('meetingId') &&
        d.meetingId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'meetings',
          d.meetingId,
          companyId,
          'Reunião não encontrada para esta empresa.',
          d.meetingId !== prevMeetingId
        ))) ||
      (hasField('responsibleId') &&
        d.responsibleId != null &&
        !(await assertCompanyReferenceExists(
          res,
          'company_responsibles',
          d.responsibleId,
          companyId,
          'Responsável não encontrado para esta empresa.',
          d.responsibleId !== prevResponsibleId
        )))
    ) {
      return;
    }
    const nextStatus =
      hasField('status') && d.status !== undefined ? d.status : String(current.status);
    const hasExplicitCompletion =
      hasField('completionPercent') && d.completionPercent !== undefined;
    let nextCompletion = hasExplicitCompletion
      ? d.completionPercent!
      : Number(current.completion_percent ?? 0);

    if (nextStatus === 'done' && !hasExplicitCompletion) {
      nextCompletion = 100;
    } else if (String(current.status) === 'done' && nextStatus !== 'done' && !hasExplicitCompletion) {
      const effectiveChecklist =
        hasField('checklist') && d.checklist
          ? d.checklist
          : safeJson<{ done?: boolean }[]>(current.checklist_json, []);
      if (effectiveChecklist.length > 0) {
        const doneItems = effectiveChecklist.filter((i) => Boolean(i.done)).length;
        const pct = Math.round((doneItems / effectiveChecklist.length) * 100);
        nextCompletion = pct >= 100 ? (nextStatus === 'in_progress' ? 50 : 0) : pct;
      } else {
        nextCompletion = 0;
      }
    }

    const nextIndicatorId =
      hasField('indicatorId') && d.indicatorId !== undefined
        ? d.indicatorId
        : (current.indicator_id as number | null);
    const nextStartDate =
      hasField('startDate') && d.startDate !== undefined
        ? String(d.startDate)
        : String(current.start_date ?? '');

    let nextBaselineValue: number | null =
      hasField('baselineIndicatorValue') && d.baselineIndicatorValue !== undefined
        ? d.baselineIndicatorValue
        : current.baseline_indicator_value !== null && current.baseline_indicator_value !== undefined
          ? Number(current.baseline_indicator_value)
          : null;
    let nextBaselineLabel =
      hasField('baselinePeriodLabel') && d.baselinePeriodLabel !== undefined
        ? d.baselinePeriodLabel
        : String(current.baseline_period_label ?? '');

    if (!nextIndicatorId) {
      nextBaselineValue = null;
      nextBaselineLabel = '';
    } else if (
      (nextIndicatorId !== prevIndicatorId && !hasField('baselineIndicatorValue')) ||
      (nextBaselineValue === null && !hasField('baselineIndicatorValue'))
    ) {
      const snap = await snapshotIndicatorBaseline(companyId, Number(nextIndicatorId), nextStartDate);
      nextBaselineValue = snap.value;
      nextBaselineLabel = snap.periodLabel;
    }

    const nextGoalId =
      hasField('goalId') && d.goalId !== undefined ? d.goalId : prevGoalId;
    let nextObjectiveId =
      hasField('objectiveId') && d.objectiveId !== undefined
        ? d.objectiveId
        : prevObjectiveId;

    if (nextGoalId != null) {
      const goalObjId = await resolveGoalObjectiveId(companyId, nextGoalId);
      if (hasField('objectiveId') && d.objectiveId !== undefined) {
        if (d.objectiveId !== goalObjId) {
          res.status(400).json({
            error:
              d.objectiveId == null
                ? 'Não é possível desvincular o objetivo enquanto a tarefa estiver vinculada a uma Meta pertencente a um objetivo.'
                : 'O objetivo estratégico informado diverge do objetivo vinculado à Meta selecionada.',
          });
          return;
        }
        nextObjectiveId = goalObjId;
      } else if (hasField('goalId')) {
        nextObjectiveId = goalObjId;
      }
    } else if (hasField('goalId') && !hasField('objectiveId') && prevGoalId != null) {
      const prevGoalObjId = await resolveGoalObjectiveId(companyId, prevGoalId);
      if (prevGoalObjId != null && nextObjectiveId === prevGoalObjId) {
        nextObjectiveId = null;
      }
    }

    await dataAdapter.execute(
      `UPDATE action_plans SET
        title = ?, what = ?, why = ?, where_text = ?, when_date = ?, who = ?, responsible_id = ?, how = ?, how_much = ?,
        objective_id = ?, indicator_id = ?, baseline_indicator_value = ?, baseline_period_label = ?,
        goal_id = ?, diagnostic_id = ?, meeting_id = ?,
        priority = ?, start_date = ?, due_date = ?, completion_percent = ?,
        checklist_json = ?, attachments_json = ?, notes = ?, status = ?, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`,
      [
        hasField('title') && d.title !== undefined ? d.title : (current.title as string),
        hasField('what') && d.what !== undefined ? d.what : (current.what as string),
        hasField('why') && d.why !== undefined ? d.why : (current.why as string),
        hasField('whereText') && d.whereText !== undefined ? d.whereText : (current.where_text as string),
        hasField('whenDate') && d.whenDate !== undefined ? d.whenDate : (current.when_date as string),
        hasField('who') && d.who !== undefined ? d.who : (current.who as string),
        hasField('responsibleId') && d.responsibleId !== undefined ? d.responsibleId : (current.responsible_id as number | null),
        hasField('how') && d.how !== undefined ? d.how : (current.how as string),
        hasField('howMuch') && d.howMuch !== undefined ? d.howMuch : Number(current.how_much),
        nextObjectiveId,
        hasField('indicatorId') ? nextIndicatorId : (current.indicator_id as number | null),
        nextBaselineValue,
        nextBaselineLabel,
        nextGoalId,
        hasField('diagnosticId') && d.diagnosticId !== undefined ? d.diagnosticId : (current.diagnostic_id as number | null),
        hasField('meetingId') && d.meetingId !== undefined ? d.meetingId : (current.meeting_id as number | null),
        hasField('priority') && d.priority !== undefined ? d.priority : (current.priority as string),
        hasField('startDate') ? nextStartDate : (current.start_date as string),
        hasField('dueDate') && d.dueDate !== undefined ? d.dueDate : (current.due_date as string),
        nextCompletion,
        hasField('checklist') && d.checklist ? JSON.stringify(d.checklist) : (current.checklist_json as string),
        hasField('attachments') && d.attachments ? JSON.stringify(d.attachments) : (current.attachments_json as string),
        hasField('notes') && d.notes !== undefined ? d.notes : (current.notes as string),
        nextStatus,
        id,
        companyId,
      ]
    );
    if (prevGoalId != null && prevGoalId !== nextGoalId) {
      await dataAdapter.execute(
        `UPDATE goals SET target_action_id = NULL WHERE company_id = ? AND id = ? AND target_action_id = ?`,
        [companyId, prevGoalId, id]
      );
      const prevGoalRow = await dataAdapter.queryOne<{
        goal_type: string | null;
        progress_source: string | null;
      }>(`SELECT goal_type, progress_source FROM goals WHERE id = ? AND company_id = ?`, [
        prevGoalId,
        companyId,
      ]);
      if (prevGoalRow?.goal_type === 'target_percent' && prevGoalRow?.progress_source === 'metric') {
        await recomputeGoalSummary(prevGoalId, companyId, dataAdapter, true);
      }
    }
    await recomputeOkrCascadeForCompany(companyId);

    if (hasField('status') && d.status !== undefined && nextStatus !== String(current.status)) {
      await logAudit(
        req.user!.id,
        companyId,
        'MOVE',
        'action_plan',
        `Ação "${d.title ?? current.title}" movida para ${nextStatus}.`
      );
    }
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM action_plans WHERE id = ?`,
      [id]
    ))!;
    const currentLookup = nextIndicatorId
      ? await resolveIndicatorCurrentValues(companyId, [Number(nextIndicatorId)])
      : undefined;
    res.json(mapActionRow(updated, currentLookup));
  })
);

apiRouter.delete(
  '/companies/:companyId/action-plans/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const actionId = parsePositiveIntParam(req.params.id, res, 'plano de ação');
    if (!actionId) return;
    const existingAction = await dataAdapter.queryOne<{ goal_id: number | null }>(
      `SELECT goal_id FROM action_plans WHERE id = ? AND company_id = ?`,
      [actionId, companyId]
    );
    await dataAdapter.execute(
      `UPDATE action_plans SET archived_at = datetime('now') WHERE id = ? AND company_id = ?`,
      [actionId, companyId]
    );
    await dataAdapter.execute(
      `UPDATE goals SET target_action_id = NULL WHERE company_id = ? AND target_action_id = ?`,
      [companyId, actionId]
    );
    if (existingAction?.goal_id != null) {
      const prevGoalId = Number(existingAction.goal_id);
      const prevGoalRow = await dataAdapter.queryOne<{
        goal_type: string | null;
        progress_source: string | null;
      }>(`SELECT goal_type, progress_source FROM goals WHERE id = ? AND company_id = ?`, [
        prevGoalId,
        companyId,
      ]);
      if (prevGoalRow?.goal_type === 'target_percent' && prevGoalRow?.progress_source === 'metric') {
        await recomputeGoalSummary(prevGoalId, companyId, dataAdapter, true);
      }
    }
    await recomputeOkrCascadeForCompany(companyId);
    res.json({ ok: true });
  })
);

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

apiRouter.get(
  '/companies/:companyId/meetings',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM meetings WHERE company_id = ? ORDER BY meeting_date DESC, id DESC`,
      [companyId]
    );
    res.json(rows.map(mapMeetingRow));
  })
);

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

apiRouter.post(
  '/companies/:companyId/meetings',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = meetingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const r = await dataAdapter.execute(
      `INSERT INTO meetings (
        company_id, meeting_date, title, participants, agenda, results_analyzed,
        positives, problems_identified, decisions, pending_items, recommendations,
        next_steps, next_meeting_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        d.nextMeetingDate,
      ]
    );
    await logAudit(req.user!.id, companyId, 'CREATE', 'meeting', `Acompanhamento registrado: ${d.title}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM meetings WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapMeetingRow(row));
  })
);

apiRouter.put(
  '/companies/:companyId/meetings/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'reunião');
    if (!id) return;
    const current = await dataAdapter.queryOne<DbRow>(
      `SELECT * FROM meetings WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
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
    await dataAdapter.execute(
      `UPDATE meetings SET
        meeting_date = ?, title = ?, participants = ?, agenda = ?, results_analyzed = ?,
        positives = ?, problems_identified = ?, decisions = ?, pending_items = ?,
        recommendations = ?, next_steps = ?, next_meeting_date = ?
       WHERE id = ? AND company_id = ?`,
      [
        d.meetingDate ?? (current.meeting_date as string),
        d.title ?? (current.title as string),
        d.participants ?? (current.participants as string),
        d.agenda ?? (current.agenda as string),
        d.resultsAnalyzed ?? (current.results_analyzed as string),
        d.positives ?? (current.positives as string),
        d.problemsIdentified ?? (current.problems_identified as string),
        d.decisions ?? (current.decisions as string),
        d.pendingItems ?? (current.pending_items as string),
        d.recommendations ?? (current.recommendations as string),
        d.nextSteps ?? (current.next_steps as string),
        d.nextMeetingDate ?? (current.next_meeting_date as string),
        id,
        companyId,
      ]
    );
    const updated = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM meetings WHERE id = ?`,
      [id]
    ))!;
    res.json(mapMeetingRow(updated));
  })
);

apiRouter.delete(
  '/companies/:companyId/meetings/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const id = parsePositiveIntParam(req.params.id, res, 'reunião');
    if (!id) return;
    await dataAdapter.execute(`DELETE FROM meetings WHERE id = ? AND company_id = ?`, [
      id,
      companyId,
    ]);
    res.json({ ok: true });
  })
);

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

apiRouter.get(
  '/companies/:companyId/reports',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM saved_reports WHERE company_id = ? ORDER BY id DESC`,
      [companyId]
    );
    res.json(rows.map(mapSavedReportRow));
  })
);

apiRouter.post(
  '/companies/:companyId/reports',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const parsed = savedReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados do relatório inválidos.' });
      return;
    }
    const d = parsed.data;
    if (
      !(await assertCompanyReferenceExists(
        res,
        'meetings',
        d.meetingId,
        companyId,
        'Reunião não encontrada para esta empresa.'
      ))
    ) {
      return;
    }
    for (const indId of d.selectedIndicatorIds) {
      if (
        !(await assertCompanyReferenceExists(
          res,
          'indicators',
          indId,
          companyId,
          'Indicador selecionado não encontrado para esta empresa.'
        ))
      ) {
        return;
      }
    }
    const r = await dataAdapter.execute(
      `INSERT INTO saved_reports (
        company_id, title, report_type, year, month, selected_indicator_ids_json,
        include_charts, include_objectives, include_goals, include_actions,
        include_diagnostics, observations, consultant_conclusion,
        meeting_id, meeting_blocks_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        JSON.stringify(d.meetingBlocks ?? {}),
      ]
    );
    await logAudit(req.user!.id, companyId, 'CREATE', 'report', `Relatório salvo: ${d.title}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM saved_reports WHERE id = ?`,
      [Number(r.lastInsertRowid)]
    ))!;
    res.status(201).json(mapSavedReportRow(row));
  })
);

// =============================
// REUSABLE TEMPLATES (STRUCTURE ONLY, NEVER CLIENT RESULTS)
// =============================
async function applyTemplateToCompany(
  templateId: number,
  ownerId: number,
  targetCompanyId: number
): Promise<number> {
  const tpl = await dataAdapter.queryOne<{ name: string; payload_json: string }>(
    `SELECT * FROM templates WHERE id = ? AND owner_id = ?`,
    [templateId, ownerId]
  );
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

  const [existingRows, maxSortRow] = await Promise.all([
    dataAdapter.queryAll<{ id: number; code: string; archived_at: string | null }>(
      `SELECT id, code, archived_at FROM indicators WHERE company_id = ?`,
      [targetCompanyId]
    ),
    dataAdapter.queryOne<{ m: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) as m FROM indicators WHERE company_id = ?`,
      [targetCompanyId]
    ),
  ]);
  const existingByCode = new Map(existingRows.map((x) => [x.code, x]));
  let maxSort = Number(maxSortRow?.m ?? 0);

  const insIndSql = `
    INSERT INTO indicators (
      company_id, code, name, description, category, department, perspective,
      unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
  `;
  const reactivateIndSql = `
    UPDATE indicators SET
      name = ?, description = ?, category = ?, department = ?, perspective = ?,
      unit = ?, type = ?, formula = ?, aggregation = ?, frequency = 'mensal',
      source = ?, direction = ?, decimals = ?, status = 'ativo', archived_at = NULL, sort_order = ?
    WHERE id = ? AND company_id = ?
  `;

  let appliedCount = 0;
  for (const ind of payload.indicators || []) {
    if (!ind.code) continue;
    const existing = existingByCode.get(ind.code);
    if (existing && existing.archived_at == null) continue;
    maxSort++;
    if (existing && existing.archived_at != null) {
      await dataAdapter.execute(reactivateIndSql, [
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
        maxSort,
        Number(existing.id),
        targetCompanyId,
      ]);
      existingByCode.set(ind.code, { id: Number(existing.id), code: ind.code, archived_at: null });
    } else {
      const insRes = await dataAdapter.execute(insIndSql, [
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
        maxSort,
      ]);
      existingByCode.set(ind.code, { id: Number(insRes.lastInsertRowid), code: ind.code, archived_at: null });
    }
    appliedCount++;
  }

  const insObjSql = `
    INSERT INTO strategic_objectives (
      company_id, name, description, perspective, department, justification, priority, status, initiatives_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'nao_iniciado', ?)
  `;
  for (const obj of payload.objectives || []) {
    await dataAdapter.execute(insObjSql, [
      targetCompanyId,
      obj.name,
      obj.description || '',
      obj.perspective || 'financeira',
      obj.department || 'Diretoria',
      obj.justification || '',
      obj.priority || 'alta',
      JSON.stringify(obj.initiatives || []),
    ]);
    appliedCount++;
  }

  await logAudit(
    ownerId,
    targetCompanyId,
    'APPLY_TEMPLATE',
    'template',
    `Template "${tpl.name}" aplicado (apenas estruturas, sem dados financeiros).`
  );
  return appliedCount;
}

apiRouter.get(
  '/templates',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM templates WHERE owner_id = ? ORDER BY is_system DESC, id DESC`,
      [req.user!.id]
    );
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
  })
);

apiRouter.post(
  '/templates/from-company/:companyId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || 'Personalizado').trim();
    const description = String(req.body?.description || '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Informe um nome para o template.' });
      return;
    }

    const [inds, objs] = await Promise.all([
      dataAdapter.queryAll(
        `SELECT code, name, description, category, department, perspective, unit, type, formula, aggregation, direction, decimals, source
         FROM indicators WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT name, description, perspective, department, justification, priority, initiatives_json
         FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
    ]);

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

    const r = await dataAdapter.execute(
      `INSERT INTO templates (owner_id, name, category, description, is_system, payload_json) VALUES (?, ?, ?, ?, 0, ?)`,
      [req.user!.id, name, category, description, JSON.stringify(payload)]
    );
    await logAudit(req.user!.id, companyId, 'CREATE', 'template', `Template reutilizável criado: ${name}`);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  })
);

apiRouter.post(
  '/templates/:templateId/apply/:companyId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;
    const templateId = parsePositiveIntParam(req.params.templateId, res, 'template');
    if (!templateId) return;
    const appliedCount = await applyTemplateToCompany(
      templateId,
      req.user!.id,
      companyId
    );
    res.json({ ok: true, appliedCount });
  })
);

apiRouter.delete(
  '/templates/:templateId',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const templateId = parsePositiveIntParam(req.params.templateId, res, 'template');
    if (!templateId) return;
    await dataAdapter.execute(
      `DELETE FROM templates WHERE id = ? AND owner_id = ? AND is_system = 0`,
      [templateId, req.user!.id]
    );
    res.json({ ok: true });
  })
);

// =============================
// GLOBAL SEARCH (SCOPED TO OWNER + ACTIVE COMPANY)
// =============================
apiRouter.get(
  '/search',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const q = String(req.query.q || '').trim();
    const companyId = req.query.companyId ? Number(req.query.companyId) : null;
    if (q.length < 2) {
      res.json({ companies: [], indicators: [], objectives: [], actions: [], diagnostics: [] });
      return;
    }
    const like = `%${q.toLowerCase()}%`;
    const companies = await dataAdapter.queryAll(
      `SELECT id, trade_name as name, segment, is_demo as "isDemo" FROM companies
       WHERE owner_id = ? AND archived_at IS NULL AND (LOWER(trade_name) LIKE ? OR LOWER(legal_name) LIKE ? OR LOWER(cnpj) LIKE ?)
       LIMIT 6`,
      [req.user!.id, like, like, like]
    );

    if (!companyId || !(await assertCompanyOwnership(companyId, req.user!.id))) {
      res.json({ companies, indicators: [], objectives: [], actions: [], diagnostics: [] });
      return;
    }

    const [indicators, objectives, actions, diagnostics] = await Promise.all([
      dataAdapter.queryAll(
        `SELECT id, name, category, code FROM indicators WHERE company_id = ? AND archived_at IS NULL AND (LOWER(name) LIKE ? OR LOWER(code) LIKE ? OR LOWER(category) LIKE ?) LIMIT 6`,
        [companyId, like, like, like]
      ),
      dataAdapter.queryAll(
        `SELECT id, name, perspective FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL AND (LOWER(name) LIKE ? OR LOWER(description) LIKE ?) LIMIT 6`,
        [companyId, like, like]
      ),
      dataAdapter.queryAll(
        `SELECT id, title as name, status, who FROM action_plans WHERE company_id = ? AND archived_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(what) LIKE ? OR LOWER(who) LIKE ?) LIMIT 6`,
        [companyId, like, like, like]
      ),
      dataAdapter.queryAll(
        `SELECT id, title as name, priority FROM diagnostics WHERE company_id = ? AND archived_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ?) LIMIT 6`,
        [companyId, like, like]
      ),
    ]);

    res.json({ companies, indicators, objectives, actions, diagnostics });
  })
);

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

async function buildSmartInitialInputFromCompany(
  companyId: number
): Promise<InitialAnalysisInput> {
  const company = await dataAdapter.queryOne<{ segment: string; tax_regime: string }>(
    `SELECT segment, tax_regime FROM companies WHERE id = ?`,
    [companyId]
  );

  const base: InitialAnalysisInput = {
    ...DEFAULT_INITIAL_ANALYSIS_INPUT,
    activityType: inferActivityFromSegment(company?.segment),
    currentTaxRegime: mapCompanyTaxRegimeToKey(company?.tax_regime),
  };
  if (base.activityType === 'servicos') {
    base.pmeDays = 0;
  }

  const latestPeriod = await dataAdapter.queryOne<{ year: number; month: number }>(
    `SELECT year, month FROM monthly_entries
     WHERE company_id = ? AND value IS NOT NULL
     ORDER BY year DESC, month DESC LIMIT 1`,
    [companyId]
  );

  if (latestPeriod) {
    const rows = await dataAdapter.queryAll<{ code: string; value: number }>(
      `SELECT i.code, e.value
       FROM monthly_entries e
       JOIN indicators i ON i.id = e.indicator_id
       WHERE e.company_id = ? AND e.year = ? AND e.month = ? AND e.value IS NOT NULL`,
      [companyId, Number(latestPeriod.year), Number(latestPeriod.month)]
    );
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

apiRouter.get(
  '/companies/:companyId/initial-analysis',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const row = await dataAdapter.queryOne<{
      input_json: string;
      last_applied_at: string | null;
      applied_year: number | null;
      applied_month: number | null;
      updated_at: string | null;
    }>(
      `SELECT input_json, last_applied_at, applied_year, applied_month, updated_at
       FROM company_initial_analyses WHERE company_id = ?`,
      [companyId]
    );

    if (!row) {
      res.json({
        companyId,
        input: await buildSmartInitialInputFromCompany(companyId),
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
  })
);

apiRouter.put(
  '/companies/:companyId/initial-analysis',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const parsed = initialAnalysisInputSchema.safeParse(req.body?.input ?? req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados da análise inválidos.' });
      return;
    }

    await dataAdapter.execute(
      `INSERT INTO company_initial_analyses (company_id, input_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(company_id) DO UPDATE SET
         input_json = excluded.input_json,
         updated_at = datetime('now')`,
      [companyId, JSON.stringify(parsed.data)]
    );

    await logAudit(
      req.user!.id,
      companyId,
      'UPDATE',
      'initial_analysis',
      'Raio-X inicial financeiro e tributário salvo.'
    );

    const row = (await dataAdapter.queryOne<{
      last_applied_at: string | null;
      applied_year: number | null;
      applied_month: number | null;
      updated_at: string | null;
    }>(
      `SELECT last_applied_at, applied_year, applied_month, updated_at FROM company_initial_analyses WHERE company_id = ?`,
      [companyId]
    ))!;

    res.json({
      companyId,
      input: parsed.data,
      lastAppliedAt: row.last_applied_at,
      appliedYear: row.applied_year,
      appliedMonth: row.applied_month,
      updatedAt: row.updated_at,
    });
  })
);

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

apiRouter.post(
  '/companies/:companyId/initial-analysis/apply',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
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

    await dataAdapter.execute(
      `INSERT INTO company_initial_analyses (company_id, input_json, last_applied_at, applied_year, applied_month, updated_at)
       VALUES (?, ?, datetime('now'), ?, ?, datetime('now'))
       ON CONFLICT(company_id) DO UPDATE SET
         input_json = excluded.input_json,
         last_applied_at = datetime('now'),
         applied_year = excluded.applied_year,
         applied_month = excluded.applied_month,
         updated_at = datetime('now')`,
      [companyId, JSON.stringify(input), year, month]
    );

    const summary = {
      indicatorsEnsured: 0,
      entriesUpserted: 0,
      diagnosticsCreated: 0,
      mindMapNodesAdded: 0,
      goalsCreated: 0,
      actionsCreated: 0,
      taxRegimeUpdated: false,
    };

    if (updateCompanyTaxRegime) {
      const regimeLabel = mapTaxRegimeKeyToLabel(input.currentTaxRegime);
      await dataAdapter.execute(`UPDATE companies SET tax_regime = ? WHERE id = ?`, [
        regimeLabel,
        companyId,
      ]);
      summary.taxRegimeUpdated = true;
    }

    const indicatorIdByCode = new Map<string, number>();
    const archivedIndicatorIdByCode = new Map<string, number>();
    const existingInds = await dataAdapter.queryAll<{
      id: number;
      code: string;
      archived_at: string | null;
    }>(`SELECT id, code, archived_at FROM indicators WHERE company_id = ?`, [companyId]);
    for (const row of existingInds) {
      if (row.archived_at == null) {
        indicatorIdByCode.set(row.code, Number(row.id));
      } else {
        archivedIndicatorIdByCode.set(row.code, Number(row.id));
      }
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

      const insIndSql = `
        INSERT INTO indicators (
          company_id, code, name, description, category, department, perspective,
          unit, type, formula, aggregation, frequency, source, direction, decimals, status, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, ?, ?, 'ativo', ?)
      `;
      const reactivateIndSql = `
        UPDATE indicators SET
          name = ?, description = ?, category = ?, department = ?, perspective = ?,
          unit = ?, type = ?, formula = ?, aggregation = ?, frequency = 'mensal',
          source = ?, direction = ?, decimals = ?, status = 'ativo', archived_at = NULL, sort_order = ?
        WHERE id = ? AND company_id = ?
      `;

      let sortBase = indicatorIdByCode.size + 1;
      for (const code of coreCodes) {
        if (indicatorIdByCode.has(code)) continue;
        const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
        if (!spec) continue;
        const archivedId = archivedIndicatorIdByCode.get(code);
        if (archivedId != null) {
          await dataAdapter.execute(reactivateIndSql, [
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
            sortBase++,
            archivedId,
            companyId,
          ]);
          indicatorIdByCode.set(code, archivedId);
          archivedIndicatorIdByCode.delete(code);
          summary.indicatorsEnsured++;
        } else {
          const r = await dataAdapter.execute(insIndSql, [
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
            sortBase++,
          ]);
          indicatorIdByCode.set(code, Number(r.lastInsertRowid));
          summary.indicatorsEnsured++;
        }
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

      const upsertEntrySql = `
        INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
        VALUES (?, ?, ?, ?, ?, 'Análise Inicial (Raio-X)', 'Linha de base gerada pelo Raio-X Financeiro', 0, datetime('now'))
        ON CONFLICT(company_id, indicator_id, year, month)
        DO UPDATE SET value = excluded.value, source = excluded.source, notes = excluded.notes, is_calculated = 0, updated_at = datetime('now')
      `;

      for (const [code, val] of Object.entries(manualValues)) {
        if (val === null || !Number.isFinite(val)) continue;
        const indId = indicatorIdByCode.get(code);
        if (!indId) continue;
        await dataAdapter.execute(upsertEntrySql, [companyId, indId, year, month, val]);
        summary.entriesUpserted++;
      }

      await recalculateCompanyFormulas(companyId, [year]);

      const dashCount = await dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM dashboards WHERE company_id = ?`,
        [companyId]
      );
      if (Number(dashCount?.c ?? 0) === 0) {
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
        await dataAdapter.execute(
          `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default)
           VALUES (?, 'Dashboard Executivo (Raio-X)', 'Diretoria', 'Painel inicial conectado aos indicadores do Raio-X Financeiro.', ?, 1)`,
          [companyId, JSON.stringify(defaultWidgets)]
        );
      }
    }

    const createdDiagnosticIds: { findingId: string; diagnosticId: number; title: string }[] = [];
    if (syncDiagnostics && analysis.findings.length > 0) {
      const existingDiagRows = await dataAdapter.queryAll<{ id: number; title: string }>(
        `SELECT id, title FROM diagnostics WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      );
      const existingDiagByTitle = new Map(
        existingDiagRows.map((d) => [d.title.trim().toLowerCase(), Number(d.id)])
      );

      const insDiagSql = `
        INSERT INTO diagnostics (
          company_id, title, description, kind, area, perspective, cause,
          impact, gravity, urgency, priority, evidences, notes, status
        ) VALUES (?, ?, ?, ?, 'Financeiro', ?, ?, ?, ?, ?, ?, ?, 'Gerado automaticamente a partir da Análise Inicial (Raio-X).', 'aberto')
      `;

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
        const r = await dataAdapter.execute(insDiagSql, [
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
          f.metricLabel,
        ]);
        const diagId = Number(r.lastInsertRowid);
        existingDiagByTitle.set(key, diagId);
        createdDiagnosticIds.push({ findingId: f.id, diagnosticId: diagId, title: f.title });
        summary.diagnosticsCreated++;
      }
    }

    if (syncMindMap && analysis.findings.length > 0) {
      const mmRow = await dataAdapter.queryOne<{
        id: number;
        nodes_json: string;
        edges_json: string;
      }>(
        `SELECT id, nodes_json, edges_json FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
        [companyId]
      );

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

          await dataAdapter.execute(
            `UPDATE mind_maps SET nodes_json = ?, edges_json = ?, updated_at = datetime('now') WHERE id = ?`,
            [JSON.stringify(mmNodes), JSON.stringify(mmEdges), Number(mmRow.id)]
          );
        }
      }
    }

    if (syncGoalsAndActions && analysis.monthlyRevenue > 0) {
      const existingGoalRows = await dataAdapter.queryAll<{ name: string }>(
        `SELECT name FROM goals WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      );
      const existingGoalNames = new Set(existingGoalRows.map((g) => g.name.trim().toLowerCase()));

      const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
      const dueDate = `${year}-12-31`;

      const insGoalSql = `
        INSERT INTO goals (
          company_id, name, indicator_id, initial_value, current_value, target_value,
          start_date, due_date, tracking_mode, owner_name, priority, direction, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'snapshot', 'Diretoria', ?, ?, 'no_prazo', ?)
      `;

      if (input.desiredProfit > 0 && indicatorIdByCode.has('LUCRO_LIQUIDO')) {
        const gName = 'Atingir Meta de Lucro Líquido Mensal (Raio-X)';
        if (!existingGoalNames.has(gName.toLowerCase())) {
          await dataAdapter.execute(insGoalSql, [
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
            'Meta originada da Análise Inicial para acompanhar a evolução mensal do lucro.',
          ]);
          existingGoalNames.add(gName.toLowerCase());
          summary.goalsCreated++;
        }
      }

      if (
        analysis.breakEvenOperational &&
        analysis.monthlyRevenue < analysis.breakEvenOperational &&
        indicatorIdByCode.has('FAT_BRUTO')
      ) {
        const gName = 'Superar o Ponto de Equilíbrio Operacional';
        if (!existingGoalNames.has(gName.toLowerCase())) {
          await dataAdapter.execute(insGoalSql, [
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
            'Meta de faturamento com margem de segurança de 10% acima do Ponto de Equilíbrio.',
          ]);
          existingGoalNames.add(gName.toLowerCase());
          summary.goalsCreated++;
        }
      }

      if (analysis.ncgValue > 0 && analysis.treasuryBalance < 0 && indicatorIdByCode.has('NCG')) {
        const gName = 'Reduzir Necessidade de Capital de Giro (NCG)';
        if (!existingGoalNames.has(gName.toLowerCase())) {
          await dataAdapter.execute(insGoalSql, [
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
            'Meta de redução de 25% na NCG via encurtamento de PMR/PME e alongamento de PMP.',
          ]);
          existingGoalNames.add(gName.toLowerCase());
          summary.goalsCreated++;
        }
      }

      const existingActionRows = await dataAdapter.queryAll<{ title: string }>(
        `SELECT title FROM action_plans WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      );
      const existingActionTitles = new Set(
        existingActionRows.map((a) => a.title.trim().toLowerCase())
      );

      const insActionSql = `
        INSERT INTO action_plans (
          company_id, title, what, why, where_text, when_date, who, how, how_much,
          indicator_id, diagnostic_id, priority, start_date, due_date, completion_percent, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, 'todo', 'Ação sugerida pelo Guia Interativo do Raio-X Inicial.')
      `;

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
          await dataAdapter.execute(insActionSql, [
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
            dueDate,
          ]);
          existingActionTitles.add(aTitle.toLowerCase());
          summary.actionsCreated++;
        }
      } else {
        for (const f of analysis.findings.slice(0, 3)) {
          const aTitle = `Tratar: ${f.title}`;
          if (existingActionTitles.has(aTitle.toLowerCase())) continue;
          const diagMatch = createdDiagnosticIds.find((d) => d.findingId === f.id);
          await dataAdapter.execute(insActionSql, [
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
            dueDate,
          ]);
          existingActionTitles.add(aTitle.toLowerCase());
          summary.actionsCreated++;
        }
      }
    }

    if (syncIndicatorsAndEntries || syncGoalsAndActions) {
      await syncCompanyGoalsFromEntries(companyId);
      await recomputeOkrCascadeForCompany(companyId);
    }

    await logAudit(
      req.user!.id,
      companyId,
      'APPLY_INITIAL_ANALYSIS',
      'initial_analysis',
      `Raio-X conectado à empresa (${month}/${year}): ${summary.indicatorsEnsured} KPIs criados, ${summary.entriesUpserted} lançamentos, ${summary.diagnosticsCreated} diagnósticos, ${summary.goalsCreated} metas, ${summary.actionsCreated} ações.`
    );

    res.json({ ok: true, summary, analysis });
  })
);

// =============================
// COMPANY CONSULTING JOURNEY (CONNECTED STAGE TRACKER)
// =============================
apiRouter.get(
  '/companies/:companyId/journey',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseCompanyId(req, res);
    if (!companyId) return;

    const year = Number(req.query.year) || new Date().getFullYear();

    const [
      initRow,
      indCountRow,
      filledMonthsRow,
      diagCountRow,
      mmRow,
      objCountRow,
      simCountRow,
      goalCountRow,
      actCountRow,
      meetCountRow,
      repCountRow,
      companyBscRow,
    ] = await Promise.all([
      dataAdapter.queryOne<{ last_applied_at: string | null; updated_at: string | null }>(
        `SELECT last_applied_at, updated_at FROM company_initial_analyses WHERE company_id = ?`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM indicators WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(DISTINCT month) as c FROM monthly_entries
         WHERE company_id = ? AND year = ? AND value IS NOT NULL`,
        [companyId, year]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM diagnostics WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ nodes_json: string }>(
        `SELECT nodes_json FROM mind_maps WHERE company_id = ? AND archived_at IS NULL ORDER BY id ASC LIMIT 1`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM simulation_scenarios WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM goals WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM action_plans WHERE company_id = ? AND archived_at IS NULL`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM meetings WHERE company_id = ?`,
        [companyId]
      ),
      dataAdapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM saved_reports WHERE company_id = ?`,
        [companyId]
      ),
      dataAdapter.queryOne<{ usar_bsc?: number }>(
        `SELECT usar_bsc FROM companies WHERE id = ?`,
        [companyId]
      ),
    ]);

    const indicatorsCount = Number(indCountRow?.c ?? 0);
    const filledMonthsCount = Number(filledMonthsRow?.c ?? 0);
    const diagnosticsCount = Number(diagCountRow?.c ?? 0);
    const mindMapNodesCount = mmRow ? safeJson<unknown[]>(mmRow.nodes_json, []).length : 0;
    const objectivesCount = Number(objCountRow?.c ?? 0);
    const simulationsCount = Number(simCountRow?.c ?? 0);
    const goalsCount = Number(goalCountRow?.c ?? 0);
    const actionsCount = Number(actCountRow?.c ?? 0);
    const meetingsCount = Number(meetCountRow?.c ?? 0);
    const reportsCount = Number(repCountRow?.c ?? 0);

    const hasInitialAnalysis = Boolean(initRow?.updated_at);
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
  })
);

// Read-only audit log of target divergences consolidated during Phase 1 migration
apiRouter.get(
  '/migrations/meta-divergences',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const rows = await dataAdapter.queryAll(
      `SELECT l.id, l.company_id as "companyId", c.trade_name as "companyName",
              l.indicator_id as "indicatorId", l.indicator_code as "indicatorCode",
              l.indicator_name as "indicatorName", l.goal_id as "goalId", l.goal_name as "goalName",
              l.previous_indicator_target as "previousIndicatorTarget",
              l.consolidated_goal_target as "consolidatedGoalTarget",
              l.created_at as "createdAt"
       FROM meta_migration_logs l
       INNER JOIN companies c ON c.id = l.company_id
       WHERE c.owner_id = ?
       ORDER BY l.id DESC`,
      [req.user!.id]
    );
    res.json({ divergences: rows });
  })
);

apiRouter.use(gamificationRouter);


