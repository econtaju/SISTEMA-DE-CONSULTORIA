import fs from 'fs';
import path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import {
  buildTargetConsolidationPlan,
  type TargetDivergenceRecord,
} from '../src/utils/goalTargetResolver.ts';
import { env } from './env.ts';

const BACKUPS_DIR = env.backupDir;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatBackupTimestamp(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${yyyy}-${mm}-${dd}_${hh}${min}`;
}

/**
 * Generates a consistent SQLite backup into /backups/AAAA-MM-DD_HHmm.sqlite
 * before running any additive migration.
 */
export function createSqliteBackup(db: DatabaseSync, dbPath: string): string | null {
  if (!fs.existsSync(dbPath)) return null;
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }

  // Flush WAL frames into the main DB file so copyFileSync captures full state
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Non-fatal if WAL checkpoint cannot truncate (e.g. another reader)
  }

  const baseName = formatBackupTimestamp();
  let targetPath = path.join(BACKUPS_DIR, `${baseName}.sqlite`);
  if (fs.existsSync(targetPath)) {
    const sec = pad2(new Date().getSeconds());
    targetPath = path.join(BACKUPS_DIR, `${baseName}_${sec}.sqlite`);
  }

  fs.copyFileSync(dbPath, targetPath);
  return targetPath;
}

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

function hasMigration(db: DatabaseSync, id: string): boolean {
  const row = db
    .prepare(`SELECT id FROM schema_migrations WHERE id = ?`)
    .get(id) as { id: string } | undefined;
  return Boolean(row);
}

function recordMigration(db: DatabaseSync, id: string, details: Record<string, unknown>): void {
  db.prepare(
    `INSERT OR IGNORE INTO schema_migrations (id, applied_at, details_json) VALUES (?, datetime('now'), ?)`
  ).run(id, JSON.stringify(details));
}

export interface Phase1MigrationSummary {
  backupPath: string | null;
  appliedMigrations: string[];
  updatedIndicatorsCount: number;
  divergences: TargetDivergenceRecord[];
}

export function runPhase1AdditiveMigrations(
  db: DatabaseSync,
  dbPath: string
): Phase1MigrationSummary {
  // Always ensure additive tracking & audit log tables exist
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      details_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS meta_migration_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      indicator_id INTEGER NOT NULL,
      indicator_code TEXT NOT NULL,
      indicator_name TEXT NOT NULL,
      goal_id INTEGER NOT NULL,
      goal_name TEXT NOT NULL,
      previous_indicator_target REAL DEFAULT NULL,
      consolidated_goal_target REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const pendingIds = [
    '2026_11_phase1_company_usar_bsc',
    '2026_11_phase1_meta_consolidation',
  ].filter((id) => !hasMigration(db, id));

  let backupPath: string | null = null;
  if (pendingIds.length > 0) {
    backupPath = createSqliteBackup(db, dbPath);
    if (backupPath) {
      console.log(`[Migration] Backup SQLite gerado em: ${backupPath}`);
    }
  }

  const appliedMigrations: string[] = [];
  let updatedIndicatorsCount = 0;
  let divergences: TargetDivergenceRecord[] = [];

  // Migration 1: Add usar_bsc boolean flag (default 0 / desligado) on companies
  if (!hasMigration(db, '2026_11_phase1_company_usar_bsc')) {
    const addedCol = ensureColumn(db, 'companies', 'usar_bsc', `INTEGER NOT NULL DEFAULT 0`);
    recordMigration(db, '2026_11_phase1_company_usar_bsc', {
      addedColumn: addedCol,
      backupPath,
    });
    appliedMigrations.push('2026_11_phase1_company_usar_bsc');
  }

  // Migration 2: Consolidate duplicate target_value between Indicators and Goals (Goals wins)
  if (!hasMigration(db, '2026_11_phase1_meta_consolidation')) {
    const indRows = db
      .prepare(
        `SELECT id, company_id, code, name, target_value FROM indicators WHERE archived_at IS NULL`
      )
      .all() as {
      id: number;
      company_id: number;
      code: string;
      name: string;
      target_value: number | null;
    }[];

    const goalRows = db
      .prepare(
        `SELECT id, company_id, name, indicator_id, target_value, monthly_targets_json, updated_at
         FROM goals WHERE archived_at IS NULL AND indicator_id IS NOT NULL`
      )
      .all() as {
      id: number;
      company_id: number;
      name: string;
      indicator_id: number | null;
      target_value: number;
      monthly_targets_json: string;
      updated_at: string;
    }[];

    const plan = buildTargetConsolidationPlan(
      indRows.map((r) => ({
        id: r.id,
        companyId: r.company_id,
        code: r.code,
        name: r.name,
        targetValue: r.target_value,
      })),
      goalRows.map((g) => {
        let monthlyTargets: Record<string, number> = {};
        try {
          monthlyTargets = JSON.parse(g.monthly_targets_json || '{}');
        } catch {
          monthlyTargets = {};
        }
        return {
          id: g.id,
          companyId: g.company_id,
          name: g.name,
          indicatorId: g.indicator_id,
          targetValue: g.target_value,
          monthlyTargets,
          updatedAt: g.updated_at,
        };
      })
    );

    const updInd = db.prepare(`UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`);
    const insLog = db.prepare(`
      INSERT INTO meta_migration_logs (
        company_id, indicator_id, indicator_code, indicator_name,
        goal_id, goal_name, previous_indicator_target, consolidated_goal_target
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const u of plan.updates) {
      updInd.run(u.newTargetValue, u.indicatorId, u.companyId);
    }
    for (const d of plan.divergences) {
      insLog.run(
        d.companyId,
        d.indicatorId,
        d.indicatorCode,
        d.indicatorName,
        d.goalId,
        d.goalName,
        d.previousIndicatorTarget,
        d.consolidatedGoalTarget
      );
    }

    updatedIndicatorsCount = plan.updates.length;
    divergences = plan.divergences;

    // Persist a human-readable divergence report file inside /backups for easy consultant review
    if (!fs.existsSync(BACKUPS_DIR)) {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    }
    const reportPath = path.join(BACKUPS_DIR, 'meta-divergences-log.json');
    fs.writeFileSync(
      reportPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          backupPath,
          updatedIndicatorsCount,
          divergencesCount: divergences.length,
          divergences,
        },
        null,
        2
      ),
      'utf8'
    );

    if (divergences.length > 0) {
      console.log(
        `[Migration] Consolidação de metas: ${divergences.length} divergência(s) resolvida(s) com prioridade para a aba Metas. Log salvo em ${reportPath}`
      );
    } else {
      console.log(
        `[Migration] Consolidação de metas concluída sem divergências (${updatedIndicatorsCount} indicador(es) sincronizado(s)).`
      );
    }

    recordMigration(db, '2026_11_phase1_meta_consolidation', {
      updatedIndicatorsCount,
      divergencesCount: divergences.length,
      reportPath,
      backupPath,
    });
    appliedMigrations.push('2026_11_phase1_meta_consolidation');
  }

  return {
    backupPath,
    appliedMigrations,
    updatedIndicatorsCount,
    divergences,
  };
}

