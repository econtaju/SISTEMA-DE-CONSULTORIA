import crypto from 'crypto';
import { dataAdapter } from './dal/index.ts';
import { env } from './env.ts';
import { logAudit } from './db.ts';
import { seedOwnerDefaults } from './seed.ts';
import { hashSecret } from './auth.ts';
import {
  buildAccessNotificationEmail,
  createAccessDecisionToken,
  escapeHtml,
  normalizeEmail,
  resolveAdminNotificationRecipient,
  resolvePublicAppUrl,
  type AccessDecision,
  type AccessRequestType,
} from './accessPolicy.ts';

interface RateBucket {
  timestamps: number[];
}

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_EMAILS_PER_BUCKET = 5;
const emailRateBuckets = new Map<string, RateBucket>();

function consumeEmailRateLimit(key: string): boolean {
  const now = Date.now();
  const bucket = emailRateBuckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (bucket.timestamps.length >= MAX_EMAILS_PER_BUCKET) {
    emailRateBuckets.set(key, bucket);
    return false;
  }
  bucket.timestamps.push(now);
  emailRateBuckets.set(key, bucket);
  return true;
}

export async function getSoleAdminUser(): Promise<{
  id: number;
  name: string;
  email: string;
} | null> {
  const row = await dataAdapter.queryOne<{ id: number | string; name: string; email: string }>(
    `SELECT id, name, email FROM users WHERE role = 'ADMIN' AND is_active = 1 ORDER BY id ASC LIMIT 1`
  );
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    email: normalizeEmail(row.email),
  };
}

export async function isEmailApprovedForAccess(email: string): Promise<boolean> {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const row = await dataAdapter.queryOne<{ status: string }>(
    `SELECT status FROM access_requests WHERE LOWER(requester_email) = LOWER(?) AND status IN ('approved', 'rejected') ORDER BY id DESC LIMIT 1`,
    [normalized]
  );
  return row?.status === 'approved';
}

export async function sendResendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  const recipient = normalizeEmail(params.to);
  if (!env.resendConfigured) {
    return {
      sent: false,
      error: 'RESEND_API_KEY não configurada no servidor.',
    };
  }
  if (!recipient) {
    return {
      sent: false,
      error: 'E-mail de notificação do administrador não configurado.',
    };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.resendFromEmail,
        to: [recipient],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: string;
    };

    if (!response.ok) {
      return {
        sent: false,
        error: data?.message || data?.error || `Falha Resend HTTP ${response.status}`,
      };
    }

    return { sent: true, id: data?.id };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao enviar e-mail via Resend.',
    };
  }
}

export interface RecordAccessEventInput {
  requestType: AccessRequestType;
  requesterName?: string;
  requesterEmail: string;
  companyName?: string;
  reason?: string;
  requestedPasswordHash?: string;
  ipAddress?: string;
  userAgent?: string;
  requestOrigin?: string;
  status?: 'pending' | 'approved' | 'rejected';
  skipEmail?: boolean;
}

export interface RecordAccessEventResult {
  requestId: number;
  notificationId: number;
  emailSent: boolean;
  emailError: string;
  recipientEmail: string;
}

/**
 * Persists an access request / blocked login attempt and alerts the master administrator
 * both inside the dashboard notification center and via Resend email with signed Approve/Reject buttons.
 */
