import { randomUUID } from 'node:crypto';
import { database } from '../../db/connection.js';
import { HttpError } from '../../lib/http-error.js';
import { getStoreName } from '../settings/store.service.js';

const SETTING_KEY = 'whatsapp_menu_config';
const readSetting = database.prepare('SELECT value FROM settings WHERE key = ?');
const writeSetting = database.prepare(`
  INSERT INTO settings (key, value) VALUES (?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
`);
const deleteSetting = database.prepare('DELETE FROM settings WHERE key = ?');

const coreItems = [
  { id: 'search', core: true, audience: 'public', command: 'بحث', label: 'بحث', emoji: '🔍', description: 'البحث باسم أو كود المنتج', prompt: 'أرسل: بحث <اسم أو كود المنتج>', enabled: true },
  { id: 'price', core: true, audience: 'public', command: 'سعر', label: 'سعر', emoji: '💰', description: 'معرفة سعر منتج', prompt: 'أرسل: سعر <اسم أو كود المنتج>', enabled: true },
  { id: 'stock', core: true, audience: 'public', command: 'مخزون', label: 'مخزون', emoji: '📦', description: 'معرفة الكمية المتاحة', prompt: 'أرسل: مخزون <اسم أو كود المنتج>', enabled: true },
  { id: 'products', core: true, audience: 'public', command: 'منتجات', label: 'منتجات', emoji: '🛍️', description: 'عرض المنتجات المتاحة', prompt: '', enabled: true },
  { id: 'sale', core: true, audience: 'staff', section: 'public', command: 'بيع', label: 'بيع', emoji: '🧾', description: 'تسجيل عملية بيع', prompt: 'أرسل: بيع <الكود> <الكمية>', enabled: true },
  { id: 'return', core: true, audience: 'staff', section: 'public', command: 'مرتجع', label: 'مرتجع', emoji: '↩️', description: 'تسجيل عملية مرتجع', prompt: 'أرسل: مرتجع <الكود> <الكمية>', enabled: true },
  { id: 'add-product', core: true, audience: 'staff', section: 'public', command: 'إضافة منتج', label: 'إضافة منتج', emoji: '➕', description: 'إضافة منتج جديد خطوة بخطوة', prompt: 'أرسل: إضافة منتج', enabled: true },
  { id: 'low-stock', core: true, audience: 'staff', command: 'النواقص', label: 'النواقص', emoji: '⚠️', description: 'عرض المنتجات المتبقي منها أقل من 5', prompt: 'أرسل: النواقص', enabled: true },
  { id: 'supplier-expenses', core: true, audience: 'staff', section: 'public', command: 'مصروفات', label: 'المصروفات', emoji: '💸', description: 'تسجيل مبلغ مدفوع لأحد الموردين', prompt: 'أرسل: مصروفات', enabled: true },
  { id: 'credit', core: true, audience: 'staff', section: 'public', command: 'آجل', label: 'الآجل', emoji: '📒', description: 'بيع وشراء آجل وإدارة السداد', prompt: 'أرسل: آجل', enabled: true },
  { id: 'export-excel', core: true, audience: 'staff', command: 'تصدير Excel', label: 'تصدير Excel', emoji: '📤', description: 'تصدير العمليات إلى ملف Excel', prompt: 'أرسل: تصدير Excel', enabled: true },
  { id: 'import-excel', core: true, audience: 'staff', section: 'public', command: 'استيراد Excel', label: 'استيراد منتجات من Excel', emoji: '📥', description: 'استيراد منتجات من ملف Excel', prompt: 'أرسل: استيراد Excel ثم أرسل ملف Excel', enabled: true },
  { id: 'confirm', core: true, audience: 'staff', command: 'تأكيد', label: 'تأكيد', emoji: '✅', description: 'تأكيد العملية المعلقة', prompt: 'أرسل: تأكيد <الرمز>', enabled: false },
  { id: 'cancel', core: true, audience: 'staff', command: 'إلغاء', label: 'إلغاء', emoji: '❌', description: 'إلغاء العملية المعلقة', prompt: 'أرسل: إلغاء', enabled: false },
];

const defaults = Object.freeze({
  title: 'Apple Care',
  welcome: 'اختر الخدمة واكتب الأمر:',
  publicSectionTitle: 'خدمات العملاء',
  staffSectionTitle: 'أوامر الموظفين',
  footer: '',
});

const clone = (value) => JSON.parse(JSON.stringify(value));
const cleanText = (value, fallback, maxLength) => {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim();
  return cleaned.length <= maxLength ? cleaned : cleaned.slice(0, maxLength);
};

