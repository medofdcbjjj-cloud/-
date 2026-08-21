// Repro: run target messages through the REAL WhatsApp routing + NLU trace.
// Run: node scripts/repro-nl.mjs
import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { interpretNaturalLanguage } from '../server/modules/whatsapp/nlu.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const owner = '+201099911188';
let seq = 0;
let auth = null;
const created = [];

const CASES = [
  ['عندي كام شاحن', 'product_quantity'],
  ['عندنا كام شاحن', 'product_quantity'],
  ['هاتلي شاحن', 'product_search'],
  ['دورلي على شاحن', 'product_search'],
  ['شاحن موجود؟', 'product_search'],
  ['شاحن 20 وات موجود؟', 'product_search'],
  ['كام كابل تايب سي موجود', 'product_quantity'],
  ['هات كمية كابل تايب سي', 'product_quantity'],
  ['عايز اعرف كمية الشواحن', 'product_quantity'],
  ['هات المنتجات الناقصة', 'low_stock'],
  ['ايه المنتجات الناقصة', 'low_stock'],
  ['صدر المنتجات', 'product_export'],
  ['صدرلي المنتجات', 'product_export'],
  ['صدر قسم الكابلات', 'category_export'],
  ['بيع 2 شاحن', 'sale'],
  ['طلع 2 شاحن بسعر 300', 'sale'],
  ['سجل 2 شاحن آجل', 'credit_sale'],
  ['عامل ايه النهارده', 'unknown'],
];

async function send(body, ix) {
  const replies = [];
  await processBotMessage({
    id: `repro-${ix}-${++seq}`,
    from: `${String(ix).padStart(5, '9')}@lid`,
    senderPhone: casePhone(ix),
    body,
    reply: async (t) => replies.push(t),
  });
  return replies;
}

function casePhone(ix) {
  return `+201099911${String(ix).padStart(3, '0')}`;
}

try {
  const cat = listCategories()[0].id;
  for (const n of ['شاحن', 'شاحن 20 وات', 'كابل تايب سي', 'سماعة']) {
    created.push(addProduct({ code: `REPRO-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: n, category: cat, sellPrice: 50, qty: 5, minQty: 1 }).id);
  }
  const catLabel = listCategories().find((c) => c.id === cat).label;
  for (let i = 0; i < CASES.length; i++) {
    const existing = database.prepare("SELECT id FROM whatsapp_authorized_numbers WHERE phone = ?").get(casePhone(i));
    if (existing) deleteAuthorizedNumber(existing.id);
  }
  auth = [];
  for (let i = 0; i < CASES.length; i++) {
    auth.push(createAuthorizedNumber({ phone: casePhone(i), label: `NL repro ${i}`, enabled: true }));
  }

  console.log('msg | expected | parsed.intent | conf | productsQuery | resolution | firstReply');
  let fallback = 0; let total = 0; let correct = 0; let wrong = 0;
  for (const [msg, exp] of CASES) {
    total++;
    const trace = interpretNaturalLanguage(msg);
    const replies = await send(msg, CASES.indexOf(CASES.find(([m]) => m === msg)));
    const firstReply = replies[0] || '';
    const isFallback = firstReply.includes('لم أتعرف') || firstReply.includes('لم يتم العثور');
    if (isFallback) fallback++;
    // expected vs actual intent (core-command cases like بيع handled classically)
    const got = trace.intent;
    const ok = exp === 'unknown' ? got === null : got === exp || (exp === 'sale' && got === 'sale');
    if (ok) correct++; else wrong++;
    console.log(
      `[${msg}] exp=${exp} got=${got} conf=${trace.confidence} q="${trace.entities?.productQuery || ''}" => ${firstReply.slice(0, 60)}`,
    );
  }
  console.log(`\nTOTAL=${total} CORRECT_INTENT=${correct} WRONG_INTENT=${wrong} FALLBACK_REPLY=${fallback}`);
} finally {
  for (const id of created) database.prepare('DELETE FROM products WHERE id = ?').run(id);
  for (const a of auth) if (a) deleteAuthorizedNumber(
    typeof a === 'number' || typeof a === 'string' ? a : a.id
  );
  database.close();
}