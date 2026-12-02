/**
 * Database-agnostic Data Access Layer (DAL) contracts.
 *
 * Current active engine: SQLite (`node:sqlite` in WAL mode), ideal for a single consultant
 * running in production without managed DB overhead.
 *
 * Future PostgreSQL migration path:
 * 1. Implement `PostgresAdapter` satisfying `DataAdapter` (translating `?` -> `$1..$N` or using Drizzle/pg).
 * 2. Swap adapter selection in `server/dal/index.ts` based on `env.dbClient === 'postgres'`.
 * 3. Gradually move remaining route SQL statements into `server/dal/repositories/*`.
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
}

export interface DataAdapter {
  readonly dialect: DatabaseDialect;
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined;
  queryAll<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): T[];
  execute(sql: string, params?: SqlParam[]): ExecuteResult;
  transaction<T>(fn: () => T): T;
  healthCheck(): boolean;
  getEngineInfo(): DatabaseEngineInfo;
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
  findById(id: number): UserEntity | null;
  findByEmailForAuth(email: string): {
    id: number;
    email: string;
    passwordHash: string;
    role: string;
    isActive: boolean;
  } | null;
  countAdminUsers(): number;
}

export interface CompanyRepository {
  isOwnedByConsultant(companyId: number, ownerId: number): boolean;
  isActiveForClientPortal(companyId: number): boolean;
  countByOwner(ownerId: number): number;
}
