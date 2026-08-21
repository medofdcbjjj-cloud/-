/**
 * barcode-fast-path-test.mjs
 * يقيس أداء Fast Path للباركود:
 * - Barcode موجود vs غير موجود vs صورة بلا باركود
 * - يتحقق أن Barcode غير الموجود لا يدخل Fuzzy Search
 * - يتحقق أن قائمة "وجدت أكثر من منتج" لا تظهر بسبب باركود
 */

import bwipjs from 'bwip-js';
import sharp from 'sharp';
import { database } from '../server/db/connection.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import {
  createAuthorizedNumber,
  deleteAuthorizedNumber,
} from '../server/modules/whatsapp/authorized-numbers.repository.js';
import { decodeBarcodeImage } from '../server/modules/whatsapp/barcode-reader.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

function ok(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  process.stdout.write(`  PASS  ${label}\n`);
}
function section(title) { process.stdout.write(`\n--- ${title} ---\n`); }

const KNOWN_CODE = `FP-KNOWN-${Date.now()}`;
const UNKNOWN_CODE = `FP-UNKNOWN-${Date.now()}`;  // will NOT be in DB
let seq = 0;

async function send(from, phone, body, { barcode, barcodeError, id } = {}) {
  const replies = [];
  await processBotMessage({
    id: id || `fp-${++seq}`,
    from, senderPhone: phone,
    body: body || '',
    barcode: barcode ?? null,
    barcodeError: barcodeError ?? false,
    reply: async (t) => replies.push(t),
    sendDocument: async () => {},
  });
  return replies;
}

async function makeBarcode(text) {
  const raw = await bwipjs.toBuffer({ bcid: 'code128', text, scale: 3, height: 15, includetext: true });
  const photo = await sharp({ create: { width: 1080, height: 720, channels: 3, background: '#e0dcd6' } })
    .composite([{ input: await sharp(raw).flatten({ background: '#fff' }).resize({ width: 560 }).jpeg({ quality: 90 }).toBuffer(), left: 260, top: 200 }])
    .jpeg({ quality: 65 })
    .toBuffer();
  return { raw, photo };
}

// ─── Setup ───────────────────────────────────────────────────────────────────

section('Setup');
const cats = listCategories();
if (!cats.length) throw new Error('No categories. Run seed first.');

const testProduct = addProduct({ code: KNOWN_CODE, name: 'Fast Path Test Product', category: cats[0].id, sellPrice: 99, qty: 10, minQty: 1 });
const authPhone = '+201044400555';
const authFrom = '44400555@c.us';
const authNum = createAuthorizedNumber({ phone: authPhone, label: 'FP test', enabled: true });
process.stdout.write(`  Known code in DB : ${KNOWN_CODE}\n`);
process.stdout.write(`  Unknown code     : ${UNKNOWN_CODE}\n`);

// ─── Section A: Decode timing of known vs unknown barcode ────────────────────

section('A. Decode + DB Lookup Timing');

const { raw: knownRaw, photo: knownPhoto } = await makeBarcode(KNOWN_CODE);
const { raw: unknownRaw, photo: unknownPhoto } = await makeBarcode(UNKNOWN_CODE);

async function measureBarcodeFlow(label, barcodeCode) {
  const t0 = performance.now();
  const replies = await send(authFrom, authPhone, '', { barcode: barcodeCode, id: `fp-timing-${label}-${Date.now()}` });
  const ms = Math.round(performance.now() - t0);
  return { ms, reply: replies[0] || '', replies };
}

// Run 3 times each to get stable avg
const knownTimes = [];
const unknownTimes = [];

for (let i = 0; i < 3; i++) {
  const k = await measureBarcodeFlow(`known-${i}`, KNOWN_CODE);
  knownTimes.push(k.ms);
  const u = await measureBarcodeFlow(`unknown-${i}`, UNKNOWN_CODE);
  unknownTimes.push(u.ms);
}

