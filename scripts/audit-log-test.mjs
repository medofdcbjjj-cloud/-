import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addOperation } from '../server/modules/operations/operations.service.js';
import { addProduct, deleteProduct, retrieveProduct } from '../server/modules/products/products.service.js';
import { listAuditLogs, writeAuditLog } from '../server/modules/audit/audit.service.js';

const stamp = Date.now();
const actorId = database.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get()?.id;
const failures = [];
const auditEntityIds = [];
let operationId = null;
let product = null;

function assert(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
}

try {
  assert(Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_logs'").get()), 'audit migration created append-only log table');
  product = addProduct({
    code: `AUDIT-${stamp}`,
    name: `Audit Test ${stamp}`,
    category: listCategories()[0].id,
    sellPrice: 75,
    qty: 4,
    minQty: 1,
  }, { actorId, source: 'dashboard' });
  auditEntityIds.push(product.id);

  const operation = addOperation({ productId: product.id, type: 'sale', qty: 1, price: 75 }, actorId, 'whatsapp', { executionMode: 'auto' });
  operationId = operation.operation.id;
  auditEntityIds.push(operationId);
  deleteProduct(product.id, { actorId, source: 'dashboard' });
  retrieveProduct(product.id, { actorId, source: 'dashboard' });
  writeAuditLog({ action: 'update', entity: 'application', entityId: `update-${stamp}`, source: 'updater', status: 'failed', executionMode: 'automatic', metadata: { version: 'test' } });
  auditEntityIds.push(`update-${stamp}`);

  const logs = listAuditLogs({ limit: 1000 });
  const addEntry = logs.find((entry) => entry.action === 'product_add' && entry.entityId === product.id);
  const saleEntry = logs.find((entry) => entry.action === 'sale' && entry.entityId === operationId);
  const archiveEntry = logs.find((entry) => entry.action === 'product_archive' && entry.entityId === product.id);
  const restoreEntry = logs.find((entry) => entry.action === 'product_restore' && entry.entityId === product.id);
  const failedEntry = logs.find((entry) => entry.entityId === `update-${stamp}`);
  assert(Boolean(addEntry && addEntry.source === 'dashboard' && addEntry.status === 'success'), 'product add audit fields');
  assert(Boolean(saleEntry && saleEntry.source === 'whatsapp' && saleEntry.executionMode === 'auto'), 'WhatsApp auto sale audit mode');
  assert(Boolean(archiveEntry && restoreEntry), 'archive and restore are audited');
  assert(Boolean(failedEntry && failedEntry.status === 'failed'), 'failed action status is preserved');
  assert(!JSON.stringify(logs.filter((entry) => auditEntityIds.includes(entry.entityId))).toLowerCase().includes('token'), 'audit metadata contains no token field');
} finally {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (operationId) database.prepare('DELETE FROM operations WHERE id = ?').run(operationId);
    if (product) database.prepare('DELETE FROM products WHERE id = ?').run(product.id);
    for (const entityId of auditEntityIds) database.prepare('DELETE FROM audit_logs WHERE entity_id = ?').run(entityId);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  database.close();
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}
console.log('AUDIT LOG TESTS PASSED');
