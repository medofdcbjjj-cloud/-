import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import unzipper from 'unzipper';
import { database, closeDatabase } from '../server/db/connection.js';
import { runDatabaseBackup } from '../server/services/database-backup.service.js';

const sourcePath = process.argv[2];
if (!sourcePath) throw new Error('Usage: node scripts/import-products-xlsx.mjs <xlsx-path>');
await access(sourcePath);

function decodeXml(value = '') {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseWorksheet(xml) {
  const rows = [];
  const rowPattern = /<(?:\w+:)?row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  for (const rowMatch of xml.matchAll(rowPattern)) {
    const cells = {};
    const cellPattern = /<(?:\w+:)?c\b[^>]*\br="([A-Z]+)\d+"[^>]*>([\s\S]*?)<\/(?:\w+:)?c>/g;
    for (const cellMatch of rowMatch[2].matchAll(cellPattern)) {
      const valueMatch = cellMatch[2].match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/);
      cells[cellMatch[1]] = decodeXml(valueMatch?.[1] || '').trim();
    }
    rows.push({ rowNumber: Number(rowMatch[1]), cells });
  }
  return rows;
}

const archive = await unzipper.Open.file(sourcePath);
const productSheet = archive.files.find((file) => file.path === 'xl/worksheets/sheet1.xml');
if (!productSheet) throw new Error('The products worksheet was not found');
const rows = parseWorksheet((await productSheet.buffer()).toString('utf8')).slice(1);

const products = rows.map(({ rowNumber, cells }) => ({
  rowNumber,
  internalCode: cells.A,
  name: cells.B,
  barcode: cells.C,
  category: cells.D,
  sellPrice: Number(cells.E),
  quantity: Number(cells.H),
  minQuantity: Number(cells.J || 0),
}));

if (!products.length) throw new Error('The workbook does not contain products');
for (const product of products) {
  if (!product.internalCode || !product.name || !product.barcode || !product.category) {
    throw new Error(`Missing required product data on Excel row ${product.rowNumber}`);
  }
  if (!Number.isFinite(product.sellPrice) || product.sellPrice < 0) {
    throw new Error(`Invalid selling price on Excel row ${product.rowNumber}`);
  }
  if (!Number.isInteger(product.quantity) || product.quantity < 0) {
    throw new Error(`Invalid quantity on Excel row ${product.rowNumber}`);
  }
  if (!Number.isInteger(product.minQuantity) || product.minQuantity < 0) {
    throw new Error(`Invalid minimum quantity on Excel row ${product.rowNumber}`);
  }
}

for (const [field, label] of [['barcode', 'barcode'], ['internalCode', 'product code']]) {
  const values = new Set();
  for (const product of products) {
    const key = product[field].toLocaleLowerCase('en');
    if (values.has(key)) throw new Error(`Duplicate ${label}: ${product[field]}`);
    values.add(key);
  }
}

const categoryNames = [...new Set(products.map((product) => product.category))];
const categoryIds = new Map(categoryNames.map((name, index) => [
  name,
  `catalog-category-${String(index + 1).padStart(2, '0')}`,
]));

await runDatabaseBackup('before product catalog import');

const insertCategory = database.prepare('INSERT INTO categories (id, label) VALUES (?, ?)');
const insertProduct = database.prepare(`
  INSERT INTO products
    (id, code, name, category_id, buy_price, sell_price, quantity, min_quantity)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);

database.exec('BEGIN IMMEDIATE;');
try {
  database.exec('DELETE FROM operations; DELETE FROM products; DELETE FROM categories;');
  for (const category of categoryNames) insertCategory.run(categoryIds.get(category), category);
  for (const product of products) {
    const safeCode = product.internalCode.replace(/[^\p{L}\p{N}._-]+/gu, '-');
    insertProduct.run(
      `catalog-product-${safeCode || randomUUID()}`,
      product.barcode,
      product.name,
      categoryIds.get(product.category),
      0,
      product.sellPrice,
      product.quantity,
      product.minQuantity,
    );
  }
  const foreignKeyProblems = database.prepare('PRAGMA foreign_key_check').all();
  if (foreignKeyProblems.length) throw new Error('Foreign key validation failed after import');
  database.exec('COMMIT;');
} catch (error) {
  database.exec('ROLLBACK;');
  throw error;
} finally {
  closeDatabase();
}

process.stdout.write(`${JSON.stringify({
  importedProducts: products.length,
  importedCategories: categoryNames.length,
  clearedDemoOperations: true,
})}\n`);