export async function recordAccessEventAndNotify(
  input: RecordAccessEventInput
): Promise<RecordAccessEventResult> {
  const normalizedEmail = normalizeEmail(input.requesterEmail) || 'nao-informado@desconhecido';
  const requesterName = (input.requesterName ?? '').trim().slice(0, 120);
  const companyName = (input.companyName ?? '').trim().slice(0, 140);
  const reason = (input.reason ?? '').trim().slice(0, 800);
  const requestedPasswordHash = (input.requestedPasswordHash ?? '').trim();
  const ipAddress = (input.ipAddress ?? '').trim().slice(0, 80);
  const userAgent = (input.userAgent ?? '').trim().slice(0, 240);
  const initialStatus = input.status ?? 'pending';

  const insertReq = await dataAdapter.execute(
    `INSERT INTO access_requests (
      requester_name, requester_email, company_name, reason, requested_password_hash,
      request_type, status, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      requesterName,
      normalizedEmail,
      companyName,
      reason,
      requestedPasswordHash,
      input.requestType,
      initialStatus,
      ipAddress,
      userAgent,
    ]
  );
  const requestId = Number(insertReq.lastInsertRowid);

  const adminUser = await getSoleAdminUser();
  const recipientEmail = resolveAdminNotificationRecipient({
    notifyEmail: env.adminNotifyEmail,
    allowedEmail: env.adminAllowedEmail,
    soleAdminEmail: adminUser?.email,
  });

  const baseAppUrl = resolvePublicAppUrl(env.appUrl, input.requestOrigin);
  const canTakeAction = input.requestType !== 'test_email';
  const approveToken = canTakeAction
    ? createAccessDecisionToken({
        requestId,
        decision: 'approved',
        secret: env.sessionSecret,
      })
    : '';
  const rejectToken = canTakeAction
    ? createAccessDecisionToken({
        requestId,
        decision: 'rejected',
        secret: env.sessionSecret,
      })
    : '';

  const approveUrl = approveToken
    ? `${baseAppUrl}/api/auth/access-decision?token=${encodeURIComponent(approveToken)}`
    : undefined;
  const rejectUrl = rejectToken
    ? `${baseAppUrl}/api/auth/access-decision?token=${encodeURIComponent(rejectToken)}`
    : undefined;

  const built = buildAccessNotificationEmail({
    requestType: input.requestType,
    requesterName,
    requesterEmail: normalizedEmail,
    companyName,
    reason,
    ipAddress,
    appUrl: baseAppUrl,
    approveUrl,
    rejectUrl,
    hasCustomPassword: requestedPasswordHash.length > 0,
  });

  let emailSent = false;
  let emailError = '';

  if (!input.skipEmail) {
    const rateKey = `${ipAddress || 'unknown'}:${normalizedEmail}:${input.requestType}`;
    if (!consumeEmailRateLimit(rateKey)) {
      emailError = 'Envio de e-mail pausado temporariamente por limite anti-spam (15 min).';
    } else {
      const sendResult = await sendResendEmail({
        to: recipientEmail,
        subject: built.subject,
        html: built.html,
        text: built.text,
      });
      emailSent = sendResult.sent;
      emailError = sendResult.error ?? '';
    }
  }

  await dataAdapter.execute(
    `UPDATE access_requests SET email_sent = ?, email_error = ? WHERE id = ?`,
    [emailSent ? 1 : 0, emailError, requestId]
  );

  const insertNotif = await dataAdapter.execute(
    `INSERT INTO admin_notifications (
      access_request_id, category, title, message, requester_email, is_read, email_sent
    ) VALUES (?, ?, ?, ?, ?, 0, ?)`,
    [
      requestId,
      built.category,
      built.title,
      built.message,
      normalizedEmail,
      emailSent ? 1 : 0,
    ]
  );

  return {
    requestId,
    notificationId: Number(insertNotif.lastInsertRowid),
    emailSent,
    emailError,
    recipientEmail,
  };
}

export interface ApplyDecisionResult {
  requestId: number;
  requesterName: string;
  requesterEmail: string;
  decision: AccessDecision;
  accountCreated: boolean;
  accountActivated: boolean;
  accountDeactivated: boolean;
  generatedPassword: string | null;
}

/**
 * Executes the master user's Approve or Reject reaction, persisting the status
 * and immediately creating/activating or blocking the user's account in the database.
 */
export async function applyAccessRequestDecision(params: {
  requestId: number;
  decision: AccessDecision;
  reviewedByUserId?: number | null;
  reviewNote?: string;
  baseAppUrl?: string;
}): Promise<ApplyDecisionResult | null> {
  const existingReq = await dataAdapter.queryOne<{
    id: number | string;
    requesterName: string;
    requesterEmail: string;
    companyName: string;
    requestedPasswordHash: string;
    status: string;
  }>(
    `SELECT
      id,
      requester_name as "requesterName",
      requester_email as "requesterEmail",
      company_name as "companyName",
      requested_password_hash as "requestedPasswordHash",
      status
     FROM access_requests
     WHERE id = ?`,
    [params.requestId]
  );

  if (!existingReq) return null;

  const adminUser = await getSoleAdminUser();
  const reviewerId = params.reviewedByUserId ?? adminUser?.id ?? null;
  const cleanEmail = normalizeEmail(existingReq.requesterEmail);
  const displayName = (existingReq.requesterName || '').trim() || cleanEmail.split('@')[0] || 'Usuário';

  await dataAdapter.execute(
    `UPDATE access_requests
     SET status = ?, reviewed_by_user_id = ?, review_note = ?, reviewed_at = datetime('now')
     WHERE id = ?`,
    [params.decision, reviewerId, (params.reviewNote ?? '').trim(), params.requestId]
  );

  await dataAdapter.execute(
    `UPDATE admin_notifications SET is_read = 1, read_at = datetime('now') WHERE access_request_id = ?`,
    [params.requestId]
  );

  const existingUser = await dataAdapter.queryOne<{
    id: number | string;
    role: string;
    isActive: number | string | null;
  }>(`SELECT id, role, is_active as "isActive" FROM users WHERE LOWER(email) = LOWER(?)`, [cleanEmail]);

  const masterEmail = normalizeEmail(env.adminAllowedEmail) || adminUser?.email || '';
  const isMasterTarget = Boolean(masterEmail && cleanEmail === masterEmail);

  let accountCreated = false;
  let accountActivated = false;
  let accountDeactivated = false;
  let generatedPassword: string | null = null;

  if (params.decision === 'approved' && !isMasterTarget) {
    let passwordHashToUse = (existingReq.requestedPasswordHash || '').trim();

    if (!existingUser) {
      if (!passwordHashToUse) {
        generatedPassword = `BPH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        passwordHashToUse = hashSecret(generatedPassword);
      }

      const inserted = await dataAdapter.execute(
        `INSERT INTO users (name, email, password_hash, recovery_hash, role, title, is_active)
         VALUES (?, ?, ?, ?, 'CONSULTANT', ?, 1)`,
        [
          displayName,
          cleanEmail,
          passwordHashToUse,
          hashSecret(`rec-${cleanEmail}-${crypto.randomBytes(6).toString('hex')}`),
          existingReq.companyName
            ? `Gestor · ${existingReq.companyName}`
            : 'Consultor / Usuário Aprovado',
        ]
      );
      const newUserId = Number(inserted.lastInsertRowid);
      await seedOwnerDefaults(newUserId);
      accountCreated = true;
      accountActivated = true;
    } else if (existingUser.role !== 'ADMIN') {
      if (passwordHashToUse) {
        await dataAdapter.execute(`UPDATE users SET is_active = 1, password_hash = ? WHERE id = ?`, [
          passwordHashToUse,
          Number(existingUser.id),
        ]);
      } else {
        await dataAdapter.execute(`UPDATE users SET is_active = 1 WHERE id = ?`, [
          Number(existingUser.id),
        ]);
      }
      accountActivated = true;
    }

    if (reviewerId) {
      await logAudit(
        reviewerId,
        null,
        'ACCESS_REQUEST_APPROVED',
        'access_requests',
        `Cadastro aprovado para ${cleanEmail} (solicitação #${params.requestId}).`
      );
    }

    // Best-effort notification to the approved requester (silent if Resend sandbox limits recipient)
    const loginUrl = resolvePublicAppUrl(env.appUrl, params.baseAppUrl);
    await sendResendEmail({
      to: cleanEmail,
      subject: '[BPH] Seu cadastro foi aprovado!',
      html: `
        <div style="font-family:Inter,sans-serif; padding:24px; color:#0f172a;">
          <h2 style="margin-top:0;">Cadastro aprovado no Business Performance Hub</h2>
          <p>Olá, ${escapeHtml(displayName)}. Seu acesso foi aprovado pelo administrador master.</p>
          ${
            generatedPassword
              ? `<p><strong>Senha provisória gerada:</strong> <code>${escapeHtml(generatedPassword)}</code></p>`
              : '<p>Utilize o e-mail e a senha que você informou na solicitação de cadastro.</p>'
          }
          <p><a href="${escapeHtml(loginUrl)}" style="display:inline-block; background:#0f172a; color:#fff; padding:10px 18px; border-radius:8px; text-decoration:none; font-weight:600;">Acessar plataforma</a></p>
        </div>
      `,
      text: `Seu cadastro foi aprovado! Acesse ${loginUrl} com o e-mail ${cleanEmail}${generatedPassword ? ` e a senha provisória: ${generatedPassword}` : '.'}`,
    }).catch(() => {});
  } else if (params.decision === 'rejected' && !isMasterTarget) {
    if (existingUser && existingUser.role !== 'ADMIN') {
      await dataAdapter.execute(`UPDATE users SET is_active = 0 WHERE id = ?`, [
        Number(existingUser.id),
      ]);
      accountDeactivated = true;
    }
    if (reviewerId) {
      await logAudit(
        reviewerId,
        null,
        'ACCESS_REQUEST_REJECTED',
        'access_requests',
        `Cadastro recusado para ${cleanEmail} (solicitação #${params.requestId}).`
      );
    }
  }

  return {
    requestId: params.requestId,
    requesterName: displayName,
    requesterEmail: cleanEmail,
    decision: params.decision,
    accountCreated,
    accountActivated,
    accountDeactivated,
    generatedPassword,
  };
}

