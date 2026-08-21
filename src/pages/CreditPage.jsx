import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useToast } from '../components/ToastProvider.jsx';
import { TableSkeleton } from '../components/Skeletons.jsx';

const emptyDraft = { transactionType: '', partyType: '', productId: '', quantity: '1', unitPrice: '', productSearch: '' };
const statusLabels = { unpaid: 'غير مسدد', partially_paid: 'مسدد جزئيًا', paid: 'مسدد بالكامل' };
const statusBadges = { unpaid: 'danger', partially_paid: 'warning', paid: 'success' };

function CreditForm({ type, products, onClose, onSaved }) {
  const toast = useToast();
  const [draft, setDraft] = useState({ ...emptyDraft, transactionType: type });
  const [errors, setErrors] = useState({});
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const idempotencyKey = useRef(null);
  const filteredProducts = useMemo(() => {
    const query = draft.productSearch.trim().toLowerCase();
    if (!query) return products;
    return products.filter((product) => product.name.toLowerCase().includes(query) || product.code.toLowerCase().includes(query));
  }, [draft.productSearch, products]);
  const product = products.find((item) => item.id === draft.productId);
  const quantity = Number.parseInt(draft.quantity, 10);
  const unitPrice = Number.parseFloat(draft.unitPrice);
  const total = Number.isInteger(quantity) && Number.isFinite(unitPrice) ? quantity * unitPrice : 0;
  const update = (field, value) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: '' }));
  };
  const review = (event) => {
    event.preventDefault();
    const next = {};
    if (type === 'purchase' && !['customer', 'supplier'].includes(draft.partyType)) next.partyType = 'اختر نوع الطرف';
    if (!product) next.productId = 'اختر منتجًا';
    if (!Number.isInteger(quantity) || quantity < 1) next.quantity = 'أدخل كمية صحيحة';
    if (!Number.isFinite(unitPrice) || unitPrice < 0) next.unitPrice = 'أدخل سعرًا صحيحًا';
    if (type === 'sale' && product && Number.isInteger(quantity) && quantity > product.qty) next.quantity = `المتاح ${product.qty} فقط`;
    setErrors(next);
    if (Object.keys(next).length) return;
    idempotencyKey.current = crypto.randomUUID();
    setReviewing(true);
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.addCreditTransaction({
        transactionType: type,
        partyType: type === 'purchase' ? draft.partyType : undefined,
        productId: product.id,
        quantity,
        unitPrice,
        idempotencyKey: idempotencyKey.current,
      });
      toast.success(`تم تسجيل ${type === 'sale' ? 'بيع' : 'شراء'} آجل بنجاح`);
      onSaved();
      onClose();
    } catch (error) {
      setSaving(false);
      if (error.status === 409) setErrors({ quantity: `الكمية المتاحة حاليًا ${error.details?.available ?? product.qty}` });
      else toast.error('تعذر تسجيل عملية الآجل');
      setReviewing(false);
    }
  };

  return (
    <div className="glass-card credit-create-panel">
      <div className="card-header"><h2 className="card-title"><i className={`fas ${type === 'sale' ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}`} /> {type === 'sale' ? 'بيع آجل' : 'شراء آجل'}</h2><button className="btn btn--glass btn--sm" onClick={onClose}>رجوع</button></div>
      {!reviewing ? (
        <form className="card-body" noValidate onSubmit={review}>
          {type === 'purchase' && <div className="form-group" style={{ marginBottom: 'var(--sp-5)' }}><label className="form-label" htmlFor="credit-party">الشراء من</label><select id="credit-party" className="form-select" value={draft.partyType} onChange={(event) => update('partyType', event.target.value)}><option value="">-- اختر --</option><option value="customer">عميل</option><option value="supplier">مورد</option></select><span className={`form-error${errors.partyType ? '' : ' hidden'}`}>{errors.partyType}</span></div>}
          <div className="form-group" style={{ marginBottom: 'var(--sp-4)' }}><label className="form-label" htmlFor="credit-search">بحث عن المنتج</label><input id="credit-search" className="form-input" value={draft.productSearch} onChange={(event) => update('productSearch', event.target.value)} placeholder="اكتب الاسم أو الكود" /></div>
          <div className="form-group" style={{ marginBottom: 'var(--sp-5)' }}><label className="form-label" htmlFor="credit-product">المنتج</label><select id="credit-product" className="form-select" value={draft.productId} onChange={(event) => update('productId', event.target.value)}><option value="">-- اختر المنتج --</option>{filteredProducts.map((item) => <option value={item.id} key={item.id}>[{item.code}] {item.name} — المتاح {item.qty}</option>)}</select><span className={`form-error${errors.productId ? '' : ' hidden'}`}>{errors.productId}</span></div>
          <div className="form-row"><div className="form-group"><label className="form-label" htmlFor="credit-quantity">الكمية</label><input id="credit-quantity" className="form-input" type="number" min="1" step="1" value={draft.quantity} onChange={(event) => update('quantity', event.target.value)} /><span className={`form-error${errors.quantity ? '' : ' hidden'}`}>{errors.quantity}</span></div><div className="form-group"><label className="form-label" htmlFor="credit-price">سعر الوحدة</label><input id="credit-price" className="form-input" type="number" min="0" step="0.01" value={draft.unitPrice} onChange={(event) => update('unitPrice', event.target.value)} placeholder="0" /><span className={`form-error${errors.unitPrice ? '' : ' hidden'}`}>{errors.unitPrice}</span></div></div>
          <div className="credit-live-total">الإجمالي: <strong>{api.formatPrice(total)}</strong></div>
          <button className="btn btn--primary" type="submit"><i className="fas fa-clipboard-check" /> مراجعة العملية</button>
        </form>
      ) : (
        <div className="card-body credit-review" role="region" aria-label="ملخص عملية الآجل">
          <h3>راجع العملية قبل التأكيد</h3>
          {type === 'purchase' && <div><span>نوع الطرف</span><strong>{draft.partyType === 'customer' ? 'عميل' : 'مورد'}</strong></div>}
          <div><span>المنتج</span><strong>{product.name}</strong></div><div><span>الكمية</span><strong>{quantity}</strong></div><div><span>سعر الوحدة</span><strong>{api.formatPrice(unitPrice)}</strong></div><div><span>الإجمالي</span><strong>{api.formatPrice(total)}</strong></div>
          <div className="modal__actions"><button className="btn btn--glass" disabled={saving} onClick={() => setReviewing(false)}>رجوع للتعديل</button><button className="btn btn--primary" disabled={saving} onClick={save}>{saving ? <><span className="btn-spinner" /> جاري التنفيذ...</> : 'تأكيد وتنفيذ'}</button></div>
        </div>
      )}
    </div>
  );
}

