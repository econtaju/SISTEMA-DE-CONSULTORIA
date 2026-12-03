import crypto from 'crypto';

export type AccessRequestType =
  | 'manual_request'
  | 'blocked_login'
  | 'blocked_setup'
  | 'blocked_portal'
  | 'test_email';

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';
export type AccessDecision = 'approved' | 'rejected';

export interface SingleUserCheckInput {
  singleUserMode: boolean;
  configuredAllowedEmail: string;
  existingAdminEmail?: string | null;
  attemptedEmail: string;
  userRole?: string | null;
  isEmailApprovedRequest?: boolean;
}

export interface SingleUserCheckResult {
  allowed: boolean;
  reason?: string;
  eventType?: AccessRequestType;
}

export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Resolves a valid base URL for clickable links inside emails, ignoring placeholder values like MY_APP_URL.
 */
export function resolvePublicAppUrl(configuredUrl: string | null | undefined, requestOrigin?: string): string {
  const origin = (requestOrigin ?? '').trim().replace(/\/+$/, '');
  const configured = (configuredUrl ?? '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (origin && /^https?:\/\//i.test(origin)) {
    return origin;
  }
  return 'http://localhost:3000';
}

/**
 * Evaluates whether an authentication or session action is permitted under single-user mode.
 * The master administrator always has access; any other account (CONSULTANT/CLIENT) requires explicit approval.
 */
export function evaluateSingleUserAccess(input: SingleUserCheckInput): SingleUserCheckResult {
  if (!input.singleUserMode) {
    return { allowed: true };
  }

  const attempted = normalizeEmail(input.attemptedEmail);
  const configured = normalizeEmail(input.configuredAllowedEmail);
  const existingAdmin = normalizeEmail(input.existingAdminEmail);
  const canonicalAdminEmail = configured || existingAdmin;

  if (input.userRole === 'ADMIN') {
    if (canonicalAdminEmail && attempted !== canonicalAdminEmail) {
      return {
        allowed: false,
        eventType: 'blocked_login',
        reason:
          'Acesso restrito ao administrador master do sistema. Tentativa registrada e notificada por e-mail.',
      };
    }
    return { allowed: true };
  }

  // Non-master users (CLIENT or CONSULTANT) are allowed ONLY if explicitly approved by master admin
  if (input.isEmailApprovedRequest) {
    return { allowed: true };
  }

  if (input.userRole === 'CLIENT') {
    return {
      allowed: false,
      eventType: 'blocked_portal',
      reason:
        'Acesso exclusivo ao usuário master ou mediante aprovação prévia. O administrador foi notificado por e-mail.',
    };
  }

  return {
    allowed: false,
    eventType: 'blocked_login',
    reason:
      'Seu acesso ainda não foi aprovado pelo administrador master. Uma notificação foi enviada para aprovação.',
  };
}

export function resolveAdminNotificationRecipient(params: {
  notifyEmail?: string | null;
  allowedEmail?: string | null;
  soleAdminEmail?: string | null;
}): string {
  return (
    normalizeEmail(params.notifyEmail) ||
    normalizeEmail(params.allowedEmail) ||
    normalizeEmail(params.soleAdminEmail)
  );
}

