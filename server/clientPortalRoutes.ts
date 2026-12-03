import { Router, type Response } from 'express';
import { z } from 'zod';
import { logAudit } from './db.ts';
import { dataAdapter } from './dal/index.ts';
import { asyncHandler } from './dal/asyncHandler.ts';
import {
  assertCompanyOwnership,
  hashSecret,
  requireAuth,
  requireClientPortal,
  type AuthRequest,
} from './auth.ts';
import type {
  ActionPlan,
  ClientDashboardBlock,
  ClientDashboardConfig,
  ClientPortalPayload,
  ClientPortalUser,
  Goal,
  Indicator,
  MonthlyEntry,
} from '../src/types.ts';
import {
  hasDraftDiffFromPublished,
  normalizeBlocksOrder,
  resolveClientPortalBlocks,
} from '../src/utils/clientPortalEngine.ts';

const monthlyNoteSchema = z.object({
  title: z.string().max(160).optional(),
  happened: z.string().max(3000).default(''),
  why: z.string().max(3000).default(''),
  nextStep: z.string().max(3000).default(''),
});

const clientBlockSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum([
    'kpi_card',
    'evolution_chart',
    'goals_vs_realized',
    'action_plans',
    'consultant_note',
  ]),
  order: z.number().int().min(0).max(200),
  friendlyName: z.string().max(140).optional(),
  shortExplanation: z.string().max(500).optional(),
  indicatorId: z.number().int().positive().nullable().optional(),
  goalIds: z.array(z.number().int().positive()).max(30).optional(),
  actionPlanIds: z.array(z.number().int().positive()).max(50).optional(),
  monthlyNotes: z.record(z.string().regex(/^\d{4}-\d{2}$/), monthlyNoteSchema).optional(),
  defaultNote: monthlyNoteSchema.optional(),
});

const saveClientDashboardSchema = z.object({
  blocks: z.array(clientBlockSchema).max(40),
});

const createClientUserSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do cliente.').max(120),
  email: z.string().trim().email('Informe um e-mail válido.').max(160),
  password: z
    .string()
    .min(6, 'A senha inicial deve ter no mínimo 6 caracteres.')
    .max(128),
});

const updateClientUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.').max(128).optional(),
});

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function parseOwnedCompanyId(req: AuthRequest, res: Response): Promise<number | null> {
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

async function getOrEmptyClientDashboardRow(companyId: number): Promise<ClientDashboardConfig> {
  const row = await dataAdapter.queryOne<{
    company_id: number;
    draft_blocks_json: string;
    published_blocks_json: string;
    status: 'draft' | 'published';
    published_at: string | null;
    updated_at: string | null;
  }>(
    `SELECT company_id, draft_blocks_json, published_blocks_json, status, published_at, updated_at
     FROM client_dashboards WHERE company_id = ?`,
    [companyId]
  );

  if (!row) {
    return {
      companyId,
      draftBlocks: [],
      publishedBlocks: [],
      status: 'draft',
      hasUnpublishedChanges: false,
      publishedAt: null,
      updatedAt: null,
    };
  }

  const draftBlocks = normalizeBlocksOrder(
    safeParseJson<ClientDashboardBlock[]>(row.draft_blocks_json, [])
  );
  const publishedBlocks = normalizeBlocksOrder(
    safeParseJson<ClientDashboardBlock[]>(row.published_blocks_json, [])
  );
  const status: 'draft' | 'published' = row.status === 'published' ? 'published' : 'draft';

  return {
    companyId,
    draftBlocks,
    publishedBlocks,
    status,
    hasUnpublishedChanges: hasDraftDiffFromPublished(draftBlocks, publishedBlocks, status),
    publishedAt: row.published_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

async function loadCompanyPortalSourceData(
  companyId: number,
  year: number
): Promise<{
  company: { id: number; ownerId: number; tradeName: string; segment: string } | null;
  consultant: { name: string; title: string };
  indicators: Indicator[];
  entries: MonthlyEntry[];
  goals: Goal[];
  actions: ActionPlan[];
  availableYears: number[];
}> {
  const companyRow = await dataAdapter.queryOne<{
    id: number;
    owner_id: number;
    trade_name: string;
    segment: string;
  }>(
    `SELECT id, owner_id, trade_name, segment FROM companies WHERE id = ? AND archived_at IS NULL`,
    [companyId]
  );

  if (!companyRow) {
    return {
      company: null,
      consultant: { name: 'Consultor', title: 'Consultoria Empresarial' },
      indicators: [],
      entries: [],
      goals: [],
      actions: [],
      availableYears: [year],
    };
  }

  const [ownerRow, indRows, entryRows, yearRows, goalRows, actionRows] = await Promise.all([
    dataAdapter.queryOne<{ name: string; title: string }>(
      `SELECT name, title FROM users WHERE id = ?`,
      [Number(companyRow.owner_id)]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, company_id, code, name, description, category, department, perspective,
              objective_id, unit, custom_unit, type, formula, aggregation, frequency,
              source, owner_name, reference_value, target_value, target_range_min,
              target_range_max, performance_bands_json, direction, decimals, notes,
              status, sort_order
       FROM indicators WHERE company_id = ? AND archived_at IS NULL AND status = 'ativo'
       ORDER BY sort_order ASC, id ASC`,
      [companyId]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at
       FROM monthly_entries
       WHERE company_id = ? AND year IN (?, ?)
       ORDER BY year ASC, month ASC`,
      [companyId, year, year - 1]
    ),
    dataAdapter.queryAll<{ year: number }>(
      `SELECT DISTINCT year FROM monthly_entries WHERE company_id = ? ORDER BY year DESC`,
      [companyId]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, company_id, name, indicator_id, objective_id, initial_value, target_value,
              current_value, range_min, range_max, tolerance_percent, direction, tracking_mode,
              monthly_targets_json, start_date, due_date, owner_name, priority, status, notes, updated_at
       FROM goals WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`,
      [companyId]
    ),
    dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, company_id, title, who, due_date, start_date, priority, status,
              completion_percent, objective_id, indicator_id, goal_id, diagnostic_id,
              meeting_id, created_at, updated_at
       FROM action_plans WHERE company_id = ? AND archived_at IS NULL
       ORDER BY due_date ASC, id ASC`,
      [companyId]
    ),
  ]);

  const indicators: Indicator[] = indRows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    code: String(r.code || ''),
    name: String(r.name || ''),
    description: String(r.description || ''),
    category: String(r.category || 'Financeiros'),
    department: String(r.department || 'Financeiro'),
    perspective: (r.perspective as Indicator['perspective']) || 'financeira',
    objectiveId: r.objective_id ? Number(r.objective_id) : null,
    unit: (r.unit as Indicator['unit']) || 'currency',
    customUnit: String(r.custom_unit || ''),
    type: (r.type as Indicator['type']) || 'manual',
    formula: String(r.formula || ''),
    aggregation: (r.aggregation as Indicator['aggregation']) || 'sum',
    frequency: (r.frequency as Indicator['frequency']) || 'mensal',
    source: String(r.source || ''),
    ownerName: String(r.owner_name || ''),
    referenceValue:
      r.reference_value === null || r.reference_value === undefined
        ? null
        : Number(r.reference_value),
    targetValue:
      r.target_value === null || r.target_value === undefined ? null : Number(r.target_value),
    targetRangeMin:
      r.target_range_min === null || r.target_range_min === undefined
        ? null
        : Number(r.target_range_min),
    targetRangeMax:
      r.target_range_max === null || r.target_range_max === undefined
        ? null
        : Number(r.target_range_max),
    performanceBands: safeParseJson<Indicator['performanceBands']>(r.performance_bands_json, {}),
    direction: (r.direction as Indicator['direction']) || 'higher_better',
    decimals: Number(r.decimals ?? 2),
    notes: String(r.notes || ''),
    status: r.status === 'inativo' ? 'inativo' : 'ativo',
    sortOrder: Number(r.sort_order ?? 0),
  }));

  const entries: MonthlyEntry[] = entryRows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    indicatorId: Number(r.indicator_id),
    year: Number(r.year),
    month: Number(r.month),
    value: r.value === null || r.value === undefined ? null : Number(r.value),
    source: String(r.source || ''),
    notes: String(r.notes || ''),
    isCalculated: Boolean(r.is_calculated),
    updatedAt: String(r.updated_at || ''),
  }));

  const yearSet = new Set<number>(yearRows.map((y) => Number(y.year)));
  yearSet.add(year);
  yearSet.add(new Date().getFullYear());
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  const goals: Goal[] = goalRows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    name: String(r.name || ''),
    indicatorId: r.indicator_id ? Number(r.indicator_id) : null,
    objectiveId: r.objective_id ? Number(r.objective_id) : null,
    initialValue: Number(r.initial_value ?? 0),
    targetValue: Number(r.target_value ?? 0),
    currentValue:
      r.current_value === null || r.current_value === undefined ? null : Number(r.current_value),
    rangeMin:
      r.range_min === null || r.range_min === undefined ? null : Number(r.range_min),
    rangeMax:
      r.range_max === null || r.range_max === undefined ? null : Number(r.range_max),
    tolerancePercent: Number(r.tolerance_percent ?? 10),
    direction: (r.direction as Goal['direction']) || 'higher_better',
    trackingMode: (r.tracking_mode as Goal['trackingMode']) || 'snapshot',
    monthlyTargets: safeParseJson<Record<string, number>>(r.monthly_targets_json, {}),
    startDate: String(r.start_date || ''),
    dueDate: String(r.due_date || ''),
    ownerName: String(r.owner_name || ''),
    priority: (r.priority as Goal['priority']) || 'alta',
    status: (r.status as Goal['status']) || 'no_prazo',
    notes: String(r.notes || ''),
    updatedAt: String(r.updated_at || ''),
  }));

  const actions: ActionPlan[] = actionRows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    title: String(r.title || ''),
    what: '',
    why: '',
    whereText: '',
    whenDate: String(r.due_date || ''),
    who: String(r.who || ''),
    how: '',
    howMuch: 0,
    objectiveId: r.objective_id ? Number(r.objective_id) : null,
    indicatorId: r.indicator_id ? Number(r.indicator_id) : null,
    goalId: r.goal_id ? Number(r.goal_id) : null,
    diagnosticId: r.diagnostic_id ? Number(r.diagnostic_id) : null,
    meetingId: r.meeting_id ? Number(r.meeting_id) : null,
    priority: (r.priority as ActionPlan['priority']) || 'media',
    startDate: String(r.start_date || ''),
    dueDate: String(r.due_date || ''),
    completionPercent: Number(r.completion_percent ?? 0),
    checklist: [],
    attachments: [],
    notes: '',
    status: (r.status as ActionPlan['status']) || 'todo',
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  }));

  return {
    company: {
      id: Number(companyRow.id),
      ownerId: Number(companyRow.owner_id),
      tradeName: companyRow.trade_name,
      segment: companyRow.segment || '',
    },
    consultant: {
      name: ownerRow?.name || 'Consultor',
      title: ownerRow?.title || 'Consultoria Empresarial',
    },
    indicators,
    entries,
    goals,
    actions,
    availableYears,
  };
}

