import { database } from '../../db/connection.js';

const enqueueStatement = database.prepare(`
  INSERT INTO whatsapp_inbound_events (message_id, payload)
  VALUES (?, ?)
  ON CONFLICT(message_id) DO NOTHING
`);
const findStatement = database.prepare(`
  SELECT message_id AS messageId, status FROM whatsapp_inbound_events WHERE message_id = ?
`);
const pendingStatement = database.prepare(`
  SELECT message_id AS messageId, payload, attempts
  FROM whatsapp_inbound_events
  WHERE status = 'pending' AND attempts < 5
  ORDER BY received_at
  LIMIT ?
`);
const attemptStatement = database.prepare(`
  UPDATE whatsapp_inbound_events SET attempts = attempts + 1, last_error = NULL WHERE message_id = ?
`);
const processedStatement = database.prepare(`
  UPDATE whatsapp_inbound_events
  SET status = 'processed', payload = NULL, processed_at = CURRENT_TIMESTAMP, last_error = NULL
  WHERE message_id = ?
`);
const failureStatement = database.prepare(`
  UPDATE whatsapp_inbound_events
  SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
      last_error = ?
  WHERE message_id = ?
`);
const cleanupStatement = database.prepare(`
  DELETE FROM whatsapp_inbound_events
  WHERE status = 'processed' AND processed_at < datetime('now', '-7 days')
`);

export function enqueueCloudEvent(messageId, payload) {
  const result = enqueueStatement.run(messageId, JSON.stringify(payload));
  const current = findStatement.get(messageId);
  return { inserted: result.changes === 1, pending: current?.status === 'pending' };
}

export function listPendingCloudEvents(limit = 20) {
  return pendingStatement.all(limit).map((row) => ({
    ...row,
    payload: JSON.parse(row.payload),
  }));
}

export function markCloudEventAttempt(messageId) {
  attemptStatement.run(messageId);
}

export function markCloudEventProcessed(messageId) {
  processedStatement.run(messageId);
}

export function markCloudEventFailed(messageId, error) {
  failureStatement.run(String(error?.message || 'Cloud event processing failed').slice(0, 300), messageId);
}

export function cleanupCloudEvents() {
  cleanupStatement.run();
}
