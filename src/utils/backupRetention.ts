export type BackupKind = 'daily' | 'manual' | 'migration';

export interface BackupEntryDescriptor {
  filename: string;
  kind: BackupKind;
  mtimeMs: number;
  sizeBytes: number;
}

const SAFE_BACKUP_FILENAME_RE = /^[A-Za-z0-9._-]+\.sqlite$/;
const DAILY_BACKUP_RE = /^daily_(\d{4}-\d{2}-\d{2})\.sqlite$/;
const MANUAL_BACKUP_RE = /^manual_(\d{4}-\d{2}-\d{2}_\d{4}(?:_\d{2})?)\.sqlite$/;
const MIGRATION_BACKUP_RE = /^(\d{4}-\d{2}-\d{2}_\d{4}(?:_\d{2})?)\.sqlite$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isSafeBackupFilename(filename: string): boolean {
  if (!filename || typeof filename !== 'string') return false;
  if (filename.includes('..') || filename.includes('/') || filename.includes('\\') || filename.includes('\0')) {
    return false;
  }
  return SAFE_BACKUP_FILENAME_RE.test(filename);
}

export function classifyBackupFilename(filename: string): BackupKind | null {
  if (!isSafeBackupFilename(filename)) return null;
  if (DAILY_BACKUP_RE.test(filename)) return 'daily';
  if (MANUAL_BACKUP_RE.test(filename)) return 'manual';
  if (MIGRATION_BACKUP_RE.test(filename)) return 'migration';
  return 'manual';
}

export function formatDailyBackupFilename(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  return `daily_${yyyy}-${mm}-${dd}.sqlite`;
}

export function formatManualBackupFilename(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `manual_${yyyy}-${mm}-${dd}_${hh}${min}.sqlite`;
}

export function formatDownloadBackupFilename(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `bph-backup-${yyyy}-${mm}-${dd}_${hh}${min}.sqlite`;
}

/**
 * Selects only the oldest daily automatic backups (`daily_AAAA-MM-DD.sqlite`)
 * that exceed `maxDailyToKeep` (default 30).
 * Pre-migration backups and manual backups are NEVER selected for automatic pruning.
 */
export function selectDailyBackupsToPrune(
  files: BackupEntryDescriptor[],
  maxDailyToKeep = 30
): BackupEntryDescriptor[] {
  const limit = Math.max(1, Math.floor(maxDailyToKeep));
  const dailyFiles = files
    .filter((f) => f.kind === 'daily' && DAILY_BACKUP_RE.test(f.filename))
    .sort((a, b) => {
      // Sort descending by YYYY-MM-DD in filename first, fallback to mtimeMs
      const cmp = b.filename.localeCompare(a.filename);
      if (cmp !== 0) return cmp;
      return b.mtimeMs - a.mtimeMs;
    });

  if (dailyFiles.length <= limit) return [];
  return dailyFiles.slice(limit);
}

/**
 * Determines whether today's automatic daily backup should run.
 * - If `forceStartupCatchup` is true (on boot), runs whenever today's daily file is absent.
 * - On periodic hourly checks, runs once the current hour reaches `scheduledHour` and today's file is absent.
 */
export function shouldRunDailyBackup(
  existingFilenames: string[],
  now: Date = new Date(),
  scheduledHour = 3,
  forceStartupCatchup = false
): boolean {
  const todayFile = formatDailyBackupFilename(now);
  if (existingFilenames.includes(todayFile)) {
    return false;
  }
  if (forceStartupCatchup) {
    return true;
  }
  const normalizedHour = Math.min(23, Math.max(0, Math.floor(scheduledHour)));
  return now.getHours() >= normalizedHour;
}

/**
 * Parses a comma-separated CORS_ALLOWED_ORIGINS string into normalized origins.
 * Wildcards (`*`) are deliberately ignored to prevent unsafe CORS on authenticated APIs.
 */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => item.length > 0 && item !== '*');
}
