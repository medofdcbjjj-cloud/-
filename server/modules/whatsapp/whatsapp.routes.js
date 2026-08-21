import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import {
  getWhatsappProviderStatus,
  sendWhatsappProviderMessage,
  unlinkWhatsappProvider,
  waitForWhatsappProviderQr,
} from './whatsapp.provider.js';
import {
  createAuthorizedNumber,
  deleteAuthorizedNumber,
  getAuthorizedNumber,
  listAuthorizedNumbers,
  normalizePhone,
  updateAuthorizedNumber,
} from './authorized-numbers.repository.js';
import { getWhatsappMenu, resetWhatsappMenu, saveWhatsappMenu } from './whatsapp-menu.repository.js';
import { getStoreName } from '../settings/store.service.js';

export const whatsappRouter = Router();

whatsappRouter.get('/menu', (_request, response) => {
  response.json(getWhatsappMenu());
});

whatsappRouter.put('/menu', (request, response) => {
  response.json(saveWhatsappMenu(request.body));
});

whatsappRouter.post('/menu/reset', (_request, response) => {
  response.json(resetWhatsappMenu());
});

function validateAuthorizedNumber(input) {
  const phone = normalizePhone(input?.phone);
  const label = typeof input?.label === 'string' ? input.label.trim() : '';
  const enabled = input?.enabled !== false;
  const details = {};
  if (!phone) details.phone = 'Phone must include a country code and contain 8 to 15 digits';
  if (label.length > 60) details.label = 'Label must not exceed 60 characters';
  if (Object.keys(details).length) throw new HttpError(422, 'Validation failed', details);
  return { phone, label, enabled };
}

whatsappRouter.get('/authorized-numbers', (_request, response) => {
  response.json(listAuthorizedNumbers());
});

whatsappRouter.post('/authorized-numbers', (request, response) => {
  try {
    response.status(201).json(createAuthorizedNumber(validateAuthorizedNumber(request.body)));
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed')) throw new HttpError(409, 'Phone number already exists');
    throw error;
  }
});

whatsappRouter.put('/authorized-numbers/:id', (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1 || !getAuthorizedNumber(id)) throw new HttpError(404, 'Authorized number not found');
  try {
    response.json(updateAuthorizedNumber(id, validateAuthorizedNumber(request.body)));
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed')) throw new HttpError(409, 'Phone number already exists');
    throw error;
  }
});

whatsappRouter.post('/authorized-numbers/:id/test', async (request, response) => {
  const id = Number(request.params.id);
  const authorizedNumber = Number.isInteger(id) ? getAuthorizedNumber(id) : null;
  if (!authorizedNumber) throw new HttpError(404, 'Authorized number not found');
  try {
    const result = await sendWhatsappProviderMessage(
      authorizedNumber.phone,
      `رسالة اختبار من بوت ${getStoreName()} ✅\nإذا وصلتك هذه الرسالة، فإرسال واتساب يعمل بنجاح. أرسل كلمة: محل`,
    );
    response.json(result);
  } catch (error) {
    throw new HttpError(503, error.message || 'Could not send WhatsApp test message');
  }
});

whatsappRouter.delete('/authorized-numbers/:id', (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || !deleteAuthorizedNumber(id)) throw new HttpError(404, 'Authorized number not found');
  response.status(204).end();
});

whatsappRouter.get('/status', (_request, response) => {
  response.json(getWhatsappProviderStatus());
});

whatsappRouter.post('/qr', async (_request, response) => {
  try {
    response.json(await waitForWhatsappProviderQr());
  } catch {
    throw new HttpError(503, 'WhatsApp Web could not generate a QR code');
  }
});

whatsappRouter.delete('/link', async (_request, response) => {
  await unlinkWhatsappProvider();
  response.status(204).end();
});
