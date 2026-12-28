import { dataAdapter } from './dal/index.ts';
import { recalculateCompanyFormulas } from './db.ts';
import { dispatchWebhookEvent } from './aiWebhookAndApprovalService.ts';
import {
  assertAiAccess,
  getAuthorizedCompanyFilter,
  recordAiAuditLog,
  AiServiceError,
  type AiPrincipal,
} from './aiAuthService.ts';
import { recomputeOkrCascadeForCompany } from './okrCascadeService.ts';
import {
  DEFAULT_INITIAL_ANALYSIS_INPUT,
  calculateInitialAnalysis,
} from '../src/utils/initialAnalysisEngine.ts';
import {
  computeBaseValues,
  runSimulation,
} from '../src/utils/simulationEngine.ts';
import {
  evaluateFormula,
  sortIndicatorsTopologically,
} from '../src/utils/formulaEngine.ts';
import type {
  Indicator,
  InitialAnalysisInput,
  MonthlyEntry,
  SimulationVariable,
} from '../src/types.ts';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

export function normalizePagination(p?: PaginationParams) {
  const page = Math.max(1, Math.floor(Number(p?.page) || 1));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(p?.limit) || 25)));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

function buildCompanyScopeClause(principal: AiPrincipal, alias = 'c'): {
  sql: string;
  params: (string | number)[];
} {
  const filter = getAuthorizedCompanyFilter(principal);
  if (filter.allowAll) {
    return { sql: `${alias}.owner_id = ?`, params: [principal.ownerId] };
  }
  if (filter.allowedIds.length === 0) {
    return { sql: `1 = 0`, params: [] };
  }
  const placeholders = filter.allowedIds.map(() => '?').join(', ');
  return {
    sql: `${alias}.owner_id = ? AND ${alias}.id IN (${placeholders})`,
    params: [principal.ownerId, ...filter.allowedIds],
  };
}

// ============================================================================
// 1. EMPRESAS
// ============================================================================

export async function listCompanies(
  principal: AiPrincipal,
  opts: { search?: string; status?: string; page?: number; limit?: number } = {}
) {
  await assertAiAccess(principal, 'companies', 'read');
  const { page, limit, offset } = normalizePagination(opts);
  const scope = buildCompanyScopeClause(principal, 'c');

  const conditions = [scope.sql, 'c.archived_at IS NULL'];
  const params: (string | number)[] = [...scope.params];

  if (opts.status && opts.status !== 'all') {
    conditions.push('c.status = ?');
    params.push(opts.status);
  }
  if (opts.search && opts.search.trim()) {
    const q = `%${opts.search.trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(c.trade_name) LIKE ? OR LOWER(c.legal_name) LIKE ? OR LOWER(c.segment) LIKE ? OR LOWER(c.cnpj) LIKE ?)'
    );
    params.push(q, q, q, q);
  }

  const where = conditions.join(' AND ');
  const countRow = await dataAdapter.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM companies c WHERE ${where}`,
    params
  );
  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT c.id, c.legal_name, c.trade_name, c.cnpj, c.segment, c.tax_regime,
            c.contact_name, c.phone, c.email, c.city, c.state,
            c.consulting_start_date, c.consulting_types_json, c.monitoring_frequency,
            c.description, c.notes, c.status, c.mission, c.vision, c.values_text, c.created_at
     FROM companies c
     WHERE ${where}
     ORDER BY c.trade_name ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const items = rows.map((r) => ({
    id: Number(r.id),
    legalName: String(r.legal_name || ''),
    tradeName: String(r.trade_name || ''),
    cnpj: String(r.cnpj || ''),
    segment: String(r.segment || ''),
    taxRegime: String(r.tax_regime || ''),
    contactName: String(r.contact_name || ''),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    city: String(r.city || ''),
    state: String(r.state || ''),
    consultingStartDate: String(r.consulting_start_date || ''),
    consultingTypes: parseJsonSafe<string[]>(r.consulting_types_json, []),
    monitoringFrequency: String(r.monitoring_frequency || ''),
    status: String(r.status || 'ativo'),
    createdAt: String(r.created_at || ''),
  }));

  return {
    dataOrigin: 'dados_reais_cadastrais',
    pagination: { page, limit, total: Number(countRow?.cnt || 0) },
    items,
  };
}

export async function getCompanyDetails(principal: AiPrincipal, companyId: number) {
  await assertAiAccess(principal, 'companies', 'read', companyId);
  const row = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT * FROM companies WHERE id = ? AND owner_id = ?`,
    [companyId, principal.ownerId]
  );
  if (!row) throw new AiServiceError(404, 'COMPANY_NOT_FOUND', 'Empresa não encontrada.');

  const responsibles = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, name, role_title as "roleTitle", department, email, phone, is_active as "isActive"
     FROM company_responsibles WHERE company_id = ? AND is_active = 1 ORDER BY name ASC`,
    [companyId]
  );
  const departments = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, name, manager FROM departments WHERE company_id = ? ORDER BY name ASC`,
    [companyId]
  );
  const recentAudit = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT action, entity, summary, created_at as "createdAt"
     FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 15`,
    [companyId]
  );

  return {
    dataOrigin: 'dados_reais_cadastrais',
    company: {
      id: Number(row.id),
      legalName: String(row.legal_name || ''),
      tradeName: String(row.trade_name || ''),
      cnpj: String(row.cnpj || ''),
      segment: String(row.segment || ''),
      taxRegime: String(row.tax_regime || ''),
      contactName: String(row.contact_name || ''),
      phone: String(row.phone || ''),
      email: String(row.email || ''),
      city: String(row.city || ''),
      state: String(row.state || ''),
      consultingStartDate: String(row.consulting_start_date || ''),
      consultingTypes: parseJsonSafe<string[]>(row.consulting_types_json, []),
      monitoringFrequency: String(row.monitoring_frequency || ''),
      description: String(row.description || ''),
      notes: String(row.notes || ''),
      status: String(row.status || 'ativo'),
      mission: String(row.mission || ''),
      vision: String(row.vision || ''),
      valuesText: String(row.values_text || ''),
      createdAt: String(row.created_at || ''),
    },
    responsibles,
    departments,
    consultingHistory: recentAudit,
  };
}

export async function createCompany(
  principal: AiPrincipal,
  input: {
    legalName: string;
    tradeName: string;
    cnpj?: string;
    segment?: string;
    taxRegime?: string;
    contactName?: string;
    phone?: string;
    email?: string;
    city?: string;
    state?: string;
    monitoringFrequency?: string;
    description?: string;
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'companies', 'create');
  const tradeName = input.tradeName.trim();
  const legalName = (input.legalName || tradeName).trim();
  if (!tradeName) {
    throw new AiServiceError(400, 'VALIDATION_ERROR', 'Nome fantasia (tradeName) é obrigatório.');
  }

  // Duplicate guard by CNPJ or exact trade name
  if (input.cnpj && input.cnpj.trim()) {
    const dup = await dataAdapter.queryOne<{ id: number }>(
      `SELECT id FROM companies WHERE owner_id = ? AND cnpj = ? AND archived_at IS NULL`,
      [principal.ownerId, input.cnpj.trim()]
    );
    if (dup) {
      throw new AiServiceError(
        409,
        'DUPLICATE_COMPANY',
        `Já existe uma empresa cadastrada com o CNPJ ${input.cnpj.trim()} (ID #${dup.id}).`
      );
    }
  }

  const res = await dataAdapter.execute(
    `INSERT INTO companies (
      owner_id, legal_name, trade_name, cnpj, segment, tax_regime,
      contact_name, phone, email, city, state, monitoring_frequency,
      description, notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo')`,
    [
      principal.ownerId,
      legalName,
      tradeName,
      (input.cnpj || '').trim(),
      (input.segment || '').trim(),
      (input.taxRegime || 'Lucro Presumido').trim(),
      (input.contactName || '').trim(),
      (input.phone || '').trim(),
      (input.email || '').trim(),
      (input.city || '').trim(),
      (input.state || '').trim(),
      (input.monitoringFrequency || 'Mensal').trim(),
      (input.description || '').trim(),
      (input.notes || '').trim(),
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId: newId,
    module: 'companies',
    operation: 'create',
    recordRef: `company:${newId}`,
    changes: { tradeName, legalName, segment: input.segment },
    resultSummary: `Empresa "${tradeName}" cadastrada (#${newId}).`,
    status: 'success',
  });

  return { id: newId, tradeName, legalName, status: 'ativo' };
}

