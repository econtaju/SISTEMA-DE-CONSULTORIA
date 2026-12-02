import { db } from '../db.ts';
import { env } from '../env.ts';
import { SqliteDataAdapter } from './sqliteAdapter.ts';
import { createCompanyRepository } from './repositories/companyRepository.ts';
import { createUserRepository } from './repositories/userRepository.ts';
import type { DataAdapter } from './types.ts';

function buildDataAdapter(): DataAdapter {
  if (env.dbClient === 'postgres') {
    throw new Error(
      'BPH_DB_CLIENT=postgres ainda não foi ativado nesta versão. ' +
        'Mantenha BPH_DB_CLIENT=sqlite até a implementação do PostgresAdapter na próxima etapa.'
    );
  }
  return new SqliteDataAdapter(db);
}

/**
 * Single Data Access Layer entry point.
 * Keeping SQLite active now while exposing repository seams for a future PostgreSQL adapter.
 */
export const dataAdapter: DataAdapter = buildDataAdapter();
export const userRepository = createUserRepository(dataAdapter);
export const companyRepository = createCompanyRepository(dataAdapter);

export type { DataAdapter, DatabaseEngineInfo, UserEntity } from './types.ts';
