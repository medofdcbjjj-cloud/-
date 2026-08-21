import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { config } from '../../config.js';
import { enqueueCloudWebhook, getCloudConfigurationStatus } from './whatsapp-cloud.service.js';

export const whatsappCloudWebhookRouter = Router();

export function verifyCloudSignature(rawBody, signature, secret = config.metaWhatsapp.appSecret) {
  if (!secret || !Buffer.isBuffer(rawBody) || typeof signature !== 'string' || !signature.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'), 'utf8');
  const received = Buffer.from(signature.slice(7), 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

whatsappCloudWebhookRouter.get('/', (request, response) => {
  if (config.whatsappProvider !== 'cloud') return response.status(404).end();
  const mode = request.query['hub.mode'];
  const token = request.query['hub.verify_token'];
  const challenge = request.query['hub.challenge'];
  if (mode === 'subscribe' && token === config.metaWhatsapp.verifyToken && challenge) return response.status(200).send(String(challenge));
  return response.status(403).end();
});

whatsappCloudWebhookRouter.post('/', (request, response) => {
  if (config.whatsappProvider !== 'cloud') return response.status(404).end();
  if (!getCloudConfigurationStatus().configured) return response.status(503).json({ error: 'Meta WhatsApp is not configured' });
  if (!verifyCloudSignature(request.rawBody, request.get('x-hub-signature-256'))) return response.status(401).json({ error: 'Invalid webhook signature' });
  enqueueCloudWebhook(request.body);
  return response.status(200).send('EVENT_RECEIVED');
});
