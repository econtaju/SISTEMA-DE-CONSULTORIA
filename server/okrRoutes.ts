import { Router, type Response } from 'express';
import { z } from 'zod';
import { logAudit } from './db.ts';
import { dataAdapter } from './dal/index.ts';
import { asyncHandler } from './dal/asyncHandler.ts';
import { assertCompanyOwnership, type AuthRequest } from './auth.ts';
import { recomputeOkrCascadeForCompany } from './okrCascadeService.ts';

export const okrRouter = Router();

async function parseOwnedCompanyId(req: AuthRequest, res: Response): Promise<number | null> {
  const companyId = Number(req.params.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    res.status(400).json({ error: 'ID de empresa inválido.' });
    return null;
  }
  if (!req.user || !(await assertCompanyOwnership(companyId, req.user.id))) {
    res.status(403).json({ error: 'Acesso negado a esta empresa.' });
    return null;
  }
  return companyId;
}

function mapResponsibleRow(r: Record<string, unknown>) {
  return {
    id: Number(r.id),
    companyId: Number(r.company_id),
    name: String(r.name || ''),
    roleTitle: String(r.role_title || ''),
    department: String(r.department || ''),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    avatarColor: String(r.avatar_color || '#D4AF37'),
    isActive: Number(r.is_active ?? 1) === 1,
    createdAt: String(r.created_at || ''),
  };
}

const responsibleSchema = z.object({
  name: z.string().trim().min(2, 'Nome do responsável é obrigatório (mín. 2 caracteres).'),
  roleTitle: z.string().optional().default(''),
  department: z.string().optional().default(''),
  email: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  avatarColor: z.string().optional().default('#D4AF37'),
  isActive: z.boolean().optional().default(true),
});

okrRouter.get(
  '/companies/:companyId/responsibles',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    const rows = await dataAdapter.queryAll<Record<string, unknown>>(
      `SELECT * FROM company_responsibles
       WHERE company_id = ?
       ORDER BY is_active DESC, name ASC`,
      [companyId]
    );
    res.json(rows.map(mapResponsibleRow));
  })
);

okrRouter.post(
  '/companies/:companyId/responsibles',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    const parsed = responsibleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const r = await dataAdapter.execute(
      `INSERT INTO company_responsibles (
        company_id, name, role_title, department, email, phone, avatar_color, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        d.name.trim(),
        d.roleTitle.trim(),
        d.department.trim(),
        d.email.trim(),
        d.phone.trim(),
        d.avatarColor.trim() || '#D4AF37',
        d.isActive ? 1 : 0,
      ]
    );
    const id = Number(r.lastInsertRowid);
    await logAudit(req.user!.id, companyId, 'CREATE', 'company_responsible', `Responsável cadastrado: ${d.name}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM company_responsibles WHERE id = ?`,
      [id]
    ))!;
    res.status(201).json(mapResponsibleRow(row));
  })
);

okrRouter.put(
  '/companies/:companyId/responsibles/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    const id = Number(req.params.id);
    const existing = await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM company_responsibles WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Responsável não encontrado.' });
      return;
    }
    const parsed = responsibleSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }
    const d = parsed.data;
    const nextName = (d.name ?? String(existing.name || '')).trim();
    await dataAdapter.execute(
      `UPDATE company_responsibles
       SET name = ?, role_title = ?, department = ?, email = ?, phone = ?, avatar_color = ?, is_active = ?
       WHERE id = ? AND company_id = ?`,
      [
        nextName,
        (d.roleTitle ?? String(existing.role_title || '')).trim(),
        (d.department ?? String(existing.department || '')).trim(),
        (d.email ?? String(existing.email || '')).trim(),
        (d.phone ?? String(existing.phone || '')).trim(),
        (d.avatarColor ?? String(existing.avatar_color || '#D4AF37')).trim(),
        d.isActive !== undefined ? (d.isActive ? 1 : 0) : Number(existing.is_active ?? 1),
        id,
        companyId,
      ]
    );

    if (nextName && nextName !== String(existing.name || '')) {
      await Promise.all([
        dataAdapter.execute(
          `UPDATE strategic_objectives SET owner_name = ? WHERE responsible_id = ? AND company_id = ?`,
          [nextName, id, companyId]
        ),
        dataAdapter.execute(
          `UPDATE goals SET owner_name = ? WHERE responsible_id = ? AND company_id = ?`,
          [nextName, id, companyId]
        ),
        dataAdapter.execute(
          `UPDATE action_plans SET who = ? WHERE responsible_id = ? AND company_id = ?`,
          [nextName, id, companyId]
        ),
      ]);
    }

    await logAudit(req.user!.id, companyId, 'UPDATE', 'company_responsible', `Responsável atualizado: ${nextName}`);
    const row = (await dataAdapter.queryOne<Record<string, unknown>>(
      `SELECT * FROM company_responsibles WHERE id = ?`,
      [id]
    ))!;
    res.json(mapResponsibleRow(row));
  })
);

okrRouter.delete(
  '/companies/:companyId/responsibles/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    const id = Number(req.params.id);
    await Promise.all([
      dataAdapter.execute(
        `UPDATE strategic_objectives SET responsible_id = NULL WHERE responsible_id = ? AND company_id = ?`,
        [id, companyId]
      ),
      dataAdapter.execute(
        `UPDATE goals SET responsible_id = NULL WHERE responsible_id = ? AND company_id = ?`,
        [id, companyId]
      ),
      dataAdapter.execute(
        `UPDATE action_plans SET responsible_id = NULL WHERE responsible_id = ? AND company_id = ?`,
        [id, companyId]
      ),
    ]);
    await dataAdapter.execute(
      `DELETE FROM company_responsibles WHERE id = ? AND company_id = ?`,
      [id, companyId]
    );
    await logAudit(req.user!.id, companyId, 'DELETE', 'company_responsible', `Responsável removido (ID ${id})`);
    res.json({ ok: true });
  })
);

okrRouter.post(
  '/companies/:companyId/okr-cascade/recompute',
  asyncHandler(async (req: AuthRequest, res) => {
    const companyId = await parseOwnedCompanyId(req, res);
    if (!companyId) return;
    await recomputeOkrCascadeForCompany(companyId);
    res.json({ ok: true });
  })
);
