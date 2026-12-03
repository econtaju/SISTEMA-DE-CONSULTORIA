import type { DataAdapter, UserEntity, UserRepository } from '../types.ts';

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'CONSULTANT' | 'CLIENT' | 'VIEWER';
  title: string | null;
  phone: string | null;
  client_company_id: number | null;
  is_active: number | null;
  client_company_name: string | null;
  created_at: string;
}

export function createUserRepository(adapter: DataAdapter): UserRepository {
  return {
    async findById(id: number): Promise<UserEntity | null> {
      const row = await adapter.queryOne<UserRow>(
        `SELECT u.id, u.name, u.email, u.role, u.title, u.phone,
                u.client_company_id, u.is_active, u.created_at,
                c.trade_name as client_company_name
         FROM users u
         LEFT JOIN companies c ON c.id = u.client_company_id
         WHERE u.id = ?`,
        [id]
      );
      if (!row) return null;
      return {
        id: Number(row.id),
        name: row.name,
        email: row.email,
        role: row.role,
        title: row.title || (row.role === 'CLIENT' ? 'Cliente' : 'Consultor Empresarial'),
        phone: row.phone || '',
        clientCompanyId:
          row.client_company_id === null || row.client_company_id === undefined
            ? null
            : Number(row.client_company_id),
        clientCompanyName: row.client_company_name ?? null,
        isActive: row.is_active === null || row.is_active === undefined ? true : Boolean(row.is_active),
        createdAt: row.created_at,
      };
    },

    async findByEmailForAuth(email: string) {
      const row = await adapter.queryOne<{
        id: number;
        email: string;
        password_hash: string;
        role: string;
        is_active: number | null;
      }>(
        `SELECT id, email, password_hash, role, is_active FROM users WHERE email = ?`,
        [email.trim().toLowerCase()]
      );
      if (!row) return null;
      return {
        id: Number(row.id),
        email: row.email,
        passwordHash: row.password_hash,
        role: row.role,
        isActive: row.is_active === null || row.is_active === undefined ? true : Boolean(row.is_active),
      };
    },

    async countAdminUsers(): Promise<number> {
      const row = await adapter.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c FROM users WHERE role IN ('ADMIN', 'CONSULTANT')`
      );
      return Number(row?.c ?? 0);
    },
  };
}