export async function updateCompany(
  principal: AiPrincipal,
  companyId: number,
  patch: Partial<{
    legalName: string;
    tradeName: string;
    segment: string;
    taxRegime: string;
    contactName: string;
    phone: string;
    email: string;
    city: string;
    state: string;
    monitoringFrequency: string;
    description: string;
    notes: string;
    status: string;
    mission: string;
    vision: string;
    valuesText: string;
  }>
) {
  await assertAiAccess(principal, 'companies', 'update', companyId);
  const existing = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT * FROM companies WHERE id = ? AND owner_id = ?`,
    [companyId, principal.ownerId]
  );
  if (!existing) throw new AiServiceError(404, 'COMPANY_NOT_FOUND', 'Empresa não encontrada.');

  await dataAdapter.execute(
    `UPDATE companies SET
      legal_name = ?, trade_name = ?, segment = ?, tax_regime = ?,
      contact_name = ?, phone = ?, email = ?, city = ?, state = ?,
      monitoring_frequency = ?, description = ?, notes = ?, status = ?,
      mission = ?, vision = ?, values_text = ?
     WHERE id = ? AND owner_id = ?`,
    [
      patch.legalName ?? String(existing.legal_name || ''),
      patch.tradeName ?? String(existing.trade_name || ''),
      patch.segment ?? String(existing.segment || ''),
      patch.taxRegime ?? String(existing.tax_regime || ''),
      patch.contactName ?? String(existing.contact_name || ''),
      patch.phone ?? String(existing.phone || ''),
      patch.email ?? String(existing.email || ''),
      patch.city ?? String(existing.city || ''),
      patch.state ?? String(existing.state || ''),
      patch.monitoringFrequency ?? String(existing.monitoring_frequency || ''),
      patch.description ?? String(existing.description || ''),
      patch.notes ?? String(existing.notes || ''),
      patch.status ?? String(existing.status || 'ativo'),
      patch.mission ?? String(existing.mission || ''),
      patch.vision ?? String(existing.vision || ''),
      patch.valuesText ?? String(existing.values_text || ''),
      companyId,
      principal.ownerId,
    ]
  );

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'companies',
    operation: 'update',
    recordRef: `company:${companyId}`,
    changes: patch,
    resultSummary: `Dados cadastrais da empresa #${companyId} atualizados.`,
    status: 'success',
  });

  return getCompanyDetails(principal, companyId);
}

// ============================================================================
// 2. INDICADORES & LANÇAMENTOS MENSAIS
// ============================================================================

