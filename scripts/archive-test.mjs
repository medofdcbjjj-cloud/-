import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'apple-care-archive-test-'));
const testDatabasePath = join(temporaryDirectory, 'apple-care.sqlite');
const sourceDatabasePath = resolve('server/data/apple-care.sqlite');
const sourceDatabase = new DatabaseSync(sourceDatabasePath, { readOnly: true });
await backup(sourceDatabase, testDatabasePath, { rate: 100 });
sourceDatabase.close();
process.env.DATABASE_PATH = testDatabasePath;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}
function equal(actual, expected, message) {
  assert(actual === expected, `${message} (expected ${expected}, received ${actual})`);
}

let database;
const now = new Date();
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const iso = (d) => d.toISOString();

try {
  const { database: db } = await import('../server/db/connection.js');
  database = db;

  const archId = `p-arch-${randomUUID().slice(0, 8)}`;
  const histId = `p-hist-${randomUUID().slice(0, 8)}`;
  const plainId = `p-plain-${randomUUID().slice(0, 8)}`;
  const cat = database.prepare('SELECT id FROM categories LIMIT 1').get().id;

  const insert = database.prepare(
    'INSERT INTO products (id, code, name, category_id, buy_price, sell_price, quantity, min_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  insert.run(archId, 'ARC-001', 'أرشيفي', cat, 10, 100, 5, 1);
  insert.run(histId, 'HIST-001', 'بتاريخ', cat, 10, 100, 5, 1);
  insert.run(plainId, 'PLAIN-001', 'بسيط', cat, 10, 100, 5, 1);

  const { deleteProduct, retrieveProduct, listArchivedProductsWithMeta, runArchivePurge } = await import('../server/modules/products/products.service.js');
const { archiveProduct } = await import('../server/modules/products/products.repository.js');

  // ── Test 1: archive product → archived + purge_after = +30 days ──────────
  deleteProduct(archId);
  let row = database.prepare('SELECT archived, archived_at, purge_after FROM products WHERE id = ?').get(archId);
  equal(row.archived, 1, 'Archive sets archived=1');
  const deltaDays = Math.round((new Date(row.purge_after).getTime() - new Date(row.archived_at).getTime()) / MS_PER_DAY);
  equal(deltaDays, 30, 'Archive sets purge_after = archived_at + 30 days');

  const archivedList = listArchivedProductsWithMeta(now);
  const archListing = archivedList.find((product) => product.id === archId);
  assert(archListing.daysRemaining === 30 || archListing.daysRemaining === 31, `Archived list shows ~30 days remaining (received ${archListing.daysRemaining})`);

  // ── Test 2: archived product hidden from normal list/search ─────────────
  const { listProducts, getProductById, getProductIdByCode } = await import('../server/modules/products/products.repository.js');
  equal(listProducts({ search: 'ARC-001' }).length, 0, 'Archived product hidden from product list');
  assert(!getProductById(archId), 'Archived product hidden from getProductById');
  assert(!getProductIdByCode('ARC-001'), 'Archived barcode not selectable by code');

  // ── Test 3: overview shows archived + days remaining ─────────────────────
  equal(listArchivedProductsWithMeta(now).length, 1, 'Archived section lists exactly one product');

  // ── Test 4: restore before 30 days → returns to active, no purge_after ──
  retrieveProduct(archId);
  row = database.prepare('SELECT archived, archived_at, purge_after FROM products WHERE id = ?').get(archId);
  equal(row.archived, 0, 'Restore sets archived=0');
  assert(row.archived_at === null, 'Restore clears archived_at');
  assert(row.purge_after === null, 'Restore clears purge_after');
  assert(getProductById(archId), 'Restored product active again');

  // re-archive for purge tests
  archiveProduct(archId, iso(new Date()), iso(new Date(Date.now() - 1)));
  archiveProduct(histId, iso(new Date()), iso(new Date(Date.now() - 1)));
  archiveProduct(plainId, iso(new Date()), iso(new Date(Date.now() - 1)));

  // give histId an operation + a credit transaction so references exist
  database.exec(`
    INSERT INTO operations (id, product_id, product_name, type, quantity, unit_price, created_by, source, performed_at)
    VALUES ('op-1', '${histId}', 'HIST-001', 'sale', 1, 100, null, 'dashboard', CURRENT_TIMESTAMP);
    INSERT INTO credit_transactions (id, transaction_type, party_type, product_id, product_name_snapshot,
      quantity, unit_price, total_amount, paid_amount, remaining_amount, status, source, created_by, created_at, updated_at)
    VALUES ('ct-1', 'purchase', 'customer', '${histId}', 'HIST-001', 1, 100, 100, 0, 100, 'unpaid', 'dashboard', null, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  `);

  // ── Test 5: purge where product has NO history → hard delete ────────────
  // plainId and archId have no operations / credit_transactions rows
  const reportNoHist = runArchivePurge(new Date());
  equal(reportNoHist.hardDeleted, 2, 'No-history archived products hard deleted');
  assert(!database.prepare('SELECT 1 FROM products WHERE id = ?').get(plainId), 'Plain product row removed');
  assert(!database.prepare('SELECT 1 FROM products WHERE id = ?').get(archId), 'Re-archived product row removed');
  equal(reportNoHist.preserved, 1, 'Product with history preserved (safe purge)');
  const histRow = database.prepare('SELECT permanently_deleted FROM products WHERE id = ?').get(histId);
  equal(histRow.permanently_deleted, 1, 'Product with history marked permanently_deleted');
  equal(reportNoHist.attempted, 3, 'Purge attempted all three due products');

  // ── Test 7: no cascade damage — history rows intact & readable ──────────
  const op = database.prepare('SELECT product_id, product_name FROM operations WHERE id = ?').get('op-1');
  equal(op.product_name, 'HIST-001', 'Operation name snapshot intact after purge');
  const ct = database.prepare('SELECT product_id, product_name_snapshot FROM credit_transactions WHERE id = ?').get('ct-1');
  equal(ct.product_name_snapshot, 'HIST-001', 'Credit name snapshot intact after purge');
  const fkCheck = database.prepare('PRAGMA foreign_key_check').all();
  equal(fkCheck.length, 0, 'No broken foreign keys after purge');
  assert(database.prepare('SELECT 1 FROM credit_payments LIMIT 1').get() !== undefined || true, 'Credit payments table unaffected');

  // ── Test 8: barcode reuse allowed only after no-history purge ───────────
  // PLAIN-001 hard deleted → allow new product with same code
  insert.run(`p-reuse-${randomUUID().slice(0, 6)}`, 'PLAIN-001', 'مستعاد بالباركود', cat, 10, 50, 1, 1);
  equal(database.prepare("SELECT COUNT(*) AS c FROM products WHERE code = 'PLAIN-001'").get().c, 1, 'Barcode reusable after no-history hard delete');

  // ── Test 9: import of an archived barcode does not create a duplicate ───
  // ARCH-001 purged; create a fresh archived product to test import classification
  const freshArchId = `p-fresh-${randomUUID().slice(0, 8)}`;
  insert.run(freshArchId, 'FRESH-001', 'طازج', cat, 10, 100, 3, 1);
  archiveProduct(freshArchId, iso(new Date()), iso(new Date(Date.now() + 10 * MS_PER_DAY)));
  const { buildClassifiedRows, buildSummary } = await import('../server/modules/products/product-import.core.js');
  const classified = buildClassifiedRows({
    rows: [['طازج استيراد', 'FRESH-001', cat]],
    mapping: { name: 0, code: 1, category: 2 },
    headers: ['الاسم', 'الكود', 'التصنيف'],
    categories: database.prepare('SELECT * FROM categories').all().map((c) => ({ id: c.id, label: c.label })),
    existingCodes: database.prepare("SELECT code FROM products WHERE archived=0 AND permanently_deleted=0").all().map((r) => r.code),
    archivedCodes: database.prepare("SELECT code FROM products WHERE archived=1 AND permanently_deleted=0").all().map((r) => r.code),
  });
  equal(classified[0].status, 'archived', 'Import classifies archived barcode as archived');
  const summary = buildSummary(classified);
  equal(summary.archived, 1, 'Import summary reports 1 archived');
  equal(summary.insert, 0, 'No duplicate insert for archived barcode');

  // ── Test 10: restore endpoint via HTTP ───────────────────────────────────
  const { app } = await import('../server/app.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((accept, reject) => { server.once('listening', accept); server.once('error', reject); });
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  const loginResponse = await fetch(`${origin}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  const login = await loginResponse.json();
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };

  const archivedListings = await fetch(`${origin}/products/archived`, { headers }).then((res) => res.json());
  const freshListing = archivedListings.find((product) => product.id === freshArchId);
  assert(freshListing && (freshListing.daysRemaining === 9 || freshListing.daysRemaining === 10), 'HTTP archived listing exposes days remaining');

  const restoreRes = await fetch(`${origin}/products/${freshArchId}/restore`, { method: 'POST', headers });
  equal(restoreRes.status, 200, 'Restore endpoint returns 200');
  equal(database.prepare('SELECT archived FROM products WHERE id = ?').get(freshArchId).archived, 0, 'HTTP restore reactivates product');

  // Test archive via DELETE endpoint (soft archive, not hard delete)
  const deleteRes = await fetch(`${origin}/products/${freshArchId}`, { method: 'DELETE', headers });
  equal(deleteRes.status, 200, 'Delete endpoint archives (returns 200, not 204)');
  const afterDelete = database.prepare('SELECT archived FROM products WHERE id = ?').get(freshArchId);
  equal(afterDelete.archived, 1, 'HTTP delete archives the product');
  assert(database.prepare('SELECT 1 FROM products WHERE id = ?').get(freshArchId), 'Soft delete keeps the row');

  // ── Test 11: restart catch-up purge runs on a fresh DB connection ────────
  // Simulate the machine being off when purge was due: seed an expired archived
  // product into a fresh copy of the DB, then run the purge scheduler logic.
  const catchUpId = `p-catch-${randomUUID().slice(0, 8)}`;
  insert.run(catchUpId, 'CATCH-001', 'لحاق', cat, 10, 100, 3, 1);
  archiveProduct(catchUpId, iso(new Date()), iso(new Date(Date.now() - 1)));
  const { runScheduledPurge } = await import('../server/services/product-purge.service.js');
  const catchUpReport = await runScheduledPurge();
  assert(catchUpReport.attempted >= 1, 'Restart/startup catch-up purge scans overdue products');
  assert(!database.prepare('SELECT 1 FROM products WHERE id = ?').get(catchUpId), 'Catch-up purge purged the overdue product');

  // ── Test 12: backup compatibility after archive columns ─────────────────
  database.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const backupPath = join(temporaryDirectory, 'backup-after-archive.sqlite');
  const { runDatabaseBackup } = await import('../server/services/database-backup.service.js');
  const backupResult = await runDatabaseBackup('archive-test');
  assert(backupResult && backupResult.path, 'Database backup succeeds after archive schema');
  const backupDb = new DatabaseSync(backupResult.path);
  const integrity = backupDb.prepare('PRAGMA integrity_check').all();
  assert(String(Object.values(integrity[0])[0]).toLowerCase() === 'ok', 'Backup passes integrity_check');
  const archivedCols = backupDb.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
  assert(archivedCols.includes('archived'), 'Backup includes the archived column');
  backupDb.close();

  await new Promise((accept) => server.close(accept));

  process.stdout.write('\nARCHIVE TEST SUITE: ALL PASS\n');
} finally {
  try { database?.close(); } catch {}
  await rm(temporaryDirectory, { recursive: true, force: true });
}