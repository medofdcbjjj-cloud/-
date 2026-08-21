import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '../components/ToastProvider.jsx';
import { api } from '../services/api.js';
import { CardGridSkeleton, FormSkeleton, TableSkeleton } from '../components/Skeletons.jsx';

const emptySupplierForm = { name: '', enabled: true };
const emptyPaymentForm = { supplierId: '', amount: '', note: '' };

export default function SuppliersPage() {
  const toast = useToast();
  const [state, setState] = useState({ status: 'loading', suppliers: [], payments: [] });
  const [supplierForm, setSupplierForm] = useState(emptySupplierForm);
  const [editingId, setEditingId] = useState(null);
  const [paymentForm, setPaymentForm] = useState(emptyPaymentForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading' }));
    try {
      const [suppliers, payments] = await Promise.all([
        api.getSuppliers(),
        api.getSupplierPayments({ limit: 200 }),
      ]);
      setState({ status: 'ready', suppliers, payments });
      setPaymentForm((current) => ({
        ...current,
        supplierId: suppliers.some((supplier) => supplier.id === current.supplierId && supplier.enabled)
          ? current.supplierId
          : suppliers.find((supplier) => supplier.enabled)?.id || '',
      }));
    } catch {
      setState({ status: 'error', suppliers: [], payments: [] });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const totalPaid = useMemo(() => state.payments.reduce((sum, payment) => sum + Number(payment.amount), 0), [state.payments]);
  const activeSuppliers = state.suppliers.filter((supplier) => supplier.enabled);

  const submitSupplier = async (event) => {
    event.preventDefault();
    if (!supplierForm.name.trim() || saving) return;
    setSaving(true);
    try {
      if (editingId) await api.updateSupplier(editingId, supplierForm);
      else await api.addSupplier(supplierForm);
      toast.success(editingId ? 'تم تعديل المورد' : 'تمت إضافة المورد');
      setSupplierForm(emptySupplierForm);
      setEditingId(null);
      await load();
    } catch (error) {
      toast.error(error.status === 409 ? 'اسم المورد مستخدم بالفعل' : 'تعذر حفظ المورد');
    } finally {
      setSaving(false);
    }
  };

  const editSupplier = (supplier) => {
    setEditingId(supplier.id);
    setSupplierForm({ name: supplier.name, enabled: Boolean(supplier.enabled) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submitPayment = async (event) => {
    event.preventDefault();
    if (!paymentForm.supplierId || Number(paymentForm.amount) <= 0 || saving) return;
    setSaving(true);
    try {
      await api.addSupplierPayment(paymentForm.supplierId, { amount: Number(paymentForm.amount), note: paymentForm.note });
      toast.success('تم تسجيل مبلغ المورد وخصمه من الإجمالي');
      setPaymentForm((current) => ({ ...emptyPaymentForm, supplierId: current.supplierId }));
      await load();
    } catch {
      toast.error('تعذر تسجيل مبلغ المورد');
    } finally {
      setSaving(false);
    }
  };

  if (state.status === 'loading' && !state.suppliers.length) return (
    <div className="page-enter suppliers-page">
      <div className="page-header"><div><div className="skeleton skeleton--title" style={{ width: 220 }} /><div className="skeleton skeleton--text" style={{ width: 340, marginTop: 'var(--sp-3)' }} /></div></div>
      <CardGridSkeleton count={2} />
      <div className="suppliers-form-grid">
        <div className="glass-card card-body"><FormSkeleton fields={2} /></div>
        <div className="glass-card card-body"><FormSkeleton fields={3} /></div>
      </div>
      <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}><TableSkeleton rows={5} columns={4} /></div>
    </div>
  );
  if (state.status === 'error') return <div className="page-loading"><div className="alert alert--danger">تعذر تحميل الموردين والمصروفات.</div><button className="btn btn--primary" onClick={load}>إعادة المحاولة</button></div>;

  return (
    <div className="page-enter suppliers-page">
      <div className="page-header"><div><h1 className="page-title">الموردون والمصروفات</h1><div className="page-subtitle">إدارة الموردين وتسجيل المبالغ المدفوعة وخصمها من الإجمالي</div></div></div>

      <div className="summary-grid suppliers-summary">
        <div className="kpi-card"><div className="kpi-card__icon" style={{ background: 'var(--primary-dim)', color: 'var(--primary-hover)' }}><i className="fas fa-truck-field" /></div><div className="kpi-card__label">الموردون النشطون</div><div className="kpi-card__value">{activeSuppliers.length}</div></div>
        <div className="kpi-card"><div className="kpi-card__icon" style={{ background: 'var(--danger-dim)', color: 'var(--danger)' }}><i className="fas fa-money-bill-transfer" /></div><div className="kpi-card__label">إجمالي مبالغ الموردين</div><div className="kpi-card__value">{api.formatPrice(totalPaid)}</div><div className="kpi-card__trend kpi-card__trend--down">{state.payments.length} دفعة مسجلة</div></div>
      </div>

      <div className="suppliers-form-grid">
        <form className="glass-card" onSubmit={submitSupplier}>
          <div className="card-header"><h2 className="card-title"><i className={`fas ${editingId ? 'fa-pen' : 'fa-plus'}`} /> {editingId ? 'تعديل المورد' : 'إضافة مورد'}</h2></div>
          <div className="card-body">
            <label className="form-label" htmlFor="supplier-name">اسم المورد</label>
            <input id="supplier-name" className="form-input" value={supplierForm.name} maxLength="80" required onChange={(event) => setSupplierForm((current) => ({ ...current, name: event.target.value }))} />
            <label className="login-checkbox-wrap" style={{ marginTop: 'var(--sp-4)' }}><input type="checkbox" checked={supplierForm.enabled} onChange={(event) => setSupplierForm((current) => ({ ...current, enabled: event.target.checked }))} /> المورد نشط ويظهر في البوت</label>
          </div>
          <div className="card-footer suppliers-form-actions"><button className="btn btn--primary" disabled={saving}>{editingId ? 'حفظ التعديل' : 'إضافة المورد'}</button>{editingId && <button type="button" className="btn btn--glass" onClick={() => { setEditingId(null); setSupplierForm(emptySupplierForm); }}>إلغاء</button>}</div>
        </form>

        <form className="glass-card" onSubmit={submitPayment}>
          <div className="card-header"><h2 className="card-title"><i className="fas fa-money-bill-wave" /> تسجيل مبلغ مورد</h2></div>
          <div className="card-body suppliers-payment-fields">
            <div><label className="form-label" htmlFor="payment-supplier">المورد</label><select id="payment-supplier" className="form-select" required value={paymentForm.supplierId} onChange={(event) => setPaymentForm((current) => ({ ...current, supplierId: event.target.value }))}>{activeSuppliers.map((supplier) => <option value={supplier.id} key={supplier.id}>{supplier.name}</option>)}</select></div>
            <div><label className="form-label" htmlFor="payment-amount">المبلغ</label><input id="payment-amount" className="form-input" type="number" min="0.01" step="0.01" required value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} /></div>
            <div className="grid-span-full"><label className="form-label" htmlFor="payment-note">ملاحظة اختيارية</label><input id="payment-note" className="form-input" maxLength="300" value={paymentForm.note} onChange={(event) => setPaymentForm((current) => ({ ...current, note: event.target.value }))} /></div>
          </div>
          <div className="card-footer"><button className="btn btn--danger" disabled={saving || !activeSuppliers.length}><i className="fas fa-minus" /> تسجيل وخصم المبلغ</button></div>
        </form>
      </div>

      <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}>
        <div className="card-header"><h2 className="card-title">قائمة الموردين</h2></div>
        <div className="table-container table-container--card-footer"><table className="table"><thead><tr><th>المورد</th><th>الحالة</th><th className="col-num">إجمالي المدفوع</th><th>إجراء</th></tr></thead><tbody>{state.suppliers.map((supplier) => <tr key={supplier.id}><td className="table-primary-cell">{supplier.name}</td><td><span className={`badge badge--${supplier.enabled ? 'success' : 'neutral'}`}>{supplier.enabled ? 'نشط' : 'متوقف'}</span></td><td className="num-cell table-accent-cell">{api.formatPrice(supplier.totalPaid)}</td><td><button className="btn btn--glass btn--sm" onClick={() => editSupplier(supplier)}><i className="fas fa-pen" /> تعديل</button></td></tr>)}</tbody></table></div>
      </div>

      <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}>
        <div className="card-header"><h2 className="card-title">سجل مبالغ الموردين</h2><span className="badge badge--neutral">{state.payments.length} سجل</span></div>
        <div className="table-container table-container--card-footer"><table className="table"><thead><tr><th>المورد</th><th className="col-num">المبلغ</th><th>الملاحظة</th><th>المصدر</th><th>التاريخ</th></tr></thead><tbody>{state.payments.map((payment) => <tr key={payment.id}><td className="table-primary-cell">{payment.supplierName}</td><td className="num-cell" style={{ color: 'var(--danger)', fontWeight: 'var(--fw-bold)' }}>− {api.formatPrice(payment.amount)}</td><td>{payment.note || '—'}</td><td><span className="badge badge--neutral">{payment.source === 'whatsapp' ? 'واتساب' : 'الموقع'}</span></td><td style={{ color: 'var(--text-dim)' }}>{new Date(payment.paidAt).toLocaleString('ar-EG')}</td></tr>)}{!state.payments.length && <tr><td colSpan="5" className="table-empty">لا توجد مبالغ مسجلة بعد.</td></tr>}</tbody></table></div>
      </div>
    </div>
  );
}
