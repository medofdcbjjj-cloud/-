import { database } from '../../db/connection.js';

const columns = 'id, phone, label, enabled';
const listStatement = database.prepare(`SELECT ${columns} FROM whatsapp_authorized_numbers ORDER BY created_at, id`);
const getStatement = database.prepare(`SELECT ${columns} FROM whatsapp_authorized_numbers WHERE id = ?`);
const findPhoneStatement = database.prepare(`SELECT ${columns} FROM whatsapp_authorized_numbers WHERE phone = ? AND enabled = 1`);
const insertStatement = database.prepare('INSERT INTO whatsapp_authorized_numbers (phone, label, enabled) VALUES (?, ?, ?)');
const updateStatement = database.prepare(`
  UPDATE whatsapp_authorized_numbers SET phone = ?, label = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
`);
const deleteStatement = database.prepare('DELETE FROM whatsapp_authorized_numbers WHERE id = ?');

export function normalizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) digits = `20${digits.slice(1)}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : '';
}

export function listAuthorizedNumbers() {
  return listStatement.all().map((item) => ({ ...item, enabled: Boolean(item.enabled) }));
}

export function getAuthorizedNumber(id) {
  const item = getStatement.get(id);
  return item ? { ...item, enabled: Boolean(item.enabled) } : null;
}

export function findEnabledAuthorizedNumber(phone) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const exact = findPhoneStatement.get(normalized);
  if (exact) return exact;
  const legacyEgyptian = normalized.startsWith('+20') ? `+0${normalized.slice(3)}` : '';
  return legacyEgyptian ? findPhoneStatement.get(legacyEgyptian) || null : null;
}

export function createAuthorizedNumber({ phone, label, enabled }) {
  const result = insertStatement.run(phone, label, enabled ? 1 : 0);
  return getAuthorizedNumber(result.lastInsertRowid);
}

export function updateAuthorizedNumber(id, { phone, label, enabled }) {
  const result = updateStatement.run(phone, label, enabled ? 1 : 0, id);
  return result.changes ? getAuthorizedNumber(id) : null;
}

export function deleteAuthorizedNumber(id) {
  return deleteStatement.run(id).changes > 0;
}