const knownAvg = Math.round(knownTimes.reduce((a, b) => a + b, 0) / knownTimes.length);
const unknownAvg = Math.round(unknownTimes.reduce((a, b) => a + b, 0) / unknownTimes.length);

process.stdout.write(`  Barcode FOUND   : ${knownTimes.join('ms, ')}ms — avg ${knownAvg}ms\n`);
process.stdout.write(`  Barcode NOT FOUND: ${unknownTimes.join('ms, ')}ms — avg ${unknownAvg}ms\n`);

// Both should be sub-50ms (exact DB lookup, no fuzzy)
ok(unknownAvg < 100, `Barcode not-found avg response < 100ms (actual: ${unknownAvg}ms)`);
ok(knownAvg < 100, `Barcode found avg response < 100ms (actual: ${knownAvg}ms)`);

// ─── Section B: Barcode not-found — no "وجدت أكثر من منتج" ──────────────────

section('B. Barcode Not-Found: No Fuzzy Search, No Product List');

// Send unknown barcode — should get NOT FOUND message, not product list
const b1 = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `b1-${Date.now()}` });
ok(b1.length === 1, 'B1: exactly one reply for unknown barcode');
ok(!b1[0].includes('اختر رقم المنتج'), 'B1: unknown barcode does NOT show product selection list');
ok(!b1[0].includes('وجدت أكثر من منتج'), 'B1: unknown barcode does NOT trigger fuzzy match list');
ok(b1[0].includes('غير مسجل') || b1[0].includes('تمت قراءة الباركود'), 'B1: unknown barcode gives clear not-found message');
process.stdout.write(`  Reply: ${b1[0].slice(0, 80)}\n`);

// Same unknown barcode 10 times — each time should give same not-found message
section('B2: Unknown barcode × 10 repetitions');
for (let i = 0; i < 10; i++) {
  const r = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `b2-rep-${i}-${Date.now()}` });
  ok(!r[0].includes('اختر رقم المنتج'), `B2.${i + 1}: rep ${i + 1} — no product list`);
  ok(!r[0].includes('وجدت أكثر من منتج'), `B2.${i + 1}: rep ${i + 1} — no fuzzy match`);
  ok(r[0].includes('غير مسجل') || r[0].includes('تمت قراءة'), `B2.${i + 1}: rep ${i + 1} — not-found message`);
}
process.stdout.write('  10/10 repetitions gave correct not-found message\n');

// ─── Section C: Known barcode ×10 ────────────────────────────────────────────

section('C: Known Barcode × 10');
for (let i = 0; i < 10; i++) {
  const r = await send(authFrom, authPhone, '', { barcode: KNOWN_CODE, id: `c-rep-${i}-${Date.now()}` });
  ok(r[0].includes(KNOWN_CODE) || r[0].includes('Fast Path'), `C.${i + 1}: known barcode returns product data`);
}
process.stdout.write('  10/10 known barcode lookups found the product\n');

// ─── Section D: Known then Unknown ───────────────────────────────────────────

section('D: Known → Unknown → Known sequence');
const d1 = await send(authFrom, authPhone, '', { barcode: KNOWN_CODE, id: `d1-${Date.now()}` });
ok(d1[0].includes(KNOWN_CODE) || d1[0].includes('Fast Path'), 'D1: known barcode found');

const d2 = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `d2-${Date.now()}` });
ok(!d2[0].includes('اختر رقم المنتج'), 'D2: unknown barcode does not show product list');
ok(d2[0].includes('غير مسجل') || d2[0].includes('تمت قراءة'), 'D2: unknown gives not-found');

const d3 = await send(authFrom, authPhone, '', { barcode: KNOWN_CODE, id: `d3-${Date.now()}` });
ok(d3[0].includes(KNOWN_CODE) || d3[0].includes('Fast Path'), 'D3: known barcode still found after unknown');

// ─── Section E: Unknown barcode then text search ─────────────────────────────

