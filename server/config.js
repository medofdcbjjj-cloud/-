import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = dirname(fileURLToPath(import.meta.url));
const configuredPort = Number.parseInt(process.env.PORT || '3000', 10);
const whatsappProvider = process.env.WHATSAPP_PROVIDER === 'cloud' ? 'cloud' : 'webjs';

export const config = Object.freeze({
  host: process.env.HOST || '127.0.0.1',
  port: Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 3000,
  databasePath: process.env.DATABASE_PATH
    ? resolve(process.env.DATABASE_PATH)
    : resolve(serverDirectory, 'data', 'apple-care.sqlite'),
  whatsappProvider,
  metaWhatsapp: Object.freeze({
    graphVersion: process.env.META_GRAPH_API_VERSION || '',
    phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || '',
    displayPhone: process.env.META_WA_DISPLAY_PHONE || '',
    accessToken: process.env.META_WA_ACCESS_TOKEN || '',
    appSecret: process.env.META_APP_SECRET || '',
    verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN || '',
  }),
});
