import assert from 'node:assert/strict';

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: T;
  rawText: string;
}

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'CONSULTANT' | 'CLIENT';
  title?: string;
  clientCompanyId?: number | null;
}

export interface CompanyDto {
  id: number;
  legalName: string;
  tradeName: string;
  usarBsc: boolean;
  status: string;
  segment?: string;
  taxRegime?: string;
}

export type GoalType =
  | 'increase'
  | 'decrease'
  | 'task_indicator'
  | 'target_percent'
  | 'target_range';

export interface LinkedActionsSummary {
  total: number;
  done: number;
  avgPercent: number;
  progressPercent?: number;
  status?: string;
}

export interface GoalDto {
  id: number;
  companyId: number;
  name: string;
  objectiveId: number | null;
  indicatorId: number | null;
  initialValue: number;
  currentValue: number | null;
  targetValue: number;
  rangeMin: number | null;
  rangeMax: number | null;
  tolerancePercent: number;
  startDate: string;
  dueDate: string;
  trackingMode: 'cumulative' | 'snapshot' | 'average';
  progressSource: 'metric' | 'activities';
  direction: 'higher_better' | 'lower_better' | 'target_range';
  status: 'atingida' | 'no_prazo' | 'atencao' | 'em_atraso';
  goalType?: GoalType | null;
  targetPercent?: number | null;
  targetTaskCount?: number | null;
  targetActionId?: number | null;
  linkedActionsSummary?: LinkedActionsSummary;
}

export interface ObjectiveDto {
  id: number;
  companyId: number;
  name: string;
  description: string;
  perspective: string;
  department: string;
  ownerName: string;
  priority: string;
  status: 'nao_iniciado' | 'em_andamento' | 'em_risco' | 'concluido';
  progressPercent?: number;
}

export interface ActionPlanDto {
  id: number;
  companyId: number;
  title: string;
  what: string;
  why: string;
  whereText: string;
  whenDate: string;
  who: string;
  how: string;
  howMuch: number;
  objectiveId: number | null;
  indicatorId: number | null;
  goalId: number | null;
  diagnosticId: number | null;
  priority: string;
  dueDate: string;
  completionPercent: number;
  checklist: { id: string; text: string; done: boolean }[];
  status: 'backlog' | 'todo' | 'in_progress' | 'waiting' | 'done';
  currentIndicatorValue?: number | null;
}

export interface IndicatorDto {
  id: number;
  companyId: number;
  code: string;
  name: string;
  unit: string;
  direction: 'higher_better' | 'lower_better' | 'target_range';
  targetValue: number | null;
  objectiveId: number | null;
}

export class ApiClient {
  public readonly baseUrl: string;
  public token: string | null;

