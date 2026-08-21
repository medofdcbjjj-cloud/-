import { database } from '../../db/connection.js';
import { listCategories } from '../categories/categories.repository.js';
import { addOperation } from '../operations/operations.service.js';
import { getProductById, getProductIdByCode, listProducts, listProductsBelowQuantity } from '../products/products.repository.js';
import { addProduct } from '../products/products.service.js';
import { listSuppliers } from '../suppliers/suppliers.repository.js';
import { addSupplierPayment } from '../suppliers/suppliers.service.js';
import { findEnabledAuthorizedNumber, normalizePhone } from './authorized-numbers.repository.js';
import { getWhatsappMenu, getWhatsappMenuSections } from './whatsapp-menu.repository.js';
import { randomUUID } from 'node:crypto';
import { addCreditPayment, addCreditTransaction } from '../credit/credit.service.js';
import { getCreditSummary, listCreditPayments, listCreditTransactions } from '../credit/credit.repository.js';
import { interpretNaturalLanguage, writeIntents } from './nlu.js';
import { removeProductSearchConcepts, resolveProducts } from '../products/product-search.resolver.js';
import { getConversationContext, updateConversationContext } from './conversation-context.js';
import { logger } from '../../lib/logger.js';
import { normalizeConversationNumbers, normalizeDigits } from '../../lib/number-normalization.js';
import { getStoreSettings } from '../settings/store.service.js';
import { writeAuditLog } from '../audit/audit.service.js';
import {
  buildClassifiedRows,
  buildSummary,
  detectMapping,
  importClassifiedRows,
  parseWorkbook,
} from '../products/product-import.core.js';

const pendingInputFlows = new Map();
const processedMessages = new Set();
const PENDING_DURATION = 2 * 60 * 1000;
const adminUserId = database.prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1").get()?.id;

const money = (value) => `${Number(value).toLocaleString('ar-EG')} ج.م`;

const creditMenuText = () => [
  '📒 الآجل',
  '',
  '1️⃣ بيع آجل',
  '2️⃣ شراء آجل',
  '3️⃣ عرض الآجل الحالي',
  '4️⃣ إجمالي لينا',
  '5️⃣ إجمالي علينا',
  '6️⃣ العمليات غير المسددة',
  '7️⃣ تسجيل سداد',
  '',
  '↩️ رجوع',
  '❌ أرسل 0 لإلغاء العملية',
].join('\n');

function creditTransactionText(transaction) {
  const party = transaction.partyType ? `\nالطرف: ${transaction.partyType === 'customer' ? 'عميل' : 'مورد'}` : '';
  const status = { unpaid: 'غير مسدد', partially_paid: 'مسدد جزئيًا', paid: 'مسدد بالكامل' }[transaction.status];
  return `${transaction.transactionType === 'sale' ? 'بيع' : 'شراء'} آجل — ${transaction.productName}${party}\nالكمية: ${transaction.quantity}\nسعر الوحدة: ${money(transaction.unitPrice)}\nالإجمالي: ${money(transaction.totalAmount)}\nالمدفوع: ${money(transaction.paidAmount)}\nالمتبقي: ${money(transaction.remainingAmount)}\nالحالة: ${status}\nرقم العملية: ${transaction.id}`;
}

function creditChoices(items, title) {
  if (!items.length) return '';
  return `${title}\n${items.map((item, index) => `${index + 1}) ${item.transactionType === 'sale' ? 'لينا' : 'علينا'} — ${item.productName} — ${money(item.remainingAmount)}`).join('\n')}`;
}

function buildLowStockMessages(products, categoryLabel, maxLength = 3200) {
  const outOfStockCount = products.filter((product) => product.qty === 0).length;
  const summary = [
    `⚠️ نواقص المخزون — ${categoryLabel}`,
    'المتبقي أقل من 5',
    `الإجمالي: ${products.length} | نفد: ${outOfStockCount} | متبقي من 1 إلى 4: ${products.length - outOfStockCount}`,
    '',
  ].join('\n');
  const lines = products.map((product) => (
    `${product.qty === 0 ? '🔴' : '🟠'} ${product.name} — المتبقي: ${product.qty}`
  ));
  const messages = [];
  let current = summary;

  for (const line of lines) {
    if (current.length + line.length + 1 > maxLength) {
      messages.push(current.trim());
      current = '⚠️ تكملة نواقص المخزون\n\n';
    }
    current += `${line}\n`;
  }
  if (current.trim()) messages.push(current.trim());
  return messages;
}
export function buildHelpMessage(authorized, config = getWhatsappMenu()) {
  const { publicItems: visiblePublic, staffItems: visibleStaff, numberedItems } = getWhatsappMenuSections(config, authorized);
  const menuLine = (item) => {
    const number = numberedItems.indexOf(item) + 1;
    return `${number}) ${item.emoji} ${item.label}`;
  };
  const sections = [
    '━━━━━━━━━━━━━━',
    `🏪 *${config.title}*`,
    '━━━━━━━━━━━━━━',
    '',
    config.welcome,
    'أرسل رقم الخدمة المطلوبة:',
    '',
    `*${config.publicSectionTitle}*`,
    ...visiblePublic.map(menuLine),
  ];
  if (visibleStaff.length) sections.push(
    '',
    '━━━━━━━━━━━━━━',
    `👨‍💼 *${config.staffSectionTitle}*`,
    '━━━━━━━━━━━━━━',
    '',
    ...visibleStaff.map(menuLine),
  );
  sections.push('', '0) إلغاء العملية الحالية');
  if (config.footer) sections.push('', config.footer);
  return sections.filter((line, index, values) => line !== '' || values[index - 1] !== '').join('\n');
}

function saveFlow(sender, flow) {
  // Increment version on every state change. The barcode routing in processBotMessage
  // captures the version at decode-dispatch time and uses isFlowStale() to discard
  // any result whose flow was replaced by a concurrent message before we could act on it.
  const version = (pendingInputFlows.get(sender)?.version ?? 0) + 1;
  pendingInputFlows.set(sender, { ...flow, version, expiresAt: Date.now() + PENDING_DURATION });
}

function formatCategories(categories) {
  return categories.map((category, index) => `${index + 1}) ${category.icon || '📁'} ${category.label}`).join('\n');
}

function formatImportSummary(summary) {
  const lines = [
    `إجمالي الصفوف: ${summary.total ?? 0}`,
    `إضافة جديدة: ${summary.insert ?? 0}`,
    `موجود مسبقًا: ${summary.existing ?? 0}`,
    `مكرر داخل الملف: ${summary.duplicate ?? 0}`,
    `غير صالح: ${summary.invalid ?? 0}`,
  ];
  if ((summary.archived ?? 0) > 0) lines.push(`منتجات مؤرشفة: ${summary.archived}`);
  return lines.join('\n');
}

function findProduct(term) {
  const resolved = resolveProducts(term, { limit: 10 });
  return { product: resolved.product, matches: resolved.matches, clarification: resolved.clarification };
}

// Exact barcode lookup — no LIKE search, no fuzzy matching.
// Used when the barcode value has already been decoded from an image.
function findProductByExactCode(code) {
  const id = getProductIdByCode(code);
  return id ? getProductById(id) : null;
}

function productChoices(matches) {
  if (!matches.length) return 'لم يتم العثور على منتج مطابق.';
  return `وجدت أكثر من منتج، اختر رقم المنتج:\n${matches.map((item, index) => `${index + 1}) ${item.code} — ${item.name}`).join('\n')}`;
}

// ── Central product-selection routing guards ─────────────────────────────────
// A number is interpreted as a product selection ONLY when the chat is actually
// inside an active, non-expired selection step that holds a real product list.
function isSelectionStep(flow) {
  return Boolean(flow)
    && (flow.step === 'choice' || flow.step === 'product-choice')
    && Array.isArray(flow.matches)
    && flow.matches.length > 0;
}

function isPlainNumeric(text) {
  return typeof text === 'string' && /^\d+$/.test(text.trim());
}

// A bare numeric input must never run the fuzzy LIKE search, otherwise a number
// sent from an unrelated context can resurrect the "multiple products" list.
// Numbers only resolve when they are an exact product code.
function searchProduct(term) {
  if (isPlainNumeric(term)) {
    const product = findProductByExactCode(term);
    return { product, matches: product ? [product] : [] };
  }
  return findProduct(term);
}

// Diagnostic routing log for product-selection handling (no sensitive data).
function logProductRoute(sender, flow, input, route, messageId = '') {
  logger.info(
    `[wa-flow] chat ...${String(sender).slice(-4)} msg=${String(messageId).slice(-8)} ` +
    `input=${route === 'numeric' ? `<num:${input.length>2?'..':input}>` : route} ` +
    `flow=${flow?.kind || 'none'} step=${flow?.step || 'none'} pending=${Boolean(flow)} ` +
    `selection=${isSelectionStep(flow)} route=${route}`,
  );
}

function productNotFoundMessage(term, barcodeSource, suffix = 'أدخل اسمًا أو كودًا آخر، أو أرسل 0 للإلغاء.') {
  // Barcode path: exact-match only, no fuzzy fallback, immediate clear error.
  // Text path: keep the original informative message + suffix.
  return barcodeSource
    ? `❌ الباركود غير مسجل في المنتجات.\nالكود المقروء: ${term}\nأدخل اسم المنتج نصيًا أو جرّب باركود آخر.`
    : `لم يتم العثور على منتج مطابق. ${suffix}`;
}

async function replyWithProduct(command, product, reply) {
  if (command === 'سعر') await reply(`${product.name}\nالكود: ${product.code}\nالسعر: ${money(product.sellPrice)}`);
  else if (command === 'مخزون') await reply(`${product.name}\nالكود: ${product.code}\nالمتوفر: ${product.qty} وحدة`);
  else await reply(`${product.name}\nالكود: ${product.code}\nالسعر: ${money(product.sellPrice)}\nالمتوفر: ${product.qty} وحدة`);
}

function rememberProductContext(sender, {
  intent = 'product_search', query = '', results = [], product = null, source = 'text-search',
} = {}) {
  const mentioned = results.length ? results : product ? [product] : [];
  return updateConversationContext(sender, {
    lastIntent: intent,
    lastQuery: query,
    lastSearchResults: results,
    lastResolvedProduct: product,
    lastMentionedProducts: mentioned,
    source,
  });
}

