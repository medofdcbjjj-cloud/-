// NLU interpreter unit tests — new API (outcome / entities.productQuery).
// run: npm run test:nl
import { interpretNaturalLanguage, writeIntents } from '../server/modules/whatsapp/nlu.js';

let pass = 0;
let fail = 0;
const failures = [];

function check(desc, actual, expected) {
  const ok = actual === expected;
  if (ok) pass++;
  else { fail++; failures.push(`FAIL: ${desc}\n       expected= ${expected}\n       actual  = ${actual}`); }
}

// ── intents (uses the new product_search label) ─────────────────────────────
check('price: بكام الشاحن', interpretNaturalLanguage('بكام الشاحن').intent, 'product_price');
check('price: عايز سعر ايفون', interpretNaturalLanguage('عايز سعر ايفون').intent, 'product_price');
check('qty: مخزون كيبل', interpretNaturalLanguage('مخزون كيبل').intent, 'product_quantity');
check('qty: الرصيد بقي كام', interpretNaturalLanguage('الرصيد بقي كام').intent, 'product_quantity');
check('qty: عندي كام شاحن', interpretNaturalLanguage('عندي كام شاحن').intent, 'product_quantity');
check('search: دور على سماعة', interpretNaturalLanguage('دور على سماعة').intent, 'product_search');
check('search: المنتج ده متوفر', interpretNaturalLanguage('المنتج ده متوفر').intent, 'product_search');
check('search affixed: هاتلي شاحن', interpretNaturalLanguage('هاتلي شاحن').intent, 'product_search');
check('search: شاحن موجود؟', interpretNaturalLanguage('شاحن موجود؟').intent, 'product_search');
check('barcode: الباركود 1234567', interpretNaturalLanguage('الباركود 1234567').intent, 'barcode_lookup');
check('low_stock: في نواقص', interpretNaturalLanguage('في نواقص').intent, 'low_stock');
check('low_stock: الناقصة', interpretNaturalLanguage('هات المنتجات الناقصة').intent, 'low_stock');
check('credit_view: لينا كام', interpretNaturalLanguage('لينا كام').intent, 'credit_view');
check('credit_view: اديون المديونية', interpretNaturalLanguage('اديون المديونية').intent, 'credit_view');
check('credit_sale: بيع آجل شاحن', interpretNaturalLanguage('بيع آجل شاحن').intent, 'credit_sale');
check('credit_purchase: شراء آجل كيبل', interpretNaturalLanguage('شراء آجل كيبل').intent, 'credit_purchase');
check('sale: بيع 2 شاحن', interpretNaturalLanguage('بيع 2 شاحن').intent, 'sale');
check('sale price: طلع 2 شاحن بسعر 300', interpretNaturalLanguage('طلع 2 شاحن بسعر 300').intent, 'sale');
check('sale order: بيع آجل must NOT be plain sale',
  interpretNaturalLanguage('بيع آجل سامسونج').intent !== 'sale', true);
check('return: مرتجع كيبل', interpretNaturalLanguage('مرتجع كيبل').intent, 'return');
check('export: صدّر المنتجات', interpretNaturalLanguage('صدّر المنتجات').intent, 'product_export');
check('export: نزل المنتجات اكسل', interpretNaturalLanguage('نزل المنتجات اكسل').intent, 'product_export');
check('export affixed: صدرلي المنتجات', interpretNaturalLanguage('صدرلي المنتجات').intent, 'product_export');
check('category_export: اكسل قسم الشواحن', interpretNaturalLanguage('اكسل قسم الشواحن').intent, 'category_export');
check('inventory: ملخص المخزون', interpretNaturalLanguage('ملخص المخزون').intent, 'inventory_summary');
check('help: ازاي بتشتغل', interpretNaturalLanguage('ازاي بتشتغل').intent, 'help');
check('none: اهلا', interpretNaturalLanguage('اهلا').intent, null);
check('unknown: عامل ايه النهارده', interpretNaturalLanguage('عامل ايه النهارده').outcome, 'unknown');

// ── entities: quantity / unitPrice / productQuery ───────────────────────────
{
  const p = interpretNaturalLanguage('بيع 2 شاحن type c');
  check('qty extraction: sale 2', p.entities.quantity, 2);
  check('productQuery extraction', p.entities.productQuery, 'شاحن type c');
  check('sale outcome ok', p.outcome, 'ok');
  check('sale confidence eligible', p.confidence >= 45, true);
}
{
  const p = interpretNaturalLanguage('بيع 3 قطعة سماعة بلوتوث');
  check('qty measure: 3 قطعة', p.entities.quantity, 3);
  check('productQuery strips measure', p.entities.productQuery === 'سماعة بلوتوث', true);
}
{
  const p = interpretNaturalLanguage('اخد 1 شاحن at 50 جنيه');
  check('unitPrice 50', p.entities.unitPrice, 50);
  check('credit qty 1', p.entities.quantity, 1);
}
{
  const p = interpretNaturalLanguage('بيع شاحن واحد');
  check('default qty null (asks, never guesses)', p.entities.quantity === null, true);
}
{
  const p = interpretNaturalLanguage('سجل 2 شاحن آجل');
  check('آجل stripped from productQuery', p.entities.productQuery, 'شاحن');
  check('credit_sale with qty', p.entities.quantity, 2);
  check('credit_sale outcome ok', p.outcome, 'ok');
}
{
  const p = interpretNaturalLanguage('شاحن 20 وات موجود؟');
  check('model number kept: 20 وات', p.entities.productQuery, 'شاحن 20 وات');
}

// ── write-intent gating: writes recognised as writes ─────────────────────────
for (const t of ['بيع 2 شاحن', 'مرتجع كيبل', 'بيع آجل سماعة', 'شراء آجل كيبل', 'اضف منتج']) {
  const p = interpretNaturalLanguage(t);
  check(`write gating: "${t}" -> ${p.intent}`, writeIntents.has(p.intent), true);
}

// ── typo / colloquial tolerance ──────────────────────────────────────────────
check('typo بييع', interpretNaturalLanguage('بييع 2 شاحن').intent, 'sale');
check('colloquial ضيف', interpretNaturalLanguage('ضيف منتج').intent, 'product_add');
check('mixed eng/ar: type c', interpretNaturalLanguage('بيع نوع سي').intent, 'sale');

// ── safety: unknown-only text must be unknown, never a guessed write ─────────
{
  const p = interpretNaturalLanguage('سلام من فضلك');
  check('unclear -> unknown', p.outcome, 'unknown');
  check('unclear -> null intent', p.intent === null, true);
  check('unclear -> NOT a write', writeIntents.has(p.intent), false);
}
{
  const p = interpretNaturalLanguage('بيع');
  check('bare sale word -> sale intent, asks quantity first', p.outcome, 'missing_parameter');
  check('bare sale -> missing quantity', p.missingParam, 'quantity');
}

// ── summary ──────────────────────────────────────────────────────────────────
console.log(`\nNLU tests: ${pass} passed, ${fail} failed`);
if (failures.length) console.log('\n' + failures.join('\n'));
if (fail > 0) process.exit(1);