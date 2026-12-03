import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from './dal/asyncHandler.ts';
import { dataAdapter } from './dal/index.ts';
import { env } from './env.ts';
import { hashSecret, type AuthRequest } from './auth.ts';
import {
  escapeHtml,
  resolveAdminNotificationRecipient,
  resolvePublicAppUrl,
  verifyAccessDecisionToken,
} from './accessPolicy.ts';
import {
  applyAccessRequestDecision,
  getSoleAdminUser,
  recordAccessEventAndNotify,
  sendAdminTestEmail,
} from './notificationService.ts';

export const accessControlPublicRouter = Router();
export const accessControlAdminRouter = Router();

function extractClientIp(req: { ip?: string; headers?: Record<string, string | string[] | undefined> }): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return String(forwarded[0]).trim();
  }
  return req.ip || '';
}

function getRequestOrigin(req: {
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
  get?: (name: string) => string | undefined;
}): string {
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' && forwardedProto.trim()
      ? forwardedProto.split(',')[0].trim()
      : req.protocol || 'http';
  const host = req.get?.('host') || '';
  return host ? `${proto}://${host}` : '';
}

function renderDecisionHtmlPage(params: {
  ok: boolean;
  title: string;
  subtitle: string;
  badge: string;
  badgeColor: string;
  details: { label: string; value: string }[];
  appUrl: string;
}): string {
  const rowsHtml = params.details
    .map(
      (d) => `
        <tr>
          <td style="padding:10px 0; color:#64748b; width:160px; border-bottom:1px solid #f1f5f9;">${escapeHtml(d.label)}</td>
          <td style="padding:10px 0; font-weight:600; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(d.value)}</td>
        </tr>
      `
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)} · Business Performance Hub</title>
</head>
<body style="margin:0; font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; background:#09090d; color:#0f172a; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px;">
  <div style="width:100%; max-width:540px; background:#ffffff; border-radius:16px; overflow:hidden; box-shadow:0 25px 60px rgba(0,0,0,0.45);">
    <div style="padding:24px; background:#0f172a; color:#ffffff;">
      <span style="display:inline-block; padding:4px 12px; border-radius:999px; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; background:${params.badgeColor}; color:#ffffff;">
        ${escapeHtml(params.badge)}
      </span>
      <h1 style="margin:14px 0 6px; font-size:22px; line-height:1.3;">${escapeHtml(params.title)}</h1>
      <p style="margin:0; font-size:13px; color:#cbd5e1;">${escapeHtml(params.subtitle)}</p>
    </div>
    <div style="padding:24px; font-size:14px;">
      ${
        rowsHtml
          ? `<table style="width:100%; border-collapse:collapse; font-size:13px; margin-bottom:20px;">${rowsHtml}</table>`
          : ''
      }
      <a href="${escapeHtml(params.appUrl)}" style="display:inline-block; background:#0f172a; color:#ffffff; text-decoration:none; padding:11px 18px; border-radius:10px; font-weight:600; font-size:13px;">
        Ir para o Business Performance Hub
      </a>
    </div>
  </div>
