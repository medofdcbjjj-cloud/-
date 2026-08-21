import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { getStoreSettings, saveStoreSettings } from '../server/modules/settings/store.service.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';
import { processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { setVoiceTranscriberForTests, transcribeVoiceSamples } from '../server/modules/whatsapp/voice-transcription.service.js';

const stamp = Date.now();
const originalSettings = getStoreSettings();
const product = addProduct({
  code: `VOICE-${stamp}`,
  name: `صوتاختبار${String(stamp).slice(-6)}`,
  category: listCategories()[0].id,
  sellPrice: 100,
  qty: 8,
  minQty: 1,
});
const phone = `+2016${String(stamp).slice(-7)}`;
const authorization = createAuthorizedNumber({ phone, label: `VOICE-TEST-${stamp}`, enabled: true });
const operationIds = [];
const failures = [];
let sequence = 0;

function assert(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else failures.push(label);
}

async function send(body, { id = `voice-${stamp}-${++sequence}`, forceConfirmation = false } = {}) {
  const replies = [];
  await processBotMessage({
    id,
    from: `${phone.slice(1)}@lid`,
    senderPhone: phone,
    body,
    forceConfirmation,
    reply: async (message) => replies.push(message),
  });
  return replies.join('\n');
}

try {
  saveStoreSettings({ name: originalSettings.name, requireWhatsappConfirmation: false });
  setVoiceTranscriberForTests(async () => ({ text: `بيع اتنين ${product.name} بمية` }));
  const transcription = await transcribeVoiceSamples(new Float32Array(16_000));
  assert(transcription.text.includes('بيع اتنين') && transcription.trustedForWrite === false, 'local voice transcription feeds one text result marked unsafe for direct write');

  const preview = await send(transcription.text, { forceConfirmation: true });
  assert(preview.includes('تأكيد؟') && preview.includes(product.name), 'voice write always requires confirmation when global setting is OFF');
  const before = database.prepare("SELECT COUNT(*) AS count FROM operations WHERE product_id = ? AND source = 'whatsapp'").get(product.id).count;
  assert(before === 0, 'voice write does not mutate before confirmation');
  const executed = await send('١');
  assert(executed.includes('تم تنفيذ العملية بنجاح'), 'voice write executes through existing confirmation flow');
  const operation = database.prepare("SELECT id FROM operations WHERE product_id = ? AND source = 'whatsapp' ORDER BY performed_at DESC, id DESC LIMIT 1").get(product.id);
  if (operation?.id) operationIds.push(operation.id);

  setVoiceTranscriberForTests(async () => ({ text: '' }));
  let unclearRejected = false;
  try { await transcribeVoiceSamples(new Float32Array(16_000)); } catch (error) { unclearRejected = error.message === 'VOICE_TRANSCRIPTION_UNCLEAR'; }
  assert(unclearRejected, 'unclear voice is rejected before NLU');

  let longRejected = false;
  try { await transcribeVoiceSamples(new Float32Array(16_000 * 91)); } catch (error) { longRejected = error.message === 'VOICE_AUDIO_TOO_LONG'; }
  assert(longRejected, 'voice longer than safety limit is rejected');

  const duplicateId = `voice-dedupe-${stamp}`;
  const first = await send('محل', { id: duplicateId });
  const second = await send('محل', { id: duplicateId });
  assert(first.includes('Apple Care') && second === '', 'same voice/message id enters bot once');
} finally {
  setVoiceTranscriberForTests(null);
  saveStoreSettings({ name: originalSettings.name, requireWhatsappConfirmation: originalSettings.requireWhatsappConfirmation });
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const id of operationIds) database.prepare('DELETE FROM operations WHERE id = ?').run(id);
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
console.log('LOCAL VOICE MESSAGE TESTS PASSED');
