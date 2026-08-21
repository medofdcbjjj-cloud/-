import { createHmac } from 'node:crypto';

process.env.WHATSAPP_PROVIDER = 'cloud';
process.env.META_GRAPH_API_VERSION = 'v-test';
process.env.META_WA_PHONE_NUMBER_ID = 'phone-id-test';
process.env.META_WA_ACCESS_TOKEN = 'access-token-test';
process.env.META_APP_SECRET = 'app-secret-test';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'verify-token-test';

const sentPayloads = [];
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (_url, options) => {
  sentPayloads.push(JSON.parse(options.body));
  return new Response(JSON.stringify({ messages: [{ id: `out-${sentPayloads.length}` }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

const { database } = await import('../server/db/connection.js');
const {
  buildInteractiveListPayload,
  enqueueCloudWebhook,
  extractCloudInboundEvents,
  handleCloudInboundEvent,
  scheduleCloudQueue,
  shutdownCloudWhatsapp,
} = await import('../server/modules/whatsapp/whatsapp-cloud.service.js');
const { verifyCloudSignature } = await import('../server/modules/whatsapp/whatsapp-cloud.routes.js');
const { app } = await import('../server/app.js');
const { getWhatsappMenu } = await import('../server/modules/whatsapp/whatsapp-menu.repository.js');
const { createAuthorizedNumber, deleteAuthorizedNumber } = await import('../server/modules/whatsapp/authorized-numbers.repository.js');
const { listCategories } = await import('../server/modules/categories/categories.repository.js');
const { addProduct } = await import('../server/modules/products/products.service.js');

const publicPhone = '+201088811122';
const staffPhone = '+201099922233';
let authorizedNumber = null;
let sequence = 0;
const testPrefix = `cloud-test-${Date.now()}`;
let testServer = null;
const cloudProduct = addProduct({
  code: `CLOUD-TEST-${Date.now()}`,
  name: 'AUTOMATED CLOUD TEST PRODUCT',
  category: listCategories()[0].id,
  sellPrice: 35,
  qty: 9,
  minQty: 3,
});
const cloudProductId = cloudProduct.id;
const cloudProductCode = cloudProduct.code;
const originalCloudQuantity = cloudProduct.quantity;
let cloudOperationId = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

function event(overrides = {}) {
  return { messageId: `${testPrefix}-${++sequence}`, from: publicPhone, text: null, selectionId: null, ...overrides };
}

try {
  authorizedNumber = createAuthorizedNumber({ phone: staffPhone, label: 'Cloud API automated test', enabled: true });
  const menu = getWhatsappMenu();
  const publicList = buildInteractiveListPayload(publicPhone, false, menu);
  const staffList = buildInteractiveListPayload(staffPhone, true, menu);
  assert(publicList.type === 'interactive' && publicList.interactive.type === 'list', 'Meta interactive list payload');
  assert(publicList.interactive.action.sections.every((section) => !section.rows.some((row) => row.id === 'menu:sale')), 'employee rows hidden from public list');
  assert(staffList.interactive.action.sections.some((section) => section.rows.some((row) => row.id === 'menu:sale')), 'employee rows shown in authorized list');

  const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
  const signature = `sha256=${createHmac('sha256', process.env.META_APP_SECRET).update(rawBody).digest('hex')}`;
  assert(verifyCloudSignature(rawBody, signature), 'Meta webhook signature accepted');
  assert(!verifyCloudSignature(rawBody, 'sha256=bad'), 'invalid Meta webhook signature rejected');

  testServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    testServer.once('listening', resolve);
    testServer.once('error', reject);
  });
  const address = testServer.address();
  const webhookUrl = `http://127.0.0.1:${address.port}/webhooks/whatsapp`;
  const verification = await nativeFetch(`${webhookUrl}?hub.mode=subscribe&hub.verify_token=verify-token-test&hub.challenge=12345`);
  assert(verification.status === 200 && await verification.text() === '12345', 'Meta webhook verification endpoint');
  const webhookBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const webhookSignature = `sha256=${createHmac('sha256', process.env.META_APP_SECRET).update(webhookBody).digest('hex')}`;
  const acceptedWebhook = await nativeFetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': webhookSignature }, body: webhookBody });
  assert(acceptedWebhook.status === 200, 'signed Meta webhook request accepted');
  const rejectedWebhook = await nativeFetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=bad' }, body: webhookBody });
  assert(rejectedWebhook.status === 401, 'unsigned Meta webhook request rejected');

  const extracted = extractCloudInboundEvents({ entry: [{ changes: [{ value: { messages: [{ id: 'm1', from: publicPhone, type: 'interactive', interactive: { list_reply: { id: 'menu:search' } } }] } }] }] });
  assert(extracted.length === 1 && extracted[0].selectionId === 'menu:search', 'interactive list reply extraction');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ text: 'محل' }));
  assert(sentPayloads[0]?.text?.body.includes('غير مصرح'), 'unregistered Cloud API number cannot use the bot');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ from: staffPhone, text: 'محل' }));
  assert(sentPayloads[0]?.type === 'interactive', 'authorized help sends the complete interactive list');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ from: staffPhone, selectionId: 'menu:search' }));
  await handleCloudInboundEvent(event({ from: staffPhone, text: cloudProductCode }));
  assert(sentPayloads.length === 2 && sentPayloads[1].text?.body.includes(cloudProductCode), 'search list flow reuses text command handler');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ from: staffPhone, text: `سعر ${cloudProductCode}` }));
  assert(sentPayloads[0]?.text?.body.includes('السعر:'), 'old text command works through Cloud API');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ selectionId: 'menu:sale' }));
  assert(sentPayloads[0]?.text?.body.includes('غير مصرح'), 'backend blocks injected employee list selection');

  sentPayloads.length = 0;
  await handleCloudInboundEvent(event({ from: staffPhone, selectionId: 'menu:sale' }));
  await handleCloudInboundEvent(event({ from: staffPhone, text: '1' }));
  await handleCloudInboundEvent(event({ from: staffPhone, text: cloudProductCode }));
  await handleCloudInboundEvent(event({ from: staffPhone, text: '1' }));
  await handleCloudInboundEvent(event({ from: staffPhone, text: '1' }));
  assert(sentPayloads[0]?.text?.body.includes('عميل') && sentPayloads[0]?.text?.body.includes('Free'), 'authorized sale list flow asks for sale mode');
  assert(sentPayloads[2]?.text?.body.includes('أدخل الكمية'), 'authorized sale list flow asks for quantity after product');
  assert(sentPayloads[3]?.text?.body.includes('تأكيد'), 'authorized sale list flow asks for confirmation');
  assert(sentPayloads[4]?.text?.body.includes('تم تنفيذ العملية بنجاح'), 'authorized sale list flow executes after confirmation');
  cloudOperationId = database.prepare("SELECT id FROM operations WHERE product_id = ? AND source = 'whatsapp' ORDER BY performed_at DESC LIMIT 1").get(cloudProductId)?.id || null;

  sentPayloads.length = 0;
  const webhookPayload = { entry: [{ changes: [{ value: { messages: [{ id: `${testPrefix}-duplicate`, from: publicPhone, text: { body: 'منتجات' } }] } }] }] };
  enqueueCloudWebhook(webhookPayload);
  enqueueCloudWebhook(webhookPayload);
  await scheduleCloudQueue();
  assert(sentPayloads.length === 1, 'persistent webhook deduplication sends one reply');
  const stored = database.prepare('SELECT status FROM whatsapp_inbound_events WHERE message_id = ?').get(`${testPrefix}-duplicate`);
  assert(stored?.status === 'processed', 'webhook event is marked processed');
} finally {
  if (testServer) await new Promise((resolve) => testServer.close(resolve));
  await shutdownCloudWhatsapp();
  database.prepare("DELETE FROM whatsapp_inbound_events WHERE message_id LIKE ?").run(`${testPrefix}%`);
  if (cloudOperationId) database.prepare('DELETE FROM operations WHERE id = ?').run(cloudOperationId);
  database.prepare('DELETE FROM products WHERE id = ?').run(cloudProductId);
  if (authorizedNumber) deleteAuthorizedNumber(authorizedNumber.id);
  database.close();
}
