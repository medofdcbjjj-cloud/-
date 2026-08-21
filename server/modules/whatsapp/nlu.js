import { normalizeConversationNumbers } from '../../lib/number-normalization.js';

// ── Natural-Language understanding for the WhatsApp bot ──────────────────────
// Architecture:
//   1) 3-layer normalization  original → intentNorm (keyword matching) / termNorm (product).
//   2) Contextual intent classifier: prioritized Arabic/Egyptian feature signals,
//      disambiguating ركام" between count (quantity) and price (بكام/سعر).
//   3) Entity extraction fully separated from intent: quantity, unit price,
//      product query, party type.
//   4) Outcome classification: ok | unknown | missing_parameter.
// Pure parser: never writes to the DB, returns structured intents only. An external
// AI may be layered on as a read-only extractor later; this offline parser is the
// default and never a single point of failure. The product resolver (searchProduct)
// lives in the bot, NOT here.

const PUNCT = /[؟?،,؛;:!()'"«»“”…\-–_/\\[\]{}]/g;
const DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g; // wasla/tatweel + harakat

// intentNorm: aggressive only for MATCHING (alef + ه/ي coalescing), never for products
function kwNormalize(s) {
  return normalizeConversationNumbers(String(s))
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(PUNCT, ' ')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// termNorm: preserves أسماء المنتجات (only alif coalescing + digit/punct cleanup), no ه/ي rewriting
function termNormalize(s) {
  return normalizeConversationNumbers(String(s))
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(PUNCT, ' ')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// token-level "stem" match: token === stem OR token starts with stem (Egyptian
// affixed forms: هاتلي, صدرلي, دورلي). Stems are normalized (ه/ي coalescing) so a
// literal ة/ى rule still matches the ه/ي-form tokens. Result = matched stem.
function stemMatch(token, stems) {
  for (const raw of stems) {
    const stem = kwNormalize(raw);
    if (stem.length >= 2 && (token === stem || token.startsWith(stem))) return stem;
  }
  return null;
}

function anyStem(tokens, stems) {
  return tokens.some((t) => stemMatch(t, stems) !== null || (t.startsWith('ال') && stemMatch(stripAl(t), stems) !== null));
}

const STEMS = {
  quantityQW: ['كميه', 'كمية', 'فاضل', 'باقي', 'كم عدد', 'مخزون', 'المخزون', 'رصيد', 'الرصيد'],
  priceWords: ['بكام', 'بكمي', 'بكم', 'سعر', 'بسعر', 'تمن', 'الثمن'],
  sale: ['بيع', 'بييع', 'بعت', 'تبيع', 'اطلع', 'طلع', 'تطلع', 'بشتري', 'اشتري', 'تشتراه', 'خلعه'],
  purchase: ['شراء', 'اشتري', 'بشتري', 'بتبيع لي'],
  returnS: ['مرتجع', 'استرجاع', 'رجع', 'ترجيع', 'رجاع'],
  lowStock: ['نواقص', 'ناقص', 'الناقصة', 'اللي قرب يخلص', 'قربت تخلص', 'خلص', 'رصيد ضعيف'],
  exportS: ['صدر', 'صدّر', 'نزل', 'اطبع', 'ابعت', 'اكسل', 'شيت', 'تصدير'],
  summarize: ['ملخص', 'احصاء', 'إحصاء', 'تقرير', 'عدد المنتجات', 'كم منتج'],
  add: ['اضف', 'أضف', 'ضيف', 'أضيف', 'منتج جديد', 'سجل منتج'],
  barcode: ['باركود', 'الباركود', 'كود', 'سكان', 'إسكان'],
  lookupVerb: ['هات', 'دور', 'جيب', 'عايز', 'عاوز', 'اكرز', 'جيبلي', 'هاتلي', 'ابحث', 'بحث', 'البحث', 'افتح', 'ادور', 'دوّر', 'دوور', 'فحص', 'افحص'],
  availability: ['موجود', 'متوفر', 'مش موجود', 'بيافع', 'المحل', 'فيه', 'في'],
  creditView: ['لينا', 'علينا', 'مديونيه', 'المديونيه', 'ديون', 'المستحق', 'استحقاق'],
  partySupplier: ['مورد', 'المورد', 'موردين'],
  partyCustomer: ['عميل', 'العميل', 'كاش', 'العملاء'],
  measure: ['قطعه', 'قطعة', 'وحده', 'وحدة', 'حبه', 'حبة', 'اج'],
  help: ['محل', 'مساعدة', 'اوامر', 'أوامر', 'القائمه', 'ازاي', 'بتشتغل', 'تعليمات'],
  searchPronoun: ['عندك', 'عندي', 'عندنا'],
};

// Include common quantity wording that is not covered by the original stem list.
STEMS.quantityQW.push('\u0639\u062f\u062f', '\u0643\u0645\u064a\u0629');

// tokens removed from the product query (filler/verbs/prepositions/question words)
const EXACT_FILLER = new Set([
  'هات', 'هاتلي', 'اديني', 'جيب', 'جيبلي', 'دور', 'دورلي', 'علي', 'على', 'من', 'في', 'فة',
  'عايز', 'عاوز', 'اعرف', 'احتاج', 'محتاج', 'محل', 'ابعت', 'صدر', 'صدّر', 'صدرلي', 'نزل',
  'اطبع', 'اكسل', 'excel', 'شيت', 'المنتجات', 'منتجات', 'المنتج', 'منتج', 'قسم', 'القسم',
  'الناقصه', 'الناقصة', 'نواقص', 'كام', 'كميه', 'كمية', 'موجود', 'موجوده', 'متوفر', 'بكام',
  'سعر', 'بسعر', 'السر', 'شهر', 'ببيع', 'بيع', 'بييع', 'اطلع', 'طلع', 'تطلع', 'سجل',
  'واحد', 'واحده', 'الاتنين', 'شحن', 'عندي', 'عندنا', 'عندك', 'اللي', 'ايه', 'ليه', 'لا', 'يا',
  'اريد', 'ها', 'هيا', 'استفسر', 'احتتاج', 'بتاع', 'ده', 'دي', 'دا', 'كده', 'كده',
  'آجل', 'اجل', 'الااجل', 'قطعه', 'قطعة', 'حبه', 'حبة', 'وحده', 'وحدة',
  'الرصيد', 'رصيد', 'اشتري', 'بشتري', 'شراء', 'شاري', 'اشترى', 'اخد',
  'ب', 'عن', 'لي', 'افتح', 'ابحث', 'بحث', 'البحث', 'اكرز',
  'ممكن', 'اشوف', 'معلومات', 'بتاع', 'المحل', 'فيه', 'في',
  'ادور', 'دوّر', 'دوور', 'فحص', 'شغال', 'فاضل', 'باقي',
  'كم', 'سعر', 'السعر', 'تمن', 'الثمن',
  'الكميه', 'الكمية',
  'مرتجع', 'استرجاع', 'رجع', 'ترجيع', 'رجاع',
]);

EXACT_FILLER.add('عدد');

const STEM_PREFIX = ['هات', 'دور', 'صدر', 'صدّر', 'نزل', 'عايز', 'اعرف', 'جيب', 'اطلب', 'سجل', 'طلع', 'بيع'];

const MODEL_WORDS = new Set(['وات', 'امبير', 'فولت', 'واط']);

// normalized (ه/ي) form-sets used for token matching (fillers, model words)
const NMODEL = new Set([...MODEL_WORDS].map((w) => kwNormalize(w)));
const NFILLER = new Set([...EXACT_FILLER].map((w) => kwNormalize(w)).filter((w) => w));
const NPREFIX = [...STEM_PREFIX].map((w) => kwNormalize(w)).filter((w) => w);

const PRIORITY = [
  'credit_purchase', 'credit_sale', 'credit_view',
  'low_stock', 'inventory_summary',
  'category_export', 'product_export',
  'product_quantity', 'product_price',
  'product_add', 'barcode_lookup',
  'sale', 'return',
  'product_search', 'help',
];

const LABELS = {
  product_search: 'معلومات المنتج', product_quantity: 'المخزون', product_price: 'السعر',
  barcode_lookup: 'بحث بالباركود', low_stock: 'النواقص', credit_view: 'الآجل',
  credit_sale: 'بيع آجل', credit_purchase: 'شراء آجل', credit_payment: 'سداد آجل',
  product_export: 'تصدير Excel', category_export: 'تصدير Excel (قسم)',
  inventory_summary: 'ملخص المخزون', product_add: 'إضافة منتج', sale: 'بيع',
  returnS: 'مرتجع', help: 'القائمة',
};

const writeIntents = new Set(['sale', 'return', 'credit_sale', 'credit_purchase', 'product_add', 'credit_payment']);
const productRequiring = new Set([
  'product_search', 'product_quantity', 'product_price', 'barcode_lookup',
  'sale', 'return', 'credit_sale', 'credit_purchase',
]);

function isFillerToken(token) {
  if (NFILLER.has(token)) return true;
  for (const prefix of NPREFIX) {
    if (token.length >= 3 && token.startsWith(prefix)) return true;
  }
  return false;
}

// Pull the trailing "ال" off a term/Arabic singular; returns the stripped form.
function stripAl(token) {
  if (token.length > 2 && token.startsWith('ال')) return token.slice(2);
  return token;
}

// quantity/price extractors return an INDEX into the token array + the value.
// priceIndex (if any) is excluded so a price number is never reused as a quantity.
function extractQuantity(tokens, priceIndex) {
  for (let i = 0; i < tokens.length; i++) {
    if (i === priceIndex) continue;
    const m = tokens[i].match(/^(\d+)\s*(قطعه|قطعة|وحده|وحدة|حبه|حبة|اج)$/);
    if (m) return { quantity: Number(m[1]), index: i };
  }
  for (let i = 0; i < tokens.length; i++) {
    if (i === priceIndex) continue;
    if (/^\d+$/.test(tokens[i]) && tokens[i].length <= 4) {
      const next = tokens[i + 1];
      const prev = tokens[i - 1];
      const measurePrev = prev && (prev === 'قطعه' || prev === 'وحده' || prev === 'حبه' || prev === 'اج');
      const isModel = next && [...NMODEL].some((w) => next.startsWith(w));
      const pricePrev = prev === 'ب'; // "بـ 100" → that 100 is a price, not qty
      if (!isModel && !measurePrev && !pricePrev) return { quantity: Number(tokens[i]), index: i };
    }
  }
  return null;
}

function extractPrice(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    // "ب100" / "بـ100" (attached price preposition) → 100
    const attached = tokens[i].match(/^ب([\d.,]+)$/);
    if (attached) return { unitPrice: Number(attached[1].replace(',', '.')), index: i };
    // "بسعر 300" / "بـ 300" / "ب 300" / "سعر 300" / "بكام 300"
    if ((stemMatch(tokens[i], ['بسعر', 'سعر', 'بكام']) || tokens[i] === 'ب') && tokens[i + 1] && /^\d+(?:[.,]\d+)?$/.test(tokens[i + 1])) {
      return { unitPrice: Number(tokens[i + 1].replace(',', '.')), index: i + 1 };
    }
    const mj = tokens[i].match(/^(\d+(?:[.,]\d+)?)\s*جنيه$/);
    if (mj) return { unitPrice: Number(mj[1].replace(',', '.')), index: i };
    if (/^\d+(?:[.,]\d+)?$/.test(tokens[i]) && tokens[i + 1] === 'جنيه') {
      return { unitPrice: Number(tokens[i].replace(',', '.')), index: i };
    }
  }
  return null;
}

// Build the product query from LIGHT (he/te-preserving) tokens so product names
// keep their true spelling; removal/filler/model decisions use the ه/ي-form tokens.
function buildProductQuery(kwTokens, lightTokens, skipIdx) {
  const kept = [];
  for (let i = 0; i < kwTokens.length; i++) {
    if (skipIdx.has(i)) continue;
    const k = kwTokens[i];
    if (/^\d+$/.test(k)) {
      const next = kwTokens[i + 1];
      const isModel = next && [...NMODEL].some((w) => next.startsWith(w));
      if (isModel || k.length > 4) kept.push(lightTokens[i]); // model number or long product/barcode token
      continue;
    }
    if (isFillerToken(k)) continue;
    kept.push(stripAl(lightTokens[i]));
  }
  return kept.filter(Boolean).join(' ');
}

export function interpretNaturalLanguage(rawText) {
  const original = String(rawText || '').trim();
  const result = {
    original,
    intent: null,
    label: null,
    outcome: 'ok',
    missingParam: null,
    entities: { productQuery: '', quantity: null, unitPrice: null, transactionType: null, partyType: null },
    confidence: 0,
  };

  const kw = kwNormalize(original);
  const kwTokens = kw.split(' ').filter(Boolean);
  const lightTokens = termNormalize(original).split(' ').filter(Boolean);
  if (!kwTokens.length) { result.outcome = 'unknown'; return result; }
  const tokens = kwTokens;

  // ── contextual disambiguation for the ambiguous ركام" ──────────────────────
  const hasPriceWord = anyStem(tokens, STEMS.priceWords);
  const hasQuantWord = anyStem(tokens, STEMS.quantityQW);
  const hasBkam = tokens.some((t) => stemMatch(t, ['بكام', 'بكم', 'بكمي']));
  const isPrice = hasPriceWord || hasBkam || tokens.some((t) => /^\d+(?:[.,]\d+)?\s*جنيه$/.test(t));

  // quantity: ركام" without a price word means "كم بقي / عدّ الكمية"، else price
  let intent = null;

  // credit context takes highest priority
  const hasCredit = tokens.some((t) => t === 'آجل' || t === 'اجل');
  if (hasCredit) {
    if (anyStem(tokens, STEMS.purchase) || anyStem(tokens, STEMS.partySupplier)) intent = 'credit_purchase';
    else if (anyStem(tokens, STEMS.sale) || tokens.some((t) => t === 'سجل') || tokens.some((t) => t === 'تحويش' || t.includes('بيع'))) intent = 'credit_sale';
    else intent = 'credit_view';
  } else if (anyStem(tokens, STEMS.lowStock)) {
    intent = 'low_stock';
  } else if (anyStem(tokens, STEMS.summarize)) {
    intent = 'inventory_summary';
  } else if (anyStem(tokens, STEMS.exportS)) {
    intent = tokens.some((t) => stemMatch(t, ['قسم']) || t.includes('قسم') || t.includes('تصنيف')) ? 'category_export' : 'product_export';
  } else if (anyStem(tokens, STEMS.barcode)) {
    intent = 'barcode_lookup';
  } else if (anyStem(tokens, STEMS.creditView) && !hasQuantWord && !isPrice) {
    intent = 'credit_view'; // لينا كام / المديونية without آجل word
  } else if (anyStem(tokens, STEMS.purchase)) {
    intent = 'cash_purchase_unsupported';
  } else if (anyStem(tokens, STEMS.sale)) {
    intent = 'sale';
  } else if (anyStem(tokens, STEMS.returnS)) {
    intent = 'return';
  } else if (hasQuantWord || (!isPrice && tokens.includes('كام'))) {
    intent = 'product_quantity';
  } else if (isPrice) {
    intent = 'product_price';
  } else if (anyStem(tokens, STEMS.add)) {
    intent = 'product_add';
  } else if (anyStem(tokens, STEMS.availability) || anyStem(tokens, STEMS.lookupVerb) || anyStem(tokens, STEMS.searchPronoun)) {
    intent = 'product_search';
  } else if (anyStem(tokens, STEMS.help)) {
    intent = 'help';
  }

  // ── entity extraction (separate from intent) ───────────────────────────────
  const pr = extractPrice(kwTokens);
  if (pr) { result.entities.unitPrice = pr.unitPrice; }
  const qty = extractQuantity(kwTokens, pr?.index);
  if (qty) { result.entities.quantity = qty.quantity; }
  const skipIdx = new Set();
  if (qty) skipIdx.add(qty.index);
  if (pr) skipIdx.add(pr.index);
  result.entities.productQuery = buildProductQuery(kwTokens, lightTokens, skipIdx);

  if (tokens.some((t) => stemMatch(t, STEMS.partySupplier))) result.entities.partyType = 'supplier';
  else if (tokens.some((t) => stemMatch(t, STEMS.partyCustomer))) result.entities.partyType = 'customer';
  if (intent === 'credit_sale') result.entities.transactionType = 'sale';
  if (intent === 'credit_purchase') result.entities.transactionType = 'purchase';
  if (intent === 'sale') result.entities.transactionType = 'sale';

  // A natural product phrase such as "type c cable" may contain no Arabic
  // lookup verb at all. Once the entity extractor has isolated a meaningful
  // product query, classify it as a read-only search instead of dropping it as
  // unknown. Writes still require their explicit sale/return intents above.
  if (!intent && result.entities.productQuery) {
    const candidate = termNormalize(result.entities.productQuery);
    const hasProductSignal = /\b(?:type|typec|usb|micro|iphone|lightning|charger|cable|case|cover|headset|earphone|earbuds|powerbank|power|bank|hdmi)\b/i.test(candidate)
      || /(?:كابل|كيبل|شاحن|سماعه|سماعة|جراب|كفر|باور\s*بانك|تايب|تيب|ميكرو|مايكرو)/u.test(candidate);
    if (hasProductSignal) intent = 'product_search';
  }

  // default quantity for product writes if the SLUR says none
  if (!result.entities.quantity && ['sale', 'return', 'credit_sale', 'credit_purchase'].includes(intent)) {
    result.entities.quantity = null; // ask rather than guess for writes
  }

  // ── outcome + confidence ───────────────────────────────────────────────────
  result.intent = intent;
  if (!intent) {
    result.outcome = 'unknown';
    result.confidence = 0;
    return result;
  }
  result.label = LABELS[intent] || intent;

  // missing-parameter classification (never overwrite with fake confidence)
  let conf = 70;
  if (result.entities.productQuery) conf += 20;
  if (productRequiring.has(intent) && !result.entities.productQuery) {
    result.outcome = 'missing_parameter';
    result.missingParam = 'product';
    conf = 55;
  }
  if ((['sale', 'return', 'credit_sale', 'credit_purchase'].includes(intent)) && !result.entities.quantity) {
    result.outcome = 'missing_parameter';
    result.missingParam = 'quantity';
    conf = 55;
  }
  if (intent === 'credit_purchase' && !result.entities.partyType) {
    result.outcome = 'missing_parameter';
    result.missingParam = 'party';
    conf = 55;
  }
  if (conf > 0 && intent === 'low_stock') result.confidence = conf + 10;
  else result.confidence = Math.max(45, Math.min(100, conf));
  return result;
}

export { writeIntents };
