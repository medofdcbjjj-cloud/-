import { performance } from 'node:perf_hooks';
import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { conversationContextSnapshot } from '../server/modules/whatsapp/conversation-context.js';
import { interpretNaturalLanguage } from '../server/modules/whatsapp/nlu.js';
import { resolveProducts } from '../server/modules/products/product-search.resolver.js';

const stamp = Date.now();
const suffix = String(stamp).slice(-6);
const category = listCategories()[0].id;
const products = ['ميكرو', 'تايب سي', 'ايفون'].map((variant, index) => addProduct({
  code: `STRESS-${suffix}-${index}`,
  name: `كابل ${variant} ضغط${suffix}`,
  category,
  sellPrice: 100 + index,
  qty: 100,
  minQty: 5,
}));
const senders = [1, 2, 3].map((index) => `+2017${String(stamp + index).slice(-7)}`);
const authorizations = senders.map((phone, index) => createAuthorizedNumber({ phone, label: `STRESS-${suffix}-${index}`, enabled: true }));
const sequences = new Map();
const failures = [];
let messageCount = 0;
let totalNluMs = 0;
let totalResolverMs = 0;

function assert(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
}

async function send(sender, body, extras = {}) {
  const sequence = (sequences.get(sender) || 0) + 1;
  sequences.set(sender, sequence);
  const replies = [];
  messageCount += 1;
  await processBotMessage({
    id: `stress-${stamp}-${sender}-${sequence}`,
    from: `${sender.slice(1)}@lid`,
    senderPhone: sender,
    body,
    reply: async (message) => replies.push(message),
    ...extras,
  });
  return replies.join('\n');
}

try {
  for (let index = 0; index < 25; index += 1) {
    const product = products[index % products.length];
    const first = performance.now();
    interpretNaturalLanguage(`عندي كام ${product.name}`);
    totalNluMs += performance.now() - first;
    const second = performance.now();
    resolveProducts(product.name, { mode: 'read' });
    totalResolverMs += performance.now() - second;
    await send(senders[0], `ابحث عن ${product.name}`);
    const followUp = await send(senders[0], 'عندي منه كام؟');
    assert(followUp.includes(product.name), `continuous context ${index + 1}`);
  }
  assert(sequences.get(senders[0]) === 50, '50 continuous messages on one chat without reset');

  const parallel = await Promise.all(senders.map(async (sender, senderIndex) => {
    const product = products[senderIndex];
    const outputs = [];
    for (let index = 0; index < 20; index += 1) {
      outputs.push(await send(sender, index % 2 === 0 ? `ابحث عن ${product.name}` : 'سعره كام؟'));
    }
    return { product, outputs, context: conversationContextSnapshot(sender) };
  }));
  assert(parallel.every(({ product, context }) => context?.lastResolvedProduct === product.id), 'three parallel chats preserve isolated context');
  assert(parallel.every(({ product, outputs }) => outputs.every((output) => !products.some((other) => other.id !== product.id && output.includes(other.name)))), 'cross-chat context leak = 0');

  const barcode = await send(senders[0], '', { barcode: products[0].code });
  const contextual = await send(senders[0], 'بيع واحد منه بمية');
  assert(barcode.includes(products[0].name) && contextual.includes(products[0].name) && contextual.includes('تأكيد'), 'barcode to contextual sale follow-up');
  const corrected = await send(senders[0], 'لا خليهم ٢');
  assert(corrected.includes('الكمية: 2'), 'pending conversational correction under stress');
  await send(senders[0], '0');

  const typo = await send(senders[1], `ابحث عن كابل mciro ضغط${suffix}`);
  assert(typo.includes(products[0].name), 'typo tolerance under stress');
  const unknown = await send(senders[2], 'الجو جميل النهارده');
  assert(unknown.includes('مش قادر أحدد'), 'unknown input fails safely');
  assert(messageCount >= 115, '100+ WhatsApp/NL messages exercised');
} finally {
  for (const product of products) database.prepare('DELETE FROM products WHERE id = ?').run(product.id);
  for (const authorization of authorizations) deleteAuthorizedNumber(authorization.id);
  database.close();
}

console.log(JSON.stringify({ messageCount, nluAverageMs: totalNluMs / 25, resolverAverageMs: totalResolverMs / 25 }));
if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure}`));
  process.exit(1);
}
console.log('FINAL CONVERSATION STRESS TEST PASSED');
