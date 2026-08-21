import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { getStoreSettings, saveStoreSettings } from '../server/modules/settings/store.service.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';

const stamp = Date.now();
const originalSettings = getStoreSettings();
const code = `CONF-${stamp}`;
const product = addProduct({
  code,
  name: `منتج تأكيد ${stamp}`,
  category: listCategories()[0].id,
  sellPrice: 100,
  qty: 12,
  minQty: 1,
});
const phone = `+2015${String(stamp).slice(-7)}`;
const authorization = createAuthorizedNumber({ phone, label: `CONFIRM-TEST-${stamp}`, enabled: true });
let sequence = 0;
const operationIds = [];
const failures = [];

function assert(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
}

function setConfirmation(value) {
  const result = saveStoreSettings({ name: originalSettings.name, requireWhatsappConfirmation: value });
  if (!result.ok) throw new Error('Could not update confirmation setting for test');
}

async function send(body, id = `confirm-${stamp}-${++sequence}`) {
  const replies = [];
  await processBotMessage({
    id,
    from: `${phone.slice(1)}@lid`,
    senderPhone: phone,
    body,
    reply: async (message) => replies.push(message),
  });
  return replies.join('\n');
}

function rememberLatestOperation() {
  const row = database.prepare("SELECT id FROM operations WHERE product_id = ? AND source = 'whatsapp' ORDER BY performed_at DESC, id DESC LIMIT 1").get(product.id);
  if (row?.id && !operationIds.includes(row.id)) operationIds.push(row.id);
  return row;
}

try {
  setConfirmation(true);
  await send('بيع');
  await send('1');
  await send(code);
  const confirmationPrompt = await send('1');
  assert(confirmationPrompt.includes('تأكيد'), 'confirmation ON waits before execution');
  assert(database.prepare("SELECT COUNT(*) AS count FROM operations WHERE product_id = ? AND source = 'whatsapp'").get(product.id).count === 0, 'confirmation ON does not mutate stock early');
  const confirmed = await send('1');
  assert(confirmed.includes('تم تنفيذ العملية بنجاح'), 'confirmation ON executes after approval');
  rememberLatestOperation();

  setConfirmation(false);
  await send('بيع');
  await send('1');
  await send(code);
  const direct = await send('1');
  assert(direct.includes('تم تنفيذ العملية بنجاح') && !direct.includes('تأكيد؟'), 'confirmation OFF executes after final required slot');
  rememberLatestOperation();

  await send('بيع');
  await send('1');
  await send(code);
  const beforeDuplicate = database.prepare("SELECT COUNT(*) AS count FROM operations WHERE product_id = ? AND source = 'whatsapp'").get(product.id).count;
  const duplicateId = `confirm-duplicate-${stamp}`;
  const firstDuplicate = await send('1', duplicateId);
  const secondDuplicate = await send('1', duplicateId);
  const afterDuplicate = database.prepare("SELECT COUNT(*) AS count FROM operations WHERE product_id = ? AND source = 'whatsapp'").get(product.id).count;
  assert(firstDuplicate.includes('تم تنفيذ العملية بنجاح') && secondDuplicate === '', 'duplicate message produces one response');
  assert(afterDuplicate === beforeDuplicate + 1, 'duplicate message executes exactly once');
  rememberLatestOperation();

  await send('بيع');
  await send('1');
  const missingProduct = await send('غير-موجود');
  assert(missingProduct.includes('لم يتم العثور') || missingProduct.includes('غير مسجل'), 'confirmation OFF never bypasses product resolution');
} finally {
  setConfirmation(originalSettings.requireWhatsappConfirmation);
  database.exec('BEGIN IMMEDIATE');
  try {
    const removeOperation = database.prepare('DELETE FROM operations WHERE id = ?');
    for (const id of operationIds) removeOperation.run(id);
    database.prepare('DELETE FROM products WHERE id = ?').run(product.id);
    deleteAuthorizedNumber(authorization.id);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  database.close();
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}
console.log('WHATSAPP CONFIRMATION SETTING PASSED');