export interface Phase2MigrationSummary {
  backupPath: string | null;
  appliedMigrations: string[];
}

/**
 * Runs additive Phase 2 migrations safely:
 * - Creates a SQLite backup before applying any pending Phase 2 migration.
 * - Adds client RBAC columns on `users`: `client_company_id`, `is_active`, `invited_by`, `last_login_at`.
 * - Creates `client_dashboards` table storing draft & published Client Portal blocks per company.
 */
export function runPhase2AdditiveMigrations(
  db: DatabaseSync,
  dbPath: string
): Phase2MigrationSummary {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      details_json TEXT NOT NULL DEFAULT '{}'
    );
  `);

  const migrationId = '2026_11_phase2_client_portal_rbac';
  if (hasMigration(db, migrationId)) {
    return { backupPath: null, appliedMigrations: [] };
  }

  const backupPath = createSqliteBackup(db, dbPath);
  if (backupPath) {
    console.log(`[Migration] Backup SQLite pré-Fase 2 salvo em ${backupPath}`);
  }

  const userCols = new Set(
    (db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[]).map((c) => c.name)
  );
  if (!userCols.has('client_company_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN client_company_id INTEGER DEFAULT NULL;`);
  }
  if (!userCols.has('is_active')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;`);
  }
  if (!userCols.has('invited_by')) {
    db.exec(`ALTER TABLE users ADD COLUMN invited_by INTEGER DEFAULT NULL;`);
  }
  if (!userCols.has('last_login_at')) {
    db.exec(`ALTER TABLE users ADD COLUMN last_login_at TEXT DEFAULT NULL;`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_client_company
      ON users(client_company_id);

    CREATE TABLE IF NOT EXISTS client_dashboards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL UNIQUE,
      draft_blocks_json TEXT NOT NULL DEFAULT '[]',
      published_blocks_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      published_at TEXT DEFAULT NULL,
      published_by INTEGER DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );
  `);

  recordMigration(db, migrationId, {
    backupPath,
    tablesAdded: ['client_dashboards'],
    columnsAdded: [
      'users.client_company_id',
      'users.is_active',
      'users.invited_by',
      'users.last_login_at',
    ],
  });

  return {
    backupPath,
    appliedMigrations: [migrationId],
  };
}

