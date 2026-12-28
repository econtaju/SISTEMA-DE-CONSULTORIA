import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { initializeDatabase } from './db.ts';
import { env } from './env.ts';
import { apiRouter } from './routes.ts';

let dbInitPromise: Promise<void> | null = null;

/**
 * Lazily initializes the database once per server process or Serverless cold start.
 * If initialization fails (for example due to a transient connection issue), clears
 * the cached promise so subsequent requests can retry cleanly.
 */
export async function ensureDatabaseInitialized(): Promise<void> {
  if (!dbInitPromise) {
    dbInitPromise = initializeDatabase().catch((err) => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
}

/**
 * Builds the Express API application without Vite or port binding,
 * shared cleanly by both `server.ts` (local/Docker) and `api/[...route].ts` (Vercel).
 */
export function createApiApp() {
  const app = express();

  app.disable('x-powered-by');
  if (env.trustProxy) {
    app.set('trust proxy', 1);
  }

  // Production-grade HTTP security headers (preserves iframe embedding compatibility)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const isHttpsRequest = req.secure || forwardedProto === 'https';

    if (env.isProduction && isHttpsRequest) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Optional HTTPS redirect when behind a reverse proxy in production
    if (env.isProduction && env.forceHttps && !isHttpsRequest && req.path !== '/api/health') {
      const host = req.headers.host;
      if (host) {
        res.redirect(301, `https://${host}${req.originalUrl}`);
        return;
      }
    }

    // Strict CORS allowlist when explicitly configured (never wildcard '*' on authenticated APIs)
    const origin = req.headers.origin;
    if (origin && env.allowedOrigins.length > 0 && env.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key, Idempotency-Key, Mcp-Session-Id, Accept');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Mcp-Session-Id');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  app.use(express.json({ limit: '4mb' }));

  // Ensure database tables & additive migrations are initialized on first API request
  app.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await ensureDatabaseInitialized();
      next();
    } catch (err) {
      next(err);
    }
  });

  // Mount API routes
  app.use('/api', apiRouter);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  // Express JSON error handler for async route errors
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    if (res.headersSent) return;
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro interno ao processar operação no banco de dados.',
    });
  });

  return app;
}
