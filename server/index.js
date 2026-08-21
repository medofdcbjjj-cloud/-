import { applyPendingDatabaseRestore } from './services/database-restore.service.js';

const restoreResult = applyPendingDatabaseRestore();
const [{ app }, { config }, databaseModule, whatsappModule, { logger }, startupModule, backupModule, purgeModule, auditModule] = await Promise.all([
  import('./app.js'),
  import('./config.js'),
  import('./db/connection.js'),
  import('./modules/whatsapp/whatsapp.provider.js'),
  import('./lib/logger.js'),
  import('./startup.js'),
  import('./services/database-backup.service.js'),
  import('./services/product-purge.service.js'),
  import('./modules/audit/audit.service.js'),
]);
const { closeDatabase } = databaseModule;
const { initializeWhatsappProvider, shutdownWhatsappProvider } = whatsappModule;
const { setCoreReady } = startupModule;
const { startDatabaseBackupScheduler, stopDatabaseBackupScheduler } = backupModule;
const { startProductPurgeScheduler, stopProductPurgeScheduler } = purgeModule;

if (restoreResult.applied) {
  auditModule.writeAuditLog({ action: 'restore_completed', entity: 'database_backup', entityId: 'apple-care.sqlite', source: 'startup', executionMode: 'confirmed', metadata: { requestedAt: restoreResult.requestedAt } });
}

const startedAt = Date.now();

const server = app.listen(config.port, config.host, () => {
  setCoreReady();
  logger.info(`CORE_READY (http://${config.host}:${config.port}) in ${Date.now() - startedAt}ms`);
  // Defer heavy background work (WhatsApp init / Chromium launch / session restore
  // / reconnect / queue warmup) until the event loop has already served the first
  // page loads, so the website is usable immediately and WhatsApp goes live async.
  setImmediate(() => {
    logger.info('WHATSAPP_CONNECTING (background init started)');
    initializeWhatsappProvider();
    startDatabaseBackupScheduler();
    startProductPurgeScheduler();
  });
});

server.on('error', (error) => {
  logger.error('Server failed to start', error);
  process.exit(1);
});

function shutdown() {
  server.close(async () => {
    await stopDatabaseBackupScheduler();
    await stopProductPurgeScheduler();
    await shutdownWhatsappProvider();
    closeDatabase();
    process.exit(0);
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
process.once('uncaughtException', (error) => {
  logger.error('Unexpected uncaught exception; process will restart', error);
  process.exit(1);
});
process.once('unhandledRejection', (error) => {
  logger.error('Unexpected unhandled rejection; process will restart', error instanceof Error ? error : new Error(String(error)));
  process.exit(1);
});
