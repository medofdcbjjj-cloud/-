import { database } from '../../db/connection.js';
import { escapeLike } from '../../lib/sql.js';

const operationColumns = `
  o.id,
  o.product_id AS productId,
  o.product_name AS productName,
  o.type,
  o.quantity AS qty,
  o.unit_price AS price,
  o.performed_at AS time,
  o.source
`;
const selectOperationById = database.prepare(`
  SELECT ${operationColumns}
  FROM operations o
  WHERE o.id = ?
`);
const selectProductForOperation = database.prepare(`
  SELECT id, name, quantity
  FROM products
  WHERE id = ? AND archived = 0 AND permanently_deleted = 0
`);
const updateProductQuantity = database.prepare(`
  UPDATE products
  SET quantity = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const insertOperation = database.prepare(`
  INSERT INTO operations
    (id, product_id, product_name, type, quantity, unit_price, performed_at, created_by, source)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

export function listOperations({ limit = 100, type = '', search = '' } = {}) {
  const conditions = [];
  const parameters = [];

  if (type) {
    conditions.push('o.type = ?');
    parameters.push(type);
  }
  if (search.trim()) {
    conditions.push("o.product_name LIKE ? ESCAPE '\\' COLLATE NOCASE");
    parameters.push(`%${escapeLike(search.trim())}%`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return database.prepare(`
    SELECT ${operationColumns}
    FROM operations o
    ${where}
    ORDER BY o.performed_at DESC, o.id DESC
    LIMIT ?
  `).all(...parameters, limit);
}

export function getOperationById(id) {
  return selectOperationById.get(id) || null;
}

export function createOperationTransaction({ id, productId, type, qty, price, time, createdBy, source }) {
  database.exec('BEGIN IMMEDIATE;');
  try {
    const product = selectProductForOperation.get(productId);
    if (!product) {
      database.exec('ROLLBACK;');
      return { status: 'product-not-found' };
    }
    if (type === 'sale' && product.quantity < qty) {
      database.exec('ROLLBACK;');
      return { status: 'insufficient-stock', available: product.quantity };
    }

    const nextQuantity = type === 'sale' ? product.quantity - qty : product.quantity + qty;
    updateProductQuantity.run(nextQuantity, productId);
    insertOperation.run(id, productId, product.name, type, qty, price, time, createdBy, source);
    database.exec('COMMIT;');
    return { status: 'created', operation: getOperationById(id), nextQuantity };
  } catch (error) {
    database.exec('ROLLBACK;');
    throw error;
  }
}
