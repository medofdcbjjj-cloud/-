import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import WhatsappIcon from '../components/WhatsappIcon.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import AuthorizedNumbers from '../components/AuthorizedNumbers.jsx';
import WhatsappMenuManager from '../components/WhatsappMenuManager.jsx';

function QrError({ retry }) {
  return <div style={{ textAlign: 'center' }}><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="1.7" style={{ marginBottom: 'var(--sp-4)' }} aria-hidden="true"><path d="M10.3 4.2 2.6 18a2 2 0 0 0 1.75 3h15.3a2 2 0 0 0 1.75-3L13.7 4.2a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></svg><div style={{ fontSize: 'var(--fs-lg)', fontWeight: 'var(--fw-bold)', marginBottom: 'var(--sp-2)' }}>فشل التحميل</div><div style={{ color: 'var(--text-secondary)', marginBottom: 'var(--sp-6)' }}>لم نتمكن من الوصول لخدمة واتساب حالياً</div><button className="btn btn--primary" onClick={retry}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 9a7 7 0 0 1 11.6-2.6L20 9M4 15l2.3 2.6A7 7 0 0 0 17.9 15" /></svg> المحاولة مرة أخرى</button></div>;
}

export default function WhatsappPage() {
  const toast = useToast();
  const [state, setState] = useState({ status: 'loading', phone: null, qr: null });
  const requestId = useRef(0);
  const mounted = useRef(false);
  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setState({ status: 'loading', phone: null, qr: null });
    try {
      const status = await api.getWhatsappStatus();
      if (status.provider === 'cloud') {
        if (requestId.current === currentRequest) {
          setState({ status: status.status === 'configured' ? 'cloud-configured' : 'cloud-setup', phone: status.phone, qr: null, missing: status.missing || [] });
        }
      } else if (status.status === 'linked') {
        if (requestId.current === currentRequest) setState({ status: 'linked', phone: status.phone, qr: null });
      } else if (['initializing', 'reconnecting'].includes(status.status)) {
        if (requestId.current === currentRequest) setState({ status: 'reconnecting', phone: null, qr: null });
      } else {
        const qr = await api.generateQR();
        if (requestId.current === currentRequest) {
          if (qr.status === 'linked') setState({ status: 'linked', phone: qr.phone, qr: null });
          else setState({ status: 'qr', phone: null, qr });
        }
      }
    } catch {
      if (requestId.current === currentRequest) setState({ status: 'error', phone: null, qr: null });
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      requestId.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!['qr', 'reconnecting'].includes(state.status)) return undefined;
    let polling = false;
    let ticks = 0;
    const timer = window.setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const status = await api.getWhatsappStatus();
        if (mounted.current && status.status === 'linked') {
          setState({ status: 'linked', phone: status.phone, qr: null });
          toast.success('تم ربط رقم واتساب بنجاح!');
        } else if (mounted.current && status.status === 'qr' && (state.status === 'reconnecting' || ++ticks % 2 === 0)) {
          const latestQr = await api.generateQR();
          if (mounted.current && latestQr.status === 'qr') {
            setState({ status: 'qr', phone: null, qr: latestQr });
          }
        }
      } catch {
        // The displayed QR remains usable while a transient status request is retried.
      } finally {
        polling = false;
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [state.status, toast]);

  const unlink = async () => {
    await api.unlinkWhatsapp();
    if (!mounted.current) return;
    toast.info('تم إلغاء ربط واتساب');
    load();
  };

  const relink = async () => {
    setState({ status: 'loading', phone: null, qr: null });
    try {
      await api.unlinkWhatsapp();
      if (mounted.current) load();
    } catch {
      if (mounted.current) setState({ status: 'error', phone: null, qr: null });
    }
  };

  return (
    <div className="page-enter whatsapp-page">
      <div className="page-header"><div><h1 className="page-title">ربط واتساب</h1><div className="page-subtitle">اربط رقم واتساب المحل لإدارة المبيعات آلياً عبر البوت</div></div></div>
      <div className="whatsapp-layout">
        <div className="glass-card">
          <div className="card-header"><h2 className="card-title"><svg className="wa-inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M10 18h4" /></svg>كيفية الربط</h2></div>
          <div className="card-body">
            <ol className="instructions-steps">
              <li><span className="step-num">1</span><span className="step-text">افتح تطبيق <strong>واتساب</strong> على هاتفك</span></li>
              <li><span className="step-num">2</span><span className="step-text">اضغط على <strong>النقاط الثلاث</strong> في الأعلى ثم اختر <strong>الأجهزة المرتبطة</strong></span></li>
              <li><span className="step-num">3</span><span className="step-text">اضغط على <strong>ربط جهاز</strong></span></li>
              <li><span className="step-num">4</span><span className="step-text">وجّه كاميرا هاتفك نحو <strong>كود QR</strong> الظاهر على الشاشة</span></li>
              <li><span className="step-num">5</span><span className="step-text">انتظر لحظات وسيتم <strong>الربط تلقائيًا</strong> ✅</span></li>
            </ol>
            <div className="alert alert--info" style={{ marginTop: 'var(--sp-6)' }}><span className="alert__icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg></span><div><div className="alert__desc">يتم الربط محليًا عبر WhatsApp Web. أبقِ الخادم يعمل وتجنب الإرسال الجماعي للحفاظ على استقرار الحساب.</div></div></div>
          </div>
        </div>
        <div className="whatsapp-qr-panel">
          <div className="glass-card qr-card">
            {state.status === 'loading' && <><div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: 200 }}><div className="spinner spinner--lg" /></div><div style={{ color: 'var(--text-secondary)', marginTop: 'var(--sp-4)', fontSize: 'var(--fs-sm)' }}>جاري توليد كود QR...</div></>}
            {state.status === 'error' && <QrError retry={load} />}
            {state.status === 'reconnecting' && (
              <div className="qr-linked-info" style={{ width: '100%' }}>
                <div className="qr-linked-icon"><WhatsappIcon /></div>
                <div style={{ textAlign: 'center' }}><div style={{ fontSize: 'var(--fs-lg)', fontWeight: 'var(--fw-bold)', marginBottom: 'var(--sp-2)' }}>جاري استعادة اتصال واتساب</div><div style={{ color: 'var(--text-secondary)', lineHeight: 1.8 }}>الخدمة متاحة وتحاول استعادة الجلسة المحفوظة تلقائيًا.</div></div>
                <div className="spinner spinner--sm" style={{ marginTop: 'var(--sp-5)' }} />
                <button className="btn btn--glass" style={{ width: '100%', marginTop: 'var(--sp-6)' }} onClick={relink}><i className="fas fa-qrcode" /> إنشاء QR جديد</button>
              </div>
            )}
            {state.status === 'cloud-setup' && (
              <div className="qr-linked-info" style={{ width: '100%' }}>
                <div className="qr-linked-icon"><WhatsappIcon /></div>
                <div style={{ textAlign: 'center' }}><div style={{ fontSize: 'var(--fs-lg)', fontWeight: 'var(--fw-bold)', marginBottom: 'var(--sp-2)' }}>Meta Cloud API يحتاج إعداد</div><div style={{ color: 'var(--text-secondary)', lineHeight: 1.8 }}>أضف بيانات Meta المطلوبة في متغيرات البيئة ثم أعد تشغيل الخدمة.</div></div>
                <div className="alert alert--warning" style={{ width: '100%', marginTop: 'var(--sp-5)' }}>البيانات الناقصة: {state.missing?.join(', ') || 'بيانات Meta'}</div>
              </div>
            )}
            {state.status === 'cloud-configured' && (
              <div className="qr-linked-info" style={{ width: '100%' }}>
                <div className="qr-linked-icon"><WhatsappIcon /></div>
                <div style={{ textAlign: 'center' }}><div style={{ fontSize: 'var(--fs-lg)', fontWeight: 'var(--fw-bold)', marginBottom: 'var(--sp-2)' }}>Meta Cloud API جاهز</div><div style={{ color: 'var(--text-secondary)' }}>{state.phone || 'تم تحميل إعدادات رقم واتساب'}</div></div>
                <div className="alert alert--success" style={{ width: '100%', marginTop: 'var(--sp-5)' }}>Webhook والقائمة التفاعلية يعملان عبر Meta بدل QR.</div>
              </div>
            )}
            {state.status === 'qr' && (
              <>
                <div className="qr-heading"><span className="qr-heading__icon"><WhatsappIcon /></span><div><div className="qr-heading__title">امسح الكود عبر الهاتف</div><div className="qr-heading__subtitle">جلسة WhatsApp Web حقيقية</div></div></div>
                <div className="qr-frame"><img className="qr-image" src={state.qr.qrImage} width="240" height="240" alt="رمز QR لربط حساب واتساب" /></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', marginTop: 'var(--sp-6)', marginBottom: 'var(--sp-4)' }}><div className="spinner spinner--sm" style={{ borderTopColor: 'var(--text-muted)' }} /><div style={{ color: 'var(--text-secondary)', fontSize: 'var(--fs-sm)' }}>بانتظار المسح — يتم تحديث الكود تلقائيًا...</div></div>
                <button className="btn btn--glass" style={{ width: '100%' }} onClick={load}><i className="fas fa-rotate-right" /> تحديث الكود</button>
              </>
            )}
            {state.status === 'linked' && (
              <div className="qr-linked-info" style={{ width: '100%' }}>
                <div className="qr-linked-icon"><WhatsappIcon /></div>
                <div style={{ textAlign: 'center', marginBottom: 'var(--sp-6)' }}><div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)', marginBottom: 'var(--sp-1)' }}>الرقم المرتبط حالياً</div><a href={`https://wa.me/${state.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="qr-linked-number" style={{ fontFamily: 'var(--font)', direction: 'ltr', display: 'inline-block', textDecoration: 'none', color: 'var(--text-primary)', fontSize: 'var(--fs-2xl)', fontWeight: 'var(--fw-black)', letterSpacing: 1 }}>{state.phone}</a></div>
                <div className="alert alert--success" style={{ width: '100%', justifyContent: 'center', border: 'none', background: 'var(--success-dim)' }}><span className="alert__icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 2.6 2.6L16 9" /></svg></span><div>تم الربط بنجاح وجاهز لاستقبال العمليات</div></div>
                <button className="btn btn--danger" style={{ width: '100%', marginTop: 'var(--sp-6)' }} onClick={unlink}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m3 3 18 18" /><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-.6-7.6M14 11a5 5 0 0 0-7.1-.1l-2 2a5 5 0 0 0 .6 7.6" /></svg> إلغاء الربط</button>
              </div>
            )}
          </div>
        </div>
      </div>
      <AuthorizedNumbers />
      <WhatsappMenuManager />
    </div>
  );
}
