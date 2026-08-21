import ExcelJS from 'exceljs';
import { listProductsForExport } from './products.repository.js';
import { getStoreName, getStoreSlug } from '../settings/store.service.js';

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function exportScopeLabel({ search, category, lowStockOnly, quantityBelow }) {
  if (quantityBelow !== null && quantityBelow !== undefined) return `الكمية أقل من ${quantityBelow}`;
  if (lowStockOnly) return 'المنتجات الناقصة';
  if (category) return 'تصنيف محدد';
  if (search) return 'نتائج البحث';
  return 'كل المنتجات';
}

export async function buildProductsExcel(filters = {}) {
  const rows = listProductsForExport(filters);
  const scope = exportScopeLabel(filters);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = getStoreName();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('المنتجات', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    // Barcode is deliberately a string: leading zeros (001234567) must survive,
    // never be interpreted as a number or scientific notation.
    { header: 'الباركود', key: 'code', width: 18, style: { numFmt: '@' } },
    { header: 'اسم المنتج', key: 'name', width: 34 },
    { header: 'التصنيف', key: 'categoryLabel', width: 20 },
    { header: 'الكمية', key: 'qty', width: 12 },
    { header: 'الحد الأدنى', key: 'minQty', width: 13 },
    { header: 'سعر الشراء', key: 'buyPrice', width: 16 },
    { header: 'سعر البيع', key: 'sellPrice', width: 16 },
    { header: 'تاريخ الإضافة', key: 'createdAt', width: 20 },
    { header: 'آخر تعديل', key: 'updatedAt', width: 20 },
  ];

  rows.forEach((row) => {
    const rowValues = {
      code: String(row.code),
      name: row.name,
      categoryLabel: row.categoryLabel,
      qty: row.qty,
      minQty: row.minQty,
      buyPrice: row.buyPrice,
      sellPrice: row.sellPrice,
      createdAt: row.createdAt ? new Date(row.createdAt) : null,
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : null,
    };
    sheet.addRow(rowValues);
  });

  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
  sheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.autoFilter = { from: 'A1', to: 'I1' };
  sheet.getColumn('buyPrice').numFmt = '#,##0.00';
  sheet.getColumn('sellPrice').numFmt = '#,##0.00';
  sheet.getColumn('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
  sheet.getColumn('updatedAt').numFmt = 'yyyy-mm-dd hh:mm';
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) row.alignment = { vertical: 'middle', horizontal: 'right' };
  });

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const date = new Date().toISOString().slice(0, 10);
  return {
    buffer,
    count: rows.length,
    scope,
    filename: `${getStoreSlug()}-products-${scopeKey(filters)}-${date}.xlsx`,
  };
}

function scopeKey(filters) {
  if (filters.quantityBelow !== null && filters.quantityBelow !== undefined) return 'below-qty';
  if (filters.lowStockOnly) return 'low-stock';
  if (filters.category) return 'category';
  if (filters.search) return 'search';
  return 'all';
}

export { MIME as PRODUCT_EXPORT_MIME };