section('E: Unknown Barcode → Text Search');
const e1 = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `e1-${Date.now()}` });
ok(e1[0].includes('غير مسجل') || e1[0].includes('تمت قراءة'), 'E1: unknown barcode not-found');
// After unknown barcode, bot should NOT be in a pending selection state
// Next message should be treated normally (not as product choice)
const e2 = await send(authFrom, authPhone, 'بحث UGREEN', { id: `e2-${Date.now()}` });
ok(e2.length > 0, 'E2: text search works normally after unknown barcode');
// "1" now should be product selection (from UGREEN search), not stale barcode state
const e3 = await send(authFrom, authPhone, '1', { id: `e3-${Date.now()}` });
ok(e3[0].includes('الكود') || e3[0].includes('UGREEN'), 'E3: selection after text search works correctly');

// ─── Section F: Unknown barcode then bot operation ───────────────────────────

section('F: Unknown Barcode → Sale Operation');
const f1 = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `f1-${Date.now()}` });
ok(f1[0].includes('غير مسجل') || f1[0].includes('تمت قراءة'), 'F1: unknown barcode not-found');

// Start a sale operation — should work normally after unknown barcode
const f2 = await send(authFrom, authPhone, 'بيع', { id: `f2-${Date.now()}` });
ok(f2[0].includes('عميل') && f2[0].includes('Free'), 'F2: sale flow works normally after unknown barcode');
// Cancel
await send(authFrom, authPhone, '0', { id: `f-cancel-${Date.now()}` });

// ─── Section G: Two rapid barcode images ────────────────────────────────────

section('G: Two Rapid Barcode Sends');
const gStart = performance.now();
const [g1, g2] = await Promise.all([
  send(authFrom, authPhone, '', { barcode: KNOWN_CODE, id: `g1-${Date.now()}` }),
  send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `g2-${Date.now()}` }),
]);
const gMs = Math.round(performance.now() - gStart);
ok(g1.length > 0 || g2.length > 0, 'G: at least one reply from two rapid barcode sends');
ok(!g1[0]?.includes('اختر رقم المنتج'), 'G: known barcode reply has no product list');
ok(!g2[0]?.includes('اختر رقم المنتج'), 'G: unknown barcode reply has no product list');
process.stdout.write(`  Both processed in ${gMs}ms\n`);

// ─── Section H: Image with no barcode ───────────────────────────────────────

section('H: barcodeError=true (unreadable image)');
const h1 = await send(authFrom, authPhone, '', { barcodeError: true, id: `h1-${Date.now()}` });
ok(h1[0].includes('تعذر قراءة الباركود'), 'H1: unreadable image gives guidance message');
ok(!h1[0].includes('اختر رقم المنتج'), 'H1: unreadable image does not show product list');

// ─── Section I: Barcode in Sale/Product step ─────────────────────────────────

section('I: Barcode during Sale → Product Step');
await send(authFrom, authPhone, 'بيع', { id: `i0-${Date.now()}` });
await send(authFrom, authPhone, '1', { id: `i1-${Date.now()}` }); // choose customer

// Unknown barcode in product step — should NOT start fuzzy search
const i2 = await send(authFrom, authPhone, '', { barcode: UNKNOWN_CODE, id: `i2-${Date.now()}` });
ok(!i2[0].includes('اختر رقم المنتج'), 'I2: unknown barcode in sale/product step — no product list');
ok(i2[0].includes('غير مسجل') || i2[0].includes('تمت قراءة'), 'I2: unknown barcode in sale/product step — not-found message');
// User should still be able to type manually
const i3 = await send(authFrom, authPhone, KNOWN_CODE, { id: `i3-${Date.now()}` });
ok(i3[0].includes('الكمية') || i3[0].includes('أدخل الكمية'), 'I3: manual code entry still works after barcode not-found');
await send(authFrom, authPhone, '0', { id: `i-cancel-${Date.now()}` });