async function loadCompanyIndicators(companyId: number): Promise<Indicator[]> {
  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT * FROM indicators WHERE company_id = ? AND archived_at IS NULL ORDER BY sort_order ASC, id ASC`,
    [companyId]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    code: String(r.code || ''),
    name: String(r.name || ''),
    description: String(r.description || ''),
    category: String(r.category || 'Financeiros'),
    department: String(r.department || 'Financeiro'),
    perspective: String(r.perspective || 'financeira') as Indicator['perspective'],
    objectiveId: r.objective_id ? Number(r.objective_id) : null,
    unit: String(r.unit || 'currency') as Indicator['unit'],
    customUnit: String(r.custom_unit || ''),
    type: String(r.type || 'manual') as Indicator['type'],
    formula: String(r.formula || ''),
    aggregation: String(r.aggregation || 'sum') as Indicator['aggregation'],
    frequency: String(r.frequency || 'mensal') as Indicator['frequency'],
    source: String(r.source || ''),
    ownerName: String(r.owner_name || ''),
    referenceValue: r.reference_value !== null && r.reference_value !== undefined ? Number(r.reference_value) : null,
    targetValue: r.target_value !== null && r.target_value !== undefined ? Number(r.target_value) : null,
    targetRangeMin: r.target_range_min !== null && r.target_range_min !== undefined ? Number(r.target_range_min) : null,
    targetRangeMax: r.target_range_max !== null && r.target_range_max !== undefined ? Number(r.target_range_max) : null,
    performanceBands: parseJsonSafe(r.performance_bands_json, {}),
    direction: String(r.direction || 'higher_better') as Indicator['direction'],
    decimals: Number(r.decimals ?? 2),
    notes: String(r.notes || ''),
    status: String(r.status || 'ativo') as Indicator['status'],
    sortOrder: Number(r.sort_order ?? 0),
  }));
}

async function recalculateCompanyMonthIndicators(companyId: number, year: number, month: number) {
  const indicators = await loadCompanyIndicators(companyId);
  const entries = await dataAdapter.queryAll<{ indicator_id: number; value: number | null }>(
    `SELECT indicator_id, value FROM monthly_entries WHERE company_id = ? AND year = ? AND month = ?`,
    [companyId, year, month]
  );
  const byIdVal = new Map<number, number | null>(
    entries.map((e) => [Number(e.indicator_id), e.value !== null ? Number(e.value) : null])
  );
  const codeToVal: Record<string, number | null> = {};
  for (const ind of indicators) {
    codeToVal[ind.code] = byIdVal.get(ind.id) ?? null;
  }

  const calculated = indicators.filter((i) => i.type === 'calculated' && i.formula.trim());
  const ordered = sortIndicatorsTopologically(calculated);

  for (const ind of ordered) {
    const out = evaluateFormula(ind.formula, {
      getCurrentValue: (code) => codeToVal[code] ?? null,
    });
    if (out.value !== null && Number.isFinite(out.value)) {
      codeToVal[ind.code] = out.value;
      await dataAdapter.execute(
        `INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, is_calculated, updated_at)
         VALUES (?, ?, ?, ?, ?, 'Cálculo automático', 1, datetime('now'))
         ON CONFLICT(company_id, indicator_id, year, month)
         DO UPDATE SET value = excluded.value, is_calculated = 1, updated_at = datetime('now')`,
        [companyId, ind.id, year, month, out.value]
      );
    }
  }
}

export async function listIndicators(
  principal: AiPrincipal,
  companyId: number,
  opts: { year?: number; perspective?: string; category?: string } = {}
) {
  await assertAiAccess(principal, 'indicators', 'read', companyId);
  const all = await loadCompanyIndicators(companyId);
  const filtered = all.filter((ind) => {
    if (opts.perspective && ind.perspective !== opts.perspective) return false;
    if (opts.category && ind.category.toLowerCase() !== opts.category.toLowerCase()) return false;
    return true;
  });

  const targetYear = opts.year || new Date().getFullYear();
  const entries = await dataAdapter.queryAll<{
    indicator_id: number;
    year: number;
    month: number;
    value: number | null;
    is_calculated: number;
  }>(
    `SELECT indicator_id, year, month, value, is_calculated
     FROM monthly_entries
     WHERE company_id = ? AND year = ?
     ORDER BY month ASC`,
    [companyId, targetYear]
  );

  const byInd = new Map<number, { month: number; value: number | null; isCalculated: boolean }[]>();
  for (const e of entries) {
    const list = byInd.get(Number(e.indicator_id)) || [];
    list.push({
      month: Number(e.month),
      value: e.value !== null ? Number(e.value) : null,
      isCalculated: Number(e.is_calculated) === 1,
    });
    byInd.set(Number(e.indicator_id), list);
  }

  const items = filtered.map((ind) => {
    const series = byInd.get(ind.id) || [];
    const filled = series.filter((s) => s.value !== null);
    const latest = filled.length > 0 ? filled[filled.length - 1] : null;
    const prev = filled.length > 1 ? filled[filled.length - 2] : null;
    const deviationFromTarget =
      latest && latest.value !== null && ind.targetValue !== null
        ? Number((latest.value - ind.targetValue).toFixed(4))
        : null;
    const isOutOfTarget =
      latest && latest.value !== null && ind.targetValue !== null
        ? ind.direction === 'lower_better'
          ? latest.value > ind.targetValue
          : latest.value < ind.targetValue
        : null;

    return {
      id: ind.id,
      code: ind.code,
      name: ind.name,
      category: ind.category,
      perspective: ind.perspective,
      unit: ind.unit,
      type: ind.type,
      formula: ind.formula,
      direction: ind.direction,
      targetValue: ind.targetValue,
      referenceValue: ind.referenceValue,
      latestValue: latest?.value ?? null,
      latestMonth: latest?.month ?? null,
      previousValue: prev?.value ?? null,
      deviationFromTarget,
      isOutOfTarget,
      dataOrigin: ind.type === 'calculated' ? 'indicador_calculado' : 'dado_real_lancado',
      monthlySeries: series,
    };
  });

  return {
    companyId,
    referencePeriod: `${targetYear}`,
    total: items.length,
    outOfTargetCount: items.filter((i) => i.isOutOfTarget === true).length,
    missingDataCount: items.filter((i) => i.latestValue === null).length,
    items,
  };
}

export async function listMonthlyEntries(
  principal: AiPrincipal,
  companyId: number,
  opts: { year?: number; month?: number; indicatorId?: number } = {}
) {
  await assertAiAccess(principal, 'entries', 'read', companyId);
  const year = opts.year || new Date().getFullYear();
  const conds = ['me.company_id = ?', 'me.year = ?'];
  const params: (string | number)[] = [companyId, year];

  if (opts.month) {
    conds.push('me.month = ?');
    params.push(opts.month);
  }
  if (opts.indicatorId) {
    conds.push('me.indicator_id = ?');
    params.push(opts.indicatorId);
  }

  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT me.id, me.indicator_id as "indicatorId", i.code as "indicatorCode", i.name as "indicatorName",
            i.unit, me.year, me.month, me.value, me.source, me.notes,
            me.is_calculated as "isCalculated", me.updated_at as "updatedAt"
     FROM monthly_entries me
     INNER JOIN indicators i ON i.id = me.indicator_id
     WHERE ${conds.join(' AND ')}
     ORDER BY me.year DESC, me.month DESC, i.sort_order ASC`,
    params
  );

  // Identify missing manual indicators for the target month (if specified)
  const pendingIndicators: { id: number; code: string; name: string }[] = [];
  if (opts.month) {
    const allManual = await dataAdapter.queryAll<{ id: number; code: string; name: string }>(
      `SELECT id, code, name FROM indicators WHERE company_id = ? AND archived_at IS NULL AND type = 'manual'`,
      [companyId]
    );
    const filledSet = new Set(
      rows.filter((r) => r.value !== null).map((r) => Number(r.indicatorId))
    );
    for (const m of allManual) {
      if (!filledSet.has(Number(m.id))) {
        pendingIndicators.push({ id: Number(m.id), code: m.code, name: m.name });
      }
    }
  }

  return {
    companyId,
    referencePeriod: opts.month ? `${year}-${String(opts.month).padStart(2, '0')}` : `${year}`,
    dataOrigin: 'dados_reais_lancados',
    total: rows.length,
    entries: rows.map((r) => ({
      ...r,
      id: Number(r.id),
      indicatorId: Number(r.indicatorId),
      year: Number(r.year),
      month: Number(r.month),
      value: r.value !== null ? Number(r.value) : null,
      isCalculated: Number(r.isCalculated) === 1,
    })),
    pendingIndicators,
  };
}

export async function upsertMonthlyEntry(
  principal: AiPrincipal,
  companyId: number,
  input: {
    indicatorId?: number;
    indicatorCode?: string;
    year: number;
    month: number;
    value: number;
    source?: string;
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'entries', 'create', companyId);
  if (input.month < 1 || input.month > 12 || input.year < 2000 || input.year > 2100) {
    throw new AiServiceError(400, 'INVALID_PERIOD', 'Competência (ano/mês) inválida.');
  }

  let indRow: { id: number; code: string; name: string; type: string } | undefined;
  if (input.indicatorId) {
    indRow = await dataAdapter.queryOne(
      `SELECT id, code, name, type FROM indicators WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
      [input.indicatorId, companyId]
    );
  } else if (input.indicatorCode) {
    indRow = await dataAdapter.queryOne(
      `SELECT id, code, name, type FROM indicators WHERE UPPER(code) = UPPER(?) AND company_id = ? AND archived_at IS NULL`,
      [input.indicatorCode.trim(), companyId]
    );
  }
  if (!indRow) {
    throw new AiServiceError(404, 'INDICATOR_NOT_FOUND', 'Indicador não encontrado nesta empresa.');
  }
  if (indRow.type === 'calculated') {
    throw new AiServiceError(
      400,
      'CALCULATED_INDICATOR_LOCKED',
      `O indicador ${indRow.code} é calculado automaticamente por fórmula e não pode ser sobrescrito diretamente.`
    );
  }

  const prev = await dataAdapter.queryOne<{ value: number | null }>(
    `SELECT value FROM monthly_entries WHERE company_id = ? AND indicator_id = ? AND year = ? AND month = ?`,
    [companyId, indRow.id, input.year, input.month]
  );

  await dataAdapter.execute(
    `INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
     ON CONFLICT(company_id, indicator_id, year, month)
     DO UPDATE SET value = excluded.value, source = excluded.source, notes = excluded.notes, updated_at = datetime('now')`,
    [
      companyId,
      indRow.id,
      input.year,
      input.month,
      input.value,
      input.source || `IA (${principal.actorName})`,
      input.notes || '',
    ]
  );

  await dataAdapter.execute(
    `INSERT INTO entry_history (company_id, indicator_id, year, month, old_value, new_value, changed_by, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      indRow.id,
      input.year,
      input.month,
      prev?.value ?? null,
      input.value,
      principal.actorName,
      input.notes || 'Lançamento via Plataforma IA',
    ]
  );

  await recalculateCompanyFormulas(companyId, [input.year]);

  void dispatchWebhookEvent(principal.ownerId, 'entry.upserted', companyId, {
    indicatorId: indRow.id,
    indicatorCode: indRow.code,
    year: input.year,
    month: input.month,
    value: input.value,
  });

  // Check if indicator target was missed and dispatch indicator.out_of_target webhook
  const indMeta = await dataAdapter.queryOne<{ target_value: number | null; direction: string }>(
    `SELECT target_value, direction FROM indicators WHERE id = ?`,
    [indRow.id]
  );
  if (indMeta && indMeta.target_value !== null) {
    const targetVal = Number(indMeta.target_value);
    const outOfTarget =
      indMeta.direction === 'lower_better' ? input.value > targetVal : input.value < targetVal;
    if (outOfTarget) {
      void dispatchWebhookEvent(principal.ownerId, 'indicator.out_of_target', companyId, {
        indicatorId: indRow.id,
        indicatorCode: indRow.code,
        indicatorName: indRow.name,
        year: input.year,
        month: input.month,
        value: input.value,
        targetValue: targetVal,
      });
    }
  }

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'entries',
    operation: prev ? 'update' : 'create',
    recordRef: `entry:${indRow.code}:${input.year}-${input.month}`,
    changes: { indicatorCode: indRow.code, year: input.year, month: input.month, oldValue: prev?.value ?? null, newValue: input.value },
    resultSummary: `Lançamento ${indRow.code} (${input.month}/${input.year}) = ${input.value} salvo e indicadores recalculados.`,
    status: 'success',
  });

  return {
    companyId,
    indicatorId: indRow.id,
    indicatorCode: indRow.code,
    indicatorName: indRow.name,
    year: input.year,
    month: input.month,
    previousValue: prev?.value ?? null,
    value: input.value,
    recalculated: true,
  };
}

