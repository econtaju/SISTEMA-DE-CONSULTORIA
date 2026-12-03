import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import { env } from './env.ts';
import {
  classifyBackupFilename,
  formatDailyBackupFilename,
  formatDownloadBackupFilename,
  formatManualBackupFilename,
  isSafeBackupFilename,
  selectDailyBackupsToPrune,
  shouldRunDailyBackup,
  type BackupEntryDescriptor,
  type BackupKind,
} from '../src/utils/backupRetention.ts';

export interface BackupFileRecord {
  filename: string;
  kind: BackupKind;
  sizeBytes: number;
  createdAt: string;
}

export interface DailyBackupRunResult {
  created: boolean;
  filename: string | null;
  prunedFilenames: string[];
}

export interface BackupSchedulerState {
  active: boolean;
  retentionCount: number;
  scheduledHour: number;
  lastCheckAt: string | null;
  lastDailyRunAt: string | null;
  lastDailyFilename: string | null;
}

const schedulerState: BackupSchedulerState = {
  active: false,
  retentionCount: env.backupRetentionCount,
  scheduledHour: env.dailyBackupHour,
  lastCheckAt: null,
  lastDailyRunAt: null,
  lastDailyFilename: null,
};

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * Resolves a requested backup filename strictly confined inside `backupsDir`.
 * Rejects path traversal, subdirectories, and non-.sqlite files.
 */
export function resolveConfinedBackupPath(backupsDir: string, filename: string): string | null {
  if (!isSafeBackupFilename(filename)) return null;
  const normalizedBase = path.resolve(backupsDir);
  const resolved = path.resolve(normalizedBase, filename);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * Generates an atomic, transactionally consistent SQLite snapshot using `VACUUM INTO ?`
 * written first to a temporary file inside `backupsDir` and renamed atomically.
 * Falls back to `PRAGMA wal_checkpoint(TRUNCATE)` + copy if `VACUUM INTO` fails.
 */
export function createConsistentSqliteBackup(
  db: DatabaseSync,
  dbPath: string,
  backupsDir: string,
  targetFilename: string
): string {
  ensureDir(backupsDir);
  const finalPath = resolveConfinedBackupPath(backupsDir, targetFilename);
  if (!finalPath) {
    throw new Error('Nome de arquivo de backup inválido.');
  }

  const tmpName = `.tmp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`;
  const tmpPath = path.resolve(backupsDir, tmpName);
  if (!tmpPath.startsWith(path.resolve(backupsDir) + path.sep)) {
    throw new Error('Caminho temporário de backup inválido.');
  }

  try {
    try {
      db.prepare('VACUUM INTO ?').run(tmpPath);
    } catch {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // Non-fatal if another reader holds a WAL lock
      }
      fs.copyFileSync(dbPath, tmpPath);
    }

    fs.renameSync(tmpPath, finalPath);
    return finalPath;
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
    throw err;
  }
}

