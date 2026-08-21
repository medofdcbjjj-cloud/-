import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { database } from '../../db/connection.js';
import { HttpError } from '../../lib/http-error.js';
import { normalizeDigits } from '../../lib/number-normalization.js';
import {
  createProduct,
  getArchivedProductIdByCode,
  getProductIdByCode,
  replaceProduct,
} from './products.repository.js';

// ── Field definitions ────────────────────────────────────────────────────────
// The full product record lives in these fields. `required` marks an import-level
// requirement (a product without a name or a code cannot be inserted).
export const IMPORT_FIELDS = Object.freeze({
  name: { key: 'name', label: 'الاسم', kind: 'string', required: true },
  code: { key: 'code', label: 'الباركود / الكود', kind: 'barcode', required: true },
  category: { key: 'category', label: 'التصنيف', kind: 'category', required: false },
  quantity: { key: 'quantity', label: 'الكمية', kind: 'integer', required: false, defaultValue: 0 },
  minQty: { key: 'minQty', label: 'الحد الأدنى', kind: 'integer', required: false, defaultValue: 0 },
  price: { key: 'price', label: 'سعر البيع', kind: 'number', required: false, defaultValue: 0 },
  buyPrice: { key: 'buyPrice', label: 'سعر الشراء', kind: 'number', required: false, defaultValue: 0 },
});

export const FIELD_KEYS = Object.keys(IMPORT_FIELDS);

// Arabic + English header synonyms for automatic column detection. Each entry is
// compared after normalization (lowercased, whitespace/punctuation stripped).
const FIELD_ALIASES = {
  name: ['الاسم', 'Name', 'المنتج', 'اسم', 'اسم المنتج', 'الاسم العلمي', 'product', 'product name', 'item', 'item name', 'title', 'الوصف'],
  code: ['الكود', 'الباركود', 'باركود', 'كود', 'الرمز', 'رقم التعريف', 'code', 'barcode', 'sku', 'رقم', 'مدخل', 'barcode/sku'],
  category: ['التصنيف', 'الفئة', 'القسم', 'نوع', 'category', 'category name', 'cat', 'root category', 'قسم', 'تصنيف'],
  quantity: ['الكمية', 'كمية', 'المخزون', 'العدد', 'المتوفر', 'quantity', 'qty', 'stock', 'in stock', 'count', 'available', 'الكمية المتاحة', 'الرصيد'],
  minQty: ['الحد الأدنى', 'الحد الادنى', 'حد التنبيه', 'الحد', 'min', 'min qty', 'min quantity', 'minimum', 'الحد الادني'],
  price: ['السعر', 'سعر البيع', 'سعر', 'البيع', 'price', 'sell price', 'selling price', 'unit price', 'السعر النهائي', 'السعر المباع'],
  buyPrice: ['سعر الشراء', 'الشراء', 'التكلفة', 'سعر التكلفة', 'buy price', 'cost', 'cost price', 'buy'],
};

// ── Parsing primitives ───────────────────────────────────────────────────────
export function normalizeHeader(value) {
  return String(value ?? '')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[.,،_\-':"؛]|\s+/g, '')
    .toLowerCase()
    .trim();
}

function normalizeString(value) {
  return String(value ?? '').replace(/[\u200B-\u200F\uFEFF]/g, '').trim();
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  let text = normalizeDigits(String(value));
  // allow explicit empty
  if (text.trim() === '') return null;
  // remove currency symbols and thousands separators but keep one decimal point
  let negative = false;
  if (text.includes('-')) { negative = true; text = text.replace(/-/g, ''); }
  const cleaned = text.replace(/[^0-9.]+/g, '');
  const numeric = Number(cleaned);
  if (!Number.isFinite(numeric)) return null;
  return negative ? -numeric : numeric;
}

function toInteger(value) {
  const number = toNumber(value);
  if (number === null) return null;
  return Math.trunc(number);
}

function toBarcode(value) {
  const text = normalizeString(value);
  if (!text) return '';
  // Barcodes are strings; numeric cells may be read as numbers. Re-encode an
  // integral number to a plain digit string so leading zeros survive on text
  // cells and numeric values map to their exact digit sequence.
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Number.isInteger(value)) return String(value);
    return text;
  }
  return normalizeDigits(text);
}