// ============================================================================
// 3. RAIO-X EMPRESARIAL (INITIAL ANALYSIS)
// ============================================================================

export async function getRaioX(principal: AiPrincipal, companyId: number) {
  await assertAiAccess(principal, 'raiox', 'read', companyId);
  const row = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT input_json, last_applied_at, applied_year, applied_month, updated_at
     FROM company_initial_analyses WHERE company_id = ?`,
    [companyId]
  );

  if (!row) {
    return {
      companyId,
      filled: false,
      dataOrigin: 'nao_preenchido',
      missingInformation: ['Raio-X inicial ainda não foi preenchido para esta empresa.'],
      input: null,
      calculatedResult: null,
    };
  }

  const parsedInput = parseJsonSafe<InitialAnalysisInput>(
    row.input_json,
    { ...DEFAULT_INITIAL_ANALYSIS_INPUT }
  );
  const calculatedResult = calculateInitialAnalysis(parsedInput);

  const missing: string[] = [];
  if (!parsedInput.monthlyRevenue) missing.push('Faturamento mensal médio não informado');
  if (!parsedInput.fixedExpenses && !parsedInput.payrollTotal && !parsedInput.proLabore) {
    missing.push('Custos fixos / folha / pró-labore não detalhados');
  }
  if (!parsedInput.cmvOrDirectCost) missing.push('CMV / custo direto não informado');

  return {
    companyId,
    filled: true,
    dataOrigin: 'calculado_por_motor_oficial_raiox',
    lastAppliedAt: row.last_applied_at ? String(row.last_applied_at) : null,
    appliedPeriod:
      row.applied_year && row.applied_month
        ? `${row.applied_year}-${String(row.applied_month).padStart(2, '0')}`
        : null,
    updatedAt: String(row.updated_at || ''),
    missingInformation: missing,
    input: parsedInput,
    calculatedResult,
  };
}

export async function updateRaioX(
  principal: AiPrincipal,
  companyId: number,
  inputPatch: Partial<InitialAnalysisInput>
) {
  await assertAiAccess(principal, 'raiox', 'update', companyId);
  const existing = await dataAdapter.queryOne<{ input_json: string }>(
    `SELECT input_json FROM company_initial_analyses WHERE company_id = ?`,
    [companyId]
  );
  const base = existing
    ? parseJsonSafe<InitialAnalysisInput>(existing.input_json, { ...DEFAULT_INITIAL_ANALYSIS_INPUT })
    : { ...DEFAULT_INITIAL_ANALYSIS_INPUT };

  const merged: InitialAnalysisInput = { ...base, ...inputPatch };
  const calculated = calculateInitialAnalysis(merged);

  await dataAdapter.execute(
    `INSERT INTO company_initial_analyses (company_id, input_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(company_id) DO UPDATE SET input_json = excluded.input_json, updated_at = datetime('now')`,
    [companyId, JSON.stringify(merged)]
  );

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'raiox',
    operation: 'update',
    recordRef: `raiox:${companyId}`,
    changes: inputPatch,
    resultSummary: `Raio-X da empresa #${companyId} atualizado.`,
    status: 'success',
  });

  return {
    companyId,
    updated: true,
    calculatedResult: calculated,
  };
}

// ============================================================================
// 4. SIMULAÇÕES (SEM MODIFICAR DADOS REAIS)
// ============================================================================

export async function listSimulations(principal: AiPrincipal, companyId: number) {
  await assertAiAccess(principal, 'simulations', 'read', companyId);
  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, name, model_type as "modelType", description, objective,
            base_period_mode as "basePeriodMode", base_year as "baseYear", base_month as "baseMonth",
            variables_json, notes, status, created_at as "createdAt", updated_at as "updatedAt"
     FROM simulation_scenarios
     WHERE company_id = ? AND archived_at IS NULL
     ORDER BY updated_at DESC`,
    [companyId]
  );

  return {
    companyId,
    dataOrigin: 'simulacao_projetada',
    availableModels: [
      'faturamento_comercial',
      'margem_precificacao',
      'corte_custos',
      'fluxo_caixa',
      'crescimento_estrategico',
      'personalizado',
    ],
    scenarios: rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name || ''),
      modelType: String(r.modelType || 'personalizado'),
      description: String(r.description || ''),
      objective: String(r.objective || ''),
      basePeriod: `${r.baseYear}-${String(r.baseMonth).padStart(2, '0')}`,
      variables: parseJsonSafe<SimulationVariable[]>(r.variables_json, []),
      status: String(r.status || 'ativo'),
      updatedAt: String(r.updatedAt || ''),
    })),
  };
}

export async function executeSimulationAdHoc(
  principal: AiPrincipal,
  companyId: number,
  input: {
    baseYear?: number;
    baseMonth?: number;
    adjustments: {
      indicatorCode: string;
      mode: 'delta_pct' | 'delta_abs' | 'target_value';
      value: number;
    }[];
    saveAsScenario?: boolean;
    scenarioName?: string;
    modelType?: string;
  }
) {
  await assertAiAccess(
    principal,
    'simulations',
    input.saveAsScenario ? 'create' : 'simulate',
    companyId
  );

  const indicators = await loadCompanyIndicators(companyId);
  const now = new Date();
  const baseYear = input.baseYear || now.getFullYear();
  const baseMonth = input.baseMonth || now.getMonth() + 1;

  const entryRows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, company_id as "companyId", indicator_id as "indicatorId", year, month, value, source, notes, is_calculated as "isCalculated", updated_at as "updatedAt"
     FROM monthly_entries WHERE company_id = ? AND year = ?`,
    [companyId, baseYear]
  );
  const monthlyEntries: MonthlyEntry[] = entryRows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.companyId),
    indicatorId: Number(r.indicatorId),
    year: Number(r.year),
    month: Number(r.month),
    value: r.value !== null ? Number(r.value) : null,
    source: String(r.source || ''),
    notes: String(r.notes || ''),
    isCalculated: Number(r.isCalculated) === 1,
    updatedAt: String(r.updatedAt || ''),
  }));

  const byCode = new Map(indicators.map((i) => [i.code.toUpperCase(), i]));
  const variables: SimulationVariable[] = [];
  const unknownCodes: string[] = [];

  for (const adj of input.adjustments || []) {
    const ind = byCode.get(adj.indicatorCode.trim().toUpperCase());
    if (!ind) {
      unknownCodes.push(adj.indicatorCode);
      continue;
    }
    const adjustmentType: SimulationVariable['adjustmentType'] =
      adj.mode === 'delta_pct'
        ? adj.value >= 0
          ? 'pct_increase'
          : 'pct_decrease'
        : adj.mode === 'delta_abs'
        ? adj.value >= 0
          ? 'abs_increase'
          : 'abs_decrease'
        : 'replace';
    variables.push({
      id: `ai-var-${ind.code}-${variables.length + 1}`,
      indicatorId: ind.id,
      indicatorCode: ind.code,
      adjustmentType,
      value: adj.mode === 'target_value' ? adj.value : Math.abs(adj.value),
      active: true,
    });
  }

  const baseComp = computeBaseValues(indicators, monthlyEntries, {
    mode: 'month',
    year: baseYear,
    month: baseMonth,
  });
  const result = runSimulation(indicators, baseComp.valuesByCode, variables, [], {
    conflictMode: 'keep_formula',
  });

  const scenarioName = input.scenarioName || 'Simulação IA (não salva)';
  const modelType = input.modelType || 'personalizado';
  let savedScenarioId: number | null = null;
  if (input.saveAsScenario) {
    const ins = await dataAdapter.execute(
      `INSERT INTO simulation_scenarios (
        company_id, name, model_type, description, base_period_mode,
        base_year, base_month, variables_json, status
      ) VALUES (?, ?, ?, ?, 'month', ?, ?, ?, 'ativo')`,
      [
        companyId,
        scenarioName,
        modelType,
        'Simulação executada via Plataforma IA sem alterar dados reais.',
        baseYear,
        baseMonth,
        JSON.stringify(variables),
      ]
    );
    savedScenarioId = Number(ins.lastInsertRowid);
  }

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'simulations',
    operation: input.saveAsScenario ? 'create' : 'simulate',
    recordRef: savedScenarioId ? `simulation:${savedScenarioId}` : `simulation:adhoc`,
    changes: { baseYear, baseMonth, adjustments: input.adjustments, savedScenarioId },
    resultSummary: `Simulação executada (${variables.length} ajuste(s), dados reais preservados).`,
    status: 'success',
  });

  return {
    companyId,
    dataOrigin: 'simulacao_projetada_nao_real',
    realDataModified: false,
    savedScenarioId,
    basePeriod: `${baseYear}-${String(baseMonth).padStart(2, '0')}`,
    unknownCodes,
    impactedIndicators: result.resultsList
      .filter((item) => item.absDelta !== null && Math.abs(item.absDelta) > 1e-9)
      .map((item) => ({
        indicatorId: item.indicatorId,
        code: item.code,
        name: item.name,
        baseValue: item.baseValue,
        simulatedValue: item.projectedValue,
        deltaAbs: item.absDelta,
        deltaPct: item.pctDelta,
      })),
    conflicts: result.conflicts,
  };
}