function readBackupDescriptors(backupsDir: string): BackupEntryDescriptor[] {
  if (!fs.existsSync(backupsDir)) return [];
  const entries = fs.readdirSync(backupsDir, { withFileTypes: true });
  const results: BackupEntryDescriptor[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.tmp_')) continue;
    const kind = classifyBackupFilename(entry.name);
    if (!kind) continue;

    const fullPath = resolveConfinedBackupPath(backupsDir, entry.name);
    if (!fullPath) continue;
    try {
      const stat = fs.statSync(fullPath);
      results.push({
        filename: entry.name,
        kind,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      });
    } catch {
      // Skip files that disappeared mid-scan
    }
  }

  return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function listBackupFiles(backupsDir: string = env.backupDir): BackupFileRecord[] {
  return readBackupDescriptors(backupsDir).map((item) => ({
    filename: item.filename,
    kind: item.kind,
    sizeBytes: item.sizeBytes,
    createdAt: new Date(item.mtimeMs).toISOString(),
  }));
}

export function getDatabaseSizeBytes(dbPath: string): number {
  try {
    let total = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const walPath = `${dbPath}-wal`;
    if (fs.existsSync(walPath)) {
      total += fs.statSync(walPath).size;
    }
    return total;
  } catch {
    return 0;
  }
}

export function pruneExcessDailyBackups(
  backupsDir: string = env.backupDir,
  maxDailyToKeep: number = env.backupRetentionCount
): string[] {
  const descriptors = readBackupDescriptors(backupsDir);
  const toDelete = selectDailyBackupsToPrune(descriptors, maxDailyToKeep);
  const pruned: string[] = [];

  for (const item of toDelete) {
    const fullPath = resolveConfinedBackupPath(backupsDir, item.filename);
    if (!fullPath) continue;
    try {
      fs.unlinkSync(fullPath);
      pruned.push(item.filename);
    } catch {
      // Non-fatal if file already removed
    }
  }
  return pruned;
}

export function ensureDailyBackupAndPrune(
  db: DatabaseSync,
  dbPath: string,
  options: {
    backupsDir?: string;
    retentionCount?: number;
    scheduledHour?: number;
    now?: Date;
    forceStartupCatchup?: boolean;
  } = {}
): DailyBackupRunResult {
  const backupsDir = options.backupsDir ?? env.backupDir;
  const retentionCount = options.retentionCount ?? env.backupRetentionCount;
  const scheduledHour = options.scheduledHour ?? env.dailyBackupHour;
  const now = options.now ?? new Date();
  const forceStartupCatchup = options.forceStartupCatchup ?? false;

  ensureDir(backupsDir);
  schedulerState.lastCheckAt = now.toISOString();

  const existing = readBackupDescriptors(backupsDir);
  const existingNames = existing.map((f) => f.filename);

  let created = false;
  let filename: string | null = null;

  if (shouldRunDailyBackup(existingNames, now, scheduledHour, forceStartupCatchup)) {
    filename = formatDailyBackupFilename(now);
    createConsistentSqliteBackup(db, dbPath, backupsDir, filename);
    created = true;
    schedulerState.lastDailyRunAt = now.toISOString();
    schedulerState.lastDailyFilename = filename;
  } else {
    const latestDaily = existing.find((f) => f.kind === 'daily');
    if (latestDaily) {
      schedulerState.lastDailyFilename = latestDaily.filename;
      schedulerState.lastDailyRunAt = new Date(latestDaily.mtimeMs).toISOString();
    }
  }

  const prunedFilenames = pruneExcessDailyBackups(backupsDir, retentionCount);
  return { created, filename, prunedFilenames };
}

export function createManualBackup(
  db: DatabaseSync,
  dbPath: string,
  backupsDir: string = env.backupDir
): BackupFileRecord {
  const now = new Date();
  let filename = formatManualBackupFilename(now);
  const existingPath = resolveConfinedBackupPath(backupsDir, filename);
  if (existingPath && fs.existsSync(existingPath)) {
    const sec = String(now.getSeconds()).padStart(2, '0');
    filename = filename.replace(/\.sqlite$/, `_${sec}.sqlite`);
  }

  const fullPath = createConsistentSqliteBackup(db, dbPath, backupsDir, filename);
  const stat = fs.statSync(fullPath);
  return {
    filename,
    kind: 'manual',
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

/**
 * Generates an isolated temporary snapshot inside `backupsDir` ready to stream to the consultant,
 * returning both the temporary path (to unlink after response closes) and a clean download filename.
 */
export function createTemporaryDownloadSnapshot(
  db: DatabaseSync,
  dbPath: string,
  backupsDir: string = env.backupDir
): { tempPath: string; downloadFilename: string } {
  ensureDir(backupsDir);
  const downloadFilename = formatDownloadBackupFilename(new Date());
  const tempName = `.tmp_download_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`;
  const tempPath = path.resolve(backupsDir, tempName);
  if (!tempPath.startsWith(path.resolve(backupsDir) + path.sep)) {
    throw new Error('Caminho temporário inválido.');
  }

  try {
    db.prepare('VACUUM INTO ?').run(tempPath);
  } catch {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Non-fatal
    }
    fs.copyFileSync(dbPath, tempPath);
  }

  return { tempPath, downloadFilename };
}

export function getBackupSchedulerState(): BackupSchedulerState {
  return { ...schedulerState };
}

/**
 * Starts the automatic daily SQLite backup routine:
 * 1. Performs an immediate catch-up check on server startup (creates today's daily backup if missing).
 * 2. Runs a lightweight hourly check keeping the last 30 daily backups (`BPH_BACKUP_RETENTION_COUNT`).
 * Uses `.unref()` so the interval never prevents graceful process exit.
 */
export function startDailyBackupScheduler(db: DatabaseSync | null, dbPath: string): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }

  if (!db) {
    schedulerState.active = false;
    return;
  }

  schedulerState.active = true;
  schedulerState.retentionCount = env.backupRetentionCount;
  schedulerState.scheduledHour = env.dailyBackupHour;

  try {
    const initial = ensureDailyBackupAndPrune(db, dbPath, {
      forceStartupCatchup: true,
    });
    if (initial.created && initial.filename) {
      console.log(`[Backup] Backup diário automático gerado: ${initial.filename}`);
    }
    if (initial.prunedFilenames.length > 0) {
      console.log(
        `[Backup] Retenção (máx. ${env.backupRetentionCount}): ${initial.prunedFilenames.length} backup(s) diário(s) antigo(s) removido(s).`
      );
    }
  } catch (err) {
    console.error('[Backup] Falha na verificação inicial de backup diário:', err);
  }

  const ONE_HOUR_MS = 60 * 60 * 1000;
  schedulerTimer = setInterval(() => {
    try {
      const result = ensureDailyBackupAndPrune(db, dbPath, {
        forceStartupCatchup: false,
      });
      if (result.created && result.filename) {
        console.log(`[Backup] Backup diário automático gerado: ${result.filename}`);
      }
      if (result.prunedFilenames.length > 0) {
        console.log(
          `[Backup] Retenção aplicada: ${result.prunedFilenames.length} backup(s) antigo(s) removido(s).`
        );
      }
    } catch (err) {
      console.error('[Backup] Erro na rotina automática de backup diário:', err);
    }
  }, ONE_HOUR_MS);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}
