import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useToast } from '../components/ToastProvider.jsx';

const emptyProduct = { code: '', name: '', category: '', sellPrice: '', qty: 0, minQty: 0 };

function FormSkeleton() {
  return <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}><div className="card-body">{[1, 2, 3, 4].map((item) => <div style={{ marginBottom: 'var(--sp-4)' }} key={item}><div className="skeleton skeleton--text" style={{ width: 120, marginBottom: 'var(--sp-2)' }} /><div className="skeleton" style={{ height: 42, borderRadius: 'var(--r-md)' }} /></div>)}</div></div>;
}

function FieldError({ message }) {
  return <span className={`form-error${message ? '' : ' hidden'}`}>{message && <><i className="fas fa-exclamation-circle" style={{ marginLeft: 4 }} />{message}</>}</span>;
}

export default function ProductFormPage({ productId, navigate }) {
  const editing = Boolean(productId);
  const toast = useToast();
  const [status, setStatus] = useState('loading');
  const [form, setForm] = useState(emptyProduct);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(false);
  const [saving, setSaving] = useState(false);
  const navigationTimer = useRef(null);
  const [categories, setCategories] = useState([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getCategories(),
      editing ? api.getProductById(productId) : Promise.resolve(null),
    ]).then(([items, product]) => {
      if (!active) return;
      setCategories(items);
      if (editing && !product) setStatus('not-found');
      else {
        if (product) setForm(product);
        setStatus('ready');
      }
    }).catch(() => { if (active) setStatus(editing ? 'not-found' : 'error'); });
    return () => { active = false; };
  }, [editing, productId]);
  useEffect(() => () => window.clearTimeout(navigationTimer.current), []);

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: '' }));
    setServerError(false);
  };

  const submit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!String(form.code).trim()) nextErrors.code = 'كود المنتج مطلوب';
    if (!String(form.name).trim()) nextErrors.name = 'اسم المنتج مطلوب';
    if (!form.category) nextErrors.category = 'يرجى اختيار التصنيف';
    const numeric = [
      ['sellPrice', 'يرجى إدخال سعر صحيح', false],
      ['qty', 'يرجى إدخال كمية صحيحة', true],
      ['minQty', 'يرجى إدخال حد أدنى صحيح', true],
    ];
    numeric.forEach(([field, message, integer]) => {
      const value = integer ? Number.parseInt(form[field], 10) : Number.parseFloat(form[field]);
      if (Number.isNaN(value) || value < 0) nextErrors[field] = message;
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    const data = {
      code: String(form.code).trim(), name: String(form.name).trim(), category: form.category,
      sellPrice: Number.parseFloat(form.sellPrice),
      qty: Number.parseInt(form.qty, 10), minQty: Number.parseInt(form.minQty, 10),
    };
    setSaving(true);
    setServerError(false);
    try {
      if (editing) {
        await api.updateProduct(productId, data);
        toast.success('تم تحديث المنتج بنجاح');
      } else {
        await api.addProduct(data);
        toast.success('تمت إضافة المنتج بنجاح');
      }
      navigationTimer.current = window.setTimeout(() => navigate('/products'), 300);
    } catch {
      setSaving(false);
      setServerError(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (status === 'loading') {
    return <div className="page-enter product-form-page"><div className="breadcrumb" style={{ marginBottom: 'var(--sp-4)' }}><button className="breadcrumb__link" onClick={() => navigate('/products')}>المنتجات</button><span className="breadcrumb__sep">‹</span><span className="breadcrumb__current">تعديل منتج</span></div><div className="page-header"><h1 className="page-title">تعديل منتج</h1></div><FormSkeleton /></div>;
  }
  if (status === 'not-found') {
    return <div className="page-enter product-form-page"><div className="breadcrumb" style={{ marginBottom: 'var(--sp-4)' }}><button className="breadcrumb__link" onClick={() => navigate('/products')}>المنتجات</button><span className="breadcrumb__sep">‹</span><span className="breadcrumb__current">منتج غير موجود</span></div><div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}><div className="card-body table-empty"><div className="table-empty__icon"><i className="fas fa-box-open" style={{ opacity: 0.5 }} /></div><div className="table-empty__title">المنتج غير موجود</div><div className="table-empty__desc">المنتج الذي تبحث عنه غير موجود أو ربما تم حذفه مسبقًا</div><button className="btn btn--primary" style={{ marginTop: 'var(--sp-4)' }} onClick={() => navigate('/products')}><i className="fas fa-arrow-right" /> العودة للمنتجات</button></div></div></div>;
  }

  const fields = [
    ['code', 'f-sku', 'باركود / كود المنتج', 'text', 'مثال: IP15PM-256'],
    ['name', 'f-name', 'اسم المنتج', 'text', 'مثال: iPhone 15 Pro Max 256GB'],
    ['sellPrice', 'f-price', 'سعر البيع (ج.م)', 'number', '0'],
    ['qty', 'f-stock', editing ? 'المخزون الحالي' : 'المخزون الابتدائي', 'number', '0'],
    ['minQty', 'f-min-stock', 'الحد الأدنى للتنبيه', 'number', '0'],
  ];
  const input = (field, style) => {
    const [, id, label, type, placeholder] = field;
    const name = field[0];
    return <div className="form-group" style={style}><label className="form-label" htmlFor={id}>{label} <span className="required-star" aria-hidden="true">*</span></label><input type={type} id={id} className="form-input" placeholder={placeholder} min={type === 'number' ? 0 : undefined} step={type === 'number' ? (name === 'sellPrice' ? '0.01' : '1') : undefined} dir={name === 'code' ? 'ltr' : undefined} autoComplete={name === 'code' ? 'off' : undefined} value={form[name]} onChange={(event) => update(name, event.target.value)} style={errors[name] ? { borderColor: 'var(--danger)' } : undefined} />{name === 'minQty' && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-dim)', marginTop: 4, display: 'block' }}>سيظهر تحذير عند وصول الكمية لهذا الحد</span>}<FieldError message={errors[name]} /></div>;
  };

  return (
    <div className="page-enter product-form-page">
      <div className="breadcrumb" style={{ marginBottom: 'var(--sp-4)' }}><button className="breadcrumb__link" onClick={() => navigate('/products')}>المنتجات</button><span className="breadcrumb__sep">‹</span><span className="breadcrumb__current">{editing ? 'تعديل منتج' : 'إضافة منتج'}</span></div>
      <div className="page-header"><div><h1 className="page-title">{editing ? 'تعديل منتج' : 'إضافة منتج جديد'}</h1><div className="page-subtitle">{editing ? form.name : 'أدخل بيانات المنتج الجديد'}</div></div></div>
      {serverError && <div className="alert alert--danger" style={{ marginBottom: 'var(--sp-4)' }}><i className="fas fa-exclamation-triangle alert__icon" /><div>فشل الحفظ. تأكد من أن كود المنتج غير مكرر وحاول مجدداً.</div></div>}
      <div className="glass-card">
        <form noValidate onSubmit={submit}>
          <div className="card-body">
            <div className="form-row">
              {input(fields[0])}
              <div className="form-group">
                <label className="form-label" htmlFor="f-category">التصنيف <span className="required-star" aria-hidden="true">*</span></label>
                <select id="f-category" className="form-select" value={form.category} onChange={(event) => update('category', event.target.value)} style={errors.category ? { borderColor: 'var(--danger)' } : undefined}>
                  <option value="">-- اختر التصنيف --</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.label}</option>)}
                </select>
                <FieldError message={errors.category} />
              </div>
            </div>
            {input(fields[1], { marginTop: 'var(--sp-6)' })}
            <div className="form-row" style={{ marginTop: 'var(--sp-6)' }}>{input(fields[2])}{input(fields[3])}</div>
            {input(fields[4], { marginTop: 'var(--sp-6)' })}
            <div style={{ paddingTop: 'var(--sp-6)', borderTop: '1px solid var(--border)', marginTop: 'var(--sp-6)', display: 'flex', gap: 'var(--sp-4)' }}>
              <button type="submit" className="btn btn--primary" style={{ flex: 1 }} disabled={saving}>{saving ? <><span className="btn-spinner" /> جاري الحفظ...</> : <><i className="fas fa-save" /> {editing ? 'حفظ التعديلات' : 'إضافة المنتج'}</>}</button>
              <button type="button" className="btn btn--glass" onClick={() => navigate('/products')}>إلغاء</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
