import { Router } from 'express';
import { database } from '../../db/connection.js';
import { HttpError } from '../../lib/http-error.js';

const periodConditions = {
  today: "date(o.performed_at, 'localtime') = date('now', 'localtime')",
  week: "date(o.performed_at, 'localtime') >= date('now', 'localtime', '-' || strftime('%w', 'now', 'localtime') || ' days')",
  month: "date(o.performed_at, 'localtime') >= date('now', 'localtime', 'start of month')",
  all: '1 = 1',
};
const supplierPeriodConditions = {
  today: "date(p.paid_at, 'localtime') = date('now', 'localtime')",
  week: "date(p.paid_at, 'localtime') >= date('now', 'localtime', '-' || strftime('%w', 'now', 'localtime') || ' days')",
  month: "date(p.paid_at, 'localtime') >= date('now', 'localtime', 'start of month')",
  all: '1 = 1',
};

export const reportsRouter = Router();

reportsRouter.get('/', (request, response) => {
  const period = typeof request.query.period === 'string' ? request.query.period : 'today';
  const condition = periodConditions[period];
  if (!condition) throw new HttpError(422, 'Invalid report period');

  const rows = database.prepare(`
    SELECT o.product_id AS productId, o.product_name AS productName, o.type,
           o.quantity AS qty, o.unit_price AS price
    FROM operations o
    WHERE ${condition}
  `).all();
  const stats = { totalRevenue: 0, totalProfit: 0, totalSales: 0, totalReturns: 0, salesCount: 0, returnCount: 0 };
  const productStats = new Map();
  for (const operation of rows) {
    const amount = operation.price * operation.qty;
    const key = operation.productId || operation.productName;
    if (!productStats.has(key)) productStats.set(key, { name: operation.productName, salesQty: 0, salesRevenue: 0 });
    const product = productStats.get(key);
    if (operation.type === 'sale') {
      stats.totalRevenue += amount;
      stats.totalProfit += amount;
      stats.totalSales += amount;
      stats.salesCount += 1;
      product.salesQty += operation.qty;
      product.salesRevenue += amount;
    } else {
      stats.totalReturns += amount;
      stats.totalRevenue -= amount;
      stats.totalProfit -= amount;
      stats.returnCount += 1;
      product.salesRevenue -= amount;
    }
  }
  stats.profitMargin = stats.totalRevenue > 0 ? ((stats.totalProfit / stats.totalRevenue) * 100).toFixed(1) : 0;
  stats.supplierPayments = database.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total FROM supplier_payments p WHERE ${supplierPeriodConditions[period]}
  `).get().total;
  stats.totalAfterSupplierPayments = stats.totalRevenue - stats.supplierPayments;
  const productsRanking = [...productStats.values()]
    .filter((item) => item.salesRevenue > 0)
    .sort((a, b) => b.salesRevenue - a.salesRevenue);
  response.json({ stats, productsRanking });
});
