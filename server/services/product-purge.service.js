import { logger } from '../lib/logger.js';
import { runArchivePurge, RETENTION_DAYS } from '../modules/products/products.service.js';

const DAILY_PURGE_HOUR = 3;
const STARTUP_RUN_DELAY_MS = 15 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;

let purgeTimer = null;
let schedulerStopped = false;
let running = false;

function millisecondsUntilNextPurge() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(DAILY_PURGE_HOUR, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return Math.max(MIN_INTERVAL_MS, next.getTime() - now.getTime());
}

function schedulePurge(delay) {
  if (schedulerStopped) return;
  if (purgeTimer) clearTimeout(purgeTimer);
  purgeTimer = setTimeout(async () => {
    purgeTimer = null;
    try {
      await runScheduledPurge();
      schedulePurge(millisecondsUntilNextPurge());
    } catch (error) {
      logger.error('Scheduled product purge failed; will retry', error);
      schedulePurge(millisecondsUntilNextPurge());
    }
  }, delay);
  purgeTimer.unref?.();
}

export async function runScheduledPurge() {
  if (running) return { attempted: 0, alreadyRunning: true };
  running = true;
  try {
    const report = runArchivePurge();
    logger.info(
      `Product archive purge ran (attempted=${report.attempted}, hardDeleted=${report.hardDeleted}, preserved=${report.preserved}, skipped=${report.skipped}, errors=${report.errors})`,
    );
    return report;
  } finally {
    running = false;
  }
}

// Catch-up purge: the machine may have been off/locked when a purge was due, so
// any products that exceeded purge_after since the last run are handled now.
// Runs detached shortly after startup so it never delays the web UI's readiness.
export function startProductPurgeScheduler() {
  if (purgeTimer) return;
  schedulerStopped = false;
  const catchUpTimer = setTimeout(async () => {
    try {
      await runScheduledPurge();
    } catch (error) {
      logger.error('Could not run the product purge scheduler', error);
    }
    schedulePurge(millisecondsUntilNextPurge());
  }, STARTUP_RUN_DELAY_MS);
  catchUpTimer.unref?.();
}

export async function stopProductPurgeScheduler() {
  schedulerStopped = true;
  if (purgeTimer) clearTimeout(purgeTimer);
  purgeTimer = null;
  while (running) await new Promise((resolveWait) => setTimeout(resolveWait, 50));
}

export const productRetentionDays = RETENTION_DAYS;