function uniqueBase(value) {
  return normalizeHeader(value);
}

// ── Column detection ─────────────────────────────────────────────────────────
// Returns a mapping object {name, code, category, quantity, minQty, price, buyPrice}
// each set to a 0-based column index, or null when not detected.
export function detectMapping(headers) {
  const headersWithIndex = headers.map((header, index) => ({
    index,
    header: normalizeString(header),
    norm: normalizeHeader(header),
  }));

  const mapping = Object.fromEntries(FIELD_KEYS.map((key) => [key, null]));

  // First pass: exact alias matches (best signal).
  for (const field of FIELD_KEYS) {
    const aliases = FIELD_ALIASES[field].map(normalizeHeader);
    const hit = headersWithIndex.find((entry) => (
      entry.norm.length > 0 && aliases.includes(entry.norm)
    ));
    if (hit) mapping[field] = hit.index;
  }

  // Second pass: fall back to substring / keyword match for fields still missing.
  for (const field of FIELD_KEYS) {
    if (mapping[field] !== null) continue;
    const keyword = field === 'category' ? ['category', 'cat'] : null;
    const candidates = [];
    if (keyword) {
      const normalized = keyword.map(normalizeHeader);
      headersWithIndex.forEach((entry) => {
        if (entry.norm.length > 0 && normalized.some((alias) => entry.norm.includes(alias))) candidates.push(entry);
      });
    }
    const aliases = FIELD_ALIASES[field].map(normalizeHeader);
    headersWithIndex.forEach((entry) => {
      if (entry.norm.length === 0) return;
      if (aliases.some((alias) => alias.length > 1 && entry.norm.includes(alias))) candidates.push(entry);
    });
    const chosen = candidates[0];
    if (chosen) mapping[field] = chosen.index;
  }

  return mapping;
}

// ── Workbook parsing ─────────────────────────────────────────────────────────
// Reads the first worksheet and returns { headers, rows } where rows is an array
// of string-valued arrays aligned with headers. Cells are read as their text
// representation to preserve barcode leading zeros.
export async function parseWorkbook(buffer, filename) {
  const name = filename ? String(filename).toLowerCase() : 'import.xlsx';
  let headers = [];
  let rows = [];

  if (name.endsWith('.csv')) {
    const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
    rows = parseCsv(text);
    if (!rows.length) throw new HttpError(422, 'الملف CSV فارغ');
    headers = rows.shift();
  } else if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const workbook = new ExcelJS.Workbook();
    try {
      const input = Buffer.isBuffer(buffer) ? Buffer.from(buffer) : buffer;
      await workbook.xlsx.load(input);
    } catch {
      // For .xls we still attempt xlsx load (ExcelJS only reads xlsx natively).
      if (name.endsWith('.xls')) {
        throw new HttpError(422, 'صيغة .xls غير مدعومة؛ يرجى حفظ الملف بصيغة .xlsx أو .csv');
      }
      throw new HttpError(422, 'تعذر قراءة ملف Excel؛ تأكد أنه ملف .xlsx صالح');
    }
    const worksheet = workbook.worksheets[0];
    if (!worksheet) throw new HttpError(422, 'ملف Excel لا يحتوي على أي ورقة عمل');

    const rawRows = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const values = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const index = cell.col - 1;
        while (values.length <= index) values.push('');
        values[index] = readCellText(cell);
      });
      rawRows.push(values);
    });
    if (!rawRows.length) throw new HttpError(422, 'ملف Excel فارغ');
    headers = rawRows.shift();
    rows = rawRows;
  } else {
    throw new HttpError(422, 'صيغة غير مدعومة؛ الصيغ المقبولة: .xlsx و .csv');
  }

  // Trim to the widest header row and normalize header strings.
  const width = headerWidth(headers, rows);
  if (width === 0) throw new HttpError(422, 'تعذر العثور على صف الرؤوس / الأعمدة');

  headers = Array.from({ length: width }, (_, index) => normalizeString(headers[index] || ''));
  rows = rows.map((rawRow) => {
    const normalized = Array.from({ length: width }, (_, index) => (rawRow[index] === undefined ? '' : String(rawRow[index] ?? '')));
    return normalized;
  }).filter((row) => row.some((cell) => normalizeString(cell) !== ''));

  return { headers, rows };
}

