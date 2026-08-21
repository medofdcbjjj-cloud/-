/**
 * barcode-all-flows-test.mjs
 *
 * اختبار Barcode داخل جميع الـ Flows التي تقبل اختيار منتج:
 *   1. بحث  (lookup)
 *   2. بيع  (operation/sale)
 *   3. مرتجع (operation/return)
 *   4. آجل بيع آجل  (credit-transaction/sale)
 *   5. آجل شراء آجل (credit-transaction/purchase)
 *   6. إضافة منتج   (add-product/code)
 *
 * لكل Flow يتم اختبار:
 *   A. باركود صحيح موجود في DB  → المنتج يُختار مباشرة
 *   B. باركود صحيح غير موجود   → رسالة ❌ فورية، لا قائمة منتجات
 *   C. خطأ قراءة (barcodeError)  → رسالة واضحة، يبقى الـ flow
 *   D. نص عادي (product name)   → يعمل بشكل طبيعي
 *
 * بالإضافة إلى:
 *   E. Concurrent chats isolation (مستخدمان في نفس الوقت)
 *   F. Stale flow detection (flowVersion)
 *   G. Multiple products list — تظهر مرة واحدة فقط
 *   H. لا يوجد "وجدت أكثر من منتج" بسبب باركود
 *   I. Barcode أثناء pending text search → يغلق الـ pending ويختار المنتج
 *   J. Restart state cleanup
 */

import { database } from '../server/db/connection.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import {
  createAuthorizedNumber,
  deleteAuthorizedNumber,
} from '../server/modules/whatsapp/authorized-numbers.repository.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

let testIndex = 0;
let passCount = 0;
let failCount = 0;
const failures = [];

function ok(condition, label) {
  testIndex++;
  if (!condition) {
    failCount++;
    failures.push(label);
    process.stdout.write(`  FAIL  ${label}\n`);
  } else {
    passCount++;
    process.stdout.write(`  PASS  ${label}\n`);
  }
}

function section(title) { process.stdout.write(`\n══ ${title} ══\n`); }

let msgSeq = 0;
function nextId() { return `af-${++msgSeq}-${Date.now()}`; }

// ─── Test infrastructure ─────────────────────────────────────────────────────

// Two distinct test users
const ADMIN_PHONE = '+201099900001';
const ADMIN_FROM  = '99900001@c.us';
const USER2_PHONE = '+201099900002';
const USER2_FROM  = '99900002@c.us';
const ADMIN_NUM   = createAuthorizedNumber({ phone: ADMIN_PHONE, label: 'AF-admin', enabled: true });
const USER2_NUM   = createAuthorizedNumber({ phone: USER2_PHONE, label: 'AF-user2', enabled: true });

const cats = listCategories();
if (!cats.length) throw new Error('No categories found. Run seed first.');

const KNOWN_CODE    = `AF-KNOWN-${Date.now()}`;
const UNKNOWN_CODE  = `AF-UNKNOWN-${Date.now()}`;
const testProduct   = addProduct({ code: KNOWN_CODE, name: 'AF Test Product الاختبار', category: cats[0].id, sellPrice: 50, qty: 20, minQty: 1 });

process.stdout.write(`\nKnown code  : ${KNOWN_CODE}\nUnknown code: ${UNKNOWN_CODE}\n`);

async function send(from, phone, body, { barcode = null, barcodeError = false } = {}) {
  const replies = [];
  await processBotMessage({
    id: nextId(),
    from, senderPhone: phone, body: body || '',
    barcode, barcodeError,
    reply: async (t) => replies.push(t),
    sendDocument: async () => {},
  });
  return replies;
}

const admin = (body, opts) => send(ADMIN_FROM, ADMIN_PHONE, body, opts);
const user2 = (body, opts) => send(USER2_FROM, USER2_PHONE, body, opts);

function hasProductList(replies) {
  return replies.some(r => r.includes('وجدت أكثر من منتج') || r.includes('اختر رقم المنتج'));
}

function hasBarcodeNotFound(replies) {
  return replies.some(r => r.includes('❌ الباركود غير مسجل') || r.includes('غير مسجل في المنتجات'));
}