  constructor(baseUrl: string, token: string | null = null) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
  }

  withToken(token: string | null): ApiClient {
    return new ApiClient(this.baseUrl, token);
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    expectedStatuses?: number[]
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const rawText = await res.text();
    let data: unknown = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = rawText;
      }
    }

    assert.ok(
      res.status < 500,
      `HTTP ${res.status} (>=500) on ${method} ${path}: ${rawText}`
    );

    if (expectedStatuses && !expectedStatuses.includes(res.status)) {
      assert.fail(
        `Expected HTTP ${expectedStatuses.join('/')} on ${method} ${path}, got ${res.status}: ${rawText}`
      );
    }

    return {
      status: res.status,
      ok: res.ok,
      data: data as T,
      rawText,
    };
  }

  getHealth() {
    return this.request<{ status: string; database: string; engine: string }>('GET', '/api/health');
  }

  getAuthStatus() {
    return this.request<{
      initialized: boolean;
      envPasscodeActive: boolean;
      singleUserMode: boolean;
      restrictedEmailSetup: boolean;
    }>('GET', '/api/auth/status');
  }

  async setupAdmin(input: {
    name: string;
    email: string;
    password: string;
    recoveryPhrase: string;
    title?: string;
  }) {
    const res = await this.request<{ token: string; user: AuthUser }>(
      'POST',
      '/api/auth/setup',
      input
    );
    if (res.ok && res.data?.token) {
      this.token = res.data.token;
    }
    return res;
  }

  async login(email: string, password: string) {
    const res = await this.request<{ token: string; user: AuthUser }>(
      'POST',
      '/api/auth/login',
      { email, password }
    );
    if (res.ok && res.data?.token) {
      this.token = res.data.token;
    }
    return res;
  }

  getMe() {
    return this.request<{ user: AuthUser }>('GET', '/api/auth/me');
  }

  logout() {
    return this.request<{ ok: boolean }>('POST', '/api/auth/logout');
  }

  listCompanies(includeArchived = false) {
    const qs = includeArchived ? '?includeArchived=1' : '';
    return this.request<CompanyDto[]>('GET', `/api/companies${qs}`);
  }

  createCompany(payload: {
    legalName: string;
    tradeName: string;
    usarBsc?: boolean;
    segment?: string;
    status?: string;
  }) {
    return this.request<CompanyDto>('POST', '/api/companies', payload);
  }

  updateCompany(companyId: number, payload: Record<string, unknown>) {
    return this.request<CompanyDto>('PUT', `/api/companies/${companyId}`, payload);
  }

  archiveCompany(companyId: number, restore = false) {
    return this.request<{ ok: boolean }>('POST', `/api/companies/${companyId}/archive`, { restore });
  }

  listIndicators(companyId: number) {
    return this.request<IndicatorDto[]>('GET', `/api/companies/${companyId}/indicators`);
  }

  createIndicator(
    companyId: number,
    payload: {
      name: string;
      code?: string;
      unit?: string;
      direction?: 'higher_better' | 'lower_better' | 'target_range';
      targetValue?: number | null;
      objectiveId?: number | null;
      perspective?: string;
      category?: string;
    }
  ) {
    return this.request<IndicatorDto>('POST', `/api/companies/${companyId}/indicators`, payload);
  }

  updateIndicator(companyId: number, indicatorId: number, payload: Record<string, unknown>) {
    return this.request<IndicatorDto>(
      'PUT',
      `/api/companies/${companyId}/indicators/${indicatorId}`,
      payload
    );
  }

  upsertEntriesBatch(
    companyId: number,
    entries: { indicatorId: number; year: number; month: number; value: number | null; notes?: string }[]
  ) {
    return this.request<{ savedCount: number }>('POST', `/api/companies/${companyId}/entries/batch`, {
      entries,
    });
  }

  getBsc(companyId: number) {
    return this.request<{ objectives: ObjectiveDto[]; relations: unknown[] }>(
      'GET',
      `/api/companies/${companyId}/bsc`
    );
  }

  createObjective(companyId: number, payload: Record<string, unknown>) {
    return this.request<ObjectiveDto>('POST', `/api/companies/${companyId}/bsc/objectives`, payload);
  }

  updateObjective(companyId: number, objectiveId: number, payload: Record<string, unknown>) {
    return this.request<ObjectiveDto>(
      'PUT',
      `/api/companies/${companyId}/bsc/objectives/${objectiveId}`,
      payload
    );
  }

  deleteObjective(companyId: number, objectiveId: number) {
    return this.request<{ ok: boolean }>(
      'DELETE',
      `/api/companies/${companyId}/bsc/objectives/${objectiveId}`
    );
  }

  listGoals(companyId: number) {
    return this.request<{ goals: GoalDto[]; history: unknown[]; progress: unknown[] }>(
      'GET',
      `/api/companies/${companyId}/goals`
    );
  }

  createGoal(companyId: number, payload: Record<string, unknown>) {
    return this.request<GoalDto>('POST', `/api/companies/${companyId}/goals`, payload);
  }

  updateGoal(companyId: number, goalId: number, payload: Record<string, unknown>) {
    return this.request<GoalDto>('PUT', `/api/companies/${companyId}/goals/${goalId}`, payload);
  }

  updateGoalProgress(
    companyId: number,
    goalId: number,
    payload: { year: number; month: number; value: number | null; notes?: string }
  ) {
    return this.request<{ goal: GoalDto; progress: unknown[]; history: unknown[] }>(
      'PUT',
      `/api/companies/${companyId}/goals/${goalId}/progress`,
      payload
    );
  }

  deleteGoal(companyId: number, goalId: number) {
    return this.request<{ ok: boolean }>('DELETE', `/api/companies/${companyId}/goals/${goalId}`);
  }

  listActionPlans(companyId: number) {
    return this.request<ActionPlanDto[]>('GET', `/api/companies/${companyId}/action-plans`);
  }

  createActionPlan(companyId: number, payload: Record<string, unknown>) {
    return this.request<ActionPlanDto>('POST', `/api/companies/${companyId}/action-plans`, payload);
  }

  updateActionPlan(companyId: number, actionId: number, payload: Record<string, unknown>) {
    return this.request<ActionPlanDto>(
      'PUT',
      `/api/companies/${companyId}/action-plans/${actionId}`,
      payload
    );
  }

  deleteActionPlan(companyId: number, actionId: number) {
    return this.request<{ ok: boolean }>(
      'DELETE',
      `/api/companies/${companyId}/action-plans/${actionId}`
    );
  }

  recomputeOkrCascade(companyId: number) {
    return this.request<{ ok: boolean }>(
      'POST',
      `/api/companies/${companyId}/okr-cascade/recompute`
    );
  }

  createDiagnostic(companyId: number, payload: Record<string, unknown>) {
    return this.request<Record<string, unknown>>(
      'POST',
      `/api/companies/${companyId}/diagnostics`,
      payload
    );
  }

  listDiagnostics(companyId: number) {
    return this.request<Record<string, unknown>[]>('GET', `/api/companies/${companyId}/diagnostics`);
  }

  createMeeting(companyId: number, payload: Record<string, unknown>) {
    return this.request<Record<string, unknown>>(
      'POST',
      `/api/companies/${companyId}/meetings`,
      payload
    );
  }

  listMeetings(companyId: number) {
    return this.request<Record<string, unknown>[]>('GET', `/api/companies/${companyId}/meetings`);
  }

  createReport(companyId: number, payload: Record<string, unknown>) {
    return this.request<Record<string, unknown>>(
      'POST',
      `/api/companies/${companyId}/reports`,
      payload
    );
  }

  listReports(companyId: number) {
    return this.request<Record<string, unknown>[]>('GET', `/api/companies/${companyId}/reports`);
  }

  createMindMap(companyId: number, payload: Record<string, unknown>) {
    return this.request<{ id: number; nodes: unknown[]; edges: unknown[] }>(
      'POST',
      `/api/companies/${companyId}/mindmaps`,
      payload
    );
  }

  transformMindMap(companyId: number, mapId: number, payload: Record<string, unknown>) {
    return this.request<{ created: { nodeId: string; entityId: number; targetType: string }[] }>(
      'POST',
      `/api/companies/${companyId}/mindmaps/${mapId}/transform`,
      payload
    );
  }

  createSimulation(companyId: number, payload: Record<string, unknown>) {
    return this.request<{ id: number; name: string }>(
      'POST',
      `/api/companies/${companyId}/simulations`,
      payload
    );
  }

  transformSimulationPlan(companyId: number, scenarioId: number, payload: Record<string, unknown>) {
    return this.request<{
      ok: boolean;
      createdObjectiveIds: number[];
      createdGoalIds: number[];
      createdActionIds: number[];
    }>('POST', `/api/companies/${companyId}/simulations/${scenarioId}/transform-plan`, payload);
  }

  getInitialAnalysis(companyId: number) {
    return this.request<{ companyId: number; input: Record<string, unknown> }>(
      'GET',
      `/api/companies/${companyId}/initial-analysis`
    );
  }

  applyInitialAnalysis(companyId: number, payload: Record<string, unknown>) {
    return this.request<{ ok: boolean; summary: Record<string, number> }>(
      'POST',
      `/api/companies/${companyId}/initial-analysis/apply`,
      payload
    );
  }

  saveAndPublishClientDashboard(companyId: number, blocks: Record<string, unknown>[]) {
    return this.request<Record<string, unknown>>(
      'POST',
      `/api/companies/${companyId}/client-dashboard/publish`,
      { blocks }
    );
  }

  previewClientDashboard(companyId: number, year: number, month: number, source: 'draft' | 'published' = 'published') {
    return this.request<Record<string, unknown>>(
      'GET',
      `/api/companies/${companyId}/client-dashboard/preview?year=${year}&month=${month}&source=${source}`
    );
  }

  createClientUser(
    companyId: number,
    payload: { name: string; email: string; password: string }
  ) {
    return this.request<{ user: { id: number; name: string; email: string; companyId: number } }>(
      'POST',
      `/api/companies/${companyId}/client-users`,
      payload
    );
  }

  requestAccess(payload: {
    name: string;
    email: string;
    companyName?: string;
    password?: string;
    reason: string;
  }) {
    return this.request<{ ok: boolean; requestId: number }>(
      'POST',
      '/api/auth/request-access',
      payload
    );
  }

  reviewAccessRequest(requestId: number, decision: 'approved' | 'rejected') {
    return this.request<{ ok: boolean; status: string }>(
      'POST',
      `/api/admin/access-requests/${requestId}/review`,
      { decision }
    );
  }

  async createApprovedClientUser(
    companyId: number,
    payload: { name: string; email: string; password: string; companyName?: string }
  ) {
    const created = await this.createClientUser(companyId, {
      name: payload.name,
      email: payload.email,
      password: payload.password,
    });
    assert.equal(created.status, 201);
    const reqRes = await this.withToken(null).requestAccess({
      name: payload.name,
      email: payload.email,
      companyName: payload.companyName ?? 'Portal Cliente',
      password: payload.password,
      reason: 'Liberar acesso ao Portal do Cliente em teste E2E',
    });
    assert.equal(reqRes.status, 201);
    const revRes = await this.reviewAccessRequest(reqRes.data.requestId, 'approved');
    assert.equal(revRes.status, 200);
    return created.data.user;
  }

  getPortalDashboard(year: number, month: number) {
    return this.request<Record<string, unknown>>(
      'GET',
      `/api/portal/dashboard?year=${year}&month=${month}`
    );
  }
}