async function buildPortalPayload(params: {
  companyId: number;
  year: number;
  month: number;
  source: 'published' | 'draft';
  isPreview: boolean;
}): Promise<ClientPortalPayload | null> {
  const [config, data] = await Promise.all([
    getOrEmptyClientDashboardRow(params.companyId),
    loadCompanyPortalSourceData(params.companyId, params.year),
  ]);
  if (!data.company) return null;

  const isPublished = config.status === 'published' && config.publishedBlocks.length > 0;
  const sourceBlocks =
    params.source === 'draft'
      ? config.draftBlocks
      : isPublished
        ? config.publishedBlocks
        : [];

  const resolvedBlocks =
    sourceBlocks.length > 0
      ? resolveClientPortalBlocks({
          blocks: sourceBlocks,
          indicators: data.indicators,
          entries: data.entries,
          goals: data.goals,
          actions: data.actions,
          year: params.year,
          month: params.month,
        })
      : [];

  return {
    company: {
      id: data.company.id,
      tradeName: data.company.tradeName,
      segment: data.company.segment,
    },
    period: {
      year: params.year,
      month: params.month,
      availableYears: data.availableYears,
    },
    consultant: data.consultant,
    isPublished,
    isPreview: params.isPreview,
    publishedAt: config.publishedAt,
    blocks: resolvedBlocks,
  };
}

function parsePeriodQuery(req: AuthRequest): { year: number; month: number } {
  const now = new Date();
  const rawYear = Number(req.query.year);
  const rawMonth = Number(req.query.month);
  const year =
    Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100 ? rawYear : now.getFullYear();
  const month =
    Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : now.getMonth() + 1;
  return { year, month };
}

// =========================================================================
// 1. CLIENT PORTAL ROUTER (Read-only GET endpoints strictly for CLIENT role)
// =========================================================================
export const clientPortalReadRouter = Router();

