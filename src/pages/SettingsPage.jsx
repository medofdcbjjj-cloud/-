import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import WhatsappIcon from '../components/WhatsappIcon.jsx';

function SettingsSkeleton() {
  return <div className="glass-card"><div className="card-body">{[1, 2].map((item) => <div style={{ marginBottom: 'var(--sp-6)' }} key={item}><div className="skeleton skeleton--text" style={{ width: 140, marginBottom: 'var(--sp-2)' }} /><div className="skeleton" style={{ height: 42, borderRadius: 'var(--r-md)' }} /></div>)}<div className="skeleton" style={{ height: 42, width: 140, borderRadius: 'var(--r-md)' }} /></div></div>;
}

function WhatsappStatusMini({ status, navigate }) {
  if (status.state === 'loading') return <div className="spinner spinner--md" style={{ margin: '0 auto', display: 'block' }} />;
  if (status.state === 'error') return <div style={{ color: 'var(--danger)' }}>تعذّر تحميل حالة واتساب</div>;
  if (status.data.status === 'linked') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--sp-4)', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)' }}>
          <div style={{ width: 40, height: 40, borderRadius: 'var(--r-full)', background: 'var(--success-dim)', color: 'var(--success)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><WhatsappIcon /></div>
          <div><div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--text-primary)' }}>مرتبط بنجاح</div><a href={`https://wa.me/${status.data.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" style={{ fontFamily: 'var(--font)', color: 'var(--text-secondary)', textDecoration: 'none', fontSize: 'var(--fs-sm)' }}>{status.data.phone}</a></div>
        </div>
        <button className="btn btn--glass btn--sm" onClick={() => navigate('/whatsapp-setup')}>إدارة الربط</button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--sp-4)', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)' }}>
        <div style={{ width: 40, height: 40, borderRadius: 'var(--r-full)', background: 'var(--bg-glass-md)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}><i className="fas fa-link-slash" /></div>
        <div><div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--text-primary)' }}>غير مرتبط</div><div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>قم بربط هاتفك لتلقي العمليات تلقائياً</div></div>
      </div>
      <button className="btn btn--primary btn--sm" onClick={() => navigate('/whatsapp-setup')}><i className="fas fa-link" /> ربط واتساب الآن</button>
    </div>
  );
}

const emptyForm = {
  shopName: '',
  defaultMinStock: 5,
  requireWhatsappConfirmation: true,
  phone: '',
  address: '',
  currency: 'EGP',
  businessType: 'mobile-shop',
  defaultLanguage: 'ar',
  invoiceHeader: '',
  whatsappNumber: '',
  logo: null,
};

const BUSINESS_TYPES = [
  { value: 'mobile-shop', label: 'محل موبايلات' },
  { value: 'electronics', label: 'إلكترونيات' },
  { value: 'general-retail', label: 'بيع بالتجزئة عام' },
  { value: 'other', label: 'أخرى' },
];

const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_LOGO_BYTES = 1_500_000;

