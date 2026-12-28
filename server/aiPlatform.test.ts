import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bph-ai-platform-test-'));
process.env.BPH_DB_CLIENT = 'sqlite';
process.env.BPH_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.BPH_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.SINGLE_USER_MODE = 'false';
process.env.SESSION_SECRET = 'test-secret-ai-platform-12345';

const { createApiApp, ensureDatabaseInitialized } = await import('./app.ts');
const { dataAdapter } = await import('./dal/index.ts');
const { createSessionToken, hashSecret } = await import('./auth.ts');
const { sanitizeForAudit } = await import('./aiAuthService.ts');
const { parseCliArgs } = await import('../cli/consultoria.ts');

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApiApp>['listen']>;
let ownerId = 0;
let userToken = '';
let companyAId = 0;
let companyBId = 0;

test.before(async () => {
  await ensureDatabaseInitialized();
  const app = createApiApp();
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  // Use seeded master admin user if present, else create one
  const existingAdmin = await dataAdapter.queryOne<{ id: number }>(
    `SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1`
  );
  if (existingAdmin) {
    ownerId = Number(existingAdmin.id);
  } else {
    const uRes = await dataAdapter.execute(
      `INSERT INTO users (name, email, password_hash, recovery_hash, role, is_active) VALUES (?, ?, ?, ?, 'ADMIN', 1)`,
      ['Consultor Teste', 'ia-test@bph.local', hashSecret('Senha123!'), hashSecret('Rec123!')]
    );
    ownerId = Number(uRes.lastInsertRowid);
  }
  userToken = createSessionToken(ownerId, 'ADMIN');

  const cARes = await dataAdapter.execute(
    `INSERT INTO companies (owner_id, legal_name, trade_name, cnpj, segment, status) VALUES (?, ?, ?, ?, ?, 'ativo')`,
    [ownerId, 'Alpha Ltda', 'Empresa Alpha', '11.111.111/0001-11', 'Varejo']
  );
  companyAId = Number(cARes.lastInsertRowid);

  const cBRes = await dataAdapter.execute(
    `INSERT INTO companies (owner_id, legal_name, trade_name, cnpj, segment, status) VALUES (?, ?, ?, ?, ?, 'ativo')`,
    [ownerId, 'Beta SA', 'Empresa Beta', '22.222.222/0001-22', 'Indústria']
  );
  companyBId = Number(cBRes.lastInsertRowid);

  await dataAdapter.execute(
    `INSERT INTO indicators (company_id, code, name, unit, type, formula, target_value, direction) VALUES (?, 'FAT', 'Faturamento', 'currency', 'manual', '', 100000, 'higher_better')`,
    [companyAId]
  );
  await dataAdapter.execute(
    `INSERT INTO indicators (company_id, code, name, unit, type, formula, target_value, direction) VALUES (?, 'LUCRO_EST', 'Lucro Estimado 20%', 'currency', 'calculated', '{FAT} * 0.2', 20000, 'higher_better')`,
    [companyAId]
  );
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await dataAdapter.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function apiJson(urlPath: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body, headers: res.headers };
}

test('API v1 health & OpenAPI 3.1 metadata respond without auth', async () => {
  const health = await apiJson('/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const spec = await apiJson('/api/v1/openapi.json');
  assert.equal(spec.status, 200);
  assert.equal(spec.body.openapi, '3.1.0');
  assert.ok(spec.body.paths['/companies/{companyId}/context']);
});

test('Authentication rejects missing and invalid tokens cleanly', async () => {
  const noAuth = await apiJson('/api/v1/companies');
  assert.equal(noAuth.status, 401);

  const badAuth = await apiJson('/api/v1/companies', {
    headers: { Authorization: 'Bearer bph_int_invalidtoken1234567890' },
  });
  assert.equal(badAuth.status, 401);
});

test('Integration Hub creates scoped read-only token, enforces company isolation & blocks unauthorized writes', async () => {
  // Create read-only integration restricted ONLY to companyAId
  const created = await apiJson('/api/integrations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({
      name: 'Agente Leitura Alpha',
      application: 'claude_code',
      allowAllCompanies: false,
      allowedCompanyIds: [companyAId],
    }),
  });
  assert.equal(created.status, 201);
  const tokenA: string = created.body.plainToken;
  const intId: number = created.body.integration.id;
  assert.ok(tokenA.startsWith('bph_int_'));

  // Can list companies -> ONLY sees companyAId
  const listRes = await apiJson('/api/v1/companies', {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.items.length, 1);
  assert.equal(listRes.body.items[0].id, companyAId);

  // Cannot access companyBId (strict isolation)
  const deniedCompany = await apiJson(`/api/v1/companies/${companyBId}/context`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(deniedCompany.status, 403);
  assert.equal(deniedCompany.body.code, 'COMPANY_NOT_AUTHORIZED');

  // Cannot create action with read-only token
  const deniedWrite = await apiJson(`/api/v1/companies/${companyAId}/actions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ title: 'Ação bloqueada' }),
  });
  assert.equal(deniedWrite.status, 403);
  assert.equal(deniedWrite.body.code, 'PERMISSION_DENIED');

  // Revoke token -> immediate 401
  const revoked = await apiJson(`/api/integrations/${intId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(revoked.status, 200);

  const afterRevoke = await apiJson('/api/v1/companies', {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(afterRevoke.status, 401);
  assert.equal(afterRevoke.body.code, 'TOKEN_REVOKED');
});

test('Authorized write token supports entries recalculation, ad-hoc simulations without altering real data, OKRs, idempotency, and duplicate guard', async () => {
  const fullPerms: Record<string, Record<string, boolean>> = {};
  for (const m of ['companies', 'entries', 'indicators', 'raiox', 'simulations', 'okrs', 'bsc', 'diagnostics', 'followups', 'reports', 'mindmaps']) {
    fullPerms[m] = { read: true, create: true, update: true, simulate: true, report: true, critical: false };
  }
  const created = await apiJson('/api/integrations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({
      name: 'Agente Operacional Completo',
      application: 'chatgpt',
      allowAllCompanies: true,
      permissions: fullPerms,
    }),
  });
  const opToken: string = created.body.plainToken;

  // 1. Create monthly entry for FAT -> automatically recalculates LUCRO_EST = 20000
  const entryRes = await apiJson(`/api/v1/companies/${companyAId}/entries`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}`, 'Idempotency-Key': 'entry-fat-2026-11' },
    body: JSON.stringify({ indicatorCode: 'FAT', year: 2026, month: 11, value: 100000 }),
  });
  assert.equal(entryRes.status, 200);
  assert.equal(entryRes.body.recalculated, true);

  // Replay with same Idempotency-Key returns cached response
  const replayRes = await apiJson(`/api/v1/companies/${companyAId}/entries`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}`, 'Idempotency-Key': 'entry-fat-2026-11' },
    body: JSON.stringify({ indicatorCode: 'FAT', year: 2026, month: 11, value: 100000 }),
  });
  assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');

  // Verify calculated indicator LUCRO_EST = 20000
  const indRes = await apiJson(`/api/v1/companies/${companyAId}/indicators?year=2026`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  const lucro = indRes.body.items.find((i: { code: string }) => i.code === 'LUCRO_EST');
  assert.equal(lucro.latestValue, 20000);

  // 2. Execute ad-hoc simulation (+20% FAT) without modifying real data
  const simRes = await apiJson(`/api/v1/companies/${companyAId}/simulations/run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      baseYear: 2026,
      baseMonth: 11,
      adjustments: [{ indicatorCode: 'FAT', mode: 'delta_pct', value: 20 }],
    }),
  });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.body.realDataModified, false);
  const simFat = simRes.body.impactedIndicators.find((i: { code: string }) => i.code === 'FAT');
  assert.equal(simFat.simulatedValue, 120000);

  // Confirm real data was NOT modified
  const indAfterSim = await apiJson(`/api/v1/companies/${companyAId}/indicators?year=2026`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  const fatReal = indAfterSim.body.items.find((i: { code: string }) => i.code === 'FAT');
  assert.equal(fatReal.latestValue, 100000);

  // 3. Duplicate company CNPJ is rejected (409)
  const dupComp = await apiJson('/api/v1/companies', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ tradeName: 'Dup Alpha', cnpj: '11.111.111/0001-11' }),
  });
  assert.equal(dupComp.status, 409);
  assert.equal(dupComp.body.code, 'DUPLICATE_COMPANY');

  // 4. Create OKR Objective + Goal + Meeting + Action + Executive Report
  const objRes = await apiJson(`/api/v1/companies/${companyAId}/objectives`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ name: 'Aumentar Margem Líquida', perspective: 'financeira' }),
  });
  assert.equal(objRes.status, 201);

  const goalRes = await apiJson(`/api/v1/companies/${companyAId}/goals`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      name: 'Atingir R$ 30k lucro',
      objectiveId: objRes.body.id,
      targetValue: 30000,
      currentValue: 20000,
    }),
  });
  assert.equal(goalRes.status, 201);

  const reportRes = await apiJson(`/api/v1/companies/${companyAId}/reports/executive?year=2026`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  assert.equal(reportRes.status, 200);
  assert.equal(reportRes.body.executiveSummary.totalObjectives, 1);

  // 5. MCP Streamable HTTP: initialize, tools/list, tools/call(consultar_contexto_empresa)
  const mcpInit = await apiJson('/api/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  assert.equal(mcpInit.status, 200);
  assert.equal(mcpInit.body.result.serverInfo.name, 'bph-consultoria-mcp');

  const mcpList = await apiJson('/api/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  assert.ok(mcpList.body.result.tools.length >= 25);

  const mcpCall = await apiJson('/api/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'consultar_contexto_empresa',
        arguments: { companyId: companyAId, year: 2026, detailLevel: 'summary' },
      },
    }),
  });
  assert.equal(mcpCall.status, 200);
  assert.equal(mcpCall.body.result.isError, false);
  assert.equal(mcpCall.body.result.structuredContent.companyId, companyAId);

  // 6. Audit logs recorded MCP & API calls
  const auditRes = await apiJson('/api/integrations/audit-logs?limit=20', {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.body.logs.some((l: { toolName: string }) => l.toolName === 'consultar_contexto_empresa'));
});

test('Audit sanitizer redacts secrets and CLI argument parser handles flags cleanly', () => {
  const sanitized = sanitizeForAudit({ token: 'bph_int_secret123', password: 'abc', name: 'Safe' }) as Record<string, unknown>;
  assert.equal(sanitized.token, '[REDACTED]');
  assert.equal(sanitized.password, '[REDACTED]');
  assert.equal(sanitized.name, 'Safe');

  const parsed = parseCliArgs(['acoes', 'criar', '--empresa', '5', '--titulo', 'Teste', '--dry-run', '--json']);
  assert.deepEqual(parsed.positionals, ['acoes', 'criar']);
  assert.equal(parsed.flags.empresa, '5');
  assert.equal(parsed.flags['dry-run'], true);
  assert.equal(parsed.flags.json, true);
});

test('HITL approval queue lets read-only agents propose operations and executes on human approval with signed webhook delivery', async () => {
  const http = await import('node:http');
  const { signWebhookPayload } = await import('./aiWebhookAndApprovalService.ts');

  // Spin up local mock webhook receiver
  const receivedEvents: { event: string; sig: string; rawBody: string }[] = [];
  const hookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      receivedEvents.push({
        event: String(req.headers['x-bph-event'] || ''),
        sig: String(req.headers['x-bph-signature'] || ''),
        rawBody: body,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: true }));
    });
  });
  await new Promise<void>((resolve) => hookServer.listen(0, resolve));
  const hookPort = (hookServer.address() as AddressInfo).port;

  try {
    // 1. Register webhook subscribed to approval.requested & approval.decided
    const whRes = await apiJson('/api/integrations/webhooks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        name: 'Mock Automação HITL',
        url: `http://127.0.0.1:${hookPort}/hook`,
        events: ['approval.requested', 'approval.decided'],
      }),
    });
    assert.equal(whRes.status, 201);
    const whSecret: string = whRes.body.secretKey;

    // 2. Create read-only integration token
    const roRes = await apiJson('/api/integrations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ name: 'Agente Proponente', application: 'claude_code', allowAllCompanies: true }),
    });
    const roToken: string = roRes.body.plainToken;

    // 3. Agent proposes an action via MCP tool propor_operacao_critica
    const mcpProp = await apiJson('/api/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${roToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'propor_operacao_critica',
          arguments: {
            companyId: companyAId,
            actionType: 'create_action_plan',
            title: 'Revisar precificação linha premium',
            rationale: 'Margem abaixo da meta nos últimos 2 meses',
            payload: { title: 'Revisar precificação linha premium', who: 'Diretor Comercial', dueDate: '2026-12-31' },
          },
        },
      }),
    });
    assert.equal(mcpProp.status, 200);
    assert.equal(mcpProp.body.result.isError, false);
    const proposalId: number = mcpProp.body.result.structuredContent.id;

    // 4. Verify webhook received approval.requested with valid HMAC signature
    const reqEv = receivedEvents.find((e) => e.event === 'approval.requested');
    assert.ok(reqEv, 'Webhook should receive approval.requested');
    assert.equal(reqEv.sig, signWebhookPayload(whSecret, reqEv.rawBody));

    // 5. Consultant approves proposal -> executes createActionPlan
    const approveRes = await apiJson(`/api/integrations/approvals/${proposalId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ decisionNotes: 'Aprovado para execução imediata' }),
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.status, 'approved');
    assert.ok(approveRes.body.executionResult.id > 0);

    // 6. Verify action now exists in companyA followups
    const fuRes = await apiJson(`/api/v1/companies/${companyAId}/followups`, {
      headers: { Authorization: `Bearer ${roToken}` },
    });
    assert.ok(
      fuRes.body.actions.some((a: { title: string }) => a.title === 'Revisar precificação linha premium')
    );

    // 7. Verify webhook received approval.decided
    assert.ok(receivedEvents.some((e) => e.event === 'approval.decided'));
  } finally {
    await new Promise<void>((resolve) => hookServer.close(() => resolve()));
  }
});