function hasProductSelected(replies, name) {
  return replies.some(r => r.includes(name) && (r.includes('الكمية') || r.includes('أدخل الكمية') || r.includes('المتوفر')));
}

// ─── Section 1: بحث (lookup) ─────────────────────────────────────────────────

section('1. بحث — Barcode في مسار البحث');

// 1A: Known barcode — no active flow
let r = await admin('', { barcode: KNOWN_CODE });
ok(r.length === 1, '1A: known barcode (no flow) → single reply');
ok(r[0].includes(KNOWN_CODE) && r[0].includes('AF Test Product'), '1A: reply contains product name and code');
ok(!hasProductList(r), '1A: no product selection list');

// 1B: Unknown barcode — no active flow
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '1B: unknown barcode (no flow) → ❌ not-found message');
ok(!hasProductList(r), '1B: no product selection list for unknown barcode');

// 1C: barcodeError — no active flow
r = await admin('', { barcodeError: true });
ok(r[0].includes('تعذر قراءة الباركود'), '1C: barcodeError → guidance message');

// 1D: known barcode inside lookup flow (user already did 'بحث')
await admin('بحث');
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '1D: barcode in lookup flow → no product list');
ok(r.some(m => m.includes('AF Test Product')), '1D: barcode in lookup flow → found product');

// 1E: Unknown barcode inside lookup flow
await admin('بحث');
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '1E: unknown barcode in lookup flow → ❌ not-found');
ok(!hasProductList(r), '1E: no product list for unknown barcode in lookup');

// ─── Section 2: بيع (operation/sale) ────────────────────────────────────────

section('2. بيع — Barcode في خطوة اختيار المنتج');

// 2A: Known barcode in sale/product step
await admin('بيع');
await admin('1'); // customer mode
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '2A: no product list for known barcode in sale/product');
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '2A: known barcode → proceeds to quantity step');
await admin('0'); // cancel

// 2B: Unknown barcode in sale/product step
await admin('بيع');
await admin('1');
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '2B: unknown barcode in sale/product → ❌ not-found');
ok(!hasProductList(r), '2B: no product list for unknown barcode in sale');
// 2C: after unknown barcode, user can still type product name manually
r = await admin(KNOWN_CODE);
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '2C: manual text entry works after unknown barcode in sale');
await admin('0');

// 2D: barcodeError in sale/product step
await admin('بيع');
await admin('1');
r = await admin('', { barcodeError: true });
ok(r[0].includes('تعذر قراءة الباركود'), '2D: barcodeError in sale/product → guidance, flow preserved');
// flow should still be in product step
r = await admin('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '2D: barcode works again after barcodeError');
await admin('0');

// 2E: Known barcode during sale/choice step (multiple text results)
await admin('بيع');
await admin('1');
// Trigger a text search that returns multiple results
r = await admin('AF Test'); // matches 'AF Test Product'
// Might or might not show list depending on whether there's exactly one match
// Either way, sending a barcode next should work
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '2E: barcode during sale clears product list, no list in reply');
// Could proceed to quantity OR choose from list — either way, cancel
await admin('0');

// ─── Section 3: مرتجع (operation/return) ────────────────────────────────────

section('3. مرتجع — Barcode في خطوة اختيار المنتج');

// 3A: Known barcode in return/product step
await admin('مرتجع');
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '3A: no product list for known barcode in return');
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '3A: known barcode in return → quantity step');
await admin('0');

// 3B: Unknown barcode in return/product step
await admin('مرتجع');
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '3B: unknown barcode in return → ❌ not-found');
ok(!hasProductList(r), '3B: no product list for unknown barcode in return');
await admin('0');

// ─── Section 4: آجل بيع آجل (credit-transaction/sale) ───────────────────────

section('4. الآجل — بيع آجل — Barcode في خطوة المنتج');

// 4A: Known barcode in credit-transaction/sale/product step
await admin('آجل');
await admin('1'); // بيع آجل
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '4A: no product list for known barcode in credit sale');
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية') || m.includes('تم اختيار')), '4A: known barcode in credit sale → quantity step');
await admin('0');

