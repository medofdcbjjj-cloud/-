import { hashPassword } from '../security/password.js';

const SEED_NAME = '001_demo_data';

const categories = [
  ['phones', 'هواتف ذكية'],
  ['accessories', 'إكسسوارات'],
  ['chargers', 'شواحن وكابلات'],
  ['cases', 'حافظات وأغطية'],
  ['headphones', 'سماعات'],
  ['screens', 'شاشات حماية'],
];

const products = [
  ['p001', 'IP15PM-256', 'iPhone 15 Pro Max 256GB', 'phones', 28000, 32000, 3, 2],
  ['p002', 'SAM-S24U', 'Samsung Galaxy S24 Ultra', 'phones', 24000, 28500, 5, 2],
  ['p003', 'REDMI-13C', 'Redmi 13C 128GB', 'phones', 3800, 4500, 12, 4],
  ['p004', 'CHR-GAN65W', 'شاحن GaN 65W', 'chargers', 280, 420, 28, 10],
  ['p005', 'CBL-USB-C2', 'كابل USB-C 2m', 'chargers', 45, 80, 2, 10],
  ['p006', 'CASE-IP15-BK', 'حافظة iPhone 15 أسود', 'cases', 55, 120, 18, 5],
  ['p007', 'CASE-S24-CL', 'حافظة S24 شفافة', 'cases', 35, 75, 0, 5],
  ['p008', 'HP-AIRP-3', 'AirPods 3rd Generation', 'headphones', 3200, 4000, 7, 3],
  ['p009', 'HP-REDMI', 'Redmi Buds 4 Active', 'headphones', 350, 550, 15, 5],
  ['p010', 'SCR-IP15-T', 'حماية شاشة iPhone 15 تيتانيوم', 'screens', 65, 130, 1, 8],
  ['p011', 'SCR-S24-G', 'حماية شاشة S24 زجاجية', 'screens', 40, 90, 22, 8],
  ['p012', 'ACC-MGSAFE', 'MagSafe Charger 15W', 'accessories', 480, 750, 4, 3],
  ['p013', 'ACC-STAND', 'حامل هاتف مكتبي قابل للتعديل', 'accessories', 90, 180, 9, 4],
];

const operationSeeds = [
  ['op001', 'p001', 'iPhone 15 Pro Max 256GB', 'sale', 1, 32000, 1],
  ['op002', 'p004', 'شاحن GaN 65W', 'sale', 3, 420, 2],
  ['op009', 'p009', 'Redmi Buds 4 Active', 'sale', 1, 550, 3],
  ['op010', 'p012', 'MagSafe Charger 15W', 'sale', 2, 750, 4],
  ['op003', 'p006', 'حافظة iPhone 15 أسود', 'return', 1, 120, 4],
  ['op004', 'p009', 'Redmi Buds 4 Active', 'sale', 2, 550, 25],
  ['op005', 'p002', 'Samsung Galaxy S24 Ultra', 'sale', 1, 28500, 26],
  ['op006', 'p011', 'حماية شاشة S24 زجاجية', 'sale', 4, 90, 27],
  ['op007', 'p003', 'Redmi 13C 128GB', 'sale', 2, 4500, 48],
  ['op008', 'p008', 'AirPods 3rd Generation', 'return', 1, 4000, 50],
];

export function seedDatabase(database) {
  const alreadyApplied = database.prepare('SELECT 1 FROM data_seeds WHERE name = ?').get(SEED_NAME);
  if (alreadyApplied) return { applied: false, name: SEED_NAME };

  const insertCategory = database.prepare('INSERT INTO categories (id, label) VALUES (?, ?)');
  const insertProduct = database.prepare(`
    INSERT INTO products
      (id, code, name, category_id, buy_price, sell_price, quantity, min_quantity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertOperation = database.prepare(`
    INSERT INTO operations
      (id, product_id, product_name, type, quantity, unit_price, performed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSetting = database.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');

  database.exec('BEGIN IMMEDIATE;');
  try {
    categories.forEach((category) => insertCategory.run(...category));
    products.forEach((product) => insertProduct.run(...product));
    operationSeeds.forEach(([id, productId, productName, type, quantity, unitPrice, hoursAgo]) => {
      insertOperation.run(
        id,
        productId,
        productName,
        type,
        quantity,
        unitPrice,
        new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString(),
      );
    });
    database.prepare(`
      INSERT INTO users (username, password_hash, display_name, role)
      VALUES (?, ?, ?, ?)
    `).run('admin', hashPassword('admin'), 'Apple Care Admin', 'admin');
    insertSetting.run('shop_name', JSON.stringify('Apple Care'));
    insertSetting.run('default_min_stock', JSON.stringify(5));
    database.prepare('INSERT INTO whatsapp_connections (id, status, phone) VALUES (1, ?, NULL)').run('unlinked');
    database.prepare('INSERT INTO data_seeds (name) VALUES (?)').run(SEED_NAME);
    database.exec('COMMIT;');
    return { applied: true, name: SEED_NAME };
  } catch (error) {
    database.exec('ROLLBACK;');
    throw new Error(`Failed to apply data seed ${SEED_NAME}`, { cause: error });
  }
}
