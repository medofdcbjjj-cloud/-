import { database } from '../../db/connection.js';

const transactionColumns = `
  c.id, c.transaction_type AS transactionType, c.party_type AS partyType,
  c.product_id AS productId, c.product_name_snapshot AS productName,
  c.quantity, c.unit_price AS unitPrice, c.total_amount AS totalAmount,
  c.paid_amount AS paidAmount, c.remaining_amount AS remainingAmount,
  c.status, c.source, c.created_at AS createdAt, c.updated_at AS updatedAt
`;

export function getCreditTransaction(id) {
  return database.prepare(`SELECT ${transactionColumns} FROM credit_transactions c WHERE c.id = ?`).get(id) || null;
}

export function getCreditTransactionByIdempotencyKey(key) {
  if (!key) return null;
  return database.prepare(`SELECT ${transactionColumns} FROM credit_transactions c WHERE c.idempotency_key = ?`).get(key) || null;
}

export function listCreditTransactions({ status = '', type = '', search = '', limit = 500 } = {}) {
  const conditions = [];
  const parameters = [];
  if (status) { conditions.push('c.status = ?'); parameters.push(status); }
  if (type) { conditions.push('c.transaction_type = ?'); parameters.push(type); }
  if (search.trim()) {
    conditions.push("(c.product_name_snapshot LIKE ? ESCAPE '\\' COLLATE NOCASE OR c.id LIKE ? ESCAPE '\\' COLLATE NOCASE)");
    const pattern = `%${search.trim().replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
    parameters.push(pattern, pattern);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return database.prepare(`
    SELECT ${transactionColumns}
    FROM credit_transactions c ${where}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ?
  `).all(...parameters, limit);
}

export function getCreditSummary() {
  return database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN transaction_type = 'sale' THEN remaining_amount ELSE 0 END), 0) AS receivable,
      COALESCE(SUM(CASE WHEN transaction_type = 'purchase' THEN remaining_amount ELSE 0 END), 0) AS payable
    FROM credit_transactions
  `).get();
}

export function listCreditPayments(transactionId) {
  return database.prepare(`
    SELECT id, credit_transaction_id AS transactionId, amount, source, paid_at AS paidAt
    FROM credit_payments WHERE credit_transaction_id = ?
    ORDER BY paid_at DESC, id DESC
  `).all(transactionId);
}

export function getCreditPaymentByIdempotencyKey(key) {
  if (!key) return null;
  return database.prepare(`
    SELECT id, credit_transaction_id AS transactionId, amount, source, paid_at AS paidAt
    FROM credit_payments WHERE idempotency_key = ?
  `).get(key) || null;
}

export function createCreditTransactionAtomic(transaction) {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (transaction.idempotencyKey) {
      const existing = getCreditTransactionByIdempotencyKey(transaction.idempotencyKey);
      if (existing) { database.exec('COMMIT'); return { transaction: existing, duplicate: true }; }
    }
    const product = database.prepare('SELECT id, name, quantity FROM products WHERE id = ? AND archived = 0 AND permanently_deleted = 0').get(transaction.productId);
    if (!product) { database.exec('ROLLBACK'); return { status: 'product-not-found' }; }
    if (transaction.transactionType === 'sale' && product.quantity < transaction.quantity) {
      database.exec('ROLLBACK');
      return { status: 'insufficient-stock', available: product.quantity };
    }
    const nextQuantity = transaction.transactionType === 'sale'
      ? product.quantity - transaction.quantity
      : product.quantity + transaction.quantity;
    database.prepare('UPDATE products SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nextQuantity, product.id);
    database.prepare(`
      INSERT INTO credit_transactions (
        id, transaction_type, party_type, product_id, product_name_snapshot,
        quantity, unit_price, total_amount, paid_amount, remaining_amount,
        status, source, idempotency_key, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'unpaid', ?, ?, ?, ?, ?)
    `).run(
      transaction.id, transaction.transactionType, transaction.partyType, product.id, product.name,
      transaction.quantity, transaction.unitPrice, transaction.totalAmount, transaction.totalAmount,
      transaction.source, transaction.idempotencyKey, transaction.createdBy, transaction.createdAt, transaction.createdAt,
    );
    const created = getCreditTransaction(transaction.id);
    database.exec('COMMIT');
    return { status: 'created', transaction: created, nextQuantity, duplicate: false };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function createCreditPaymentAtomic(payment) {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (payment.idempotencyKey) {
      const existingPayment = getCreditPaymentByIdempotencyKey(payment.idempotencyKey);
      if (existingPayment) {
        const transaction = getCreditTransaction(existingPayment.transactionId);
        database.exec('COMMIT');
        return { payment: existingPayment, transaction, duplicate: true };
      }
    }
    const transaction = getCreditTransaction(payment.transactionId);
    if (!transaction) { database.exec('ROLLBACK'); return { status: 'not-found' }; }
    if (transaction.status === 'paid') { database.exec('ROLLBACK'); return { status: 'already-paid' }; }
    if (payment.amount > transaction.remainingAmount) {
      database.exec('ROLLBACK');
      return { status: 'exceeds-remaining', remaining: transaction.remainingAmount };
    }
    const paidAmount = Math.round((transaction.paidAmount + payment.amount) * 100) / 100;
    const remainingAmount = Math.round((transaction.totalAmount - paidAmount) * 100) / 100;
    const status = remainingAmount === 0 ? 'paid' : 'partially_paid';
    database.prepare(`
      INSERT INTO credit_payments (id, credit_transaction_id, amount, source, idempotency_key, created_by, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(payment.id, payment.transactionId, payment.amount, payment.source, payment.idempotencyKey, payment.createdBy, payment.paidAt);
    database.prepare(`
      UPDATE credit_transactions
      SET paid_amount = ?, remaining_amount = ?, status = ?, updated_at = ? WHERE id = ?
    `).run(paidAmount, remainingAmount, status, payment.paidAt, payment.transactionId);
    const createdPayment = database.prepare(`
      SELECT id, credit_transaction_id AS transactionId, amount, source, paid_at AS paidAt
      FROM credit_payments WHERE id = ?
    `).get(payment.id);
    const updatedTransaction = getCreditTransaction(payment.transactionId);
    database.exec('COMMIT');
    return { status: 'created', payment: createdPayment, transaction: updatedTransaction, duplicate: false };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
