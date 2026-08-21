import { Router } from 'express';
import { HttpError } from '../../lib/http-error.js';
import { getStoreSettings, saveStoreSettings } from './store.service.js';
import { writeAuditLog } from '../audit/audit.service.js';

export const settingsRouter = Router();

settingsRouter.get('/', (_request, response) => {
  const settings = getStoreSettings();
  response.json({
    shopName: settings.name,
    defaultMinStock: settings.defaultMinStock,
    requireWhatsappConfirmation: settings.requireWhatsappConfirmation,
    store: {
      name: settings.name,
      phone: settings.phone,
      address: settings.address,
      currency: settings.currency,
      businessType: settings.businessType,
      defaultLanguage: settings.defaultLanguage,
      invoiceHeader: settings.invoiceHeader,
      whatsappNumber: settings.whatsappNumber,
      logo: settings.logo,
    },
  });
});

settingsRouter.put('/', (request, response) => {
  const body = request.body || {};
  const name = typeof body.shopName === 'string' ? body.shopName.trim() : typeof body.name === 'string' ? body.name.trim() : '';
  const input = {
    name,
    phone: body.phone,
    address: body.address,
    currency: body.currency,
    businessType: body.businessType,
    defaultLanguage: body.defaultLanguage,
    invoiceHeader: body.invoiceHeader,
    whatsappNumber: body.whatsappNumber,
    logo: typeof body.logo === 'string' ? body.logo : undefined,
    defaultMinStock: body.defaultMinStock,
    requireWhatsappConfirmation: body.requireWhatsappConfirmation,
  };
  const result = saveStoreSettings(input);
  if (!result.ok) throw new HttpError(422, 'Validation failed', result.details);
  writeAuditLog({
    action: 'settings_update',
    entity: 'settings',
    entityId: 'store',
    source: 'dashboard',
    actorId: request.auth.user.id,
    metadata: { fields: Object.keys(body).filter((key) => key !== 'logo') },
  });
  const settings = getStoreSettings();
  response.json({
    shopName: settings.name,
    defaultMinStock: settings.defaultMinStock,
    requireWhatsappConfirmation: settings.requireWhatsappConfirmation,
    store: {
      name: settings.name,
      phone: settings.phone,
      address: settings.address,
      currency: settings.currency,
      businessType: settings.businessType,
      defaultLanguage: settings.defaultLanguage,
      invoiceHeader: settings.invoiceHeader,
      whatsappNumber: settings.whatsappNumber,
      logo: settings.logo,
    },
  });
});
