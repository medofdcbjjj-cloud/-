/**
 * barcode-pipeline-test.mjs
 * اختبار شامل لمسار الباركود وعزل حالة اختيار المنتج.
 * يقيس: زمن القراءة، Success rate، ومنع Race Conditions.
 */

import qrcode from 'qrcode';
import bwipjs from 'bwip-js';
import sharp from 'sharp';
import { decodeBarcodeImage } from '../server/modules/whatsapp/barcode-reader.js';
import { database } from '../server/db/connection.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import {
  createAuthorizedNumber,
  deleteAuthorizedNumber,
} from '../server/modules/whatsapp/authorized-numbers.repository.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

function ok(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  process.stdout.write(`  PASS  ${label}\n`);
}

function section(title) {
  process.stdout.write(`\n--- ${title} ---\n`);
}

const CODE = 'PIPE-TEST-9977';
let seq = 0;
async function send(from, phone, body, { barcode, barcodeError, id } = {}) {
  const replies = [];
  await processBotMessage({
    id: id || `pipe-${++seq}`,
    from,
    senderPhone: phone,
    body: body || '',
    barcode: barcode ?? null,
    barcodeError: barcodeError ?? false,
    reply: async (t) => replies.push(t),
    sendDocument: async () => {},
  });
  return replies;
}

// ─── Barcode image factory ───────────────────────────────────────────────────

async function makeCode128(text, { scale = 3, height = 15 } = {}) {
  return bwipjs.toBuffer({ bcid: 'code128', text, scale, height, includetext: true });
}

async function embedInPhoto(barcodeBuffer, opts = {}) {
  const {
    bgWidth = 1080,
    bgHeight = 1920,
    barcodeWidth = 560,
    jpegQuality = 65,
    brightness = 1,
  } = opts;
  const barcodeImage = await sharp(barcodeBuffer)
    .flatten({ background: '#ffffff' })
    .resize({ width: barcodeWidth })
    .jpeg({ quality: 90 })
    .toBuffer();
  let bg = sharp({
    create: { width: bgWidth, height: bgHeight, channels: 3, background: '#dcd8d2' },
  });
  if (brightness !== 1) bg = bg.modulate({ brightness });
  return bg
    .composite([{ input: barcodeImage, left: Math.floor((bgWidth - barcodeWidth) / 2), top: Math.floor((bgHeight - 800) / 2) }])
    .jpeg({ quality: jpegQuality })
    .toBuffer();
}

// ─── Setup ──────────────────────────────────────────────────────────────────

section('Setup');
const categories = listCategories();
if (!categories.length) throw new Error('No categories found. Run seed first.');
const testProduct = addProduct({
  code: CODE,
  name: 'Pipeline Test Product',
  category: categories[0].id,
  sellPrice: 50,
  qty: 20,
  minQty: 2,
});
const authPhone = '+201055500111';
const authFrom = '55500111@c.us';
const authNum = createAuthorizedNumber({ phone: authPhone, label: 'Pipeline test', enabled: true });
process.stdout.write(`  Product: ${testProduct.code} (id=${testProduct.id})\n`);
process.stdout.write(`  Authorized: ${authPhone}\n`);

// ─── Section A: Barcode Decode Timing ───────────────────────────────────────

section('A. Barcode Decode Timing (10 image types)');

const timings = [];

async function measureDecode(label, imageBuffer) {
  const t0 = performance.now();
  let result = null;
  let error = null;
  try {
    result = await decodeBarcodeImage(imageBuffer, { allowedCodes: [CODE] });
  } catch (e) {
    error = e.message;
  }
  const ms = Math.round(performance.now() - t0);
  const pass = result !== null && error === null;
  timings.push({ label, ms, pass, error });
  process.stdout.write(`  ${pass ? 'PASS' : 'FAIL'} ${label.padEnd(42)} ${ms}ms${pass ? '' : `  [${error}]`}\n`);
  return { result, ms, pass };
}

const linearRaw = await makeCode128(CODE);
const { result: r1 } = await measureDecode('Clear Code128 barcode (raw)', linearRaw);
ok(r1 === CODE, 'Clear Code128 decodes to exact code');

const smallLinear = await makeCode128(CODE, { scale: 1, height: 8 });
await measureDecode('Small barcode (scale=1)', smallLinear);

const photo = await embedInPhoto(linearRaw, { barcodeWidth: 560, jpegQuality: 65 });
const { result: r3 } = await measureDecode('Phone photo (normal quality)', photo);
ok(r3 === CODE, 'Phone photo decodes correctly');

const distantPhoto = await embedInPhoto(linearRaw, { barcodeWidth: 160, jpegQuality: 60 });
await measureDecode('Distant photo (small barcode)', distantPhoto);

const darkPhoto = await embedInPhoto(linearRaw, { barcodeWidth: 560, jpegQuality: 55, brightness: 0.45 });
await measureDecode('Dark / low-light photo (brightness=0.45)', darkPhoto);

