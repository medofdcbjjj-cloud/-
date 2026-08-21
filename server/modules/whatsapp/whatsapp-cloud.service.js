import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { normalizeConversationNumbers } from '../../lib/number-normalization.js';
import { processBotMessage, buildHelpMessage } from './whatsapp.bot.js';
import { findEnabledAuthorizedNumber, normalizePhone } from './authorized-numbers.repository.js';
import { getWhatsappMenu, getWhatsappMenuSections } from './whatsapp-menu.repository.js';
import {
  cleanupCloudEvents,
  enqueueCloudEvent,
  listPendingCloudEvents,
  markCloudEventAttempt,
  markCloudEventFailed,
  markCloudEventProcessed,
} from './whatsapp-cloud-events.repository.js';

const FLOW_DURATION = 2 * 60 * 1000;
const pendingFlows = new Map();
let drainPromise = null;
let retryTimer = null;
let shuttingDown = false;

const helpCommands = new Set(['محل', 'مساعدة', 'اوامر', 'أوامر', 'قائمة']);
const coreCommands = new Set(['بحث', 'سعر', 'مخزون', 'منتجات', 'النواقص', 'بيع', 'مرتجع', 'إضافة', 'إلغاء', 'الغاء', 'cancel']);
const immediateCommands = new Set(['منتجات', 'النواقص', 'إلغاء']);

function truncate(value, maxLength) {
  return Array.from(String(value || '')).slice(0, maxLength).join('');
}

export function getCloudConfigurationStatus() {
  const required = {
    graphVersion: config.metaWhatsapp.graphVersion,
    phoneNumberId: config.metaWhatsapp.phoneNumberId,
    accessToken: config.metaWhatsapp.accessToken,
    appSecret: config.metaWhatsapp.appSecret,
    verifyToken: config.metaWhatsapp.verifyToken,
  };
  const missing = Object.entries(required).filter(([, value]) => !value).map(([key]) => key);
  return {
    configured: missing.length === 0,
    missing,
    phone: config.metaWhatsapp.displayPhone || null,
  };
}

async function graphRequest(payload) {
  const status = getCloudConfigurationStatus();
  if (!status.configured) throw new Error(`Meta WhatsApp is not configured (${status.missing.join(', ')})`);
  const response = await fetch(
    `https://graph.facebook.com/${encodeURIComponent(config.metaWhatsapp.graphVersion)}/${encodeURIComponent(config.metaWhatsapp.phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.metaWhatsapp.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Meta WhatsApp request failed with status ${response.status}`);
  return result;
}

export async function sendCloudText(to, text) {
  const digits = normalizePhone(to);
  const result = await graphRequest({ to: digits, type: 'text', text: { body: String(text) } });
  logger.info(`Meta WhatsApp text queued for ...${digits.slice(-4)}`);
  return { id: result.messages?.[0]?.id || null };
}

export function buildInteractiveListPayload(to, authorized, menu = getWhatsappMenu()) {
  const { publicItems, staffItems, numberedItems: availableItems } = getWhatsappMenuSections(menu, authorized);
  const limitedItems = availableItems.length <= 10
    ? availableItems
    : availableItems.filter((item) => item.id !== 'cancel').slice(0, 10);
  const sections = [
    { audience: 'public', items: publicItems },
    { audience: 'staff', items: staffItems },
  ].map(({ audience, items }) => {
    const rows = items.filter((item) => limitedItems.includes(item)).map((item) => ({
      id: `menu:${item.id}`,
      title: truncate(`${item.emoji} ${item.label || item.command}`, 24),
    }));
    if (!rows.length) return null;
    return {
      title: truncate(audience === 'public' ? menu.publicSectionTitle : menu.staffSectionTitle, 24),
      rows,
    };
  }).filter(Boolean);

  if (!sections.length) return null;
  return {
    to: normalizePhone(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: truncate(menu.title, 60) },
      body: { text: truncate(menu.welcome || 'اختر الخدمة المطلوبة', 1024) },
      ...(menu.footer ? { footer: { text: truncate(menu.footer, 60) } } : {}),
      action: { button: 'عرض الخدمات', sections },
    },
  };
}

export async function sendCloudMenu(to, authorized) {
  const menu = getWhatsappMenu();
  const payload = buildInteractiveListPayload(to, authorized, menu);
  if (!payload) return sendCloudText(to, buildHelpMessage(authorized, menu));
  const result = await graphRequest(payload);
  const digits = normalizePhone(to);
  logger.info(`Meta WhatsApp interactive list queued for ...${digits.slice(-4)}`);
  return { id: result.messages?.[0]?.id || null };
}