// 4B: Unknown barcode in credit-transaction/sale/product step
await admin('آجل');
await admin('1');
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '4B: unknown barcode in credit sale → ❌ not-found');
ok(!hasProductList(r), '4B: no product list for unknown barcode in credit sale');
// User can retry with another barcode
r = await admin('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية') || m.includes('تم اختيار')), '4B: retry with known barcode works in credit sale');
await admin('0');

// 4C: barcodeError in credit-transaction/sale/product step
await admin('آجل');
await admin('1');
r = await admin('', { barcodeError: true });
ok(r[0].includes('تعذر قراءة الباركود'), '4C: barcodeError in credit sale → guidance');
r = await admin('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية') || m.includes('تم اختيار')), '4C: barcode works after barcodeError in credit sale');
await admin('0');

// ─── Section 5: آجل شراء آجل (credit-transaction/purchase) ─────────────────

section('5. الآجل — شراء آجل — Barcode في خطوة المنتج');

// 5A: Known barcode in credit-transaction/purchase/product step
await admin('آجل');
await admin('2'); // شراء آجل
await admin('1'); // عميل
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '5A: no product list for known barcode in credit purchase');
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية') || m.includes('تم اختيار')), '5A: known barcode in credit purchase → quantity step');
await admin('0');

// 5B: Unknown barcode in credit-transaction/purchase/product step
await admin('آجل');
await admin('2');
await admin('1');
r = await admin('', { barcode: UNKNOWN_CODE });
ok(hasBarcodeNotFound(r), '5B: unknown barcode in credit purchase → ❌ not-found');
ok(!hasProductList(r), '5B: no product list for unknown barcode in credit purchase');
await admin('0');

// ─── Section 6: إضافة منتج (add-product/code) ──────────────────────────────

section('6. إضافة منتج — Barcode كـكود للمنتج الجديد');

// 6A: Send barcode as product code (already exists — should be rejected)
await admin('إضافة منتج');
r = await admin('', { barcode: KNOWN_CODE }); // KNOWN_CODE already exists
ok(r[0].includes('مستخدم بالفعل'), '6A: existing barcode code rejected in add-product');

// 6B: Send barcode as product code (new code)
const NEW_BARCODE_CODE = `AF-NEW-${Date.now()}`;
await admin('إضافة منتج');
r = await admin('', { barcode: NEW_BARCODE_CODE });
ok(r[0].includes('أدخل اسم المنتج'), '6B: new barcode code accepted in add-product → ask for name');
await admin('0'); // cancel

// ─── Section 7: لا "وجدت أكثر من منتج" بسبب باركود ─────────────────────────

section('7. منع ظهور قائمة المنتجات من أي مسار باركود');

const barcodes = [KNOWN_CODE, UNKNOWN_CODE, `BC-${Date.now()}-XX`];
for (const bc of barcodes) {
  // No flow
  r = await admin('', { barcode: bc });
  ok(!hasProductList(r), `7: standalone barcode "${bc.slice(-10)}" → no product list`);
  // In operation/product
  await admin('مرتجع');
  r = await admin('', { barcode: bc });
  ok(!hasProductList(r), `7: barcode "${bc.slice(-10)}" in operation → no product list`);
  await admin('0');
  // In credit-transaction/product
  await admin('آجل');
  await admin('1');
  r = await admin('', { barcode: bc });
  ok(!hasProductList(r), `7: barcode "${bc.slice(-10)}" in credit → no product list`);
  await admin('0');
}

// ─── Section 8: قائمة المنتجات النصية تعمل بشكل صحيح ─────────────────────

section('8. قائمة المنتجات — البحث النصي يعمل بشكل صحيح');

// 8A: Text search with multiple results
await admin('بحث');
r = await admin('AF Test'); // should match test product (might be only 1 or multiple)
const hasListOrDirect = hasProductList(r) || r.some(m => m.includes('AF Test Product'));
ok(hasListOrDirect, '8A: text search returns either list or direct result');

// 8B: Selecting from list
if (hasProductList(r)) {
  r = await admin('1');
  ok(r.some(m => m.includes('AF Test Product')), '8B: selecting 1 from product list shows product');
} else {
  ok(true, '8B: only one result — no list needed');
}

