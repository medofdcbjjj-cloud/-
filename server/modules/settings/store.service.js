import { database } from '../../db/connection.js';

const listSettings = database.prepare('SELECT key, value FROM settings');
const upsertSetting = database.prepare(`
  INSERT INTO settings (key, value) VALUES (?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
`);

export const BUSINESS_TYPES = ['mobile-shop', 'electronics', 'general-retail', 'other'];

export const STORE_DEFAULTS = {
  name: 'Apple Care',
  phone: '',
  address: '',
  currency: 'EGP',
  businessType: 'mobile-shop',
  defaultLanguage: 'ar',
  invoiceHeader: '',
  whatsappNumber: '',
  logo: null,
};

function readFlat() {
  return Object.fromEntries(listSettings.all().map((row) => [row.key, row.value]));
}

function jsonOr(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  try {
    const value = JSON.parse(raw);
    return value === null || value === undefined ? fallback : value;
  } catch {
    return raw;
  }
}

export function getStoreSettings() {
  const values = readFlat();
  const store = {
    name: String(jsonOr(values.shop_name, STORE_DEFAULTS.name)).trim() || STORE_DEFAULTS.name,
    phone: String(jsonOr(values['store.phone'], STORE_DEFAULTS.phone) ?? '').trim(),
    address: String(jsonOr(values['store.address'], STORE_DEFAULTS.address) ?? '').trim(),
    currency: String(jsonOr(values['store.currency'], STORE_DEFAULTS.currency) ?? STORE_DEFAULTS.currency).trim() || STORE_DEFAULTS.currency,
    businessType: BUSINESS_TYPES.includes(jsonOr(values['store.business_type'], STORE_DEFAULTS.businessType))
      ? jsonOr(values['store.business_type'], STORE_DEFAULTS.businessType)
      : STORE_DEFAULTS.businessType,
    defaultLanguage: String(jsonOr(values['store.default_language'], STORE_DEFAULTS.defaultLanguage) ?? STORE_DEFAULTS.defaultLanguage).trim() || STORE_DEFAULTS.defaultLanguage,
    invoiceHeader: String(jsonOr(values['store.invoice_header'], STORE_DEFAULTS.invoiceHeader) ?? '').trim(),
    whatsappNumber: String(jsonOr(values['store.whatsapp_number'], STORE_DEFAULTS.whatsappNumber) ?? '').trim(),
    logo: jsonOr(values['store.logo'], STORE_DEFAULTS.logo) ?? null,
  };
  const defaultMinStockRaw = jsonOr(values.default_min_stock, 5);
  const defaultMinStock = Number.isInteger(Number(defaultMinStockRaw)) && Number(defaultMinStockRaw) >= 0
    ? Number(defaultMinStockRaw)
    : 5;
  const requireWhatsappConfirmationRaw = jsonOr(values['whatsapp.require_confirmation'], true);
  const requireWhatsappConfirmation = typeof requireWhatsappConfirmationRaw === 'boolean'
    ? requireWhatsappConfirmationRaw
    : true;
  return { ...store, defaultMinStock, requireWhatsappConfirmation };
}

export function getStoreIdentity() {
  const store = getStoreSettings();
  return {
    name: store.name,
    phone: store.phone,
    currency: store.currency,
    invoiceHeader: store.invoiceHeader,
    whatsappNumber: store.whatsappNumber,
  };
}

export function getStoreName() {
  return getStoreSettings().name;
}

export function getStoreSlug() {
  const base = `${getStoreName()}`.toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'store';
}

const ALLOWED_IMAGE_PREFIXES = ['data:image/png;base64,', 'data:image/jpeg;base64,', 'data:image/webp;base64,', 'data:image/gif;base64,'];
const MAX_LOGO_DATA_URI_LENGTH = 2_000_000;

export function validateStoreSettings(input) {
  const details = {};
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) details.name = 'اسم المحل مطلوب ولا يتجاوز 80 حرفًا';
  if (input?.phone !== undefined && typeof input.phone !== 'string') details.phone = 'رقم الجوال غير صالح';
  if (input?.address !== undefined && typeof input.address !== 'string') details.address = 'العنوان غير صالح';
  if (input?.currency !== undefined && (typeof input.currency !== 'string' || !/^[A-Za-z]{2,4}$/.test(input.currency.trim()))) details.currency = 'رمز العملة يجب أن يكون نصًا قصيرًا (مثل EGP)';
  if (input?.businessType !== undefined && !BUSINESS_TYPES.includes(input.businessType)) details.businessType = 'نوع النشاط غير مدعوم';
  if (input?.defaultLanguage !== undefined && (typeof input.defaultLanguage !== 'string' || !/^(ar|en)$/.test(input.defaultLanguage))) details.defaultLanguage = 'اللغة غير مدعومة';
  if (input?.invoiceHeader !== undefined && typeof input.invoiceHeader !== 'string') details.invoiceHeader = 'ترويسة الفاتورة غير صالحة';
  if (input?.whatsappNumber !== undefined && typeof input.whatsappNumber !== 'string') details.whatsappNumber = 'رقم الواتساب غير صالح';
  if (input?.requireWhatsappConfirmation !== undefined && typeof input.requireWhatsappConfirmation !== 'boolean') {
    details.requireWhatsappConfirmation = 'إعداد تأكيد عمليات واتساب غير صالح';
  }
  if (typeof input?.logo === 'string' && input.logo !== '') {
    if (!ALLOWED_IMAGE_PREFIXES.some((prefix) => input.logo.startsWith(prefix))) details.logo = 'اللوجو يجب أن يكون صورة PNG أو JPG أو WebP أو GIF';
    else if (input.logo.length > MAX_LOGO_DATA_URI_LENGTH) details.logo = 'حجم اللوجو كبير جدًا (الحد الأقصى 1.5 ميجابايت تقريبًا)';
  }
  return { name, details };
}

export function saveStoreSettings(input) {
  const { name, details } = validateStoreSettings(input);
  if (Object.keys(details).length) return { ok: false, details };

  const setValue = (key, value) => {
    if (value === undefined) return;
    upsertSetting.run(key, JSON.stringify(value));
  };

  database.exec('BEGIN IMMEDIATE;');
  try {
    upsertSetting.run('shop_name', JSON.stringify(name));
    setValue('store.phone', input.phone);
    setValue('store.address', input.address);
    setValue('store.currency', input.currency);
    setValue('store.business_type', input.businessType);
    setValue('store.default_language', input.defaultLanguage);
    setValue('store.invoice_header', input.invoiceHeader);
    setValue('store.whatsapp_number', input.whatsappNumber);
    if (typeof input.logo === 'string' && input.logo !== '') upsertSetting.run('store.logo', JSON.stringify(input.logo));
    else if (input.logo === '') upsertSetting.run('store.logo', JSON.stringify(null));
    if (input.defaultMinStock !== undefined) {
      const defaultMinStock = Number.parseInt(input.defaultMinStock, 10);
      if (Number.isInteger(defaultMinStock) && defaultMinStock >= 0) upsertSetting.run('default_min_stock', JSON.stringify(defaultMinStock));
    }
    if (input.requireWhatsappConfirmation !== undefined) {
      upsertSetting.run('whatsapp.require_confirmation', JSON.stringify(input.requireWhatsappConfirmation));
    }
    database.exec('COMMIT;');
  } catch (error) {
    database.exec('ROLLBACK;');
    throw error;
  }
  return { ok: true };
}
