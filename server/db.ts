import { dataAdapter } from './dal/index.ts';
import { assertSafeIdentifier } from './dal/sqlDialect.ts';
import { env } from './env.ts';
import {
  evaluateFormula,
  sortIndicatorsTopologically,
} from '../src/utils/formulaEngine.ts';
import {
  ensureTableColumn,
  runPhase1AdditiveMigrations,
  runPhase2AdditiveMigrations,
  runPhase3AdditiveMigrations,
} from './migrations.ts';

export const DB_PATH = env.dbPath;

export async function initializeDatabase(): Promise<void> {
  if (dataAdapter.dialect === 'postgres') {
    const safeSchema = assertSafeIdentifier(env.dbSchema, 'BPH_DB_SCHEMA');
    await dataAdapter.execRaw(`CREATE SCHEMA IF NOT EXISTS "${safeSchema}";`);
  }

  await dataAdapter.execRaw(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      recovery_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'ADMIN',
      title TEXT DEFAULT 'Consultor Empresarial',
      phone TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      legal_name TEXT NOT NULL,
      trade_name TEXT NOT NULL,
      cnpj TEXT DEFAULT '',
      logo_url TEXT DEFAULT '',
      segment TEXT DEFAULT '',
      tax_regime TEXT DEFAULT 'Lucro Presumido',
      contact_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      city TEXT DEFAULT '',
      state TEXT DEFAULT '',
      consulting_start_date TEXT DEFAULT '',
      consulting_types_json TEXT NOT NULL DEFAULT '[]',
      monitoring_frequency TEXT DEFAULT 'Mensal',
      description TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ativo',
      is_demo INTEGER NOT NULL DEFAULT 0,
      mission TEXT DEFAULT '',
      vision TEXT DEFAULT '',
      values_text TEXT DEFAULT '',
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_companies_owner ON companies(owner_id);

    CREATE TABLE IF NOT EXISTS consulting_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      UNIQUE(owner_id, name)
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      manager TEXT DEFAULT '',
      UNIQUE(company_id, name)
    );

    CREATE TABLE IF NOT EXISTS indicator_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#6366F1',
      UNIQUE(company_id, name)
    );

    CREATE TABLE IF NOT EXISTS strategic_objectives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      perspective TEXT NOT NULL DEFAULT 'financeira',
      department TEXT DEFAULT 'Diretoria',
      justification TEXT DEFAULT '',
      owner_name TEXT DEFAULT '',
      start_date TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'alta',
      status TEXT NOT NULL DEFAULT 'em_andamento',
      weight REAL NOT NULL DEFAULT 1,
      diagnostic_id INTEGER DEFAULT NULL,
      mind_map_node_id TEXT DEFAULT NULL,
      parent_objective_id INTEGER DEFAULT NULL,
      initiatives_json TEXT NOT NULL DEFAULT '[]',
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_objectives_company ON strategic_objectives(company_id);

    CREATE TABLE IF NOT EXISTS objective_relations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      source_objective_id INTEGER NOT NULL REFERENCES strategic_objectives(id) ON DELETE CASCADE,
      target_objective_id INTEGER NOT NULL REFERENCES strategic_objectives(id) ON DELETE CASCADE,
      description TEXT DEFAULT '',
      UNIQUE(company_id, source_objective_id, target_objective_id)
    );

    CREATE TABLE IF NOT EXISTS indicators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Financeiros',
      department TEXT DEFAULT 'Financeiro',
      perspective TEXT NOT NULL DEFAULT 'financeira',
      objective_id INTEGER DEFAULT NULL REFERENCES strategic_objectives(id) ON DELETE SET NULL,
      unit TEXT NOT NULL DEFAULT 'currency',
      custom_unit TEXT DEFAULT '',
      type TEXT NOT NULL DEFAULT 'manual',
      formula TEXT DEFAULT '',
      aggregation TEXT NOT NULL DEFAULT 'sum',
      frequency TEXT NOT NULL DEFAULT 'mensal',
      source TEXT DEFAULT '',
      owner_name TEXT DEFAULT '',
      reference_value REAL DEFAULT NULL,
      target_value REAL DEFAULT NULL,
      target_range_min REAL DEFAULT NULL,
      target_range_max REAL DEFAULT NULL,
      performance_bands_json TEXT NOT NULL DEFAULT '{}',
      direction TEXT NOT NULL DEFAULT 'higher_better',
      decimals INTEGER NOT NULL DEFAULT 2,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ativo',
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_indicators_company ON indicators(company_id);

    CREATE TABLE IF NOT EXISTS monthly_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      indicator_id INTEGER NOT NULL REFERENCES indicators(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      value REAL DEFAULT NULL,
      source TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      is_calculated INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, indicator_id, year, month)
    );
    CREATE INDEX IF NOT EXISTS idx_entries_company_year ON monthly_entries(company_id, year);

    CREATE TABLE IF NOT EXISTS entry_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      indicator_id INTEGER NOT NULL REFERENCES indicators(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      old_value REAL DEFAULT NULL,
      new_value REAL DEFAULT NULL,
      changed_by TEXT NOT NULL DEFAULT 'Consultor',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dashboards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      department TEXT DEFAULT 'Executivo',
      description TEXT DEFAULT '',
      widgets_json TEXT NOT NULL DEFAULT '[]',
      is_default INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dashboards_company ON dashboards(company_id);

    CREATE TABLE IF NOT EXISTS diagnostics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'problema',
      area TEXT DEFAULT 'Financeiro',
      perspective TEXT NOT NULL DEFAULT 'financeira',
      cause TEXT DEFAULT '',
      impact INTEGER NOT NULL DEFAULT 3,
      gravity INTEGER NOT NULL DEFAULT 3,
      urgency INTEGER NOT NULL DEFAULT 3,
      priority TEXT NOT NULL DEFAULT 'alta',
      evidences TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      identified_date TEXT NOT NULL DEFAULT (date('now')),
      status TEXT NOT NULL DEFAULT 'aberto',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      mind_map_node_id TEXT DEFAULT NULL,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_diagnostics_company ON diagnostics(company_id);

    CREATE TABLE IF NOT EXISTS mind_maps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Mapa Mental de Diagnóstico BSC',
      nodes_json TEXT NOT NULL DEFAULT '[]',
      edges_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_mindmaps_company ON mind_maps(company_id);

    CREATE TABLE IF NOT EXISTS goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      objective_id INTEGER DEFAULT NULL REFERENCES strategic_objectives(id) ON DELETE SET NULL,
      indicator_id INTEGER DEFAULT NULL REFERENCES indicators(id) ON DELETE SET NULL,
      initial_value REAL NOT NULL DEFAULT 0,
      current_value REAL DEFAULT NULL,
      target_value REAL NOT NULL DEFAULT 0,
      range_min REAL DEFAULT NULL,
      range_max REAL DEFAULT NULL,
      tolerance_percent REAL NOT NULL DEFAULT 10,
      start_date TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      monthly_targets_json TEXT NOT NULL DEFAULT '{}',
      owner_name TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'alta',
      direction TEXT NOT NULL DEFAULT 'higher_better',
      status TEXT NOT NULL DEFAULT 'no_prazo',
      notes TEXT DEFAULT '',
      archived_at TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_goals_company ON goals(company_id);

    CREATE TABLE IF NOT EXISTS goal_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      previous_target REAL NOT NULL,
      new_target REAL NOT NULL,
      previous_current REAL DEFAULT NULL,
      new_current REAL DEFAULT NULL,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS goal_monthly_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      value REAL DEFAULT NULL,
      notes TEXT DEFAULT '',
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(goal_id, year, month)
    );
    CREATE INDEX IF NOT EXISTS idx_goal_progress_goal ON goal_monthly_progress(goal_id, year, month);
    CREATE INDEX IF NOT EXISTS idx_goal_progress_company ON goal_monthly_progress(company_id, year, month);

    CREATE TABLE IF NOT EXISTS action_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      what TEXT DEFAULT '',
      why TEXT DEFAULT '',
      where_text TEXT DEFAULT '',
      when_date TEXT DEFAULT '',
      who TEXT DEFAULT '',
      how TEXT DEFAULT '',
      how_much REAL NOT NULL DEFAULT 0,
      objective_id INTEGER DEFAULT NULL REFERENCES strategic_objectives(id) ON DELETE SET NULL,
      indicator_id INTEGER DEFAULT NULL REFERENCES indicators(id) ON DELETE SET NULL,
      goal_id INTEGER DEFAULT NULL REFERENCES goals(id) ON DELETE SET NULL,
      diagnostic_id INTEGER DEFAULT NULL REFERENCES diagnostics(id) ON DELETE SET NULL,
      meeting_id INTEGER DEFAULT NULL,
      priority TEXT NOT NULL DEFAULT 'alta',
      start_date TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      completion_percent INTEGER NOT NULL DEFAULT 0,
      checklist_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_actions_company ON action_plans(company_id);

    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      meeting_date TEXT NOT NULL,
      title TEXT NOT NULL,
      participants TEXT DEFAULT '',
      agenda TEXT DEFAULT '',
      results_analyzed TEXT DEFAULT '',
      positives TEXT DEFAULT '',
      problems_identified TEXT DEFAULT '',
      decisions TEXT DEFAULT '',
      pending_items TEXT DEFAULT '',
      recommendations TEXT DEFAULT '',
      next_steps TEXT DEFAULT '',
      next_meeting_date TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_meetings_company ON meetings(company_id);

    CREATE TABLE IF NOT EXISTS saved_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      report_type TEXT NOT NULL DEFAULT 'mensal',
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      selected_indicator_ids_json TEXT NOT NULL DEFAULT '[]',
      include_charts INTEGER NOT NULL DEFAULT 1,
      include_objectives INTEGER NOT NULL DEFAULT 1,
      include_goals INTEGER NOT NULL DEFAULT 1,
      include_actions INTEGER NOT NULL DEFAULT 1,
      include_diagnostics INTEGER NOT NULL DEFAULT 1,
      observations TEXT DEFAULT '',
      consultant_conclusion TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Consultoria financeira',
      description TEXT DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_id INTEGER DEFAULT NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_owner ON audit_logs(owner_id, created_at);

    CREATE TABLE IF NOT EXISTS mind_map_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mind_map_id INTEGER NOT NULL REFERENCES mind_maps(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Versão salva',
      nodes_json TEXT NOT NULL DEFAULT '[]',
      edges_json TEXT NOT NULL DEFAULT '[]',
      viewport_json TEXT NOT NULL DEFAULT '{"x":0,"y":0,"zoom":0.85}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_mm_versions_map ON mind_map_versions(mind_map_id, created_at);

    CREATE TABLE IF NOT EXISTS simulation_scenarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      model_type TEXT NOT NULL DEFAULT 'personalizado',
      description TEXT DEFAULT '',
      objective TEXT DEFAULT '',
      base_period_mode TEXT NOT NULL DEFAULT 'month',
      base_year INTEGER NOT NULL DEFAULT 2026,
      base_month INTEGER NOT NULL DEFAULT 11,
      base_custom_start TEXT DEFAULT '',
      base_custom_end TEXT DEFAULT '',
      baseline_snapshot_json TEXT NOT NULL DEFAULT '{}',
      variables_json TEXT NOT NULL DEFAULT '[]',
      behavior_rules_json TEXT NOT NULL DEFAULT '[]',
      dre_config_json TEXT NOT NULL DEFAULT '[]',
      projection_config_json TEXT NOT NULL DEFAULT '{"horizonMonths":12,"startYear":2026,"startMonth":12,"defaultBehavior":"constant"}',
      conflict_mode TEXT NOT NULL DEFAULT 'keep_formula',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ativo',
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sim_company ON simulation_scenarios(company_id);

    CREATE TABLE IF NOT EXISTS company_initial_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
      input_json TEXT NOT NULL DEFAULT '{}',
      last_applied_at TEXT DEFAULT NULL,
      applied_year INTEGER DEFAULT NULL,
      applied_month INTEGER DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_init_analysis_company ON company_initial_analyses(company_id);

    CREATE TABLE IF NOT EXISTS gamification_squads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'Comercial',
      xp INTEGER NOT NULL DEFAULT 0,
      target_xp INTEGER NOT NULL DEFAULT 5000,
      goal_attainment_pct REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gam_squads_company ON gamification_squads(company_id);

    CREATE TABLE IF NOT EXISTS gamification_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      squad_id INTEGER NOT NULL REFERENCES gamification_squads(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Especialista',
      initials TEXT NOT NULL DEFAULT 'OP',
      xp INTEGER NOT NULL DEFAULT 0,
      streak_days INTEGER NOT NULL DEFAULT 1,
      quota_attainment_pct REAL NOT NULL DEFAULT 0,
      deals_won_count INTEGER NOT NULL DEFAULT 0,
      tickets_resolved_count INTEGER NOT NULL DEFAULT 0,
      sla_rate_pct REAL NOT NULL DEFAULT 100,
      last_checkin_date TEXT DEFAULT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gam_members_company ON gamification_members(company_id);

    CREATE TABLE IF NOT EXISTS gamification_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      scope TEXT NOT NULL DEFAULT 'individual',
      category TEXT NOT NULL DEFAULT 'comercial',
      squad_id INTEGER DEFAULT NULL REFERENCES gamification_squads(id) ON DELETE SET NULL,
      owner_member_id INTEGER DEFAULT NULL REFERENCES gamification_members(id) ON DELETE SET NULL,
      owner_name TEXT NOT NULL DEFAULT '',
      metric_unit TEXT NOT NULL DEFAULT 'un',
      current_value REAL NOT NULL DEFAULT 0,
      target_value REAL NOT NULL DEFAULT 1,
      xp_reward INTEGER NOT NULL DEFAULT 200,
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ativo',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gam_challenges_company ON gamification_challenges(company_id);

    CREATE TABLE IF NOT EXISTS gamification_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      member_id INTEGER DEFAULT NULL REFERENCES gamification_members(id) ON DELETE SET NULL,
      member_name TEXT NOT NULL DEFAULT '',
      squad_name TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL DEFAULT 'challenge_step',
      title TEXT NOT NULL,
      xp_delta INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gam_events_company ON gamification_events(company_id);

    CREATE TABLE IF NOT EXISTS commercial_deals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      client_name TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'prospeccao',
      value REAL NOT NULL DEFAULT 0,
      probability INTEGER NOT NULL DEFAULT 20,
      owner_member_id INTEGER DEFAULT NULL REFERENCES gamification_members(id) ON DELETE SET NULL,
      owner_name TEXT NOT NULL DEFAULT '',
      expected_close_date TEXT DEFAULT '',
      next_action TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_deals_company ON commercial_deals(company_id);

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      protocol TEXT NOT NULL,
      client_name TEXT NOT NULL,
      subject TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Operação',
      priority TEXT NOT NULL DEFAULT 'media',
      status TEXT NOT NULL DEFAULT 'aberto',
      owner_member_id INTEGER DEFAULT NULL REFERENCES gamification_members(id) ON DELETE SET NULL,
      owner_name TEXT NOT NULL DEFAULT '',
      sla_target_minutes INTEGER NOT NULL DEFAULT 30,
      first_response_minutes INTEGER NOT NULL DEFAULT 12,
      within_sla INTEGER NOT NULL DEFAULT 1,
      csat_score REAL DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_company ON support_tickets(company_id);

    -- Controle de acesso único & notificações administrativas
    CREATE TABLE IF NOT EXISTS access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_name TEXT NOT NULL DEFAULT '',
      requester_email TEXT NOT NULL,
      company_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      requested_password_hash TEXT NOT NULL DEFAULT '',
      request_type TEXT NOT NULL DEFAULT 'manual_request',
      status TEXT NOT NULL DEFAULT 'pending',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      email_sent INTEGER NOT NULL DEFAULT 0,
      email_error TEXT NOT NULL DEFAULT '',
      reviewed_by_user_id INTEGER,
      review_note TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_access_requests_email ON access_requests(requester_email);

    CREATE TABLE IF NOT EXISTS admin_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_request_id INTEGER,
      category TEXT NOT NULL DEFAULT 'access_request',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      requester_email TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      email_sent INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (access_request_id) REFERENCES access_requests(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_admin_notifications_read ON admin_notifications(is_read, created_at);

    -- Responsáveis cadastrados por empresa para atribuição em Objetivos, KRs e Atividades
    CREATE TABLE IF NOT EXISTS company_responsibles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role_title TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL DEFAULT '#D4AF37',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_company_responsibles_company ON company_responsibles(company_id, is_active);

    -- Plataforma Operável por IA: Integrações Externas (API, MCP, CLI) com permissões granulares
    CREATE TABLE IF NOT EXISTS ai_integrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      application TEXT NOT NULL DEFAULT 'custom',
      description TEXT DEFAULT '',
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active',
      allowed_company_ids_json TEXT NOT NULL DEFAULT '[]',
      allow_all_companies INTEGER NOT NULL DEFAULT 0,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
      expires_at TEXT DEFAULT NULL,
      last_used_at TEXT DEFAULT NULL,
      created_by_name TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_integrations_owner ON ai_integrations(owner_id, status);

    -- Logs de auditoria detalhados para operações de IA (API v1, MCP e CLI)
    CREATE TABLE IF NOT EXISTS ai_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      integration_id INTEGER DEFAULT NULL REFERENCES ai_integrations(id) ON DELETE SET NULL,
      integration_name TEXT DEFAULT '',
      actor_name TEXT DEFAULT '',
      channel TEXT NOT NULL DEFAULT 'api',
      company_id INTEGER DEFAULT NULL,
      tool_name TEXT DEFAULT '',
      module TEXT NOT NULL DEFAULT 'system',
      operation TEXT NOT NULL,
      record_ref TEXT DEFAULT '',
      changes_json TEXT NOT NULL DEFAULT '{}',
      result_summary TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_audit_owner_date ON ai_audit_logs(owner_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_audit_company ON ai_audit_logs(company_id, created_at);

    -- Controle de idempotência para operações de escrita na API v1
    CREATE TABLE IF NOT EXISTS ai_idempotency_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 200,
      response_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(owner_id, idempotency_key, method, path)
    );

    -- Fila de Aprovação Human-in-the-Loop (HITL) para operações propostas por agentes de IA
    CREATE TABLE IF NOT EXISTS ai_approval_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      integration_id INTEGER DEFAULT NULL REFERENCES ai_integrations(id) ON DELETE SET NULL,
      integration_name TEXT DEFAULT '',
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      module TEXT NOT NULL,
      action_type TEXT NOT NULL,
      title TEXT NOT NULL,
      rationale TEXT DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      decision_notes TEXT DEFAULT '',
      decided_by_name TEXT DEFAULT '',
      decided_at TEXT DEFAULT NULL,
      execution_result_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_approvals_owner_status ON ai_approval_requests(owner_id, status, created_at);

    -- Webhooks de eventos de consultoria (n8n, Slack, WhatsApp, automações externas)
    CREATE TABLE IF NOT EXISTS ai_webhooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      secret_key TEXT NOT NULL,
      events_json TEXT NOT NULL DEFAULT '[]',
      company_id INTEGER DEFAULT NULL REFERENCES companies(id) ON DELETE CASCADE,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_triggered_at TEXT DEFAULT NULL,
      last_status_code INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_webhooks_owner ON ai_webhooks(owner_id, is_active);

    -- Histórico de entregas de Webhooks
    CREATE TABLE IF NOT EXISTS ai_webhook_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      webhook_id INTEGER NOT NULL REFERENCES ai_webhooks(id) ON DELETE CASCADE,
      event_name TEXT NOT NULL,
      company_id INTEGER DEFAULT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      response_status INTEGER DEFAULT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      error_message TEXT DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_webhook_deliveries_hook ON ai_webhook_deliveries(webhook_id, created_at);
  `);

  // Safe non-destructive column migrations for existing databases
  await ensureTableColumn('mind_maps', 'description', `TEXT DEFAULT ''`);
  await ensureTableColumn('mind_maps', 'purpose', `TEXT DEFAULT ''`);
  await ensureTableColumn('mind_maps', 'layout_mode', `TEXT NOT NULL DEFAULT 'free'`);
  await ensureTableColumn('mind_maps', 'layout_type', `TEXT NOT NULL DEFAULT 'radial'`);
  await ensureTableColumn('mind_maps', 'viewport_json', `TEXT NOT NULL DEFAULT '{"x":0,"y":0,"zoom":0.85}'`);
  await ensureTableColumn('mind_maps', 'archived_at', `TEXT DEFAULT NULL`);
  await ensureTableColumn('mind_maps', 'created_at', `TEXT NOT NULL DEFAULT ''`);

  await ensureTableColumn('strategic_objectives', 'scenario_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('strategic_objectives', 'progress_percent', `REAL NOT NULL DEFAULT 0`);
  await ensureTableColumn('strategic_objectives', 'responsible_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('goals', 'scenario_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('goals', 'tracking_mode', `TEXT NOT NULL DEFAULT 'snapshot'`);
  await ensureTableColumn('goals', 'progress_source', `TEXT NOT NULL DEFAULT 'metric'`);
  await ensureTableColumn('goals', 'responsible_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('goals', 'goal_type', `TEXT DEFAULT NULL`);
  await ensureTableColumn('goals', 'target_percent', `DOUBLE PRECISION DEFAULT NULL`);
  await ensureTableColumn('goals', 'target_task_count', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('goals', 'target_action_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('action_plans', 'scenario_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('action_plans', 'responsible_id', `INTEGER DEFAULT NULL`);
  await ensureTableColumn('access_requests', 'requested_password_hash', `TEXT NOT NULL DEFAULT ''`);

  // Run additive Phase 1, Phase 2 & Phase 3 migrations
  await runPhase1AdditiveMigrations(DB_PATH);
  await runPhase2AdditiveMigrations(DB_PATH);
  await runPhase3AdditiveMigrations(DB_PATH);
}

export async function logAudit(
  ownerId: number,
  companyId: number | null,
  action: string,
  entity: string,
  summary: string
): Promise<void> {
  await dataAdapter.execute(
    `INSERT INTO audit_logs (owner_id, company_id, action, entity, summary) VALUES (?, ?, ?, ?, ?)`,
    [ownerId, companyId, action, entity, summary]
  );
}

/**
 * Recalculates all calculated/accumulated/comparative indicators for a company across given years
 * in topological dependency order and persists results into monthly_entries.
 */
export async function recalculateCompanyFormulas(
  companyId: number,
  years?: number[]
): Promise<void> {
  const rawIndicators = await dataAdapter.queryAll<{
    id: number;
    code: string;
    type: string;
    formula: string;
    unit: string;
    target_value: number | null;
  }>(
    `SELECT id, code, type, formula, unit, target_value FROM indicators WHERE company_id = ? AND archived_at IS NULL`,
    [companyId]
  );

  const calcIndicators = sortIndicatorsTopologically(
    rawIndicators.filter((i) => i.formula && i.formula.trim().length > 0)
  );
  if (calcIndicators.length === 0) return;

  // Determine years to recalculate
  let targetYears = years && years.length > 0 ? [...new Set(years)] : [];
  if (targetYears.length === 0) {
    const yearRows = await dataAdapter.queryAll<{ year: number }>(
      `SELECT DISTINCT year FROM monthly_entries WHERE company_id = ? ORDER BY year ASC`,
      [companyId]
    );
    targetYears = yearRows.map((r) => Number(r.year));
  }
  if (targetYears.length === 0) return;
  targetYears.sort((a, b) => a - b);

  // Load all entries for the company (including prior year for PREV)
  const minYear = targetYears[0] - 1;
  const maxYear = targetYears[targetYears.length - 1];
  const entryRows = await dataAdapter.queryAll<{
    indicator_id: number;
    year: number;
    month: number;
    value: number | null;
  }>(
    `SELECT indicator_id, year, month, value FROM monthly_entries WHERE company_id = ? AND year >= ? AND year <= ?`,
    [companyId, minYear, maxYear]
  );

  const codeById = new Map(rawIndicators.map((i) => [Number(i.id), i.code]));
  // map key: `${code}|${year}|${month}` -> number | null
  const valMap = new Map<string, number | null>();
  for (const row of entryRows) {
    const code = codeById.get(Number(row.indicator_id));
    if (code) {
      valMap.set(
        `${code}|${Number(row.year)}|${Number(row.month)}`,
        row.value === null || row.value === undefined ? null : Number(row.value)
      );
    }
  }

  await dataAdapter.transaction(async (tx) => {
    for (const year of targetYears) {
      for (let month = 1; month <= 12; month++) {
        for (const ind of calcIndicators) {
          const result = evaluateFormula(ind.formula, {
            getCurrentValue: (code) => {
              const k = `${code}|${year}|${month}`;
              return valMap.has(k) ? (valMap.get(k) ?? null) : null;
            },
            getPreviousValue: (code) => {
              const pm = month === 1 ? 12 : month - 1;
              const py = month === 1 ? year - 1 : year;
              const k = `${code}|${py}|${pm}`;
              return valMap.has(k) ? (valMap.get(k) ?? null) : null;
            },
            getYtdValue: (code) => {
              let sum = 0;
              let count = 0;
              for (let m = 1; m <= month; m++) {
                const v = valMap.get(`${code}|${year}|${m}`);
                if (v !== null && v !== undefined) {
                  sum += v;
                  count++;
                }
              }
              return count > 0 ? sum : null;
            },
            getAvgValue: (code) => {
              let sum = 0;
              let count = 0;
              for (let m = 1; m <= month; m++) {
                const v = valMap.get(`${code}|${year}|${m}`);
                if (v !== null && v !== undefined) {
                  sum += v;
                  count++;
                }
              }
              return count > 0 ? sum / count : null;
            },
          });

          valMap.set(`${ind.code}|${year}|${month}`, result.value);
          if (result.value !== null) {
            await tx.execute(
              `INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated, updated_at)
               VALUES (?, ?, ?, ?, ?, 'Fórmula automática', '', 1, datetime('now'))
               ON CONFLICT(company_id, indicator_id, year, month)
               DO UPDATE SET value = excluded.value, is_calculated = 1, updated_at = datetime('now')`,
              [companyId, ind.id, year, month, result.value]
            );
          } else {
            await tx.execute(
              `UPDATE monthly_entries SET value = NULL, updated_at = datetime('now')
               WHERE company_id = ? AND indicator_id = ? AND year = ? AND month = ? AND is_calculated = 1`,
              [companyId, ind.id, year, month]
            );
          }
        }
      }
    }
  });
}
