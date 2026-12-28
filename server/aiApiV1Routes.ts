import { Router, type Response } from 'express';
import { z } from 'zod';
import { dataAdapter } from './dal/index.ts';
import { asyncHandler } from './dal/asyncHandler.ts';
import { requireAuth, type AuthRequest } from './auth.ts';
import {
  AI_MODULES,
  AI_MODULE_LABELS,
  AiServiceError,
  buildDefaultPermissions,
  generateIntegrationToken,
  lookupIdempotency,
  mapIntegrationRow,
  normalizePermissionsMap,
  recordAiAuditLog,
  requireAiAuth,
  storeIdempotency,
  type AiRequest,
} from './aiAuthService.ts';
import * as aiService from './aiPlatformService.ts';
import {
  PROPOSAL_ACTION_TYPES,
  WEBHOOK_EVENTS,
  approveAndExecuteProposal,
  createApprovalProposal,
  generateWebhookSecret,
  isValidWebhookUrl,
  listApprovalRequests,
  rejectProposal,
  sendTestWebhook,
} from './aiWebhookAndApprovalService.ts';

export const CLI_VERSION = '1.0.0';
export const API_VERSION = '1.0.0';

export const aiApiV1Router = Router();

function sendAiError(res: Response, err: unknown) {
  if (err instanceof AiServiceError) {
    res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: 'Parâmetros inválidos.',
      code: 'VALIDATION_ERROR',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  console.error('[API v1 Error]', err);
  res.status(500).json({
    error: err instanceof Error ? err.message : 'Erro interno na API v1.',
    code: 'INTERNAL_ERROR',
  });
}

function parsePositiveInt(raw: unknown, label: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AiServiceError(400, 'INVALID_ID', `${label} inválido.`);
  }
  return n;
}

async function runWithIdempotency(
  req: AiRequest,
  res: Response,
  statusCode: number,
  handler: () => Promise<unknown>
) {
  const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined;
  const ownerId = req.aiPrincipal!.ownerId;
  if (key) {
    const cached = await lookupIdempotency(ownerId, key, req.method, req.originalUrl);
    if (cached) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(cached.statusCode).json(cached.body);
      return;
    }
  }
  const body = await handler();
  if (key) {
    await storeIdempotency(ownerId, key, req.method, req.originalUrl, statusCode, body);
  }
  res.status(statusCode).json(body);
}

// ============================================================================
// PUBLIC / METADATA ENDPOINTS (v1)
// ============================================================================

aiApiV1Router.get('/v1/health', (_req, res) => {
  res.json({
    status: 'ok',
    apiVersion: API_VERSION,
    cliVersion: CLI_VERSION,
    mcpEndpoint: '/api/mcp',
    openapiUrl: '/api/v1/openapi.json',
    timestamp: new Date().toISOString(),
  });
});

