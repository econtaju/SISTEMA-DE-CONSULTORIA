import crypto from 'crypto';
import path from 'path';
import { z } from 'zod';
import { parseAllowedOrigins } from '../src/utils/backupRetention.ts';

const pgIdentifierSchema = z
  .string()
  .trim()
  .regex(/^[a-z_][a-z0-9_]*$/i, 'Identificador PostgreSQL inválido (use apenas letras, números e _).');

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().trim().optional().default(''),
  CORS_ALLOWED_ORIGINS: z.string().trim().optional().default(''),
  TRUST_PROXY: z.string().trim().optional().default(''),
  FORCE_HTTPS: z.string().trim().optional().default(''),
  SESSION_SECRET: z.string().trim().optional().default(''),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  ADMIN_PASSCODE: z.string().trim().optional().default(''),
  SINGLE_USER_MODE: z.string().trim().optional().default('true'),
  ADMIN_ALLOWED_EMAIL: z.string().trim().optional().default(''),
  ADMIN_NOTIFY_EMAIL: z.string().trim().optional().default(''),
  RESEND_API_KEY: z.string().trim().optional().default(''),
  RESEND_FROM_EMAIL: z
    .string()
    .trim()
    .optional()
    .default('Business Performance Hub <onboarding@resend.dev>'),
  BPH_DB_CLIENT: z.enum(['sqlite', 'postgres']).default('sqlite'),
  BPH_DB_PATH: z.string().trim().optional().default(''),
  DATABASE_URL: z.string().trim().optional().default(''),
  BPH_DB_SCHEMA: pgIdentifierSchema.optional().default('bph_consultoria'),
  BPH_DB_TABLE_PREFIX: z
    .string()
    .trim()
    .regex(/^([a-z_][a-z0-9_]*)?$/i, 'Prefixo de tabela inválido (use apenas letras, números e _).')
    .optional()
    .default('bph_'),
  BPH_DB_SSL: z.enum(['auto', 'require', 'verify-full', 'disable']).optional().default('auto'),
  BPH_BACKUP_DIR: z.string().trim().optional().default(''),
  BPH_BACKUP_RETENTION_COUNT: z.coerce.number().int().min(1).max(365).default(30),
  BPH_DAILY_BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
});

function parseBooleanFlag(val: string, fallback: boolean): boolean {
  const normalized = val.trim().toLowerCase();
  if (!normalized) return fallback;
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

const parsed = rawEnvSchema.safeParse(process.env);
const values = parsed.success ? parsed.data : rawEnvSchema.parse({});

const hasConfiguredSessionSecret = values.SESSION_SECRET.length >= 32;
// Ephemeral fallback strictly in memory when SESSION_SECRET is unset (never written to disk)
const resolvedSessionSecret =
  values.SESSION_SECRET.length >= 16
    ? values.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

if (values.NODE_ENV === 'production' && !hasConfiguredSessionSecret) {
  console.warn(
    '[Config] AVISO: SESSION_SECRET não definido ou curto (<32 caracteres). ' +
      'Uma chave aleatória em memória foi gerada para este processo — sessões serão invalidadas após reinício.'
  );
}

const dataDir = path.resolve(process.cwd(), 'data');
const dbPath = values.BPH_DB_PATH
  ? path.resolve(values.BPH_DB_PATH)
  : path.join(dataDir, 'bph.sqlite');

const backupDir = values.BPH_BACKUP_DIR
  ? path.resolve(values.BPH_BACKUP_DIR)
  : path.resolve(process.cwd(), 'backups');

const isProduction = values.NODE_ENV === 'production';
const isVercel = Boolean(process.env.VERCEL);
const resolvedDbClient: 'sqlite' | 'postgres' =
  values.BPH_DB_CLIENT === 'postgres' || (isVercel && values.DATABASE_URL.length > 0)
    ? 'postgres'
    : 'sqlite';

export const env = {
  nodeEnv: values.NODE_ENV,
  isProduction,
  isVercel,
  port: values.PORT,
  appUrl: values.APP_URL,
  allowedOrigins: parseAllowedOrigins(values.CORS_ALLOWED_ORIGINS),
  trustProxy: parseBooleanFlag(values.TRUST_PROXY, isProduction || isVercel),
  forceHttps: parseBooleanFlag(values.FORCE_HTTPS, false),
  sessionSecret: resolvedSessionSecret,
  sessionSecretConfigured: values.SESSION_SECRET.length >= 16,
  sessionSecretStrong: hasConfiguredSessionSecret,
  sessionTtlMs: values.SESSION_TTL_HOURS * 60 * 60 * 1000,
  sessionTtlHours: values.SESSION_TTL_HOURS,
  adminPasscode: values.ADMIN_PASSCODE,
  hasAdminPasscode: values.ADMIN_PASSCODE.length > 0,
  singleUserMode: parseBooleanFlag(values.SINGLE_USER_MODE, true),
  adminAllowedEmail: values.ADMIN_ALLOWED_EMAIL.toLowerCase(),
  adminNotifyEmail: values.ADMIN_NOTIFY_EMAIL.toLowerCase(),
  resendApiKey: values.RESEND_API_KEY,
  resendConfigured: values.RESEND_API_KEY.length > 0,
  resendFromEmail:
    values.RESEND_FROM_EMAIL || 'Business Performance Hub <onboarding@resend.dev>',
  dbClient: resolvedDbClient,
  dbPath,
  databaseUrl: values.DATABASE_URL,
  databaseUrlConfigured: values.DATABASE_URL.length > 0,
  dbSchema: values.BPH_DB_SCHEMA.toLowerCase(),
  dbTablePrefix: values.BPH_DB_TABLE_PREFIX.toLowerCase(),
  dbSslMode: values.BPH_DB_SSL,
  backupDir,
  backupRetentionCount: values.BPH_BACKUP_RETENTION_COUNT,
  dailyBackupHour: values.BPH_DAILY_BACKUP_HOUR,
} as const;

export interface ProductionReadinessSummary {
  nodeEnv: 'development' | 'production' | 'test';
  httpsAppUrlConfigured: boolean;
  sessionSecretConfigured: boolean;
  sessionSecretStrong: boolean;
  trustProxyEnabled: boolean;
  forceHttpsEnabled: boolean;
  corsRestricted: boolean;
  adminPasscodeEnvConfigured: boolean;
  singleUserMode: boolean;
  resendConfigured: boolean;
  dbClient: 'sqlite' | 'postgres';
  backupRetentionCount: number;
  dailyBackupHour: number;
}

/**
 * Returns non-sensitive operational readiness booleans for the Settings UI.
 * Never exposes secret values, file system paths, or credentials.
 */
export function getProductionReadinessSummary(): ProductionReadinessSummary {
  return {
    nodeEnv: env.nodeEnv,
    httpsAppUrlConfigured: env.appUrl.startsWith('https://'),
    sessionSecretConfigured: env.sessionSecretConfigured,
    sessionSecretStrong: env.sessionSecretStrong,
    trustProxyEnabled: env.trustProxy,
    forceHttpsEnabled: env.forceHttps,
    corsRestricted: env.allowedOrigins.length > 0,
    adminPasscodeEnvConfigured: env.hasAdminPasscode,
    singleUserMode: env.singleUserMode,
    resendConfigured: env.resendConfigured,
    dbClient: env.dbClient,
    backupRetentionCount: env.backupRetentionCount,
    dailyBackupHour: env.dailyBackupHour,
  };
}
