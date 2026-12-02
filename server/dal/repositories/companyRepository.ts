import type { CompanyRepository, DataAdapter } from '../types.ts';

export function createCompanyRepository(adapter: DataAdapter): CompanyRepository {
  return {
    isOwnedByConsultant(companyId: number, ownerId: number): boolean {
      const row = adapter.queryOne<{ id: number }>(
        `SELECT id FROM companies WHERE id = ? AND owner_id = ?`,
        [companyId, ownerId]
      );
      return Boolean(row);
    },

    isActiveForClientPortal(companyId: number): boolean {
      const row = adapter.queryOne<{ id: number }>(
        `SELECT id FROM companies WHERE id = ? AND archived_at IS NULL`,
        [companyId]
      );
      return Boolean(row);
    },

    countByOwner(ownerId: number): number {
      const row = adapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM companies WHERE owner_id = ? AND archived_at IS NULL`,
        [ownerId]
      );
      return Number(row?.c ?? 0);
    },
  };
}
