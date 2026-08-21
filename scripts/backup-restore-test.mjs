import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const testRoot = await mkdtemp(resolve('temp/backup-restore-'));
const testDatabase = join(testRoot, 'test.sqlite');
await copyFile(resolve('server/data/apple-care.sqlite'), testDatabase);
const testEnv = { ...process.env, DATABASE_PATH: testDatabase };
const failures = [];
const assert = (condition, label) => {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
};

function run(code) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: process.cwd(),
    env: testEnv,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'Isolated restore phase failed');
  return result.stdout.trim().split(/\r?\n/).at(-1);
}

try {
  const prepared = JSON.parse(run(`
    import { database, closeDatabase } from './server/db/connection.js';
    import { runDatabaseBackup } from './server/services/database-backup.service.js';
    import { inspectDatabaseBackup, prepareDatabaseRestore } from './server/services/database-restore.service.js';
    database.prepare("INSERT INTO settings (key, value) VALUES ('restore.test', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify('A'));
    await runDatabaseBackup('restore integration test');
    database.prepare("UPDATE settings SET value = ? WHERE key = 'restore.test'").run(JSON.stringify('B'));
    const request = await prepareDatabaseRestore({ fileName: 'apple-care.sqlite', confirmation: 'RESTORE' });
    const inspected = inspectDatabaseBackup();
    closeDatabase();
    console.log(JSON.stringify({ request, inspected }));
  `));
  assert(prepared.inspected.integrity === 'ok' && prepared.inspected.size > 0, 'backup is listed with date, size and valid integrity');
  assert(prepared.request.restartRequired === true, 'restore request requires controlled restart');

  const restored = JSON.parse(run(`
    import { applyPendingDatabaseRestore, databaseRestorePaths } from './server/services/database-restore.service.js';
    import { existsSync } from 'node:fs';
    const result = applyPendingDatabaseRestore();
    const { database, closeDatabase } = await import('./server/db/connection.js');
    const value = JSON.parse(database.prepare("SELECT value FROM settings WHERE key = 'restore.test'").get().value);
    const integrity = String(Object.values(database.prepare('PRAGMA integrity_check').get())[0]).toLowerCase();
    closeDatabase();
    console.log(JSON.stringify({ result, value, integrity, requestExists: existsSync(databaseRestorePaths.requestPath), preRestoreExists: existsSync(databaseRestorePaths.preRestorePath) }));
  `));
  assert(restored.result.applied && restored.value === 'A', 'restart restore replaces state B with backed-up state A');
  assert(restored.integrity === 'ok', 'restored database passes integrity check');
  assert(!restored.requestExists && !restored.preRestoreExists, 'restore request and temporary pre-restore file are cleaned');
} finally {
  await rm(testRoot, { recursive: true, force: true });
}

if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure}`));
  process.exit(1);
}
console.log('BACKUP RESTORE TESTS PASSED');