// ============================================================================
// 5. OKRs & BSC (OBJETIVOS ESTRATÉGICOS + METAS/KRs)
// ============================================================================

export async function listOkrsAndBsc(
  principal: AiPrincipal,
  companyId: number,
  opts: { perspective?: string; onlyAtRisk?: boolean } = {}
) {
  await assertAiAccess(principal, 'okrs', 'read', companyId);
  const objRows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, name, description, perspective, department, owner_name as "ownerName",
            start_date as "startDate", due_date as "dueDate", priority, status,
            progress_percent as "progressPercent", initiatives_json
     FROM strategic_objectives
     WHERE company_id = ? AND archived_at IS NULL
     ORDER BY id ASC`,
    [companyId]
  );

  const goalRows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, name, objective_id as "objectiveId", indicator_id as "indicatorId",
            initial_value as "initialValue", current_value as "currentValue",
            target_value as "targetValue", start_date as "startDate", due_date as "dueDate",
            owner_name as "ownerName", priority, direction, status, notes
     FROM goals
     WHERE company_id = ? AND archived_at IS NULL
     ORDER BY id ASC`,
    [companyId]
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const goalsByObj = new Map<number, Record<string, unknown>[]>();
  const orphanGoals: Record<string, unknown>[] = [];

  for (const g of goalRows) {
    const isOverdue = Boolean(g.dueDate && String(g.dueDate) < todayIso && g.status !== 'atingida');
    const isAtRisk = isOverdue || g.status === 'critica' || g.status === 'atrasada' || g.status === 'em_risco';
    const enriched = { ...g, isOverdue, isAtRisk };
    if (g.objectiveId) {
      const list = goalsByObj.get(Number(g.objectiveId)) || [];
      list.push(enriched);
      goalsByObj.set(Number(g.objectiveId), list);
    } else {
      orphanGoals.push(enriched);
    }
  }

  let objectives = objRows.map((o) => {
    const krs = goalsByObj.get(Number(o.id)) || [];
    const isOverdue = Boolean(o.dueDate && String(o.dueDate) < todayIso && o.status !== 'concluido');
    const isAtRisk =
      isOverdue ||
      o.status === 'em_risco' ||
      o.status === 'atrasado' ||
      krs.some((k) => Boolean(k.isAtRisk));

    return {
      id: Number(o.id),
      name: String(o.name || ''),
      description: String(o.description || ''),
      perspective: String(o.perspective || 'financeira'),
      department: String(o.department || ''),
      ownerName: String(o.ownerName || ''),
      startDate: String(o.startDate || ''),
      dueDate: String(o.dueDate || ''),
      priority: String(o.priority || 'alta'),
      status: String(o.status || 'em_andamento'),
      progressPercent: Number(o.progressPercent ?? 0),
      initiatives: parseJsonSafe<string[]>(o.initiatives_json, []),
      isOverdue,
      isAtRisk,
      keyResults: krs,
    };
  });

  if (opts.perspective) {
    objectives = objectives.filter((o) => o.perspective === opts.perspective);
  }
  if (opts.onlyAtRisk) {
    objectives = objectives.filter((o) => o.isAtRisk);
  }

  return {
    companyId,
    dataOrigin: 'dados_reais_estrategicos',
    totalObjectives: objectives.length,
    atRiskObjectives: objectives.filter((o) => o.isAtRisk).length,
    objectives,
    unlinkedGoals: orphanGoals,
  };
}

export async function createObjective(
  principal: AiPrincipal,
  companyId: number,
  input: {
    name: string;
    description?: string;
    perspective?: string;
    department?: string;
    ownerName?: string;
    startDate?: string;
    dueDate?: string;
    priority?: string;
  },
  moduleKey: 'okrs' | 'bsc' = 'okrs'
) {
  await assertAiAccess(principal, moduleKey, 'create', companyId);
  const name = input.name.trim();
  if (!name) throw new AiServiceError(400, 'VALIDATION_ERROR', 'Nome do objetivo é obrigatório.');

  const dup = await dataAdapter.queryOne<{ id: number }>(
    `SELECT id FROM strategic_objectives WHERE company_id = ? AND LOWER(name) = LOWER(?) AND archived_at IS NULL`,
    [companyId, name]
  );
  if (dup) {
    throw new AiServiceError(409, 'DUPLICATE_OBJECTIVE', `Objetivo "${name}" já existe (#${dup.id}).`);
  }

  const res = await dataAdapter.execute(
    `INSERT INTO strategic_objectives (
      company_id, name, description, perspective, department,
      owner_name, start_date, due_date, priority, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'em_andamento')`,
    [
      companyId,
      name,
      (input.description || '').trim(),
      input.perspective || 'financeira',
      input.department || 'Diretoria',
      input.ownerName || '',
      input.startDate || '',
      input.dueDate || '',
      input.priority || 'alta',
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recomputeOkrCascadeForCompany(companyId);

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: moduleKey,
    operation: 'create',
    recordRef: `objective:${newId}`,
    changes: input,
    resultSummary: `Objetivo estratégico "${name}" criado (#${newId}).`,
    status: 'success',
  });

  return { id: newId, companyId, name, perspective: input.perspective || 'financeira', status: 'em_andamento' };
}

