import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAccessNotificationEmail,
  createAccessDecisionToken,
  evaluateSingleUserAccess,
  normalizeEmail,
  resolveAdminNotificationRecipient,
  resolvePublicAppUrl,
  verifyAccessDecisionToken,
} from './accessPolicy.ts';

test('normalizeEmail trims and lowercases emails safely', () => {
  assert.equal(normalizeEmail('  Admin@Empresa.COM.BR '), 'admin@empresa.com.br');
  assert.equal(normalizeEmail(null), '');
});

test('evaluateSingleUserAccess allows master ADMIN and blocks unapproved CONSULTANT/CLIENT', () => {
  const deniedAdmin = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'intruso@outro.com',
    userRole: 'ADMIN',
  });
  assert.equal(deniedAdmin.allowed, false);
  assert.equal(deniedAdmin.eventType, 'blocked_login');

  const allowedMaster = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'LeonardoRicardoArantes@gmail.com',
    userRole: 'ADMIN',
  });
  assert.equal(allowedMaster.allowed, true);

  const deniedConsultant = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'novo@consultor.com',
    userRole: 'CONSULTANT',
    isEmailApprovedRequest: false,
  });
  assert.equal(deniedConsultant.allowed, false);

  const approvedConsultant = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'novo@consultor.com',
    userRole: 'CONSULTANT',
    isEmailApprovedRequest: true,
  });
  assert.equal(approvedConsultant.allowed, true);
});

test('evaluateSingleUserAccess blocks client portal unless explicitly approved', () => {
  const blockedPortal = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'cliente@empresa.com',
    userRole: 'CLIENT',
    isEmailApprovedRequest: false,
  });
  assert.equal(blockedPortal.allowed, false);
  assert.equal(blockedPortal.eventType, 'blocked_portal');

  const approvedPortal = evaluateSingleUserAccess({
    singleUserMode: true,
    configuredAllowedEmail: 'leonardoricardoarantes@gmail.com',
    existingAdminEmail: 'leonardoricardoarantes@gmail.com',
    attemptedEmail: 'cliente@empresa.com',
    userRole: 'CLIENT',
    isEmailApprovedRequest: true,
  });
  assert.equal(approvedPortal.allowed, true);
});

test('createAccessDecisionToken and verifyAccessDecisionToken validate signatures and expiry', () => {
  const secret = 'test-secret-key-for-hmac-123456';
  const token = createAccessDecisionToken({
    requestId: 42,
    decision: 'approved',
    secret,
  });
  const verified = verifyAccessDecisionToken(token, secret);
  assert.deepEqual(verified, { requestId: 42, decision: 'approved' });
  assert.equal(verifyAccessDecisionToken(token, 'wrong-secret'), null);

  const expiredToken = createAccessDecisionToken({
    requestId: 42,
    decision: 'rejected',
    secret,
    ttlMs: -1000,
  });
  assert.equal(verifyAccessDecisionToken(expiredToken, secret), null);
});

test('resolveAdminNotificationRecipient and resolvePublicAppUrl behave predictably', () => {
  assert.equal(
    resolveAdminNotificationRecipient({
      notifyEmail: 'leonardoricardoarantes@gmail.com',
      allowedEmail: 'dono@empresa.com',
      soleAdminEmail: 'setup@empresa.com',
    }),
    'leonardoricardoarantes@gmail.com'
  );
  assert.equal(resolvePublicAppUrl('MY_APP_URL', 'http://localhost:3000'), 'http://localhost:3000');
  assert.equal(resolvePublicAppUrl('https://app.bph.com.br/'), 'https://app.bph.com.br');
});

test('buildAccessNotificationEmail escapes HTML and includes signed approve/reject buttons', () => {
  const built = buildAccessNotificationEmail({
    requestType: 'manual_request',
    requesterName: '<script>alert(1)</script>',
    requesterEmail: 'novo@teste.com',
    reason: 'Quero acessar a consultoria',
    ipAddress: '127.0.0.1',
    approveUrl: 'http://localhost:3000/api/auth/access-decision?token=abc',
    rejectUrl: 'http://localhost:3000/api/auth/access-decision?token=def',
    hasCustomPassword: true,
  });
  assert.match(built.subject, /Aprovar cadastro/i);
  assert.equal(built.html.includes('<script>'), false);
  assert.equal(built.html.includes('&lt;script&gt;'), true);
  assert.equal(built.html.includes('Aprovar cadastro'), true);
  assert.equal(built.html.includes('Recusar cadastro'), true);
});