aiApiV1Router.get('/v1/openapi.json', (req, res) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers.host || 'localhost:3000';
  const baseUrl = `${proto}://${host}`;

  res.json({
    openapi: '3.1.0',
    info: {
      title: 'BPH Consultoria — API Operacional para Agentes de IA',
      version: API_VERSION,
      description:
        'API REST versionada para consulta, análise, simulação e operação autorizada de empresas, indicadores, lançamentos, Raio-X, OKRs, BSC, diagnósticos, acompanhamentos e relatórios.',
    },
    servers: [{ url: `${baseUrl}/api/v1`, description: 'Servidor atual' }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Token de integração (bph_int_...) ou token de sessão do usuário.',
        },
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Token de integração gerado na Central de Integrações e IA.',
        },
      },
    },
    security: [{ BearerAuth: [] }, { ApiKeyAuth: [] }],
    paths: {
      '/health': { get: { summary: 'Status da API v1' } },
      '/me': { get: { summary: 'Identidade, permissões e empresas autorizadas' } },
      '/companies': {
        get: { summary: 'Listar e pesquisar empresas cadastradas' },
        post: { summary: 'Cadastrar nova empresa (com prevenção de duplicidade)' },
      },
      '/companies/{companyId}': {
        get: { summary: 'Consultar cadastro, responsáveis e histórico de consultoria' },
        patch: { summary: 'Atualizar dados cadastrais da empresa' },
      },
      '/companies/{companyId}/context': {
        get: { summary: 'Contexto consolidado da empresa (consultar_contexto_empresa)' },
      },
      '/companies/{companyId}/indicators': {
        get: { summary: 'Listar indicadores, valores atuais, metas, desvios e série histórica' },
      },
      '/companies/{companyId}/entries': {
        get: { summary: 'Consultar lançamentos mensais e indicadores pendentes' },
        post: { summary: 'Criar ou atualizar lançamento mensal (recalcula fórmulas automaticamente)' },
      },
      '/companies/{companyId}/raiox': {
        get: { summary: 'Consultar Raio-X empresarial calculado pelo motor oficial' },
        put: { summary: 'Atualizar informações do Raio-X empresarial' },
      },
      '/companies/{companyId}/simulations': {
        get: { summary: 'Listar cenários e modelos de simulação disponíveis' },
      },
      '/companies/{companyId}/simulations/run': {
        post: { summary: 'Executar simulação sem alterar dados reais (opcionalmente salvar cenário)' },
      },
      '/companies/{companyId}/okrs': {
        get: { summary: 'Listar OKRs, metas, progresso e riscos' },
      },
      '/companies/{companyId}/bsc': {
        get: { summary: 'Consultar perspectivas e objetivos estratégicos do BSC' },
      },
      '/companies/{companyId}/objectives': {
        post: { summary: 'Cadastrar objetivo estratégico (OKR/BSC)' },
      },
      '/companies/{companyId}/goals': {
        post: { summary: 'Cadastrar resultado-chave / meta' },
      },
      '/companies/{companyId}/goals/{goalId}': {
        patch: { summary: 'Atualizar progresso/meta de resultado-chave e recalcular cascata OKR' },
      },
      '/companies/{companyId}/diagnostics': {
        get: { summary: 'Listar diagnósticos GUT e dimensões críticas' },
        post: { summary: 'Registrar diagnóstico empresarial' },
      },
      '/companies/{companyId}/followups': {
        get: { summary: 'Consultar reuniões de acompanhamento e planos de ação (5W2H)' },
      },
      '/companies/{companyId}/meetings': {
        post: { summary: 'Registrar ata de reunião / acompanhamento' },
      },
      '/companies/{companyId}/actions': {
        post: { summary: 'Criar ação no plano de ação (5W2H)' },
      },
      '/companies/{companyId}/actions/{actionId}': {
        patch: { summary: 'Atualizar status/progresso de uma ação' },
      },
      '/companies/{companyId}/reports/executive': {
        get: { summary: 'Gerar resumo executivo consolidado da empresa' },
      },
    },
  });
});

// ============================================================================
// AUTHENTICATED OPERATIONAL ENDPOINTS (/api/v1/*)
// ============================================================================

const v1 = Router();
v1.use(requireAiAuth('api'));

v1.get('/me', (req: AiRequest, res) => {
  const p = req.aiPrincipal!;
  res.json({
    kind: p.kind,
    actorName: p.actorName,
    ownerId: p.ownerId,
    channel: p.channel,
    user: { id: p.user.id, name: p.user.name, email: p.user.email, role: p.user.role },
    integration: p.integration
      ? {
          id: p.integration.id,
          name: p.integration.name,
          application: p.integration.application,
          allowAllCompanies: p.integration.allowAllCompanies,
          allowedCompanyIds: p.integration.allowedCompanyIds,
          permissions: p.integration.permissions,
          expiresAt: p.integration.expiresAt,
        }
      : null,
  });
});

