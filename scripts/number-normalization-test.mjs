import { normalizeDigits, normalizeNumberText } from '../server/lib/number-normalization.js';
import { interpretNaturalLanguage } from '../server/modules/whatsapp/nlu.js';
import { resolveProducts } from '../server/modules/products/product-search.resolver.js';
import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
const toArabic = (value) => String(value).replace(/\d/g, (digit) => arabicDigits[Number(digit)]);
const failures = [];
const pass = (condition, label) => {
  if (!condition) failures.push(label);
  else console.log(`PASS ${label}`);
};

pass(normalizeDigits('٠١٢٣٤٥٦٧٨٩') === '0123456789', 'Arabic-Indic digits');
pass(normalizeDigits('۰۱۲۳۴۵۶۷۸۹') === '0123456789', 'Persian digits');
pass(normalizeDigits('١0٠') === '100' && normalizeDigits('1٠0') === '100', 'mixed digits');
pass(normalizeDigits('123') === '123', 'English digits unchanged');
pass(normalizeNumberText('١٢٫٥٠') === '12.50', 'Arabic decimal separator');
pass(normalizeNumberText('١٬٠٠٠') === '1000', 'Arabic thousands separator');

const parsed = interpretNaturalLanguage('بيع ٢ كابل ميكرو بـ١٠٠');
pass(parsed.original === 'بيع ٢ كابل ميكرو بـ١٠٠', 'NLU preserves raw original');
pass(parsed.intent === 'sale', 'Arabic natural sale intent');
pass(parsed.entities.quantity === 2, 'Arabic natural quantity');
pass(parsed.entities.unitPrice === 100, 'Arabic natural price');
pass(parsed.entities.productQuery === 'كابل ميكرو', 'Arabic natural product query');
const decimal = interpretNaturalLanguage('بيع ٢ كابل ميكرو بـ١٢٫٥٠');
pass(decimal.entities.unitPrice === 12.5, 'Arabic decimal price parsing');

const stamp = Date.now();
const codeA = String(stamp).slice(0, 13);
const codeB = String(stamp + 1).slice(0, 13);
const prefix = `رقمنةاختبار${String(stamp).slice(-6)}`;
const sender = `+2015${String(stamp).slice(-7)}`;
const products = [];
let authorization = null;
let sequence = 0;
let unsafeWrites = 0;
let wrongNumericRouting = 0;

async function send(body) {
  const replies = [];
  await processBotMessage({
    id: `digits-${stamp}-${++sequence}`,
    from: `${sender.slice(1)}@lid`,
    senderPhone: sender,
    body,
    reply: async (message) => replies.push(message),
  });
  return replies.join('\n');
}

try {
  authorization = createAuthorizedNumber({ phone: sender, label: `DIGITS-TEST-${stamp}`, enabled: true });
  const category = listCategories()[0]?.id;
  const productA = addProduct({ code: codeA, name: `${prefix} سين`, category, sellPrice: 75, qty: 20, minQty: 1 });
  const productB = addProduct({ code: codeB, name: `${prefix} صاد`, category, sellPrice: 80, qty: 20, minQty: 1 });
  products.push(productA.id, productB.id);

  const arabicCode = toArabic(codeA);
  const exact = resolveProducts(arabicCode);
  pass(exact.product?.id === productA.id, 'Arabic numeric product code exact lookup');

  await send('بحث');
  const barcodeReply = await send(arabicCode);
  pass(barcodeReply.includes(productA.name), 'Arabic barcode/text-code flow');

  await send('بحث');
  const choices = await send(prefix);
  const ranked = resolveProducts(prefix).matches;
  pass(choices.includes('اختر رقم المنتج'), 'product choices opened');
  const selectedReply = await send('٢');
  pass(Boolean(ranked[1]) && selectedReply.includes(ranked[1].name), 'Arabic product selection');

  const before = database.prepare('SELECT quantity FROM products WHERE id = ?').get(productA.id).quantity;
  const review = await send(`بيع ٢ ${productA.name} بـ١٠٠`);
  const beforeConfirm = database.prepare('SELECT quantity FROM products WHERE id = ?').get(productA.id).quantity;
  if (beforeConfirm !== before) unsafeWrites += 1;
  pass(review.includes('تأكيد؟') && beforeConfirm === before, 'Arabic natural sale waits for confirmation');
  const cancelled = await send('٢');
  pass(cancelled.includes('تم إلغاء'), 'Arabic cancellation confirmation');

  await send(`بيع ٢ ${productA.name} بـ١٠٠`);
  const confirmed = await send('١');
  const afterConfirm = database.prepare('SELECT quantity FROM products WHERE id = ?').get(productA.id).quantity;
  pass(confirmed.includes('تم تنفيذ العملية بنجاح') && afterConfirm === before - 2, 'Arabic confirmation executes once');

  const slotPrompt = await send(`بيع ${productB.name} بـ١٠٠`);
  pass(slotPrompt.includes('الكمية كام؟'), 'Arabic-price slot filling asks only quantity');
  const slotReview = await send('٢');
  pass(slotReview.includes('تأكيد؟'), 'Arabic quantity fills pending slot');
  await send('٢');

  const menu = await send('محل');
  const classic = await send('١');
  pass(menu.length > 0 && !classic.includes('رقم الاختيار غير صحيح'), 'Arabic classic menu selection');
  await send('٠');

  const unrelated = await send('٩٩');
  if (unrelated.includes('وجدت أكثر من منتج')) wrongNumericRouting += 1;
  pass(!unrelated.includes('وجدت أكثر من منتج'), 'no product selection outside numeric context');
} finally {
  database.prepare("DELETE FROM operations WHERE product_id IN (?, ?) AND source = 'whatsapp'").run(products[0] || '', products[1] || '');
  for (const id of products) database.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (authorization) deleteAuthorizedNumber(authorization.id);
  database.close();
}

console.log(`Wrong numeric routing: ${wrongNumericRouting}`);
console.log(`Unsafe writes: ${unsafeWrites}`);
if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure}`));
  process.exit(1);
}
console.log('NUMBER NORMALIZATION TESTS PASSED');
