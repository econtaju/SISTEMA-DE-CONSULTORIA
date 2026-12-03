import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import { env } from '../env.ts';
import { PostgresDataAdapter } from './postgresAdapter.ts';
import { SqliteDataAdapter } from './sqliteAdapter.ts';
import { createCompanyRepository } from './repositories/companyRepository.ts';
import { createUserRepository } from './repositories/userRepository.ts';
import type { DataAdapter } from './types.ts';

const require = createRequire(import.meta.url);
let sqliteDbInstance: DatabaseSync | null = null;

function createSqliteInstance(): DatabaseSync {
  const { DatabaseSync: SqliteDatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => DatabaseSync;
  };
  const parentDir = path.dirname(env.dbPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  const db = new SqliteDatabaseSync(env.dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  return db;
}

function buildDataAdapter(): DataAdapter {
  if (env.dbClient === 'postgres') {
    return new PostgresDataAdapter({
      connectionString: env.databaseUrl,
      schema: env.dbSchema,
      tablePrefix: env.dbTablePrefix,
      sslMode: env.dbSslMode,
    });
  }

  sqliteDbInstance = createSqliteInstance();
  return new SqliteDataAdapter(sqliteDbInstance, env.dbPath);
}

/**
 * Single Data Access Layer entry point.
 * Automatically selects SQLite or PostgreSQL/Supabase according to `BPH_DB_CLIENT`.
 * In PostgreSQL/Vercel Serverless mode, `node:sqlite` is never loaded at runtime.
 */
export const dataAdapter: DataAdapter = buildDataAdapter();
export const sqliteDb: DatabaseSync | null = sqliteDbInstance;
export const userRepository = createUserRepository(dataAdapter);
export const companyRepository = createCompanyRepository(dataAdapter);

export type { DataAdapter, DatabaseEngineInfo, QueryExecutor, UserEntity } from './types.ts';