// Known barcode in product step
await send(authFrom, authPhone, 'بيع', { id: `i4-${Date.now()}` });
await send(authFrom, authPhone, '1', { id: `i5-${Date.now()}` });
const i6 = await send(authFrom, authPhone, '', { barcode: KNOWN_CODE, id: `i6-${Date.now()}` });
ok(i6[0].includes('الكمية') || i6[0].includes('أدخل الكمية'), 'I6: known barcode in sale/product step goes directly to quantity');
await send(authFrom, authPhone, '0', { id: `i-cancel2-${Date.now()}` });

// ─── Section J: Decode timing measurement (image → decode → DB → reply) ──────

section('J: Full Decode Timing (image buffer → reply)');

async function measureFullDecode(label, imageBuffer, expectedCode) {
  // Step 1: decode
  const t0 = performance.now();
  let decoded = null;
  try { decoded = await decodeBarcodeImage(imageBuffer, { allowedCodes: [KNOWN_CODE] }); } catch {}
  const decodeMs = Math.round(performance.now() - t0);

  // Step 2: DB lookup + bot reply
  const t1 = performance.now();
  let replies = [];
  if (decoded !== null) {
    replies = await send(authFrom, authPhone, '', { barcode: decoded, id: `j-${label}-${Date.now()}` });
  }
  const dbMs = Math.round(performance.now() - t1);
  const totalMs = Math.round(performance.now() - t0);

  const found = decoded !== null;
  process.stdout.write(`  ${label.padEnd(35)} decode=${decodeMs}ms  db+reply=${dbMs}ms  total=${totalMs}ms\n`);
  return { decodeMs, dbMs, totalMs, decoded, replies };
}

const jKnown = await measureFullDecode('Known barcode (raw)', knownRaw, KNOWN_CODE);
ok(jKnown.decoded === KNOWN_CODE, `J1: decoded known code correctly`);
ok(jKnown.dbMs < 50, `J1: DB lookup + reply < 50ms (actual: ${jKnown.dbMs}ms)`);

const jUnknown = await measureFullDecode('Unknown barcode (raw)', unknownRaw, UNKNOWN_CODE);
ok(jUnknown.decoded === UNKNOWN_CODE, `J2: decoded unknown code correctly`);
ok(jUnknown.dbMs < 50, `J2: DB lookup + reply < 50ms (actual: ${jUnknown.dbMs}ms)`);
ok(!jUnknown.replies[0]?.includes('اختر رقم المنتج'), `J2: no product list for unknown barcode`);

const jPhoto = await measureFullDecode('Known barcode (phone photo)', knownPhoto, KNOWN_CODE);
process.stdout.write(`  Photo decode: ${jPhoto.decodeMs}ms, DB: ${jPhoto.dbMs}ms, Total: ${jPhoto.totalMs}ms\n`);

// ─── Summary ─────────────────────────────────────────────────────────────────

section('Performance Summary');
process.stdout.write(`  Known barcode avg (bot only)    : ${knownAvg}ms\n`);
process.stdout.write(`  Unknown barcode avg (bot only)  : ${unknownAvg}ms\n`);
process.stdout.write(`  Full decode (known, raw)        : ${jKnown.totalMs}ms\n`);
process.stdout.write(`  Full decode (unknown, raw)      : ${jUnknown.totalMs}ms\n`);
process.stdout.write(`  Full decode (known, photo)      : ${jPhoto.totalMs}ms\n`);
process.stdout.write(`\n  KEY: Barcode not-found never triggers Fuzzy Search.\n`);
process.stdout.write(`  KEY: DB lookup is O(1) using UNIQUE index on products.code.\n`);

// ─── Teardown ────────────────────────────────────────────────────────────────

section('Teardown');
database.prepare('DELETE FROM products WHERE id = ?').run(testProduct.id);
deleteAuthorizedNumber(authNum.id);
database.close();

process.stdout.write('\nAll barcode-fast-path-test.mjs checks passed.\n');
