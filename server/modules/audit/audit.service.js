import { database } from '../../db/connection.js';
import { logger } from '../../lib/logger.js';

const insertAudit = database.prepare(`
  INSERT INTO audit_logs (timestamp, action, entity, entity_id, source, status, execution_mode, actor_id, metadata)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const automatedTestProcess = /[\\/]scripts[\\/].*-test\.mjs$/i.test(process.argv[1] || '')
  && !/[\\/]audit-log-test\.mjs$/i.test(process.argv[1] || '');

export function writeAuditLog({
  action,
  entity,
  entityId = null,
  source = 'system',
  status = 'success',
  executionMode = 'manual',
  actorId = null,
  metadata = null,
}) {
  if (automatedTestProcess) return false;
  try {
    const safeMetadata = metadata && typeof metadata === 'object' ? JSON.stringify(metadata) : null;
    insertAudit.run(
      new Date().toISOString(),
      String(action).slice(0, 80),
      String(entity).slice(0, 80),
      entityId == null ? null : String(entityId).slice(0, 160),
      String(source).slice(0, 40),
      String(status).slice(0, 30),
      String(executionMode).slice(0, 30),
      actorId == null ? null : String(actorId).slice(0, 160),
      safeMetadata,
    );
    return true;
  } catch (error) {
    logger.error('Audit log write failed without interrupting the business operation', error);
    return false;
  }
}

export function listAuditLogs({ limit = 200, action = '', entity = '' } = {}) {
  const conditions = [];
  const params = [];
  if (action) { conditions.push('action = ?'); params.push(action); }
  if (entity) { conditions.push('entity = ?'); params.push(entity); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return database.prepare(`
    SELECT id, timestamp, action, entity, entity_id AS entityId, source, status,
           execution_mode AS executionMode, actor_id AS actorId, metadata
    FROM audit_logs ${where}
    ORDER BY timestamp DESC, id DESC LIMIT ?
  `).all(...params, Math.min(1000, Math.max(1, Number(limit) || 200))).map((row) => ({
    ...row,
    metadata: row.metadata ? JSON.parse(row.metadata) : null,
  }));
}