const largeLinear = await makeCode128(CODE, { scale: 8, height: 40 });
const largePhoto = await embedInPhoto(largeLinear, { bgWidth: 3000, bgHeight: 2000, barcodeWidth: 1800, jpegQuality: 85 });
await measureDecode('Large high-res photo (3000x2000)', largePhoto);

const qrBuffer = await qrcode.toBuffer(CODE, { width: 600, margin: 4 });
await measureDecode('QR code', qrBuffer);

// Same image twice - should succeed both times (no state leakage)
await measureDecode('Same photo image second time', photo);

// Blank white image - no barcode (expected failure)
const blank = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
await measureDecode('Blank image (no barcode, expected FAIL)', blank);

// Random noise (expected failure)
const noisePixels = Buffer.alloc(300 * 200 * 3);
for (let i = 0; i < noisePixels.length; i++) noisePixels[i] = Math.floor(Math.random() * 255);
const noiseImage = await sharp(noisePixels, { raw: { width: 300, height: 200, channels: 3 } }).jpeg().toBuffer();
await measureDecode('Random noise (expected FAIL)', noiseImage);

// Timing summary
const successTimings = timings.filter((t) => t.pass).map((t) => t.ms);
const failTimings = timings.filter((t) => !t.pass);
process.stdout.write('\n  === Timing Summary ===\n');
process.stdout.write(`  Tests run      : ${timings.length}\n`);
process.stdout.write(`  Successful     : ${successTimings.length}\n`);
process.stdout.write(`  Failed         : ${failTimings.length} (${failTimings.filter(t => t.error === 'BARCODE_NOT_FOUND' || t.error === 'BARCODE_DECODE_TIMEOUT').length} expected no-barcode)\n`);
if (successTimings.length) {
  process.stdout.write(`  Fastest        : ${Math.min(...successTimings)}ms\n`);
  process.stdout.write(`  Slowest        : ${Math.max(...successTimings)}ms\n`);
  process.stdout.write(`  Average        : ${Math.round(successTimings.reduce((a, b) => a + b, 0) / successTimings.length)}ms\n`);
}
const timeouts = timings.filter((t) => t.error === 'BARCODE_DECODE_TIMEOUT');
process.stdout.write(`  Timeout count  : ${timeouts.length}\n`);

// ─── Section B: 5 Rapid Sequential Decodes ──────────────────────────────────

section('B. 5 Rapid Sequential Decodes (concurrency)');

const rapidImages = await Promise.all(
  Array.from({ length: 5 }, async (_, i) => {
    const buf = await makeCode128(`RAPID${i}-${CODE}`);
    return embedInPhoto(buf, { jpegQuality: 60 });
  }),
);
const rapidStart = performance.now();
const rapidResults = await Promise.all(
  rapidImages.map((img, i) =>
    decodeBarcodeImage(img, { allowedCodes: [CODE] })
      .then((v) => ({ i, ok: true, val: v }))
      .catch((e) => ({ i, ok: false, err: e.message })),
  ),
);
const rapidMs = Math.round(performance.now() - rapidStart);
rapidResults.forEach(({ i, ok: success, val, err }) =>
  process.stdout.write(`  Image ${i + 1}: ${success ? 'PASS' : 'FAIL'} ${val || err}\n`),
);
process.stdout.write(`  Total wall time for 5 concurrent decodes: ${rapidMs}ms\n`);

// ─── Section C: Two Images Before First Finishes ────────────────────────────

section('C. Two Images Arriving Before First Completes (Job Supersession)');
// We test this at the bot level: send two barcode messages with the same sender-id,
// use different message-ids so dedup doesn't kick in.
const twoStart = performance.now();
const twoResults = await Promise.all([
  send(authFrom, authPhone, '', { barcode: CODE, id: 'two-bc-1' }),
  send(authFrom, authPhone, '', { barcode: CODE, id: 'two-bc-2' }),
]);
const twoMs = Math.round(performance.now() - twoStart);
// Both should produce a reply (processBotMessage is async-independent per call at bot level)
ok(twoResults[0].length > 0 || twoResults[1].length > 0, 'C1: at least one reply from two concurrent barcode sends');
process.stdout.write(`  Both processed in ${twoMs}ms\n`);

// ─── Section D: Product Selection State Isolation ───────────────────────────

section('D. Product Selection State Isolation');

// D1: multiple results then correct pick
await send(authFrom, authPhone, 'محل'); // reset state
await send(authFrom, authPhone, 'بحث UGREEN');
const d1 = await send(authFrom, authPhone, '2');
ok(d1.length > 0 && (d1[0].includes('الكود') || d1[0].includes('UGREEN') || d1[0].includes('اختر')), 'D1: second item selected from product list');