function headerWidth(headers, rows) {
  return Math.max(headers.length, ...rows.map((row) => row.length));
}

function readCellText(cell) {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && typeof value.text === 'string') return value.text;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Number.isInteger(value)) return String(value);
    return String(value);
  }
  return String(value);
}

// ── Minimal RFC4180-style CSV parser (handles quotes/CRLF) ───────────────────
export function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') { field += '"'; index += 1; }
        else inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') { inQuotes = true; continue; }
    if (char === ',') { pushField(); continue; }
    if (char === '\n') { pushRow(); continue; }
    if (char === '\r') { if (input[index + 1] === '\n') index += 1; pushRow(); continue; }
    field += char;
  }
  if (field.length > 0 || row.length > 0) pushRow();
  // drop blank trailing rows
  return rows.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
}

// ── Row normalization + validation ───────────────────────────────────────────
function extractRow(row, mapping, headers) {
  const get = (fieldKey) => {
    const index = mapping[fieldKey];
    if (index === null || index === undefined || index < 0 || index >= headers.length) return null;
    return row[index];
  };
  return {
    name: get('name'),
    code: get('code'),
    category: get('category'),
    quantity: get('quantity'),
    minQty: get('minQty'),
    price: get('price'),
    buyPrice: get('buyPrice'),
  };
}

// Category labels are resolved against existing categories (id + label lookup).
export function resolveCategory(label, categories, defaultCategoryId) {
  const normalized = normalizeHeader(label);
  if (!normalized) return defaultCategoryId || null;
  const match = categories.find((category) => (
    normalizeHeader(category.label) === normalized
    || normalizeHeader(category.id) === normalized
  ));
  return match ? match.id : null;
}

// Validates a set of rows for a given mapping against known categories and
// existing codes. Returns an array of classified rows.
export function buildClassifiedRows({ rows, mapping, headers, categories, existingCodes, defaultCategoryId, archivedCodes }) {
  const existingSet = existingCodes
    ? new Set(existingCodes.map((code) => uniqueBase(code)))
    : null;
  const archivedSet = archivedCodes
    ? new Set(archivedCodes.map((code) => uniqueBase(code)))
    : null;
  const seenInFile = new Set();
  const classified = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const raw = extractRow(row, mapping, headers);
    const errors = [];

    const name = normalizeString(raw.name);
    const code = toBarcode(raw.code);
    const codeBase = uniqueBase(code);
    const quantity = toInteger(raw.quantity);
    const minQty = toInteger(raw.minQty);
    const price = toNumber(raw.price);
    const buyPrice = toNumber(raw.buyPrice);
    const categoryLabel = normalizeString(raw.category);
    const categoryId = resolveCategory(categoryLabel, categories, defaultCategoryId);

    const fields = {
      name,
      code,
      category: categoryLabel,
      quantity: quantity === null ? 0 : quantity,
      minQty: minQty === null ? 0 : minQty,
      price: price === null ? 0 : price,
      buyPrice: buyPrice === null ? 0 : buyPrice,
      categoryId,
    };

    const requiredIssues = [];
    if (!name) requiredIssues.push('الاسم مطلوب');
    if (!code) requiredIssues.push('الباركود/الكود مطلوب');
    if (!categoryId) requiredIssues.push('التصنيف غير موجود أو غير محدد');
    if (raw.price !== null && raw.price !== '' && price === null) requiredIssues.push('سعر البيع يجب أن يكون رقمًا صحيحًا');
    if (raw.quantity !== null && raw.quantity !== '' && quantity === null) requiredIssues.push('الكمية يجب أن تكون رقمًا صحيحًا');
    if (raw.minQty !== null && raw.minQty !== '' && minQty === null) requiredIssues.push('الحد الأدنى يجب أن يكون رقمًا صحيحًا');
    if (raw.buyPrice !== null && raw.buyPrice !== '' && buyPrice === null) requiredIssues.push('سعر الشراء يجب أن يكون رقمًا صحيحًا');
    if (quantity !== null && quantity < 0) requiredIssues.push('الكمية لا يمكن أن تكون سالبة');
    if (price !== null && price < 0) requiredIssues.push('سعر البيع لا يمكن أن يكون سالبًا');

    let status = 'insert';
    if (requiredIssues.length) {
      status = 'invalid';
      errors.push(...requiredIssues);
    } else if (archivedSet?.has(codeBase)) {
      status = 'archived';
      errors.push('يوجد منتج مؤرشف بنفس الباركود — هل تريد استعادته؟');
    } else if (existingSet?.has(codeBase)) {
      status = 'existing';
    } else if (seenInFile.has(codeBase)) {
      status = 'duplicate';
      errors.push('الباركود/الكود مكرر داخل الملف');
    }

    if (codeBase) seenInFile.add(codeBase);

    classified.push({
      rowIndex: index,
      excelRow: index + 2, // headers are row 1, data begins at row 2
      status,
      errors,
      fields,
      productId: status === 'existing'
        ? getProductIdByCode(code)
        : status === 'archived'
          ? getArchivedProductIdByCode(code)
          : null,
    });
  }

  return classified;
}

