import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useToast } from '../components/ToastProvider.jsx';

const operationsSession = { type: '', search: '' };

function RowsSkeleton({ count = 5 }) {
  return <div className="glass-card"><div className="card-body">{Array.from({ length: count }, (_, index) => <div className="skeleton skeleton--row" style={{ marginBottom: 'var(--sp-2)' }} key={index} />)}</div></div>;
}

function OperationModal({ onClose, onSaved }) {
  const toast = useToast();
  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [form, setForm] = useState({ type: 'sale', productId: '', qty: '1', price: '' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.getProducts().then((items) => {
      if (active) {
        setProducts(items);
        setLoadingProducts(false);
      }
    }).catch(() => {
      if (active) setLoadingProducts(false);
    });
    return () => { active = false; };
  }, []);

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: '' }));
  };
  const selectProduct = (productId) => {
    const product = products.find((item) => item.id === productId);
    setForm((current) => ({ ...current, productId, price: product ? String(product.sellPrice) : current.price }));
    setErrors((current) => ({ ...current, productId: '' }));
  };
  const submit = async (event) => {
    event.preventDefault();
    const qty = Number.parseInt(form.qty, 10);
    const price = Number.parseFloat(form.price);
    const nextErrors = {};
    if (!form.productId) nextErrors.productId = 'يجب اختيار منتج';
    if (Number.isNaN(qty) || qty < 1) nextErrors.qty = 'كمية غير صالحة';
    if (Number.isNaN(price) || price < 0) nextErrors.price = 'سعر غير صالح';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    const product = products.find((item) => item.id === form.productId);
    setSaving(true);
    try {
      await api.addOperation({ productId: product.id, productName: product.name, type: form.type, qty, price });
      toast.success('تم التسجيل بنجاح');
      onSaved();
      onClose();
    } catch {
      setSaving(false);
      window.alert('حدث خطأ');
    }
  };

  if (loadingProducts) return null;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modal__icon"><i className="fas fa-cash-register" style={{ color: 'var(--primary-hover)' }} /></div>
        <h2 className="modal__title">تسجيل عملية يدوية</h2>
        <div className="modal__desc">ستؤثر هذه العملية فوراً على المخزون والمبيعات.</div>
        <form noValidate style={{ marginTop: 'var(--sp-6)' }} onSubmit={submit}>
          <div className="form-group" style={{ marginBottom: 'var(--sp-4)' }}>
            <label className="form-label" htmlFor="op-type-select">نوع العملية <span className="required-star">*</span></label>
            <select id="op-type-select" className="form-select" value={form.type} disabled={saving} onChange={(event) => update('type', event.target.value)}><option value="sale">بيع 🟢</option><option value="return">مرتجع 🟠</option></select>
          </div>
          <div className="form-group" style={{ marginBottom: 'var(--sp-4)' }}>
            <label className="form-label" htmlFor="op-product-select">المنتج <span className="required-star">*</span></label>
            <select id="op-product-select" className="form-select" value={form.productId} onChange={(event) => selectProduct(event.target.value)} style={errors.productId ? { borderColor: 'var(--danger)' } : undefined}>
              <option value="">-- اختر المنتج --</option>
              {products.map((product) => <option value={product.id} key={product.id}>[{product.code}] {product.name} — {api.formatPrice(product.sellPrice)}</option>)}
            </select>
            <span className={`form-error${errors.productId ? '' : ' hidden'}`}>{errors.productId}</span>
          </div>
          <div className="form-row" style={{ marginBottom: 'var(--sp-6)' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="op-qty">الكمية <span className="required-star">*</span></label>
              <input type="number" id="op-qty" className="form-input" min="1" step="1" value={form.qty} onChange={(event) => update('qty', event.target.value)} style={errors.qty ? { borderColor: 'var(--danger)' } : undefined} />
              <span className={`form-error${errors.qty ? '' : ' hidden'}`}>{errors.qty}</span>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="op-price">سعر الوحدة (ج.م) <span className="required-star">*</span></label>
              <input type="number" id="op-price" className="form-input" placeholder="0" min="0" step="0.01" value={form.price} onChange={(event) => update('price', event.target.value)} style={errors.price ? { borderColor: 'var(--danger)' } : undefined} />
              <span className={`form-error${errors.price ? '' : ' hidden'}`}>{errors.price}</span>
            </div>
          </div>
          <div className="modal__actions">
            <button type="button" className="btn btn--glass" style={{ flex: 1 }} onClick={onClose}>إلغاء</button>
            <button type="submit" className="btn btn--primary" style={{ flex: 2 }} disabled={saving}>{saving ? <span className="btn-spinner" /> : 'تسجيل العملية'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function OperationsTable({ operations }) {
  const totals = useMemo(() => {
    return operations.reduce((result, item) => {
      result[item.type === 'sale' ? 'sales' : 'returns'] += item.price * item.qty;
      return result;
    }, { sales: 0, returns: 0 });
  }, [operations]);
  if (!operations.length) {
    return <div className="glass-card"><div className="card-body table-empty"><div className="table-empty__icon"><i className="fas fa-clipboard-list" style={{ opacity: 0.5 }} /></div><div className="table-empty__title">لا توجد عمليات مطابقة</div><div className="table-empty__desc">جرّب تغيير كلمة البحث أو الفلتر</div></div></div>;
  }
  return (
    <>
      <div className="operations-summary">
        <div className="glass-card operation-total-card"><div><div className="operation-total-card__label">إجمالي المبيعات</div><div className="operation-total-card__value text-success">{api.formatPrice(totals.sales)}</div></div><div className="operation-total-card__icon operation-total-card__icon--success"><i className="fas fa-arrow-up" /></div></div>
        <div className="glass-card operation-total-card"><div><div className="operation-total-card__label">إجمالي المرتجعات</div><div className="operation-total-card__value text-warning">{api.formatPrice(totals.returns)}</div></div><div className="operation-total-card__icon operation-total-card__icon--warning"><i className="fas fa-arrow-down" /></div></div>
        <div className="glass-card operation-total-card operation-total-card--net"><div><div className="operation-total-card__label operation-total-card__label--net">الصافي</div><div className="operation-total-card__value operation-total-card__value--net">{api.formatPrice(totals.sales - totals.returns)}</div></div><div className="operation-total-card__icon operation-total-card__icon--net"><i className="fas fa-wallet" /></div></div>
      </div>
      <div className="glass-card">
        <div className="table-container table-container--flush">
          <table className="table">
            <thead><tr><th>المنتج</th><th>النوع</th><th className="col-num">الكمية</th><th className="col-num">سعر الوحدة</th><th className="col-num">الإجمالي</th><th>الوقت</th></tr></thead>
            <tbody>{operations.map((operation) => <tr key={operation.id}>
              <td style={{ fontWeight: 'var(--fw-semi)', color: 'var(--text-primary)' }}>{operation.productName}</td>
              <td><span className={`badge badge--${operation.type === 'sale' ? 'success' : 'warning'}`}><i className={`fas fa-arrow-${operation.type === 'sale' ? 'up' : 'down'}`} style={{ marginLeft: 4 }} />{operation.type === 'sale' ? 'بيع' : 'مرتجع'}</span></td>
              <td className="num-cell">{operation.qty}</td><td className="num-cell" style={{ color: 'var(--text-secondary)' }}>{api.formatPrice(operation.price)}</td>
              <td className="num-cell" style={{ fontWeight: 'var(--fw-black)', color: operation.type === 'sale' ? 'var(--success)' : 'var(--warning)' }}>{operation.type === 'sale' ? '+' : '-'}{api.formatPrice(operation.price * operation.qty)}</td>
              <td className="table-meta-cell"><i className="far fa-clock table-meta-cell__icon" />{api.formatTime(operation.time)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="card-body card-body--flush-top"><div className="table-count">عرض {operations.length} عملية</div></div>
      </div>
    </>
  );
}

export default function OperationsPage() {
  const [searchInput, setSearchInput] = useState(operationsSession.search);
  const [search, setSearch] = useState(operationsSession.search);
  const [type, setType] = useState(operationsSession.type);
  const [state, setState] = useState({ status: 'loading', operations: [] });
  const [modalOpen, setModalOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestId = useRef(0);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      operationsSession.search = searchInput;
      setSearch(searchInput);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setState((current) => ({ ...current, status: 'loading' }));
    try {
      let operations = await api.getRecentOperations(100);
      if (type) operations = operations.filter((item) => item.type === type);
      if (search.trim()) {
        const query = search.trim().toLowerCase();
        operations = operations.filter((item) => item.productName.toLowerCase().includes(query));
      }
      if (requestId.current === currentRequest) setState({ status: 'ready', operations });
    } catch {
      if (requestId.current === currentRequest) setState({ status: 'error', operations: [] });
    }
  }, [reloadKey, search, type]);
  useEffect(() => {
    load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  return (
    <div className="page-enter operations-page">
      <div className="page-header"><div><h1 className="page-title">العمليات</h1><div className="page-subtitle">إدارة ومراجعة سجل المبيعات والمرتجعات</div></div><button className="btn btn--primary" onClick={() => setModalOpen(true)}><i className="fas fa-plus" /> تسجيل عملية</button></div>
      <div className="toolbar">
        <div className="toolbar__search"><i className="fas fa-search toolbar__search-icon" /><input className="form-input" placeholder="ابحث باسم المنتج..." value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /></div>
        <select className="form-select" style={{ width: 'auto', minWidth: 180 }} value={type} onChange={(event) => { operationsSession.type = event.target.value; setType(event.target.value); }}><option value="">كل العمليات</option><option value="sale">بيع فقط 🟢</option><option value="return">مرتجع فقط 🟠</option></select>
        <div className="toolbar__spacer" />
      </div>
      <div style={{ minHeight: 300 }}>
        {state.status === 'loading' && <RowsSkeleton count={5} />}
        {state.status === 'ready' && <OperationsTable operations={state.operations} />}
        {state.status === 'error' && <div className="glass-card"><div className="card-body table-empty"><div className="table-empty__icon" style={{ color: 'var(--danger)' }}><i className="fas fa-exclamation-triangle" /></div><div className="table-empty__title">تعذّر تحميل العمليات</div><button className="btn btn--primary" style={{ marginTop: 'var(--sp-4)' }} onClick={load}><i className="fas fa-rotate-right" /> إعادة المحاولة</button></div></div>}
      </div>
      {modalOpen && <OperationModal onClose={() => setModalOpen(false)} onSaved={() => setReloadKey((key) => key + 1)} />}
    </div>
  );
}
