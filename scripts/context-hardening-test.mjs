import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { conversationContextSnapshot } from '../server/modules/whatsapp/conversation-context.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const stamp = Date.now();
const category = listCategories()[0]?.id;
const products = [];
const authorizations = [];
const sequences = new Map();
const failures = [];
const assert = (condition, label) => {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
};

function setupProduct(suffix, offset) {
  const product = addProduct({
    code: String(stamp + offset).slice(0, 13),
    name: `سياقاختبار${String(stamp).slice(-6)} ${suffix}`,
    category,
    sellPrice: 100 + offset,
    qty: 10 + offset,
    minQty: 1,
  });
  products.push(product);
  return product;
}

function setupSender(offset) {
  const sender = `+2014${String(stamp + offset).slice(-7)}`;
  authorizations.push(createAuthorizedNumber({ phone: sender, label: `CONTEXT-TEST-${stamp}-${offset}`, enabled: true }));
  return sender;
}

async function send(sender, body = '', extras = {}) {
  const sequence = (sequences.get(sender) || 0) + 1;
  sequences.set(sender, sequence);
  const replies = [];
  await processBotMessage({
    id: `ctx-${stamp}-${sender}-${sequence}`,
    from: `${sender.slice(1)}@lid`,
    senderPhone: sender,
    body,
    reply: async (message) => replies.push(message),
    ...extras,
  });
  return replies.join('\n');
}

const productA = setupProduct('سين', 11);
const productB = setupProduct('صاد', 22);
const productC = setupProduct('عين', 33);
const senderA = setupSender(101);
const senderB = setupSender(202);
const senderC = setupSender(303);

try {
  const barcodeReply = await send(senderA, '', { barcode: productA.code });
  const barcodeContext = conversationContextSnapshot(senderA);
  assert(barcodeReply.includes(productA.name), 'barcode image/result resolves product');
  assert(barcodeContext?.lastResolvedProduct === productA.id && barcodeContext.source === 'barcode', 'barcode updates central conversation context');

  const contextualSale = await send(senderA, 'بيع واحد منه بـ١٠٠');
  assert(contextualSale.includes(productA.name) && contextualSale.includes('تأكيد؟'), 'بيع واحد منه uses barcode context');
  const quantityCorrection = await send(senderA, 'لا خليهم ٣');
  assert(quantityCorrection.includes('الكمية: 3') && quantityCorrection.includes('تأكيد؟'), 'pending quantity correction');
  const priceCorrection = await send(senderA, 'خلي السعر ١٢٠');
  assert(priceCorrection.includes('سعر الوحدة:') && priceCorrection.includes('١٢٠'), 'pending price correction');
  await send(senderA, '٢');

  await send(senderA, 'بحث');
  const choices = await send(senderA, `سياقاختبار${String(stamp).slice(-6)}`);
  assert(choices.includes('اختر رقم المنتج'), 'text search stores multiple results');
  await send(senderA, '٢');
  const selectedId = conversationContextSnapshot(senderA)?.lastResolvedProduct;
  const selected = products.find((item) => item.id === selectedId);
  const followUp = await send(senderA, 'عندي منه كام؟');
  assert(Boolean(selected) && followUp.includes(selected.name) && followUp.includes(String(selected.qty)), 'selection then quantity follow-up');

  await send(senderA, `ابحث عن ${productA.name}`);
  const newIntentFollowUp = await send(senderA, 'عندي منه كام؟');
  assert(newIntentFollowUp.includes(productA.name) && !newIntentFollowUp.includes(productB.name), 'new explicit search overrides old context');

  await Promise.all([
    send(senderA, `ابحث عن ${productA.name}`),
    send(senderB, `ابحث عن ${productB.name}`),
    send(senderC, `ابحث عن ${productC.name}`),
  ]);
  const isolated = await Promise.all([
    send(senderA, 'عندي منه كام؟'),
    send(senderB, 'عندي منه كام؟'),
    send(senderC, 'عندي منه كام؟'),
  ]);
  assert(isolated[0].includes(productA.name) && isolated[1].includes(productB.name) && isolated[2].includes(productC.name), 'three-chat context isolation');
  assert(!isolated[0].includes(productB.name) && !isolated[1].includes(productC.name), 'cross-chat context leak = 0');
} finally {
  for (const product of products) database.prepare('DELETE FROM products WHERE id = ?').run(product.id);
  for (const authorization of authorizations) deleteAuthorizedNumber(authorization.id);
  database.close();
}

if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure}`));
  process.exit(1);
}
console.log('CONVERSATION CONTEXT HARDENING PASSED');
