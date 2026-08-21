import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { listProductsBelowQuantity } from '../server/modules/products/products.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const testProduct = addProduct({
  code: `BOT-TEST-${Date.now()}`,
  name: 'AUTOMATED BOT TEST PRODUCT',
  category: listCategories()[0].id,
  sellPrice: 35,
  qty: 9,
  minQty: 3,
});
const productId = testProduct.id;
const productCode = testProduct.code;
const authorizedPhone = '+201099900011';
const authorizedFrom = '99900011@lid';
const publicFrom = '88800022@lid';
const publicPhone = '+201088800022';
const deniedFrom = '66600044@lid';
const deniedPhone = '+201066600044';
const originalQuantity = database.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity;
const createdOperationIds = [];
const createdSupplierPaymentIds = [];
const authorizedNumbers = [];
let createdProductId = null;
let sequence = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

async function send({ from, senderPhone, body, barcode, barcodeError, id, replies = [], documents = [] }) {
  const handled = await processBotMessage({
    id: id || `bot-test-${++sequence}`,
    from,
    senderPhone,
    body,
    barcode,
    barcodeError,
    reply: async (text) => replies.push(text),
    sendDocument: async (document) => documents.push(document),
  });
  return { handled, replies, documents };
}

try {
  authorizedNumbers.push(createAuthorizedNumber({ phone: authorizedPhone, label: 'Automated test', enabled: true }));
  authorizedNumbers.push(createAuthorizedNumber({ phone: publicPhone, label: 'Automated customer commands', enabled: true }));
  authorizedNumbers.push(createAuthorizedNumber({ phone: '+201077700033', label: 'Automated isolated sender', enabled: true }));

  const deniedHelp = await send({ from: deniedFrom, senderPhone: deniedPhone, body: 'محل' });
  assert(deniedHelp.replies[0].includes('غير مصرح'), 'unregistered number cannot use the bot');
  const publicHelp = await send({ from: publicFrom, senderPhone: publicPhone, body: 'محل' });
  assert(publicHelp.handled && publicHelp.replies[0].includes('Apple Care'), 'public help command');
  assert(publicHelp.replies[0].includes('أوامر الموظفين'), 'registered number receives the complete menu');

  const staffHelp = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'مساعدة' });
  assert(staffHelp.replies[0].includes('أوامر الموظفين'), 'employee menu shown to authorized users');
  assert(staffHelp.replies[0].includes('إضافة منتج') && staffHelp.replies[0].includes('المصروفات') && staffHelp.replies[0].includes('تصدير Excel') && !staffHelp.replies[0].includes('تأكيد العملية'), 'staff menu includes products, supplier expenses and Excel export and hides confirmation');
  assert(publicHelp.replies[0].includes('1)') && publicHelp.replies[0].includes('0) إلغاء'), 'help displays numbered menu choices');

  const numericSearchStart = await send({ from: publicFrom, senderPhone: '+201088800022', body: '1' });
  assert(numericSearchStart.replies[0].includes('اسم أو كود المنتج'), 'numeric search selection asks for product code');
  const numericSearchResult = await send({ from: publicFrom, senderPhone: '+201088800022', body: productCode });
  assert(numericSearchResult.replies[0].includes(productCode), 'next message completes numeric search flow');

  const secondPublicFrom = '77700033@lid';
  const secondPublicPhone = '+201077700033';
  await send({ from: publicFrom, senderPhone: '+201088800022', body: '2' });
  const isolatedSender = await send({ from: secondPublicFrom, senderPhone: secondPublicPhone, body: productCode });
  assert(!isolatedSender.replies.some((message) => message.includes('السعر') || message.includes('المتوفر')), 'numeric flows are isolated per sender');
  const numericPriceResult = await send({ from: publicFrom, senderPhone: '+201088800022', body: productCode });
  assert(numericPriceResult.replies[0].includes('السعر'), 'numeric price flow returns product price');

  await send({ from: publicFrom, senderPhone: '+201088800022', body: '3' });
  const cancelNumericFlow = await send({ from: publicFrom, senderPhone: '+201088800022', body: '0' });
  assert(cancelNumericFlow.replies[0].includes('تم إلغاء'), 'zero cancels the current numeric flow');

  for (const [body, label] of [
    [`بحث ${productCode}`, 'search command'],
    [`سعر ${productCode}`, 'price command'],
    [`مخزون ${productCode}`, 'inventory command'],
    ['منتجات', 'products command'],
  ]) {
    const result = await send({ from: publicFrom, senderPhone: '+201088800022', body });
    assert(result.handled && result.replies.length === 1, label);
  }

  const unauthorizedLowStock = await send({ from: deniedFrom, senderPhone: deniedPhone, body: 'النواقص' });
  assert(unauthorizedLowStock.replies[0].includes('غير مصرح'), 'low-stock report is restricted to authorized staff');
  const categories = listCategories();
  const lowStockCategoryIndex = categories.findIndex((category) => listProductsBelowQuantity(5, category.id).length > 0);
  const lowStockStart = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'النواقص' });
  assert(categories.every((category) => lowStockStart.replies[0].includes(category.label)), 'low-stock flow lists product categories first');
  const lowStockResult = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: String(lowStockCategoryIndex + 1) });
  const expectedLowStock = listProductsBelowQuantity(5, categories[lowStockCategoryIndex].id);
  const lowStockText = lowStockResult.replies.join('\n');
  assert(expectedLowStock.every((product) => lowStockText.includes(product.name)), 'low-stock flow returns the selected category only');
  assert(!lowStockText.includes('الكود:'), 'low-stock output contains names and quantities without barcodes');

  const multipleSearch = await send({ from: publicFrom, senderPhone: '+201088800022', body: 'بحث UGREEN' });
  assert(multipleSearch.replies[0].includes('اختر رقم المنتج') && multipleSearch.replies[0].includes('1)'), 'multiple search results are numbered');
  const selectedSearch = await send({ from: publicFrom, senderPhone: '+201088800022', body: '2' });
  assert(selectedSearch.replies[0].includes('الكود:') && selectedSearch.replies[0].includes('UGREEN'), 'search continues with the selected result');

  const barcodeSearch = await send({ from: publicFrom, senderPhone: '+201088800022', body: '', barcode: productCode });
  assert(barcodeSearch.replies[0].includes(productCode), 'barcode image value searches without manual typing');
  const missingBarcode = await send({ from: publicFrom, senderPhone: '+201088800022', body: '', barcode: '6970280943950' });
  assert(missingBarcode.replies[0].includes('❌ الباركود غير مسجل') || missingBarcode.replies[0].includes('غير مسجل في المنتجات'), 'decoded unknown barcode is distinguished from an unreadable image');
  const unreadableBarcode = await send({ from: publicFrom, senderPhone: '+201088800022', body: '', barcodeError: true });
  assert(unreadableBarcode.replies[0].includes('تعذر قراءة الباركود'), 'unreadable barcode image returns clear guidance');

  const unauthorizedSale = await send({ from: deniedFrom, senderPhone: deniedPhone, body: `بيع ${productCode} 1` });
  assert(unauthorizedSale.replies[0].includes('غير مصرح'), 'unauthorized sale blocked');
  assert(database.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity === originalQuantity, 'blocked sale leaves stock unchanged');

  const saleStart = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'بيع' });
  assert(saleStart.replies[0].includes('عميل') && saleStart.replies[0].includes('Free'), 'sale flow asks for customer or Free first');
  const customerSale = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(customerSale.replies[0].includes('اسم أو كود'), 'customer sale asks for product after choosing mode');
  const saleProduct = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '', barcode: productCode });
  assert(saleProduct.replies[0].includes('أدخل الكمية'), 'sale accepts a barcode image for the product step');
  const sale = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(sale.replies[0].includes('تأكيد'), 'sale asks for confirmation');
  const confirmedSale = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(confirmedSale.replies[0].includes('تم تنفيذ العملية بنجاح'), 'confirmed sale executes');
  const saleOperation = database.prepare("SELECT id FROM operations WHERE product_id = ? AND source = 'whatsapp' ORDER BY performed_at DESC LIMIT 1").get(productId);
  createdOperationIds.push(saleOperation.id);
  assert(database.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity === originalQuantity - 1, 'step-by-step sale decrements stock once');

  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'بيع' });
  const freeMode = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '2' });
  assert(freeMode.replies[0].includes('Free') && freeMode.replies[0].includes('اسم أو كود'), 'Free sale asks for product after choosing mode');
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: productCode });
  const freeSale = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(freeSale.replies[0].includes('تأكيد'), 'Free sale asks for confirmation');
  const confirmedFreeSale = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(confirmedFreeSale.replies[0].includes('Free') && confirmedFreeSale.replies[0].includes('الإجمالي'), 'Free sale completes with zero total');
  const freeSaleOperation = database.prepare("SELECT id, unit_price AS price FROM operations WHERE product_id = ? AND source = 'whatsapp' AND id <> ? ORDER BY performed_at DESC LIMIT 1").get(productId, saleOperation.id);
  createdOperationIds.push(freeSaleOperation.id);
  assert(freeSaleOperation.price === 0, 'Free sale is stored with zero unit price');

  const returned = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: `مرتجع ${productCode} 2` });
  assert(returned.replies[0].includes('تأكيد'), 'direct return requires confirmation');
  const confirmedReturn = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  assert(confirmedReturn.replies[0].includes('تم تنفيذ العملية بنجاح'), 'confirmed direct return executes');
  const returnOperation = database.prepare("SELECT id FROM operations WHERE product_id = ? AND source = 'whatsapp' AND type = 'return' ORDER BY performed_at DESC LIMIT 1").get(productId);
  createdOperationIds.push(returnOperation.id);
  assert(database.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity === originalQuantity, 'return restores stock');

  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'بيع' });
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '0' });
  const afterCancel = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: productCode });
  assert(!afterCancel.replies.some((message) => message.includes('أدخل الكمية')), 'cancel stops the step-by-step operation');

  const testProductCode = `WA-TEST-${Date.now()}`;
  const addStart = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'إضافة منتج' });
  assert(addStart.replies[0].includes('كود المنتج'), 'add product flow starts with code');
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: testProductCode });
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'منتج اختبار واتساب' });
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '150' });
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '5' });
  const addFinished = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1' });
  const createdProduct = database.prepare('SELECT id FROM products WHERE code = ?').get(testProductCode);
  createdProductId = createdProduct?.id || null;
  assert(addFinished.replies[0].includes('تمت إضافة المنتج بنجاح') && createdProductId, 'add product flow saves the product after all steps');

  const unauthorizedExpense = await send({ from: deniedFrom, senderPhone: deniedPhone, body: 'مصروفات' });
  assert(unauthorizedExpense.replies[0].includes('غير مصرح'), 'supplier expenses are restricted to authorized staff');
  const expenseStart = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'مصروفات' });
  assert(expenseStart.replies[0].includes('VIDVIE') && expenseStart.replies[0].includes('UGREEN') && expenseStart.replies[0].includes('ANKER'), 'supplier expense flow lists enabled suppliers');
  const expenseAmountPrompt = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '2' });
  assert(expenseAmountPrompt.replies[0].includes('UGREEN') && expenseAmountPrompt.replies[0].includes('المبلغ'), 'supplier expense flow asks for amount after supplier');
  const expenseFinished = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '250' });
  assert(expenseFinished.replies[0].includes('تم تسجيل المصروف بنجاح'), 'supplier expense is recorded through WhatsApp');
  const supplierPayment = database.prepare("SELECT id FROM supplier_payments WHERE supplier_id = 'supplier-ugreen' AND source = 'whatsapp' ORDER BY paid_at DESC, id DESC LIMIT 1").get();
  if (supplierPayment) createdSupplierPaymentIds.push(supplierPayment.id);
  assert(Boolean(supplierPayment), 'supplier expense persists in SQLite');

  const unauthorizedExport = await send({ from: deniedFrom, senderPhone: deniedPhone, body: 'تصدير Excel' });
  assert(unauthorizedExport.replies[0].includes('غير مصرح'), 'Excel export is restricted to authorized staff');
  const exportStart = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: 'تصدير Excel' });
  assert(exportStart.replies[0].includes('رمز تصدير'), 'Excel export asks for the PIN first');
  const wrongPin = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '9999' });
  assert(wrongPin.replies[0].includes('الرمز غير صحيح'), 'Excel export rejects an incorrect PIN');
  const periodPrompt = await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '2026' });
  assert(periodPrompt.replies[0].includes('اليوم') && periodPrompt.replies[0].includes('الأسبوع') && periodPrompt.replies[0].includes('الشهر') && periodPrompt.replies[0].includes('الكل'), 'Excel export asks for the report period');
  const exportedDocuments = [];
  await send({ from: authorizedFrom, senderPhone: authorizedPhone, body: '1', documents: exportedDocuments });
  assert(exportedDocuments.length === 1 && exportedDocuments[0].filename.endsWith('.xlsx'), 'Excel export sends one XLSX document');
  assert(exportedDocuments[0].buffer.subarray(0, 2).toString() === 'PK', 'exported document is a valid XLSX container');

  const duplicateReplies = [];
  await send({ from: publicFrom, senderPhone: '+201088800022', body: 'محل', id: 'duplicate-message', replies: duplicateReplies });
  await send({ from: publicFrom, senderPhone: '+201088800022', body: 'محل', id: 'duplicate-message', replies: duplicateReplies });
  assert(duplicateReplies.length === 1, 'duplicate WhatsApp event sends one reply');
} finally {
  database.exec('BEGIN IMMEDIATE');
  try {
    const removeOperation = database.prepare('DELETE FROM operations WHERE id = ?');
    createdOperationIds.forEach((id) => removeOperation.run(id));
    const removeSupplierPayment = database.prepare('DELETE FROM supplier_payments WHERE id = ?');
    createdSupplierPaymentIds.forEach((id) => removeSupplierPayment.run(id));
    database.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(originalQuantity, productId);
    if (createdProductId) database.prepare('DELETE FROM products WHERE id = ?').run(createdProductId);
    database.prepare('DELETE FROM products WHERE id = ?').run(productId);
    authorizedNumbers.forEach((item) => deleteAuthorizedNumber(item.id));
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  database.close();
}
