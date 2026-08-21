// NL integration test — drives free-text through the real WhatsApp bot routing.
// Run: npm run test:nl-integration
import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const owner = '+201088800022';
let sequence = 0;
let authorizedNumber = null;
const products = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

async function send(body) {
  const replies = [];
  await processBotMessage({
    id: `nl-ext-${owner}-${++sequence}`,
    from: '88800022@lid',
    senderPhone: owner,
    body,
    reply: async (text) => replies.push(text),
  });
  return replies;
}

function qtyOf(productId) {
  return database.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity;
}

const rand = Date.now().toString().slice(-6);

try {
  const staleTestAuthorization = database.prepare(
    "SELECT id FROM whatsapp_authorized_numbers WHERE phone = ? AND label = 'NL automated test'",
  ).get(owner);
  if (staleTestAuthorization) deleteAuthorizedNumber(staleTestAuthorization.id);
  authorizedNumber = createAuthorizedNumber({ phone: owner, label: 'NL automated test', enabled: true });
  const category = listCategories()[0].id;
  const lookupName = `قرصفرصة${rand}`;
  const saleName = `زنبركصوت${rand}`;
  const lookup = addProduct({ code: `NL-READ-${Date.now()}`, name: lookupName, category, sellPrice: 40, qty: 5, minQty: 1 });
  products.push(lookup.id);
  const sale = addProduct({ code: `NL-SALE-${Date.now()}`, name: saleName, category, sellPrice: 30, qty: 5, minQty: 1 });
  products.push(sale.id);

  // low-confidence chatter → menus fallback, never silent failure
  const noise = await send('اهلا ازيك عامل ايه');
  assert(noise.some((r) => r.includes('مش قادر أحدد')), 'low-confidence free text falls back to a menu hint');

  // read: natural price question resolves the product
  const price = await send(`بكام ${lookupName}`);
  assert(price.some((r) => r.includes('السعر') && r.includes(lookup.code)), 'NL price read resolves product and replies');

  // read: natural stock question
  const stock = await send(`الرصيد ${saleName} كام`);
  assert(stock.some((r) => r.includes('المتوفر') && r.includes('5')), 'NL stock read replies with current qty');

  // write: sale first asks for confirmation WITHOUT mutating…
  const confirmReq = await send(`بيع 2 ${saleName} بـ30`);
  assert(confirmReq.some((r) => r.includes('تأكيد؟')), 'NL sale requires confirmation');
  assert(qtyOf(sale.id) === 5, 'NL sale does not mutate before confirmation');

  // …and a cancel (2) aborts it, still no mutation
  await send('2');
  assert(qtyOf(sale.id) === 5, 'NL sale cancelled, qty unchanged');

  // confirmation executes the write through the existing business service
  const confirmExec = await send(`بيع 2 ${saleName} بـ30`);
  assert(confirmExec.some((r) => r.includes('تأكيد؟')), 'NL sale re-requests confirmation');
  await send('1');
  assert(qtyOf(sale.id) === 3, 'NL confirmed sale decrements inventory');

  // write: unknown product never touches the DB
  const missing = await send(`بيع 2 fooobar${rand}`);
  assert(missing.some((r) => r.includes('لم يتم العثور')), 'NL write with unknown product reports not-found');
  assert(qtyOf(sale.id) === 3, 'NL failed write leaves inventory untouched');
} finally {
  for (const id of products) database.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (authorizedNumber) deleteAuthorizedNumber(authorizedNumber.id);
  database.close();
}
process.stdout.write('\nNL integration tests completed.\n');
