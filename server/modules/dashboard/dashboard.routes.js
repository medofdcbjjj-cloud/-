import { Router } from 'express';
import { database } from '../../db/connection.js';

export const dashboardRouter = Router();

dashboardRouter.get('/', (_request, response) => {
  const inventory = database.prepare(`
    SELECT COUNT(*) AS totalProducts,
           SUM(CASE WHEN quantity <= min_quantity THEN 1 ELSE 0 END) AS lowStockCount,
           SUM(CASE WHEN quantity = 0 THEN 1 ELSE 0 END) AS outOfStockCount
    FROM products
    WHERE archived = 0 AND permanently_deleted = 0
  `).get();
  const today = database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN o.type = 'sale' THEN o.unit_price * o.quantity ELSE -o.unit_price * o.quantity END), 0) AS todayRevenue,
      COALESCE(SUM(CASE WHEN o.type = 'sale' THEN o.unit_price * o.quantity ELSE -o.unit_price * o.quantity END), 0) AS todayProfit,
      SUM(CASE WHEN o.type = 'sale' THEN 1 ELSE 0 END) AS todaySalesCount
    FROM operations o
    WHERE date(o.performed_at, 'localtime') = date('now', 'localtime')
  `).get();
  const todaySupplierPayments = database.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total
    FROM supplier_payments
    WHERE date(paid_at, 'localtime') = date('now', 'localtime')
  `).get().total;
  response.json({
    ...inventory,
    ...today,
    todaySupplierPayments,
    todayTotalAfterSuppliers: today.todayRevenue - todaySupplierPayments,
  });
});