clientPortalReadRouter.get(
  '/portal/dashboard',
  requireAuth,
  requireClientPortal,
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = req.user!.clientCompanyId!;
    const { year, month } = parsePeriodQuery(req);
    const payload = await buildPortalPayload({
      companyId,
      year,
      month,
      source: 'published',
      isPreview: false,
    });

    if (!payload) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }

    res.json(payload);
  })
);

// =========================================================================
// 2. CONSULTANT ROUTER (Mounted behind requireAuth + requireConsultant)
// =========================================================================
export const clientDashboardAdminRouter = Router();

clientDashboardAdminRouter.get(
  '/companies/:companyId/client-dashboard',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    res.json(await getOrEmptyClientDashboardRow(companyId));
  })
);

clientDashboardAdminRouter.put(
  '/companies/:companyId/client-dashboard',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const parsed = saveClientDashboardSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Configuração inválida.' });
      return;
    }

    const normalized = normalizeBlocksOrder(parsed.data.blocks as ClientDashboardBlock[]);
    const existing = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM client_dashboards WHERE company_id = ?`,
      [companyId]
    );

    if (existing) {
      await dataAdapter.execute(
        `UPDATE client_dashboards
         SET draft_blocks_json = ?, updated_at = datetime('now')
         WHERE company_id = ?`,
        [JSON.stringify(normalized), companyId]
      );
    } else {
      await dataAdapter.execute(
        `INSERT INTO client_dashboards (company_id, draft_blocks_json, published_blocks_json, status, updated_at)
         VALUES (?, ?, '[]', 'draft', datetime('now'))`,
        [companyId, JSON.stringify(normalized)]
      );
    }

    await logAudit(
      req.user!.id,
      companyId,
      'update',
      'client_dashboard',
      `Rascunho do Dashboard do Cliente salvo (${normalized.length} bloco(s)).`
    );

    res.json(await getOrEmptyClientDashboardRow(companyId));
  })
);

clientDashboardAdminRouter.post(
  '/companies/:companyId/client-dashboard/publish',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    let blocksToPublish: ClientDashboardBlock[];
    if (req.body && Array.isArray(req.body.blocks)) {
      const parsed = saveClientDashboardSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Blocos inválidos.' });
        return;
      }
      blocksToPublish = normalizeBlocksOrder(parsed.data.blocks as ClientDashboardBlock[]);
    } else {
      blocksToPublish = (await getOrEmptyClientDashboardRow(companyId)).draftBlocks;
    }

    if (blocksToPublish.length === 0) {
      res
        .status(400)
        .json({ error: 'Adicione pelo menos um bloco antes de publicar o Dashboard do Cliente.' });
      return;
    }

    const serialized = JSON.stringify(blocksToPublish);
    const existing = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM client_dashboards WHERE company_id = ?`,
      [companyId]
    );

    if (existing) {
      await dataAdapter.execute(
        `UPDATE client_dashboards
         SET draft_blocks_json = ?, published_blocks_json = ?, status = 'published',
             published_at = datetime('now'), published_by = ?, updated_at = datetime('now')
         WHERE company_id = ?`,
        [serialized, serialized, req.user!.id, companyId]
      );
    } else {
      await dataAdapter.execute(
        `INSERT INTO client_dashboards (
           company_id, draft_blocks_json, published_blocks_json, status,
           published_at, published_by, updated_at
         ) VALUES (?, ?, ?, 'published', datetime('now'), ?, datetime('now'))`,
        [companyId, serialized, serialized, req.user!.id]
      );
    }

    await logAudit(
      req.user!.id,
      companyId,
      'publish',
      'client_dashboard',
      `Dashboard do Cliente publicado (${blocksToPublish.length} bloco(s)).`
    );

    res.json(await getOrEmptyClientDashboardRow(companyId));
  })
);

clientDashboardAdminRouter.post(
  '/companies/:companyId/client-dashboard/unpublish',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    await dataAdapter.execute(
      `UPDATE client_dashboards
       SET status = 'draft', updated_at = datetime('now')
       WHERE company_id = ?`,
      [companyId]
    );

    await logAudit(
      req.user!.id,
      companyId,
      'unpublish',
      'client_dashboard',
      'Publicação do Dashboard do Cliente pausada (voltou para rascunho).'
    );

    res.json(await getOrEmptyClientDashboardRow(companyId));
  })
);

clientDashboardAdminRouter.get(
  '/companies/:companyId/client-dashboard/preview',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const { year, month } = parsePeriodQuery(req);
    const source = req.query.source === 'published' ? 'published' : 'draft';
    const payload = await buildPortalPayload({
      companyId,
      year,
      month,
      source,
      isPreview: true,
    });

    if (!payload) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }

    res.json(payload);
  })
);

