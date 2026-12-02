import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  DataAdapter,
  DatabaseEngineInfo,
  ExecuteResult,
  SqlParam,
} from './types.ts';

/**
 * SQLite implementation of `DataAdapter` backed by Node's built-in `node:sqlite` (`DatabaseSync`).
 * All queries strictly use parameterized prepared statements.
 */
export class SqliteDataAdapter implements DataAdapter {
  public readonly dialect = 'sqlite' as const;

  constructor(private readonly db: DatabaseSync) {}

  queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T | undefined {
    return this.db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
  }

  queryAll<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T[] {
    return this.db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  execute(sql: string, params: SqlParam[] = []): ExecuteResult {
    const info = this.db.prepare(sql).run(...(params as SQLInputValue[]));
    return {
      changes: Number(info.changes ?? 0),
      lastInsertRowid:
        info.lastInsertRowid !== undefined && info.lastInsertRowid !== null
          ? Number(info.lastInsertRowid)
          : null,
    };
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection already rolled back
      }
      throw err;
    }
  }

  healthCheck(): boolean {
    try {
      const row = this.queryOne<{ ok: number }>('SELECT 1 as ok');
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  getEngineInfo(): DatabaseEngineInfo {
    let journalMode = 'WAL';
    try {
      const row = this.queryOne<{ journal_mode?: string }>('PRAGMA journal_mode;');
      if (row?.journal_mode) {
        journalMode = row.journal_mode.toUpperCase();
      }
    } catch {
      // keep default label
    }
    return {
      dialect: 'sqlite',
      engineLabel: `SQLite (${journalMode})`,
      journalMode,
      dalReadyForPostgres: true,
    };
  }
}