// Companies
v1.get('/companies', async (req: AiRequest, res) => {
  try {
    const out = await aiService.listCompanies(req.aiPrincipal!, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json(out);
  } catch (err) {
    sendAiError(res, err);
  }
});

const createCompanySchema = z.object({
  tradeName: z.string().min(2),
  legalName: z.string().optional(),
  cnpj: z.string().optional(),
  segment: z.string().optional(),
  taxRegime: z.string().optional(),
  contactName: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  monitoringFrequency: z.string().optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
});

v1.post('/companies', async (req: AiRequest, res) => {
  try {
    const parsed = createCompanySchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createCompany(req.aiPrincipal!, {
        ...parsed,
        legalName: parsed.legalName || parsed.tradeName,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.get('/companies/:companyId', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(await aiService.getCompanyDetails(req.aiPrincipal!, companyId));
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.patch('/companies/:companyId', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(await aiService.updateCompany(req.aiPrincipal!, companyId, req.body || {}));
  } catch (err) {
    sendAiError(res, err);
  }
});

// Consolidated Company Context (consultar_contexto_empresa)
v1.get('/companies/:companyId/context', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const modules =
      typeof req.query.modules === 'string' && req.query.modules.trim()
        ? req.query.modules.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    const year = req.query.year ? Number(req.query.year) : undefined;
    const detailLevel = req.query.detail === 'full' ? 'full' : 'summary';
    res.json(await aiService.getCompanyContext(req.aiPrincipal!, companyId, { modules, year, detailLevel }));
  } catch (err) {
    sendAiError(res, err);
  }
});

// Indicators & Monthly Entries
v1.get('/companies/:companyId/indicators', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listIndicators(req.aiPrincipal!, companyId, {
        year: req.query.year ? Number(req.query.year) : undefined,
        perspective: typeof req.query.perspective === 'string' ? req.query.perspective : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.get('/companies/:companyId/entries', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listMonthlyEntries(req.aiPrincipal!, companyId, {
        year: req.query.year ? Number(req.query.year) : undefined,
        month: req.query.month ? Number(req.query.month) : undefined,
        indicatorId: req.query.indicatorId ? Number(req.query.indicatorId) : undefined,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const entrySchema = z.object({
  indicatorId: z.number().int().positive().optional(),
  indicatorCode: z.string().min(1).optional(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  value: z.number().finite(),
  source: z.string().optional(),
  notes: z.string().optional(),
});

v1.post('/companies/:companyId/entries', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = entrySchema.parse(req.body);
    await runWithIdempotency(req, res, 200, () =>
      aiService.upsertMonthlyEntry(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

// Raio-X
v1.get('/companies/:companyId/raiox', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(await aiService.getRaioX(req.aiPrincipal!, companyId));
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.put('/companies/:companyId/raiox', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(await aiService.updateRaioX(req.aiPrincipal!, companyId, req.body || {}));
  } catch (err) {
    sendAiError(res, err);
  }
});

// Simulations
v1.get('/companies/:companyId/simulations', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(await aiService.listSimulations(req.aiPrincipal!, companyId));
  } catch (err) {
    sendAiError(res, err);
  }
});

const simRunSchema = z.object({
  baseYear: z.number().int().optional(),
  baseMonth: z.number().int().min(1).max(12).optional(),
  adjustments: z.array(
    z.object({
      indicatorCode: z.string().min(1),
      mode: z.enum(['delta_pct', 'delta_abs', 'target_value']),
      value: z.number().finite(),
    })
  ),
  saveAsScenario: z.boolean().optional(),
  scenarioName: z.string().optional(),
  modelType: z.string().optional(),
});

v1.post('/companies/:companyId/simulations/run', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = simRunSchema.parse(req.body);
    res.json(await aiService.executeSimulationAdHoc(req.aiPrincipal!, companyId, parsed));
  } catch (err) {
    sendAiError(res, err);
  }
});

// OKRs & BSC
v1.get('/companies/:companyId/okrs', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listOkrsAndBsc(req.aiPrincipal!, companyId, {
        perspective: typeof req.query.perspective === 'string' ? req.query.perspective : undefined,
        onlyAtRisk: req.query.onlyAtRisk === 'true',
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.get('/companies/:companyId/bsc', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listOkrsAndBsc(req.aiPrincipal!, companyId, {
        perspective: typeof req.query.perspective === 'string' ? req.query.perspective : undefined,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const objectiveSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  perspective: z.string().optional(),
  department: z.string().optional(),
  ownerName: z.string().optional(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  priority: z.string().optional(),
});

v1.post('/companies/:companyId/objectives', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = objectiveSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createObjective(req.aiPrincipal!, companyId, parsed, 'okrs')
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const goalSchema = z.object({
  name: z.string().min(2),
  objectiveId: z.number().int().positive().nullable().optional(),
  indicatorId: z.number().int().positive().nullable().optional(),
  initialValue: z.number().optional(),
  currentValue: z.number().nullable().optional(),
  targetValue: z.number().finite(),
  dueDate: z.string().optional(),
  ownerName: z.string().optional(),
  priority: z.string().optional(),
  direction: z.enum(['higher_better', 'lower_better']).optional(),
  notes: z.string().optional(),
});

v1.post('/companies/:companyId/goals', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = goalSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createKeyResultGoal(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.patch('/companies/:companyId/goals/:goalId', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const goalId = parsePositiveInt(req.params.goalId, 'goalId');
    res.json(await aiService.updateKeyResultProgress(req.aiPrincipal!, companyId, goalId, req.body || {}));
  } catch (err) {
    sendAiError(res, err);
  }
});

// Diagnostics
v1.get('/companies/:companyId/diagnostics', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listDiagnostics(req.aiPrincipal!, companyId, {
        area: typeof req.query.area === 'string' ? req.query.area : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        onlyCritical: req.query.onlyCritical === 'true',
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const diagnosticSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  kind: z.string().optional(),
  area: z.string().optional(),
  perspective: z.string().optional(),
  cause: z.string().optional(),
  gravity: z.number().int().min(1).max(5).optional(),
  urgency: z.number().int().min(1).max(5).optional(),
  impact: z.number().int().min(1).max(5).optional(),
  priority: z.string().optional(),
  evidences: z.string().optional(),
  notes: z.string().optional(),
});

v1.post('/companies/:companyId/diagnostics', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = diagnosticSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createDiagnostic(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

// Follow-ups (Meetings) & Action Plans
v1.get('/companies/:companyId/followups', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.listFollowUpsAndActions(req.aiPrincipal!, companyId, {
        onlyOverdueActions: req.query.onlyOverdue === 'true',
        actionStatus: typeof req.query.status === 'string' ? req.query.status : undefined,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const meetingSchema = z.object({
  title: z.string().min(2),
  meetingDate: z.string().optional(),
  participants: z.string().optional(),
  agenda: z.string().optional(),
  resultsAnalyzed: z.string().optional(),
  positives: z.string().optional(),
  problemsIdentified: z.string().optional(),
  decisions: z.string().optional(),
  pendingItems: z.string().optional(),
  recommendations: z.string().optional(),
  nextSteps: z.string().optional(),
  nextMeetingDate: z.string().optional(),
});

v1.post('/companies/:companyId/meetings', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = meetingSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createMeeting(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

const actionSchema = z.object({
  title: z.string().min(2),
  what: z.string().optional(),
  why: z.string().optional(),
  who: z.string().optional(),
  dueDate: z.string().optional(),
  how: z.string().optional(),
  howMuch: z.number().optional(),
  objectiveId: z.number().int().positive().nullable().optional(),
  goalId: z.number().int().positive().nullable().optional(),
  diagnosticId: z.number().int().positive().nullable().optional(),
  priority: z.string().optional(),
  notes: z.string().optional(),
});

v1.post('/companies/:companyId/actions', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = actionSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      aiService.createActionPlan(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

v1.patch('/companies/:companyId/actions/:actionId', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const actionId = parsePositiveInt(req.params.actionId, 'actionId');
    res.json(await aiService.updateActionPlan(req.aiPrincipal!, companyId, actionId, req.body || {}));
  } catch (err) {
    sendAiError(res, err);
  }
});

// Executive Report
v1.get('/companies/:companyId/reports/executive', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    res.json(
      await aiService.getExecutiveReport(req.aiPrincipal!, companyId, {
        year: req.query.year ? Number(req.query.year) : undefined,
        month: req.query.month ? Number(req.query.month) : undefined,
      })
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

// Human-in-the-Loop (HITL) Critical Operation Proposals
const proposalSchema = z.object({
  actionType: z.enum(PROPOSAL_ACTION_TYPES),
  title: z.string().min(2),
  rationale: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
});

v1.post('/companies/:companyId/proposals', async (req: AiRequest, res) => {
  try {
    const companyId = parsePositiveInt(req.params.companyId, 'companyId');
    const parsed = proposalSchema.parse(req.body);
    await runWithIdempotency(req, res, 201, () =>
      createApprovalProposal(req.aiPrincipal!, companyId, parsed)
    );
  } catch (err) {
    sendAiError(res, err);
  }
});

aiApiV1Router.use('/v1', v1);

// ============================================================================
// ADMIN INTEGRATION HUB MANAGEMENT (/api/integrations/*) — Web UI Session Only
// ============================================================================

const adminInt = Router();
adminInt.use(requireAuth);

function assertCanManageIntegrations(req: AuthRequest) {
  if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'CONSULTANT')) {
    throw new AiServiceError(
      403,
      'FORBIDDEN',
      'Apenas administradores e consultores podem gerenciar integrações de IA.'
    );
  }
}

adminInt.get(
  '/overview',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const ownerId = req.user!.id;
    const [intRows, recentLogs, errorLogs, totalOpsRow, pendingApprovalsRow, activeWebhooksRow] =
      await Promise.all([
        dataAdapter.queryAll<Record<string, unknown>>(
          `SELECT * FROM ai_integrations WHERE owner_id = ? ORDER BY id DESC`,
          [ownerId]
        ),
        dataAdapter.queryAll<Record<string, unknown>>(
          `SELECT id, integration_name as "integrationName", actor_name as "actorName", channel,
                  company_id as "companyId", tool_name as "toolName", module, operation,
                  result_summary as "resultSummary", status, error_message as "errorMessage",
                  duration_ms as "durationMs", created_at as "createdAt"
           FROM ai_audit_logs WHERE owner_id = ? ORDER BY id DESC LIMIT 15`,
          [ownerId]
        ),
        dataAdapter.queryAll<Record<string, unknown>>(
          `SELECT id, integration_name as "integrationName", channel, module, operation,
                  tool_name as "toolName", error_message as "errorMessage", created_at as "createdAt"
           FROM ai_audit_logs WHERE owner_id = ? AND status IN ('error', 'denied') ORDER BY id DESC LIMIT 10`,
          [ownerId]
        ),
        dataAdapter.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) as cnt FROM ai_audit_logs WHERE owner_id = ?`,
          [ownerId]
        ),
        dataAdapter.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) as cnt FROM ai_approval_requests WHERE owner_id = ? AND status = 'pending'`,
          [ownerId]
        ),
        dataAdapter.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) as cnt FROM ai_webhooks WHERE owner_id = ? AND is_active = 1`,
          [ownerId]
        ),
      ]);

    const integrations = intRows.map(mapIntegrationRow);
    const activeCount = integrations.filter((i) => i.status === 'active').length;

    res.json({
      apiStatus: 'online',
      mcpStatus: 'online',
      apiVersion: API_VERSION,
      cliVersion: CLI_VERSION,
      activeIntegrationsCount: activeCount,
      totalIntegrationsCount: integrations.length,
      totalOperationsCount: Number(totalOpsRow?.cnt || 0),
      pendingApprovalsCount: Number(pendingApprovalsRow?.cnt || 0),
      activeWebhooksCount: Number(activeWebhooksRow?.cnt || 0),
      recentErrorsCount: errorLogs.length,
      modules: AI_MODULES.map((m) => ({ key: m, label: AI_MODULE_LABELS[m] })),
      recentConnections: integrations
        .filter((i) => i.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || ''))
        .slice(0, 6),
      recentOperations: recentLogs,
      recentErrors: errorLogs,
    });
  })
);

adminInt.get(
  '/',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE owner_id = ? ORDER BY id DESC`,
      [req.user!.id]
    );
    res.json({ integrations: rows.map(mapIntegrationRow) });
  })
);

adminInt.post(
  '/',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Nome da integração é obrigatório.' });
      return;
    }

    const { plainToken, tokenPrefix, tokenHash } = generateIntegrationToken();
    const allowAllCompanies = Boolean(body.allowAllCompanies);
    const allowedCompanyIds = Array.isArray(body.allowedCompanyIds)
      ? body.allowedCompanyIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const permissions = body.permissions
      ? normalizePermissionsMap(body.permissions)
      : buildDefaultPermissions(true);
    const rateLimitPerMin = Math.min(600, Math.max(10, Number(body.rateLimitPerMin) || 120));
    const expiresAt = typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt.trim() : null;

    const ins = await dataAdapter.execute(
      `INSERT INTO ai_integrations (
        owner_id, name, application, description, token_prefix, token_hash,
        status, allowed_company_ids_json, allow_all_companies, permissions_json,
        rate_limit_per_min, expires_at, created_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        req.user!.id,
        name,
        String(body.application || 'custom').trim(),
        String(body.description || '').trim(),
        tokenPrefix,
        tokenHash,
        JSON.stringify(allowedCompanyIds),
        allowAllCompanies ? 1 : 0,
        JSON.stringify(permissions),
        rateLimitPerMin,
        expiresAt,
        req.user!.name,
      ]
    );

    const createdRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE id = ?`,
      [Number(ins.lastInsertRowid)]
    );

    await recordAiAuditLog({
      ownerId: req.user!.id,
      channel: 'web',
      module: 'system',
      operation: 'create',
      recordRef: `integration:${ins.lastInsertRowid}`,
      changes: { name, application: body.application, allowAllCompanies, allowedCompanyIds },
      resultSummary: `Integração "${name}" criada com token ${tokenPrefix}…`,
      status: 'success',
    });

    res.status(201).json({
      integration: mapIntegrationRow(createdRow!),
      plainToken,
      warning: 'Guarde este token agora. Por segurança, ele não será exibido novamente.',
    });
  })
);

adminInt.patch(
  '/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    const row = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE id = ? AND owner_id = ?`,
      [id, req.user!.id]
    );
    if (!row) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const existing = mapIntegrationRow(row);
    if (existing.status === 'revoked') {
      res.status(400).json({ error: 'Integrações revogadas não podem ser reativadas. Crie ou rotacione uma nova.' });
      return;
    }

    const body = req.body || {};
    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
    const nextApp = typeof body.application === 'string' ? body.application.trim() : existing.application;
    const nextDesc = typeof body.description === 'string' ? body.description.trim() : existing.description;
    const nextStatus =
      body.status === 'active' || body.status === 'disabled' ? body.status : existing.status;
    const nextAllowAll =
      body.allowAllCompanies !== undefined ? Boolean(body.allowAllCompanies) : existing.allowAllCompanies;
    const nextCompanyIds = Array.isArray(body.allowedCompanyIds)
      ? body.allowedCompanyIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : existing.allowedCompanyIds;
    const nextPerms = body.permissions
      ? normalizePermissionsMap(body.permissions)
      : existing.permissions;
    const nextRate = body.rateLimitPerMin
      ? Math.min(600, Math.max(10, Number(body.rateLimitPerMin)))
      : existing.rateLimitPerMin;
    const nextExpires =
      body.expiresAt !== undefined
        ? typeof body.expiresAt === 'string' && body.expiresAt.trim()
          ? body.expiresAt.trim()
          : null
        : existing.expiresAt;

    await dataAdapter.execute(
      `UPDATE ai_integrations
       SET name = ?, application = ?, description = ?, status = ?,
           allow_all_companies = ?, allowed_company_ids_json = ?, permissions_json = ?,
           rate_limit_per_min = ?, expires_at = ?, updated_at = datetime('now')
       WHERE id = ? AND owner_id = ?`,
      [
        nextName,
        nextApp,
        nextDesc,
        nextStatus,
        nextAllowAll ? 1 : 0,
        JSON.stringify(nextCompanyIds),
        JSON.stringify(nextPerms),
        nextRate,
        nextExpires,
        id,
        req.user!.id,
      ]
    );

    const updatedRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE id = ?`,
      [id]
    );
    res.json({ integration: mapIntegrationRow(updatedRow!) });
  })
);

adminInt.post(
  '/:id/rotate',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    const row = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE id = ? AND owner_id = ?`,
      [id, req.user!.id]
    );
    if (!row) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }

    const { plainToken, tokenPrefix, tokenHash } = generateIntegrationToken();
    await dataAdapter.execute(
      `UPDATE ai_integrations
       SET token_prefix = ?, token_hash = ?, status = 'active', updated_at = datetime('now')
       WHERE id = ? AND owner_id = ?`,
      [tokenPrefix, tokenHash, id, req.user!.id]
    );

    const updatedRow = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE id = ?`,
      [id]
    );

    await recordAiAuditLog({
      ownerId: req.user!.id,
      channel: 'web',
      module: 'system',
      operation: 'critical',
      recordRef: `integration:${id}`,
      resultSummary: `Token da integração #${id} renovado (${tokenPrefix}…).`,
      status: 'success',
    });

    res.json({
      integration: mapIntegrationRow(updatedRow!),
      plainToken,
      warning: 'O token anterior foi invalidado imediatamente. Guarde o novo token agora.',
    });
  })
);

adminInt.post(
  '/:id/revoke',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    const existing = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT id, name FROM ai_integrations WHERE id = ? AND owner_id = ?`,
      [id, req.user!.id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }

    await dataAdapter.execute(
      `UPDATE ai_integrations SET status = 'revoked', updated_at = datetime('now') WHERE id = ? AND owner_id = ?`,
      [id, req.user!.id]
    );

    await recordAiAuditLog({
      ownerId: req.user!.id,
      channel: 'web',
      module: 'system',
      operation: 'critical',
      recordRef: `integration:${id}`,
      resultSummary: `Integração "${existing.name}" (#${id}) revogada permanentemente.`,
      status: 'success',
    });

    res.json({ revoked: true, id });
  })
);

adminInt.get(
  '/audit-logs',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const conds = ['owner_id = ?'];
    const params: (string | number)[] = [req.user!.id];

    if (req.query.companyId) {
      conds.push('company_id = ?');
      params.push(Number(req.query.companyId));
    }
    if (req.query.integrationId) {
      conds.push('integration_id = ?');
      params.push(Number(req.query.integrationId));
    }
    if (typeof req.query.module === 'string' && req.query.module.trim()) {
      conds.push('module = ?');
      params.push(req.query.module.trim());
    }
    if (typeof req.query.operation === 'string' && req.query.operation.trim()) {
      conds.push('operation = ?');
      params.push(req.query.operation.trim());
    }
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      conds.push('status = ?');
      params.push(req.query.status.trim());
    }
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 80));

    const logs = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT id, integration_id as "integrationId", integration_name as "integrationName",
              actor_name as "actorName", channel, company_id as "companyId",
              tool_name as "toolName", module, operation, record_ref as "recordRef",
              changes_json as "changesJson", result_summary as "resultSummary",
              status, error_message as "errorMessage", duration_ms as "durationMs",
              created_at as "createdAt"
       FROM ai_audit_logs
       WHERE ${conds.join(' AND ')}
       ORDER BY id DESC
       LIMIT ?`,
      [...params, limit]
    );

    res.json({ logs });
  })
);

// ---- HUMAN-IN-THE-LOOP (HITL) APPROVALS ----

adminInt.get(
  '/approvals',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const items = await listApprovalRequests(req.user!.id, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      companyId: req.query.companyId ? Number(req.query.companyId) : undefined,
    });
    res.json({ approvals: items });
  })
);

adminInt.post(
  '/approvals/:id/approve',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    try {
      const result = await approveAndExecuteProposal(
        req.user!,
        id,
        typeof req.body?.decisionNotes === 'string' ? req.body.decisionNotes : ''
      );
      res.json(result);
    } catch (err) {
      sendAiError(res, err);
    }
  })
);

adminInt.post(
  '/approvals/:id/reject',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    try {
      const result = await rejectProposal(
        req.user!,
        id,
        typeof req.body?.decisionNotes === 'string' ? req.body.decisionNotes : ''
      );
      res.json(result);
    } catch (err) {
      sendAiError(res, err);
    }
  })
);

// ---- EVENT WEBHOOKS ----

adminInt.get(
  '/webhooks',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT w.id, w.name, w.url, w.events_json as "eventsJson", w.company_id as "companyId",
              c.trade_name as "companyName", w.is_active as "isActive",
              w.last_triggered_at as "lastTriggeredAt", w.last_status_code as "lastStatusCode",
              w.created_at as "createdAt"
       FROM ai_webhooks w
       LEFT JOIN companies c ON c.id = w.company_id
       WHERE w.owner_id = ?
       ORDER BY w.id DESC`,
      [req.user!.id]
    );
    const deliveries = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT d.id, d.webhook_id as "webhookId", w.name as "webhookName",
              d.event_name as "eventName", d.company_id as "companyId",
              d.response_status as "responseStatus", d.success,
              d.error_message as "errorMessage", d.duration_ms as "durationMs",
              d.created_at as "createdAt"
       FROM ai_webhook_deliveries d
       LEFT JOIN ai_webhooks w ON w.id = d.webhook_id
       WHERE d.owner_id = ?
       ORDER BY d.id DESC
       LIMIT 40`,
      [req.user!.id]
    );

    res.json({
      availableEvents: WEBHOOK_EVENTS,
      webhooks: rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name || ''),
        url: String(r.url || ''),
        events: JSON.parse(String(r.eventsJson || '[]')) as string[],
        companyId: r.companyId ? Number(r.companyId) : null,
        companyName: r.companyName ? String(r.companyName) : null,
        isActive: Number(r.isActive) === 1,
        lastTriggeredAt: r.lastTriggeredAt ? String(r.lastTriggeredAt) : null,
        lastStatusCode: r.lastStatusCode !== null ? Number(r.lastStatusCode) : null,
        createdAt: String(r.createdAt || ''),
      })),
      deliveries: deliveries.map((d) => ({
        ...d,
        id: Number(d.id),
        webhookId: Number(d.webhookId),
        success: Number(d.success) === 1,
      })),
    });
  })
);

adminInt.post(
  '/webhooks',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const name = String(req.body?.name || '').trim();
    const url = String(req.body?.url || '').trim();
    const events = Array.isArray(req.body?.events) ? req.body.events.map(String) : [];
    const companyId = req.body?.companyId ? Number(req.body.companyId) : null;

    if (!name || !isValidWebhookUrl(url)) {
      res.status(400).json({ error: 'Informe um nome e uma URL HTTP/HTTPS válida para o webhook.' });
      return;
    }
    if (events.length === 0) {
      res.status(400).json({ error: 'Selecione pelo menos um evento para assinar.' });
      return;
    }

    const secretKey = generateWebhookSecret();
    const ins = await dataAdapter.execute(
      `INSERT INTO ai_webhooks (owner_id, name, url, secret_key, events_json, company_id, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [req.user!.id, name, url, secretKey, JSON.stringify(events), companyId]
    );

    res.status(201).json({
      id: Number(ins.lastInsertRowid),
      name,
      url,
      events,
      companyId,
      secretKey,
      warning: 'Guarde o segredo HMAC (X-BPH-Signature) para validar a autenticidade das entregas.',
    });
  })
);

adminInt.patch(
  '/webhooks/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    const isActive = req.body?.isActive ? 1 : 0;
    await dataAdapter.execute(
      `UPDATE ai_webhooks SET is_active = ? WHERE id = ? AND owner_id = ?`,
      [isActive, id, req.user!.id]
    );
    res.json({ id, isActive: isActive === 1 });
  })
);

adminInt.post(
  '/webhooks/:id/test',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    try {
      res.json(await sendTestWebhook(req.user!.id, id));
    } catch (err) {
      sendAiError(res, err);
    }
  })
);

adminInt.delete(
  '/webhooks/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    assertCanManageIntegrations(req);
    const id = parsePositiveInt(req.params.id, 'id');
    await dataAdapter.execute(
      `DELETE FROM ai_webhooks WHERE id = ? AND owner_id = ?`,
      [id, req.user!.id]
    );
    res.json({ deleted: true, id });
  })
);

aiApiV1Router.use('/integrations', adminInt);