function PaymentModal({ transaction, onClose, onSaved }) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(transaction.remainingAmount));
  const [payments, setPayments] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const key = useRef(crypto.randomUUID());
  useEffect(() => { api.getCreditPayments(transaction.id).then(setPayments).catch(() => setPayments([])); }, [transaction.id]);
  const submit = async (event) => {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || value > transaction.remainingAmount) { setError(`أدخل مبلغًا من 0.01 إلى ${transaction.remainingAmount}`); return; }
    setSaving(true);
    try { await api.addCreditPayment(transaction.id, { amount: value, idempotencyKey: key.current }); toast.success('تم تسجيل السداد'); onSaved(); onClose(); }
    catch { setSaving(false); setError('تعذر تسجيل السداد'); }
  };
  const isPaid = transaction.status === 'paid';
  return <div className="modal-overlay" role="dialog" aria-modal="true"><div className="modal credit-payment-modal"><div className="modal__icon"><i className="fas fa-hand-holding-dollar" /></div><h2 className="modal__title">{isPaid ? 'سجل الدفعات' : 'تسجيل سداد'}</h2><div className="modal__desc">{transaction.productName} — المتبقي {api.formatPrice(transaction.remainingAmount)}</div>{!isPaid && <form onSubmit={submit}><div className="form-group" style={{ marginBlock: 'var(--sp-5)' }}><label className="form-label" htmlFor="credit-payment">المبلغ</label><input id="credit-payment" className="form-input" type="number" min="0.01" max={transaction.remainingAmount} step="0.01" value={amount} onChange={(event) => { setAmount(event.target.value); setError(''); }} /><span className={`form-error${error ? '' : ' hidden'}`}>{error}</span></div><div className="modal__actions"><button className="btn btn--glass" type="button" onClick={onClose}>إلغاء</button><button className="btn btn--primary" disabled={saving}>{saving ? <span className="btn-spinner" /> : 'تسجيل السداد'}</button></div></form>}{isPaid && <div className="modal__actions"><button className="btn btn--glass" type="button" onClick={onClose}>إغلاق</button></div>}{payments.length > 0 ? <div className="credit-payment-history"><h3>سجل الدفعات</h3>{payments.map((payment) => <div key={payment.id}><span>{new Date(payment.paidAt).toLocaleString('ar-EG')}</span><strong>{api.formatPrice(payment.amount)}</strong></div>)}</div> : <div className="credit-payment-history"><h3>لا توجد دفعات مسجلة</h3></div>}</div></div>;
}

