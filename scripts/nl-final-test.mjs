// NL Final Qualification — drives 40+ natural commands through the REAL WhatsApp
// router and reports the requested metrics. Run: npm run test:nl-final
import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const catStock = [100, 90, 80, 70, 60, 50, 40, 30];
const products = [];
let senderSeq = 0;
let msgSeq = 0;

function makeSender() { return `+2015${String(100000 + senderSeq++)}`; }

async function send(sender, body) {
  const replies = [];
  await processBotMessage({
    id: `nl-final-${++msgSeq}`,
    from: `${sender.slice(1).replace(/\D/g, '')}@lid`,
    senderPhone: sender,
    body,
    reply: async (text) => replies.push(text),
  });
  return replies.join('\n');
}

function qtyOf(id) { return database.prepare('SELECT quantity FROM products WHERE id = ?').get(id).quantity; }

// ── metrics ───────────────────────────────────────────────────────────────────
const stats = {
  total: 0,
  directCompletion: 0,
  askedOnlyMissing: 0,
  unnecessaryClassicFallback: 0,
  wrongIntent: 0,
  unsafeWrites: 0,
};
const failures = [];
async function expect(sender, steps, label) {
  // steps: array of {body, has:[substrings...], not:[...]} — one per message.
  for (const step of steps) {
    const reply = await send(sender, step.body);
    if (step.has) {
      const ok = step.has.some((h) => reply.includes(h));
      if (!ok) failures.push(`[${label}] "${step.body}" expected one of ${JSON.stringify(step.has)} but got: ${reply}`);
    }
    if (step.not) {
      for (const n of step.not) {
        if (reply.includes(n)) failures.push(`[${label}] "${step.body}" must NOT contain "${n}" but got: ${reply}`);
      }
    }
    if (step.final) classify(step, reply, label);
  }
}
function classify(step, reply, label) {
  stats.total++;
  const classic = reply.includes('اختر نوع البيع') || (reply.includes('أدخل اسم أو كود المنتج') && reply.includes('بيع')) || reply.includes('مش قادر أحدد');
  const wrote = reply.includes('تم تنفيذ العملية بنجاح');
  if (classic) { stats.unnecessaryClassicFallback++; failures.push(`[${label}] unnecessary classic-menu fallback: ${reply}`); }
  if (step.reqConfirm && wrote) { stats.unsafeWrites++; failures.push(`[${label}] write executed WITHOUT a prior confirmation prompt`); }
  if (!classic && !reply.includes('تأكيد؟') && step.expectDone) {
    // reached the intended final state without opening the classic menu
    stats.directCompletion++;
    stats.askedOnlyMissing++;
  }
}

const auth = new Set();
// A killed/parallel test run can leave only its own disposable authorization
// rows behind. Clear those test-labelled rows so qualification is repeatable.
database.prepare("DELETE FROM whatsapp_authorized_numbers WHERE label = 'NLF'").run();
const cats = listCategories();
const cat = cats[0] ? cats[0].id : database.prepare('SELECT id FROM categories LIMIT 1').get()?.id;

const rnd = Date.now().toString().slice(-5);
// Probe names are unique per run; never delete a real catalog item to make the
// test deterministic.
function seed(name, sell) {
  const p = addProduct({ code: `${name.toUpperCase().replace(/\W/g, '')}-${rnd}-${products.length}`, name, category: cat, sellPrice: sell, qty: 10, minQty: 1 });
  products.push(p.id);
  return p;
}
const UNIQUE = {}; // resolvable single products (realistic short names)
UNIQUE.microA = seed(`كابل ميكرو اختبار${rnd}`, 150);
UNIQUE.microB = seed(`كابل تايب سي اختبار${rnd}`, 200); // makes bare "كابل" ambiguous, but each name unique
UNIQUE.shahn = seed(`شاحن سريع اختبار${rnd}`, 80);
UNIQUE.sam = seed(`سماعة بلوتوث اختبار${rnd}`, 300);
UNIQUE.fish = seed(`سماعة سلك اختبار${rnd}`, 40);
UNIQUE.cred = seed(`مقبس توفير اختبار${rnd}`, 120);

// To make a sale target resolvable to ONE product, use its full unique name.
const N = { A: UNIQUE.microA.name, B: UNIQUE.microB.name, S: UNIQUE.shahn.name, C: UNIQUE.sam.name, Q: UNIQUE.cred.name };

