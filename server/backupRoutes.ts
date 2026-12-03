import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { DB_PATH, logAudit } from './db.ts';
import { dataAdapter, sqliteDb } from './dal/index.ts';
import { BPH_TABLES } from './dal/sqlDialect.ts';
import { env, getProductionReadinessSummary } from './env.ts';
import type { AuthRequest } from './auth.ts';
import {
  createManualBackup,
  createTemporaryDownloadSnapshot,
  getBackupSchedulerState,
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
backupRouter.get('/admin/backups', async (_req: AuthRequest, res, next) => {
  try {
    const backups = dataAdapter.dialect === 'sqlite' ? listBackupFiles(env.backupDir) : [];
    const dailyBackups = backups.filter((b) => b.kind === 'daily');
    const [engine, databaseSizeBytes] = await Promise.all([
      dataAdapter.getEngineInfo(),
      dataAdapter.getDatabaseSizeBytes(),
    ]);

    res.json({
      engine,
      databaseSizeBytes,
      scheduler: getBackupSchedulerState(),
      dailyCount: dailyBackups.length,
      totalCount: backups.length,
      readiness: getProductionReadinessSummary(),
      backups,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/backups/run
 * Consultant-only on-demand consistent SQLite snapshot stored in the backups directory.
 */
backupRouter.post('/admin/backups/run', async (req: AuthRequest, res) => {
  if (dataAdapter.dialect !== 'sqlite' || !sqliteDb) {
    res.status(400).json({
      error:
        'Snapshots locais .sqlite estão disponíveis apenas no modo SQLite. No modo PostgreSQL/Supabase, utilize o botão de download para exportar um snapshot JSON ou os backups automáticos do Supabase.',
    });
    return;
  }

  try {
    const created = createManualBackup(sqliteDb, DB_PATH, env.backupDir);
    await logAudit(
      req.user!.id,
      null,
      'backup_manual',
      'database',
      `Backup manual SQLite gerado: ${created.filename}`
    );

    const backups = listBackupFiles(env.backupDir);
    const dailyBackups = backups.filter((b) => b.kind === 'daily');
    const databaseSizeBytes = await dataAdapter.getDatabaseSizeBytes();

    res.status(201).json({
      created,
      dailyCount: dailyBackups.length,
      totalCount: backups.length,
      databaseSizeBytes,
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
 * Streams either a specific existing backup (`?file=...`, strictly confined to backupsDir),
 * a fresh live consistent SQLite snapshot, or a full JSON export when connected to PostgreSQL/Supabase.
 */
backupRouter.get('/admin/backups/download', async (req: AuthRequest, res) => {
  const parsed = downloadQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parâmetro de arquivo inválido.' });
    return;
  }

  if (dataAdapter.dialect === 'postgres' || !sqliteDb) {
    try {
      const tables: Record<string, unknown[]> = {};
      for (const tbl of BPH_TABLES) {
        try {
          tables[tbl] = await dataAdapter.queryAll(`SELECT * FROM ${tbl}`);
        } catch {
          tables[tbl] = [];
        }
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `bph_supabase_export_${dateStr}.json`;

      await logAudit(
        req.user!.id,
        null,
        'backup_download',
        'database',
        `Download de exportação JSON do Supabase (${env.dbSchema}.${env.dbTablePrefix}*): ${filename}`
      );

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            dialect: 'postgres',
            schema: env.dbSchema,
            tablePrefix: env.dbTablePrefix,
            tables,
          },
          null,
          2
        )
      );
      return;
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? `Falha ao exportar dados do Supabase: ${err.message}`
            : 'Falha ao exportar dados do banco.',
      });
      return;
    }
  }

  const requestedFile = parsed.data.file;

  if (requestedFile) {
    const fullPath = resolveConfinedBackupPath(env.backupDir, requestedFile);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
      return;
    }

    await logAudit(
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
      sqliteDb,
      DB_PATH,
      env.backupDir
    );

    await logAudit(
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
