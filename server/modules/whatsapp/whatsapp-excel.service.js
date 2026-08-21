import ExcelJS from 'exceljs';
import { database } from '../../db/connection.js';
import { listSupplierPayments } from '../suppliers/suppliers.repository.js';
import { getStoreName, getStoreSlug } from '../settings/store.service.js';

const periodConditions = {
  today: "date(o.performed_at, 'localtime') = date('now', 'localtime')",
  week: "date(o.performed_at, 'localtime') >= date('now', 'localtime', '-' || strftime('%w', 'now', 'localtime') || ' days')",
  month: "date(o.performed_at, 'localtime') >= date('now', 'localtime', 'start of month')",
  all: '1 = 1',
};

const periodLabels = { today: 'اليوم', week: 'الأسبوع', month: 'الشهر', all: 'كل العمليات' };

export async function buildOperationsExcel(period) {
  const condition = periodConditions[period];
  if (!condition) throw new Error('INVALID_EXPORT_PERIOD');
  const operations = database.prepare(`
    SELECT o.id, o.performed_at AS time, o.product_name AS productName, o.type,
           o.quantity AS qty, o.unit_price AS price, o.source
    FROM operations o
    WHERE ${condition}
    ORDER BY o.performed_at DESC, o.id DESC
  `).all();
  const supplierPayments = listSupplierPayments({ period, limit: 100000 });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = getStoreName();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(`العمليات - ${periodLabels[period]}`, {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'رقم العملية', key: 'id', width: 40 },
    { header: 'التاريخ والوقت', key: 'time', width: 22 },
    { header: 'النوع', key: 'type', width: 12 },
    { header: 'المنتج', key: 'productName', width: 34 },
    { header: 'الكمية', key: 'qty', width: 12 },
    { header: 'سعر الوحدة', key: 'price', width: 16 },
    { header: 'الإجمالي', key: 'total', width: 18 },
    { header: 'المصدر', key: 'source', width: 15 },
  ];
  operations.forEach((operation) => sheet.addRow({
    ...operation,
    time: new Date(operation.time),
    type: operation.type === 'sale' ? 'بيع' : 'مرتجع',
    total: operation.price * operation.qty,
    source: operation.source === 'whatsapp' ? 'واتساب' : 'لوحة التحكم',
  }));
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F7A4C' } };
  sheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.autoFilter = { from: 'A1', to: 'H1' };
  sheet.getColumn('time').numFmt = 'yyyy-mm-dd hh:mm';
  sheet.getColumn('price').numFmt = '#,##0.00';
  sheet.getColumn('total').numFmt = '#,##0.00';
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) row.alignment = { vertical: 'middle', horizontal: 'right' };
  });

  const paymentsSheet = workbook.addWorksheet('مبالغ الموردين', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  paymentsSheet.columns = [
    { header: 'رقم السجل', key: 'id', width: 45 },
    { header: 'التاريخ والوقت', key: 'paidAt', width: 22 },
    { header: 'المورد', key: 'supplierName', width: 28 },
    { header: 'المبلغ', key: 'amount', width: 18 },
    { header: 'الملاحظة', key: 'note', width: 36 },
    { header: 'المصدر', key: 'source', width: 16 },
  ];
  supplierPayments.forEach((payment) => paymentsSheet.addRow({
    ...payment,
    paidAt: new Date(payment.paidAt),
    source: payment.source === 'whatsapp' ? 'واتساب' : 'الموقع',
  }));
  paymentsSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  paymentsSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB54708' } };
  paymentsSheet.getRow(1).alignment = { horizontal: 'center', vertical: 'middle' };
  paymentsSheet.autoFilter = { from: 'A1', to: 'F1' };
  paymentsSheet.getColumn('paidAt').numFmt = 'yyyy-mm-dd hh:mm';
  paymentsSheet.getColumn('amount').numFmt = '#,##0.00';

  const summary = workbook.addWorksheet('الملخص', { views: [{ rightToLeft: true }] });
  const sales = operations.filter((operation) => operation.type === 'sale');
  const returns = operations.filter((operation) => operation.type === 'return');
  const salesTotal = sales.reduce((total, operation) => total + operation.price * operation.qty, 0);
  const returnsTotal = returns.reduce((total, operation) => total + operation.price * operation.qty, 0);
  const supplierPaymentsTotal = supplierPayments.reduce((total, payment) => total + payment.amount, 0);
  summary.addRows([
    ['الفترة', periodLabels[period]],
    ['عدد عمليات البيع', sales.length],
    ['إجمالي المبيعات', salesTotal],
    ['عدد عمليات المرتجع', returns.length],
    ['إجمالي المرتجعات', returnsTotal],
    ['مبالغ الموردين', supplierPaymentsTotal],
    ['الإجمالي بعد الموردين', salesTotal - returnsTotal - supplierPaymentsTotal],
  ]);
  summary.getColumn(1).width = 25;
  summary.getColumn(2).width = 24;
  summary.getColumn(1).font = { bold: true };
  summary.getCell('B3').numFmt = '#,##0.00';
  summary.getCell('B5').numFmt = '#,##0.00';
  summary.getCell('B6').numFmt = '#,##0.00';
  summary.getCell('B7').numFmt = '#,##0.00';

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const date = new Date().toISOString().slice(0, 10);
  return {
    buffer,
    count: operations.length,
    supplierPaymentsCount: supplierPayments.length,
    filename: `${getStoreSlug()}-operations-${period}-${date}.xlsx`,
    label: periodLabels[period],
  };
}
