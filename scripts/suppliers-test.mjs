import ExcelJS from 'exceljs';
import { app } from '../server/app.js';
import { database } from '../server/db/connection.js';
import { buildOperationsExcel } from '../server/modules/whatsapp/whatsapp-excel.service.js';

const testName = `TEST-SUPPLIER-${Date.now()}`;
let supplierId = null;
let paymentId = null;
let server = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

try {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}/api`;
  const loginResponse = await fetch(`${origin}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  });
  const login = await loginResponse.json();
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
  const request = async (path, options = {}) => {
    const response = await fetch(`${origin}${path}`, { ...options, headers });
    const body = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
    return body;
  };

  const seeds = await request('/suppliers');
  assert(['VIDVIE', 'UGREEN', 'ANKER'].every((name) => seeds.some((supplier) => supplier.name === name)), 'default suppliers are available through API');

  const supplier = await request('/suppliers', { method: 'POST', body: JSON.stringify({ name: testName, enabled: true }) });
  supplierId = supplier.id;
  assert(supplier.name === testName && supplier.enabled === 1, 'supplier can be added');
  const edited = await request(`/suppliers/${encodeURIComponent(supplierId)}`, { method: 'PUT', body: JSON.stringify({ name: `${testName}-EDITED`, enabled: true }) });
  assert(edited.name.endsWith('-EDITED'), 'supplier can be edited');

  const dashboardBefore = await request('/dashboard');
  const reportBefore = await request('/reports?period=all');
  const payment = await request(`/suppliers/${encodeURIComponent(supplierId)}/payments`, { method: 'POST', body: JSON.stringify({ amount: 123.45, note: 'Automated test' }) });
  paymentId = payment.id;
  assert(payment.amount === 123.45 && payment.source === 'dashboard', 'supplier payment can be recorded');

  const payments = await request(`/suppliers/payments/list?supplierId=${encodeURIComponent(supplierId)}`);
  assert(payments.some((item) => item.id === paymentId), 'supplier payment appears in history');
  const dashboardAfter = await request('/dashboard');
  const reportAfter = await request('/reports?period=all');
  assert(Math.abs((dashboardBefore.todayTotalAfterSuppliers - dashboardAfter.todayTotalAfterSuppliers) - 123.45) < 0.001, 'dashboard total deducts supplier payment');
  assert(Math.abs((reportAfter.stats.supplierPayments - reportBefore.stats.supplierPayments) - 123.45) < 0.001, 'report includes supplier payment');
  assert(Math.abs((reportBefore.stats.totalAfterSupplierPayments - reportAfter.stats.totalAfterSupplierPayments) - 123.45) < 0.001, 'report total deducts supplier payment');
  for (const period of ['today', 'week', 'month']) {
    const periodReport = await request(`/reports?period=${period}`);
    assert(Number.isFinite(periodReport.stats.supplierPayments), `${period} report calculates supplier payments`);
  }

  const reportFile = await buildOperationsExcel('all');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(reportFile.buffer);
  const paymentsSheet = workbook.getWorksheet('مبالغ الموردين');
  assert(Boolean(paymentsSheet), 'Excel contains supplier payments sheet');
  const exportedNames = [];
  paymentsSheet.getColumn(3).eachCell((cell, rowNumber) => { if (rowNumber > 1) exportedNames.push(cell.value); });
  assert(exportedNames.includes(`${testName}-EDITED`), 'Excel records the supplier payment');
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  database.exec('BEGIN IMMEDIATE');
  try {
    if (paymentId) database.prepare('DELETE FROM supplier_payments WHERE id = ?').run(paymentId);
    if (supplierId) database.prepare('DELETE FROM suppliers WHERE id = ?').run(supplierId);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  database.close();
}
