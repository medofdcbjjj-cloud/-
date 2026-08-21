import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import { runDatabaseBackup } from '../../services/database-backup.service.js';
import { inspectDatabaseBackup, prepareDatabaseRestore } from '../../services/database-restore.service.js';
import { writeAuditLog } from '../audit/audit.service.js';

export const backupsRouter = Router();

backupsRouter.get('/', (_request, response) => {
  const item = inspectDatabaseBackup();
  response.json(item ? [item] : []);
});

backupsRouter.post('/', async (request, response) => {
  const result = await runDatabaseBackup('dashboard');
  response.status(201).json({ ...inspectDatabaseBackup(), pages: result.pages });
});

backupsRouter.post('/restore', async (request, response) => {
  try {
    const result = await prepareDatabaseRestore(request.body || {});
    writeAuditLog({ action: 'restore_requested', entity: 'database_backup', entityId: result.fileName, source: 'dashboard', actorId: request.auth.user.id, executionMode: 'confirmed' });
    response.status(202).json(result);
    setTimeout(() => process.kill(process.pid, 'SIGTERM'), 500).unref();
  } catch (error) {
    throw new HttpError(422, error.message || 'Restore request failed');
  }
});