async function executeOperation(command, product, quantity, reply, saleMode = 'customer', executionMode = 'confirmed') {
  if (command === 'بيع' && product.qty < quantity) {
    await reply(`الكمية غير كافية. المتوفر حاليًا: ${product.qty} وحدة. أدخل كمية صحيحة أو أرسل 0 للإلغاء.`);
    return false;
  }
  const unitPrice = command === 'بيع' && saleMode === 'free' ? 0 : product.sellPrice;
  const saleModeLine = command === 'بيع' ? `\nنوع البيع: ${saleMode === 'free' ? 'Free' : 'عميل'}` : '';
  const summary = `${command} ${quantity} × ${product.name}${saleModeLine}\nالإجمالي: ${money(unitPrice * quantity)}`;
  try {
    const result = addOperation({
      productId: product.id,
      type: command === 'بيع' ? 'sale' : 'return',
      qty: quantity,
      price: unitPrice,
    }, adminUserId, 'whatsapp', { executionMode });
    await reply(`تم تنفيذ العملية بنجاح ✅\n${summary}\nرقم العملية: ${result.operation.id}`);
    return true;
  } catch (error) {
    await reply(error.status === 409
      ? `لم يتم التنفيذ: المخزون المتاح الآن ${error.details?.available ?? 0} وحدة.`
      : 'تعذر تنفيذ العملية. راجع المنتج وحاول مرة أخرى.');
    return false;
  }
}

function requiresWhatsappConfirmation() {
  return getStoreSettings().requireWhatsappConfirmation !== false;
}

