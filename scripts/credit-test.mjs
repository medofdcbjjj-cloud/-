import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { backup, DatabaseSync } from 'node:sqlite';

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'apple-care-credit-test-'));
const testDatabasePath = join(temporaryDirectory, 'apple-care.sqlite');
const sourceDatabasePath = resolve('server/data/apple-care.sqlite');
const sourceDatabase = new DatabaseSync(sourceDatabasePath, { readOnly: true });
await backup(sourceDatabase, testDatabasePath, { rate: 100 });
sourceDatabase.close();
process.env.DATABASE_PATH = testDatabasePath;

let database;
let server;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

function equal(actual, expected, message) {
  assert(actual === expected, `${message} (expected ${expected}, received ${actual})`);
}

try {
  const [{ app }, connection, productService, categoryRepository, authorizationRepository, bot, backupService] = await Promise.all([
    import('../server/app.js'),
    import('../server/db/connection.js'),
    import('../server/modules/products/products.service.js'),
    import('../server/modules/categories/categories.repository.js'),
    import('../server/modules/whatsapp/authorized-numbers.repository.js'),
    import('../server/modules/whatsapp/whatsapp.bot.js'),
    import('../server/services/database-backup.service.js'),
  ]);
  database = connection.database;

  const testProduct = productService.addProduct({
    code: `CREDIT-TEST-${Date.now()}`,
    name: 'CREDIT AUTOMATED TEST PRODUCT',
    category: categoryRepository.listCategories()[0].id,
    sellPrice: 25,
    qty: 20,
    minQty: 2,
  });

  server = app.listen(0, '127.0.0.1');
  await new Promise((accept, reject) => {
    server.once('listening', accept);
    server.once('error', reject);
  });
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  const loginResponse = await fetch(`${origin}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  const login = await loginResponse.json();
  assert(loginResponse.ok && login.token, 'test database login succeeds');
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
  const request = async (path, options = {}, expectedStatus = null) => {
    const response = await fetch(`${origin}${path}`, { ...options, headers });
    const body = response.status === 204 ? null : await response.json();
    if (expectedStatus !== null) {
      equal(response.status, expectedStatus, `${path} returns HTTP ${expectedStatus}`);
      return body;
    }
    if (!response.ok) throw new Error(`${path}: ${body?.error || `HTTP ${response.status}`}`);
    return body;
  };
  const quantity = () => database.prepare('SELECT quantity FROM products WHERE id = ?').get(testProduct.id).quantity;

  const saleKey = `test-sale-${randomUUID()}`;
  const salePayload = { transactionType: 'sale', productId: testProduct.id, quantity: 3, unitPrice: 100, idempotencyKey: saleKey };
  const sale = await request('/credit', { method: 'POST', body: JSON.stringify(salePayload) });
  equal(quantity(), 17, 'credit sale deducts stock once');
  equal(sale.transaction.remainingAmount, 300, 'credit sale stores its manual unit price and total');
  const duplicateSale = await request('/credit', { method: 'POST', body: JSON.stringify(salePayload) });
  assert(duplicateSale.duplicate && duplicateSale.transaction.id === sale.transaction.id, 'duplicate sale confirmation returns the original transaction');
  equal(quantity(), 17, 'duplicate sale confirmation does not deduct stock again');

  const customerPurchase = await request('/credit', { method: 'POST', body: JSON.stringify({ transactionType: 'purchase', partyType: 'customer', productId: testProduct.id, quantity: 2, unitPrice: 40, idempotencyKey: `test-customer-${randomUUID()}` }) });
  equal(quantity(), 19, 'credit purchase from customer increases stock once');
  equal(customerPurchase.transaction.partyType, 'customer', 'customer purchase keeps party type');
  const supplierPurchase = await request('/credit', { method: 'POST', body: JSON.stringify({ transactionType: 'purchase', partyType: 'supplier', productId: testProduct.id, quantity: 4, unitPrice: 50, idempotencyKey: `test-supplier-${randomUUID()}` }) });
  equal(quantity(), 23, 'credit purchase from supplier increases stock once');
  equal(supplierPurchase.transaction.partyType, 'supplier', 'supplier purchase keeps party type');

  const stockBeforePayments = quantity();
  const paymentKey = `test-payment-${randomUUID()}`;
  const partial = await request(`/credit/${sale.transaction.id}/payments`, { method: 'POST', body: JSON.stringify({ amount: 100, idempotencyKey: paymentKey }) });
  equal(partial.transaction.status, 'partially_paid', 'partial payment changes status to partially paid');
  equal(partial.transaction.remainingAmount, 200, 'partial payment calculates remaining amount');
  equal(quantity(), stockBeforePayments, 'partial payment does not alter stock');
  const duplicatePayment = await request(`/credit/${sale.transaction.id}/payments`, { method: 'POST', body: JSON.stringify({ amount: 100, idempotencyKey: paymentKey }) });
  assert(duplicatePayment.duplicate, 'duplicate payment confirmation is idempotent');
  equal((await request(`/credit/${sale.transaction.id}/payments`)).length, 1, 'duplicate payment creates one payment history row');
  const full = await request(`/credit/${sale.transaction.id}/payments`, { method: 'POST', body: JSON.stringify({ amount: 200, idempotencyKey: `test-full-${randomUUID()}` }) });
  equal(full.transaction.status, 'paid', 'full payment changes status to paid');
  equal(full.transaction.remainingAmount, 0, 'full payment clears remaining amount');
  equal(quantity(), stockBeforePayments, 'full payment does not alter stock');
  await request(`/credit/${customerPurchase.transaction.id}/payments`, { method: 'POST', body: JSON.stringify({ amount: 1000, idempotencyKey: `test-overpay-${randomUUID()}` }) }, 409);
  equal(quantity(), stockBeforePayments, 'rejected overpayment does not alter stock');

  const summary = await request('/credit/summary');
  assert(summary.receivable >= 0 && summary.payable >= 280, 'credit summary separates receivable and payable totals');
  assert((await request('/credit?status=paid')).some((item) => item.id === sale.transaction.id), 'credit list filters paid transactions');
  assert((await request(`/credit/${sale.transaction.id}`)).payments.length === 2, 'credit details include independent payment history');

  const authorizedPhone = `+2010${String(Date.now()).slice(-8)}`;
  authorizationRepository.createAuthorizedNumber({ phone: authorizedPhone, label: 'Credit isolated test', enabled: true });
  const from = `${authorizedPhone.replace('+', '')}@c.us`;
  let sequence = 0;
  const send = async (body, extras = {}) => {
    const replies = [];
    const handled = await bot.processBotMessage({
      id: extras.id || `credit-bot-test-${++sequence}`,
      from,
      senderPhone: authorizedPhone,
      body,
      barcode: extras.barcode || null,
      reply: async (text) => replies.push(text),
    });
    return { handled, replies };
  };

  const beforeCancel = quantity();
  assert((await send('آجل')).replies[0].includes('بيع آجل'), 'WhatsApp exposes one nested credit menu');
  await send('1');
  await send(testProduct.code);
  await send('2');
  await send('12');
  const beforeCancelRows = database.prepare('SELECT COUNT(*) AS total FROM credit_transactions').get().total;
  assert((await send('0')).replies[0].includes('تم إلغاء'), 'WhatsApp credit operation can be cancelled before confirmation');
  equal(quantity(), beforeCancel, 'cancelled WhatsApp credit operation does not alter stock');
  equal(database.prepare('SELECT COUNT(*) AS total FROM credit_transactions').get().total, beforeCancelRows, 'cancelled WhatsApp credit operation creates no transaction');

  await send('آجل');
  await send('1');
  const barcodeChoice = await send('', { barcode: testProduct.code });
  assert(barcodeChoice.replies[0].includes(testProduct.name), 'WhatsApp credit product can be selected from a barcode image result');
  await send('1');
  await send('10');
  const confirmId = `credit-confirm-${randomUUID()}`;
  const confirmed = await send('1', { id: confirmId });
  assert(confirmed.replies[0].includes('تم تسجيل العملية بنجاح'), 'WhatsApp confirms a credit sale');
  const afterWhatsappSale = quantity();
  await send('1');
  equal(quantity(), afterWhatsappSale, 'sending WhatsApp confirmation again does not repeat stock change');
  await send('0');

  await send('آجل');
  await send('2');
  await send('2');
  await send(testProduct.code);
  await send('1');
  await send('7');
  const whatsappPurchase = await send('تأكيد');
  assert(whatsappPurchase.replies[0].includes('تم تسجيل العملية بنجاح'), 'WhatsApp confirms a supplier credit purchase');

  const backupResult = await backupService.runDatabaseBackup('isolated credit test');
  const backupDatabase = new DatabaseSync(backupResult.path, { readOnly: true });
  try {
    assert(Boolean(backupDatabase.prepare('SELECT id FROM credit_transactions WHERE id = ?').get(sale.transaction.id)), 'backup contains credit transactions');
    equal(backupDatabase.prepare('SELECT COUNT(*) AS total FROM credit_payments WHERE credit_transaction_id = ?').get(sale.transaction.id).total, 2, 'backup contains credit payment history');
  } finally {
    backupDatabase.close();
  }

  const persistedQuantity = quantity();
  await new Promise((accept) => server.close(accept));
  server = null;
  database.close();
  database = null;
  const restartCheck = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.env.DATABASE_PATH, { readOnly: true });
    const sale = db.prepare('SELECT status, paid_amount, remaining_amount FROM credit_transactions WHERE id = ?').get(process.env.TEST_CREDIT_ID);
    const quantity = db.prepare('SELECT quantity FROM products WHERE id = ?').get(process.env.TEST_PRODUCT_ID)?.quantity;
    const payments = db.prepare('SELECT COUNT(*) AS total FROM credit_payments WHERE credit_transaction_id = ?').get(process.env.TEST_CREDIT_ID).total;
    db.close();
    if (!sale || sale.status !== 'paid' || sale.paid_amount !== 300 || sale.remaining_amount !== 0 || quantity !== Number(process.env.TEST_QUANTITY) || payments !== 2) process.exit(1);
  `], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_PATH: testDatabasePath, TEST_CREDIT_ID: sale.transaction.id, TEST_PRODUCT_ID: testProduct.id, TEST_QUANTITY: String(persistedQuantity) },
  });
  assert(restartCheck.status === 0, `credit transactions, payments and stock survive a new database process${restartCheck.stderr ? `: ${restartCheck.stderr.trim()}` : ''}`);
} finally {
  if (server) await new Promise((accept) => server.close(accept));
  try { database?.close(); } catch {}
  await rm(temporaryDirectory, { recursive: true, force: true });
}