const DEFAULT_DECISION_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createAccessDecisionToken(params: {
  requestId: number;
  decision: AccessDecision;
  secret: string;
  ttlMs?: number;
}): string {
  const payload = {
    rid: params.requestId,
    d: params.decision,
    exp: Date.now() + (params.ttlMs ?? DEFAULT_DECISION_TOKEN_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', params.secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAccessDecisionToken(
  token: string,
  secret: string
): { requestId: number; decision: AccessDecision } | null {
  try {
    const parts = (token ?? '').split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      rid?: number;
      d?: string;
      exp?: number;
    };
    if (
      typeof decoded.rid !== 'number' ||
      !Number.isFinite(decoded.rid) ||
      decoded.rid <= 0 ||
      (decoded.d !== 'approved' && decoded.d !== 'rejected') ||
      typeof decoded.exp !== 'number' ||
      decoded.exp < Date.now()
    ) {
      return null;
    }
    return {
      requestId: decoded.rid,
      decision: decoded.d,
    };
  } catch {
    return null;
  }
}

export interface AccessNotificationPayload {
  requestType: AccessRequestType;
  requesterName?: string;
  requesterEmail: string;
  companyName?: string;
  reason?: string;
  ipAddress?: string;
  appUrl?: string;
  approveUrl?: string;
  rejectUrl?: string;
  hasCustomPassword?: boolean;
  timestampIso?: string;
}

export interface BuiltAccessNotification {
  category: AccessRequestType;
  subject: string;
  title: string;
  message: string;
  html: string;
  text: string;
}

/**
 * Builds consistent Portuguese in-app notification summaries and Resend HTML/text payloads,
 * including one-click signed Approve / Reject action buttons for the master user.
 */
export function buildAccessNotificationEmail(
  payload: AccessNotificationPayload
): BuiltAccessNotification {
  const email = normalizeEmail(payload.requesterEmail) || 'e-mail não informado';
  const name = (payload.requesterName ?? '').trim() || 'Não informado';
  const company = (payload.companyName ?? '').trim() || 'Não informada';
  const reason = (payload.reason ?? '').trim() || 'Nenhum detalhe adicional informado.';
  const ip = (payload.ipAddress ?? '').trim() || 'IP não identificado';
  const when = payload.timestampIso || new Date().toISOString();
  const appLink = (payload.appUrl ?? '').trim();
  const approveUrl = (payload.approveUrl ?? '').trim();
  const rejectUrl = (payload.rejectUrl ?? '').trim();

  let subject = `[BPH] Nova solicitação de cadastro: ${email}`;
  let title = 'Nova solicitação de cadastro / acesso';
  let badgeText = 'Solicitação de Cadastro';
  let badgeColor = '#2563eb';
  let message = `${name} (${email}) solicitou cadastro e acesso ao sistema.`;

  switch (payload.requestType) {
    case 'blocked_login':
      subject = `[BPH] Aprovar acesso? Tentativa de login (${email})`;
      title = 'Tentativa de login não autorizada';
      badgeText = 'Login Bloqueado';
      badgeColor = '#dc2626';
      message = `Tentativa de login bloqueada para ${email} (IP: ${ip}). Você pode aprovar ou recusar abaixo.`;
      break;
    case 'blocked_setup':
      subject = `[BPH] Alerta: tentativa de cadastro admin (${email})`;
      title = 'Tentativa de cadastro administrativo bloqueada';
      badgeText = 'Cadastro Bloqueado';
      badgeColor = '#dc2626';
      message = `Tentativa de criar administrador com ${email} foi bloqueada (IP: ${ip}).`;
      break;
    case 'blocked_portal':
      subject = `[BPH] Aprovar portal? Tentativa de acesso (${email})`;
      title = 'Acesso ao portal do cliente bloqueado';
      badgeText = 'Portal Bloqueado';
      badgeColor = '#d97706';
      message = `Tentativa de acesso ao portal por ${email} aguardando sua aprovação.`;
      break;
    case 'test_email':
      subject = '[BPH] Teste de notificação via Resend concluído';
      title = 'E-mail de teste do Business Performance Hub';
      badgeText = 'Teste Resend';
      badgeColor = '#059669';
      message = `E-mail de teste enviado para ${email} com sucesso.`;
      break;
    case 'manual_request':
    default:
      subject = `[BPH] Aprovar cadastro de ${name} (${email})?`;
      title = 'Nova solicitação de cadastro';
      badgeText = 'Aprovação Pendente';
      badgeColor = '#2563eb';
      message = `${name} (${email}) solicitou cadastro no sistema. Clique abaixo para aprovar ou recusar.`;
      break;
  }

  const textLines = [
    title,
    '',
    `Resumo: ${message}`,
    `Nome: ${name}`,
    `E-mail: ${email}`,
    `Empresa: ${company}`,
    `Motivo/Contexto: ${reason}`,
    `Origem (IP): ${ip}`,
    `Data/Hora (UTC): ${when}`,
  ];
  if (approveUrl) {
    textLines.push('', `APROVAR CADASTRO: ${approveUrl}`);
  }
  if (rejectUrl) {
    textLines.push(`RECUSAR CADASTRO: ${rejectUrl}`);
  }
  if (appLink) {
    textLines.push(`Painel de Segurança: ${appLink}`);
  }

  const actionButtonsHtml =
    approveUrl || rejectUrl
      ? `
        <div style="margin:24px 0 18px; padding:18px; background:#f1f5f9; border:1px solid #cbd5e1; border-radius:12px;">
          <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:8px;">
            Decisão rápida do Usuário Master
          </div>
          <p style="margin:0 0 14px; font-size:12px; color:#475569; line-height:1.5;">
            ${
              payload.hasCustomPassword
                ? 'Ao clicar em <strong>Aprovar cadastro</strong>, a conta será criada e ativada imediatamente com a senha escolhida pelo solicitante.'
                : 'Ao clicar em <strong>Aprovar cadastro</strong>, o acesso será liberado imediatamente para este e-mail.'
            } Ao clicar em <strong>Recusar cadastro</strong>, o pedido será negado e o usuário permanecerá bloqueado.
          </p>
          <div>
            ${
              approveUrl
                ? `<a href="${escapeHtml(approveUrl)}" style="display:inline-block; background:#059669; color:#ffffff; text-decoration:none; padding:12px 20px; border-radius:8px; font-weight:700; font-size:13px; margin-right:10px; margin-bottom:8px;">&#10003; Aprovar cadastro</a>`
                : ''
            }
            ${
              rejectUrl
                ? `<a href="${escapeHtml(rejectUrl)}" style="display:inline-block; background:#dc2626; color:#ffffff; text-decoration:none; padding:12px 20px; border-radius:8px; font-weight:700; font-size:13px; margin-bottom:8px;">&#10005; Recusar cadastro</a>`
                : ''
            }
          </div>
        </div>
      `
      : '';

  const html = `
    <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
      <div style="max-width:580px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:14px; overflow:hidden;">
        <div style="padding:20px 24px; border-bottom:1px solid #e2e8f0; background:#0f172a; color:#ffffff;">
          <span style="display:inline-block; padding:4px 10px; border-radius:999px; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; background:${badgeColor}; color:#ffffff;">
            ${escapeHtml(badgeText)}
          </span>
          <h2 style="margin:12px 0 0; font-size:18px; line-height:1.35;">${escapeHtml(title)}</h2>
        </div>
        <div style="padding:24px; font-size:14px; line-height:1.6; color:#334155;">
          <p style="margin:0 0 16px;">${escapeHtml(message)}</p>
          <table style="width:100%; border-collapse:collapse; font-size:13px;">
            <tr>
              <td style="padding:8px 0; color:#64748b; width:140px; border-bottom:1px solid #f1f5f9;">Solicitante</td>
              <td style="padding:8px 0; font-weight:600; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(name)}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; color:#64748b; border-bottom:1px solid #f1f5f9;">E-mail</td>
              <td style="padding:8px 0; font-weight:600; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(email)}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; color:#64748b; border-bottom:1px solid #f1f5f9;">Empresa</td>
              <td style="padding:8px 0; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(company)}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; color:#64748b; border-bottom:1px solid #f1f5f9;">Motivo / Contexto</td>
              <td style="padding:8px 0; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(reason)}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; color:#64748b; border-bottom:1px solid #f1f5f9;">Endereço IP</td>
              <td style="padding:8px 0; font-family:monospace; color:#0f172a; border-bottom:1px solid #f1f5f9;">${escapeHtml(ip)}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; color:#64748b;">Data/Hora (UTC)</td>
              <td style="padding:8px 0; color:#0f172a;">${escapeHtml(when)}</td>
            </tr>
          </table>
          ${actionButtonsHtml}
          ${
            appLink
              ? `<p style="margin:14px 0 0;"><a href="${escapeHtml(appLink)}" style="display:inline-block; background:#0f172a; color:#ffffff; text-decoration:none; padding:10px 16px; border-radius:8px; font-weight:600; font-size:12px;">Abrir painel do sistema</a></p>`
              : ''
          }
        </div>
      </div>
    </div>
  `.trim();

  return {
    category: payload.requestType,
    subject,
    title,
    message,
    html,
    text: textLines.join('\n'),
  };
}
