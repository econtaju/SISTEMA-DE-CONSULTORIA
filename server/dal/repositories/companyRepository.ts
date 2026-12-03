import type { CompanyRepository, DataAdapter } from '../types.ts';

export function createCompanyRepository(adapter: DataAdapter): CompanyRepository {
  return {
    async isOwnedByConsultant(companyId: number, ownerId: number): Promise<boolean> {
      const row = await adapter.queryOne<{ id: number }>(
        `SELECT id FROM companies WHERE id = ? AND owner_id = ?`,
        [companyId, ownerId]
      );
      return Boolean(row);
    },

    async isActiveForClientPortal(companyId: number): Promise<boolean> {
      const row = await adapter.queryOne<{ id: number }>(
        `SELECT id FROM companies WHERE id = ? AND archived_at IS NULL`,
        [companyId]
      );
      return Boolean(row);
    },

    async countByOwner(ownerId: number): Promise<number> {
      const row = await adapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM companies WHERE owner_id = ? AND archived_at IS NULL`,
        [ownerId]
      );
      return Number(row?.c ?? 0);
    },
  };
}