</body>
</html>`;
}

const requestAccessSchema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome completo.').max(120),
  email: z.string().trim().email('Informe um e-mail válido.').max(160),
  companyName: z.string().trim().max(140).optional().default(''),
  password: z
    .string()
    .min(6, 'A senha deve ter no mínimo 6 caracteres.')
    .max(128)
    .optional()
    .or(z.literal('')),
  reason: z.string().trim().min(4, 'Explique brevemente o motivo do acesso.').max(800),
});

accessControlPublicRouter.post(
  '/auth/request-access',
  asyncHandler(async (req, res) => {
    const parsed = requestAccessSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }

    const { name, email, companyName, password, reason } = parsed.data;
    const requestedPasswordHash = password ? hashSecret(password) : '';

    const result = await recordAccessEventAndNotify({
      requestType: 'manual_request',
      requesterName: name,
      requesterEmail: email,
      companyName,
      reason,
      requestedPasswordHash,
      ipAddress: extractClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
      requestOrigin: getRequestOrigin(req),
    });

    res.status(201).json({
      ok: true,
      requestId: result.requestId,
      emailSent: result.emailSent,
      message: result.emailSent
        ? 'Solicitação enviada por e-mail para aprovação do administrador master. Assim que aprovada, seu login será liberado.'
        : 'Solicitação registrada no painel do administrador master para aprovação.',
    });
  })
);

accessControlPublicRouter.get(
  '/auth/access-decision',
  asyncHandler(async (req, res) => {
    // Protect against email security scanners sending HEAD preflight requests
    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }

    const origin = getRequestOrigin(req);
    const appUrl = resolvePublicAppUrl(env.appUrl, origin);
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';

    const verified = verifyAccessDecisionToken(token, env.sessionSecret);
    if (!verified) {
      res.status(400).send(
        renderDecisionHtmlPage({
          ok: false,
          badge: 'Link inválido ou expirado',
          badgeColor: '#dc2626',
          title: 'Não foi possível processar sua decisão',
          subtitle: 'Este link de aprovação/recusa é inválido ou expirou (validade de 7 dias).',
          details: [],
          appUrl,
        })
      );
      return;
    }

    const applied = await applyAccessRequestDecision({
      requestId: verified.requestId,
      decision: verified.decision,
      reviewNote: 'Decisão executada pelo botão no e-mail do usuário master',
      baseAppUrl: origin,
    });

    if (!applied) {
      res.status(404).send(
        renderDecisionHtmlPage({
          ok: false,
          badge: 'Não encontrado',
          badgeColor: '#dc2626',
          title: 'Solicitação não encontrada',
          subtitle: 'O registro desta solicitação de cadastro não foi localizado no banco de dados.',
          details: [],
          appUrl,
        })
      );
      return;
    }

    if (applied.decision === 'approved') {
      const details: { label: string; value: string }[] = [
        { label: 'Solicitante', value: applied.requesterName },
        { label: 'E-mail autorizado', value: applied.requesterEmail },
        {
          label: 'Status da conta',
          value: applied.accountCreated
            ? 'Conta criada e liberada imediatamente'
            : applied.accountActivated
            ? 'Conta reativada e liberada'
            : 'Acesso aprovado',
        },
      ];
      if (applied.generatedPassword) {
        details.push({
          label: 'Senha provisória gerada',
          value: applied.generatedPassword,
        });
      }

      res.status(200).send(
        renderDecisionHtmlPage({
          ok: true,
          badge: 'Cadastro aprovado',
          badgeColor: '#059669',
          title: 'Cadastro aprovado com sucesso!',
          subtitle:
            'Sua reação foi aplicada no banco de dados e o usuário já pode acessar a plataforma.',
          details,
          appUrl,
        })
      );
      return;
    }

    res.status(200).send(
      renderDecisionHtmlPage({
        ok: true,
        badge: 'Cadastro recusado',
        badgeColor: '#dc2626',
        title: 'Solicitação recusada e bloqueada',
        subtitle:
          'Sua decisão foi aplicada imediatamente. Este e-mail permanece bloqueado e não conseguirá acessar o sistema.',
        details: [
          { label: 'Solicitante', value: applied.requesterName },
          { label: 'E-mail bloqueado', value: applied.requesterEmail },
          {
            label: 'Efeito aplicado',
            value: applied.accountDeactivated
              ? 'Conta existente desativada imediatamente'
              : 'Solicitação marcada como recusada',
          },
        ],
        appUrl,
      })
    );
  })
);

accessControlAdminRouter.get(
  '/admin/notifications',
  asyncHandler(async (_req: AuthRequest, res) => {
    const [notifications, requests, unreadRow, pendingRow, adminUser] = await Promise.all([
      dataAdapter.queryAll<{
        id: number | string;
        accessRequestId: number | string | null;
        category: string;
        title: string;
        message: string;
        requesterEmail: string;
        isRead: number | string;
        emailSent: number | string;
        readAt: string | null;
        createdAt: string;
      }>(
        `SELECT
          id,
          access_request_id as "accessRequestId",
          category,
          title,
          message,
          requester_email as "requesterEmail",
          is_read as "isRead",
          email_sent as "emailSent",
          read_at as "readAt",
          created_at as "createdAt"
        FROM admin_notifications
        ORDER BY id DESC
        LIMIT 50`
      ),
      dataAdapter.queryAll<{
        id: number | string;
        requesterName: string;
        requesterEmail: string;
        companyName: string;
        reason: string;
        requestType: string;
        status: string;
        ipAddress: string;
        emailSent: number | string;
        emailError: string;
        reviewNote: string;
        reviewedAt: string | null;
        createdAt: string;
      }>(
        `SELECT
          id,
          requester_name as "requesterName",
          requester_email as "requesterEmail",
          company_name as "companyName",
          reason,
          request_type as "requestType",
          status,
          ip_address as "ipAddress",
          email_sent as "emailSent",
          email_error as "emailError",
          review_note as "reviewNote",
          reviewed_at as "reviewedAt",
          created_at as "createdAt"
        FROM access_requests
        ORDER BY id DESC
        LIMIT 100`
      ),
      dataAdapter.queryOne<{ c: number | string }>(
        `SELECT COUNT(*) as c FROM admin_notifications WHERE is_read = 0`
      ),
      dataAdapter.queryOne<{ c: number | string }>(
        `SELECT COUNT(*) as c FROM access_requests WHERE status = 'pending'`
      ),
      getSoleAdminUser(),
    ]);

    const effectiveRecipientEmail = resolveAdminNotificationRecipient({
      notifyEmail: env.adminNotifyEmail,
      allowedEmail: env.adminAllowedEmail,
      soleAdminEmail: adminUser?.email,
    });

    res.json({
      unreadCount: Number(unreadRow?.c ?? 0),
      pendingCount: Number(pendingRow?.c ?? 0),
      security: {
        singleUserMode: env.singleUserMode,
        adminAllowedEmail: env.adminAllowedEmail,
        adminNotifyEmail: env.adminNotifyEmail,
        soleAdminEmail: adminUser?.email || '',
        effectiveRecipientEmail,
        resendConfigured: env.resendConfigured,
        resendFromEmail: env.resendFromEmail,
      },
      notifications: notifications.map((n) => ({
        ...n,
        id: Number(n.id),
        accessRequestId: n.accessRequestId !== null ? Number(n.accessRequestId) : null,
        isRead: Number(n.isRead) === 1,
        emailSent: Number(n.emailSent) === 1,
      })),
      requests: requests.map((r) => ({
        ...r,
        id: Number(r.id),
        emailSent: Number(r.emailSent) === 1,
      })),
    });
  })
);

accessControlAdminRouter.post(
  '/admin/notifications/:id/read',
  asyncHandler(async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }
    await dataAdapter.execute(
      `UPDATE admin_notifications SET is_read = 1, read_at = datetime('now') WHERE id = ?`,
      [id]
    );
    res.json({ ok: true });
  })
);

accessControlAdminRouter.post(
  '/admin/notifications/read-all',
  asyncHandler(async (_req: AuthRequest, res) => {
    await dataAdapter.execute(
      `UPDATE admin_notifications SET is_read = 1, read_at = datetime('now') WHERE is_read = 0`
    );
    res.json({ ok: true });
  })
);

const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reviewNote: z.string().trim().max(400).optional().default(''),
});

accessControlAdminRouter.post(
  '/admin/access-requests/:id/review',
  asyncHandler(async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'Solicitação inválida.' });
      return;
    }

    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Decisão inválida.' });
      return;
    }

    const applied = await applyAccessRequestDecision({
      requestId: id,
      decision: parsed.data.decision,
      reviewedByUserId: req.user!.id,
      reviewNote: parsed.data.reviewNote,
      baseAppUrl: getRequestOrigin(req),
    });

    if (!applied) {
      res.status(404).json({ error: 'Solicitação de acesso não encontrada.' });
      return;
    }

    res.json({
      ok: true,
      id,
      status: applied.decision,
      accountCreated: applied.accountCreated,
      accountActivated: applied.accountActivated,
      accountDeactivated: applied.accountDeactivated,
      generatedPassword: applied.generatedPassword,
    });
  })
);

const testEmailSchema = z.object({
  toEmail: z.string().trim().email('Informe um e-mail de destino válido.').optional().or(z.literal('')),
});

accessControlAdminRouter.post(
  '/admin/notifications/test-email',
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = testEmailSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'E-mail inválido.' });
      return;
    }

    const result = await sendAdminTestEmail(parsed.data.toEmail || undefined);
    if (!result.sent) {
      res.status(400).json({
        ok: false,
        recipientEmail: result.recipientEmail,
        error: result.error || 'Não foi possível enviar o e-mail de teste.',
      });
      return;
    }

    res.json({
      ok: true,
      recipientEmail: result.recipientEmail,
      message: `E-mail de teste enviado para ${result.recipientEmail}.`,
    });
  })
);
