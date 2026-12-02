import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBackupFilename,
  formatDailyBackupFilename,
  formatDownloadBackupFilename,
  formatManualBackupFilename,
  isSafeBackupFilename,
  parseAllowedOrigins,
  selectDailyBackupsToPrune,
  shouldRunDailyBackup,
  type BackupEntryDescriptor,
} from './backupRetention.ts';

test('isSafeBackupFilename rejects path traversal and non-sqlite files', () => {
  assert.equal(isSafeBackupFilename('daily_2026-11-27.sqlite'), true);
  assert.equal(isSafeBackupFilename('manual_2026-11-27_1430.sqlite'), true);
  assert.equal(isSafeBackupFilename('2026-11-27_2006.sqlite'), true);

  assert.equal(isSafeBackupFilename('../data/bph.sqlite'), false);
  assert.equal(isSafeBackupFilename('..\\data\\bph.sqlite'), false);
  assert.equal(isSafeBackupFilename('subdir/daily_2026-11-27.sqlite'), false);
  assert.equal(isSafeBackupFilename('meta-divergences-log.json'), false);
  assert.equal(isSafeBackupFilename('backup.sqlite\0.txt'), false);
  assert.equal(isSafeBackupFilename(''), false);
});

test('classifyBackupFilename identifies daily, manual, and pre-migration backups accurately', () => {
  assert.equal(classifyBackupFilename('daily_2026-11-27.sqlite'), 'daily');
  assert.equal(classifyBackupFilename('manual_2026-11-27_0930.sqlite'), 'manual');
  assert.equal(classifyBackupFilename('2026-11-27_2006.sqlite'), 'migration');
  assert.equal(classifyBackupFilename('../evil.sqlite'), null);
});

test('selectDailyBackupsToPrune keeps the 30 newest daily backups and never touches manual or migration files', () => {
  const files: BackupEntryDescriptor[] = [];

  // Create 35 daily backups across Oct/Nov 2026
  const baseDate = new Date(2026, 9, 24, 3, 0, 0); // 2026-10-24
  for (let i = 0; i < 35; i++) {
    const d = new Date(baseDate.getTime() + i * 24 * 60 * 60 * 1000);
    files.push({
      filename: formatDailyBackupFilename(d),
      kind: 'daily',
      mtimeMs: d.getTime(),
      sizeBytes: 450_000,
    });
  }

  // Add older manual and migration backups that MUST be preserved
  files.push(
    {
      filename: '2026-10-01_1000.sqlite',
      kind: 'migration',
      mtimeMs: new Date(2026, 9, 1).getTime(),
      sizeBytes: 410_000,
    },
    {
      filename: 'manual_2026-10-02_1100.sqlite',
      kind: 'manual',
      mtimeMs: new Date(2026, 9, 2).getTime(),
      sizeBytes: 420_000,
    }
  );

  const toPrune = selectDailyBackupsToPrune(files, 30);
  assert.equal(toPrune.length, 5);
  assert.ok(toPrune.every((f) => f.kind === 'daily'));
  assert.equal(toPrune[0].filename, 'daily_2026-10-28.sqlite');
  assert.equal(toPrune[4].filename, 'daily_2026-10-24.sqlite');
  assert.ok(!toPrune.some((f) => f.filename === '2026-10-01_1000.sqlite'));
  assert.ok(!toPrune.some((f) => f.filename === 'manual_2026-10-02_1100.sqlite'));
});

test('shouldRunDailyBackup respects scheduled hour, catchup mode, and skips duplicates for today', () => {
  const earlyMorning = new Date(2026, 10, 27, 2, 15, 0);
  const afterSchedule = new Date(2026, 10, 27, 3, 5, 0);

  assert.equal(shouldRunDailyBackup([], earlyMorning, 3, false), false);
  assert.equal(shouldRunDailyBackup([], earlyMorning, 3, true), true);
  assert.equal(shouldRunDailyBackup([], afterSchedule, 3, false), true);
  assert.equal(
    shouldRunDailyBackup(['daily_2026-11-27.sqlite'], afterSchedule, 3, true),
    false
  );
});

test('filename formatters and parseAllowedOrigins sanitize inputs properly', () => {
  const sample = new Date(2026, 10, 27, 8, 5, 0);
  assert.equal(formatDailyBackupFilename(sample), 'daily_2026-11-27.sqlite');
  assert.equal(formatManualBackupFilename(sample), 'manual_2026-11-27_0805.sqlite');
  assert.equal(formatDownloadBackupFilename(sample), 'bph-backup-2026-11-27_0805.sqlite');

  assert.deepEqual(
    parseAllowedOrigins('https://hub.minhaconsultoria.com.br/, *, https://portal.minhaconsultoria.com.br '),
    ['https://hub.minhaconsultoria.com.br', 'https://portal.minhaconsultoria.com.br']
  );
  assert.deepEqual(parseAllowedOrigins(undefined), []);
});
