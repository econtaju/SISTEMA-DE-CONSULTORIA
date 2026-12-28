import crypto from 'crypto';
import { dataAdapter } from './dal/index.ts';
import type { AuthUser } from './auth.ts';
import {
  AiServiceError,
  assertAiAccess,
  recordAiAuditLog,
  type AiModuleKey,
  type AiPrincipal,
} from './aiAuthService.ts';
import * as aiService from './aiPlatformService.ts';

export const WEBHOOK_EVENTS = [
  { id: 'indicator.out_of_target', label: 'Indicador fora da meta' },
  { id: 'entry.upserted', label: 'Lançamento mensal salvo' },
  { id: 'action.created', label: 'Nova ação 5W2H criada' },
  { id: 'action.updated', label: 'Ação 5W2H atualizada' },
  { id: 'okr.updated', label: 'OKR / Meta atualizada' },
  { id: 'meeting.created', label: 'Acompanhamento registrado' },
  { id: 'approval.requested', label: 'Nova proposta IA aguardando aprovação' },
  { id: 'approval.decided', label: 'Proposta IA aprovada ou rejeitada' },
  { id: 'webhook.test', label: 'Teste manual de Webhook' },
] as const;

export type WebhookEventId = (typeof WEBHOOK_EVENTS)[number]['id'];

export const PROPOSAL_ACTION_TYPES = [
  'create_action_plan',
  'create_objective',
  'update_goal_target',
  'upsert_entry',
  'create_diagnostic',
  'update_raiox',
] as const;

export type ProposalActionType = (typeof PROPOSAL_ACTION_TYPES)[number];

const ACTION_TO_MODULE: Record<ProposalActionType, AiModuleKey> = {
  create_action_plan: 'followups',
  create_objective: 'okrs',
  update_goal_target: 'okrs',
  upsert_entry: 'entries',
  create_diagnostic: 'diagnostics',
  update_raiox: 'raiox',
};

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(20).toString('hex')}`;
}

export function signWebhookPayload(secret: string, bodyJson: string): string {
  const digest = crypto.createHmac('sha256', secret).update(bodyJson, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

export function isValidWebhookUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function deliverSingleWebhook(
  ownerId: number,
  hook: { id: number; url: string; secret_key: string },
  eventName: WebhookEventId,
  companyId: number | null,
  data: unknown
): Promise<{ success: boolean; responseStatus: number | null; errorMessage: string; durationMs: number }> {
  const startedAt = Date.now();
  const envelope = {
    event: eventName,
    timestamp: new Date().toISOString(),
    companyId,
    data,
  };
  const bodyStr = JSON.stringify(envelope);
  const signature = signWebhookPayload(hook.secret_key, bodyStr);

  let responseStatus: number | null = null;
  let success = false;
  let errorMessage = '';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BPH-Event': eventName,
          'X-BPH-Signature': signature,
        },
        body: bodyStr,
        signal: controller.signal,
      });
      responseStatus = res.status;
      success = res.ok;
      if (!res.ok) {
        errorMessage = `HTTP ${res.status}`;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Falha de conexão ao entregar webhook.';
  }

  const durationMs = Date.now() - startedAt;

  await dataAdapter.execute(
    `UPDATE ai_webhooks SET last_triggered_at = datetime('now'), last_status_code = ? WHERE id = ?`,
    [responseStatus, hook.id]
  );

  await dataAdapter.execute(
    `INSERT INTO ai_webhook_deliveries (
      owner_id, webhook_id, event_name, company_id, payload_json,
      response_status, success, error_message, duration_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ownerId,
      hook.id,
      eventName,
      companyId,
      bodyStr.slice(0, 4000),
      responseStatus,
      success ? 1 : 0,
      errorMessage.slice(0, 300),
      durationMs,
    ]
  );

  return { success, responseStatus, errorMessage, durationMs };
}

/**
 * Dispatches an event to all active webhooks subscribed to `eventName` (and matching company scope).
 * Runs safely without throwing to callers.
 */
