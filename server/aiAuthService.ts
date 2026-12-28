import crypto from 'crypto';
import type { NextFunction, Response } from 'express';
import { dataAdapter } from './dal/index.ts';
import { getUserById, verifySessionToken, type AuthRequest, type AuthUser } from './auth.ts';

export const AI_MODULES = [
  'companies',
  'entries',
  'indicators',
  'raiox',
  'simulations',
  'okrs',
  'bsc',
  'diagnostics',
  'followups',
  'reports',
  'mindmaps',
] as const;

export type AiModuleKey = (typeof AI_MODULES)[number];

export type AiActionKey = 'read' | 'create' | 'update' | 'simulate' | 'report' | 'critical';

export interface AiModulePermission {
  read: boolean;
  create: boolean;
  update: boolean;
  simulate: boolean;
  report: boolean;
  critical: boolean;
}

export type AiPermissionsMap = Record<AiModuleKey, AiModulePermission>;

export interface AiIntegrationRecord {
  id: number;
  ownerId: number;
  name: string;
  application: string;
  description: string;
  tokenPrefix: string;
  status: 'active' | 'disabled' | 'revoked';
  allowedCompanyIds: number[];
  allowAllCompanies: boolean;
  permissions: AiPermissionsMap;
  rateLimitPerMin: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiPrincipal {
  kind: 'user' | 'integration';
  ownerId: number;
  actorName: string;
  user: AuthUser;
  integration?: AiIntegrationRecord;
  channel: 'api' | 'mcp' | 'cli' | 'web';
}

export interface AiRequest extends AuthRequest {
  aiPrincipal?: AiPrincipal;
}

export class AiServiceError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const AI_MODULE_LABELS: Record<AiModuleKey, string> = {
  companies: 'Empresas',
  entries: 'Lançamentos Mensais',
  indicators: 'Indicadores',
  raiox: 'Raio-X Empresarial',
  simulations: 'Simulações',
  okrs: 'OKRs & Metas',
  bsc: 'Balanced Scorecard (BSC)',
  diagnostics: 'Diagnósticos',
  followups: 'Acompanhamentos & Planos de Ação',
  reports: 'Relatórios',
  mindmaps: 'Mapas Mentais',
};

export function createDefaultModulePermission(readOnly = true): AiModulePermission {
  return {
    read: true,
    create: !readOnly,
    update: !readOnly,
    simulate: true,
    report: true,
    critical: false,
  };
}

export function buildDefaultPermissions(readOnly = true): AiPermissionsMap {
  const map = {} as AiPermissionsMap;
  for (const mod of AI_MODULES) {
    map[mod] = createDefaultModulePermission(readOnly);
  }
  return map;
}

export function normalizePermissionsMap(raw: unknown): AiPermissionsMap {
  const base = buildDefaultPermissions(true);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, Partial<AiModulePermission>>;
  for (const mod of AI_MODULES) {
    const entry = obj[mod];
    if (entry && typeof entry === 'object') {
      base[mod] = {
        read: Boolean(entry.read),
        create: Boolean(entry.create),
        update: Boolean(entry.update),
        simulate: Boolean(entry.simulate ?? entry.read),
        report: Boolean(entry.report ?? entry.read),
        critical: Boolean(entry.critical),
      };
    }
  }
  return base;
}

export function generateIntegrationToken(): {
  plainToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const randomPart = crypto.randomBytes(24).toString('hex');
  const plainToken = `bph_int_${randomPart}`;
  const tokenPrefix = plainToken.slice(0, 16);
  const tokenHash = hashIntegrationToken(plainToken);
  return { plainToken, tokenPrefix, tokenHash };
}

export function hashIntegrationToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapIntegrationRow(row: Record<string, unknown>): AiIntegrationRecord {
  const rawCompanies = parseJsonSafe<unknown[]>(row.allowed_company_ids_json, []);
  const allowedCompanyIds = rawCompanies
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  const rawPerms = parseJsonSafe<unknown>(row.permissions_json, {});

  return {
    id: Number(row.id),
    ownerId: Number(row.owner_id),
    name: String(row.name || ''),
    application: String(row.application || 'custom'),
    description: String(row.description || ''),
    tokenPrefix: String(row.token_prefix || ''),
    status: (String(row.status || 'active') as 'active' | 'disabled' | 'revoked'),
    allowedCompanyIds,
    allowAllCompanies: Number(row.allow_all_companies) === 1,
    permissions: normalizePermissionsMap(rawPerms),
    rateLimitPerMin: Math.max(10, Number(row.rate_limit_per_min) || 120),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
    createdByName: String(row.created_by_name || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

// Lightweight sliding-window rate limiter per integration ID
const rateWindowMap = new Map<string, { count: number; windowStart: number }>();

function checkRateLimit(key: string, limitPerMin: number): boolean {
  const now = Date.now();
  const entry = rateWindowMap.get(key);
  if (!entry || now - entry.windowStart >= 60_000) {
    rateWindowMap.set(key, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= limitPerMin) {
    return false;
  }
  entry.count += 1;
  return true;
}

const SENSITIVE_KEY_RE = /pass|secret|token|apikey|api_key|authorization|hash/i;

export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('bph_int_')) return `${value.slice(0, 12)}***`;
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeForAudit(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitizeForAudit(v, depth + 1);
    }
  }
  return out;
}

export async function recordAiAuditLog(params: {
  principal?: AiPrincipal | null;
  ownerId?: number;
  channel: 'api' | 'mcp' | 'cli' | 'web';
  companyId?: number | null;
  toolName?: string;
  module: string;
  operation: string;
  recordRef?: string;
  changes?: unknown;
  resultSummary?: string;
  status: 'success' | 'error' | 'denied';
  errorMessage?: string;
  durationMs?: number;
}): Promise<void> {
  const ownerId = params.principal?.ownerId ?? params.ownerId;
  if (!ownerId) return;
  try {
    await dataAdapter.execute(
      `INSERT INTO ai_audit_logs (
        owner_id, integration_id, integration_name, actor_name, channel,
        company_id, tool_name, module, operation, record_ref,
        changes_json, result_summary, status, error_message, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ownerId,
        params.principal?.integration?.id ?? null,
        params.principal?.integration?.name ?? (params.principal ? 'Sessão do Usuário' : 'Anônimo'),
        params.principal?.actorName ?? 'Sistema',
        params.channel,
        params.companyId ?? null,
        params.toolName ?? '',
        params.module,
        params.operation,
        params.recordRef ?? '',
        JSON.stringify(sanitizeForAudit(params.changes ?? {})),
        (params.resultSummary ?? '').slice(0, 400),
        params.status,
        (params.errorMessage ?? '').slice(0, 400),
        Math.max(0, Math.round(params.durationMs ?? 0)),
      ]
    );
  } catch (err) {
    console.error('[AI Audit] Failed to write audit log:', err);
  }
}

function extractRawCredential(req: AuthRequest): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice('Bearer '.length).trim();
    if (t) return t;
  }
  const apiKey = req.headers['x-api-key'];
  if (typeof apiKey === 'string' && apiKey.trim()) {
    return apiKey.trim();
  }
  return null;
}

export async function authenticateAiRequest(
  req: AiRequest,
  channel: 'api' | 'mcp' | 'cli' | 'web' = 'api'
): Promise<AiPrincipal> {
  const rawToken = extractRawCredential(req);
  if (!rawToken) {
    throw new AiServiceError(
      401,
      'UNAUTHORIZED',
      'Credencial ausente. Envie Authorization: Bearer <token> ou X-API-Key: <token>.'
    );
  }

  // 1. Dedicated Integration Token (bph_int_...)
  if (rawToken.startsWith('bph_int_')) {
    const hash = hashIntegrationToken(rawToken);
    const row = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM ai_integrations WHERE token_hash = ?`,
      [hash]
    );
    if (!row) {
      throw new AiServiceError(401, 'INVALID_TOKEN', 'Token de integração inválido.');
    }
    const integration = mapIntegrationRow(row);
    if (integration.status === 'revoked') {
      throw new AiServiceError(401, 'TOKEN_REVOKED', 'Esta integração foi revogada.');
    }
    if (integration.status === 'disabled') {
      throw new AiServiceError(403, 'INTEGRATION_DISABLED', 'Esta integração está desativada.');
    }
    if (integration.expiresAt) {
      const expMs = Date.parse(integration.expiresAt);
      if (Number.isFinite(expMs) && expMs < Date.now()) {
        throw new AiServiceError(401, 'TOKEN_EXPIRED', 'Token de integração expirado. Renove-o na Central de Integrações e IA.');
      }
    }

    if (!checkRateLimit(`int:${integration.id}`, integration.rateLimitPerMin)) {
      throw new AiServiceError(
        429,
        'RATE_LIMITED',
        `Limite de requisições excedido (${integration.rateLimitPerMin}/min).`
      );
    }

    const ownerUser = await getUserById(integration.ownerId);
    if (!ownerUser || !ownerUser.isActive) {
      throw new AiServiceError(401, 'OWNER_INACTIVE', 'Usuário proprietário da integração inativo.');
    }

    await dataAdapter.execute(
      `UPDATE ai_integrations SET last_used_at = datetime('now') WHERE id = ?`,
      [integration.id]
    );

    const detectedChannel: 'api' | 'mcp' | 'cli' | 'web' =
      req.headers['x-client-channel'] === 'cli' ? 'cli' : channel;

    return {
      kind: 'integration',
      ownerId: ownerUser.id,
      actorName: `${integration.name} (${ownerUser.name})`,
      user: ownerUser,
      integration,
      channel: detectedChannel,
    };
  }

  // 2. Standard User Session Token (JWT-like HMAC token from /api/auth/login)
  const payload = verifySessionToken(rawToken);
  if (!payload) {
    throw new AiServiceError(401, 'INVALID_SESSION', 'Sessão inválida ou expirada.');
  }
  const user = await getUserById(payload.uid);
  if (!user || !user.isActive) {
    throw new AiServiceError(401, 'USER_INACTIVE', 'Usuário inativo ou não encontrado.');
  }

  if (!checkRateLimit(`usr:${user.id}`, 240)) {
    throw new AiServiceError(429, 'RATE_LIMITED', 'Limite de requisições excedido.');
  }

  const detectedChannel: 'api' | 'mcp' | 'cli' | 'web' =
    req.headers['x-client-channel'] === 'cli' ? 'cli' : channel;

  return {
    kind: 'user',
    ownerId: user.id,
    actorName: user.name,
    user,
    channel: detectedChannel,
  };
}

export function requireAiAuth(channel: 'api' | 'mcp' | 'cli' | 'web' = 'api') {
  return async (req: AiRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const principal = await authenticateAiRequest(req, channel);
      req.aiPrincipal = principal;
      req.user = principal.user;
      next();
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(401).json({ error: 'Falha de autenticação.', code: 'UNAUTHORIZED' });
    }
  };
}

/**
 * Enforces:
 * 1. Module + action permission (least privilege, read vs write vs simulate vs report vs critical)
 * 2. Company ownership (owner_id === principal.ownerId)
 * 3. Integration company allowlist (allowAllCompanies OR companyId in allowedCompanyIds)
 */
export async function assertAiAccess(
  principal: AiPrincipal,
  module: AiModuleKey,
  action: AiActionKey,
  companyId?: number | null
): Promise<void> {
  // Block client/viewer accounts from write/critical operations
  if (
    principal.kind === 'user' &&
    (principal.user.role === 'CLIENT' || principal.user.role === 'VIEWER') &&
    action !== 'read' &&
    action !== 'report'
  ) {
    throw new AiServiceError(
      403,
      'FORBIDDEN_ROLE',
      'Seu perfil possui acesso somente leitura para esta operação.'
    );
  }

  if (principal.kind === 'integration' && principal.integration) {
    const modPerm = principal.integration.permissions[module];
    if (!modPerm || !modPerm[action]) {
      throw new AiServiceError(
        403,
        'PERMISSION_DENIED',
        `Integração "${principal.integration.name}" não possui permissão de "${action}" no módulo "${AI_MODULE_LABELS[module]}".`
      );
    }

    if (companyId !== undefined && companyId !== null) {
      if (
        !principal.integration.allowAllCompanies &&
        !principal.integration.allowedCompanyIds.includes(companyId)
      ) {
        throw new AiServiceError(
          403,
          'COMPANY_NOT_AUTHORIZED',
          `Integração "${principal.integration.name}" não tem autorização para acessar a empresa #${companyId}.`
        );
      }
    }
  }

  if (companyId !== undefined && companyId !== null) {
    const owned = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM companies WHERE id = ? AND owner_id = ?`,
      [companyId, principal.ownerId]
    );
    if (!owned) {
      throw new AiServiceError(
        404,
        'COMPANY_NOT_FOUND',
        `Empresa #${companyId} não encontrada ou não pertence à sua conta.`
      );
    }
  }
}

