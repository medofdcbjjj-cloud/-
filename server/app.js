import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkDatabaseConnection } from './db/connection.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { categoriesRouter } from './modules/categories/categories.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { operationsRouter } from './modules/operations/operations.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import { productImportRouter } from './modules/products/product-import.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { authenticate } from './middleware/authenticate.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { publicStoreRouter } from './modules/settings/public-store.routes.js';
import { suppliersRouter } from './modules/suppliers/suppliers.routes.js';
import { whatsappRouter } from './modules/whatsapp/whatsapp.routes.js';
import { whatsappCloudWebhookRouter } from './modules/whatsapp/whatsapp-cloud.routes.js';
import { creditRouter } from './modules/credit/credit.routes.js';
import { getStartupStatus } from './startup.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { backupsRouter } from './modules/backups/backups.routes.js';

const maintenanceFlag = resolve('server/data/maintenance.flag');

export const app = express();

app.disable('x-powered-by');
app.use(express.json({
  limit: '100kb',
  verify: (request, _response, buffer) => {
    if (request.originalUrl.startsWith('/webhooks/whatsapp')) request.rawBody = Buffer.from(buffer);
  },
}));

app.use((request, response, next) => {
  if (!existsSync(maintenanceFlag)) return next();
  if (request.path === '/api/health') return next();
  return response.status(503).json({ error: 'Application update is in progress', code: 'MAINTENANCE_MODE' });
});

app.use('/webhooks/whatsapp', whatsappCloudWebhookRouter);

app.get('/api/health', (_request, response) => {
  const maintenance = existsSync(maintenanceFlag);
  response.json({
    status: maintenance ? 'maintenance' : checkDatabaseConnection() ? 'ok' : 'degraded',
    database: checkDatabaseConnection() ? 'connected' : 'disconnected',
    maintenance,
    startup: getStartupStatus(),
  });
});

app.use('/api/auth', authRouter);
app.use('/api/store', publicStoreRouter);
app.use('/api', authenticate);
app.use('/api/categories', categoriesRouter);
app.use('/api/products/import', productImportRouter);
app.use('/api/products', productsRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/operations', operationsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/credit', creditRouter);
app.use('/api/audit', auditRouter);
app.use('/api/backups', backupsRouter);
app.use('/api/whatsapp', whatsappRouter);

const frontendDirectory = resolve('dist');
const frontendIndex = resolve(frontendDirectory, 'index.html');
if (existsSync(frontendIndex)) {
  app.use(express.static(frontendDirectory, {
    setHeaders: (response, filePath) => {
      if (filePath.endsWith('index.html')) response.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.use((request, response, next) => {
    if (request.method === 'GET' && request.path.startsWith('/assets/')) return next();
    if (request.method === 'GET' && !request.path.startsWith('/api/')) {
      response.setHeader('Cache-Control', 'no-store');
      return response.sendFile(frontendIndex);
    }
    return next();
  });
}
app.use(notFoundHandler);
app.use(errorHandler);
