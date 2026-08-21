import { app } from '../server/app.js';
import { database } from '../server/db/connection.js';

const code = `SALES-ONLY-${Date.now()}`;
let productId = null;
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
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  const loginResponse = await fetch(`${origin}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

  const [category] = await request('/categories');
  const product = await request('/products', {
    method: 'POST',
    body: JSON.stringify({
      code,
      name: 'اختبار نظام البيع فقط',
      category: category.id,
      buyPrice: 999999,
      sellPrice: 50,
      qty: 10,
      minQty: 1,
    }),
  });
  productId = product.id;
  assert(!Object.hasOwn(product, 'buyPrice'), 'product API does not expose a purchase price');
  assert(database.prepare('SELECT buy_price FROM products WHERE id = ?').get(productId).buy_price === 0, 'new products store only the compatibility value zero for purchase price');

  const reportBefore = await request('/reports?period=all');
  const dashboardBefore = await request('/dashboard');
  await request('/operations', { method: 'POST', body: JSON.stringify({ productId, type: 'sale', qty: 2, price: 50 }) });
  await request('/operations', { method: 'POST', body: JSON.stringify({ productId, type: 'return', qty: 1, price: 50 }) });
  const reportAfter = await request('/reports?period=all');
  const dashboardAfter = await request('/dashboard');

  assert(reportAfter.stats.totalRevenue - reportBefore.stats.totalRevenue === 50, 'report net total uses selling operations only');
  assert(reportAfter.stats.totalProfit - reportBefore.stats.totalProfit === 50, 'legacy report total no longer subtracts purchase price');
  assert(dashboardAfter.todayRevenue - dashboardBefore.todayRevenue === 50, 'dashboard net total uses selling operations only');
  assert(dashboardAfter.todayProfit - dashboardBefore.todayProfit === 50, 'legacy dashboard total no longer subtracts purchase price');
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (productId) {
    database.exec('BEGIN IMMEDIATE');
    try {
      database.prepare('DELETE FROM operations WHERE product_id = ?').run(productId);
      database.prepare('DELETE FROM products WHERE id = ?').run(productId);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
  database.close();
}
