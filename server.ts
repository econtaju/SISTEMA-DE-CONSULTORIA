import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { env } from './server/env.ts';
import { DB_PATH, db, initializeDatabase } from './server/db.ts';
import { startDailyBackupScheduler } from './server/backupService.ts';
import { apiRouter } from './server/routes.ts';

async function startServer() {
  initializeDatabase();
  startDailyBackupScheduler(db, DB_PATH);

  const app = express();
  const PORT = env.port;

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
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  app.use(express.json({ limit: '4mb' }));

  // Mount API routes
  app.use('/api', apiRouter);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  if (!env.isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Business Performance Hub running on http://0.0.0.0:${PORT} (${env.nodeEnv} | ${env.dbClient})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Business Performance Hub server:', err);
  process.exit(1);
});
