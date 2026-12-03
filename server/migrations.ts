import fs from 'fs';
import path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import {
  buildTargetConsolidationPlan,
  type TargetDivergenceRecord,
} from '../src/utils/goalTargetResolver.ts';
import { dataAdapter, sqliteDb } from './dal/index.ts';
import { resolvePhysicalTableName } from './dal/sqlDialect.ts';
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
 * before running any additive migration (SQLite mode only).
 */
export function createSqliteBackup(
  db: DatabaseSync | null,
  dbPath: string
): string | null {
  if (!db || dataAdapter.dialect !== 'sqlite') return null;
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

export async function ensureTableColumn(
  table: string,
  column: string,
  definition: string
): Promise<boolean> {
  if (dataAdapter.dialect === 'postgres') {
    const physicalTable = resolvePhysicalTableName(table, env.dbTablePrefix);
    const cols = await dataAdapter.queryAll<{ name: string }>(
      `SELECT column_name as name
       FROM information_schema.columns
       WHERE table_schema = ? AND table_name = ?`,
      [env.dbSchema, physicalTable]
    );
    if (!cols.some((c) => c.name === column)) {
      await dataAdapter.execRaw(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      return true;
    }
    return false;
  }

  const cols = await dataAdapter.queryAll<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) {
    await dataAdapter.execRaw(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

async function ensureSchemaMigrationsTable(): Promise<void> {
  await dataAdapter.execRaw(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      details_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
}

async function hasMigration(id: string): Promise<boolean> {
  const row = await dataAdapter.queryOne<{ id: string }>(
    `SELECT id FROM schema_migrations WHERE id = ?`,
    [id]
  );
  return Boolean(row);
}

async function recordMigration(
  id: string,
  details: Record<string, unknown>
): Promise<void> {
  await dataAdapter.execute(
    `INSERT OR IGNORE INTO schema_migrations (id, applied_at, details_json) VALUES (?, datetime('now'), ?)`,
    [id, JSON.stringify(details)]
  );
}

export interface Phase1MigrationSummary {
  backupPath: string | null;
  appliedMigrations: string[];
  updatedIndicatorsCount: number;
  divergences: TargetDivergenceRecord[];
}

export async function runPhase1AdditiveMigrations(
  dbPath: string
): Promise<Phase1MigrationSummary> {
  await ensureSchemaMigrationsTable();
  await dataAdapter.execRaw(`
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

  const checks = await Promise.all([
    hasMigration('2026_11_phase1_company_usar_bsc'),
    hasMigration('2026_11_phase1_meta_consolidation'),
  ]);
  const hasPending = checks.some((applied) => !applied);

  let backupPath: string | null = null;
  if (hasPending) {
    backupPath = createSqliteBackup(sqliteDb, dbPath);
    if (backupPath) {
      console.log(`[Migration] Backup SQLite gerado em: ${backupPath}`);
    }
  }

  const appliedMigrations: string[] = [];
  let updatedIndicatorsCount = 0;
  let divergences: TargetDivergenceRecord[] = [];

  // Migration 1: Add usar_bsc boolean flag (default 0 / desligado) on companies
  if (!(await hasMigration('2026_11_phase1_company_usar_bsc'))) {
    const addedCol = await ensureTableColumn(
      'companies',
      'usar_bsc',
      `INTEGER NOT NULL DEFAULT 0`
    );
    await recordMigration('2026_11_phase1_company_usar_bsc', {
      addedColumn: addedCol,
      backupPath,
    });
    appliedMigrations.push('2026_11_phase1_company_usar_bsc');
  }

  // Migration 2: Consolidate duplicate target_value between Indicators and Goals (Goals wins)
  if (!(await hasMigration('2026_11_phase1_meta_consolidation'))) {
    const indRows = await dataAdapter.queryAll<{
      id: number;
      company_id: number;
      code: string;
      name: string;
      target_value: number | null;
    }>(`SELECT id, company_id, code, name, target_value FROM indicators WHERE archived_at IS NULL`);

    const goalRows = await dataAdapter.queryAll<{
      id: number;
      company_id: number;
      name: string;
      indicator_id: number | null;
      target_value: number;
      monthly_targets_json: string;
      updated_at: string;
    }>(
      `SELECT id, company_id, name, indicator_id, target_value, monthly_targets_json, updated_at
       FROM goals WHERE archived_at IS NULL AND indicator_id IS NOT NULL`
    );

    const plan = buildTargetConsolidationPlan(
      indRows.map((r) => ({
        id: Number(r.id),
        companyId: Number(r.company_id),
        code: r.code,
        name: r.name,
        targetValue:
          r.target_value === null || r.target_value === undefined
            ? null
            : Number(r.target_value),
      })),
      goalRows.map((g) => {
        let monthlyTargets: Record<string, number> = {};
        try {
          monthlyTargets = JSON.parse(g.monthly_targets_json || '{}');
        } catch {
          monthlyTargets = {};
        }
        return {
          id: Number(g.id),
          companyId: Number(g.company_id),
          name: g.name,
          indicatorId: g.indicator_id === null ? null : Number(g.indicator_id),
          targetValue: Number(g.target_value),
          monthlyTargets,
          updatedAt: g.updated_at,
        };
      })
    );

    for (const u of plan.updates) {
      await dataAdapter.execute(
        `UPDATE indicators SET target_value = ? WHERE id = ? AND company_id = ?`,
        [u.newTargetValue, u.indicatorId, u.companyId]
      );
    }
    for (const d of plan.divergences) {
      await dataAdapter.execute(
        `INSERT INTO meta_migration_logs (
          company_id, indicator_id, indicator_code, indicator_name,
          goal_id, goal_name, previous_indicator_target, consolidated_goal_target
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.companyId,
          d.indicatorId,
          d.indicatorCode,
          d.indicatorName,
          d.goalId,
          d.goalName,
          d.previousIndicatorTarget,
          d.consolidatedGoalTarget,
        ]
      );
    }

    updatedIndicatorsCount = plan.updates.length;
    divergences = plan.divergences;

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

    await recordMigration('2026_11_phase1_meta_consolidation', {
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

export async function runPhase2AdditiveMigrations(
  dbPath: string
): Promise<Phase2MigrationSummary> {
  await ensureSchemaMigrationsTable();

  const migrationId = '2026_11_phase2_client_portal_rbac';
  if (await hasMigration(migrationId)) {
    return { backupPath: null, appliedMigrations: [] };
  }

  const backupPath = createSqliteBackup(sqliteDb, dbPath);
  if (backupPath) {
    console.log(`[Migration] Backup SQLite pré-Fase 2 salvo em ${backupPath}`);
  }

  await ensureTableColumn('users', 'client_company_id', 'INTEGER DEFAULT NULL');
  await ensureTableColumn('users', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  await ensureTableColumn('users', 'invited_by', 'INTEGER DEFAULT NULL');
  await ensureTableColumn('users', 'last_login_at', 'TEXT DEFAULT NULL');

  await dataAdapter.execRaw(`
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

  await recordMigration(migrationId, {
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

export async function runPhase3AdditiveMigrations(
  dbPath: string
): Promise<Phase3MigrationSummary> {
  await ensureSchemaMigrationsTable();

  const migrationId = '2026_11_phase3_workflow_connections';
  if (await hasMigration(migrationId)) {
    return { backupPath: null, appliedMigrations: [] };
  }

  const backupPath = createSqliteBackup(sqliteDb, dbPath);
  if (backupPath) {
    console.log(`[Migration] Backup SQLite pré-Fase 3 salvo em ${backupPath}`);
  }

  await ensureTableColumn('action_plans', 'baseline_indicator_value', 'REAL DEFAULT NULL');
  await ensureTableColumn('action_plans', 'baseline_period_label', `TEXT NOT NULL DEFAULT ''`);
  await ensureTableColumn('saved_reports', 'meeting_id', 'INTEGER DEFAULT NULL');
  await ensureTableColumn('saved_reports', 'meeting_blocks_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureTableColumn('diagnostics', 'indicator_id', 'INTEGER DEFAULT NULL');

  await dataAdapter.execRaw(`
    CREATE INDEX IF NOT EXISTS idx_diagnostics_indicator
      ON diagnostics(company_id, indicator_id);
    CREATE INDEX IF NOT EXISTS idx_saved_reports_meeting
      ON saved_reports(company_id, meeting_id);
  `);

  await recordMigration(migrationId, {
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
