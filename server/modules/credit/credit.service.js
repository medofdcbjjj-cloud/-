import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import {
  createCreditPaymentAtomic,
  createCreditTransactionAtomic,
  getCreditTransaction,
} from './credit.repository.js';
import { writeAuditLog } from '../audit/audit.service.js';

const money = (value) => Math.round(Number(value) * 100) / 100;

function cleanIdempotencyKey(value) {
  if (value === undefined || value === null || value === '') return null;
  const key = String(value).trim();
  if (!key || key.length > 160) throw new HttpError(422, 'Invalid idempotency key');
  return key;
}

export function addCreditTransaction(input, createdBy, source = 'dashboard', { executionMode = source === 'whatsapp' ? 'confirmed' : 'manual' } = {}) {
  const transactionType = input?.transactionType;
  const partyType = transactionType === 'purchase' ? input?.partyType : null;
  const productId = typeof input?.productId === 'string' ? input.productId.trim() : '';
  const quantity = Number(input?.quantity);
  const unitPrice = money(input?.unitPrice);
  const details = {};
  if (!['sale', 'purchase'].includes(transactionType)) details.transactionType = 'Transaction type must be sale or purchase';
  if (transactionType === 'purchase' && !['customer', 'supplier'].includes(partyType)) details.partyType = 'Purchase party must be customer or supplier';
  if (!productId) details.productId = 'Product is required';
  if (!Number.isInteger(quantity) || quantity < 1) details.quantity = 'Quantity must be a positive integer';
  if (!Number.isFinite(unitPrice) || unitPrice < 0) details.unitPrice = 'Unit price must be zero or greater';
  if (Object.keys(details).length) throw new HttpError(422, 'Validation failed', details);
  const totalAmount = money(quantity * unitPrice);
  const result = createCreditTransactionAtomic({
    id: `credit-${randomUUID()}`,
    transactionType,
    partyType,
    productId,
    quantity,
    unitPrice,
    totalAmount,
    source,
    idempotencyKey: cleanIdempotencyKey(input?.idempotencyKey),
    createdBy,
    createdAt: new Date().toISOString(),
  });
  if (result.status === 'product-not-found') throw new HttpError(404, 'Product not found');
  if (result.status === 'insufficient-stock') throw new HttpError(409, 'Insufficient stock', { available: result.available });
  if (!result.duplicate) writeAuditLog({
    action: transactionType === 'sale' ? 'credit_sale' : 'credit_purchase',
    entity: 'credit_transaction',
    entityId: result.transaction.id,
    source,
    actorId: createdBy,
    executionMode,
    metadata: { productId, quantity, unitPrice, partyType },
  });
  return result;
}

export function addCreditPayment(transactionId, input, createdBy, source = 'dashboard', { executionMode = source === 'whatsapp' ? 'confirmed' : 'manual' } = {}) {
  if (!getCreditTransaction(transactionId)) throw new HttpError(404, 'Credit transaction not found');
  const amount = money(input?.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(422, 'Payment amount must be greater than zero');
  const result = createCreditPaymentAtomic({
    id: `credit-payment-${randomUUID()}`,
    transactionId,
    amount,
    source,
    idempotencyKey: cleanIdempotencyKey(input?.idempotencyKey),
    createdBy,
    paidAt: new Date().toISOString(),
  });
  if (result.status === 'not-found') throw new HttpError(404, 'Credit transaction not found');
  if (result.status === 'already-paid') throw new HttpError(409, 'Credit transaction is already paid');
  if (result.status === 'exceeds-remaining') throw new HttpError(409, 'Payment exceeds remaining amount', { remaining: result.remaining });
  if (!result.duplicate) writeAuditLog({
    action: 'credit_payment',
    entity: 'credit_payment',
    entityId: result.payment.id,
    source,
    actorId: createdBy,
    executionMode,
    metadata: { transactionId, amount },
  });
  return result;
}