export async function sendAdminTestEmail(toOverride?: string): Promise<{
  sent: boolean;
  recipientEmail: string;
  error?: string;
}> {
  const adminUser = await getSoleAdminUser();
  const recipientEmail = resolveAdminNotificationRecipient({
    notifyEmail: toOverride || env.adminNotifyEmail,
    allowedEmail: env.adminAllowedEmail,
    soleAdminEmail: adminUser?.email,
  });

  const built = buildAccessNotificationEmail({
    requestType: 'test_email',
    requesterName: adminUser?.name || 'Administrador Master',
    requesterEmail: recipientEmail || 'nao-configurado',
    reason: 'Disparo manual de verificação na aba Segurança & Acessos.',
    appUrl: resolvePublicAppUrl(env.appUrl),
  });

  const sendResult = await sendResendEmail({
    to: recipientEmail,
    subject: built.subject,
    html: built.html,
    text: built.text,
  });

  await dataAdapter.execute(
    `INSERT INTO admin_notifications (
      access_request_id, category, title, message, requester_email, is_read, email_sent
    ) VALUES (NULL, 'test_email', ?, ?, ?, 0, ?)`,
    [
      built.title,
      sendResult.sent
        ? `E-mail de teste enviado via Resend para ${recipientEmail}.`
        : `Falha no teste Resend para ${recipientEmail || 'não configurado'}: ${sendResult.error || 'erro desconhecido'}`,
      recipientEmail,
      sendResult.sent ? 1 : 0,
    ]
  );

  return {
    sent: sendResult.sent,
    recipientEmail,
    error: sendResult.error,
  };
}