export function getAuthorizedCompanyFilter(principal: AiPrincipal): {
  allowAll: boolean;
  allowedIds: number[];
} {
  if (principal.kind === 'user') {
    if (principal.user.role === 'CLIENT' && principal.user.clientCompanyId) {
      return { allowAll: false, allowedIds: [principal.user.clientCompanyId] };
    }
    return { allowAll: true, allowedIds: [] };
  }
  const intg = principal.integration!;
  return {
    allowAll: intg.allowAllCompanies,
    allowedIds: intg.allowedCompanyIds,
  };
}

export async function lookupIdempotency(
  ownerId: number,
  key: string | undefined,
  method: string,
  path: string
): Promise<{ statusCode: number; body: unknown } | null> {
  if (!key || !key.trim()) return null;
  const row = await dataAdapter.queryOne<{ status_code: number; response_json: string }>(
    `SELECT status_code, response_json FROM ai_idempotency_keys
     WHERE owner_id = ? AND idempotency_key = ? AND method = ? AND path = ?`,
    [ownerId, key.trim(), method.toUpperCase(), path]
  );
  if (!row) return null;
  return {
    statusCode: Number(row.status_code) || 200,
    body: parseJsonSafe(row.response_json, {}),
  };
}

export async function storeIdempotency(
  ownerId: number,
  key: string | undefined,
  method: string,
  path: string,
  statusCode: number,
  body: unknown
): Promise<void> {
  if (!key || !key.trim()) return;
  try {
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO ai_idempotency_keys (owner_id, idempotency_key, method, path, status_code, response_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [ownerId, key.trim(), method.toUpperCase(), path, statusCode, JSON.stringify(body)]
    );
  } catch {
    // Ignore race condition on duplicate key
  }
}