export async function dispatchWebhookEvent(
  ownerId: number,
  eventName: WebhookEventId,
  companyId: number | null,
  data: unknown
): Promise<number> {
  try {
    const hooks = await dataAdapter.queryAll<{
      id: number;
      url: string;
      secret_key: string;
      events_json: string;
      company_id: number | null;
    }>(
      `SELECT id, url, secret_key, events_json, company_id
       FROM ai_webhooks
       WHERE owner_id = ? AND is_active = 1`,
      [ownerId]
    );

    const matching = hooks.filter((h) => {
      if (h.company_id !== null && companyId !== null && Number(h.company_id) !== companyId) {
        return false;
      }
      const events = parseJsonSafe<string[]>(h.events_json, []);
      return events.includes(eventName) || events.includes('*');
    });

    await Promise.all(
      matching.map((h) => deliverSingleWebhook(ownerId, h, eventName, companyId, data))
    );
    return matching.length;
  } catch (err) {
    console.error('[AI Webhook Dispatch Error]', err);
    return 0;
  }
}

export async function sendTestWebhook(ownerId: number, webhookId: number) {
  const hook = await dataAdapter.queryOne<{
    id: number;
    name: string;
    url: string;
    secret_key: string;
    company_id: number | null;
  }>(
    `SELECT id, name, url, secret_key, company_id FROM ai_webhooks WHERE id = ? AND owner_id = ?`,
    [webhookId, ownerId]
  );
  if (!hook) {
    throw new AiServiceError(404, 'WEBHOOK_NOT_FOUND', 'Webhook não encontrado.');
  }
  const delivery = await deliverSingleWebhook(
    ownerId,
    hook,
    'webhook.test',
    hook.company_id ? Number(hook.company_id) : null,
    { message: `Evento de teste enviado pelo BPH Consultoria para "${hook.name}".` }
  );
  return { webhookId: hook.id, ...delivery };
}

// ============================================================================
// HUMAN-IN-THE-LOOP (HITL) APPROVAL QUEUE
// ============================================================================

export async function createApprovalProposal(
  principal: AiPrincipal,
  companyId: number,
  input: {
    actionType: ProposalActionType;
    title: string;
    rationale?: string;
    payload: Record<string, unknown>;
  }
) {
  const mod = ACTION_TO_MODULE[input.actionType];
  if (!mod) {
    throw new AiServiceError(400, 'INVALID_ACTION_TYPE', 'Tipo de operação proposta inválido.');
  }
  // Any integration with at least READ access to the company can propose an action for human approval!
  await assertAiAccess(principal, 'companies', 'read', companyId);

  const title = input.title.trim();
  if (!title) {
    throw new AiServiceError(400, 'VALIDATION_ERROR', 'Título da proposta é obrigatório.');
  }

  const res = await dataAdapter.execute(
    `INSERT INTO ai_approval_requests (
      owner_id, integration_id, integration_name, company_id,
      module, action_type, title, rationale, payload_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [
      principal.ownerId,
      principal.integration?.id ?? null,
      principal.integration?.name ?? principal.actorName,
      companyId,
      mod,
      input.actionType,
      title,
      (input.rationale || '').trim(),
      JSON.stringify(input.payload || {}),
    ]
  );

  const proposalId = Number(res.lastInsertRowid);

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: mod,
    operation: 'critical',
    recordRef: `proposal:${proposalId}`,
    changes: { actionType: input.actionType, title, payload: input.payload },
    resultSummary: `Proposta #${proposalId} ("${title}") enviada para aprovação humana.`,
    status: 'success',
  });

  await dispatchWebhookEvent(principal.ownerId, 'approval.requested', companyId, {
    proposalId,
    actionType: input.actionType,
    title,
    rationale: input.rationale || '',
    proposedBy: principal.actorName,
  });

  return {
    id: proposalId,
    companyId,
    module: mod,
    actionType: input.actionType,
    title,
    status: 'pending',
    message: 'Proposta registrada na fila de aprovação (Integrações e IA → Aprovações).',
  };
}

