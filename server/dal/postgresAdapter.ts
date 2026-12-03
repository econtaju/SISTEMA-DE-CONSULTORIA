import { AsyncLocalStorage } from 'async_hooks';
import pg from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';
import {
  assertSafeIdentifier,
  assertSafeTablePrefix,
  translateSqliteToPostgres,
} from './sqlDialect.ts';
import type {
  DataAdapter,
  DatabaseEngineInfo,
  ExecuteResult,
  QueryExecutor,
  SqlParam,
} from './types.ts';

const { Pool, types } = pg;

// Parse PostgreSQL int8 (COUNT(*), etc.) and numeric as JS numbers to match SQLite semantics
types.setTypeParser(20, (val: string) => Number(val));
types.setTypeParser(1700, (val: string) => Number(val));

export interface PostgresAdapterConfig {
  connectionString: string;
  schema: string;
  tablePrefix: string;
  sslMode: 'auto' | 'require' | 'verify-full' | 'disable';
}

function resolveSslConfig(
  connectionString: string,
  sslMode: PostgresAdapterConfig['sslMode']
): boolean | { rejectUnauthorized: boolean } {
  if (sslMode === 'disable') return false;
  if (sslMode === 'verify-full') return { rejectUnauthorized: true };
  if (sslMode === 'require') return { rejectUnauthorized: false };

  const lower = connectionString.toLowerCase();
  const isLocal =
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable');
  return isLocal ? false : { rejectUnauthorized: false };
}

/**
 * PostgreSQL / Supabase implementation of `DataAdapter`.
 *
 * Isolates all tables inside a dedicated schema (e.g. `bph_consultoria`) and
 * renames every table/index with a unique prefix (e.g. `bph_users`, `bph_companies`),
 * ensuring zero conflicts with other projects in the same Supabase database.
 */
export class PostgresDataAdapter implements DataAdapter {
  public readonly dialect = 'postgres' as const;
  public readonly schema: string;
  public readonly tablePrefix: string;

  private readonly pool: pg.Pool;
  private readonly txStorage = new AsyncLocalStorage<PoolClient>();

  constructor(config: PostgresAdapterConfig) {
    if (!config.connectionString) {
      throw new Error(
        'DATABASE_URL não configurada. Informe a Connection String do Supabase/PostgreSQL no arquivo .env.'
      );
    }

    this.schema = assertSafeIdentifier(config.schema, 'BPH_DB_SCHEMA');
    this.tablePrefix = assertSafeTablePrefix(config.tablePrefix);

    this.pool = new Pool({
      connectionString: config.connectionString,
      ssl: resolveSslConfig(config.connectionString, config.sslMode),
      max: process.env.VERCEL ? 3 : 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
  }

  private translate(sql: string, autoReturningId = false): string {
    return translateSqliteToPostgres(sql, {
      schema: this.schema,
      tablePrefix: this.tablePrefix,
      autoReturningId,
    });
  }

  private async runQuery<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params: SqlParam[],
    autoReturningId = false,
    explicitClient?: PoolClient
  ): Promise<pg.QueryResult<T>> {
    const pgSql = this.translate(sql, autoReturningId);
    const client = explicitClient ?? this.txStorage.getStore();
    if (client) {
      return client.query<T>(pgSql, params);
    }
    return this.pool.query<T>(pgSql, params);
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | undefined> {
    const res = await this.runQuery<T & QueryResultRow>(sql, params, false);
    return res.rows[0];
  }

  async queryAll<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    const res = await this.runQuery<T & QueryResultRow>(sql, params, false);
    return res.rows;
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const res = await this.runQuery<{ id?: number | string }>(sql, params, true);
    const rawId = res.rows[0]?.id;
    return {
      changes: Number(res.rowCount ?? 0),
      lastInsertRowid:
        rawId !== undefined && rawId !== null && Number.isFinite(Number(rawId))
          ? Number(rawId)
          : null,
    };
  }

  async execRaw(sql: string): Promise<void> {
    const pgSql = this.translate(sql, false);
    const client = this.txStorage.getStore();
    if (client) {
      await client.query(pgSql);
      return;
    }
    await this.pool.query(pgSql);
  }

  async transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    // Re-use active transaction if nested
    const existingClient = this.txStorage.getStore();
    if (existingClient) {
      return fn(this);
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txExecutor: QueryExecutor = {
        queryOne: async <R = Record<string, unknown>>(sql: string, params: SqlParam[] = []) => {
          const res = await this.runQuery<R & QueryResultRow>(sql, params, false, client);
          return res.rows[0];
        },
        queryAll: async <R = Record<string, unknown>>(sql: string, params: SqlParam[] = []) => {
          const res = await this.runQuery<R & QueryResultRow>(sql, params, false, client);
          return res.rows;
        },
        execute: async (sql: string, params: SqlParam[] = []) => {
          const res = await this.runQuery<{ id?: number | string }>(sql, params, true, client);
          const rawId = res.rows[0]?.id;
          return {
            changes: Number(res.rowCount ?? 0),
            lastInsertRowid:
              rawId !== undefined && rawId !== null && Number.isFinite(Number(rawId))
                ? Number(rawId)
                : null,
          };
        },
      };

      const result = await this.txStorage.run(client, () => fn(txExecutor));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    } finally {
      client.release();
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
    const labelPrefix = this.tablePrefix ? `${this.schema}.${this.tablePrefix}*` : this.schema;
    return {
      dialect: 'postgres',
      engineLabel: `PostgreSQL / Supabase (${labelPrefix})`,
      journalMode: 'MVCC',
      dalReadyForPostgres: true,
      schema: this.schema,
      tablePrefix: this.tablePrefix,
    };
  }

  async getDatabaseSizeBytes(): Promise<number> {
    try {
      const row = await this.queryOne<{ total_bytes: number }>(
        `SELECT COALESCE(SUM(pg_total_relation_size(quote_ident(schemaname) || '.' || quote_ident(tablename))), 0)::bigint as total_bytes
         FROM pg_tables
         WHERE schemaname = ? AND tablename LIKE ?`,
        [this.schema, `${this.tablePrefix}%`]
      );
      return Number(row?.total_bytes ?? 0);
    } catch {
      return 0;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

