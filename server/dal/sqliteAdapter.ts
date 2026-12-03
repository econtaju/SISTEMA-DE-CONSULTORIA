import fs from 'fs';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  DataAdapter,
  DatabaseEngineInfo,
  ExecuteResult,
  QueryExecutor,
  SqlParam,
} from './types.ts';

/**
 * SQLite implementation of `DataAdapter` backed by Node's built-in `node:sqlite` (`DatabaseSync`).
 * All queries strictly use parameterized prepared statements.
 */
export class SqliteDataAdapter implements DataAdapter {
  public readonly dialect = 'sqlite' as const;

  constructor(
    private readonly db: DatabaseSync,
    private readonly dbPath: string
  ) {}

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
  }

  async queryAll<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const info = this.db.prepare(sql).run(...(params as SQLInputValue[]));
    return {
      changes: Number(info.changes ?? 0),
      lastInsertRowid:
        info.lastInsertRowid !== undefined && info.lastInsertRowid !== null
          ? Number(info.lastInsertRowid)
          : null,
    };
  }

  async execRaw(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(this);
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

  async healthCheck(): Promise<boolean> {
    try {
      const row = await this.queryOne<{ ok: number }>('SELECT 1 as ok');
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  async getEngineInfo(): Promise<DatabaseEngineInfo> {
    let journalMode = 'WAL';
    try {
      const row = await this.queryOne<{ journal_mode?: string }>('PRAGMA journal_mode;');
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

  async getDatabaseSizeBytes(): Promise<number> {
    let total = 0;
    for (const candidate of [this.dbPath, `${this.dbPath}-wal`, `${this.dbPath}-shm`]) {
      if (fs.existsSync(candidate)) {
        total += fs.statSync(candidate).size;
      }
    }
    return total;
  }

  async close(): Promise<void> {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}