export async function listApprovalRequests(
  ownerId: number,
  opts: { status?: string; companyId?: number } = {}
) {
  const conds = ['ar.owner_id = ?'];
  const params: (string | number)[] = [ownerId];
  if (opts.status && opts.status !== 'all') {
    conds.push('ar.status = ?');
    params.push(opts.status);
  }
  if (opts.companyId) {
    conds.push('ar.company_id = ?');
    params.push(opts.companyId);
  }

  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT ar.id, ar.integration_id as "integrationId", ar.integration_name as "integrationName",
            ar.company_id as "companyId", c.trade_name as "companyName",
            ar.module, ar.action_type as "actionType", ar.title, ar.rationale,
            ar.payload_json as "payloadJson", ar.status, ar.decision_notes as "decisionNotes",
            ar.decided_by_name as "decidedByName", ar.decided_at as "decidedAt",
            ar.execution_result_json as "executionResultJson", ar.created_at as "createdAt"
     FROM ai_approval_requests ar
     LEFT JOIN companies c ON c.id = ar.company_id
     WHERE ${conds.join(' AND ')}
     ORDER BY CASE WHEN ar.status = 'pending' THEN 0 ELSE 1 END, ar.id DESC
     LIMIT 100`,
    params
  );

  return rows.map((r) => ({
    id: Number(r.id),
    integrationId: r.integrationId ? Number(r.integrationId) : null,
    integrationName: String(r.integrationName || ''),
    companyId: Number(r.companyId),
    companyName: String(r.companyName || `Empresa #${r.companyId}`),
    module: String(r.module || ''),
    actionType: String(r.actionType || '') as ProposalActionType,
    title: String(r.title || ''),
    rationale: String(r.rationale || ''),
    payload: parseJsonSafe<Record<string, unknown>>(r.payloadJson, {}),
    status: String(r.status || 'pending') as 'pending' | 'approved' | 'rejected' | 'failed',
    decisionNotes: String(r.decisionNotes || ''),
    decidedByName: String(r.decidedByName || ''),
    decidedAt: r.decidedAt ? String(r.decidedAt) : null,
    executionResult: parseJsonSafe<unknown>(r.executionResultJson, null),
    createdAt: String(r.createdAt || ''),
  }));
}

