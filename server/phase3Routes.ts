import { Router, type Response } from 'express';
import { z } from 'zod';
import { db, logAudit } from './db.ts';
import { assertCompanyOwnership, type AuthRequest } from './auth.ts';
import type {
  ActionPlan,
  ClientDashboardBlock,
  Diagnostic,
  Goal,
  Indicator,
  Meeting,
  MonthlyEntry,
  PortfolioCompanyAlert,
  ReportMeetingBlocks,
} from '../src/types.ts';
import {
  buildAutoMeetingAgenda,
  buildReportDraftFromMeeting,
  computeCompanyPortfolioAlerts,
  detectTwoConsecutiveOutOfRangeIndicators,
} from '../src/utils/workflowConnectionsEngine.ts';
import { hasDraftDiffFromPublished, normalizeBlocksOrder } from '../src/utils/clientPortalEngine.ts';
import { MONTHS_PT_SHORT } from '../src/utils/brNumber.ts';

export const phase3Router = Router();

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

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

const periodQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

function loadCompanyIndicators(companyId: number): Indicator[] {
  const rows = db
    .prepare(
      `SELECT id, company_id, code, name, description, category, department, perspective,
              objective_id, unit, custom_unit, type, formula, aggregation, frequency,
              source, owner_name, reference_value, target_value, target_range_min,
              target_range_max, performance_bands_json, direction, decimals, notes,
              status, sort_order
       FROM indicators
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY sort_order ASC, id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  return rows.map((r) => ({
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
}

function loadCompanyEntriesForYears(companyId: number, years: number[]): MonthlyEntry[] {
  if (years.length === 0) return [];
  const placeholders = years.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id, company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at
       FROM monthly_entries
       WHERE company_id = ? AND year IN (${placeholders})
       ORDER BY year ASC, month ASC`
    )
    .all(companyId, ...years) as Record<string, unknown>[];

  return rows.map((r) => ({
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
}

function loadCompanyGoals(companyId: number): Goal[] {
  const rows = db
    .prepare(
      `SELECT id, company_id, name, indicator_id, objective_id, initial_value, target_value,
              current_value, range_min, range_max, tolerance_percent, direction, tracking_mode,
              monthly_targets_json, start_date, due_date, owner_name, priority, status, notes, updated_at
       FROM goals
       WHERE company_id = ? AND archived_at IS NULL
       ORDER BY id ASC`
    )
    .all(companyId) as Record<string, unknown>[];

  return rows.map((r) => ({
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
}

function loadCompanyActions(companyId: number): ActionPlan[] {
  const rows = db
    .prepare(
      `SELECT * FROM action_plans WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`
    )
    .all(companyId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    title: String(r.title || ''),
    what: String(r.what || ''),
    why: String(r.why || ''),
    whereText: String(r.where_text || ''),
    whenDate: String(r.when_date || ''),
    who: String(r.who || ''),
    how: String(r.how || ''),
    howMuch: Number(r.how_much ?? 0),
    objectiveId: r.objective_id ? Number(r.objective_id) : null,
    indicatorId: r.indicator_id ? Number(r.indicator_id) : null,
    baselineIndicatorValue:
      r.baseline_indicator_value === null || r.baseline_indicator_value === undefined
        ? null
        : Number(r.baseline_indicator_value),
    baselinePeriodLabel: String(r.baseline_period_label || ''),
    goalId: r.goal_id ? Number(r.goal_id) : null,
    diagnosticId: r.diagnostic_id ? Number(r.diagnostic_id) : null,
    meetingId: r.meeting_id ? Number(r.meeting_id) : null,
    priority: (r.priority as ActionPlan['priority']) || 'alta',
    startDate: String(r.start_date || ''),
    dueDate: String(r.due_date || ''),
    completionPercent: Number(r.completion_percent ?? 0),
    checklist: safeParseJson<ActionPlan['checklist']>(r.checklist_json, []),
    attachments: safeParseJson<ActionPlan['attachments']>(r.attachments_json, []),
    notes: String(r.notes || ''),
    status: (r.status as ActionPlan['status']) || 'todo',
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  }));
}

function loadCompanyMeetings(companyId: number): Meeting[] {
  const rows = db
    .prepare(
      `SELECT * FROM meetings WHERE company_id = ? ORDER BY meeting_date DESC, id DESC`
    )
    .all(companyId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    meetingDate: String(r.meeting_date || ''),
    title: String(r.title || ''),
    participants: String(r.participants || ''),
    agenda: String(r.agenda || ''),
    resultsAnalyzed: String(r.results_analyzed || ''),
    positives: String(r.positives || ''),
    problemsIdentified: String(r.problems_identified || ''),
    decisions: String(r.decisions || ''),
    pendingItems: String(r.pending_items || ''),
    recommendations: String(r.recommendations || ''),
    nextSteps: String(r.next_steps || ''),
    nextMeetingDate: String(r.next_meeting_date || ''),
    createdAt: String(r.created_at || ''),
  }));
}

function loadCompanyDiagnostics(companyId: number): Diagnostic[] {
  const rows = db
    .prepare(
      `SELECT * FROM diagnostics WHERE company_id = ? AND archived_at IS NULL ORDER BY id DESC`
    )
    .all(companyId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.company_id),
    title: String(r.title || ''),
    description: String(r.description || ''),
    kind: (r.kind as Diagnostic['kind']) || 'problema',
    area: String(r.area || ''),
    perspective: (r.perspective as Diagnostic['perspective']) || 'financeira',
    cause: String(r.cause || ''),
    impact: Number(r.impact ?? 3),
    gravity: Number(r.gravity ?? 3),
    urgency: Number(r.urgency ?? 3),
    priority: (r.priority as Diagnostic['priority']) || 'alta',
    evidences: String(r.evidences || ''),
    notes: String(r.notes || ''),
    identifiedDate: String(r.identified_date || ''),
    status: (r.status as Diagnostic['status']) || 'aberto',
    attachments: safeParseJson<Diagnostic['attachments']>(r.attachments_json, []),
    mindMapNodeId: r.mind_map_node_id ? String(r.mind_map_node_id) : null,
    indicatorId: r.indicator_id ? Number(r.indicator_id) : null,
    createdAt: String(r.created_at || ''),
  }));
}