export default function SettingsPage({ navigate }) {
  const [state, setState] = useState({ status: 'loading', form: emptyForm });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState(null);
  const [waStatus, setWaStatus] = useState({ state: 'loading', data: null });
  const [backupState, setBackupState] = useState({ status: 'loading', items: [], busy: '', confirmation: '' });
  const alertTimer = useRef(null);
  const settingsRequest = useRef(0);
  const whatsappRequest = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++settingsRequest.current;
    setState((current) => ({ ...current, status: 'loading' }));
    try {
      const settings = await api.getSettings();
      if (settingsRequest.current !== currentRequest) return;
      const saved = settings.store || {};
      setState({ status: 'ready', form: {
        shopName: settings.shopName || saved.name || '',
        defaultMinStock: settings.defaultMinStock ?? 5,
        requireWhatsappConfirmation: settings.requireWhatsappConfirmation !== false,
        phone: saved.phone || '',
        address: saved.address || '',
        currency: saved.currency || 'EGP',
        businessType: saved.businessType || 'mobile-shop',
        defaultLanguage: saved.defaultLanguage || 'ar',
        invoiceHeader: saved.invoiceHeader || '',
        whatsappNumber: saved.whatsappNumber || '',
        logo: saved.logo || null,
      } });
    } catch {
      if (settingsRequest.current === currentRequest) setState((current) => ({ ...current, status: 'error' }));
    }
  }, []);
  const loadWhatsapp = useCallback(async () => {
    const currentRequest = ++whatsappRequest.current;
    setWaStatus({ state: 'loading', data: null });
    try {
      const data = await api.getWhatsappStatus();
      if (whatsappRequest.current === currentRequest) setWaStatus({ state: 'ready', data });
    } catch {
      if (whatsappRequest.current === currentRequest) setWaStatus({ state: 'error', data: null });
    }
  }, []);
  const loadBackups = useCallback(async () => {
    setBackupState((current) => ({ ...current, status: 'loading' }));
    try {
      const items = await api.listBackups();
      setBackupState((current) => ({ ...current, status: 'ready', items }));
    } catch {
      setBackupState((current) => ({ ...current, status: 'error' }));
    }
  }, []);
  useEffect(() => {
    load();
    loadWhatsapp();
    loadBackups();
    return () => {
      settingsRequest.current += 1;
      whatsappRequest.current += 1;
    };
  }, [load, loadWhatsapp, loadBackups]);
  useEffect(() => () => window.clearTimeout(alertTimer.current), []);

  const update = (field, value) => {
    setState((current) => ({ ...current, form: { ...current.form, [field]: value } }));
    setErrors((current) => ({ ...current, [field]: '' }));
  };
  const showAlert = (type, title, desc) => {
    setAlert({ type, title, desc });
    window.clearTimeout(alertTimer.current);
    if (type === 'success') alertTimer.current = window.setTimeout(() => setAlert(null), 4000);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const onLogoChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      setErrors((current) => ({ ...current, logo: 'صيغة الصورة غير مدعومة (الأنواع المسموحة: PNG, JPG, WebP, GIF)' }));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setErrors((current) => ({ ...current, logo: 'حجم الصورة كبير جدًا (الحد الأقصى 1.5 ميجابايت)' }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') update('logo', reader.result);
    };
    reader.readAsDataURL(file);
  };
  const submit = async (event) => {
    event.preventDefault();
    const shopName = state.form.shopName.trim();
    const minStock = Number.parseInt(state.form.defaultMinStock, 10);
    const nextErrors = {};
    if (!shopName) nextErrors.shopName = 'اسم المحل مطلوب';
    if (Number.isNaN(minStock) || minStock < 0) nextErrors.defaultMinStock = 'يرجى إدخال عدد صحيح صفر أو أكبر';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      await api.saveSettings({
        shopName,
        defaultMinStock: minStock,
        requireWhatsappConfirmation: state.form.requireWhatsappConfirmation,
        phone: state.form.phone,
        address: state.form.address,
        currency: state.form.currency,
        businessType: state.form.businessType,
        defaultLanguage: state.form.defaultLanguage,
        invoiceHeader: state.form.invoiceHeader,
        whatsappNumber: state.form.whatsappNumber,
        logo: state.form.logo,
      });
      setSaving(false);
      showAlert('success', 'تم حفظ الإعدادات بنجاح', 'هوية المحل ظهرت الآن في الموقع وفي رسائل واتساب');
    } catch {
      setSaving(false);
      showAlert('danger', 'فشل حفظ الإعدادات', 'حدث خطأ غير متوقع — يرجى المحاولة مرة أخرى');
    }
  };
  const createBackup = async () => {
    setBackupState((current) => ({ ...current, busy: 'create' }));
    try {
      await api.createBackup();
      await loadBackups();
      showAlert('success', 'تم إنشاء النسخة الاحتياطية', 'تم فحص سلامة SQLite واستبدال النسخة القديمة بنجاح.');
    } catch {
      setBackupState((current) => ({ ...current, busy: '' }));
      showAlert('danger', 'فشل إنشاء النسخة الاحتياطية', 'النسخة القديمة ما زالت محفوظة ولم يتم استبدالها.');
    }
  };
  const restoreBackup = async () => {
    if (backupState.confirmation !== 'RESTORE' || !backupState.items[0]) return;
    setBackupState((current) => ({ ...current, busy: 'restore' }));
    try {
      await api.restoreBackup({ fileName: backupState.items[0].fileName, confirmation: 'RESTORE' });
      showAlert('success', 'بدأت الاستعادة الآمنة', 'سيُعاد تشغيل السيرفر تلقائيًا. افتح الموقع مجددًا بعد لحظات.');
    } catch {
      setBackupState((current) => ({ ...current, busy: '', confirmation: '' }));
      showAlert('danger', 'تعذر بدء الاستعادة', 'لم يتم استبدال قاعدة البيانات. راجع النسخة وحاول مرة أخرى.');
    }
  };

  return (
    <div className="page-enter settings-page">
      <div className="page-header"><div><h1 className="page-title">الإعدادات</h1><div className="page-subtitle">تخصيص هوية المحل والمظهر</div></div></div>
      {state.status === 'loading' && <SettingsSkeleton />}
      {state.status === 'error' && <div className="page-loading"><div className="alert alert--danger"><i className="fas fa-exclamation-circle alert__icon" /><div><div className="alert__title">فشل تحميل البيانات</div><div className="alert__desc">حدث خطأ أثناء تحميل الإعدادات.</div></div></div><button className="btn btn--primary" onClick={load}><i className="fas fa-rotate-right" /> إعادة المحاولة</button></div>}
      {state.status === 'ready' && (
        <>
          {alert && <div className={`alert alert--${alert.type}`} style={{ marginBottom: 'var(--sp-6)' }}><i className={`fas ${alert.type === 'success' ? 'fa-check-circle' : 'fa-exclamation-triangle'} alert__icon`} /><div><div className="alert__title">{alert.title}</div>{alert.desc && <div className="alert__desc">{alert.desc}</div>}</div></div>}
          <div className="glass-card">
            <div className="card-header"><h2 className="card-title"><i className="fas fa-store" style={{ marginLeft: 8, color: 'var(--text-muted)' }} />هوية المحل</h2></div>
            <form noValidate className="settings-form card-body" onSubmit={submit}>
              <div className="form-group">
                <label className="form-label" htmlFor="s-shop-name">اسم المحل <span className="required-star" aria-hidden="true">*</span></label>
                <input type="text" id="s-shop-name" className="form-input" placeholder="مثال: متجر الإلكترونيات" maxLength="80" value={state.form.shopName} onChange={(event) => update('shopName', event.target.value)} style={errors.shopName ? { borderColor: 'var(--danger)' } : undefined} />
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-dim)', marginTop: 4 }}>يظهر في الهيدر وصفحة الدخول ورسائل واتساب</span>
                <span className={`form-error${errors.shopName ? '' : ' hidden'}`}>{errors.shopName && <><i className="fas fa-exclamation-circle" style={{ marginLeft: 4 }} />{errors.shopName}</>}</span>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="s-logo">شعار المحل</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-4)' }}>
                  <div style={{ width: 64, height: 64, borderRadius: 'var(--r-md)', overflow: 'hidden', background: 'var(--bg-glass-md)', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border)' }}>
                    {state.form.logo
                      ? <img src={state.form.logo} alt="معاينة الشعار" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                      : <i className="fas fa-store" style={{ color: 'var(--text-muted)' }} />}
                  </div>
                  <div>
                    <label className="btn btn--glass btn--sm" htmlFor="s-logo-input"><i className="fas fa-upload" /> رفع اللوجو</label>
                    <input type="file" id="s-logo-input" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: 'none' }} onChange={onLogoChange} />
                    {' '}<button type="button" className="btn btn--ghost btn--sm" onClick={() => update('logo', '')} disabled={!state.form.logo}>إزالة</button>
                  </div>
                </div>
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-dim)', marginTop: 4 }}>PNG, JPG, WebP أو GIF — بحد أقصى 1.5 ميجابايت</span>
                <span className={`form-error${errors.logo ? '' : ' hidden'}`}>{errors.logo && <><i className="fas fa-exclamation-circle" style={{ marginLeft: 4 }} />{errors.logo}</>}</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 'var(--sp-4)' }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-phone">رقم الهاتف</label>
                  <input type="text" id="s-phone" className="form-input" value={state.form.phone} onChange={(event) => update('phone', event.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-wa">رقم واتساب (اختياري)</label>
                  <input type="text" id="s-wa" className="form-input" dir="ltr" placeholder="+20..." value={state.form.whatsappNumber} onChange={(event) => update('whatsappNumber', event.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-address">العنوان</label>
                  <input type="text" id="s-address" className="form-input" value={state.form.address} onChange={(event) => update('address', event.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-currency">العملة</label>
                  <input type="text" id="s-currency" className="form-input" dir="ltr" maxLength="4" value={state.form.currency} onChange={(event) => update('currency', event.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-type">نوع النشاط</label>
                  <select id="s-type" className="form-select" value={state.form.businessType} onChange={(event) => update('businessType', event.target.value)}>
                    {BUSINESS_TYPES.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="s-lang">اللغة الافتراضية</label>
                  <select id="s-lang" className="form-select" value={state.form.defaultLanguage} onChange={(event) => update('defaultLanguage', event.target.value)}>
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="s-invoice">ترويسة الفواتير / الرسائل</label>
                <textarea id="s-invoice" className="form-input" rows="3" maxLength="500" value={state.form.invoiceHeader} onChange={(event) => update('invoiceHeader', event.target.value)} placeholder="نص اختياري يظهر في ترويسة الفواتير أو التقارير" />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="s-min-stock">حد التنبيه الافتراضي للمخزون</label>
                <input type="number" id="s-min-stock" className="form-input" min="0" step="1" value={state.form.defaultMinStock} onChange={(event) => update('defaultMinStock', event.target.value)} style={{ maxWidth: 200, ...(errors.defaultMinStock ? { borderColor: 'var(--danger)' } : {}) }} />
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-dim)', marginTop: 4 }}>يُطبَّق تلقائيًا عند إضافة منتجات جديدة</span>
                <span className={`form-error${errors.defaultMinStock ? '' : ' hidden'}`}>{errors.defaultMinStock && <><i className="fas fa-exclamation-circle" style={{ marginLeft: 4 }} />{errors.defaultMinStock}</>}</span>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="s-wa-confirmation">تأكيد عمليات واتساب</label>
                <label htmlFor="s-wa-confirmation" style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    id="s-wa-confirmation"
                    checked={state.form.requireWhatsappConfirmation}
                    onChange={(event) => update('requireWhatsappConfirmation', event.target.checked)}
                  />
                  <span>طلب تأكيد قبل تنفيذ عمليات البيع والمرتجع من واتساب</span>
                </label>
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-dim)', marginTop: 4 }}>عند الإيقاف، تُنفذ العملية فور اكتمال كل البيانات المطلوبة فقط.</span>
              </div>

              <div style={{ paddingTop: 'var(--sp-6)', borderTop: '1px solid var(--border)', marginTop: 'var(--sp-4)' }}>
                <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? <><span className="btn-spinner" /> جاري الحفظ...</> : <><i className="fas fa-save" /> حفظ الإعدادات</>}</button>
              </div>
            </form>
          </div>
          <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}>
            <div className="card-header"><h2 className="card-title"><span style={{ display: 'inline-flex', marginLeft: 8, color: 'var(--success)', verticalAlign: 'middle' }}><WhatsappIcon /></span>حالة الربط مع واتساب</h2></div>
            <div className="card-body"><WhatsappStatusMini status={waStatus} navigate={navigate} /></div>
          </div>
          <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}>
            <div className="card-header"><h2 className="card-title"><i className="fas fa-database" style={{ marginLeft: 8, color: 'var(--text-muted)' }} />النسخ الاحتياطي والاستعادة</h2></div>
            <div className="card-body">
              {backupState.status === 'loading' && <div className="spinner spinner--md" />}
              {backupState.status === 'error' && <button type="button" className="btn btn--glass btn--sm" onClick={loadBackups}>إعادة تحميل النسخ</button>}
              {backupState.status === 'ready' && (
                <>
                  {backupState.items.length ? (
                    <div style={{ marginBottom: 'var(--sp-5)', color: 'var(--text-secondary)' }}>
                      <div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--text-primary)' }}>apple-care.sqlite</div>
                      <div style={{ fontSize: 'var(--fs-sm)' }}>آخر نسخة: {new Date(backupState.items[0].createdAt).toLocaleString('ar-EG')}</div>
                      <div style={{ fontSize: 'var(--fs-sm)' }}>الحجم: {(backupState.items[0].size / 1024 / 1024).toFixed(2)} MB — الفحص: سليم</div>
                    </div>
                  ) : <div style={{ marginBottom: 'var(--sp-5)', color: 'var(--text-muted)' }}>لا توجد نسخة احتياطية بعد.</div>}
                  <div style={{ display: 'flex', gap: 'var(--sp-3)', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" className="btn btn--primary btn--sm" onClick={createBackup} disabled={Boolean(backupState.busy)}>
                      {backupState.busy === 'create' ? <><span className="btn-spinner" /> جاري النسخ...</> : <><i className="fas fa-floppy-disk" /> إنشاء Backup الآن</>}
                    </button>
                    {backupState.items.length > 0 && (
                      <>
                        <input
                          className="form-input"
                          style={{ maxWidth: 190 }}
                          value={backupState.confirmation}
                          onChange={(event) => setBackupState((current) => ({ ...current, confirmation: event.target.value }))}
                          placeholder="اكتب RESTORE للتأكيد"
                          aria-label="تأكيد استعادة النسخة الاحتياطية"
                        />
                        <button type="button" className="btn btn--danger btn--sm" onClick={restoreBackup} disabled={backupState.confirmation !== 'RESTORE' || Boolean(backupState.busy)}>
                          {backupState.busy === 'restore' ? <><span className="btn-spinner" /> جاري التجهيز...</> : <><i className="fas fa-rotate-left" /> استعادة النسخة</>}
                        </button>
                      </>
                    )}
                  </div>
                  <div style={{ marginTop: 'var(--sp-3)', color: 'var(--text-dim)', fontSize: 'var(--fs-xs)' }}>قبل الاستعادة تُنشأ نسخة رجوع، ثم يُفحص الملف وتُعاد الخدمة تلقائيًا. جلسة واتساب لا تُحذف.</div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
