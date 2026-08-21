import { Router } from 'express';
import { getStoreSettings } from './store.service.js';

// Minimal, non-sensitive store identity exposed publicly so the login screen (and
// any pre-auth surface) can render the store name/branding without authenticating.
export const publicStoreRouter = Router();

publicStoreRouter.get('/identity', (_request, response) => {
  const settings = getStoreSettings();
  response.json({
    name: settings.name,
    logo: settings.logo,
    currency: settings.currency,
  });
});