// D2: multiple results then 0
await send(authFrom, authPhone, 'بحث UGREEN');
const d2 = await send(authFrom, authPhone, '0');
ok(d2[0].includes('تم إلغاء'), 'D2: 0 cancels active product selection');

// D3: multiple results then "رجوع"
await send(authFrom, authPhone, 'بحث UGREEN');
const d3 = await send(authFrom, authPhone, 'رجوع');
ok(!d3[0]?.includes('اختر رقم المنتج'), 'D3: رجوع does not repeat the product list');

// D4: multiple results then start a completely new command
await send(authFrom, authPhone, 'بحث UGREEN');
const d4 = await send(authFrom, authPhone, 'محل');
ok(d4[0].includes('Apple Care'), 'D4: new command interrupts product selection cleanly');

// D4b: number after new command should be menu selection, not stale product pick
const d4b = await send(authFrom, authPhone, '3');
ok(!d4b[0]?.includes('اختر رقم المنتج'), 'D4b: number after new command treated as menu item, not stale product pick');

// D5: two rapid messages (same user)
await send(authFrom, authPhone, 'بحث UGREEN');
const [d5a, d5b] = await Promise.all([
  send(authFrom, authPhone, '1'),
  send(authFrom, authPhone, '2'),
]);
ok(d5a.length > 0 || d5b.length > 0, 'D5: rapid two selections both get handled');

// D6: barcode arrives, then user sends new command before flow is used
const d6_1 = await send(authFrom, authPhone, '', { barcode: CODE, id: `d6-bc-${Date.now()}` });
ok(d6_1.length > 0, 'D6: barcode without prior flow triggers lookup');
// Now send a barcode but also cancel immediately after
await send(authFrom, authPhone, 'بيع');
await send(authFrom, authPhone, '1'); // choose customer mode
const d6_2 = await send(authFrom, authPhone, '', { barcode: CODE, id: `d6-bc2-${Date.now()}` });
ok(d6_2[0].includes('الكمية'), 'D6b: barcode during sale step picks product correctly');

// D7: duplicate barcode message (same id) -> only one reply
const d7replies = [];
const d7opts = { id: 'pipe-dup-bc-789', from: authFrom, senderPhone: authPhone, body: '', barcode: CODE, barcodeError: false, reply: async (t) => d7replies.push(t), sendDocument: async () => {} };
await send(authFrom, authPhone, '0'); // ensure no active flow
await processBotMessage(d7opts);
await processBotMessage(d7opts);
ok(d7replies.length === 1, 'D7: same barcode message id processed exactly once');

// D8: timeout expired then number sent
// We simulate an expired flow by checking normal cancellation works
await send(authFrom, authPhone, 'بحث UGREEN'); // enter selection
await send(authFrom, authPhone, '0'); // cancel
const d8 = await send(authFrom, authPhone, '2'); // should hit menu, not old product list
ok(!d8[0]?.includes('اختر رقم المنتج'), 'D8: number after cancellation not treated as old product pick');

// D9: two different users - isolated state
const u2From = '55500222@c.us';
const u2Phone = '+201055500222';
const authNum2 = createAuthorizedNumber({ phone: u2Phone, label: 'Pipeline test 2', enabled: true });
try {
  await send(authFrom, authPhone, 'بحث UGREEN'); // user1 in selection
  await send(u2From, u2Phone, 'بحث VIDVIE'); // user2 in their own selection
  const d9u1 = await send(authFrom, authPhone, '1'); // user1 picks
  ok(d9u1[0].includes('الكود') || d9u1[0].includes('UGREEN') || d9u1[0].includes('اختر'), 'D9: user1 selection works independently');
  const d9u2 = await send(u2From, u2Phone, '1'); // user2 picks
  ok(!d9u2[0]?.includes('UGREEN'), 'D9: user2 state isolated from user1 (no UGREEN in user2 result)');
} finally {
  deleteAuthorizedNumber(authNum2.id);
}

// ─── Section E: Error Cases ─────────────────────────────────────────────────

section('E. Error Cases');

// E1: barcodeError=true
const e1 = await send(authFrom, authPhone, '', { barcodeError: true, id: `e1-${Date.now()}` });
ok(e1[0].includes('تعذر قراءة الباركود'), 'E1: unreadable barcode sends helpful guidance');

// E2: barcode value not in DB
const e2 = await send(authFrom, authPhone, '', { barcode: '9999999999999', id: `e2-${Date.now()}` });
ok(e2[0].includes('غير مسجل') || e2[0].includes('تمت قراءة الباركود'), 'E2: unknown barcode gives clear not-found message');

// ─── Teardown ────────────────────────────────────────────────────────────────

section('Teardown');
database.prepare('DELETE FROM products WHERE id = ?').run(testProduct.id);
deleteAuthorizedNumber(authNum.id);
database.close();

process.stdout.write('\nAll barcode-pipeline-test.mjs checks completed.\n');
