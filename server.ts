import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp, ensureDatabaseInitialized } from './server/app.ts';
import { startDailyBackupScheduler } from './server/backupService.ts';
import { sqliteDb } from './server/dal/index.ts';
import { DB_PATH } from './server/db.ts';
import { env } from './server/env.ts';

async function startServer() {
  await ensureDatabaseInitialized();
  startDailyBackupScheduler(sqliteDb, DB_PATH);

  const app = createApiApp();
  const PORT = env.port;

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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Business Performance Hub running on http://0.0.0.0:${PORT} (${env.nodeEnv} | ${env.dbClient})`
    );
  });
  // Align keep-alive timeouts above standard reverse-proxy 60s timeouts to prevent EPIPE/502 races
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer().catch((err) => {
  console.error('Failed to start Business Performance Hub server:', err);
  process.exit(1);
});
