import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'apple-care-import-test-'));
const testDatabasePath = join(temporaryDirectory, 'apple-care.sqlite');
const sourceDatabasePath = resolve('server/data/apple-care.sqlite');
const sourceDatabase = new DatabaseSync(sourceDatabasePath, { readOnly: true });
await backup(sourceDatabase, testDatabasePath, { rate: 100 });
sourceDatabase.close();
process.env.DATABASE_PATH = testDatabasePath;

let database;
let server;
let fm;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

function equal(actual, expected, message) {
  assert(actual === expected, `${message} (expected ${expected}, received ${actual})`);
}

// Build a .xlsx buffer from (headers, rows)
async function makeXlsx(headers, rows) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Apple Care';
  const sheet = workbook.addWorksheet('Products');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function makeCsv(headers, rows, separator = ',') {
  const escape = (value) => {
    const text = String(value ?? '');
    if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  const lines = [headers.map(escape).join(separator), ...rows.map((row) => row.map(escape).join(separator))];
  return Buffer.from(lines.join('\n'), 'utf8');
}

try {
  const [{ app }, connection, core, categoryRepository] = await Promise.all([
    import('../server/app.js'),
    import('../server/db/connection.js'),
    import('../server/modules/products/product-import.core.js'),
    import('../server/modules/categories/categories.repository.js'),
  ]);
  database = connection.database;
  fm = core;
  const categories = categoryRepository.listCategories();
  const firstCategoryId = categories[0].id;
  const productCount = (code) => database.prepare('SELECT COUNT(*) AS total FROM products WHERE code = ?').get(code).total;
  const productPrice = (code) => database.prepare('SELECT sell_price AS price FROM products WHERE code = ?').get(code)?.price;

  // ── Test 1: parsing reads headers + rows ─────────────────────────────────
  const simple = await fm.parseWorkbook(await makeXlsx(['الاسم', 'الكود', 'الكمية', 'السعر'], [['منتج أ', 'A001', 5, 100]]), 'prices.xlsx');
  equal(simple.headers[0], 'الاسم', 'parseWorkbook maps header order 1');
  equal(simple.rows[0][0], 'منتج أ', 'parseWorkbook maps row value');

  // ── Test 2: CSV parsing ──────────────────────────────────────────────────
  const csvParsed = await fm.parseWorkbook(await makeCsv(['name', 'code', 'qty'], [['ب', 'B001', 3]]), 'items.csv');
  equal(csvParsed.headers[0], 'name', 'parseWorkbook handles csv headers');
  equal(csvParsed.rows[0][2], '3', 'parseWorkbook handles csv rows');

  // ── Test 3: automatic column mapping (Arabic + English synonyms) ─────────
  const mapping = fm.detectMapping(['سعر البيع', 'البَاركود', 'اسم المنتج', 'الكمية', 'التصنيف']);
  equal(mapping.price, 0, 'detectMapping finds سعر البيع');
  equal(mapping.code, 1, 'detectMapping finds الباركود');
  equal(mapping.name, 2, 'detectMapping finds اسم المنتج');
  equal(mapping.quantity, 3, 'detectMapping finds الكمية');
  equal(mapping.category, 4, 'detectMapping finds التصنيف');

  // ── Test 4: barcode stays a string (leading zeros preserved) ─────────────
  const leadingZero = (await makeXlsx(['الاسم', 'الكود'], [['شاحن', '007890']]));
  const lzParsed = await fm.parseWorkbook(leadingZero, 'z.xlsx');
  const lzRows = fm.buildClassifiedRows({
    rows: lzParsed.rows, mapping: fm.detectMapping(lzParsed.headers), headers: lzParsed.headers,
    categories, existingCodes: [],
  });
  equal(lzRows[0].fields.code, '007890', 'barcode leading zeros preserved as a string');

  // ── Test 5: Arabic-Indic digits are normalized ───────────────────────────
  const arabicDigits = (await makeXlsx(['الاسم', 'الكود', 'الكمية', 'السعر'], [['منتج', 'C001', '٥', '١٠٠']]));
  const adParsed = await fm.parseWorkbook(arabicDigits, 'ar.xlsx');
  const adRows = fm.buildClassifiedRows({ rows: adParsed.rows, mapping: fm.detectMapping(adParsed.headers), headers: adParsed.headers, categories, existingCodes: [] });
  equal(adRows[0].fields.quantity, 5, 'Arabic-Indic quantity digits normalized to 5');
  equal(adRows[0].fields.price, 100, 'Arabic-Indic price digits normalized to 100');

  // ── Test 6: missing required fields marked invalid ───────────────────────
  const invalid = (await makeXlsx(['الاسم', 'الكود'], [['', 'D001'], ['check', '']]));
  const invParsed = await fm.parseWorkbook(invalid, 'inv.xlsx');
  const invRows = fm.buildClassifiedRows({ rows: invParsed.rows, mapping: fm.detectMapping(invParsed.headers), headers: invParsed.headers, categories, existingCodes: [] });
  equal(invRows[0].status, 'invalid', 'missing name is invalid');
  equal(invRows[1].status, 'invalid', 'missing code is invalid');

  // ── Test 7: duplicate barcode within the file ────────────────────────────
  const catLabelA = categories[0].label;
  const dup = (await makeXlsx(['الاسم', 'الكود', 'التصنيف'], [['x1', 'E001', catLabelA], ['x2', 'e001', catLabelA]]));
  const dupParsed = await fm.parseWorkbook(dup, 'dup.xlsx');
  const dupRows = fm.buildClassifiedRows({ rows: dupParsed.rows, mapping: fm.detectMapping(dupParsed.headers), headers: dupParsed.headers, categories, existingCodes: [] });
  equal(dupRows[0].status, 'insert', 'first duplicate barcode is insert');
  equal(dupRows[1].status, 'duplicate', 'second duplicate barcode is duplicate (case-insensitive)');

  // ── Test 8: existing codes detected against DB ───────────────────────────
  const existingCodes = database.prepare('SELECT code FROM products').all().map((row) => row.code);
  const existsP = existingCodes[0];
  const ex = (await makeXlsx(['الاسم', 'الكود', 'التصنيف'], [['dup', existsP, categories[0].label]]));
  const exParsed = await fm.parseWorkbook(ex, 'ex.xlsx');
  const exRows = fm.buildClassifiedRows({ rows: exParsed.rows, mapping: fm.detectMapping(exParsed.headers), headers: exParsed.headers, categories, existingCodes });
  equal(exRows[0].status, 'existing', `existing code ${existsP} classified as existing`);

  // ── Test 9: category resolution by label ─────────────────────────────────
  const catLabel = categories[0].label;
  const catResolved = fm.resolveCategory(catLabel, categories);
  equal(catResolved, firstCategoryId, 'category resolved by its label');

  // ── Test 10: transactional insert + update strategy ──────────────────────
  const reportCountBefore = database.prepare('SELECT COUNT(*) AS total FROM products').get().total;
  const importRows = [
    { excelRow: 2, status: 'insert', errors: [], fields: { name: 'IMP-NEW', code: 'IMP-001', category: firstCategoryId, quantity: 4, minQty: 1, price: 250, buyPrice: 180, categoryId: firstCategoryId }, productId: null },
    { excelRow: 3, status: 'existing', errors: [], fields: { name: 'IMP-EXISTS', code: existsP, category: firstCategoryId, quantity: 9, minQty: 1, price: 123, buyPrice: 60, categoryId: firstCategoryId }, productId: database.prepare('SELECT id FROM products WHERE code = ?').get(existsP)?.id },
    { excelRow: 4, status: 'invalid', errors: ['test'], fields: {}, productId: null },
  ];
  const addOnly = fm.importClassifiedRows({ classified: importRows, strategy: { updateExisting: false } });
  equal(addOnly.inserted, 1, 'add-only inserts new product');
  equal(productCount('IMP-001'), 1, 'imported product exists in DB');
  equal(reportCountBefore + 1, database.prepare('SELECT COUNT(*) AS total FROM products').get().total, 'only one row added with add-only');
  equal(productPrice('IMP-001'), 250, 'imported product price stored');

  const updateRows = [
    { excelRow: 2, status: 'existing', errors: [], fields: { name: 'IMP-EXISTS-UPD', code: existsP, category: firstCategoryId, quantity: 77, minQty: 2, price: 999, buyPrice: 3, categoryId: firstCategoryId }, productId: database.prepare('SELECT id FROM products WHERE code = ?').get(existsP)?.id },
  ];
  fm.importClassifiedRows({ classified: updateRows, strategy: { updateExisting: true } });
  equal(productPrice(existsP), 999, 'update-existing strategy updates price');

  // ── Test 11: HTTP analyse/preview/commit flow ────────────────────────────
  server = app.listen(0, '127.0.0.1');
  await new Promise((accept, reject) => { server.once('listening', accept); server.once('error', reject); });
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  const loginResponse = await fetch(`${origin}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  const login = await loginResponse.json();
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };

  const uploadBuffer = await makeXlsx(['الاسم', 'الكود', 'السعر', 'الكمية', 'التصنيف'], [['HTTP-X', 'HTTP-901', 500, 2, categories[0].id]]);
  const analyseResponse = await fetch(`${origin}/products/import/analyse?filename=http.xlsx`, {
    method: 'POST', headers: { Authorization: `Bearer ${login.token}` }, body: uploadBuffer,
  });
  const analyse = await analyseResponse.json();
  assert(analyseResponse.ok && analyse.token, 'HTTP analyse returns a session token');
  equal(analyse.rowCount, 1, 'HTTP analyse reports row count');

  const previewResponse = await fetch(`${origin}/products/import/preview`, {
    method: 'POST', headers, body: JSON.stringify({ token: analyse.token, mapping: analyse.suggestedMapping }),
  });
  const preview = await previewResponse.json();
  assert(previewResponse.ok && preview.summary.insert === 1, 'HTTP preview classifies the new row as insert');

  const commitHeaders = { ...headers };
  const commitResponse = await fetch(`${origin}/products/import/commit`, {
    method: 'POST', headers: commitHeaders, body: JSON.stringify({
      token: analyse.token, mapping: analyse.suggestedMapping, strategy: { updateExisting: false },
    }),
  });
  const commit = await commitResponse.json();
  assert(commitResponse.ok && commit.results.inserted === 1, 'HTTP commit inserts the uploaded product');
  equal(productCount('HTTP-901'), 1, 'HTTP-imported product present in DB');

  // ── Test 12: HTTP cancel discards the session ────────────────────────────
  const cancelBuffer = await makeXlsx(['الاسم', 'الكود'], [['CM', 'CM-001']]);
  const cancelAnalyse = await fetch(`${origin}/products/import/analyse?filename=c.xlsx`, {
    method: 'POST', headers: { Authorization: `Bearer ${login.token}` }, body: cancelBuffer,
  }).then((response) => response.json());
  await fetch(`${origin}/products/import/cancel`, { method: 'POST', headers, body: JSON.stringify({ token: cancelAnalyse.token }) });
  equal(productCount('CM-001'), 0, 'cancelled import session never writes to DB');

  // ── Test 13: commit produces an error report for invalid rows ────────────
  const errBuffer = await makeXlsx(['الاسم', 'الكود', 'التصنيف'], [['ok', 'ER-001', categories[0].id], ['', 'ER-002', categories[0].id]]);
  const errAnalyse = await fetch(`${origin}/products/import/analyse?filename=err.xlsx`, {
    method: 'POST', headers: { Authorization: `Bearer ${login.token}` }, body: errBuffer,
  }).then((response) => response.json());
  const errCommit = await fetch(`${origin}/products/import/commit`, {
    method: 'POST', headers, body: JSON.stringify({ token: errAnalyse.token, mapping: errAnalyse.suggestedMapping }),
  }).then((response) => response.json());
  assert(errCommit.report && typeof errCommit.report.buffer === 'string', 'commit returns an error report buffer when invalid rows exist');
  equal(productCount('ER-001'), 1, 'valid row in mixed file still imports');

  // ── Test 14: 1,000+ rows performance and correctness ─────────────────────
  const bigHeaders = ['اسم المنتج', 'الكود', 'الكمية', 'سعر البيع', 'التصنيف'];
  const bigRows = Array.from({ length: 1200 }, (_, index) => [`منتج ${index}`, `BIG-${String(index).padStart(4, '0')}`, index % 7, 10 + index, categories[0].label]);
  const bigBuffer = await makeXlsx(bigHeaders, bigRows);
  const bigParsed = await fm.parseWorkbook(bigBuffer, 'big.xlsx');
  equal(bigParsed.rows.length, 1200, 'large workbook parsed fully');
  const bigClassified = fm.buildClassifiedRows({ rows: bigParsed.rows, mapping: fm.detectMapping(bigParsed.headers), headers: bigParsed.headers, categories, existingCodes: [] });
  const bigInsert = fm.importClassifiedRows({ classified: bigClassified, strategy: {} });
  equal(bigInsert.inserted, 1200, '1,200 rows imported in one transaction');
  equal(productCount('BIG-1199'), 1, 'last large row present');

  // ── Test 15: column order can differ from canonical order ────────────────
  const reordered = (await makeXlsx(['code', 'name', 'price', 'category'], [['RO-1', 'أول', 55, categories[0].id]]));
  const rParsed = await fm.parseWorkbook(reordered, 'r.xlsx');
  const rMapping = fm.detectMapping(rParsed.headers);
  const rClassified = fm.buildClassifiedRows({ rows: rParsed.rows, mapping: rMapping, headers: rParsed.headers, categories, existingCodes: [] });
  equal(rClassified[0].fields.code, 'RO-1', 'reordered columns map code correctly');
  equal(rClassified[0].fields.price, 55, 'reordered columns map price correctly');

  // ── Test 16: WhatsApp import-excel boolean flow (single product) ─────────
  const authorizedPhone = `+2011${String(Date.now()).slice(-8)}`;
  const statsRepository = await import('../server/modules/whatsapp/authorized-numbers.repository.js');
  statsRepository.createAuthorizedNumber({ phone: authorizedPhone, label: 'Import isolated test', enabled: true });
  const botModule = await import('../server/modules/whatsapp/whatsapp.bot.js');
  const from = `${authorizedPhone.replace('+', '')}@c.us`;
  let sequence = 0;
  const send = async (body, extras = {}) => {
    const replies = [];
    const handled = await botModule.processBotMessage({
      id: extras.id || `import-bot-${++sequence}`,
      from, senderPhone: authorizedPhone, body,
      barcode: extras.barcode || null,
      document: extras.document || null,
      reply: async (text) => replies.push(text),
      sendDocument: async () => ({}),
    });
    return { handled, replies };
  };
  const waPath = `WA${String(Date.now()).slice(-6)}`;
  const waBuffer = await makeXlsx(['اسم', 'كود', 'التصنيف'], [[`منتج ${waPath}`, waPath, categories[0].id]]);
  await send('محل');
  const startReply = await send('استيراد excel');
  assert(startReply.replies[0].includes('أرسل ملف Excel'), 'WhatsApp starts the import-excel flow');
  const docReply = await send('', { document: { buffer: waBuffer, filename: 'import.xlsx', mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fromMe: false } });
  assert(docReply.replies[0] && docReply.replies[0].includes('تم قراءة الملف'), 'WhatsApp parses the sent Excel file');
  await send('1'); // add-only strategy
  const confirmReply = await send('1', { id: `import-confirm-${randomUUID()}` });
  assert(confirmReply.replies[0].includes('تم الاستيراد بنجاح'), 'WhatsApp confirms and imports');
  equal(productCount(waPath), 1, 'WhatsApp imported product present in DB');

  // ── Test 17: WhatsApp ignoring a document when not in import step ────────
  const strayReply = await send('', { document: { buffer: waBuffer, filename: 'stray.xlsx', mimetype: 'x', fromMe: false } });
  assert(strayReply.handled === true, 'stray document is ignored without breaking the flow');

// ── Test 18: auth-required for the import command on WhatsApp ────────────
  const unAuthorizedPhone = `+2012${String(Date.now()).slice(-8)}`;
  const unauthorizedReplies = [];
  const handledUnauthorized = await botModule.processBotMessage({
    id: `import-unauth-${randomUUID()}`,
    from: `${unAuthorizedPhone.replace('+', '')}@c.us`,
    senderPhone: unAuthorizedPhone,
    body: 'استيراد excel', barcode: null, document: null,
    reply: async (text) => unauthorizedReplies.push(text),
  });
  assert(unauthorizedReplies.some((text) => text.includes('غير مصرح')), 'WhatsApp rejects the import command for unauthorized numbers');
} finally {
  if (server) await new Promise((accept) => server.close(accept));
  try { database?.close(); } catch {}
  await rm(temporaryDirectory, { recursive: true, force: true });
}
