import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from './env.ts';
import { companyRepository, userRepository } from './dal/index.ts';
import { evaluateSingleUserAccess, normalizeEmail } from './accessPolicy.ts';
import { getSoleAdminUser, isEmailApprovedForAccess } from './notificationService.ts';

const SESSION_SECRET = env.sessionSecret;
const TOKEN_TTL_MS = env.sessionTtlMs;
const revokedTokens = new Set<string>();

export interface AuthUser {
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

export interface AuthRequest extends Request {
  user?: AuthUser;
  token?: string;
}

export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function createSessionToken(userId: number, role: string): string {
  const payload = {
    uid: userId,
    role,
    exp: Date.now() + TOKEN_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function revokeSessionToken(token: string): void {
  revokedTokens.add(token);
}

export function verifySessionToken(
  token: string
): { uid: number; role: string } | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { uid: number; role: string; exp: number };
    if (!decoded.uid || typeof decoded.exp !== 'number' || decoded.exp < Date.now()) {
      return null;
    }
    return { uid: decoded.uid, role: decoded.role };
  } catch {
    return null;
  }
}

export async function getUserById(id: number): Promise<AuthUser | null> {
  return userRepository.findById(id);
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
      return;
    }
    const user = await getUserById(payload.uid);
    if (!user) {
      res.status(401).json({ error: 'Usuário não encontrado.' });
      return;
    }
    if (!user.isActive) {
      res.status(403).json({ error: 'Acesso desativado. Fale com seu consultor.' });
      return;
    }
    if (env.singleUserMode) {
      const soleAdmin = await getSoleAdminUser();
      const isApproved =
        user.role === 'CLIENT' ? await isEmailApprovedForAccess(user.email) : false;
      const decision = evaluateSingleUserAccess({
        singleUserMode: env.singleUserMode,
        configuredAllowedEmail: env.adminAllowedEmail,
        existingAdminEmail: soleAdmin?.email,
        attemptedEmail: user.email,
        userRole: user.role,
        isEmailApprovedRequest: isApproved,
      });
      if (!decision.allowed) {
        res.status(403).json({
          error: decision.reason || 'Acesso restrito ao administrador principal.',
        });
        return;
      }
    }
    req.user = user;
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireConsultant(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'CONSULTANT')) {
    res.status(403).json({ error: 'Acesso restrito ao consultor.' });
    return;
  }
  next();
}

export function requireMasterAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Acesso restrito ao administrador master.' });
    return;
  }
  if (env.adminAllowedEmail && normalizeEmail(req.user.email) !== env.adminAllowedEmail) {
    res.status(403).json({ error: 'Acesso restrito ao e-mail master autorizado.' });
    return;
  }
  next();
}

export async function requireClientPortal(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || req.user.role !== 'CLIENT' || !req.user.clientCompanyId) {
      res.status(403).json({ error: 'Acesso restrito ao Portal do Cliente.' });
      return;
    }
    if (!(await companyRepository.isActiveForClientPortal(req.user.clientCompanyId))) {
      res.status(403).json({ error: 'Empresa não disponível para visualização.' });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function assertCompanyOwnership(companyId: number, ownerId: number): Promise<boolean> {
  return companyRepository.isOwnedByConsultant(companyId, ownerId);
}

export function hasEnvAdminPasscode(): boolean {
  return env.hasAdminPasscode;
}

export function verifyEnvAdminPasscode(password: string): boolean {
  const envPass = env.adminPasscode;
  if (!envPass) return false;
  const a = Buffer.from(password);
  const b = Buffer.from(envPass);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