function formatMonthPeriodLabel(year: number, month: number): string {
  const label = MONTHS_PT_SHORT[month - 1] || String(month);
  return `${label}/${year}`;
}

/**
 * Captures the indicator's baseline value at the action start date (or latest available entry).
 */
export function snapshotIndicatorBaseline(
  companyId: number,
  indicatorId: number,
  startDateIso?: string
): { value: number | null; periodLabel: string } {
  let targetYear: number | null = null;
  let targetMonth: number | null = null;
  if (startDateIso && /^\d{4}-\d{2}/.test(startDateIso)) {
    targetYear = Number(startDateIso.slice(0, 4));
    targetMonth = Number(startDateIso.slice(5, 7));
  }

  if (targetYear && targetMonth) {
    const exactOrPrior = db
      .prepare(
        `SELECT year, month, value
         FROM monthly_entries
         WHERE company_id = ? AND indicator_id = ? AND value IS NOT NULL
           AND (year < ? OR (year = ? AND month <= ?))
         ORDER BY year DESC, month DESC
         LIMIT 1`
      )
      .get(companyId, indicatorId, targetYear, targetYear, targetMonth) as
      | { year: number; month: number; value: number }
      | undefined;

    if (exactOrPrior) {
      return {
        value: Number(exactOrPrior.value),
        periodLabel: formatMonthPeriodLabel(exactOrPrior.year, exactOrPrior.month),
      };
    }
  }

  // Fallback: latest recorded value for this indicator
  const latest = db
    .prepare(
      `SELECT year, month, value
       FROM monthly_entries
       WHERE company_id = ? AND indicator_id = ? AND value IS NOT NULL
       ORDER BY year DESC, month DESC
       LIMIT 1`
    )
    .get(companyId, indicatorId) as { year: number; month: number; value: number } | undefined;

  if (latest) {
    return {
      value: Number(latest.value),
      periodLabel: formatMonthPeriodLabel(latest.year, latest.month),
    };
  }

  return { value: null, periodLabel: '' };
}

