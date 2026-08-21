import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import { logger } from '../../lib/logger.js';
import {
  archiveProduct,
  categoryExists,
  createProduct,
  getArchivedProductIdByCode,
  getProductById,
  getProductIdByCode,
  hardDeleteArchivedProduct,
  listArchivedProducts,
  listExpiredArchivedRows,
  permanentlyDeleteProduct,
  productHasReferences,
  replaceProduct,
  restoreProduct,
} from './products.repository.js';
import { writeAuditLog } from '../audit/audit.service.js';

const RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const UTC_SUFFIX = 'T00:00:00.000Z';

function toIso(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function daysRemainingIso(now, purgeAfter) {
  const targetMs = purgeAfter ? new Date(purgeAfter).getTime() : 0;
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  if (!targetMs || Number.isNaN(targetMs)) return null;
  return Math.max(0, Math.ceil((targetMs - nowMs) / MS_PER_DAY));
}

function parseNonNegativeNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function parseNonNegativeInteger(value) {
  const number = parseNonNegativeNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

export function validateProduct(input) {
  const product = {
    code: typeof input?.code === 'string' ? input.code.trim() : '',
    name: typeof input?.name === 'string' ? input.name.trim() : '',
    category: typeof input?.category === 'string' ? input.category.trim() : '',
    buyPrice: 0,
    sellPrice: parseNonNegativeNumber(input?.sellPrice),
    qty: parseNonNegativeInteger(input?.qty),
    minQty: parseNonNegativeInteger(input?.minQty),
  };
  const details = {};

  if (!product.code) details.code = 'Product code is required';
  if (!product.name) details.name = 'Product name is required';
  if (!product.category) details.category = 'Category is required';
  else if (!categoryExists(product.category)) details.category = 'Category does not exist';
  if (product.sellPrice === null) details.sellPrice = 'Sell price must be zero or greater';
  if (product.qty === null) details.qty = 'Quantity must be a non-negative integer';
  if (product.minQty === null) details.minQty = 'Minimum quantity must be a non-negative integer';

  if (Object.keys(details).length) throw new HttpError(422, 'Validation failed', details);
  return product;
}

export function addProduct(input, { actorId = null, source = 'system' } = {}) {
  const product = validateProduct(input);
  const archivedId = getArchivedProductIdByCode(product.code);
  if (archivedId) {
    throw new HttpError(409, 'يوجد منتج مؤرشف بنفس الباركود — هل تريد استعادته؟', { archivedId });
  }
  if (getProductIdByCode(product.code)) throw new HttpError(409, 'Product code already exists');
  const created = createProduct(`p-${randomUUID()}`, product);
  if (source !== 'system') writeAuditLog({ action: 'product_add', entity: 'product', entityId: created.id, source, actorId, metadata: { code: created.code } });
  return created;
}

export function updateProduct(id, input, { actorId = null, source = 'system' } = {}) {
  if (!getProductById(id)) throw new HttpError(404, 'Product not found');
  const product = validateProduct(input);
  const archivedId = getArchivedProductIdByCode(product.code);
  if (archivedId && archivedId !== id) {
    throw new HttpError(409, 'يوجد منتج مؤرشف بنفس الباركود — هل تريد استعادته؟', { archivedId });
  }
  const duplicateId = getProductIdByCode(product.code);
  if (duplicateId && duplicateId !== id) throw new HttpError(409, 'Product code already exists');
  const updated = replaceProduct(id, product);
  if (source !== 'system') writeAuditLog({ action: 'product_edit', entity: 'product', entityId: id, source, actorId, metadata: { code: updated.code } });
  return updated;
}

export function deleteProduct(id, { actorId = null, source = 'system' } = {}) {
  if (!getProductById(id)) throw new HttpError(404, 'Product not found');
  const archivedAt = new Date();
  const purgeAfter = new Date(archivedAt.getTime() + RETENTION_DAYS * MS_PER_DAY);
  if (!archiveProduct(id, toIso(archivedAt), toIso(purgeAfter))) {
    throw new HttpError(404, 'Product not found');
  }
  logger.info(`Product archived (...${String(id).slice(-6)})`);
  if (source !== 'system') writeAuditLog({ action: 'product_archive', entity: 'product', entityId: id, source, actorId });
  return { archived: true, archivedAt: toIso(archivedAt), purgeAfter: toIso(purgeAfter) };
}

export function retrieveProduct(id, { actorId = null, source = 'system' } = {}) {
  if (!restoreProduct(id)) throw new HttpError(404, 'Archived product not found');
  logger.info(`Product restored (...${String(id).slice(-6)})`);
  if (source !== 'system') writeAuditLog({ action: 'product_restore', entity: 'product', entityId: id, source, actorId });
  return getProductById(id);
}

export function listArchivedProductsWithMeta(now = new Date()) {
  const rows = listArchivedProducts();
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    sellPrice: row.sellPrice,
    qty: row.qty,
    archivedAt: row.archivedAt || null,
    purgeAfter: row.purgeAfter || null,
    daysRemaining: daysRemainingIso(now, row.purgeAfter),
  }));
}

export function runArchivePurge(now = new Date()) {
  const due = listExpiredArchivedRows(toIso(now));
  const report = { attempted: due.length, hardDeleted: 0, preserved: 0, skipped: 0, errors: 0 };
  for (const record of due) {
    try {
      const hasHistory = productHasReferences(record.id);
      if (hasHistory) {
        if (!permanentlyDeleteProduct(record.id)) { report.skipped += 1; continue; }
        logger.info(`Purge kept archived product ...${String(record.id).slice(-6)} (history references preserved)`);
        report.preserved += 1;
      } else {
        if (!hardDeleteArchivedProduct(record.id)) { report.skipped += 1; continue; }
        logger.info(`Purge hard deleted product ...${String(record.id).slice(-6)} (no history)`);
        report.hardDeleted += 1;
      }
    } catch (error) {
      report.errors += 1;
      logger.error(`Purge failed for product ...${String(record.id).slice(-6)}`, error);
    }
  }
  return report;
}

export { RETENTION_DAYS, MS_PER_DAY, UTC_SUFFIX };
