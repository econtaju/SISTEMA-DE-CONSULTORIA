import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { db, DB_PATH, logAudit } from './db.ts';
import { dataAdapter } from './dal/index.ts';
import { env, getProductionReadinessSummary } from './env.ts';
import type { AuthRequest } from './auth.ts';
import {
  createManualBackup,
  createTemporaryDownloadSnapshot,
  getBackupSchedulerState,
  getDatabaseSizeBytes,
  listBackupFiles,
  resolveConfinedBackupPath,
} from './backupService.ts';

export const backupRouter = Router();

const downloadQuerySchema = z.object({
  file: z.string().trim().max(120).optional(),
});

/**
 * GET /api/admin/backups
 * Consultant-only inventory of backups, retention policy, database engine, and production readiness booleans.
 */
backupRouter.get('/admin/backups', (_req: AuthRequest, res) => {
  const backups = listBackupFiles(env.backupDir);
  const dailyBackups = backups.filter((b) => b.kind === 'daily');

  res.json({
    engine: dataAdapter.getEngineInfo(),
    databaseSizeBytes: getDatabaseSizeBytes(DB_PATH),
    scheduler: getBackupSchedulerState(),
    dailyCount: dailyBackups.length,
    totalCount: backups.length,
    readiness: getProductionReadinessSummary(),
    backups,
  });
});

/**
 * POST /api/admin/backups/run
 * Consultant-only on-demand consistent SQLite snapshot stored in the backups directory.
 */
backupRouter.post('/admin/backups/run', (req: AuthRequest, res) => {
  try {
    const created = createManualBackup(db, DB_PATH, env.backupDir);
    logAudit(
      req.user!.id,
      null,
      'backup_manual',
      'database',
      `Backup manual SQLite gerado: ${created.filename}`
    );

    const backups = listBackupFiles(env.backupDir);
    const dailyBackups = backups.filter((b) => b.kind === 'daily');

    res.status(201).json({
      created,
      dailyCount: dailyBackups.length,
      totalCount: backups.length,
      databaseSizeBytes: getDatabaseSizeBytes(DB_PATH),
      backups,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? `Não foi possível gerar o backup: ${err.message}`
          : 'Erro ao gerar backup do banco de dados.',
    });
  }
});

/**
 * GET /api/admin/backups/download
 * Streams either a specific existing backup (`?file=...`, strictly confined to backupsDir)
 * or a fresh live consistent snapshot of the SQLite database.
 */
backupRouter.get('/admin/backups/download', (req: AuthRequest, res) => {
  const parsed = downloadQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parâmetro de arquivo inválido.' });
    return;
  }

  const requestedFile = parsed.data.file;

  if (requestedFile) {
    const fullPath = resolveConfinedBackupPath(env.backupDir, requestedFile);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
      return;
    }

    logAudit(
      req.user!.id,
      null,
      'backup_download',
      'database',
      `Download de backup existente: ${requestedFile}`
    );

    res.setHeader('Content-Type', 'application/vnd.sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${requestedFile}"`);
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Falha ao ler arquivo de backup.' });
      }
    });
    stream.pipe(res);
    return;
  }

  // Fresh live consistent snapshot
  try {
    const { tempPath, downloadFilename } = createTemporaryDownloadSnapshot(
      db,
      DB_PATH,
      env.backupDir
    );

    logAudit(
      req.user!.id,
      null,
      'backup_download',
      'database',
      `Download imediato de snapshot SQLite: ${downloadFilename}`
    );

    res.setHeader('Content-Type', 'application/vnd.sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
    res.setHeader('Cache-Control', 'no-store');

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // ignore cleanup failure
        }
      }
    };

    res.on('finish', cleanup);
    res.on('close', cleanup);

    const stream = fs.createReadStream(tempPath);
    stream.on('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Falha ao transmitir snapshot de backup.' });
      }
    });
    stream.pipe(res);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? `Falha ao gerar backup para download: ${err.message}`
          : 'Falha ao gerar backup para download.',
    });
  }
});