export async function createKeyResultGoal(
  principal: AiPrincipal,
  companyId: number,
  input: {
    name: string;
    objectiveId?: number | null;
    indicatorId?: number | null;
    initialValue?: number;
    currentValue?: number | null;
    targetValue: number;
    dueDate?: string;
    ownerName?: string;
    priority?: string;
    direction?: 'higher_better' | 'lower_better';
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'okrs', 'create', companyId);
  const name = input.name.trim();
  if (!name) throw new AiServiceError(400, 'VALIDATION_ERROR', 'Nome do resultado-chave/meta é obrigatório.');

  const res = await dataAdapter.execute(
    `INSERT INTO goals (
      company_id, name, objective_id, indicator_id, initial_value,
      current_value, target_value, due_date, owner_name, priority, direction, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'no_prazo', ?)`,
    [
      companyId,
      name,
      input.objectiveId ?? null,
      input.indicatorId ?? null,
      input.initialValue ?? 0,
      input.currentValue ?? null,
      input.targetValue,
      input.dueDate || '',
      input.ownerName || '',
      input.priority || 'alta',
      input.direction || 'higher_better',
      input.notes || '',
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recomputeOkrCascadeForCompany(companyId);

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'okrs',
    operation: 'create',
    recordRef: `goal:${newId}`,
    changes: input,
    resultSummary: `Meta / KR "${name}" criada (#${newId}).`,
    status: 'success',
  });

  return { id: newId, companyId, name, targetValue: input.targetValue, status: 'no_prazo' };
}

export async function updateKeyResultProgress(
  principal: AiPrincipal,
  companyId: number,
  goalId: number,
  patch: {
    currentValue?: number | null;
    targetValue?: number;
    status?: string;
    notes?: string;
    reason?: string;
  }
) {
  await assertAiAccess(principal, 'okrs', 'update', companyId);
  const existing = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT * FROM goals WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
    [goalId, companyId]
  );
  if (!existing) {
    throw new AiServiceError(404, 'GOAL_NOT_FOUND', `Meta/KR #${goalId} não encontrada nesta empresa.`);
  }

  const nextTarget = patch.targetValue ?? Number(existing.target_value ?? 0);
  const nextCurrent =
    patch.currentValue !== undefined
      ? patch.currentValue
      : existing.current_value !== null
      ? Number(existing.current_value)
      : null;

  await dataAdapter.execute(
    `UPDATE goals SET current_value = ?, target_value = ?, status = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ? AND company_id = ?`,
    [
      nextCurrent,
      nextTarget,
      patch.status ?? String(existing.status || 'no_prazo'),
      patch.notes ?? String(existing.notes || ''),
      goalId,
      companyId,
    ]
  );

  await dataAdapter.execute(
    `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      goalId,
      companyId,
      Number(existing.target_value ?? 0),
      nextTarget,
      existing.current_value !== null ? Number(existing.current_value) : null,
      nextCurrent,
      patch.reason || `Atualizado via Plataforma IA (${principal.actorName})`,
    ]
  );

  await recomputeOkrCascadeForCompany(companyId);

  void dispatchWebhookEvent(principal.ownerId, 'okr.updated', companyId, {
    goalId,
    currentValue: nextCurrent,
    targetValue: nextTarget,
  });

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'okrs',
    operation: 'update',
    recordRef: `goal:${goalId}`,
    changes: patch,
    resultSummary: `Progresso da meta/KR #${goalId} atualizado (atual: ${nextCurrent}, alvo: ${nextTarget}).`,
    status: 'success',
  });

  return { id: goalId, companyId, currentValue: nextCurrent, targetValue: nextTarget, cascadeRecomputed: true };
}

// ============================================================================
// 6. DIAGNÓSTICOS (MATRIZ GUT)
// ============================================================================

export async function listDiagnostics(
  principal: AiPrincipal,
  companyId: number,
  opts: { area?: string; status?: string; onlyCritical?: boolean } = {}
) {
  await assertAiAccess(principal, 'diagnostics', 'read', companyId);
  const rows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, title, description, kind, area, perspective, cause,
            impact, gravity, urgency, priority, evidences, notes,
            identified_date as "identifiedDate", status, created_at as "createdAt"
     FROM diagnostics
     WHERE company_id = ? AND archived_at IS NULL
     ORDER BY (gravity * urgency * impact) DESC, id DESC`,
    [companyId]
  );

  let items = rows.map((r) => {
    const g = Number(r.gravity || 3);
    const u = Number(r.urgency || 3);
    const i = Number(r.impact || 3);
    const gutScore = g * u * i;
    return {
      id: Number(r.id),
      title: String(r.title || ''),
      description: String(r.description || ''),
      kind: String(r.kind || 'problema'),
      area: String(r.area || 'Financeiro'),
      perspective: String(r.perspective || 'financeira'),
      cause: String(r.cause || ''),
      gravity: g,
      urgency: u,
      impact: i,
      gutScore,
      priority: String(r.priority || 'alta'),
      evidences: String(r.evidences || ''),
      notes: String(r.notes || ''),
      identifiedDate: String(r.identifiedDate || ''),
      status: String(r.status || 'aberto'),
    };
  });

  if (opts.area) {
    items = items.filter((d) => d.area.toLowerCase() === opts.area!.toLowerCase());
  }
  if (opts.status) {
    items = items.filter((d) => d.status === opts.status);
  }
  if (opts.onlyCritical) {
    items = items.filter((d) => d.gutScore >= 60 || d.priority === 'critica');
  }

  return {
    companyId,
    dataOrigin: 'avaliacao_diagnostica_registrada',
    total: items.length,
    criticalCount: items.filter((d) => d.gutScore >= 60 || d.priority === 'critica').length,
    items,
  };
}

export async function createDiagnostic(
  principal: AiPrincipal,
  companyId: number,
  input: {
    title: string;
    description?: string;
    kind?: string;
    area?: string;
    perspective?: string;
    cause?: string;
    gravity?: number;
    urgency?: number;
    impact?: number;
    priority?: string;
    evidences?: string;
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'diagnostics', 'create', companyId);
  const title = input.title.trim();
  if (!title) throw new AiServiceError(400, 'VALIDATION_ERROR', 'Título do diagnóstico é obrigatório.');

  const g = Math.min(5, Math.max(1, Math.round(input.gravity ?? 3)));
  const u = Math.min(5, Math.max(1, Math.round(input.urgency ?? 3)));
  const i = Math.min(5, Math.max(1, Math.round(input.impact ?? 3)));

  const res = await dataAdapter.execute(
    `INSERT INTO diagnostics (
      company_id, title, description, kind, area, perspective,
      cause, gravity, urgency, impact, priority, evidences, notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aberto')`,
    [
      companyId,
      title,
      (input.description || '').trim(),
      input.kind || 'problema',
      input.area || 'Financeiro',
      input.perspective || 'financeira',
      (input.cause || '').trim(),
      g,
      u,
      i,
      input.priority || (g * u * i >= 64 ? 'critica' : 'alta'),
      (input.evidences || '').trim(),
      (input.notes || '').trim(),
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'diagnostics',
    operation: 'create',
    recordRef: `diagnostic:${newId}`,
    changes: { title, area: input.area, gutScore: g * u * i },
    resultSummary: `Diagnóstico "${title}" registrado (GUT ${g * u * i}).`,
    status: 'success',
  });

  return { id: newId, companyId, title, gutScore: g * u * i, status: 'aberto' };
}

