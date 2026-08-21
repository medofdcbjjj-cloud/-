import { database } from '../../db/connection.js';
import { escapeLike } from '../../lib/sql.js';

const productColumns = `
  p.id,
  p.code,
  p.name,
  p.category_id AS category,
  c.label AS categoryLabel,
  p.sell_price AS sellPrice,
  p.quantity AS qty,
  p.min_quantity AS minQty
`;

const ACTIVE = "archived = 0 AND permanently_deleted = 0";

const selectProductById = database.prepare(`
  SELECT ${productColumns}
  FROM products p
  JOIN categories c ON c.id = p.category_id
  WHERE p.id = ? AND p.${ACTIVE}
`);
const selectProductByCode = database.prepare(`SELECT id FROM products WHERE code = ? COLLATE NOCASE AND ${ACTIVE}`);
const selectArchivedByCode = database.prepare(`SELECT id FROM products WHERE code = ? COLLATE NOCASE AND archived = 1 AND permanently_deleted = 0`);
const selectCategoryById = database.prepare('SELECT id FROM categories WHERE id = ?');
const insertProduct = database.prepare(`
  INSERT INTO products
    (id, code, name, category_id, buy_price, sell_price, quantity, min_quantity)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateProduct = database.prepare(`
  UPDATE products
  SET code = ?, name = ?, category_id = ?, buy_price = ?, sell_price = ?,
      quantity = ?, min_quantity = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND ${ACTIVE}
`);
const archiveProductRow = database.prepare(`
  UPDATE products
  SET archived = 1, permanently_deleted = 0, archived_at = ?, purge_after = ?,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND archived = 0
`);
const restoreProductRow = database.prepare(`
  UPDATE products
  SET archived = 0, permanently_deleted = 0, archived_at = NULL, purge_after = NULL,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const markPermanentlyDeleted = database.prepare(`
  UPDATE products
  SET permanently_deleted = 1, archived = 0, archived_at = NULL, purge_after = NULL,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const hardDeleteProductRow = database.prepare('DELETE FROM products WHERE id = ? AND archived = 1');
const selectProductRawById = database.prepare('SELECT * FROM products WHERE id = ?');
const selectExpiredArchiveRows = database.prepare(`
  SELECT id, code, name, archived_at, purge_after
  FROM products
  WHERE archived = 1 AND permanently_deleted = 0 AND purge_after IS NOT NULL AND purge_after <= ?
  ORDER BY purge_after ASC
`);
const selectLiveProducts = database.prepare(`
  SELECT id, code, name, category_id, buy_price, sell_price, quantity, min_quantity
  FROM products
`);
const selectArchivedRows = database.prepare(`
  SELECT p.id, p.code, p.name, p.sell_price AS sellPrice, p.quantity AS qty,
         p.archived_at AS archivedAt, p.purge_after AS purgeAfter
  FROM products p
  JOIN categories c ON c.id = p.category_id
  WHERE p.archived = 1 AND p.permanently_deleted = 0
  ORDER BY p.archived_at DESC, p.id DESC
`);
const countReferences = database.prepare(`
  SELECT
    (SELECT COUNT(*) FROM operations WHERE product_id = ?) +
    (SELECT COUNT(*) FROM credit_transactions WHERE product_id = ?) AS total
`);
const selectProductsBelowQuantity = database.prepare(`
  SELECT ${productColumns}
  FROM products p
  JOIN categories c ON c.id = p.category_id
  WHERE p.quantity >= 0 AND p.quantity < ? AND p.${ACTIVE}
  ORDER BY p.quantity ASC, p.name COLLATE NOCASE, p.code COLLATE NOCASE
`);
const selectProductsBelowQuantityByCategory = database.prepare(`
  SELECT ${productColumns}
  FROM products p
  JOIN categories c ON c.id = p.category_id
  WHERE p.quantity >= 0 AND p.quantity < ? AND p.category_id = ? AND p.${ACTIVE}
  ORDER BY p.quantity ASC, p.name COLLATE NOCASE, p.code COLLATE NOCASE
`);

export function listProducts({ search = '', category = '', lowStockOnly = false } = {}) {
  const conditions = [`p.${ACTIVE}`];
  const parameters = [];
  const normalizedSearch = search.trim();

  if (normalizedSearch) {
    const pattern = `%${escapeLike(normalizedSearch)}%`;
    conditions.push("(p.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR p.code LIKE ? ESCAPE '\\' COLLATE NOCASE)");
    parameters.push(pattern, pattern);
  }
  if (category) {
    conditions.push('p.category_id = ?');
    parameters.push(category);
  }
  if (lowStockOnly) conditions.push('p.quantity <= p.min_quantity');

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return database.prepare(`
    SELECT ${productColumns}
    FROM products p
    JOIN categories c ON c.id = p.category_id
    ${where}
    ORDER BY p.created_at, p.id
  `).all(...parameters);
}

export function listProductsBelowQuantity(quantity, category = '') {
  return category
    ? selectProductsBelowQuantityByCategory.all(quantity, category)
    : selectProductsBelowQuantity.all(quantity);
}

// Export projection: returns every real product column that makes sense to ship in
// a spreadsheet, respecting the same active filter + filters as the website.
const productExportColumns = `
  p.id, p.code, p.name, c.label AS categoryLabel,
  p.buy_price AS buyPrice, p.sell_price AS sellPrice,
  p.quantity AS qty, p.min_quantity AS minQty,
  p.created_at AS createdAt, p.updated_at AS updatedAt
`;

export function listProductsForExport({ search = '', category = '', lowStockOnly = false, quantityBelow = null } = {}) {
  const conditions = [`p.${ACTIVE}`];
  const parameters = [];
  const normalizedSearch = search.trim();

  if (normalizedSearch) {
    const pattern = `%${escapeLike(normalizedSearch)}%`;
    conditions.push("(p.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR p.code LIKE ? ESCAPE '\\' COLLATE NOCASE)");
    parameters.push(pattern, pattern);
  }
  if (category) {
    conditions.push('p.category_id = ?');
    parameters.push(category);
  }
  if (lowStockOnly) conditions.push('p.quantity <= p.min_quantity');
  if (quantityBelow !== null && Number.isFinite(Number(quantityBelow)) && Number(quantityBelow) >= 0) {
    conditions.push('p.quantity < ?');
    parameters.push(Number(quantityBelow));
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return database.prepare(`
    SELECT ${productExportColumns}
    FROM products p
    JOIN categories c ON c.id = p.category_id
    ${where}
    ORDER BY p.created_at, p.id
  `).all(...parameters);
}

export function getProductById(id) {
  return selectProductById.get(id) || null;
}

export function getProductIdByCode(code) {
  return selectProductByCode.get(code)?.id || null;
}

export function getArchivedProductIdByCode(code) {
  return selectArchivedByCode.get(code)?.id || null;
}

export function categoryExists(id) {
  return Boolean(selectCategoryById.get(id));
}

export function createProduct(id, product) {
  insertProduct.run(
    id, product.code, product.name, product.category, product.buyPrice,
    product.sellPrice, product.qty, product.minQty,
  );
  return getProductById(id);
}

export function replaceProduct(id, product) {
  const result = updateProduct.run(
    product.code, product.name, product.category, product.buyPrice,
    product.sellPrice, product.qty, product.minQty, id,
  );
  return result.changes ? getProductById(id) : null;
}

export function archiveProduct(id, archivedAt, purgeAfter) {
  return archiveProductRow.run(archivedAt, purgeAfter, id).changes > 0;
}

export function restoreProduct(id) {
  return restoreProductRow.run(id).changes > 0;
}

export function permanentlyDeleteProduct(id) {
  return markPermanentlyDeleted.run(id).changes > 0;
}

export function hardDeleteArchivedProduct(id) {
  return hardDeleteProductRow.run(id).changes > 0;
}

export function getRawProductById(id) {
  return selectProductRawById.get(id) || null;
}

export function listArchivedProducts() {
  return selectArchivedRows.all();
}

export function listAllProducts() {
  return selectLiveProducts.all();
}

export function listExpiredArchivedRows(nowIso) {
  return selectExpiredArchiveRows.all(nowIso);
}

export function productHasReferences(id) {
  return countReferences.get(id, id).total > 0;
}

export function productExistsByCode(code) {
  return Boolean(selectProductByCode.get(code));
}