/**
 * Resolves the current value for a set of indicator IDs:
 * prefers the selected (year, month) entry if provided & non-null,
 * otherwise falls back to the latest recorded non-null entry.
 */
export function resolveIndicatorCurrentValues(
  companyId: number,
  indicatorIds: number[],
  year?: number,
  month?: number
): Map<number, { value: number | null; periodLabel: string }> {
  const result = new Map<number, { value: number | null; periodLabel: string }>();
  const uniqueIds = Array.from(new Set(indicatorIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return result;

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT indicator_id, year, month, value
       FROM monthly_entries
       WHERE company_id = ? AND indicator_id IN (${placeholders}) AND value IS NOT NULL
       ORDER BY year DESC, month DESC`
    )
    .all(companyId, ...uniqueIds) as {
    indicator_id: number;
    year: number;
    month: number;
    value: number;
  }[];

  const byInd = new Map<number, { year: number; month: number; value: number }[]>();
  for (const r of rows) {
    const list = byInd.get(r.indicator_id) || [];
    list.push({ year: Number(r.year), month: Number(r.month), value: Number(r.value) });
    byInd.set(r.indicator_id, list);
  }

  for (const indId of uniqueIds) {
    const entries = byInd.get(indId) || [];
    if (entries.length === 0) {
      result.set(indId, { value: null, periodLabel: '' });
      continue;
    }

    if (year && month) {
      const exact = entries.find((e) => e.year === year && e.month === month);
      if (exact) {
        result.set(indId, {
          value: exact.value,
          periodLabel: formatMonthPeriodLabel(exact.year, exact.month),
        });
        continue;
      }
      const upToPeriod = entries.find(
        (e) => e.year < year || (e.year === year && e.month <= month)
      );
      if (upToPeriod) {
        result.set(indId, {
          value: upToPeriod.value,
          periodLabel: formatMonthPeriodLabel(upToPeriod.year, upToPeriod.month),
        });
        continue;
      }
    }

    const latest = entries[0];
    result.set(indId, {
      value: latest.value,
      periodLabel: formatMonthPeriodLabel(latest.year, latest.month),
    });
  }

  return result;
}

/**
 * Computes all dynamic Phase 3 portfolio alerts across every active company owned by the consultant.
 */
export function computePortfolioAlertsForOwner(
  ownerId: number,
  year: number,
  month: number
): PortfolioCompanyAlert[] {
  const companies = db
    .prepare(
      `SELECT id, trade_name, is_demo
       FROM companies
       WHERE owner_id = ? AND archived_at IS NULL
       ORDER BY trade_name ASC`
    )
    .all(ownerId) as { id: number; trade_name: string; is_demo: number }[];

  const todayIso = new Date().toISOString().slice(0, 10);
  const allAlerts: PortfolioCompanyAlert[] = [];

  for (const comp of companies) {
    const indicators = loadCompanyIndicators(comp.id);
    const entries = loadCompanyEntriesForYears(comp.id, [year]);
    const goals = loadCompanyGoals(comp.id);
    const actions = loadCompanyActions(comp.id);
    const meetings = loadCompanyMeetings(comp.id);

    const portalRow = db
      .prepare(
        `SELECT draft_blocks_json, published_blocks_json, status
         FROM client_dashboards
         WHERE company_id = ?`
      )
      .get(comp.id) as
      | {
          draft_blocks_json: string;
          published_blocks_json: string;
          status: string;
        }
      | undefined;

    const portalStatus: 'draft' | 'published' =
      portalRow?.status === 'published' ? 'published' : 'draft';
    const draftBlocks = portalRow
      ? normalizeBlocksOrder(safeParseJson<ClientDashboardBlock[]>(portalRow.draft_blocks_json, []))
      : [];
    const publishedBlocks = portalRow
      ? normalizeBlocksOrder(
          safeParseJson<ClientDashboardBlock[]>(portalRow.published_blocks_json, [])
        )
      : [];
    const portalHasUnpublishedChanges = hasDraftDiffFromPublished(
      draftBlocks,
      publishedBlocks,
      portalStatus
    );

    const companyAlerts = computeCompanyPortfolioAlerts({
      companyId: comp.id,
      companyName: comp.trade_name,
      isDemo: Boolean(comp.is_demo),
      year,
      month,
      todayIso,
      indicators,
      entries,
      goals,
      actions,
      meetings,
      portalStatus,
      portalPublishedBlocksCount: publishedBlocks.length,
      portalHasUnpublishedChanges,
    });

    allAlerts.push(...companyAlerts);
  }

  const severityRank: Record<PortfolioCompanyAlert['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  allAlerts.sort((a, b) => {
    const rankDiff = severityRank[a.severity] - severityRank[b.severity];
    if (rankDiff !== 0) return rankDiff;
    return a.companyName.localeCompare(b.companyName, 'pt-BR');
  });

  return allAlerts;
}

// =============================
// 1. AUTO MEETING AGENDA
// =============================
phase3Router.get('/companies/:companyId/meetings/auto-agenda', (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;

  const parsedQuery = periodQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: 'Período inválido para geração da pauta.' });
    return;
  }

  const now = new Date();
  const year = parsedQuery.data.year ?? now.getFullYear();
  const month = parsedQuery.data.month ?? now.getMonth() + 1;
  const todayIso = now.toISOString().slice(0, 10);

  const compRow = db
    .prepare(`SELECT trade_name FROM companies WHERE id = ? AND archived_at IS NULL`)
    .get(companyId) as { trade_name: string } | undefined;
  if (!compRow) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const indicators = loadCompanyIndicators(companyId);
  const entries = loadCompanyEntriesForYears(companyId, [year, year - 1]);
  const goals = loadCompanyGoals(companyId);
  const actions = loadCompanyActions(companyId);
  const meetings = loadCompanyMeetings(companyId);
  const previousMeeting = meetings.length > 0 ? meetings[0] : null;

  const result = buildAutoMeetingAgenda({
    companyName: compRow.trade_name,
    year,
    month,
    todayIso,
    indicators,
    entries,
    goals,
    actions,
    previousMeeting,
  });

  res.json(result);
});

// =============================
// 2. MEETING -> REPORT (1 CLICK)
// =============================
const generateMeetingReportSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

phase3Router.post(
  '/companies/:companyId/meetings/:meetingId/generate-report',
  (req: AuthRequest, res) => {
    const companyId = parseOwnedCompanyId(req, res);
    if (!companyId) return;

    const meetingId = Number(req.params.meetingId);
    if (!Number.isInteger(meetingId) || meetingId <= 0) {
      res.status(400).json({ error: 'ID de reunião inválido.' });
      return;
    }

    const parsedBody = generateMeetingReportSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Parâmetros inválidos para gerar relatório.' });
      return;
    }

    const compRow = db
      .prepare(`SELECT trade_name FROM companies WHERE id = ? AND archived_at IS NULL`)
      .get(companyId) as { trade_name: string } | undefined;
    if (!compRow) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }

    const meetings = loadCompanyMeetings(companyId);
    const meeting = meetings.find((m) => m.id === meetingId);
    if (!meeting) {
      res.status(404).json({ error: 'Reunião não encontrada.' });
      return;
    }

    // Derive period from meetingDate if not explicitly provided
    let year = parsedBody.data.year ?? new Date().getFullYear();
    let month = parsedBody.data.month ?? new Date().getMonth() + 1;
    if (!parsedBody.data.year && /^\d{4}-\d{2}/.test(meeting.meetingDate)) {
      year = Number(meeting.meetingDate.slice(0, 4));
      month = Number(meeting.meetingDate.slice(5, 7));
    }

    const actions = loadCompanyActions(companyId);
    const linkedActions = actions.filter((a) => a.meetingId === meeting.id);
    const activeIndicators = loadCompanyIndicators(companyId).filter((i) => i.status === 'ativo');
    const selectedIndicatorIds = activeIndicators.slice(0, 6).map((i) => i.id);

    const draft = buildReportDraftFromMeeting({
      meeting,
      linkedActions,
      companyName: compRow.trade_name,
      year,
      month,
    });

    const insertRes = db
      .prepare(
        `INSERT INTO saved_reports (
          company_id, title, report_type, year, month, selected_indicator_ids_json,
          include_charts, include_objectives, include_goals, include_actions,
          include_diagnostics, observations, consultant_conclusion,
          meeting_id, meeting_blocks_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        companyId,
        draft.title,
        draft.reportType,
        year,
        month,
        JSON.stringify(selectedIndicatorIds),
        1,
        0,
        1,
        1,
        0,
        draft.observations,
        draft.consultantConclusion,
        meeting.id,
        JSON.stringify(draft.meetingBlocks)
      );

    const reportId = Number(insertRes.lastInsertRowid);
    logAudit(
      req.user!.id,
      companyId,
      'CREATE',
      'report',
      `Relatório gerado a partir da reunião "${meeting.title}".`
    );

    const savedRow = db
      .prepare(`SELECT * FROM saved_reports WHERE id = ?`)
      .get(reportId) as Record<string, unknown>;

    res.status(201).json({
      id: Number(savedRow.id),
      companyId: Number(savedRow.company_id),
      title: String(savedRow.title || ''),
      reportType: String(savedRow.report_type || 'reuniao'),
      year: Number(savedRow.year),
      month: Number(savedRow.month),
      selectedIndicatorIds: safeParseJson<number[]>(savedRow.selected_indicator_ids_json, []),
      includeCharts: Boolean(savedRow.include_charts),
      includeObjectives: Boolean(savedRow.include_objectives),
      includeGoals: Boolean(savedRow.include_goals),
      includeActions: Boolean(savedRow.include_actions),
      includeDiagnostics: Boolean(savedRow.include_diagnostics),
      observations: String(savedRow.observations || ''),
      consultantConclusion: String(savedRow.consultant_conclusion || ''),
      meetingId: savedRow.meeting_id ? Number(savedRow.meeting_id) : null,
      meetingBlocks: safeParseJson<ReportMeetingBlocks | null>(
        savedRow.meeting_blocks_json,
        null
      ),
      createdAt: String(savedRow.created_at || ''),
    });
  }
);

// =============================
// 3. DIAGNOSTIC SUGGESTIONS (2 CONSECUTIVE MONTHS OUT OF RANGE)
// =============================
phase3Router.get('/companies/:companyId/diagnostics/suggestions', (req: AuthRequest, res) => {
  const companyId = parseOwnedCompanyId(req, res);
  if (!companyId) return;

  const parsedQuery = periodQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: 'Período inválido para sugestões de diagnóstico.' });
    return;
  }

  const now = new Date();
  const year = parsedQuery.data.year ?? now.getFullYear();
  const month = parsedQuery.data.month ?? now.getMonth() + 1;

  const indicators = loadCompanyIndicators(companyId);
  const entries = loadCompanyEntriesForYears(companyId, [year, year - 1]);
  const goals = loadCompanyGoals(companyId);
  const existingDiagnostics = loadCompanyDiagnostics(companyId);

  const suggestions = detectTwoConsecutiveOutOfRangeIndicators({
    year,
    month,
    indicators,
    entries,
    goals,
    existingDiagnostics,
  });

  res.json(suggestions);
});