// ============================================================================
// 7. ACOMPANHAMENTOS (REUNIÕES) & PLANOS DE AÇÃO (5W2H)
// ============================================================================

export async function listFollowUpsAndActions(
  principal: AiPrincipal,
  companyId: number,
  opts: { onlyOverdueActions?: boolean; actionStatus?: string } = {}
) {
  await assertAiAccess(principal, 'followups', 'read', companyId);
  const meetings = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, meeting_date as "meetingDate", title, participants, agenda,
            results_analyzed as "resultsAnalyzed", positives, problems_identified as "problemsIdentified",
            decisions, pending_items as "pendingItems", recommendations,
            next_steps as "nextSteps", next_meeting_date as "nextMeetingDate"
     FROM meetings WHERE company_id = ? ORDER BY meeting_date DESC, id DESC LIMIT 30`,
    [companyId]
  );

  const actionRows = await dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, title, what, why, who, when_date as "whenDate", due_date as "dueDate",
            how, how_much as "howMuch", objective_id as "objectiveId", goal_id as "goalId",
            priority, completion_percent as "completionPercent", status, notes
     FROM action_plans
     WHERE company_id = ? AND archived_at IS NULL
     ORDER BY due_date ASC, id DESC`,
    [companyId]
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  let actions = actionRows.map((a) => {
    const due = String(a.dueDate || a.whenDate || '');
    const isOverdue = Boolean(due && due < todayIso && a.status !== 'done' && a.status !== 'concluida');
    return {
      ...a,
      id: Number(a.id),
      status: String(a.status || 'todo'),
      completionPercent: Number(a.completionPercent ?? 0),
      howMuch: Number(a.howMuch ?? 0),
      isOverdue,
    };
  });

  if (opts.onlyOverdueActions) {
    actions = actions.filter((a) => a.isOverdue);
  }
  if (opts.actionStatus) {
    actions = actions.filter((a) => a.status === opts.actionStatus);
  }

  return {
    companyId,
    dataOrigin: 'dados_reais_acompanhamento',
    meetingsCount: meetings.length,
    latestMeetingDate: meetings[0]?.meetingDate ? String(meetings[0].meetingDate) : null,
    meetings,
    actionsCount: actions.length,
    overdueActionsCount: actions.filter((a) => a.isOverdue).length,
    actions,
  };
}

export async function createMeeting(
  principal: AiPrincipal,
  companyId: number,
  input: {
    title: string;
    meetingDate?: string;
    participants?: string;
    agenda?: string;
    resultsAnalyzed?: string;
    positives?: string;
    problemsIdentified?: string;
    decisions?: string;
    pendingItems?: string;
    recommendations?: string;
    nextSteps?: string;
    nextMeetingDate?: string;
  }
) {
  await assertAiAccess(principal, 'followups', 'create', companyId);
  const title = input.title.trim();
  if (!title) throw new AiServiceError(400, 'VALIDATION_ERROR', 'Título do acompanhamento é obrigatório.');
  const meetingDate = input.meetingDate || new Date().toISOString().slice(0, 10);

  const res = await dataAdapter.execute(
    `INSERT INTO meetings (
      company_id, meeting_date, title, participants, agenda,
      results_analyzed, positives, problems_identified, decisions,
      pending_items, recommendations, next_steps, next_meeting_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      meetingDate,
      title,
      input.participants || '',
      input.agenda || '',
      input.resultsAnalyzed || '',
      input.positives || '',
      input.problemsIdentified || '',
      input.decisions || '',
      input.pendingItems || '',
      input.recommendations || '',
      input.nextSteps || '',
      input.nextMeetingDate || '',
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'followups',
    operation: 'create',
    recordRef: `meeting:${newId}`,
    changes: { title, meetingDate },
    resultSummary: `Acompanhamento "${title}" (${meetingDate}) registrado (#${newId}).`,
    status: 'success',
  });

  return { id: newId, companyId, title, meetingDate };
}

export async function createActionPlan(
  principal: AiPrincipal,
  companyId: number,
  input: {
    title: string;
    what?: string;
    why?: string;
    who?: string;
    dueDate?: string;
    how?: string;
    howMuch?: number;
    objectiveId?: number | null;
    goalId?: number | null;
    diagnosticId?: number | null;
    priority?: string;
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'followups', 'create', companyId);
  const title = input.title.trim();
  if (!title) throw new AiServiceError(400, 'VALIDATION_ERROR', 'Título da ação é obrigatório.');

  const res = await dataAdapter.execute(
    `INSERT INTO action_plans (
      company_id, title, what, why, who, when_date, due_date,
      how, how_much, objective_id, goal_id, diagnostic_id, priority, notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo')`,
    [
      companyId,
      title,
      input.what || title,
      input.why || '',
      input.who || '',
      input.dueDate || '',
      input.dueDate || '',
      input.how || '',
      input.howMuch ?? 0,
      input.objectiveId ?? null,
      input.goalId ?? null,
      input.diagnosticId ?? null,
      input.priority || 'alta',
      input.notes || '',
    ]
  );

  const newId = Number(res.lastInsertRowid);
  await recomputeOkrCascadeForCompany(companyId);

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'followups',
    operation: 'create',
    recordRef: `action:${newId}`,
    changes: { title, who: input.who, dueDate: input.dueDate },
    resultSummary: `Ação "${title}" criada (#${newId}).`,
    status: 'success',
  });

  return { id: newId, companyId, title, status: 'todo', dueDate: input.dueDate || '' };
}

export async function updateActionPlan(
  principal: AiPrincipal,
  companyId: number,
  actionId: number,
  patch: {
    status?: string;
    completionPercent?: number;
    who?: string;
    dueDate?: string;
    notes?: string;
  }
) {
  await assertAiAccess(principal, 'followups', 'update', companyId);
  const existing = await dataAdapter.queryOne<Record<string, unknown>>(
    `SELECT * FROM action_plans WHERE id = ? AND company_id = ? AND archived_at IS NULL`,
    [actionId, companyId]
  );
  if (!existing) throw new AiServiceError(404, 'ACTION_NOT_FOUND', `Ação #${actionId} não encontrada.`);

  const nextStatus = patch.status ?? String(existing.status || 'todo');
  const nextPct =
    patch.completionPercent !== undefined
      ? Math.min(100, Math.max(0, Math.round(patch.completionPercent)))
      : nextStatus === 'done'
      ? 100
      : Number(existing.completion_percent ?? 0);

  await dataAdapter.execute(
    `UPDATE action_plans
     SET status = ?, completion_percent = ?, who = ?, due_date = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ? AND company_id = ?`,
    [
      nextStatus,
      nextPct,
      patch.who ?? String(existing.who || ''),
      patch.dueDate ?? String(existing.due_date || ''),
      patch.notes ?? String(existing.notes || ''),
      actionId,
      companyId,
    ]
  );

  await recomputeOkrCascadeForCompany(companyId);

  await recordAiAuditLog({
    principal,
    channel: principal.channel,
    companyId,
    module: 'followups',
    operation: 'update',
    recordRef: `action:${actionId}`,
    changes: patch,
    resultSummary: `Ação #${actionId} atualizada (${nextStatus}, ${nextPct}%).`,
    status: 'success',
  });

  return { id: actionId, companyId, status: nextStatus, completionPercent: nextPct };
}

