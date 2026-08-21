import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import {
  getSupplier,
  getSupplierByName,
  insertSupplier,
  insertSupplierPayment,
  replaceSupplier,
} from './suppliers.repository.js';
import { writeAuditLog } from '../audit/audit.service.js';

function validateSupplier(input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const enabled = input?.enabled !== false;
  if (!name) throw new HttpError(422, 'Supplier name is required');
  if (name.length > 80) throw new HttpError(422, 'Supplier name must not exceed 80 characters');
  return { name, enabled };
}

export function addSupplier(input) {
  const supplier = validateSupplier(input);
  if (getSupplierByName(supplier.name)) throw new HttpError(409, 'Supplier name already exists');
  return insertSupplier(`supplier-${randomUUID()}`, supplier.name, supplier.enabled);
}

export function updateSupplier(id, input) {
  if (!getSupplier(id)) throw new HttpError(404, 'Supplier not found');
  const supplier = validateSupplier(input);
  const duplicate = getSupplierByName(supplier.name);
  if (duplicate && duplicate.id !== id) throw new HttpError(409, 'Supplier name already exists');
  return replaceSupplier(id, supplier.name, supplier.enabled);
}

export function addSupplierPayment(supplierId, input, createdBy, source = 'dashboard') {
  const supplier = getSupplier(supplierId);
  if (!supplier) throw new HttpError(404, 'Supplier not found');
  if (!supplier.enabled) throw new HttpError(409, 'Supplier is disabled');
  const amount = Number(input?.amount);
  const note = typeof input?.note === 'string' ? input.note.trim().slice(0, 300) : '';
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(422, 'Amount must be greater than zero');
  const payment = insertSupplierPayment({
    id: `supplier-payment-${randomUUID()}`,
    supplierId: supplier.id,
    supplierName: supplier.name,
    amount,
    note,
    paidAt: new Date().toISOString(),
    createdBy,
    source,
  });
  writeAuditLog({
    action: 'supplier_payment',
    entity: 'supplier_payment',
    entityId: payment.id,
    source,
    actorId: createdBy,
    executionMode: source === 'whatsapp' ? 'auto' : 'manual',
    metadata: { supplierId, amount },
  });
  return payment;
}