async function handleInputFlow(sender, flow, text, reply, sendDocument) {
  const normalizedFlowText = text.trim().toLocaleLowerCase('ar');
  if (['رجوع', '↩️ رجوع', 'back'].includes(normalizedFlowText) && flow.kind.startsWith('credit')) {
    if (flow.kind === 'credit-menu') {
      pendingInputFlows.delete(sender);
      await reply('تم الرجوع للقائمة الرئيسية. أرسل محل لعرض الخدمات.');
    } else {
      saveFlow(sender, { kind: 'credit-menu', step: 'menu' });
      await reply(creditMenuText());
    }
    return true;
  }

  // For product-choice steps in operation and lookup flows, رجوع returns to product entry
  // so a stale product list never keeps the user stuck.
  if (['رجوع', '↩️ رجوع', 'back'].includes(normalizedFlowText)
      && ['choice', 'product-choice'].includes(flow.step)
      && !flow.kind.startsWith('credit')) {
    const backStep = flow.kind === 'lookup' ? 'term' : 'product';
    saveFlow(sender, { ...flow, step: backStep, matches: undefined });
    await reply('أدخل اسم أو كود المنتج مرة أخرى، أو أرسل 0 للإلغاء.');
    return true;
  }

  if (flow.kind === 'credit-menu') {
    const selection = Number(text);
    if (selection === 1) {
      saveFlow(sender, { kind: 'credit-transaction', step: 'product', transactionType: 'sale', idempotencyKey: `wa-credit-${randomUUID()}` });
      await reply('بيع آجل\nأدخل اسم أو كود المنتج:\n\n↩️ رجوع | ❌ 0 إلغاء');
      return true;
    }
    if (selection === 2) {
      saveFlow(sender, { kind: 'credit-transaction', step: 'party', transactionType: 'purchase', idempotencyKey: `wa-credit-${randomUUID()}` });
      await reply('الشراء من:\n1️⃣ عميل\n2️⃣ مورد\n\n↩️ رجوع | ❌ 0 إلغاء');
      return true;
    }
    if ([3, 6, 7].includes(selection)) {
      const all = listCreditTransactions({ limit: 100 });
      const items = all.filter((item) => item.status !== 'paid');
      if (!items.length) {
        saveFlow(sender, flow);
        await reply(`لا توجد عمليات مطابقة حاليًا.\n\n${creditMenuText()}`);
        return true;
      }
      const nextKind = selection === 7 ? 'credit-payment' : 'credit-details';
      saveFlow(sender, { kind: nextKind, step: 'choice', matches: items });
      await reply(`${creditChoices(items, selection === 7 ? 'اختر رقم العملية لتسجيل السداد:' : 'اختر رقم العملية لعرض التفاصيل:')}\n\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if ([4, 5].includes(selection)) {
      const summary = getCreditSummary();
      saveFlow(sender, flow);
      await reply(`${selection === 4 ? 'لينا' : 'علينا'}: ${money(selection === 4 ? summary.receivable : summary.payable)}\n\n${creditMenuText()}`);
      return true;
    }
    saveFlow(sender, flow);
    await reply(`اختيار غير صحيح.\n\n${creditMenuText()}`);
    return true;
  }

  if (flow.kind === 'credit-details' && flow.step === 'choice') {
    const transaction = Number.isInteger(Number(text)) ? flow.matches[Number(text) - 1] : null;
    if (!transaction) { saveFlow(sender, flow); await reply('رقم غير صحيح. اختر رقمًا من القائمة أو أرسل رجوع.'); return true; }
    const payments = listCreditPayments(transaction.id);
    saveFlow(sender, { kind: 'credit-menu', step: 'menu' });
    await reply(`${creditTransactionText(transaction)}${payments.length ? `\n\nالدفعات:\n${payments.map((payment) => `• ${money(payment.amount)} — ${new Date(payment.paidAt).toLocaleDateString('ar-EG')}`).join('\n')}` : '\n\nلا توجد دفعات.'}\n\n${creditMenuText()}`);
    return true;
  }

  if (flow.kind === 'credit-payment') {
    if (flow.step === 'choice') {
      const transaction = Number.isInteger(Number(text)) ? flow.matches[Number(text) - 1] : null;
      if (!transaction) { saveFlow(sender, flow); await reply('رقم غير صحيح. اختر رقمًا من القائمة أو أرسل رجوع.'); return true; }
      saveFlow(sender, { kind: 'credit-payment', step: 'amount', transaction, idempotencyKey: `wa-credit-payment-${randomUUID()}` });
      await reply(`المتبقي على العملية: ${money(transaction.remainingAmount)}\nأدخل مبلغ السداد الجزئي أو اكتب: كامل\n\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if (flow.step === 'amount') {
      const amount = normalizedFlowText === 'كامل' ? flow.transaction.remainingAmount : Number(text);
      if (!Number.isFinite(amount) || amount <= 0 || amount > flow.transaction.remainingAmount) { saveFlow(sender, flow); await reply(`أدخل مبلغًا صحيحًا لا يتجاوز ${money(flow.transaction.remainingAmount)} أو اكتب كامل.`); return true; }
      saveFlow(sender, { ...flow, step: 'confirm', amount });
      await reply(`تأكيد السداد\nالمنتج: ${flow.transaction.productName}\nالمبلغ: ${money(amount)}\nالمتبقي بعد السداد: ${money(flow.transaction.remainingAmount - amount)}\n\nأرسل 1 أو تأكيد للتنفيذ\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if (flow.step === 'confirm') {
      if (!['1', 'تأكيد', 'تاكيد'].includes(normalizedFlowText)) { saveFlow(sender, flow); await reply('أرسل 1 أو تأكيد للتنفيذ، رجوع للتراجع، أو 0 للإلغاء.'); return true; }
      try {
        const result = addCreditPayment(flow.transaction.id, { amount: flow.amount, idempotencyKey: flow.idempotencyKey }, adminUserId, 'whatsapp');
        pendingInputFlows.delete(sender);
        await reply(`${result.duplicate ? 'السداد مسجل بالفعل' : 'تم تسجيل السداد بنجاح'} ✅\nالمبلغ: ${money(result.payment.amount)}\nالمتبقي: ${money(result.transaction.remainingAmount)}\nالحالة: ${result.transaction.status === 'paid' ? 'مسدد بالكامل' : 'مسدد جزئيًا'}`);
      } catch (error) {
        saveFlow(sender, flow);
        await reply(error.status === 409
          ? 'تعذر تسجيل السداد لأن بيانات العملية تغيرت. أرسل رجوع واختر العملية مرة أخرى.'
          : 'تعذر تسجيل السداد الآن. لم يتم تغيير أي بيانات، حاول مرة أخرى أو أرسل 0 للإلغاء.');
      }
      return true;
    }
  }

  if (flow.kind === 'credit-transaction') {
    if (flow.step === 'party') {
      const partyType = text === '1' || normalizedFlowText === 'عميل' ? 'customer' : text === '2' || normalizedFlowText === 'مورد' ? 'supplier' : '';
      if (!partyType) { saveFlow(sender, flow); await reply('اختيار غير صحيح. اختر 1 عميل أو 2 مورد، أو أرسل رجوع.'); return true; }
      saveFlow(sender, { ...flow, step: 'product', partyType });
      await reply('أدخل اسم أو كود المنتج:\n\n↩️ رجوع | ❌ 0 إلغاء');
      return true;
    }
    if (flow.step === 'product' || flow.step === 'product-choice') {
      let product;
      if (flow.step === 'product-choice') {
        product = Number.isInteger(Number(text)) ? flow.matches[Number(text) - 1] : null;
        if (!product) { saveFlow(sender, flow); await reply('رقم المنتج غير صحيح. اختر من القائمة أو أرسل رجوع.'); return true; }
      } else if (flow.barcodeSource) {
        // Central barcode resolver — exact match only, never fuzzy.
        // Do NOT save barcodeSource:false; processBotMessage re-stamps barcodeSource:true
        // for the next barcode image, so leaving the step neutral keeps the user able
        // to retry with another barcode OR switch to manual text entry.
        product = findProductByExactCode(text);
        if (!product) {
          saveFlow(sender, { ...flow, step: 'product' });
          await reply(productNotFoundMessage(text, true, 'أدخل اسمًا أو كودًا آخر، أو أرسل رجوع.'));
          return true;
        }
      } else {
        const result = searchProduct(text);
        product = result.product;
        if (!product && result.matches.length) { rememberProductContext(sender, { intent: flow.transactionType, query: text, results: result.matches, source: 'text-search' }); saveFlow(sender, { ...flow, step: 'product-choice', matches: result.matches }); await reply(`${productChoices(result.matches)}\n↩️ رجوع | ❌ 0 إلغاء`); return true; }
        if (!product) { saveFlow(sender, flow); await reply(productNotFoundMessage(text, flow.barcodeSource, 'أدخل اسمًا أو كودًا آخر، أو أرسل رجوع.')); return true; }
      }
      rememberProductContext(sender, { intent: flow.transactionType, query: text, results: [product], product, source: flow.barcodeSource ? 'barcode' : flow.step === 'product-choice' ? 'product-selection' : 'text-search' });
      saveFlow(sender, { ...flow, step: 'quantity', product, matches: undefined });
      await reply(`تم اختيار: ${product.name}\nالمتوفر: ${product.qty}\nأدخل الكمية:\n\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if (flow.step === 'quantity') {
      const quantity = Number(text);
      if (!Number.isInteger(quantity) || quantity < 1 || (flow.transactionType === 'sale' && quantity > flow.product.qty)) { saveFlow(sender, flow); await reply(flow.transactionType === 'sale' ? `أدخل كمية صحيحة لا تتجاوز المتاح (${flow.product.qty}).` : 'أدخل كمية صحيحة أكبر من صفر.'); return true; }
      saveFlow(sender, { ...flow, step: 'unit-price', quantity });
      await reply('أدخل سعر الوحدة لهذه العملية:\n\n↩️ رجوع | ❌ 0 إلغاء');
      return true;
    }
    if (flow.step === 'unit-price') {
      const unitPrice = Number(text);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) { saveFlow(sender, flow); await reply('أدخل سعرًا صحيحًا يساوي صفرًا أو أكبر.'); return true; }
      const totalAmount = Math.round(flow.quantity * unitPrice * 100) / 100;
      saveFlow(sender, { ...flow, step: 'confirm', unitPrice, totalAmount });
      await reply(`${flow.transactionType === 'sale' ? 'بيع' : 'شراء'} آجل — مراجعة العملية${flow.partyType ? `\nالطرف: ${flow.partyType === 'customer' ? 'عميل' : 'مورد'}` : ''}\nالمنتج: ${flow.product.name}\nالكمية: ${flow.quantity}\nسعر الوحدة: ${money(unitPrice)}\nالإجمالي: ${money(totalAmount)}\n\nأرسل 1 أو تأكيد للتنفيذ\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if (flow.step === 'confirm') {
      if (!['1', 'تأكيد', 'تاكيد'].includes(normalizedFlowText)) { saveFlow(sender, flow); await reply('أرسل 1 أو تأكيد للتنفيذ، رجوع للتراجع، أو 0 للإلغاء.'); return true; }
      try {
        const result = addCreditTransaction({ transactionType: flow.transactionType, partyType: flow.partyType, productId: flow.product.id, quantity: flow.quantity, unitPrice: flow.unitPrice, idempotencyKey: flow.idempotencyKey }, adminUserId, 'whatsapp');
        pendingInputFlows.delete(sender);
        await reply(`${result.duplicate ? 'العملية مسجلة بالفعل' : 'تم تسجيل العملية بنجاح'} ✅\n${creditTransactionText(result.transaction)}`);
      } catch (error) {
        saveFlow(sender, flow);
        await reply(error.status === 409
          ? `تعذر التنفيذ لأن المخزون تغير. المتاح الآن: ${error.details?.available ?? 0}. أرسل رجوع وأدخل العملية من جديد.`
          : 'تعذر تسجيل العملية الآن. لم يتغير المخزون، حاول مرة أخرى أو أرسل 0 للإلغاء.');
      }
      return true;
    }
  }

  if (flow.kind === 'low-stock' && flow.step === 'category') {
    const categories = listCategories();
    const selection = Number(text);
    const category = Number.isInteger(selection) && selection > 0
      ? categories[selection - 1]
      : categories.find((item) => (
        item.id.toLowerCase() === text.toLowerCase() || item.label.toLowerCase() === text.toLowerCase()
      ));
    if (!category) {
      saveFlow(sender, flow);
      await reply(`اختيار غير صحيح. اختر رقم التصنيف:\n${formatCategories(categories)}\n\nأو أرسل 0 للإلغاء.`);
      return true;
    }
    pendingInputFlows.delete(sender);
    const products = listProductsBelowQuantity(5, category.id);
    if (!products.length) {
      await reply(`✅ لا توجد نواقص في تصنيف ${category.label}؛ كل المنتجات المتوفرة كميتها 5 أو أكثر.`);
      return true;
    }
    for (const message of buildLowStockMessages(products, category.label)) await reply(message);
    return true;
  }

  if (flow.kind === 'lookup') {
    if (flow.step === 'choice') {
      const selection = Number(text);
      const product = Number.isInteger(selection) && selection > 0 ? flow.matches[selection - 1] : null;
      if (!product) {
        saveFlow(sender, flow);
        await reply(`رقم الاختيار غير صحيح.\n${productChoices(flow.matches)}\nأو أرسل 0 للإلغاء.`);
        return true;
      }
      pendingInputFlows.delete(sender);
      rememberProductContext(sender, { intent: flow.command, query: flow.query || '', results: flow.matches, product, source: flow.barcodeSource ? 'barcode' : 'product-selection' });
      await replyWithProduct(flow.command, product, reply);
      return true;
    }
    // Barcode fast path: exact code match only, no fuzzy/LIKE search.
    if (flow.barcodeSource) {
      const product = findProductByExactCode(text);
      if (product) {
        pendingInputFlows.delete(sender);
        rememberProductContext(sender, { intent: flow.command, query: text, results: [product], product, source: 'barcode' });
        await replyWithProduct(flow.command, product, reply);
      } else {
        pendingInputFlows.delete(sender); // barcode not-found clears pending state immediately
        await reply(productNotFoundMessage(text, true));
      }
      return true;
    }
    const { product, matches } = searchProduct(text);
    if (product) {
      pendingInputFlows.delete(sender);
      rememberProductContext(sender, { intent: flow.command, query: text, results: [product], product, source: 'text-search' });
      await replyWithProduct(flow.command, product, reply);
    } else if (matches.length) {
      rememberProductContext(sender, { intent: flow.command, query: text, results: matches, product: null, source: 'text-search' });
      saveFlow(sender, { ...flow, step: 'choice', matches });
      await reply(`${productChoices(matches)}\nأو أرسل 0 للإلغاء.`);
    } else {
      saveFlow(sender, { ...flow, step: 'term' });
      await reply(productNotFoundMessage(text, flow.barcodeSource));
    }
    return true;
  }

  if (flow.kind === 'operation' && flow.step === 'sale-mode') {
    const normalized = text.trim().toLowerCase();
    const modes = {
      1: 'customer',
      'عميل': 'customer',
      customer: 'customer',
      2: 'free',
      free: 'free',
      مجاني: 'free',
    };
    const saleMode = modes[normalized];
    if (!saleMode) {
      saveFlow(sender, flow);
      await reply('اختيار غير صحيح. اختر نوع البيع:\n1) عميل\n2) Free\n\nأو أرسل 0 للإلغاء.');
      return true;
    }
    saveFlow(sender, { kind: 'operation', command: 'بيع', step: 'product', saleMode });
    await reply(`نوع البيع: ${saleMode === 'free' ? 'Free' : 'عميل'}\nأدخل اسم أو كود المنتج:`);
    return true;
  }

  if (flow.kind === 'operation' && flow.step === 'choice') {
    const selection = Number(text);
    const product = Number.isInteger(selection) && selection > 0 ? flow.matches[selection - 1] : null;
    if (!product) {
      saveFlow(sender, flow);
      await reply(`رقم الاختيار غير صحيح.\n${productChoices(flow.matches)}\nأو أرسل 0 للإلغاء.`);
      return true;
    }
    rememberProductContext(sender, { intent: flow.command, results: flow.matches, product, source: 'product-selection' });
    saveFlow(sender, { ...flow, step: 'quantity', product, matches: undefined });
    await reply(`تم اختيار: ${product.name} (${product.code})\nالمتوفر: ${product.qty} وحدة\nأدخل الكمية:`);
    return true;
  }

  if (flow.kind === 'operation' && flow.step === 'product') {
    // Central barcode resolver — exact match only, never fuzzy.
    if (flow.barcodeSource) {
      const product = findProductByExactCode(text);
      if (product) {
        rememberProductContext(sender, { intent: flow.command, query: text, results: [product], product, source: 'barcode' });
        saveFlow(sender, { ...flow, step: 'quantity', product });
        await reply(`تم اختيار: ${product.name} (${product.code})\nالمتوفر: ${product.qty} وحدة\nأدخل الكمية:`);
      } else {
        // Leave step as 'product' without barcodeSource:false so the user can
        // retry with another barcode image OR type a product name manually.
        saveFlow(sender, { ...flow, step: 'product' });
        await reply(productNotFoundMessage(text, true));
      }
      return true;
    }
    const { product, matches } = searchProduct(text);
    if (!product) {
      if (matches.length) {
        rememberProductContext(sender, { intent: flow.command, query: text, results: matches, source: 'text-search' });
        saveFlow(sender, { ...flow, step: 'choice', matches });
        await reply(`${productChoices(matches)}\nأو أرسل 0 للإلغاء.`);
      } else {
        saveFlow(sender, flow);
        await reply(productNotFoundMessage(text, flow.barcodeSource));
      }
      return true;
    }
    rememberProductContext(sender, { intent: flow.command, query: text, results: [product], product, source: 'text-search' });
    saveFlow(sender, { ...flow, step: 'quantity', product });
    await reply(`تم اختيار: ${product.name} (${product.code})\nالمتوفر: ${product.qty} وحدة\nأدخل الكمية:`);
    return true;
  }

  if (flow.kind === 'operation' && flow.step === 'quantity') {
    const quantity = Number(text);
    if (!Number.isInteger(quantity) || quantity < 1) {
      saveFlow(sender, flow);
      await reply('أدخل كمية صحيحة أكبر من صفر، أو أرسل 0 للإلغاء.');
      return true;
    }
    const readyFlow = { ...flow, step: 'confirm', quantity };
    if (!flow.forceConfirmation && !requiresWhatsappConfirmation()) {
      const completed = await executeOperation(flow.command, flow.product, quantity, reply, flow.saleMode, 'auto');
      if (completed) pendingInputFlows.delete(sender);
      else saveFlow(sender, readyFlow);
      return true;
    }
    saveFlow(sender, readyFlow);
    const unitPrice = flow.command === 'بيع' && flow.saleMode === 'free' ? 0 : flow.product.sellPrice;
    await reply(`مراجعة العملية:\n${flow.command} ${quantity} × ${flow.product.name}\nالإجمالي: ${money(unitPrice * quantity)}\n\nتأكيد؟\n1️⃣ تأكيد\n2️⃣ إلغاء`);
    return true;
  }

  if (flow.kind === 'operation' && flow.step === 'confirm') {
    if (['2', 'إلغاء', 'الغاء', 'cancel'].includes(normalizedFlowText)) {
      pendingInputFlows.delete(sender);
      await reply('تم إلغاء العملية.');
      return true;
    }
    if (!['1', 'تأكيد', 'تاكيد'].includes(normalizedFlowText)) {
      saveFlow(sender, flow);
      await reply('أرسل 1 للتأكيد أو 2/0 للإلغاء.');
      return true;
    }
    const completed = await executeOperation(flow.command, flow.product, flow.quantity, reply, flow.saleMode, 'confirmed');
    if (completed) pendingInputFlows.delete(sender);
    else saveFlow(sender, flow);
    return true;
  }

  if (flow.kind === 'add-product') {
    const data = { ...flow.data };
    if (flow.step === 'code') {
      const code = text.trim();
      if (!code || getProductIdByCode(code)) {
        saveFlow(sender, flow);
        await reply(code ? 'هذا الكود مستخدم بالفعل. أدخل كودًا مختلفًا:' : 'كود المنتج مطلوب:');
        return true;
      }
      data.code = code;
      saveFlow(sender, { ...flow, step: 'name', data });
      await reply('أدخل اسم المنتج:');
      return true;
    }
    if (flow.step === 'name') {
      if (!text.trim()) {
        saveFlow(sender, flow);
        await reply('اسم المنتج مطلوب:');
        return true;
      }
      data.name = text.trim();
      const categories = listCategories();
      saveFlow(sender, { ...flow, step: 'category', data });
      await reply(`اختر رقم التصنيف:\n${formatCategories(categories)}`);
      return true;
    }
    if (flow.step === 'category') {
      const categories = listCategories();
      const selection = Number(text);
      const category = Number.isInteger(selection) && selection > 0
        ? categories[selection - 1]
        : categories.find((item) => item.id.toLowerCase() === text.toLowerCase() || item.label.toLowerCase() === text.toLowerCase());
      if (!category) {
        saveFlow(sender, flow);
        await reply(`اختيار غير صحيح. اختر رقم التصنيف:\n${formatCategories(categories)}`);
        return true;
      }
      data.category = category.id;
      data.categoryLabel = category.label;
      data.buyPrice = 0;
      saveFlow(sender, { ...flow, step: 'sellPrice', data });
      await reply('أدخل سعر البيع:');
      return true;
    }
    if (flow.step === 'sellPrice') {
      const value = Number(text);
      if (!Number.isFinite(value) || value < 0) {
        saveFlow(sender, flow);
        await reply('أدخل سعرًا صحيحًا يساوي صفرًا أو أكبر:');
        return true;
      }
      data[flow.step] = value;
      saveFlow(sender, { ...flow, step: 'qty', data });
      await reply('أدخل الكمية الافتتاحية:');
      return true;
    }
    if (['qty', 'minQty'].includes(flow.step)) {
      const value = Number(text);
      if (!Number.isInteger(value) || value < 0) {
        saveFlow(sender, flow);
        await reply('أدخل عددًا صحيحًا يساوي صفرًا أو أكبر:');
        return true;
      }
      data[flow.step] = value;
      if (flow.step === 'qty') {
        saveFlow(sender, { ...flow, step: 'minQty', data });
        await reply('أدخل حد تنبيه المخزون:');
        return true;
      }
      try {
        const product = addProduct(data, { actorId: adminUserId, source: 'whatsapp' });
        pendingInputFlows.delete(sender);
        await reply(`تمت إضافة المنتج بنجاح ✅\n${product.name}\nالكود: ${product.code}\nالتصنيف: ${product.categoryLabel}\nالسعر: ${money(product.sellPrice)}\nالكمية: ${product.qty}`);
      } catch (error) {
        pendingInputFlows.delete(sender);
        await reply(error.status === 409 ? 'تعذر الإضافة لأن كود المنتج مستخدم بالفعل.' : 'تعذر إضافة المنتج. أرسل محل وحاول مرة أخرى.');
      }
      return true;
    }
  }

  if (flow.kind === 'export-excel') {
    if (flow.step === 'pin') {
      const expectedPin = String(process.env.WHATSAPP_EXPORT_PIN || '2026');
      if (text !== expectedPin) {
        const attempts = (flow.attempts || 0) + 1;
        if (attempts >= 3) {
          pendingInputFlows.delete(sender);
          await reply('تم إلغاء التصدير بعد 3 محاولات غير صحيحة.');
        } else {
          saveFlow(sender, { ...flow, attempts });
          await reply(`الرمز غير صحيح. حاول مرة أخرى (${attempts}/3)، أو أرسل 0 للإلغاء:`);
        }
        return true;
      }
      saveFlow(sender, { kind: 'export-excel', step: 'period' });
      await reply('اختر فترة التقرير:\n1) اليوم\n2) الأسبوع\n3) الشهر\n4) الكل\n\nأرسل رقم الفترة أو 0 للإلغاء.');
      return true;
    }
    if (flow.step === 'period') {
      const periods = {
        1: 'today', اليوم: 'today',
        2: 'week', الأسبوع: 'week', الاسبوع: 'week',
        3: 'month', الشهر: 'month',
        4: 'all', الكل: 'all',
      };
      const period = periods[text.toLowerCase()];
      if (!period) {
        saveFlow(sender, flow);
        await reply('اختيار غير صحيح. أرسل 1 لليوم، 2 للأسبوع، 3 للشهر، أو 4 للكل.');
        return true;
      }
      if (typeof sendDocument !== 'function') {
        pendingInputFlows.delete(sender);
        await reply('إرسال ملفات Excel غير متاح على مزود واتساب الحالي.');
        return true;
      }
      try {
        const { buildOperationsExcel } = await import('./whatsapp-excel.service.js');
        const report = await buildOperationsExcel(period);
        await sendDocument({
          buffer: report.buffer,
          filename: report.filename,
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          caption: `تقرير عمليات ${report.label} — ${report.count} عملية`,
        });
        pendingInputFlows.delete(sender);
      } catch {
        saveFlow(sender, flow);
        await reply('تعذر إنشاء ملف Excel حاليًا. حاول اختيار الفترة مرة أخرى.');
      }
      return true;
    }
  }

  if (flow.kind === 'import-excel') {
    const data = { ...flow.data };
    const summary = data.summary || {};
    const formatSummary = () => `الملف جاهز ✓\nإجمالي الصفوف: ${summary.total ?? 0}\nإضافة جديدة: ${summary.insert ?? 0}\nموجود مسبقًا: ${summary.existing ?? 0}\nمكرر داخل الملف: ${summary.duplicate ?? 0}\nغير صالح: ${summary.invalid ?? 0}`;
    if (flow.step === 'strategy') {
      const normalized = text.trim().toLowerCase();
      const strategies = { 1: 'add', 2: 'update', '1': 'add', '2': 'update' };
      const strategy = strategies[normalized];
      if (!strategy) {
        saveFlow(sender, flow);
        await reply(formatSummary() + '\n\nاختيار غير صحيح. أرسل 1 لإضافة الجديدة فقط، أو 2 لإضافة وتحديث الموجود.');
        return true;
      }
      const newly = summary.insert ?? 0;
      const existing = summary.existing ?? 0;
      saveFlow(sender, { kind: 'import-excel', step: 'confirm', data: { ...data, strategy } });
      await reply(`${formatSummary()}\n\nسيتم ${strategy === 'add' ? 'إضافة الجديدة فقط وتخطي الموجود' : 'إضافة الجديدة وتحديث الموجود'} (${newly} إضافة${existing ? `، ${existing} تحديث/تخطي` : ''}).\n\nأرسل 1 أو تأكيد للتنفيذ\n↩️ رجوع | ❌ 0 إلغاء`);
      return true;
    }
    if (flow.step === 'confirm') {
      if (!['1', 'تأكيد', 'تاكيد'].includes(normalizedFlowText)) {
        saveFlow(sender, flow);
        await reply('أرسل 1 أو تأكيد للتنفيذ، رجوع للتراجع، أو 0 للإلغاء.');
        return true;
      }
      try {
        const results = importClassifiedRows({
          classified: data.classified,
          strategy: { updateExisting: data.strategy === 'update' },
        });
        writeAuditLog({ action: 'product_import', entity: 'product_import', entityId: flow.idempotencyKey || null, source: 'whatsapp', actorId: adminUserId, executionMode: 'confirmed', metadata: { inserted: results.inserted, updated: results.updated, skipped: results.skipped } });
        const lines = [
          'تم الاستيراد بنجاح ✅',
          `إضافة جديدة: ${results.inserted}`,
          `تحديث: ${results.updated}`,
          `تخطي: ${results.skipped}`,
          `أخطاء: ${results.invalid}`,
        ].join('\n');
        pendingInputFlows.delete(sender);
        if (results.errors?.length) {
          await reply(`${lines}\n\n⚠️ يوجد ${results.errors.length} صف(وف) لم تُستورد.`);
        } else {
          await reply(lines);
        }
      } catch (error) {
        saveFlow(sender, flow);
        await reply('تعذر تنفيذ الاستيراد الآن. راجع الملف وحاول مرة أخرى أو أرسل 0 للإلغاء.');
      }
      return true;
    }
  }

  if (flow.kind === 'supplier-expense') {
    if (flow.step === 'supplier') {
      const suppliers = listSuppliers({ enabledOnly: true });
      const selection = Number(text);
      const supplier = Number.isInteger(selection) && selection > 0 ? suppliers[selection - 1] : null;
      if (!supplier) {
        saveFlow(sender, flow);
        await reply(`اختيار غير صحيح. اختر رقم المورد:\n${suppliers.map((item, index) => `${index + 1}) ${item.name}`).join('\n')}\nأو أرسل 0 للإلغاء.`);
        return true;
      }
      saveFlow(sender, { kind: 'supplier-expense', step: 'amount', supplier });
      await reply(`المورد: ${supplier.name}\nأدخل المبلغ المدفوع:`);
      return true;
    }
    if (flow.step === 'amount') {
      const amount = Number(text);
      if (!Number.isFinite(amount) || amount <= 0) {
        saveFlow(sender, flow);
        await reply('أدخل مبلغًا صحيحًا أكبر من صفر، أو أرسل 0 للإلغاء.');
        return true;
      }
      try {
        const payment = addSupplierPayment(flow.supplier.id, { amount }, adminUserId, 'whatsapp');
        pendingInputFlows.delete(sender);
        await reply(`تم تسجيل المصروف بنجاح ✅\nالمورد: ${payment.supplierName}\nالمبلغ: ${money(payment.amount)}\nتم خصمه من الإجمالي.`);
      } catch {
        saveFlow(sender, flow);
        await reply('تعذر تسجيل مبلغ المورد. تحقق من المورد والمبلغ وحاول مرة أخرى.');
      }
      return true;
    }
  }

  pendingInputFlows.delete(sender);
  return false;
}

function rememberMessage(id) {
  if (!id || processedMessages.has(id)) return Boolean(id);
  processedMessages.add(id);
  if (processedMessages.size > 500) processedMessages.delete(processedMessages.values().next().value);
  return false;
}

// ── Natural-language routing (fall-back for free-text messages) ───────────────
// Pure interpretation (blacklisted text → intent/entities, no SQL) is done in nlu.js.
// Write intents require an explicit numbered confirmation (1/إلغاء) before any
// business service is called; reads resolve straight away. Any ambiguity or low
// confidence degrades to the classic menus so the bot is never a single point of
// failure and never guesses on a write.
function resolveContextReference(text, context) {
  if (!context) return null;
  const normalized = text.trim().toLocaleLowerCase('ar');
  const results = context.lastSearchResults || [];
  const indexes = [
    ['الأول', 'الاول', 'اول واحد'],
    ['الثاني', 'التاني', 'ثاني واحد'],
    ['الثالث', 'التالت', 'ثالث واحد'],
    ['الرابع', 'الرابع واحد'],
  ];
  for (let index = 0; index < indexes.length; index += 1) {
    if (indexes[index].some((word) => normalized.includes(word))) return results[index] || null;
  }
  if (normalized.includes('آخر واحد') || normalized.includes('اخر واحد')) return results.at(-1) || null;
  if (normalized.includes('الأرخص') || normalized.includes('الارخص') || normalized.includes('ارخص')) {
    return results.length ? [...results].sort((a, b) => a.sellPrice - b.sellPrice)[0] : null;
  }
  if (normalized.includes('الأغلى') || normalized.includes('الاغلى') || normalized.includes('اغلى')) {
    return results.length ? [...results].sort((a, b) => b.sellPrice - a.sellPrice)[0] : null;
  }
  if (/(?:^|\s)(?:منه|منها|ده|دي|دول)(?:\s|$)/u.test(normalized)) return context.lastResolvedProduct || results[0] || null;
  return null;
}

async function askForProductClarification(sender, clarification, originalText, metadata, reply) {
  const labels = clarification.labels || [];
  const options = clarification.options || [];
  if (options.length < 2) {
    await reply(`ملقتش منتج يجمع ${labels.join(' و')} مع بعض. اكتب النوع المطلوب بشكل أوضح.`);
    return true;
  }
  saveFlow(sender, {
    kind: 'natural-clarification',
    step: 'choice',
    options,
    originalText,
    ...metadata,
  });
  await reply([
    `ملقتش منتج يجمع ${labels.join(' و')} مع بعض. تقصد أنهي نوع؟`,
    ...options.map((option, index) => `${index + 1}) ${option.label}`),
    'اكتب رقم النوع المطلوب، أو أرسل 0 للإلغاء.',
  ].join('\n'));
  return true;
}

async function handleNaturalLanguage(sender, text, reply, sendDocument, authorized, options = {}) {
  const pending = pendingInputFlows.get(sender);
  const normalized = text.trim().toLocaleLowerCase('ar');

  if (pending?.kind === 'natural-clarification' && pending.expiresAt > Date.now()) {
    const choice = String(text).trim();
    const selected = pending.options[Number(choice) - 1] || null;
    if (!selected) {
      await reply(`اختر رقمًا من 1 إلى ${pending.options.length}، أو أرسل 0 للإلغاء.`);
      return true;
    }
    pendingInputFlows.delete(sender);
    const rebuilt = removeProductSearchConcepts(pending.originalText, selected.removeConcepts || []);
    return handleNaturalLanguage(sender, rebuilt, reply, sendDocument, authorized, options);
  }
  if (pending?.kind === 'purchase-clarification' && pending.expiresAt > Date.now()) {
    if (['2', '0', 'إلغاء', 'الغاء'].includes(normalized)) {
      pendingInputFlows.delete(sender);
      await reply('تم إلغاء الطلب.');
      return true;
    }
    if (!['1', 'نعم', 'ايوه', 'أيوه'].includes(normalized)) {
      await reply('اختر 1 للشراء الآجل أو 2 للإلغاء.');
      return true;
    }
    pendingInputFlows.delete(sender);
    return handleNaturalLanguage(sender, `${pending.originalText} آجل`, reply, sendDocument, authorized, options);
  }

  // Continue a pending multi-step natural-language write (collect missing
  // parameters → confirmation → execute). Reuses the existing pendingInputFlows.
  if (pending?.kind === 'natural-write' || pending?.kind === 'natural-confirm' || pending?.kind === 'natural-read') {
    return continueNaturalWrite(sender, pending, text, normalized, reply);
  }

  const conversation = getConversationContext(sender);
  const referencedProduct = resolveContextReference(text, conversation);
  const isWriteText = /(?:بيع|مرتجع|آجل|اجل)/u.test(normalized);
  if (referencedProduct && !isWriteText
      && /(?:الأرخص|الارخص|ارخص|الأغلى|الاغلى|اغلى|الأول|الاول|التاني|الثاني|التالت|الثالث|آخر واحد|اخر واحد)/u.test(normalized)) {
    updateConversationContext(sender, { lastResolvedProduct: referencedProduct });
    await reply(`${referencedProduct.name}\nالسعر: ${money(referencedProduct.sellPrice)}\nالمتوفر: ${referencedProduct.qty} وحدة`);
    return true;
  }
  if (referencedProduct && !isWriteText && /(?:كام|كمية|كميه|فاضل|المتوفر)/u.test(normalized)) {
    updateConversationContext(sender, { lastIntent: 'product_quantity', lastResolvedProduct: referencedProduct });
    await reply(`${referencedProduct.name}\nالمتوفر: ${referencedProduct.qty} وحدة`);
    return true;
  }

  // ── A fresh natural-language message ────────────────────────────────────────
  const parsed = interpretNaturalLanguage(text);
  logger.info(
    `[nlu] orig="${text}" norm="${parsed.entities.productQuery || ''}" ` +
    `intent=${parsed.intent} outcome=${parsed.outcome} missing=${parsed.missingParam || '-'} conf=${parsed.confidence}`,
  );

  // Only a genuinely UNKNOWN intent reaches the fallback, never a known intent
  // that is merely missing a product/quantity (those are prompted below).
  if (parsed.outcome === 'unknown') {
    await reply('مش قادر أحدد عملية من الرسالة دي. اختار من القائمة (محل) أو اكتب طلب متعلق بالمخزون.');
    return true;
  }

  const resolveCategory = (term) => {
    if (!term) return null;
    const categories = listCategories();
    return categories.find((item) => {
      const n = (item.label + ' ' + item.id).toLowerCase();
      return n.includes(term) || term.includes(n.trim());
    }) || null;
  };

  const resolveProduct = (term) => {
    if (!term) return { product: null, matches: [] };
    return searchProduct(term);
  };

  const intent = parsed.intent;

  if (intent === 'cash_purchase_unsupported') {
    saveFlow(sender, { kind: 'purchase-clarification', step: 'choice', originalText: text });
    await reply('الشراء النقدي غير مدعوم حاليًا. تقصد شراء آجل؟\n1) نعم\n2) إلغاء');
    return true;
  }

  // ── reads (no DB mutation) ──────────────────────────────────────────────────
  if (['product_price', 'product_quantity', 'product_search', 'barcode_lookup'].includes(intent)) {
    const q = parsed.entities.productQuery;
    if (!q) {
      await reply('اكتب اسم أو كود المنتج اللي عايز تشوفه حالته.');
      return true;
    }
    const command = intent === 'product_price' ? 'سعر' : intent === 'product_quantity' ? 'مخزون' : null;
    const { product, matches, clarification } = intent === 'barcode_lookup'
      ? (() => { const p = findProductByExactCode(q); return { product: p, matches: p ? [p] : [] }; })()
      : resolveProduct(q);
    if (clarification) {
      return askForProductClarification(sender, clarification, text, { productQuery: q, intentLabel: command || 'بحث' }, reply);
    }
    if (product) {
      pendingInputFlows.delete(sender);
      rememberProductContext(sender, { intent, query: q, results: [product], product, source: intent === 'barcode_lookup' ? 'barcode' : 'natural-search' });
      await replyWithProduct(command || 'بحث', product, reply);
      return true;
    }
    if (matches.length) {
      rememberProductContext(sender, { intent, query: q, results: matches, product: null, source: 'natural-search' });
      saveFlow(sender, { kind: 'natural-read', command, matches });
      await reply(`${productChoices(matches)}\nأو أرسل 0 للإلغاء.`);
      return true;
    }
    await reply(productNotFoundMessage(q, intent === 'barcode_lookup'));
    return true;
  }

  if (intent === 'low_stock') {
    pendingInputFlows.delete(sender);
    const category = resolveCategory(parsed.entities.productQuery);
    const products = listProductsBelowQuantity(5, category?.id);
    if (!products.length) {
      await reply(category ? `✅ لا توجد نواقص في تصنيف ${category.label}.` : '✅ لا توجد نواقص؛ كل المنتجات المتوفرة كميتها 5 أو أكثر.');
      return true;
    }
    const label = category ? category.label : 'كل التصنيفات';
    for (const message of buildLowStockMessages(products, label)) await reply(message);
    return true;
  }

  if (intent === 'credit_view') {
    const summary = getCreditSummary();
    const unpaid = listCreditTransactions({ limit: 100 }).filter((item) => item.status !== 'paid').slice(0, 10);
    const lines = ['📒 ملخص الآجل', `لينا (عملاء): ${money(summary.receivable)}`, `علينا (موردين): ${money(summary.payable)}`, ''];
    if (unpaid.length) {
      lines.push('العمليات غير المسددة:');
      lines.push(...unpaid.map((item) => `${item.transactionType === 'sale' ? 'لينا' : 'علينا'} — ${item.productName} — ${money(item.remainingAmount)}`));
    } else {
      lines.push('لا توجد عمليات غير مسددة.');
    }
    pendingInputFlows.delete(sender);
    await reply(lines.join('\n'));
    return true;
  }

  if (intent === 'inventory_summary') {
    const active = database.prepare('SELECT COUNT(*) AS c FROM products WHERE archived = 0 AND permanently_deleted = 0').get().c;
    const low = listProductsBelowQuantity(5).length;
    const categoriesCount = listCategories().length;
    pendingInputFlows.delete(sender);
    await reply([
      '📊 ملخص المخزون',
      `المنتجات النشطة: ${active}`,
      `النواقص (أقل من 5): ${low}`,
      `التصنيفات: ${categoriesCount}`,
      '',
      'أرسل "محل" لعرض الخدمات.',
    ].join('\n'));
    return true;
  }

  if (intent === 'product_export' || intent === 'category_export') {
    if (typeof sendDocument !== 'function') {
      await reply('إرسال ملفات Excel غير متاح على مزود واتساب الحالي.');
      return true;
    }
    const term = parsed.entities.productQuery;
    const category = resolveCategory(term);
    const filters = category
      ? { category: category.id }
      : intent === 'category_export' && term
        ? (await reply('لم أجد هذا التصنيف. سأصدر كل المنتجات.'), {})
        : {};
    try {
      const { buildProductsExcel } = await import('./product-export.service.js');
      const report = await buildProductsExcel(filters);
      await sendDocument({
        buffer: report.buffer,
        filename: report.filename,
        mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        caption: `منتجات ${report.scope} — ${report.count} منتج`,
      });
      pendingInputFlows.delete(sender);
    } catch {
      await reply('تعذر إنشاء ملف Excel حاليًا. أرسل "محل" وحاول مرة أخرى.');
    }
    return true;
  }

  if (intent === 'help') {
    pendingInputFlows.delete(sender);
    await reply(buildHelpMessage(authorized));
    return true;
  }

  // ── writes: unified slot-filling collector (ask only missing → confirm → execute)
  const writeLabels = { sale: 'بيع', return: 'مرتجع', credit_sale: 'بيع آجل', credit_purchase: 'شراء آجل' };
  if (intent in writeLabels) {
    const usesContextReference = /(?:منه|منها|ده|دي|الأول|الاول|التاني|الثاني|التالت|الثالث)/u.test(text);
    const contextualWriteProduct = usesContextReference ? referencedProduct : null;
    if (!parsed.entities.productQuery && !contextualWriteProduct) {
      await reply('ممكن تكتب المنتج في طلبك: مثل "بيع 2 شاحن" أو "اطلب 2 شاحن".');
      return true;
    }
    const { product, matches, clarification } = contextualWriteProduct
      ? { product: contextualWriteProduct, matches: [], clarification: null }
      : resolveProduct(parsed.entities.productQuery);
    if (clarification) {
      return askForProductClarification(sender, clarification, text, { productQuery: parsed.entities.productQuery, intentLabel: writeLabels[intent] }, reply);
    }
    if (!product && !matches.length) {
      await reply(productNotFoundMessage(parsed.entities.productQuery, false));
      return true;
    }
    // Keep every extracted slot; if the product is ambiguous, selection merges in later.
    if (product) rememberProductContext(sender, { intent, query: parsed.entities.productQuery, results: [product], product, source: contextualWriteProduct ? 'context' : 'natural-search' });
    else rememberProductContext(sender, { intent, query: parsed.entities.productQuery, results: matches || [], source: 'natural-search' });
    return startNaturalWrite(sender, {
      kind: 'natural-write',
      target: intent,
      product: product || null,
      matches: matches || [],
      params: {
        quantity: parsed.entities.quantity ?? null,
        unitPrice: parsed.entities.unitPrice ?? null,
        partyType: parsed.entities.partyType ?? null,
      },
      idempotencyKey: `wa-nl-${randomUUID()}`,
      forceConfirmation: options.forceConfirmation === true,
    }, reply);
  }

  if (intent === 'product_add') {
    const data = { name: parsed.entities.productQuery || '', code: '', buyPrice: 0 };
    const startStep = data.name ? 'category' : 'name';
    saveFlow(sender, { kind: 'add-product', step: startStep, data });
    await reply(data.name
      ? `إضافة منتج «${data.name}»\nاختر رقم التصنيف:\n${formatCategories(listCategories())}`
      : 'إضافة منتج جديد\nأدخل اسم المنتج:');
    return true;
  }

  // Reached only if a known intent slipped through without a handler.
  pendingInputFlows.delete(sender);
  await reply('اختار من القائمة (محل) أو اكتب طلب متعلق بالمخزون.');
  return true;
}

// ── natural (NL) write stages: product → quantity → unit_price → party → confirm ─
function nextWriteStage(flow) {
  const p = flow.params;
  if (!flow.product) return 'product'; // ambiguous selection pending
  if (!p.quantity) return 'quantity';
  if (p.unitPrice == null && flow.target !== 'return') return 'unit_price';
  if (flow.target === 'credit_purchase' && !p.partyType) return 'party';
  return 'confirm';
}

function writeStagePrompt(stage, flow) {
  if (stage === 'product') return 'اختر رقم المنتج من القائمة أعلاه:\n\n❌ أرسل 0 للإلغاء';
  if (stage === 'quantity') return 'تمام، الكمية كام؟\n\n❌ أرسل 0 للإلغاء';
  if (stage === 'unit_price') return flow.target === 'sale'
    ? 'أدخل سعر الوحدة (أو 0 لسعر البيع):\n\n❌ أرسل 0 لإلغاء'
    : 'أدخل سعر الوحدة لهذه العملية:\n\n❌ أرسل 0 لإلغاء';
  if (stage === 'party') return 'الشراء من:\n1️⃣ عميل\n2️⃣ مورد\n\n❌ أرسل 0 لإلغاء';
  return '';
}

function buildNaturalConfirm(flow) {
  const p = flow.params;
  const unitPrice = p.unitPrice ?? flow.product.sellPrice;
  const labels = { sale: 'بيع', return: 'مرتجع', credit_sale: 'بيع آجل', credit_purchase: 'شراء آجل' };
  const lines = [
    `عملية ${labels[flow.target]}:`,
    `المنتج: ${flow.product.name} (${flow.product.code})`,
    `الكمية: ${p.quantity}`,
    flow.target === 'credit_purchase' ? `الطرف: ${p.partyType === 'supplier' ? 'مورد' : 'عميل'}` : null,
    `سعر الوحدة: ${money(unitPrice)}`,
    `الإجمالي: ${money(Math.round(unitPrice * p.quantity * 100) / 100)}`,
    '',
    'تأكيد؟',
    '1️⃣ تأكيد',
    '2️⃣ إلغاء',
  ];
  return lines.filter(Boolean).join('\n');
}

async function startNaturalWrite(sender, flow, reply) {
  const stage = nextWriteStage(flow);
  flow.stage = stage;
  if (stage === 'confirm' && !flow.forceConfirmation && !requiresWhatsappConfirmation()) {
    return executeNaturalWrite(sender, flow, reply);
  }
  saveFlow(sender, flow);
  if (stage === 'product') {
    await reply(`${productChoices(flow.matches)}\nأو أرسل 0 للإلغاء.`);
  } else if (stage === 'confirm') {
    await reply(buildNaturalConfirm(flow));
  } else {
    await reply(writeStagePrompt(stage, flow));
  }
  return true;
}

// One numeric input ONLY ever answers the active slot/selection — never the menu.
async function continueNaturalWrite(sender, flow, text, normalized, reply) {
  if (['0', 'إلغاء', 'الغاء', 'cancel', 'رجوع', '↩️ رجوع', 'back'].includes(normalized)) {
    pendingInputFlows.delete(sender);
    await reply('تم إلغاء العملية.');
    return true;
  }

  // Corrections are accepted only while a write is still pending. Once an
  // operation executes its flow is deleted, so this can never rewrite history.
  if (flow.stage === 'confirm') {
    const quantityCorrection = /(?:خليهم|خلي الكميه|خلي الكمية|غير الكميه|غير الكمية|العدد)\s*(\d+)/u.exec(normalized);
    const priceCorrection = /(?:خلي السعر|غير السعر|السعر)\s*(\d+(?:\.\d+)?)/u.exec(normalized);
    const contextProduct = /(?:مش ده|مش دي|التاني|الثاني|التالت|الثالث|الأول|الاول|آخر واحد|اخر واحد)/u.test(normalized)
      ? resolveContextReference(normalized, getConversationContext(sender))
      : null;
    if (quantityCorrection) {
      const quantity = Number(quantityCorrection[1]);
      if (!Number.isInteger(quantity) || quantity < 1 || (['sale', 'credit_sale'].includes(flow.target) && quantity > flow.product.qty)) {
        saveFlow(sender, flow);
        await reply(`الكمية غير صحيحة. المتوفر: ${flow.product.qty}.`);
        return true;
      }
      flow.params.quantity = quantity;
      return startNaturalWrite(sender, flow, reply);
    }
    if (priceCorrection) {
      const unitPrice = Number(priceCorrection[1]);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        saveFlow(sender, flow);
        await reply('السعر غير صحيح. اكتب سعرًا يساوي صفرًا أو أكبر.');
        return true;
      }
      flow.params.unitPrice = unitPrice;
      return startNaturalWrite(sender, flow, reply);
    }
    if (contextProduct && contextProduct.id !== flow.product?.id) {
      flow.product = contextProduct;
      rememberProductContext(sender, { intent: flow.target, results: getConversationContext(sender)?.lastSearchResults || [contextProduct], product: contextProduct, source: 'context-correction' });
      return startNaturalWrite(sender, flow, reply);
    }
  }

  // Read flow: pick from ambiguous matches then show the product.
  if (flow.kind === 'natural-read') {
    if (!flow.matches) { pendingInputFlows.delete(sender); return true; }
    const chosen = flow.matches[Number(text) - 1];
    if (!chosen) {
      saveFlow(sender, flow);
      await reply('رقم المنتج غير صحيح. اختر من القائمة أو أرسل 0 للإلغاء.');
      return true;
    }
    pendingInputFlows.delete(sender);
    rememberProductContext(sender, { intent: flow.command || 'product_search', query: flow.query || '', results: flow.matches, product: chosen, source: 'product-selection' });
    await replyWithProduct(flow.command || 'بحث', chosen, reply);
    return true;
  }

  // Write slot filling — preserves every previously collected slot.
  if (flow.stage === 'product') {
    const chosen = flow.matches[Number(text) - 1];
    if (!chosen) {
      saveFlow(sender, flow);
      await reply('رقم المنتج غير صحيح. اختر من القائمة أو أرسل 0 للإلغاء.');
      return true;
    }
    flow.product = chosen; // merge selection into slots
    rememberProductContext(sender, { intent: flow.target, results: flow.matches, product: chosen, source: 'product-selection' });
    flow.matches = [];
  } else if (flow.stage === 'quantity') {
    const digits = text.match(/\d+/g);
    const value = digits ? Number(digits.join('')) : NaN;
    if (!Number.isInteger(value) || value < 1) {
      saveFlow(sender, flow);
      await reply('أدخل الكمية برقم صحيح، أو أرسل 0 لإلغاء.');
      return true;
    }
    flow.params.quantity = value;
  } else if (flow.stage === 'unit_price') {
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0) {
      saveFlow(sender, flow);
      await reply('أدخل سعر الوحدة برقم صحيح أو 0، أو أرسل 0 لإلغاء.');
      return true;
    }
    flow.params.unitPrice = value === 0 ? flow.product.sellPrice : value;
  } else if (flow.stage === 'party') {
    const party = ['1', 'عميل', 'العميل'].includes(normalized) ? 'customer'
      : ['2', 'مورد', 'المورد'].includes(normalized) ? 'supplier' : null;
    if (!party) {
      saveFlow(sender, flow);
      await reply('اختر 1 عميل أو 2 مورد، أو أرسل 0 لإلغاء.');
      return true;
    }
    flow.params.partyType = party;
  } else if (flow.stage === 'confirm') {
    if (['1', 'تأكيد', 'تاكيد'].includes(normalized)) {
      return executeNaturalWrite(sender, flow, reply);
    }
    if (normalized === '2') {
      pendingInputFlows.delete(sender);
      await reply('تم إلغاء العملية.');
      return true;
    }
    saveFlow(sender, flow);
    await reply('أرسل 1 للتأكيد أو 2 للإلغاء.');
    return true;
  } else {
    saveFlow(sender, flow);
    await reply('أرسل 0 لإلغاء للخروج من العملية.');
    return true;
  }

  const next = nextWriteStage(flow);
  if (next === 'confirm') {
    if (!flow.forceConfirmation && !requiresWhatsappConfirmation()) {
      flow.stage = 'confirm';
      return executeNaturalWrite(sender, flow, reply);
    }
    flow.stage = 'confirm';
    saveFlow(sender, flow);
    await reply(buildNaturalConfirm(flow));
  } else {
    flow.stage = next;
    saveFlow(sender, flow);
    await reply(writeStagePrompt(next, flow));
  }
  return true;
}

// Executes only after all required slots are complete. Confirmation is governed
// by the store setting; ambiguous or incomplete operations never reach here.
async function executeNaturalWrite(sender, flow, reply) {
  const { target, product, params } = flow;
  try {
    const unitPrice = params.unitPrice ?? product.sellPrice;
    if (target === 'sale' || target === 'return') {
      if (target === 'sale' && product.qty < params.quantity) {
        saveFlow(sender, flow);
        await reply(`الكمية غير كافية. المتوفر حاليًا: ${product.qty} وحدة. أعد الكمية أو أرسل 0 للإلغاء.`);
        return true;
      }
      const result = addOperation({
        productId: product.id,
        type: target === 'sale' ? 'sale' : 'return',
        qty: params.quantity,
        price: unitPrice,
      }, adminUserId, 'whatsapp', { executionMode: flow.forceConfirmation || requiresWhatsappConfirmation() ? 'confirmed' : 'auto' });
      pendingInputFlows.delete(sender);
      await reply(`تم تنفيذ العملية بنجاح ✅\n${target === 'sale' ? 'بيع' : 'مرتجع'} ${params.quantity} × ${product.name}\nالإجمالي: ${money(Math.round(unitPrice * params.quantity * 100) / 100)}\nرقم العملية: ${result.operation.id}`);
      return true;
    }
    const result = await addCreditTransaction({
      transactionType: target === 'credit_sale' ? 'sale' : 'purchase',
      partyType: params.partyType || (target === 'credit_sale' ? 'customer' : 'supplier'),
      productId: product.id,
      quantity: params.quantity,
      unitPrice,
      idempotencyKey: flow.idempotencyKey,
    }, adminUserId, 'whatsapp', { executionMode: flow.forceConfirmation || requiresWhatsappConfirmation() ? 'confirmed' : 'auto' });
    pendingInputFlows.delete(sender);
    await reply(`${result.duplicate ? 'العملية مسجلة بالفعل' : 'تم تسجيل العملية بنجاح'} ✅\n${creditTransactionText(result.transaction)}`);
    return true;
  } catch (error) {
    saveFlow(sender, flow);
    await reply(error.status === 409
      ? 'تعذر التنفيذ لأن المخزون أو بيانات العملية تغيرت. أعد المحاولة.'
      : 'تعذر تنفيذ العملية الآن. أعد المحاولة أو أرسل 0 لإلغاء.');
    return true;
  }
}

export async function processBotMessage({ id, from, senderPhone, body, barcode = null, barcodeError = false, document = null, reply, sendDocument = null, forceConfirmation = false }) {
  if (rememberMessage(id)) return null;
  if (!/@(?:c\.us|lid)$/.test(String(from))) return false;
  const rawText = String(body || '')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  let text = normalizeConversationNumbers(rawText);
  const sender = normalizePhone(senderPhone || String(from).split('@')[0]);
  const authorized = Boolean(findEnabledAuthorizedNumber(sender));
  if (!authorized) {
    await reply('هذا الرقم غير مصرح له باستخدام البوت. أضف الرقم من لوحة التحكم أولًا.');
    return true;
  }
  const menuConfig = getWhatsappMenu();
  const { numberedItems: availableItems } = getWhatsappMenuSections(menuConfig, authorized);
  const firstWord = () => text.split(' ')[0].toLowerCase();
  const helpCommands = ['محل', 'مساعدة', 'اوامر', 'أوامر', 'قائمة'];
  const coreCommands = ['بحث', 'سعر', 'مخزون', 'منتجات', 'النواقص', 'بيع', 'مرتجع', 'إضافة', 'مصروفات', 'آجل', 'تصدير', 'استيراد', 'إلغاء', 'الغاء', 'cancel'];

  // ── Excel document routing (product import) ───────────────────────────────
  // A document is only consumed when the chat is actually inside the import-excel
  // "wait-file" step; otherwise plain documents are ignored so normal files the
  // user forwards are never acted on.
  if (document) {
    const activeImportFlow = pendingInputFlows.get(sender);
    if (document.error) {
      if (activeImportFlow?.kind === 'import-excel'
          && (activeImportFlow.step === 'wait-file' || activeImportFlow.step === 'strategy')) {
        await reply('تعذر قراءة الملف المرفق. تأكد من إرسال ملف Excel بصيغة .xlsx أو .csv وأعد إرساله.');
      }
      return true;
    }
    if (activeImportFlow?.kind === 'import-excel' && activeImportFlow.step === 'wait-file') {
      if (document.fromMe) return true;
      try {
        const parsed = await parseWorkbook(document.buffer, document.filename);
        const mapping = detectMapping(parsed.headers);
        const classified = buildClassifiedRows({
          rows: parsed.rows,
          mapping,
          headers: parsed.headers,
          categories: listCategories(),
          existingCodes: database.prepare('SELECT code FROM products WHERE code IS NOT NULL AND TRIM(code) <> \'\' AND archived = 0 AND permanently_deleted = 0').all().map((row) => row.code),
          archivedCodes: database.prepare('SELECT code FROM products WHERE code IS NOT NULL AND TRIM(code) <> \'\' AND archived = 1 AND permanently_deleted = 0').all().map((row) => row.code),
        });
        const summary = buildSummary(classified);
        saveFlow(sender, {
          kind: 'import-excel',
          step: 'strategy',
          data: { ...activeImportFlow.data, classified, summary, mapping },
        });
        const newly = summary.insert ?? 0;
        const existing = summary.existing ?? 0;
        const archivedRows = summary.archived ?? 0;
        const archivedNotice = archivedRows > 0
          ? `\n\n⚠️ يوجد ${archivedRows} منتج مؤرشف بنفس الباركود — لن يُستورد. يمكنك استعادته من لوحة التحكم.`
          : '';
        if (summary.invalid + summary.duplicate > 0) {
          await reply(`تم قراءة الملف ✓ (${document.filename})\n${formatImportSummary(summary)}${archivedNotice}\n\nملاحظة: الأسطر غير الصالحة أو المكررة لن تُستورد.\n\nاختر طريقة التعامل مع المنتجات الموجودة:\n1️⃣ إضافة الجديدة فقط\n2️⃣ إضافة وتحديث الموجود\n\nأرسل رقم الاختيار، رجوع للتراجع، أو 0 للإلغاء.`);
          return true;
        }
        await reply(`تم قراءة الملف ✓ (${document.filename})\n${formatImportSummary(summary)}${archivedNotice}\n\nاختر طريقة التعامل مع المنتجات الموجودة (${existing}):\n1️⃣ إضافة الجديدة فقط\n2️⃣ إضافة وتحديث الموجود\n\nأرسل رقم الاختيار، رجوع للتراجع، أو 0 للإلغاء.`);
      } catch (error) {
        saveFlow(sender, { kind: 'import-excel', step: 'wait-file', data: {} });
        await reply(error?.status === 422
          ? `${error.message}\nأرسل ملفًا صحيحًا أو أرسل 0 للإلغاء.`
          : 'تعذر قراءة ملف Excel. تأكد من سلامة الملف والصيغة وأعد الإرسال.');
      }
      return true;
    }
    // Document without an active import-excel wait step: ignored.
    return true;
  }

  if (!text && !barcode && !barcodeError) return false;

  if (barcodeError) {
    const existingFlow = pendingInputFlows.get(sender);
    if (existingFlow) saveFlow(sender, existingFlow);
    await reply('تعذر قراءة الباركود من الصورة. صوّره بوضوح، بدون انعكاس، واجعل الباركود كاملًا داخل الصورة ثم أرسله مرة أخرى.');
    return true;
  }

  const barcodeValue = normalizeDigits(String(barcode || '')).trim();
  let barcodeFlow = pendingInputFlows.get(sender);
  // Discard an expired flow so a late-arriving barcode never acts on a stale state.
  if (barcodeFlow?.expiresAt !== undefined && barcodeFlow.expiresAt <= Date.now()) {
    pendingInputFlows.delete(sender);
    barcodeFlow = null;
  }
  if (barcodeValue) {
    // ── Central Barcode Routing ──────────────────────────────────────────────
    // Capture the flow version at decode-completion time. If a concurrent
    // incoming message (processed in a different event-loop tick) replaced the
    // flow while the image was being decoded, isFlowStale() returns true and
    // we silently discard the result rather than acting on an outdated context.
    // (activeBarcodeJobs in service.js already handles the common cancellation
    // path; this version check is the final safety net.)
    const capturedVersion = barcodeFlow?.version;
    const isFlowStale = () => {
      if (capturedVersion === undefined) return false; // no flow existed at dispatch
      return pendingInputFlows.get(sender)?.version !== capturedVersion;
    };

    if (barcodeFlow?.kind === 'lookup') {
      if (isFlowStale()) return true;
      return handleInputFlow(sender, { ...barcodeFlow, step: 'term', matches: undefined, barcodeSource: true }, barcodeValue, reply);
    }
    if (barcodeFlow?.kind === 'operation' && ['product', 'choice'].includes(barcodeFlow.step)) {
      if (isFlowStale()) return true;
      return handleInputFlow(sender, { ...barcodeFlow, step: 'product', matches: undefined, barcodeSource: true }, barcodeValue, reply);
    }
    if (barcodeFlow?.kind === 'credit-transaction' && ['product', 'product-choice'].includes(barcodeFlow.step)) {
      if (isFlowStale()) return true;
      return handleInputFlow(sender, { ...barcodeFlow, step: 'product', matches: undefined, barcodeSource: true }, barcodeValue, reply);
    }
    if (barcodeFlow?.kind === 'add-product' && barcodeFlow.step === 'code') {
      if (isFlowStale()) return true;
      return handleInputFlow(sender, barcodeFlow, barcodeValue, reply);
    }
    if (barcodeFlow) {
      // Active flow exists but current step does not accept barcode image input.
      if (isFlowStale()) return true;
      saveFlow(sender, barcodeFlow);
      await reply('الصورة تُستخدم عند طلب اسم أو كود المنتج فقط. أكمل الخطوة الحالية نصيًا، أو أرسل 0 للإلغاء.');
      return true;
    }
    // No active flow → barcode triggers a direct product lookup.
    return handleInputFlow(sender, { kind: 'lookup', command: 'بحث', step: 'term', barcodeSource: true }, barcodeValue, reply);
  }

  if (helpCommands.includes(firstWord())) {
    pendingInputFlows.delete(sender);
    await reply(buildHelpMessage(authorized, menuConfig));
    return true;
  }

  const confirmFlow = pendingInputFlows.get(sender);
  if (confirmFlow?.kind === 'natural-read'
      && confirmFlow.expiresAt > Date.now()
      && !/^\d+$/.test(text)
      && !['0', 'إلغاء', 'الغاء', 'رجوع', 'back'].includes(text.toLocaleLowerCase('ar'))) {
    pendingInputFlows.delete(sender);
  } else
  if (['natural-confirm', 'natural-write', 'natural-read', 'natural-clarification', 'purchase-clarification'].includes(confirmFlow?.kind) && confirmFlow.expiresAt > Date.now()) {
    return handleNaturalLanguage(sender, text, reply, sendDocument, authorized, { forceConfirmation });
  }

  const activeFlow = pendingInputFlows.get(sender);
  if (activeFlow?.expiresAt <= Date.now()
      && !coreCommands.includes(firstWord())
      && !/^\d+$/.test(text)) {
    pendingInputFlows.delete(sender);
    return handleNaturalLanguage(sender, text, reply, sendDocument, authorized, { forceConfirmation });
  }
  if (activeFlow?.expiresAt <= Date.now()) {
    pendingInputFlows.delete(sender);
    if (!coreCommands.includes(firstWord()) && !/^\d+$/.test(text)) {
      await reply('انتهت مدة الاختيار. أرسل محل لعرض القائمة من جديد.');
      return true;
    }
  } else if (activeFlow
      && isSelectionStep(activeFlow)
      && text !== '0'
      && !/^\d+$/.test(text)
      && !['رجوع', 'back'].includes(text.toLocaleLowerCase('ar'))) {
    // Free text cannot be a product-number choice. Clear this context and
    // continue into the natural-language router below.
    pendingInputFlows.delete(sender);
  } else if (activeFlow && text !== '0' && !coreCommands.includes(firstWord())) {
    logProductRoute(sender, activeFlow, text, isPlainNumeric(text) ? 'numeric' : 'text', id);
    return handleInputFlow(sender, activeFlow, text, reply, sendDocument);
  } else if (activeFlow && text !== '0' && !['إلغاء', 'الغاء', 'cancel'].includes(firstWord())) {
    pendingInputFlows.delete(sender);
  }

  if (/^\d+$/.test(text)) {
    const currentFlow = pendingInputFlows.get(sender);
    logProductRoute(sender, currentFlow, text, isSelectionStep(currentFlow) ? 'numeric-selection' : 'numeric-menu', id);
    const selection = Number(text);
    if (selection === 0) {
      const removedFlow = pendingInputFlows.delete(sender);
      await reply(removedFlow ? 'تم إلغاء العملية الحالية.' : 'لا توجد عملية حالية لإلغائها.');
      return true;
    }
    const item = availableItems[selection - 1];
    if (!item) {
      await reply('رقم الاختيار غير صحيح. أرسل محل لعرض القائمة المتاحة.');
      return true;
    }
    text = item.command;
  }

  const [commandRaw, ...args] = text.split(' ');
  const command = commandRaw.toLowerCase();

  const customItem = menuConfig.items.find((item) => (
    !item.core
    && item.enabled
    && item.command.toLocaleLowerCase('ar') === text.toLocaleLowerCase('ar')
  ));
  if (customItem) {
    if (customItem.audience === 'staff' && !authorized) {
      await reply('هذا الرقم غير مصرح له باستخدام هذا الأمر.');
      return true;
    }
    await reply(customItem.response || customItem.prompt || customItem.description || customItem.label);
    return true;
  }

  if (command === 'منتجات') {
    const products = listProducts().slice(0, 20);
    await reply(products.length
      ? `المنتجات المتاحة:\n${products.map((item) => `• ${item.code} — ${item.name} — ${money(item.sellPrice)}`).join('\n')}`
      : 'لا توجد منتجات مسجلة حاليًا.');
    return true;
  }

  if (command === 'النواقص') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له بعرض نواقص المخزون. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    const categories = listCategories();
    if (!categories.length) {
      await reply('لا توجد تصنيفات مسجلة حاليًا.');
      return true;
    }
    saveFlow(sender, { kind: 'low-stock', step: 'category' });
    await reply(`اختر رقم التصنيف لعرض النواقص:\n${formatCategories(categories)}\n\nأو أرسل 0 للإلغاء.`);
    return true;
  }

  if (['بحث', 'سعر', 'مخزون'].includes(command)) {
    const term = args.join(' ').trim();
    if (!term) {
      saveFlow(sender, { kind: 'lookup', command });
      await reply('أدخل اسم أو كود المنتج:');
      return true;
    }
    return handleInputFlow(sender, { kind: 'lookup', command, step: 'term' }, term, reply);
  }

  if (['بيع', 'مرتجع'].includes(command)) {
    // A natural-language sale/return carries a product (e.g. "بيع كابل ميكرو بـ100").
    // Route it through NLU slot-filling (ask only missing params + confirm) instead
    // of forcing the user through the classic menu. Bare "بيع"/"مرتجع" remains the
    // explicit classic command; everything else is a natural write.
    if (args.length > 0) {
      return handleNaturalLanguage(sender, text, reply, sendDocument, authorized, { forceConfirmation });
    }
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له بتسجيل عمليات البيع أو المرتجع. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    if (command === 'بيع') {
      saveFlow(sender, { kind: 'operation', command, step: 'sale-mode', forceConfirmation });
      await reply('اختر نوع البيع:\n1) عميل\n2) Free\n\nأرسل رقم الاختيار أو 0 للإلغاء.');
      return true;
    }
    const term = args.join(' ').trim();
    if (!term) {
      saveFlow(sender, { kind: 'operation', command, step: 'product', forceConfirmation });
      await reply('أدخل اسم أو كود المنتج:');
      return true;
    }
    saveFlow(sender, { kind: 'operation', command, step: 'product', term, forceConfirmation });
    await reply('أدخل اسم أو كود المنتج:');
    return true;
  }

  if (text.toLocaleLowerCase('ar') === 'إضافة منتج') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له بإضافة المنتجات. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    saveFlow(sender, { kind: 'add-product', step: 'code', data: {} });
    await reply('أدخل كود المنتج الجديد:');
    return true;
  }

  if (text.toLocaleLowerCase('ar') === 'استيراد excel') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له باستيراد المنتجات. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    saveFlow(sender, { kind: 'import-excel', step: 'wait-file', data: {} });
    await reply('أرسل ملف Excel لاستيراد المنتجات (الصيغ المقبولة: .xlsx أو .csv).\n\nأو أرسل 0 للإلغاء.');
    return true;
  }

  if (text.toLocaleLowerCase('ar') === 'تصدير excel') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له بتصدير التقارير. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    saveFlow(sender, { kind: 'export-excel', step: 'pin', attempts: 0 });
    await reply('أدخل رمز تصدير Excel:');
    return true;
  }

  if (command === 'مصروفات') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له بتسجيل مصروفات الموردين. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    const suppliers = listSuppliers({ enabledOnly: true });
    if (!suppliers.length) {
      await reply('لا يوجد موردون نشطون حاليًا. أضف موردًا أو فعّله من الموقع أولًا.');
      return true;
    }
    saveFlow(sender, { kind: 'supplier-expense', step: 'supplier' });
    await reply(`اختر رقم المورد:\n${suppliers.map((supplier, index) => `${index + 1}) ${supplier.name}`).join('\n')}\n\nأرسل 0 للإلغاء.`);
    return true;
  }

  if (command === 'آجل' || command === '') {
    if (!authorized) {
      await reply('هذا الرقم غير مصرح له باستخدام نظام الآجل. أضفه من لوحة التحكم أولًا.');
      return true;
    }
    saveFlow(sender, { kind: 'credit-menu', step: 'menu' });
    await reply(creditMenuText());
    return true;
  }

  if (command === 'إلغاء' || command === 'الغاء' || command === 'cancel') {
    const removedFlow = pendingInputFlows.delete(sender);
    await reply(removedFlow ? 'تم إلغاء العملية المعلقة.' : 'لا توجد عملية معلقة لإلغائها.');
    return true;
  }

  // Free-form text that did not match any menu command → natural-language attempt.
  // Returns true when the NLU handled it (incl. low-confidence menus fallback),
  // so unknown chatter doesn't accidentally echo.
  return handleNaturalLanguage(sender, text, reply, sendDocument, authorized, { forceConfirmation });
}