export async function approveAndExecuteProposal(
  user: AuthUser,
  proposalId: number,
  decisionNotes = ''
) {
  const row = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT * FROM ai_approval_requests WHERE id = ? AND owner_id = ?`,
    [proposalId, user.id]
  );
  if (!row) {
    throw new AiServiceError(404, 'PROPOSAL_NOT_FOUND', 'Proposta de aprovação não encontrada.');
  }
  if (row.status !== 'pending') {
    throw new AiServiceError(400, 'PROPOSAL_ALREADY_DECIDED', `Esta proposta já está com status "${row.status}".`);
  }

  const companyId = Number(row.company_id);
  const actionType = String(row.action_type) as ProposalActionType;
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});

  const approvingPrincipal: AiPrincipal = {
    kind: 'user',
    ownerId: user.id,
    actorName: `${user.name} (Aprovação HITL #${proposalId})`,
    user,
    channel: 'web',
  };

  let executionResult: unknown = null;
  try {
    if (actionType === 'create_action_plan') {
      executionResult = await aiService.createActionPlan(approvingPrincipal, companyId, {
        title: String(payload.title || row.title),
        who: typeof payload.who === 'string' ? payload.who : undefined,
        dueDate: typeof payload.dueDate === 'string' ? payload.dueDate : undefined,
        why: typeof payload.why === 'string' ? payload.why : undefined,
        how: typeof payload.how === 'string' ? payload.how : undefined,
        priority: typeof payload.priority === 'string' ? payload.priority : 'alta',
        objectiveId: payload.objectiveId ? Number(payload.objectiveId) : null,
        goalId: payload.goalId ? Number(payload.goalId) : null,
      });
    } else if (actionType === 'create_objective') {
      executionResult = await aiService.createObjective(approvingPrincipal, companyId, {
        name: String(payload.name || row.title),
        perspective: typeof payload.perspective === 'string' ? payload.perspective : 'financeira',
        description: typeof payload.description === 'string' ? payload.description : undefined,
        ownerName: typeof payload.ownerName === 'string' ? payload.ownerName : undefined,
        dueDate: typeof payload.dueDate === 'string' ? payload.dueDate : undefined,
      });
    } else if (actionType === 'update_goal_target') {
      const goalId = Number(payload.goalId);
      executionResult = await aiService.updateKeyResultProgress(approvingPrincipal, companyId, goalId, {
        currentValue: payload.currentValue !== undefined ? Number(payload.currentValue) : undefined,
        targetValue: payload.targetValue !== undefined ? Number(payload.targetValue) : undefined,
        status: typeof payload.status === 'string' ? payload.status : undefined,
        reason: decisionNotes || `Aprovado via HITL #${proposalId}`,
      });
    } else if (actionType === 'upsert_entry') {
      executionResult = await aiService.upsertMonthlyEntry(approvingPrincipal, companyId, {
        indicatorCode: typeof payload.indicatorCode === 'string' ? payload.indicatorCode : undefined,
        indicatorId: payload.indicatorId ? Number(payload.indicatorId) : undefined,
        year: Number(payload.year || new Date().getFullYear()),
        month: Number(payload.month || new Date().getMonth() + 1),
        value: Number(payload.value),
        notes: typeof payload.notes === 'string' ? payload.notes : `Aprovado HITL #${proposalId}`,
      });
    } else if (actionType === 'create_diagnostic') {
      executionResult = await aiService.createDiagnostic(approvingPrincipal, companyId, {
        title: String(payload.title || row.title),
        area: typeof payload.area === 'string' ? payload.area : 'Financeiro',
        cause: typeof payload.cause === 'string' ? payload.cause : undefined,
        gravity: payload.gravity ? Number(payload.gravity) : 3,
        urgency: payload.urgency ? Number(payload.urgency) : 3,
        impact: payload.impact ? Number(payload.impact) : 3,
      });
    } else if (actionType === 'update_raiox') {
      executionResult = await aiService.updateRaioX(approvingPrincipal, companyId, payload);
    }

    await dataAdapter.execute(
      `UPDATE ai_approval_requests
       SET status = 'approved', decision_notes = ?, decided_by_name = ?,
           decided_at = datetime('now'), execution_result_json = ?
       WHERE id = ? AND owner_id = ?`,
      [decisionNotes, user.name, JSON.stringify(executionResult), proposalId, user.id]
    );

    await dispatchWebhookEvent(user.id, 'approval.decided', companyId, {
      proposalId,
      decision: 'approved',
      decidedBy: user.name,
      executionResult,
    });

    return { id: proposalId, status: 'approved', executionResult };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro ao executar proposta aprovada.';
    await dataAdapter.execute(
      `UPDATE ai_approval_requests
       SET status = 'failed', decision_notes = ?, decided_by_name = ?, decided_at = datetime('now')
       WHERE id = ? AND owner_id = ?`,
      [errMsg, user.name, proposalId, user.id]
    );
    throw err;
  }
}

export async function rejectProposal(user: AuthUser, proposalId: number, decisionNotes = '') {
  const row = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT id, company_id, status, title FROM ai_approval_requests WHERE id = ? AND owner_id = ?`,
    [proposalId, user.id]
  );
  if (!row) {
    throw new AiServiceError(404, 'PROPOSAL_NOT_FOUND', 'Proposta de aprovação não encontrada.');
  }
  if (row.status !== 'pending') {
    throw new AiServiceError(400, 'PROPOSAL_ALREADY_DECIDED', `Esta proposta já está com status "${row.status}".`);
  }

  await dataAdapter.execute(
    `UPDATE ai_approval_requests
     SET status = 'rejected', decision_notes = ?, decided_by_name = ?, decided_at = datetime('now')
     WHERE id = ? AND owner_id = ?`,
    [decisionNotes, user.name, proposalId, user.id]
  );

  await recordAiAuditLog({
    ownerId: user.id,
    channel: 'web',
    companyId: Number(row.company_id),
    module: 'system',
    operation: 'critical',
    recordRef: `proposal:${proposalId}`,
    resultSummary: `Proposta #${proposalId} ("${row.title}") rejeitada por ${user.name}.`,
    status: 'success',
  });

  await dispatchWebhookEvent(user.id, 'approval.decided', Number(row.company_id), {
    proposalId,
    decision: 'rejected',
    decidedBy: user.name,
    decisionNotes,
  });

  return { id: proposalId, status: 'rejected' };
}
