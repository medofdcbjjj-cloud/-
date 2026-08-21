import { backup, DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config } from '../config.js';

const dataDirectory = dirname(config.databasePath);
const backupDirectory = join(dataDirectory, 'backups');
const backupPath = join(backupDirectory, 'apple-care.sqlite');
const tempDirectory = join(dataDirectory, 'temp');
const requestPath = join(tempDirectory, 'restore-request.json');
const requestTemporaryPath = `${requestPath}.tmp`;
const preRestorePath = join(tempDirectory, 'pre-restore.sqlite');
const candidatePath = `${config.databasePath}.restore-candidate`;
const oldDatabasePath = `${config.databasePath}.restore-old`;

function validateSqlite(path) {
  const validation = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = String(Object.values(validation.prepare('PRAGMA integrity_check').get())[0]).toLowerCase();
    const foreignKeys = validation.prepare('PRAGMA foreign_key_check').all();
    if (integrity !== 'ok' || foreignKeys.length) throw new Error('Backup integrity validation failed');
    const migrationCount = validation.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get().count;
    return { integrity, migrationCount };
  } finally {
    validation.close();
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function inspectDatabaseBackup() {
  if (!existsSync(backupPath)) return null;
  const details = statSync(backupPath);
  const validation = validateSqlite(backupPath);
  return {
    fileName: 'apple-care.sqlite',
    createdAt: details.mtime.toISOString(),
    size: details.size,
    integrity: validation.integrity,
    migrationCount: validation.migrationCount,
  };
}

export async function prepareDatabaseRestore({ fileName, confirmation }) {
  if (fileName !== 'apple-care.sqlite') throw new Error('Unknown backup file');
  if (confirmation !== 'RESTORE') throw new Error('Explicit restore confirmation is required');
  const info = inspectDatabaseBackup();
  if (!info) throw new Error('Backup file was not found');
  const { database } = await import('../db/connection.js');
  const { mkdir, rm, rename } = await import('node:fs/promises');
  await mkdir(tempDirectory, { recursive: true });
  await rm(preRestorePath, { force: true });
  await backup(database, preRestorePath, { rate: 100 });
  validateSqlite(preRestorePath);
  const request = {
    fileName,
    backupPath: resolve(backupPath),
    backupHash: sha256(backupPath),
    requestedAt: new Date().toISOString(),
  };
  writeFileSync(requestTemporaryPath, JSON.stringify(request), 'utf8');
  await rename(requestTemporaryPath, requestPath);
  return { ...info, restartRequired: true };
}

export function applyPendingDatabaseRestore() {
  if (!existsSync(requestPath)) return { applied: false };
  if (!existsSync(config.databasePath) && existsSync(oldDatabasePath)) renameSync(oldDatabasePath, config.databasePath);
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  if (resolve(request.backupPath || '') !== resolve(backupPath)) throw new Error('Restore request points outside the backup directory');
  if (!existsSync(backupPath) || sha256(backupPath) !== request.backupHash) throw new Error('Backup changed after restore was requested');
  validateSqlite(backupPath);
  validateSqlite(preRestorePath);

  rmSync(candidatePath, { force: true });
  rmSync(oldDatabasePath, { force: true });
  copyFileSync(backupPath, candidatePath);
  validateSqlite(candidatePath);
  rmSync(`${config.databasePath}-wal`, { force: true });
  rmSync(`${config.databasePath}-shm`, { force: true });
  renameSync(config.databasePath, oldDatabasePath);
  try {
    renameSync(candidatePath, config.databasePath);
    validateSqlite(config.databasePath);
  } catch (error) {
    rmSync(config.databasePath, { force: true });
    renameSync(oldDatabasePath, config.databasePath);
    throw error;
  }
  rmSync(oldDatabasePath, { force: true });
  rmSync(preRestorePath, { force: true });
  rmSync(requestPath, { force: true });
  return { applied: true, requestedAt: request.requestedAt };
}

export const databaseRestorePaths = { backupPath, requestPath, preRestorePath };