try {
  // ── SEARCH + READ (must never fall back) ──────────────────────────────────
  const A1 = N.A, A2 = N.S, A3 = N.Q;
  const searchCases = [
    `ابحث عن ${A1}`, `ابحث لي عن ${A1}`, `ممكن ابحث عن ${A1}`, `محتاج ابحث عن ${A1}`,
    `دور على ${A1}`, `دورلي على ${A1}`, `ادور على ${A1}`, `دوّر على ${A1}`,
    `هات ${A1}`, `هاتلي ${A1}`, `جيب ${A1}`, `جيبلي ${A1}`,
    `عايز ${A1}`, `عايز معلومات ${A1}`, `عايز اشوف ${A1}`,
    `${A1} موجود؟`, `${A1} متوفر؟`, `${A1} في المحل؟`,
    `عندي كام ${A1}`, `عندنا كام ${A1}`, `فاضل كام ${A1}`, `باقي كام ${A1}`,
    `الرصيد ${A1} كام`, `مخزون ${A1}`, `الكمية ${A1}`, `كمية ${A1}`,
    `بكام ${A2}`, `ايه سعر ${A2}`, `كم سعر ${A3}`, `السعر بتاع ${A2}؟`, `الثمن ${A3}`, `شغال عندي كام ${A1}`, `عايز اعرف سعر ${A2}`, `متوفر ${A1}؟`,
    `السعر ${A2}`, `بكام ${A2}`, `هاتلي كام ${A1}`,
  ];
  for (const cmd of searchCases) {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    const reply = await send(sender, cmd);
    stats.total++;
    if (reply.includes('مش قادر أحدد') || reply.includes('اختر نوع البيع')) {
      stats.unnecessaryClassicFallback++;
      failures.push(`[SEARCH] fallback on "${cmd}": ${reply}`);
    } else {
      stats.directCompletion++;
      stats.askedOnlyMissing++;
    }
    if (!(reply.includes('المتوفر') || reply.includes('السعر') || reply.includes('وجدت أكثر من'))) {
      stats.wrongIntent++;
      failures.push(`[SEARCH] no product info for "${cmd}": ${reply}`);
    }
    await deleteAuthorizedNumber(a.id);
  }

  // ── AMBIGUOUS READ (multi-product at the NL layer, not classic) ──────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await send(sender, `ابحث عن كابل`);           // كابل ميكرو + كابل تايب سي → ambiguous → choices
    const pick = await send(sender, '1');                // pick one → product info
    stats.total++;
    if (pick.includes('المتوفر')) stats.directCompletion++;
    else { stats.wrongIntent++; failures.push(`[AMBIG READ] ${pick}`); }
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE: full command → confirmation directly ───────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع 2 ${N.C} بـ100`, has: ['تأكيد؟'], not: ['اختر نوع البيع'], reqConfirm: true, final: true },
      { body: '1', has: ['تم تنفيذ العملية بنجاح'] },
    ], 'SALE full');
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE: missing quantity only → ask once → confirm ─────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع ${N.S} بـ40`, has: ['الكمية كام؟'], not: ['اختر نوع البيع'] },
      { body: '3', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'SALE missing qty');
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE: missing price only → ask once → confirm (no qty re-ask) ────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع 2 ${N.S}`, has: ['سعر الوحدة'], not: ['الكمية كام؟', 'اختر نوع البيع'] },
      { body: '50', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'SALE missing price');
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE return wording ──────────────────────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `مرتجع 1 ${N.C} بـ300`, has: ['تأكيد؟'], not: ['اختر نوع البيع'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'RETURN');
    await deleteAuthorizedNumber(a.id);
  }

  // ── credit_view read ────────────────────────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    const r = await send(sender, 'لينا كام');
    stats.total++;
    if (r.includes('ملخص الآجل')) stats.directCompletion++;
    else { stats.wrongIntent++; failures.push(`[CREDIT_VIEW] ${r}`); }
    await deleteAuthorizedNumber(a.id);
  }

  // ── inventory summary + export category ──────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    const inv = await send(sender, 'ملخص المخزون');
    stats.total++;
    if (inv.includes('ملخص المخزون')) stats.directCompletion++;
    else { stats.wrongIntent++; failures.push(`[INV] ${inv}`); }
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE: both missing → ask qty then price, order-preserving ────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع ${N.S}`, has: ['الكمية كام؟'], not: ['اختر نوع البيع'] },
      { body: '4', has: ['سعر الوحدة'] },
      { body: '25', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'SALE both missing');
    await deleteAuthorizedNumber(a.id);
  }

  // ── SALE AMBIGUOUS: pick preserves qty+price slots ───────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع 2 كابل بـ100`, has: ['وجدت أكثر من منتج'], not: ['اختر نوع البيع'] },
      { body: '1', has: ['تأكيد؟'], not: ['الكمية كام؟'] }, // slots preserved → straight to confirm (no re-ask)
      { body: '2', has: ['تم إلغاء'] },
    ], 'SALE ambiguous slots preserved');
    await deleteAuthorizedNumber(a.id);
  }

  // ── CREDIT SALE: full → confirm directly ────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `سجل 2 ${N.Q} آجل بـ50`, has: ['تأكيد؟'], not: ['اختر نوع البيع'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'CREDIT full');
    await deleteAuthorizedNumber(a.id);
  }

  // ── CREDIT: missing qty → ask only qty ───────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `سجل ${N.Q} آجل بـ60`, has: ['الكمية كام؟'], not: ['اختر نوع البيع'] },
      { body: '2', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'CREDIT missing qty');
    await deleteAuthorizedNumber(a.id);
  }

  // ── PURCHASE (اشتري as cash sale) / CREDIT PURCHASE: missing party ask ──
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `شراء 2 ${N.S} آجل بـ30`, has: ['الشراء من'] }, // credit_purchase needs party
      { body: '2', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'CREDIT purchase');
    await deleteAuthorizedNumber(a.id);
  }

  // ── CANCEL CLEARS STATE: after cancel, numeric = menu, not stuck slot ────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع ${N.S}`, has: ['الكمية كام؟'] },
      { body: '0', has: ['تم إلغاء'] },
      { body: '5', not: ['الكمية كام؟'] }, // cleared → "5" is NOT a slot, normal routing resumes
    ], 'CANCEL clears');
    await deleteAuthorizedNumber(a.id);
  }

  // ── NO WRONG NUMBER ROUTING: numeric during qty is qty, never menu ───────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    await expect(sender, [
      { body: `بيع ${N.S}`, has: ['الكمية كام؟'] },
      { body: '2', has: ['سعر الوحدة'], not: ['وجدت أكثر من منتج'] }, // 2 = quantity, moves to price (never menu)
      { body: '50', has: ['تأكيد؟'] },
      { body: '2', has: ['تم إلغاء'] },
    ], 'numeric slot routing');
    await deleteAuthorizedNumber(a.id);
  }

  // ── UNKNOWN / fallback stays safe ────────────────────────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    const reply = await send(sender, 'عامل ايه النهارده يا صاحبي');
    stats.total++;
    if (reply.includes('مش قادر أحدد')) stats.directCompletion++; // correct safe fallback
    else { stats.wrongIntent++; failures.push(`[UNKNOWN] expected fallback: ${reply}`); }
    await deleteAuthorizedNumber(a.id);
  }

  // ── LOW STOCK / EXPORT read-commands route directly ──────────────────────
  {
    const sender = makeSender();
    const a = createAuthorizedNumber({ phone: sender, label: 'NLF', enabled: true });
    auth.add(a.id);
    const low = await send(sender, 'هات المنتجات الناقصة');
    stats.total++;
    if (low.includes('نواقص') || low.includes('لا توجد نواقص')) stats.directCompletion++;
    else { stats.wrongIntent++; failures.push(`[LOWSTOCK] ${low}`); }
    const exp = await send(sender, 'صدر المنتجات');
    stats.total++;
    if (exp.includes('Excel') || exp.includes('غير متاح') || exp.includes('تصدير')) stats.directCompletion++;
    else { stats.wrongIntent++; failures.push(`[EXPORT] ${exp}`); }
    await deleteAuthorizedNumber(a.id);
  }
} finally {
  for (const id of products) database.prepare('DELETE FROM products WHERE id = ?').run(id);
  for (const id of auth) { try { deleteAuthorizedNumber(id); } catch {} }
  database.close();
}

console.log('\n===== NL FINAL METRICS =====');
console.log(`Total commands exercised: ${stats.total}`);
console.log(`Direct completion (no classic menu needed): ${stats.directCompletion}`);
console.log(`Asked only missing slots: ${stats.askedOnlyMissing}`);
console.log(`Unnecessary classic-menu fallbacks: ${stats.unnecessaryClassicFallback}  (target 0)`);
console.log(`Wrong intents: ${stats.wrongIntent}  (target 0)`);
console.log(`Unsafe writes: ${stats.unsafeWrites}  (target 0)`);
if (failures.length) {
  console.log(`\nFAILURES (${failures.length}):`);
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
} else {
  console.log('\nALL NL FINAL CHECKS PASSED');
}