// ============================================================================
// 8. RELATÓRIOS & CONTEXTO CONSOLIDADO (consultar_contexto_empresa)
// ============================================================================

export async function getExecutiveReport(
  principal: AiPrincipal,
  companyId: number,
  opts: { year?: number; month?: number } = {}
) {
  await assertAiAccess(principal, 'reports', 'report', companyId);
  const year = opts.year || new Date().getFullYear();

  const [companyInfo, indicatorsData, raiox, okrs, diagnostics, followups, savedReports] =
    await Promise.all([
      getCompanyDetails(principal, companyId),
      listIndicators(principal, companyId, { year }),
      getRaioX(principal, companyId),
      listOkrsAndBsc(principal, companyId),
      listDiagnostics(principal, companyId),
      listFollowUpsAndActions(principal, companyId),
      dataAdapter.queryAll<Record<string, unknown>>(
        `SELECT id, title, report_type as "reportType", year, month, observations, consultant_conclusion as "consultantConclusion", created_at as "createdAt"
         FROM saved_reports WHERE company_id = ? ORDER BY id DESC LIMIT 10`,
        [companyId]
      ),
    ]);

  const topGargalos = diagnostics.items.slice(0, 5).map((d) => ({
    id: d.id,
    title: d.title,
    area: d.area,
    gutScore: d.gutScore,
    priority: d.priority,
    status: d.status,
  }));

  const indicadoresForaDaMeta = indicatorsData.items
    .filter((i) => i.isOutOfTarget === true)
    .map((i) => ({
      code: i.code,
      name: i.name,
      latestValue: i.latestValue,
      targetValue: i.targetValue,
      deviationFromTarget: i.deviationFromTarget,
    }));

  return {
    companyId,
    companyName: companyInfo.company.tradeName,
    referencePeriod: opts.month ? `${year}-${String(opts.month).padStart(2, '0')}` : `${year}`,
    generatedAt: new Date().toISOString(),
    dataClassification: {
      realData: 'Indicadores lançados, metas, ações e reuniões',
      calculatedData: 'Indicadores com fórmula e Raio-X',
      subjectiveAssessments: 'Diagnósticos GUT e observações de consultoria',
    },
    executiveSummary: {
      totalIndicators: indicatorsData.total,
      indicatorsOutOfTarget: indicatorsData.outOfTargetCount,
      indicatorsMissingData: indicatorsData.missingDataCount,
      raioxFilled: raiox.filled,
      totalObjectives: okrs.totalObjectives,
      atRiskObjectives: okrs.atRiskObjectives,
      openCriticalDiagnostics: diagnostics.criticalCount,
      overdueActions: followups.overdueActionsCount,
      latestMeetingDate: followups.latestMeetingDate,
    },
    topGargalos,
    indicadoresForaDaMeta,
    savedReports,
  };
}

export async function getCompanyContext(
  principal: AiPrincipal,
  companyId: number,
  opts: {
    modules?: string[];
    year?: number;
    detailLevel?: 'summary' | 'full';
  } = {}
) {
  await assertAiAccess(principal, 'companies', 'read', companyId);
  const year = opts.year || new Date().getFullYear();
  const detail = opts.detailLevel || 'summary';
  const requested = new Set(
    opts.modules && opts.modules.length > 0
      ? opts.modules
      : ['company', 'indicators', 'raiox', 'diagnostics', 'okrs', 'followups', 'simulations']
  );

  const context: Record<string, unknown> = {
    companyId,
    referencePeriod: `${year}`,
    detailLevel: detail,
    generatedAt: new Date().toISOString(),
    dataDistinctionNote:
      'Dados reais, calculados, subjetivos (diagnósticos) e projetados (simulações) estão explicitamente identificados em cada seção. Valores ausentes são retornados como null e nunca inventados.',
    pendingDataAlerts: [] as string[],
  };

  const alerts: string[] = [];

  if (requested.has('company')) {
    const comp = await getCompanyDetails(principal, companyId);
    context.company = comp.company;
    context.responsibles = comp.responsibles;
    if (detail === 'full') context.consultingHistory = comp.consultingHistory;
  }

  if (requested.has('indicators')) {
    try {
      const ind = await listIndicators(principal, companyId, { year });
      if (ind.missingDataCount > 0) {
        alerts.push(`${ind.missingDataCount} indicador(es) sem lançamento em ${year}.`);
      }
      context.indicators =
        detail === 'summary'
          ? {
              total: ind.total,
              outOfTargetCount: ind.outOfTargetCount,
              missingDataCount: ind.missingDataCount,
              items: ind.items.map(({ monthlySeries: _s, ...rest }) => rest),
            }
          : ind;
    } catch (e) {
      context.indicators = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  if (requested.has('raiox')) {
    try {
      const rx = await getRaioX(principal, companyId);
      if (!rx.filled) alerts.push('Raio-X empresarial ainda não preenchido.');
      context.raiox =
        detail === 'summary'
          ? {
              filled: rx.filled,
              appliedPeriod: rx.appliedPeriod,
              missingInformation: rx.missingInformation,
              summary: rx.calculatedResult
                ? {
                    monthlyRevenue: rx.calculatedResult.monthlyRevenue,
                    netProfit: rx.calculatedResult.netProfit,
                    netMarginPct: rx.calculatedResult.netMarginPct,
                    contributionMarginPct: rx.calculatedResult.contributionMarginPct,
                    breakEvenOperational: rx.calculatedResult.breakEvenOperational,
                    financialCycleDays: rx.calculatedResult.financialCycleDays,
                  }
                : null,
            }
          : rx;
    } catch (e) {
      context.raiox = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  if (requested.has('diagnostics')) {
    try {
      const diag = await listDiagnostics(principal, companyId);
      context.diagnostics =
        detail === 'summary'
          ? {
              total: diag.total,
              criticalCount: diag.criticalCount,
              topItems: diag.items.slice(0, 8),
            }
          : diag;
    } catch (e) {
      context.diagnostics = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  if (requested.has('okrs') || requested.has('bsc')) {
    try {
      const okrs = await listOkrsAndBsc(principal, companyId);
      if (okrs.atRiskObjectives > 0) {
        alerts.push(`${okrs.atRiskObjectives} objetivo(s) estratégico(s) em risco ou atraso.`);
      }
      context.okrsAndBsc = okrs;
    } catch (e) {
      context.okrsAndBsc = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  if (requested.has('followups')) {
    try {
      const fu = await listFollowUpsAndActions(principal, companyId);
      if (fu.overdueActionsCount > 0) {
        alerts.push(`${fu.overdueActionsCount} ação(ões) de plano de ação em atraso.`);
      }
      if (!fu.latestMeetingDate) {
        alerts.push('Nenhum acompanhamento/reunião registrado para esta empresa.');
      }
      context.followups =
        detail === 'summary'
          ? {
              meetingsCount: fu.meetingsCount,
              latestMeetingDate: fu.latestMeetingDate,
              recentMeetings: fu.meetings.slice(0, 3),
              actionsCount: fu.actionsCount,
              overdueActionsCount: fu.overdueActionsCount,
              pendingActions: fu.actions.filter((a) => a.status !== 'done').slice(0, 10),
            }
          : fu;
    } catch (e) {
      context.followups = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  if (requested.has('simulations')) {
    try {
      context.simulations = await listSimulations(principal, companyId);
    } catch (e) {
      context.simulations = { restricted: true, reason: e instanceof Error ? e.message : 'Sem permissão' };
    }
  }

  context.pendingDataAlerts = alerts;
  return context;
}