export function defaultWhatsappMenu() {
  return { ...defaults, items: clone(coreItems) };
}

export function normalizeWhatsappMenu(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(422, 'Invalid WhatsApp menu configuration');
  }
  const suppliedItems = Array.isArray(input.items) ? input.items : [];
  if (suppliedItems.length > 30) throw new HttpError(422, 'WhatsApp menu cannot contain more than 30 items');

  const coreById = new Map(coreItems.map((item) => [item.id, item]));
  const seenIds = new Set();
  const seenCommands = new Set();
  const items = [];

  for (const supplied of suppliedItems) {
    if (!supplied || typeof supplied !== 'object') continue;
    const base = coreById.get(supplied.id);
    const core = Boolean(base);
    const id = core ? base.id : cleanText(supplied.id, `custom-${randomUUID()}`, 80);
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new HttpError(422, 'Invalid WhatsApp menu item ID');
    if (seenIds.has(id)) throw new HttpError(422, 'Duplicate WhatsApp menu item ID');
    const section = supplied.section === 'staff'
      ? 'staff'
      : supplied.section === 'public'
        ? 'public'
        : base?.section || (supplied.audience === 'staff' ? 'staff' : 'public');
    const audience = core ? base.audience : section;
    const command = core ? base.command : cleanText(supplied.command, '', 40).replace(/\s+/g, ' ');
    if (!command) throw new HttpError(422, 'Every custom WhatsApp menu item requires a command');
    if (seenCommands.has(command.toLocaleLowerCase('ar'))) throw new HttpError(422, 'Duplicate WhatsApp menu command');
    if (!core && coreItems.some((item) => item.command.toLocaleLowerCase('ar') === command.toLocaleLowerCase('ar'))) {
      throw new HttpError(422, 'Custom menu commands cannot replace core bot commands');
    }
    const item = {
      id,
      core,
      audience,
      section,
      command,
      label: cleanText(supplied.label, base?.label || command, 40) || base?.label || command,
      emoji: cleanText(supplied.emoji, base?.emoji || '•', 12) || base?.emoji || '•',
      description: cleanText(supplied.description, base?.description || '', 120),
      prompt: cleanText(supplied.prompt, base?.prompt || '', 300),
      enabled: ['confirm', 'cancel'].includes(base?.id) ? false : supplied.enabled !== false,
    };
    if (!core) item.response = cleanText(supplied.response, '', 1000);
    seenIds.add(id);
    seenCommands.add(command.toLocaleLowerCase('ar'));
    items.push(item);
  }

  for (const coreItem of coreItems) {
    if (!seenIds.has(coreItem.id)) items.push(clone(coreItem));
  }

  return {
    title: cleanText(input.title, defaults.title, 80) || defaults.title,
    welcome: cleanText(input.welcome, defaults.welcome, 300),
    publicSectionTitle: cleanText(input.publicSectionTitle, defaults.publicSectionTitle, 80) || defaults.publicSectionTitle,
    staffSectionTitle: cleanText(input.staffSectionTitle, defaults.staffSectionTitle, 80) || defaults.staffSectionTitle,
    example: cleanText(input.example, defaults.example, 160),
    footer: cleanText(input.footer, defaults.footer, 300),
    items,
  };
}

export function getWhatsappMenuSections(config, authorized) {
  const visibleItems = config.items.filter((item) => (
    item.enabled
      && (item.audience === 'public' || authorized)
      && ((item.section || item.audience) === 'public' || authorized)
  ));
  const publicItems = visibleItems.filter((item) => (item.section || item.audience) === 'public');
  const staffItems = visibleItems.filter((item) => (item.section || item.audience) === 'staff');
  return { publicItems, staffItems, numberedItems: [...publicItems, ...staffItems] };
}

export function getWhatsappMenu() {
  const stored = readSetting.get(SETTING_KEY)?.value;
  let config;
  if (!stored) {
    config = defaultWhatsappMenu();
  } else {
    try {
      config = normalizeWhatsappMenu(JSON.parse(stored));
    } catch {
      config = defaultWhatsappMenu();
    }
  }
  // The menu greeting reflects the store identity from Settings, but only while
  // the menu title is still the system default — a title the admin customized in
  // the menu settings is always respected verbatim.
  const storeName = getStoreName();
  if (storeName && config.title === defaults.title) config.title = storeName;
  return config;
}

export function saveWhatsappMenu(input) {
  const config = normalizeWhatsappMenu(input);
  writeSetting.run(SETTING_KEY, JSON.stringify(config));
  return config;
}

export function resetWhatsappMenu() {
  deleteSetting.run(SETTING_KEY);
  return defaultWhatsappMenu();
}
