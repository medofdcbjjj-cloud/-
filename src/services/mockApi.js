/* ============================================================
   STORE — In-memory data store with mock data
   Apple Care Dashboard
   ============================================================ */

const mockApi = (() => {
  /* ── Categories ─────────────────────────────────────────── */
  const CATEGORIES = [
    { id: 'phones',      label: 'هواتف ذكية' },
    { id: 'accessories', label: 'إكسسوارات' },
    { id: 'chargers',    label: 'شواحن وكابلات' },
    { id: 'cases',       label: 'حافظات وأغطية' },
    { id: 'headphones',  label: 'سماعات' },
    { id: 'screens',     label: 'شاشات حماية' },
  ];

  /* ── Products ───────────────────────────────────────────── */
  let products = [
    { id: 'p001', code: 'IP15PM-256', name: 'iPhone 15 Pro Max 256GB', category: 'phones',      sellPrice: 32000, qty: 3,  minQty: 2  },
    { id: 'p002', code: 'SAM-S24U',   name: 'Samsung Galaxy S24 Ultra', category: 'phones',      sellPrice: 28500, qty: 5,  minQty: 2  },
    { id: 'p003', code: 'REDMI-13C',  name: 'Redmi 13C 128GB',          category: 'phones',      sellPrice: 4500,  qty: 12, minQty: 4  },
    { id: 'p004', code: 'CHR-GAN65W', name: 'شاحن GaN 65W',             category: 'chargers',    sellPrice: 420,   qty: 28, minQty: 10 },
    { id: 'p005', code: 'CBL-USB-C2', name: 'كابل USB-C 2m',            category: 'chargers',    sellPrice: 80,    qty: 2,  minQty: 10 },
    { id: 'p006', code: 'CASE-IP15-BK',name:'حافظة iPhone 15 أسود',     category: 'cases',       sellPrice: 120,   qty: 18, minQty: 5  },
    { id: 'p007', code: 'CASE-S24-CL', name:'حافظة S24 شفافة',          category: 'cases',       sellPrice: 75,    qty: 0,  minQty: 5  },
    { id: 'p008', code: 'HP-AIRP-3',  name: 'AirPods 3rd Generation',   category: 'headphones',  sellPrice: 4000,  qty: 7,  minQty: 3  },
    { id: 'p009', code: 'HP-REDMI',   name: 'Redmi Buds 4 Active',      category: 'headphones',  sellPrice: 550,   qty: 15, minQty: 5  },
    { id: 'p010', code: 'SCR-IP15-T', name: 'حماية شاشة iPhone 15 تيتانيوم', category: 'screens', sellPrice: 130,   qty: 1,  minQty: 8  },
    { id: 'p011', code: 'SCR-S24-G',  name: 'حماية شاشة S24 زجاجية',   category: 'screens',     sellPrice: 90,    qty: 22, minQty: 8  },
    { id: 'p012', code: 'ACC-MGSAFE', name: 'MagSafe Charger 15W',      category: 'accessories', sellPrice: 750,   qty: 4,  minQty: 3  },
    { id: 'p013', code: 'ACC-STAND',  name: 'حامل هاتف مكتبي قابل للتعديل', category: 'accessories', sellPrice: 180, qty: 9,  minQty: 4  },
  ];

  /* ── Operations (Sales / Returns) ───────────────────────── */
  let operations = [
    { id: 'op001', productId: 'p001', productName: 'iPhone 15 Pro Max 256GB', type: 'sale',   qty: 1, price: 32000, time: new Date(Date.now() - 1*3600000).toISOString() },
    { id: 'op002', productId: 'p004', productName: 'شاحن GaN 65W',            type: 'sale',   qty: 3, price: 420,   time: new Date(Date.now() - 2*3600000).toISOString() },
    { id: 'op009', productId: 'p009', productName: 'Redmi Buds 4 Active',     type: 'sale',   qty: 1, price: 550,   time: new Date(Date.now() - 3*3600000).toISOString() },
    { id: 'op010', productId: 'p012', productName: 'MagSafe Charger 15W',     type: 'sale',   qty: 2, price: 750,   time: new Date(Date.now() - 4*3600000).toISOString() },
    { id: 'op003', productId: 'p006', productName: 'حافظة iPhone 15 أسود',    type: 'return', qty: 1, price: 120,   time: new Date(Date.now() - 4*3600000).toISOString() },
    { id: 'op004', productId: 'p009', productName: 'Redmi Buds 4 Active',     type: 'sale',   qty: 2, price: 550,   time: new Date(Date.now() - 25*3600000).toISOString() },
    { id: 'op005', productId: 'p002', productName: 'Samsung Galaxy S24 Ultra',type: 'sale',   qty: 1, price: 28500, time: new Date(Date.now() - 26*3600000).toISOString() },
    { id: 'op006', productId: 'p011', productName: 'حماية شاشة S24 زجاجية',  type: 'sale',   qty: 4, price: 90,    time: new Date(Date.now() - 27*3600000).toISOString() },
    { id: 'op007', productId: 'p003', productName: 'Redmi 13C 128GB',         type: 'sale',   qty: 2, price: 4500,  time: new Date(Date.now() - 48*3600000).toISOString() },
    { id: 'op008', productId: 'p008', productName: 'AirPods 3rd Generation',  type: 'return', qty: 1, price: 4000,  time: new Date(Date.now() - 50*3600000).toISOString() },
  ];

  /* ── Settings ────────────────────────────────────────────── */
  let settings = {
    shopName: 'Apple Care',
    defaultMinStock: 5,
  };

  /* ── WhatsApp State ──────────────────────────────────────── */
  let whatsappState = {
    status: 'unlinked', // 'unlinked' | 'linked'
    phone: null,
  };

  /* ── Helpers ─────────────────────────────────────────────── */
  const delay = (ms = 800) => new Promise(res => setTimeout(res, ms));

  const generateId = (prefix = 'id') =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const filterProducts = ({ search = '', category = '' } = {}) => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => (
      (!query || product.name.toLowerCase().includes(query) || product.code.toLowerCase().includes(query))
      && (!category || product.category === category)
    ));
  };

  /* ── API-like Methods ────────────────────────────────────── */
  return {
    /* Categories */
    getCategories() {
      return [...CATEGORIES];
    },

    getCategoryLabel(id) {
      return CATEGORIES.find(c => c.id === id)?.label || id;
    },

    /* Products */
    async getProducts({ search = '', category = '' } = {}) {
      await delay(600);
      return filterProducts({ search, category });
    },

    async getProductById(id) {
      await delay(500);
      const p = products.find(p => p.id === id);
      return p ? { ...p } : null;
    },

    async addProduct(data) {
      await delay(700);
      // Check duplicate code
      if (products.find(p => p.code === data.code)) {
        throw new Error('DUPLICATE_CODE');
      }
      const product = { id: generateId('p'), ...data };
      products.push(product);
      return { ...product };
    },

    async updateProduct(id, data) {
      await delay(700);
      const idx = products.findIndex(p => p.id === id);
      if (idx === -1) throw new Error('NOT_FOUND');
      // Check duplicate code (exclude self)
      if (products.find(p => p.code === data.code && p.id !== id)) {
        throw new Error('DUPLICATE_CODE');
      }
      products[idx] = { ...products[idx], ...data };
      return { ...products[idx] };
    },

    async deleteProduct(id) {
      await delay(500);
      const idx = products.findIndex(p => p.id === id);
      if (idx === -1) throw new Error('NOT_FOUND');
      products.splice(idx, 1);
    },

    /* Stats for dashboard */
    async getDashboardStats() {
      await delay(800);
      const lowStockCount = products.filter(p => p.qty <= p.minQty).length;
      const outOfStockCount = products.filter(p => p.qty === 0).length;

      // Today's stats
      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const todayOps = operations.filter(op => new Date(op.time) >= startOfDay);
      let todayRevenue = 0;
      let todayProfit = 0;
      let todaySalesCount = 0;
      todayOps.forEach(op => {
        if (op.type === 'sale') {
          todayRevenue += op.price * op.qty;
          todayProfit += op.price * op.qty;
          todaySalesCount++;
        } else {
          todayRevenue -= op.price * op.qty;
          todayProfit -= op.price * op.qty;
        }
      });

      return {
        totalProducts: products.length,
        lowStockCount,
        outOfStockCount,
        todayRevenue,
        todayProfit,
        todaySalesCount,
      };
    },

    /* Operations */
    async getRecentOperations(limit = 10) {
      await delay(600);
      return [...operations]
        .sort((a, b) => new Date(b.time) - new Date(a.time))
        .slice(0, limit);
    },

    async addOperation({ productId, productName, type, qty, price }) {
      await delay(700);
      // Update product qty
      const pIdx = products.findIndex(p => p.id === productId);
      if (pIdx !== -1) {
        if (type === 'sale') {
          products[pIdx].qty = Math.max(0, products[pIdx].qty - qty);
        } else {
          products[pIdx].qty += qty;
        }
      }
      const op = {
        id: generateId('op'),
        productId,
        productName,
        type,
        qty,
        price,
        time: new Date().toISOString(),
      };
      operations.unshift(op);
      return { ...op };
    },

    /* Inventory */
    async getInventory({ search = '', category = '', lowStockOnly = false } = {}) {
      await delay(600);
      let list = filterProducts({ search, category });
      if (lowStockOnly) list = list.filter(p => p.qty <= p.minQty);
      return list.map(p => ({
        id: p.id,
        code: p.code,
        name: p.name,
        category: p.category,
        qty: p.qty,
        minQty: p.minQty,
        isLow: p.qty <= p.minQty,
      }));
    },

    /* Settings */
    async getSettings() {
      await delay(500);
      return { ...settings };
    },

    async saveSettings(data) {
      await delay(600);
      settings = { ...settings, ...data };
      return { ...settings };
    },

    /* WhatsApp */
    async getWhatsappStatus() {
      await delay(400);
      return { ...whatsappState };
    },

    async generateQR() {
      await delay(1200);
      return {
        qrData: 'https://wa.me/201002345678',
        qrImage: '/img/whatsapp-qr.svg',
        isDemo: true,
      };
    },

    async linkWhatsapp(phone) {
      await delay(1500);
      whatsappState = { status: 'linked', phone };
      return { ...whatsappState };
    },

    async unlinkWhatsapp() {
      await delay(400);
      whatsappState = { status: 'unlinked', phone: null };
    },

    /* Helpers */
    isLowStock(product) {
      return product.qty <= product.minQty;
    },

    formatPrice(num) {
      return Number(num).toLocaleString('ar-EG') + ' ج.م';
    },

    formatTime(isoString) {
      const d = new Date(isoString);
      const now = new Date();
      const diffMs = now - d;
      const diffMin = Math.floor(diffMs / 60000);
      if (diffMin < 1) return 'منذ لحظات';
      if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
      const diffH = Math.floor(diffMin / 60);
      if (diffH < 24) return `منذ ${diffH} ساعة`;
      const diffD = Math.floor(diffH / 24);
      return `منذ ${diffD} يوم`;
    },
  };
})();

export { mockApi };
