/**
 * Database-agnostic Data Access Layer (DAL) contracts.
 *
 * Supports both:
 * - SQLite (`node:sqlite` in WAL mode) for zero-dependency local execution.
 * - PostgreSQL / Supabase (`pg`) with schema + table-prefix isolation so multiple
 *   projects sharing the same Supabase database never collide.
 */

export type DatabaseDialect = 'sqlite' | 'postgres';

export type SqlParam = string | number | null | Uint8Array;

export interface ExecuteResult {
  changes: number;
  lastInsertRowid: number | null;
}

export interface DatabaseEngineInfo {
  dialect: DatabaseDialect;
  engineLabel: string;
  journalMode: string;
  dalReadyForPostgres: boolean;
  schema?: string;
  tablePrefix?: string;
}

export interface QueryExecutor {
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  execute(sql: string, params?: SqlParam[]): Promise<ExecuteResult>;
}

export interface DataAdapter extends QueryExecutor {
  readonly dialect: DatabaseDialect;
  execRaw(sql: string): Promise<void>;
  transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T>;
  healthCheck(): Promise<boolean>;
  getEngineInfo(): Promise<DatabaseEngineInfo>;
  getDatabaseSizeBytes(): Promise<number>;
  close(): Promise<void>;
}

export interface UserEntity {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'CONSULTANT' | 'CLIENT' | 'VIEWER';
  title: string;
  phone: string;
  clientCompanyId: number | null;
  clientCompanyName: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface UserRepository {
  findById(id: number): Promise<UserEntity | null>;
  findByEmailForAuth(email: string): Promise<{
    id: number;
    email: string;
    passwordHash: string;
    role: string;
    isActive: boolean;
  } | null>;
  countAdminUsers(): Promise<number>;
}

export interface CompanyRepository {
  isOwnedByConsultant(companyId: number, ownerId: number): Promise<boolean>;
  isActiveForClientPortal(companyId: number): Promise<boolean>;
  countByOwner(ownerId: number): Promise<number>;
}