export interface Phase3MigrationSummary {
  backupPath: string | null;
  appliedMigrations: string[];
}

/**
 * Runs additive Phase 3 migrations safely:
 * - Creates a SQLite backup before applying any pending Phase 3 migration.
 * - Adds `baseline_indicator_value` and `baseline_period_label` to `action_plans`.
 * - Adds `meeting_id` and `meeting_blocks_json` to `saved_reports`.
 * - Adds `indicator_id` to `diagnostics`.
 */
export function runPhase3AdditiveMigrations(
  db: DatabaseSync,
  dbPath: string
): Phase3MigrationSummary {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      details_json TEXT NOT NULL DEFAULT '{}'
    );
  `);

  const migrationId = '2026_11_phase3_workflow_connections';
  if (hasMigration(db, migrationId)) {
    return { backupPath: null, appliedMigrations: [] };
  }

  const backupPath = createSqliteBackup(db, dbPath);
  if (backupPath) {
    console.log(`[Migration] Backup SQLite pré-Fase 3 salvo em ${backupPath}`);
  }

  const ensureAdditiveColumn = (table: string, col: string, definition: string) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
    );
    if (!cols.has(col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
    }
  };

  ensureAdditiveColumn('action_plans', 'baseline_indicator_value', 'REAL DEFAULT NULL');
  ensureAdditiveColumn('action_plans', 'baseline_period_label', `TEXT NOT NULL DEFAULT ''`);
  ensureAdditiveColumn('saved_reports', 'meeting_id', 'INTEGER DEFAULT NULL');
  ensureAdditiveColumn('saved_reports', 'meeting_blocks_json', `TEXT NOT NULL DEFAULT '{}'`);
  ensureAdditiveColumn('diagnostics', 'indicator_id', 'INTEGER DEFAULT NULL');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_diagnostics_indicator
      ON diagnostics(company_id, indicator_id);
    CREATE INDEX IF NOT EXISTS idx_saved_reports_meeting
      ON saved_reports(company_id, meeting_id);
  `);

  recordMigration(db, migrationId, {
    backupPath,
    columnsAdded: [
      'action_plans.baseline_indicator_value',
      'action_plans.baseline_period_label',
      'saved_reports.meeting_id',
      'saved_reports.meeting_blocks_json',
      'diagnostics.indicator_id',
    ],
  });

  return {
    backupPath,
    appliedMigrations: [migrationId],
  };
}
