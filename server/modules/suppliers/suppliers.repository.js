import { database } from '../../db/connection.js';

const supplierColumns = `
  s.id, s.name, s.enabled,
  COALESCE(SUM(p.amount), 0) AS totalPaid,
  s.created_at AS createdAt, s.updated_at AS updatedAt
`;

export function listSuppliers({ enabledOnly = false } = {}) {
  return database.prepare(`
    SELECT ${supplierColumns}
    FROM suppliers s
    LEFT JOIN supplier_payments p ON p.supplier_id = s.id
    ${enabledOnly ? 'WHERE s.enabled = 1' : ''}
    GROUP BY s.id
    ORDER BY s.rowid
  `).all();
}

export function getSupplier(id) {
  return database.prepare(`
    SELECT ${supplierColumns}
    FROM suppliers s LEFT JOIN supplier_payments p ON p.supplier_id = s.id
    WHERE s.id = ? GROUP BY s.id
  `).get(id) || null;
}

export function getSupplierByName(name) {
  return database.prepare('SELECT id, name, enabled FROM suppliers WHERE name = ? COLLATE NOCASE').get(name) || null;
}

export function insertSupplier(id, name, enabled) {
  database.prepare('INSERT INTO suppliers (id, name, enabled) VALUES (?, ?, ?)').run(id, name, enabled ? 1 : 0);
  return getSupplier(id);
}

export function replaceSupplier(id, name, enabled) {
  const result = database.prepare(`
    UPDATE suppliers SET name = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(name, enabled ? 1 : 0, id);
  return result.changes ? getSupplier(id) : null;
}

export function insertSupplierPayment({ id, supplierId, supplierName, amount, note, paidAt, createdBy, source }) {
  database.prepare(`
    INSERT INTO supplier_payments (id, supplier_id, supplier_name, amount, note, paid_at, created_by, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, supplierId, supplierName, amount, note, paidAt, createdBy, source);
  return database.prepare(`
    SELECT id, supplier_id AS supplierId, supplier_name AS supplierName, amount, note,
           paid_at AS paidAt, created_by AS createdBy, source
    FROM supplier_payments WHERE id = ?
  `).get(id);
}

export function listSupplierPayments({ supplierId = '', period = 'all', limit = 500 } = {}) {
  const periodConditions = {
    today: "date(p.paid_at, 'localtime') = date('now', 'localtime')",
    week: "date(p.paid_at, 'localtime') >= date('now', 'localtime', '-' || strftime('%w', 'now', 'localtime') || ' days')",
    month: "date(p.paid_at, 'localtime') >= date('now', 'localtime', 'start of month')",
    all: '1 = 1',
  };
  const condition = periodConditions[period] || periodConditions.all;
  const supplierCondition = supplierId ? 'AND p.supplier_id = ?' : '';
  const parameters = supplierId ? [supplierId, limit] : [limit];
  return database.prepare(`
    SELECT p.id, p.supplier_id AS supplierId, p.supplier_name AS supplierName,
           p.amount, p.note, p.paid_at AS paidAt, p.created_by AS createdBy, p.source
    FROM supplier_payments p
    WHERE ${condition} ${supplierCondition}
    ORDER BY p.paid_at DESC, p.id DESC
    LIMIT ?
  `).all(...parameters);
}

export function sumSupplierPayments(period = 'all') {
  const conditions = {
    today: "date(paid_at, 'localtime') = date('now', 'localtime')",
    week: "date(paid_at, 'localtime') >= date('now', 'localtime', '-' || strftime('%w', 'now', 'localtime') || ' days')",
    month: "date(paid_at, 'localtime') >= date('now', 'localtime', 'start of month')",
    all: '1 = 1',
  };
  return database.prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM supplier_payments WHERE ${conditions[period] || conditions.all}`).get().total;
}
