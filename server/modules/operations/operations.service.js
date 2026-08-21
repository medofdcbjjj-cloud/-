import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import { createOperationTransaction } from './operations.repository.js';
import { writeAuditLog } from '../audit/audit.service.js';

function parsePositiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : null;
}

function parseNonNegativeNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function addOperation(input, createdBy, source = 'dashboard', { executionMode = source === 'whatsapp' ? 'confirmed' : 'manual' } = {}) {
  const operation = {
    productId: typeof input?.productId === 'string' ? input.productId.trim() : '',
    type: input?.type,
    qty: parsePositiveInteger(input?.qty),
    price: parseNonNegativeNumber(input?.price),
  };
  const details = {};

  if (!operation.productId) details.productId = 'Product is required';
  if (!['sale', 'return'].includes(operation.type)) details.type = 'Type must be sale or return';
  if (operation.qty === null) details.qty = 'Quantity must be a positive integer';
  if (operation.price === null) details.price = 'Price must be zero or greater';
  if (Object.keys(details).length) throw new HttpError(422, 'Validation failed', details);

  const result = createOperationTransaction({
    id: `op-${randomUUID()}`,
    ...operation,
    time: new Date().toISOString(),
    createdBy,
    source,
  });
  if (result.status === 'product-not-found') throw new HttpError(404, 'Product not found');
  if (result.status === 'insufficient-stock') {
    throw new HttpError(409, 'Insufficient stock', { available: result.available });
  }
  writeAuditLog({
    action: operation.type,
    entity: 'operation',
    entityId: result.operation.id,
    source,
    status: 'success',
    executionMode,
    actorId: createdBy,
    metadata: { productId: operation.productId, quantity: operation.qty, unitPrice: operation.price },
  });
  return result;
}