// --- Client Access Accounts (RBAC) ---

clientDashboardAdminRouter.get(
  '/companies/:companyId/client-users',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const rows = await dataAdapter.queryAll<{
      id: number;
      name: string;
      email: string;
      client_company_id: number;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, name, email, client_company_id, is_active, last_login_at, created_at
       FROM users
       WHERE role = 'CLIENT' AND client_company_id = ?
       ORDER BY created_at DESC`,
      [companyId]
    );

    const users: ClientPortalUser[] = rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      email: r.email,
      companyId: Number(r.client_company_id),
      isActive: Boolean(r.is_active),
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at,
    }));

    res.json({ users });
  })
);

clientDashboardAdminRouter.post(
  '/companies/:companyId/client-users',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const parsed = createClientUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }

    const cleanEmail = parsed.data.email.toLowerCase();
    const existing = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM users WHERE email = ?`,
      [cleanEmail]
    );
    if (existing) {
      res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
      return;
    }

    const result = await dataAdapter.execute(
      `INSERT INTO users (
         name, email, password_hash, recovery_hash, role, title,
         client_company_id, is_active, invited_by
       ) VALUES (?, ?, ?, ?, 'CLIENT', 'Cliente', ?, 1, ?)`,
      [
        parsed.data.name,
        cleanEmail,
        hashSecret(parsed.data.password),
        hashSecret(`client-managed-${companyId}-${Date.now()}`),
        companyId,
        req.user!.id,
      ]
    );

    const created = (await dataAdapter.queryOne<{
      id: number;
      name: string;
      email: string;
      client_company_id: number;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, name, email, client_company_id, is_active, last_login_at, created_at
       FROM users WHERE id = ?`,
      [Number(result.lastInsertRowid)]
    ))!;

    await logAudit(
      req.user!.id,
      companyId,
      'create',
      'client_user',
      `Acesso ao Portal do Cliente criado para ${created.name} (${created.email}).`
    );

    res.status(201).json({
      user: {
        id: Number(created.id),
        name: created.name,
        email: created.email,
        companyId: Number(created.client_company_id),
        isActive: Boolean(created.is_active),
        lastLoginAt: created.last_login_at,
        createdAt: created.created_at,
      } satisfies ClientPortalUser,
    });
  })
);

clientDashboardAdminRouter.put(
  '/companies/:companyId/client-users/:userId',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: 'ID de usuário inválido.' });
      return;
    }

    const parsed = updateClientUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }

    const target = await dataAdapter.queryOne<{
      id: number;
      name: string;
      email: string;
      is_active: number;
    }>(
      `SELECT id, name, email, is_active FROM users
       WHERE id = ? AND role = 'CLIENT' AND client_company_id = ?`,
      [userId, companyId]
    );

    if (!target) {
      res.status(404).json({ error: 'Acesso de cliente não encontrado nesta empresa.' });
      return;
    }

    const nextName = parsed.data.name ?? target.name;
    const nextActive =
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : target.is_active;

    if (parsed.data.newPassword) {
      await dataAdapter.execute(
        `UPDATE users SET name = ?, is_active = ?, password_hash = ? WHERE id = ? AND client_company_id = ?`,
        [nextName, nextActive, hashSecret(parsed.data.newPassword), userId, companyId]
      );
    } else {
      await dataAdapter.execute(
        `UPDATE users SET name = ?, is_active = ? WHERE id = ? AND client_company_id = ?`,
        [nextName, nextActive, userId, companyId]
      );
    }

    const updated = (await dataAdapter.queryOne<{
      id: number;
      name: string;
      email: string;
      client_company_id: number;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, name, email, client_company_id, is_active, last_login_at, created_at
       FROM users WHERE id = ?`,
      [userId]
    ))!;

    await logAudit(
      req.user!.id,
      companyId,
      'update',
      'client_user',
      `Acesso do cliente ${updated.email} atualizado (ativo: ${updated.is_active ? 'sim' : 'não'}${parsed.data.newPassword ? ', senha redefinida' : ''}).`
    );

    res.json({
      user: {
        id: Number(updated.id),
        name: updated.name,
        email: updated.email,
        companyId: Number(updated.client_company_id),
        isActive: Boolean(updated.is_active),
        lastLoginAt: updated.last_login_at,
        createdAt: updated.created_at,
      } satisfies ClientPortalUser,
    });
  })
);
