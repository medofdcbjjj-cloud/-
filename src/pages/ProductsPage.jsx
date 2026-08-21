import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useModal } from '../components/ModalProvider.jsx';

const productsSession = { search: '', category: '', lowStockOnly: false };

function categoryIcon(category) {
  const map = {
    'cat-mobiles': 'fa-mobile-screen',
    'cat-chargers': 'fa-plug',
    'cat-cables': 'fa-usb',
    'cat-cases': 'fa-shield-halved',
    'cat-protectors': 'fa-layer-group',
    'cat-earphones': 'fa-headphones',
  };
  return map[category] || 'fa-box';
}

function GridSkeleton() {
  return <div className="products-grid">{[1, 2, 3, 4, 5, 6, 7, 8].map((item) => <div className="skeleton skeleton--card" key={item} />)}</div>;
}

function ProductDrawer({ productId, navigate, onClose, onArchived }) {
  const [state, setState] = useState({ loading: true, product: null });
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);
  const modal = useModal();
  useEffect(() => {
    let active = true;
    let detailTimer = null;
    setState({ loading: true, product: null });
    api.getProductById(productId).then((product) => {
      detailTimer = window.setTimeout(() => {
        if (active) setState({ loading: false, product });
      }, 200);
    }).catch(() => {
      if (active) onClose();
    });
    return () => {
      active = false;
      window.clearTimeout(detailTimer);
    };
  }, [onClose, productId]);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const close = () => {
    setClosing(true);
    closeTimer.current = window.setTimeout(onClose, 250);
  };
  const overlayStyle = closing ? { animation: 'fade-in 0.25s reverse forwards' } : undefined;
  const drawerStyle = closing ? { animation: 'slide-in-right-rtl 0.25s reverse forwards' } : undefined;
  const product = state.product;
  const isLow = product && product.qty <= product.minQty;
  const isOut = product?.qty === 0;
  const categoryName = product?.categoryLabel || product?.category || '';

  return (
    <div className="drawer-overlay" onMouseDown={close} style={overlayStyle}>
      <div className="drawer" onMouseDown={(event) => event.stopPropagation()} style={drawerStyle}>
        <div className="drawer__header">
          {state.loading ? <div className="skeleton skeleton--title" style={{ width: 150 }} /> : <h2 className="drawer__title">تفاصيل المنتج</h2>}
          <button className="drawer__close" aria-label="إغلاق تفاصيل المنتج" onClick={close}><i className="fas fa-times" /></button>
        </div>
        <div className="drawer__body">
          {state.loading && (
            <>
              <div className="skeleton skeleton--card" style={{ height: 200, marginBottom: 20 }} />
              <div className="skeleton skeleton--row" style={{ marginBottom: 10 }} />
              <div className="skeleton skeleton--row" style={{ marginBottom: 10 }} />
            </>
          )}
          {!state.loading && product && (
            <>
              <div className="product-detail-hero">
                <i className={`fas ${categoryIcon(product.category)} product-detail-hero__icon`} />
                <h3 className="product-detail-hero__title">{product.name}</h3>
                <div className="product-detail-hero__code">{product.code}</div>
              </div>
              <div className="kpi-card" style={{ padding: 'var(--sp-4)', background: 'var(--bg-glass)', marginBottom: 'var(--sp-6)' }}>
                <div className="kpi-card__label" style={{ marginBottom: 4 }}>سعر البيع</div>
                <div className="kpi-card__value" style={{ color: 'var(--primary-hover)', fontSize: 'var(--fs-xl)' }}>{api.formatPrice(product.sellPrice)}</div>
              </div>
              <div className="product-detail-list">
                <div className="product-detail-row"><span className="product-detail-row__label">التصنيف</span><span className="badge badge--neutral">{categoryName}</span></div>
                <div className="product-detail-row"><span className="product-detail-row__label">المخزون الحالي</span><span style={{ fontWeight: 'var(--fw-bold)', color: isOut ? 'var(--danger)' : isLow ? 'var(--warning)' : 'var(--success)' }}>{product.qty} وحدة</span></div>
                <div className="product-detail-row"><span className="product-detail-row__label">الحد الأدنى</span><span style={{ fontWeight: 'var(--fw-semi)' }}>{product.minQty} وحدة</span></div>
                <div className="product-detail-row"><span className="product-detail-row__label">باركود / SKU</span><span className="product-code">{product.code}</span></div>
              </div>
            </>
          )}
        </div>
        {!state.loading && product && (
          <div className="drawer__footer">
            <button className="btn btn--primary" style={{ flex: 1 }} onClick={() => navigate(`/products/${product.id}/edit`)}><i className="fas fa-pen" /> تعديل المنتج</button>
            <button
              className="btn btn--danger btn--icon"
              title="أرشفة المنتج"
              onClick={() => modal.show({
                title: 'أرشفة المنتج',
                desc: `سيتم نقل "${product.name}" إلى المنتجات المؤرشفة لمدة 30 يومًا. بعدها يُحذف نهائيًا إن لم يكن مرتبطًا بسجلات تاريخية.`,
                confirmText: 'أرشفة',
                dangerous: true,
                icon: <i className="fas fa-box-archive" />,
                onConfirm: async () => {
                  try {
                    await api.deleteProduct(product.id);
                    onClose();
                    onArchived?.();
                  } catch (error) {
                    // keep drawer open on failure
                  }
                },
              })}
            >
              <i className="fas fa-box-archive" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ProductsPage({
  inventory = false,
  navigate,
  initialProductId,
  forceLowStock = false,
  onInitialProductHandled,
  onForceLowStockHandled,
}) {
  const [searchInput, setSearchInput] = useState(productsSession.search);
  const [search, setSearch] = useState(productsSession.search);
  const [category, setCategory] = useState(productsSession.category);
  const [lowStockOnly, setLowStockOnly] = useState(() => forceLowStock || productsSession.lowStockOnly);
  const [state, setState] = useState({ status: 'loading', products: [] });
  const [selectedProductId, setSelectedProductId] = useState(initialProductId || null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const initialHandledId = useRef(null);
  const [categories, setCategories] = useState([]);
  const closeDrawer = useCallback(() => setSelectedProductId(null), []);
  const reloadProducts = useCallback(() => setReloadKey((key) => key + 1), []);

  const runExport = async (overrides = {}) => {
    setExporting(true);
    setExportError('');
    try {
      const { blob, filename } = await api.exportProducts({
        search: overrides.search !== undefined ? overrides.search : search,
        category: overrides.category !== undefined ? overrides.category : category,
        lowStockOnly: overrides.lowStockOnly !== undefined ? overrides.lowStockOnly : lowStockOnly,
        quantityBelow: overrides.quantityBelow,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setExportError('تعذّر إنشاء ملف التصدير — يرجى المحاولة مرة أخرى');
    } finally {
      setExporting(false);
      setExportOpen(false);
    }
  };

  useEffect(() => {
    let active = true;
    api.getCategories().then((items) => {
      if (active) setCategories(items);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      productsSession.search = searchInput;
      setSearch(searchInput);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (forceLowStock) {
      productsSession.lowStockOnly = true;
      setLowStockOnly(true);
      onForceLowStockHandled?.();
    }
  }, [forceLowStock, onForceLowStockHandled]);

  useEffect(() => {
    if (initialProductId && initialHandledId.current !== initialProductId) {
      setSelectedProductId(initialProductId);
      initialHandledId.current = initialProductId;
      onInitialProductHandled?.();
    }
  }, [initialProductId, onInitialProductHandled]);

  useEffect(() => {
    let active = true;
    setState((current) => ({ ...current, status: 'loading' }));
    api.getProducts({ search, category }).then((products) => {
      if (!active) return;
      const filtered = inventory && lowStockOnly
        ? products.filter((product) => product.qty <= product.minQty)
        : products;
      setState({ status: 'ready', products: filtered });
    }).catch(() => {
      if (active) setState({ status: 'error', products: [] });
    });
    return () => { active = false; };
  }, [category, inventory, lowStockOnly, search, reloadKey]);

  const cards = useMemo(() => state.products.map((product) => {
    const isLow = product.qty <= product.minQty;
    const isOut = product.qty === 0;
    const hue1 = (product.id.charCodeAt(0) * 10) % 360;
    const hue2 = (hue1 + 40) % 360;
    const stockPercent = Math.min(100, Math.max(0, (product.qty / (product.minQty * 4)) * 100));
    const stockColor = isOut ? 'var(--danger)' : isLow ? 'var(--warning)' : 'var(--success)';
    return { product, isLow, isOut, gradient: `linear-gradient(135deg, hsl(${hue1}, 60%, 20%), hsl(${hue2}, 60%, 15%))`, stockPercent, stockColor };
  }), [state.products]);

  return (
    <div className="page-enter products-page">
      <div className="page-header">
        <div><h1 className="page-title">المنتجات والمخزون</h1><div className="page-subtitle">إدارة المنتجات، الأسعار، ومستويات المخزون</div></div>
        {!inventory && <button className="btn btn--primary" onClick={() => navigate('/products/new')}><i className="fas fa-plus" /> إضافة منتج جديد</button>}
        {!inventory && <button className="btn btn--glass" onClick={() => setImportOpen(true)} style={{ marginLeft: 'var(--sp-2)' }}><i className="fas fa-file-import" /> استيراد من Excel</button>}
        <div style={{ position: 'relative', marginLeft: 'var(--sp-2)' }}>
          <button className="btn btn--glass" onClick={() => setExportOpen((isOpen) => !isOpen)} disabled={exporting} aria-haspopup="true" aria-expanded={exportOpen}>
            <i className="fas fa-file-export" /> {exporting ? 'جارٍ التصدير...' : 'تصدير Excel'}
          </button>
          {exportOpen && (
            <div className="export-menu">
              <div className="export-menu__title">نطاق التصدير</div>
              <button className="export-menu__item" onClick={() => runExport({ quantityBelow: undefined, search: '' })}><i className="fas fa-boxes" /> كل المنتجات</button>
              {(search || category || (inventory && lowStockOnly)) && (
                <button className="export-menu__item" onClick={() => runExport({ quantityBelow: undefined })}><i className="fas fa-filter" /> النتائج الحالية ({state.status === 'ready' ? state.products.length : '...'})</button>
              )}
              {category && <button className="export-menu__item" onClick={() => runExport({ search: '', category })}><i className="fas fa-tag" /> تصنيف محدد</button>}
              <button className="export-menu__item" onClick={() => runExport({ search: '', category: '', lowStockOnly: true })}><i className="fas fa-exclamation-triangle" style={{ color: 'var(--warning)' }} /> المنتجات الناقصة</button>
              <button className="export-menu__item" onClick={() => runExport({ search: '', category: '', quantityBelow: 5 })}><i className="fas fa-arrow-down" /> الكمية أقل من 5</button>
              {exportError && <div className="export-menu__error">{exportError}</div>}
            </div>
          )}
        </div>
        {!inventory && <button className="btn btn--glass" onClick={() => navigate('/products/archive')} style={{ marginLeft: 'var(--sp-2)' }}><i className="fas fa-box-archive" /> المنتجات المؤرشفة</button>}
      </div>
      <div className="combined-tabs">
        <button className={`combined-tab${!inventory ? ' active' : ''}`} onClick={() => navigate('/products')}><i className="fas fa-box-open" style={{ marginLeft: 8 }} />المنتجات</button>
        <button className={`combined-tab${inventory ? ' active' : ''}`} onClick={() => navigate('/inventory')}><i className="fas fa-layer-group" style={{ marginLeft: 8 }} />المخزون</button>
      </div>
      <div className="toolbar">
        <div className="toolbar__search"><i className="fas fa-search toolbar__search-icon" /><input className="form-input" placeholder="ابحث عن منتج بالاسم أو الباركود..." value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /></div>
        <select
          className="form-select"
          style={{ width: 200 }}
          value={category}
          onChange={(event) => {
            productsSession.category = event.target.value;
            setCategory(event.target.value);
          }}
        >
          <option value="">كل التصنيفات</option>
          {categories.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select>
        {inventory && (
          <button
            className={`toggle-btn${lowStockOnly ? ' active' : ''}`}
            onClick={() => {
              productsSession.lowStockOnly = !lowStockOnly;
              setLowStockOnly((value) => !value);
            }}
          >
            <span className="toggle-check">{lowStockOnly ? '✓' : ''}</span>
            <i className="fas fa-exclamation-triangle" style={{ marginLeft: 4, color: 'var(--warning)' }} />
            منتجات منخفضة المخزون
          </button>
        )}
        <div className="toolbar__spacer" />
        <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>{state.status === 'ready' ? `${state.products.length} منتج` : ''}</div>
      </div>
      <div style={{ position: 'relative', minHeight: 400 }}>
        {state.status === 'loading' && <GridSkeleton />}
        {state.status === 'error' && <div className="alert alert--danger" style={{ justifyContent: 'center' }}><i className="fas fa-exclamation-circle alert__icon" />فشل في تحميل المنتجات</div>}
        {state.status === 'ready' && cards.length === 0 && <div className="page-loading"><i className="fas fa-box-open" style={{ fontSize: 48, color: 'var(--text-dim)', marginBottom: 'var(--sp-4)' }} /><div style={{ color: 'var(--text-secondary)' }}>لا توجد منتجات مطابقة للبحث</div></div>}
        {state.status === 'ready' && cards.length > 0 && (
          <div className="products-grid">
            {cards.map(({ product, isLow, isOut, gradient, stockPercent, stockColor }) => (
              <div
                className="product-card"
                role="button"
                tabIndex={0}
                onClick={() => setSelectedProductId(product.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedProductId(product.id);
                  }
                }}
                key={product.id}
              >
                <div className="product-card__actions">
                  <button className="btn btn--icon btn--glass" aria-label={`تعديل ${product.name}`} onClick={(event) => { event.stopPropagation(); navigate(`/products/${product.id}/edit`); }}><i className="fas fa-pen" /></button>
                </div>
                <div className="product-card__img" style={{ background: gradient }}><i className={`fas ${categoryIcon(product.category)}`} style={{ opacity: 0.6, color: 'white' }} /></div>
                <div className="product-card__body">
                  <div className="product-card__name" title={product.name}>{product.name}</div>
                  <div className="product-card__sku"><i className="fas fa-barcode" style={{ marginLeft: 4, opacity: 0.5 }} />{product.code}</div>
                  <div className="product-card__footer">
                    <div className="product-card__price">{api.formatPrice(product.sellPrice)}</div>
                    {!inventory && <div className={`badge badge--${isOut ? 'danger' : isLow ? 'warning' : 'success'} badge--compact`}>{isOut ? 'نفد المخزون' : isLow ? 'قارب على النفاد' : 'متوفر'}</div>}
                  </div>
                  {inventory && (
                    <div className="product-stock">
                      <div className="product-stock__header"><span className="text-muted">المخزون</span><span style={{ fontWeight: 'var(--fw-bold)', color: stockColor }}>{product.qty} وحدة</span></div>
                      <div className="stock-bar-wrap product-stock__track"><div className="stock-bar" style={{ width: `${stockPercent}%`, background: stockColor }} /></div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {selectedProductId && <ProductDrawer productId={selectedProductId} navigate={navigate} onClose={closeDrawer} onArchived={reloadProducts} />}
      {importOpen && (
        <Suspense fallback={null}>
          <ImportDrawerLazy onClose={() => setImportOpen(false)} onImported={() => setReloadKey((key) => key + 1)} />
        </Suspense>
      )}
    </div>
  );
}

const ImportDrawerLazy = lazy(() => import('./ProductImportDrawer.jsx'));
