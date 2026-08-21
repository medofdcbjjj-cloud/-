import { backup, DatabaseSync } from 'node:sqlite';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { config } from '../config.js';
import { database } from '../db/connection.js';
import { logger } from '../lib/logger.js';
import { writeAuditLog } from '../modules/audit/audit.service.js';

const backupDirectory = join(dirname(config.databasePath), 'backups');
const backupPath = join(backupDirectory, 'apple-care.sqlite');
const STARTUP_DELAY_MS = 60 * 1000;
const FAILURE_RETRY_MS = 30 * 60 * 1000;
const DAILY_BACKUP_HOUR = 2;

let backupTimer = null;
let activeBackup = null;
let schedulerStopped = false;

function sameLocalDay(first, second) {
  return first.getFullYear() === second.getFullYear()
    && first.getMonth() === second.getMonth()
    && first.getDate() === second.getDate();
}

async function backupExistsForToday() {
  try {
    const details = await stat(backupPath);
    return sameLocalDay(details.mtime, new Date());
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function validateBackup(path) {
  const validationDatabase = new DatabaseSync(path);
  try {
    validationDatabase.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    const result = validationDatabase.prepare('PRAGMA integrity_check').all();
    if (result.length !== 1 || String(Object.values(result[0])[0]).toLowerCase() !== 'ok') {
      throw new Error('SQLite integrity_check did not return ok');
    }
    if (validationDatabase.prepare('PRAGMA foreign_key_check').all().length) {
      throw new Error('SQLite foreign_key_check reported invalid references');
    }
  } finally {
    validationDatabase.close();
  }
}

async function removeTemporarySidecars(path) {
  await Promise.all([
    rm(`${path}-shm`, { force: true }),
    rm(`${path}-wal`, { force: true }),
  ]);
}

export function runDatabaseBackup(reason = 'manual') {
  if (activeBackup) return activeBackup;

  activeBackup = (async () => {
    await mkdir(backupDirectory, { recursive: true });
    const temporaryPath = join(
      backupDirectory,
      `.apple-care.${process.pid}.${Date.now()}.tmp.sqlite`,
    );

    try {
      const pages = await backup(database, temporaryPath, { rate: 100 });
      validateBackup(temporaryPath);
      await removeTemporarySidecars(temporaryPath);
      await rename(temporaryPath, backupPath);
      logger.info(`Database backup succeeded (${reason}, ${pages} pages)`);
      writeAuditLog({ action: 'backup_create', entity: 'database_backup', entityId: 'apple-care.sqlite', source: reason === 'scheduled' ? 'scheduler' : 'system', executionMode: 'automatic', metadata: { reason, pages } });
      return { path: backupPath, pages };
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => {});
      await removeTemporarySidecars(temporaryPath).catch(() => {});
      logger.error(`Database backup failed (${reason}); previous backup was kept`, error);
      writeAuditLog({ action: 'backup_create', entity: 'database_backup', entityId: 'apple-care.sqlite', source: reason === 'scheduled' ? 'scheduler' : 'system', status: 'failed', executionMode: 'automatic', metadata: { reason } });
      throw error;
    }
  })().finally(() => {
    activeBackup = null;
  });

  return activeBackup;
}

function millisecondsUntilNextDailyBackup() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(DAILY_BACKUP_HOUR, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return Math.max(1000, next.getTime() - now.getTime());
}

function scheduleBackup(delay) {
  if (schedulerStopped) return;
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = setTimeout(async () => {
    backupTimer = null;
    try {
      await runDatabaseBackup('scheduled');
      scheduleBackup(millisecondsUntilNextDailyBackup());
    } catch {
      scheduleBackup(FAILURE_RETRY_MS);
    }
  }, delay);
  backupTimer.unref?.();
}

export async function startDatabaseBackupScheduler() {
  if (backupTimer || activeBackup) return;
  schedulerStopped = false;
  try {
    scheduleBackup(await backupExistsForToday()
      ? millisecondsUntilNextDailyBackup()
      : STARTUP_DELAY_MS);
  } catch (error) {
    logger.error('Could not inspect the daily database backup', error);
    scheduleBackup(FAILURE_RETRY_MS);
  }
}

export async function stopDatabaseBackupScheduler() {
  schedulerStopped = true;
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = null;
  await activeBackup?.catch(() => {});
}

export const databaseBackupPath = backupPath;