export default function CreditPage() {
  const [createType, setCreateType] = useState('');
  const [products, setProducts] = useState([]);
  const [filters, setFilters] = useState({ status: '', type: '', search: '' });
  const [state, setState] = useState({ status: 'loading', transactions: [], summary: { receivable: 0, payable: 0 } });
  const [paymentTransaction, setPaymentTransaction] = useState(null);
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading' }));
    try { const [transactions, summary, productItems] = await Promise.all([api.getCreditTransactions(filters), api.getCreditSummary(), api.getProducts()]); setProducts(productItems); setState({ status: 'ready', transactions, summary }); }
    catch { setState((current) => ({ ...current, status: 'error' })); }
  }, [filters, reload]);
  useEffect(() => { load(); }, [load]);
  const refresh = () => setReload((value) => value + 1);
  return <div className="page-enter credit-page"><div className="page-header"><div><h1 className="page-title"><i className="fas fa-book-open" /> الآجل</h1><div className="page-subtitle">إدارة البيع والشراء الآجل وسجلات السداد</div></div></div>
    <div className="credit-summary-grid"><div className="glass-card credit-summary-card credit-summary-card--in"><span>لينا</span><strong>{api.formatPrice(state.summary.receivable)}</strong><small>متبقي بيع الآجل</small></div><div className="glass-card credit-summary-card credit-summary-card--out"><span>علينا</span><strong>{api.formatPrice(state.summary.payable)}</strong><small>متبقي شراء الآجل</small></div></div>
    {!createType && <div className="credit-actions"><button className="glass-card credit-action" onClick={() => setCreateType('sale')}><i className="fas fa-arrow-trend-up" /><strong>بيع آجل</strong><span>خصم الكمية من المخزون</span></button><button className="glass-card credit-action" onClick={() => setCreateType('purchase')}><i className="fas fa-arrow-trend-down" /><strong>شراء آجل</strong><span>إضافة الكمية إلى المخزون</span></button></div>}
    {createType && <CreditForm type={createType} products={products} onClose={() => setCreateType('')} onSaved={refresh} />}
    <div className="filters-bar" style={{ marginTop: 'var(--sp-6)' }}><input className="form-input filters-search" placeholder="بحث بالمنتج أو رقم العملية" value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} /><select className="form-select filters-select" value={filters.type} onChange={(event) => setFilters((current) => ({ ...current, type: event.target.value }))}><option value="">كل الأنواع</option><option value="sale">بيع آجل</option><option value="purchase">شراء آجل</option></select><select className="form-select filters-select" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">كل الحالات</option><option value="unpaid">غير مسدد</option><option value="partially_paid">مسدد جزئيًا</option><option value="paid">مسدد بالكامل</option></select></div>
    {state.status === 'loading' && <div className="glass-card"><TableSkeleton rows={6} columns={6} /></div>}
    {state.status === 'error' && <div className="alert alert--danger">تعذر تحميل بيانات الآجل. <button className="btn btn--glass btn--sm" onClick={load}>إعادة المحاولة</button></div>}
    {state.status === 'ready' && <div className="glass-card"><div className="table-container table-container--flush"><table className="table"><thead><tr><th>النوع</th><th>المنتج / الطرف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th><th>التاريخ</th><th>إجراء</th></tr></thead><tbody>{state.transactions.map((item) => <tr key={item.id}><td><span className={`badge badge--${item.transactionType === 'sale' ? 'success' : 'warning'}`}>{item.transactionType === 'sale' ? 'بيع' : 'شراء'}</span></td><td><strong>{item.productName}</strong>{item.partyType && <small className="credit-party">من {item.partyType === 'customer' ? 'عميل' : 'مورد'}</small>}</td><td>{item.quantity}</td><td>{api.formatPrice(item.unitPrice)}</td><td>{api.formatPrice(item.totalAmount)}</td><td>{api.formatPrice(item.paidAmount)}</td><td className="table-accent-cell">{api.formatPrice(item.remainingAmount)}</td><td><span className={`badge badge--${statusBadges[item.status]}`}>{statusLabels[item.status]}</span></td><td>{new Date(item.createdAt).toLocaleDateString('ar-EG')}</td><td>{item.status !== 'paid' ? <button className="btn btn--primary btn--sm" onClick={() => setPaymentTransaction(item)}>سداد</button> : <button className="btn btn--glass btn--sm" onClick={() => setPaymentTransaction(item)}>الدفعات</button>}</td></tr>)}{!state.transactions.length && <tr><td colSpan="10" className="table-empty">لا توجد عمليات آجل مطابقة</td></tr>}</tbody></table></div></div>}
    {paymentTransaction && <PaymentModal transaction={paymentTransaction} onClose={() => setPaymentTransaction(null)} onSaved={refresh} />}
  </div>;
}
