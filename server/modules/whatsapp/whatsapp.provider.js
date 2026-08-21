import { config } from '../../config.js';
import { HttpError } from '../../lib/http-error.js';
import {
  getWhatsappStatus as getWebStatus,
  initializeWhatsapp as initializeWeb,
  sendWhatsappMessage as sendWebMessage,
  shutdownWhatsapp as shutdownWeb,
  unlinkWhatsapp as unlinkWeb,
  waitForWhatsappQr as waitForWebQr,
} from './whatsapp.service.js';
import {
  getCloudConfigurationStatus,
  initializeCloudWhatsapp,
  sendCloudText,
  shutdownCloudWhatsapp,
} from './whatsapp-cloud.service.js';

export function initializeWhatsappProvider() {
  if (config.whatsappProvider === 'cloud') initializeCloudWhatsapp();
  else initializeWeb();
}

export function getWhatsappProviderStatus() {
  if (config.whatsappProvider === 'webjs') return { provider: 'webjs', ...getWebStatus() };
  const cloud = getCloudConfigurationStatus();
  return {
    provider: 'cloud',
    status: cloud.configured ? 'configured' : 'setup_required',
    phone: cloud.phone,
    missing: cloud.missing,
  };
}

export function waitForWhatsappProviderQr() {
  if (config.whatsappProvider !== 'webjs') throw new HttpError(409, 'QR linking is only available for the WhatsApp Web provider');
  return waitForWebQr();
}

export function unlinkWhatsappProvider() {
  if (config.whatsappProvider !== 'webjs') throw new HttpError(409, 'Unlink is only available for the WhatsApp Web provider');
  return unlinkWeb();
}

export function sendWhatsappProviderMessage(phone, text) {
  return config.whatsappProvider === 'cloud' ? sendCloudText(phone, text) : sendWebMessage(phone, text);
}

export function shutdownWhatsappProvider() {
  return config.whatsappProvider === 'cloud' ? shutdownCloudWhatsapp() : shutdownWeb();
}