function getPrompt(item) {
  if (item.prompt) return item.prompt;
  if (['بحث', 'سعر', 'مخزون'].includes(item.command)) return 'اكتب اسم أو كود المنتج.';
  if (['بيع', 'مرتجع'].includes(item.command)) return 'اكتب كود المنتج ثم الكمية، مثال: -13C 1';
  if (item.command === 'تأكيد') return 'اكتب رمز التأكيد.';
  return `اكتب البيانات المطلوبة لأمر ${item.command}.`;
}

async function dispatchTextCommand(event, body) {
  return processBotMessage({
    id: event.messageId,
    from: `${event.from}@c.us`,
    senderPhone: event.from,
    body,
    reply: (text) => sendCloudText(event.from, text),
  });
}

export async function handleCloudInboundEvent(event) {
  const sender = normalizePhone(event.from);
  const authorized = Boolean(findEnabledAuthorizedNumber(sender));
  const menu = getWhatsappMenu();

  if (!authorized) return sendCloudText(sender, 'هذا الرقم غير مصرح له باستخدام البوت. أضف الرقم من لوحة التحكم أولًا.');

  if (event.selectionId?.startsWith('menu:')) {
    const itemId = event.selectionId.slice(5);
    const item = menu.items.find((candidate) => candidate.id === itemId && candidate.enabled);
    if (!item) return sendCloudText(sender, 'هذا الاختيار غير متاح حاليًا. أرسل محل لعرض القائمة المحدثة.');
    if (item.audience === 'staff' && !authorized) return sendCloudText(sender, 'هذا الرقم غير مصرح له باستخدام أوامر الموظفين.');
    pendingFlows.delete(sender);
    return dispatchTextCommand(event, item.command);
  }

  const text = normalizeConversationNumbers(String(event.text || '')).trim().replace(/\s+/g, ' ');
  if (!text) return false;
  const firstWord = text.split(' ')[0];
  if (helpCommands.has(firstWord)) {
    pendingFlows.delete(sender);
    return sendCloudMenu(sender, authorized);
  }

  const pending = pendingFlows.get(sender);
  if (pending?.expiresAt <= Date.now()) pendingFlows.delete(sender);
  if (pending && pending.expiresAt > Date.now() && !coreCommands.has(firstWord)) {
    pendingFlows.delete(sender);
    return dispatchTextCommand(event, `${pending.command} ${text}`);
  }
  if (coreCommands.has(firstWord)) pendingFlows.delete(sender);
  return dispatchTextCommand(event, text);
}

export function extractCloudInboundEvents(payload) {
  const events = [];
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      for (const message of change?.value?.messages || []) {
        const selectionId = message.interactive?.list_reply?.id || message.interactive?.button_reply?.id || null;
        const text = message.text?.body || null;
        if (!message.id || !message.from || (!selectionId && !text)) continue;
        events.push({ messageId: message.id, from: message.from, text, selectionId });
      }
    }
  }
  return events;
}

async function drainQueue() {
  let failed = false;
  while (!shuttingDown) {
    const events = listPendingCloudEvents();
    if (!events.length) break;
    for (const event of events) {
      markCloudEventAttempt(event.messageId);
      try {
        await handleCloudInboundEvent(event.payload);
        markCloudEventProcessed(event.messageId);
      } catch (error) {
        failed = true;
        markCloudEventFailed(event.messageId, error);
        logger.error(`Failed to process Meta WhatsApp event ...${event.messageId.slice(-6)}`, error);
      }
    }
    if (failed) break;
  }
  if (failed && !shuttingDown && !retryTimer) {
    retryTimer = setTimeout(() => {
      retryTimer = null;
      scheduleCloudQueue();
    }, 5000);
  }
}

export function scheduleCloudQueue() {
  if (shuttingDown || drainPromise) return drainPromise;
  drainPromise = drainQueue().finally(() => { drainPromise = null; });
  return drainPromise;
}

export function enqueueCloudWebhook(payload) {
  const events = extractCloudInboundEvents(payload);
  for (const event of events) enqueueCloudEvent(event.messageId, event);
  if (events.length) scheduleCloudQueue();
  return events.length;
}

export function initializeCloudWhatsapp() {
  shuttingDown = false;
  cleanupCloudEvents();
  const status = getCloudConfigurationStatus();
  if (status.configured) {
    logger.info('Meta WhatsApp Cloud provider initialized');
    scheduleCloudQueue();
  } else {
    logger.warn(`Meta WhatsApp Cloud provider requires configuration (${status.missing.join(', ')})`);
  }
}

export async function shutdownCloudWhatsapp() {
  shuttingDown = true;
  pendingFlows.clear();
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  await drainPromise?.catch(() => { });
}