export function buildSummary(classified) {
  const summary = {
    total: classified.length,
    insert: 0,
    existing: 0,
    duplicate: 0,
    archived: 0,
    invalid: 0,
    valid: 0,
  };
  for (const row of classified) {
    summary[row.status] += 1;
    if (row.status === 'insert') summary.valid += 1;
  }
  summary.validExisting = summary.existing;
  return summary;
}

// ── Transactional import ────────────────────────────────────────────────────
// strategy.updateExisting: when true, wrap existing codes with updated values.
// Rows with status 'invalid' or 'duplicate' are always skipped.
export function importClassifiedRows({ classified, strategy = { updateExisting: false } }) {
  const results = { inserted: 0, updated: 0, skipped: 0, invalid: 0 };
  const errors = [];

  database.exec('BEGIN IMMEDIATE');
  try {
    for (const row of classified) {
      if (row.status === 'invalid' || row.status === 'duplicate' || row.status === 'archived') {
        results.skipped += 1;
        if (row.errors.length) errors.push({ excelRow: row.excelRow, message: row.errors.join('؛ ') });
        continue;
      }
      if (row.status === 'existing') {
        if (!strategy.updateExisting) { results.skipped += 1; continue; }
        const productId = row.productId || getProductIdByCode(row.fields.code);
        if (!productId) { results.skipped += 1; continue; }
        const product = {
          code: row.fields.code,
          name: row.fields.name,
          category: row.fields.categoryId,
          buyPrice: row.fields.buyPrice,
          sellPrice: row.fields.price,
          qty: row.fields.quantity,
          minQty: row.fields.minQty,
        };
        const updated = replaceProduct(productId, product);
        if (updated) results.updated += 1; else results.skipped += 1;
        continue;
      }
      // insert
      const product = {
        code: row.fields.code,
        name: row.fields.name,
        category: row.fields.categoryId,
        buyPrice: row.fields.buyPrice,
        sellPrice: row.fields.price,
        qty: row.fields.quantity,
        minQty: row.fields.minQty,
      };
      const created = createProduct(`p-${randomUUID()}`, product);
      if (created) results.inserted += 1; else results.skipped += 1;
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }

  results.errors = errors;
  return results;
}

// ── Error/validation report workbook (right-to-left like the export report) ──
export async function buildImportReportBuffer(classified) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Apple Care';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('تقرير الاستيراد', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'صف (Excel)', key: 'excelRow', width: 12 },
    { header: 'المنتج', key: 'name', width: 34 },
    { header: 'الباركود / الكود', key: 'code', width: 22 },
    { header: 'الحالة', key: 'status', width: 22 },
    { header: 'الأخطاء', key: 'errors', width: 60 },
  ];
  const statusLabels = { insert: 'إضافة جديدة', existing: 'موجود', duplicate: 'مكرر', invalid: 'غير صالح' };
  classified.forEach((row) => {
    sheet.addRow({
      excelRow: row.excelRow,
      name: row.fields.name,
      code: row.fields.code,
      status: statusLabels[row.status] || row.status,
      errors: row.errors.join(' ؛ '),
    });
  });
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7C3AED' } };
  sheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.autoFilter = { from: 'A1', to: 'E1' };
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) row.alignment = { vertical: 'middle', horizontal: 'right' };
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