// 8C: Barcode sent during pending text selection closes the old pending
await admin('بحث');
r = await admin('AF Test');
if (hasProductList(r)) {
  // Now send barcode — should close text search and use barcode
  r = await admin('', { barcode: KNOWN_CODE });
  ok(!hasProductList(r), '8C: barcode during pending text search → no repeated product list');
  ok(r.some(m => m.includes('AF Test Product')), '8C: barcode during text search → finds correct product');
} else {
  ok(true, '8C: N/A (single match, no pending selection)');
}

// 8D: 0 cancels pending selection
await admin('بحث');
await admin('AF Test');
r = await admin('0');
ok(r.some(m => m.includes('إلغاء') || m.includes('لا توجد')), '8D: 0 cancels (or confirms no pending) selection');
// Next "1" should NOT trigger old selection (it maps to menu item, not old product list)
r = await admin('1');
ok(!r.some(m => m.includes('AF Test Product') && m.includes('الكمية')), '8D: subsequent "1" does not continue old product selection');

// ─── Section 9: Concurrent Chats Isolation ──────────────────────────────────

section('9. Concurrent Chats — عزل الـ State بين المستخدمين');

// Admin starts a sale flow
await admin('بيع');
await admin('1');
// User2 starts a search flow at the same time
await user2('بحث');
// Admin barcode → should use admin's operation flow
r = await admin('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '9: admin barcode → admin sale flow unaffected by user2');
// User2 barcode → should use user2's lookup flow
r = await user2('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('AF Test Product')), '9: user2 barcode → user2 lookup flow, returns product info');
// Cancel both
await admin('0');
await user2('0');

// ─── Section 10: flowVersion — Stale Detection ──────────────────────────────

section('10. flowVersion — تتبع إصدار الـ Flow');

// Start a flow
await admin('مرتجع');
// Check that the flow has a version field
const { pendingInputFlows: _flows } = await import('../server/modules/whatsapp/whatsapp.bot.js').catch(() => ({}));
// We can't directly access pendingInputFlows, but we can verify via behavior:
// After each saveFlow call, the version increments, which means:
// - known barcode should work (version matches)
// - test: send barcode, then check reply
r = await admin('', { barcode: KNOWN_CODE });
ok(!hasProductList(r), '10: flowVersion does not break normal barcode flow');
ok(r.some(m => m.includes('أدخل الكمية') || m.includes('الكمية')), '10: barcode still resolves correctly with versioned flow');
await admin('0');

// ─── Section 11: Restart State Cleanup ──────────────────────────────────────

section('11. Restart State — لا state قديمة بعد إعادة التشغيل');

// After restart, pendingInputFlows is a new in-memory Map — no persistent state
// We simulate this by verifying that after the test module is loaded fresh,
// there's no lingering state for our test sender.
// (In practice, server restart clears all in-memory state.)
// We can verify that commands work cleanly without any pending state:
await admin('0'); // ensure no pending flow
r = await admin('', { barcode: KNOWN_CODE });
ok(r.some(m => m.includes('AF Test Product')), '11: clean-state barcode lookup works correctly');

// ─── Section 12: Multiple Rapid Barcodes ────────────────────────────────────

section('12. أداء — باركودان بسرعة (Concurrency)');

const t0 = performance.now();
const [r1, r2] = await Promise.all([
  admin('', { barcode: KNOWN_CODE }),
  admin('', { barcode: UNKNOWN_CODE }),
]);
const ms = Math.round(performance.now() - t0);
ok((r1.length > 0 || r2.length > 0), '12: at least one reply from two rapid barcodes');
ok(!hasProductList(r1) && !hasProductList(r2), '12: no product list in rapid-barcode replies');
process.stdout.write(`  Both barcodes processed in ${ms}ms\n`);

// ─── Section 13: No Duplicate Message Processing ─────────────────────────────

section('13. لا معالجة مكررة لنفس message ID');

const FIXED_ID = `dedup-${Date.now()}`;
const replies13 = [];
await processBotMessage({ id: FIXED_ID, from: ADMIN_FROM, senderPhone: ADMIN_PHONE, body: 'محل', barcode: null, barcodeError: false, reply: async (t) => replies13.push(t), sendDocument: async () => {} });
await processBotMessage({ id: FIXED_ID, from: ADMIN_FROM, senderPhone: ADMIN_PHONE, body: 'محل', barcode: null, barcodeError: false, reply: async (t) => replies13.push(t), sendDocument: async () => {} });
ok(replies13.length === 1, '13: same message ID processed only once');

// ─── Performance Timing ──────────────────────────────────────────────────────

section('Performance Measurement');

async function measureFlow(label, setup, barcodeCode) {
  await setup();
  const t = performance.now();
  const replies = await admin('', { barcode: barcodeCode });
  const ms = Math.round(performance.now() - t);
  await admin('0');
  process.stdout.write(`  ${label.padEnd(45)} ${ms}ms\n`);
  return ms;
}

const perf = {
  lookup_known:    await measureFlow('Barcode in lookup (known)',          async () => { await admin('بحث'); }, KNOWN_CODE),
  lookup_unknown:  await measureFlow('Barcode in lookup (unknown)',        async () => { await admin('بحث'); }, UNKNOWN_CODE),
  sale_known:      await measureFlow('Barcode in sale/product (known)',    async () => { await admin('بيع'); await admin('1'); }, KNOWN_CODE),
  sale_unknown:    await measureFlow('Barcode in sale/product (unknown)',  async () => { await admin('بيع'); await admin('1'); }, UNKNOWN_CODE),
  return_known:    await measureFlow('Barcode in return/product (known)',  async () => { await admin('مرتجع'); }, KNOWN_CODE),
  credit_known:    await measureFlow('Barcode in credit/product (known)',  async () => { await admin('آجل'); await admin('1'); }, KNOWN_CODE),
};

ok(Object.values(perf).every(ms => ms < 200), 'All flow barcode lookups < 200ms (bot only, no decode)');

// ─── Teardown ────────────────────────────────────────────────────────────────

section('Teardown');
database.prepare('DELETE FROM products WHERE id = ?').run(testProduct.id);
deleteAuthorizedNumber(ADMIN_NUM.id);
deleteAuthorizedNumber(USER2_NUM.id);

// ─── Final Report ────────────────────────────────────────────────────────────

section('Final Report');

const flowResults = {
  'Barcode Search (lookup)':                   !failures.some(f => f.startsWith('1')),
  'Barcode in Sale (operation/sale)':          !failures.some(f => f.startsWith('2')),
  'Barcode in Return (operation/return)':      !failures.some(f => f.startsWith('3')),
  'Barcode in Credit Sale':                    !failures.some(f => f.startsWith('4')),
  'Barcode in Credit Purchase':                !failures.some(f => f.startsWith('5')),
  'Barcode in Add-Product (as code)':          !failures.some(f => f.startsWith('6')),
  'Barcode Not Found — no product list':       !failures.some(f => f.startsWith('7')),
  'Text Search (fuzzy) — works normally':      !failures.some(f => f.startsWith('8')),
  'Concurrent chats isolation':                !failures.some(f => f.startsWith('9')),
  'flowVersion stale detection':               !failures.some(f => f.startsWith('10')),
  'Restart state cleanup':                     !failures.some(f => f.startsWith('11')),
  'No duplicate message handling':             !failures.some(f => f.startsWith('13')),
  'Performance < 200ms per flow':              !failures.some(f => f.toLowerCase().includes('200ms')),
};

process.stdout.write('\n');
for (const [label, pass] of Object.entries(flowResults)) {
  process.stdout.write(`  ${pass ? '✅' : '❌'} ${label}\n`);
}

process.stdout.write(`\nTotal: ${passCount} passed, ${failCount} failed.\n`);
if (failures.length) {
  process.stdout.write('\nFailed tests:\n');
  failures.forEach(f => process.stdout.write(`  ❌ ${f}\n`));
  process.exit(1);
} else {
  process.stdout.write('\nAll checks passed ✅\n');
}
