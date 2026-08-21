import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../components/AuthProvider.jsx';
import { api } from '../services/api.js';

function LoginIllustration() {
  const bars = ['45%', '60%', '35%', '85%', '50%', '70%', '90%'];
  return (
    <div className="login-panel-left" aria-hidden="true">
      <div className="login-left-glow-purple" />
      <div className="login-left-glow-cyan" />
      <div className="illustration-container">
        <div className="abstract-widget widget-kpi">
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', marginBottom: 8, marginTop: 4 }}>إجمالي المبيعات</div>
          <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 'var(--fw-bold)', color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>12,450 ج.م</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 8, fontSize: 11 }}>
            <span style={{ color: 'var(--success)', display: 'flex', alignItems: 'center', gap: 3 }}>
              <i className="fas fa-arrow-up" style={{ fontSize: 9 }} /> +14.5%
            </span>
            <span style={{ color: 'rgba(255,255,255,0.3)' }}>منذ أمس</span>
          </div>
        </div>

        <div className="abstract-widget widget-chart">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, marginTop: 4 }}>
            <div className="widget-line" style={{ width: 52, height: 7 }} />
            <div style={{ fontSize: 10, color: 'var(--accent)' }}>7 أيام</div>
          </div>
          <div className="widget-chart-bars">
            {bars.map((height, index) => (
              <div
                className={`widget-chart-bar${index === 3 ? ' widget-chart-bar--highlight' : ''}`}
                style={{ '--bar-height': height }}
                key={height}
              />
            ))}
          </div>
        </div>

        <div className="abstract-widget widget-barcode"><i className="fas fa-barcode" /></div>

        <div className="abstract-widget widget-product">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, marginTop: 4 }}>
            <div style={{ width: 32, height: 32, background: 'rgba(34,197,94,0.15)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <i className="fas fa-box" style={{ color: 'var(--success)', fontSize: 12 }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="widget-line" style={{ width: '90%', height: 6, marginBottom: 5 }} />
              <div className="widget-line" style={{ width: '55%', height: 5 }} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="widget-line" style={{ width: '40%', height: 18, borderRadius: 5 }} />
            <div style={{ fontSize: 11, color: 'var(--success)' }}>+34</div>
          </div>
        </div>

        <div className="abstract-widget widget-orders">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, marginTop: 4 }}>
            <div className="widget-line" style={{ width: 52, height: 7 }} />
            <div className="widget-line" style={{ width: 24, height: 7 }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {[
              { icon: 'fa-check', color: 'var(--success)', width: 42, price: '240 ج.م' },
              { icon: 'fa-clock', color: 'var(--warning)', width: 52, price: '185 ج.م' },
            ].map((item) => (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }} key={item.price}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div className="widget-circle"><i className={`fas ${item.icon}`} style={{ color: item.color, fontSize: 10 }} /></div>
                  <div className="widget-line" style={{ width: item.width, height: 5 }} />
                </div>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.55)' }}>{item.price}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="login-showcase-copy">
          <span className="login-showcase-copy__eyebrow">إدارة متكاملة في مكان واحد</span>
          <h2>رؤية أوضح لمبيعاتك ومخزونك</h2>
          <p>تابع الأداء واتخذ قرارات أسرع من لوحة تحكم مصممة للعمل اليومي.</p>
        </div>
      </div>
    </div>
  );
}

function AlertIcon({ type }) {
  if (type === 'danger') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M10.3 4.2 2.6 18a2 2 0 0 0 1.75 3h15.3a2 2 0 0 0 1.75-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

function EyeIcon({ visible }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {visible ? (
        <>
          <path d="m3 3 18 18" />
          <path d="M10.6 6.15A11.8 11.8 0 0 1 12 6c6.5 0 10 6 10 6a17.5 17.5 0 0 1-2.1 2.8M6.2 6.2C3.45 8.05 2 12 2 12s3.5 6 10 6a10.8 10.8 0 0 0 4.1-.8" />
        </>
      ) : (
        <>
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
          <circle cx="12" cy="12" r="2.5" />
        </>
      )}
    </svg>
  );
}

export default function LoginPage({ navigate }) {
  const { login, activateSession } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [focusedField, setFocusedField] = useState('');
  const [errors, setErrors] = useState({});
  const [alert, setAlert] = useState(null);
  const [loading, setLoading] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [shakingFields, setShakingFields] = useState([]);
  const [successUser, setSuccessUser] = useState(null);
  const [welcomeText, setWelcomeText] = useState('');
  const [store, setStore] = useState({ name: '', logo: null });
  useEffect(() => {
    let active = true;
    api.getPublicStore().then((store) => {
      if (!active) return;
      setStore({ name: store.name || '', logo: store.logo || null });
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const usernameRef = useRef(null);
  const shakeTimer = useRef(null);
  const shakeFrame = useRef(null);
  const fieldShakeTimer = useRef(null);
  const fieldShakeFrame = useRef(null);
  const loginInFlight = useRef(false);
  const welcomeInterval = useRef(null);
  const welcomeHoldTimer = useRef(null);
  const welcomeFallbackTimer = useRef(null);
  const welcomeCompleted = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (window.matchMedia('(min-width: 769px)').matches) usernameRef.current?.focus();
    }, 350);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => () => {
    window.cancelAnimationFrame(shakeFrame.current);
    window.cancelAnimationFrame(fieldShakeFrame.current);
    window.clearTimeout(shakeTimer.current);
    window.clearTimeout(fieldShakeTimer.current);
    window.clearInterval(welcomeInterval.current);
    window.clearTimeout(welcomeHoldTimer.current);
    window.clearTimeout(welcomeFallbackTimer.current);
  }, []);

  useEffect(() => {
    if (!successUser) return undefined;
    const fullText = `مرحبًا بعودتك، ${successUser.displayName || successUser.username}`;
    const segments = typeof Intl.Segmenter === 'function'
      ? [...new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(fullText)].map((part) => part.segment)
      : Array.from(fullText);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finish = () => {
      if (welcomeCompleted.current) return;
      welcomeCompleted.current = true;
      window.clearInterval(welcomeInterval.current);
      window.clearTimeout(welcomeHoldTimer.current);
      window.clearTimeout(welcomeFallbackTimer.current);
      activateSession();
      navigate('/dashboard');
    };

    if (reducedMotion) {
      setWelcomeText(fullText);
      welcomeHoldTimer.current = window.setTimeout(finish, 80);
      return () => window.clearTimeout(welcomeHoldTimer.current);
    }

    let index = 0;
    const characterDelay = Math.max(24, Math.min(55, Math.floor(850 / Math.max(segments.length, 1))));
    welcomeInterval.current = window.setInterval(() => {
      index += 1;
      setWelcomeText(segments.slice(0, index).join(''));
      if (index >= segments.length) {
        window.clearInterval(welcomeInterval.current);
        welcomeHoldTimer.current = window.setTimeout(finish, 450);
      }
    }, characterDelay);
    welcomeFallbackTimer.current = window.setTimeout(() => {
      setWelcomeText(fullText);
      finish();
    }, 1400);

    return () => {
      window.clearInterval(welcomeInterval.current);
      window.clearTimeout(welcomeHoldTimer.current);
      window.clearTimeout(welcomeFallbackTimer.current);
    };
  }, [activateSession, navigate, successUser]);

  const clearField = (field) => {
    setErrors((current) => ({ ...current, [field]: '' }));
    setAlert(null);
  };

  const shakeCard = () => {
    setShaking(false);
    window.cancelAnimationFrame(shakeFrame.current);
    shakeFrame.current = window.requestAnimationFrame(() => {
      setShaking(true);
      window.clearTimeout(shakeTimer.current);
      shakeTimer.current = window.setTimeout(() => setShaking(false), 600);
    });
  };

  const shakeInvalidFields = (fields) => {
    setShakingFields([]);
    window.cancelAnimationFrame(fieldShakeFrame.current);
    fieldShakeFrame.current = window.requestAnimationFrame(() => {
      setShakingFields(fields);
      window.clearTimeout(fieldShakeTimer.current);
      fieldShakeTimer.current = window.setTimeout(() => setShakingFields([]), 460);
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (loginInFlight.current) return;
    setAlert(null);
    const nextErrors = {
      username: username.trim() ? '' : 'اسم المستخدم مطلوب',
      password: password ? '' : 'كلمة المرور مطلوبة',
    };
    setErrors(nextErrors);

    if (nextErrors.username || nextErrors.password) {
      shakeInvalidFields(Object.entries(nextErrors).filter(([, message]) => message).map(([field]) => field));
      (nextErrors.username ? usernameRef.current : event.currentTarget.elements.password)?.focus();
      return;
    }

    loginInFlight.current = true;
    setLoading(true);
    try {
      const user = await login(username.trim(), password, remember);
      setLoading(false);
      setSuccessUser(user);
    } catch (error) {
      loginInFlight.current = false;
      setLoading(false);
      setAlert({
        type: 'danger',
        message: error.status === 401
          ? 'بيانات الدخول غير صحيحة. تحقق من بيانات المستخدم وحاول مرة أخرى.'
          : 'تعذر الاتصال بالنظام. تأكد أن الخادم يعمل ثم حاول مرة أخرى.',
      });
      if (error.status === 401) shakeInvalidFields(['username', 'password']);
      else shakeCard();
      usernameRef.current?.focus();
      usernameRef.current?.select();
    }
  };

  return (
    <>
      <div className="app-bg" style={{ zIndex: 0 }}>
        <div className="app-bg__glow app-bg__glow--purple" />
        <div className="app-bg__glow app-bg__glow--blue" />
        <div className="app-bg__glow app-bg__glow--violet" />
      </div>
      <div className="login-page">
        <LoginIllustration />
        <main className="login-panel-right">
          <section className={`login-card${shaking ? ' login-card--shake' : ''}`} aria-labelledby="login-title">
            <div className="login-brand">
              <div className="login-brand__icon-wrap">
                <img src={store.logo || '/img/logo.png'} alt={store.name ? `شعار ${store.name}` : 'الشعار'} className="login-brand__icon" />
              </div>
              <h1 className="login-brand__name" id="login-title">{store.name || 'Apple Care'}</h1>
              <p className="login-brand__tagline">منصة إدارة المبيعات والمخزون والإكسسوارات</p>
            </div>

            {alert && (
              <div className={`alert alert--${alert.type}`} role={alert.type === 'danger' ? 'alert' : 'status'}>
                <span className="alert__icon"><AlertIcon type={alert.type} /></span>
                <div>{alert.message}</div>
              </div>
            )}

            {successUser ? (
              <div className="login-success" role="status" aria-live="polite">
                <div className="login-success__icon"><i className="fas fa-check" /></div>
                <h2 className="login-success__title"><span>{welcomeText}</span><span className="login-success__caret" aria-hidden="true" /></h2>
                <p className="login-success__subtitle">تم تسجيل الدخول بنجاح</p>
              </div>
            ) : <form
                className="login-form"
                noValidate
                onSubmit={submit}
                aria-busy={loading}
              >
                <div className={`form-group login-field-group${username ? ' has-value' : ''}${errors.username ? ' has-error' : ''}`}>
                  <label className="form-label" htmlFor="username">اسم المستخدم</label>
                  <div className={`login-input-wrap${focusedField === 'username' ? ' is-focused' : ''}${username ? ' has-value' : ''}${errors.username ? ' has-error' : ''}${shakingFields.includes('username') ? ' is-shaking' : ''}`}>
                    <input
                      type="text"
                      id="username"
                      name="username"
                      className="form-input"
                      placeholder="اسم المستخدم"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck="false"
                      dir="ltr"
                      required
                      aria-describedby="err-username"
                      aria-invalid={errors.username ? 'true' : undefined}
                      enterKeyHint="next"
                      disabled={loading}
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        clearField('username');
                      }}
                      onFocus={() => setFocusedField('username')}
                      onBlur={() => setFocusedField('')}
                      ref={usernameRef}
                    />
                    <svg className="input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></svg>
                  </div>
                  <span className={`form-error${errors.username ? '' : ' hidden'}`} id="err-username" aria-live="polite">{errors.username}</span>
                </div>

                <div className={`form-group login-field-group${password ? ' has-value' : ''}${errors.password ? ' has-error' : ''}`}>
                  <label className="form-label" htmlFor="password">كلمة المرور</label>
                  <div className={`login-input-wrap${focusedField === 'password' ? ' is-focused' : ''}${password ? ' has-value' : ''}${errors.password ? ' has-error' : ''}${shakingFields.includes('password') ? ' is-shaking' : ''}`}>
                    <input
                      type={passwordVisible ? 'text' : 'password'}
                      id="password"
                      name="password"
                      className="form-input"
                      placeholder="••••••••"
                      autoComplete="current-password"
                      dir="ltr"
                      required
                      aria-describedby="err-password"
                      aria-invalid={errors.password ? 'true' : undefined}
                      enterKeyHint="go"
                      disabled={loading}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearField('password');
                      }}
                      onFocus={() => setFocusedField('password')}
                      onBlur={() => setFocusedField('')}
                    />
                    <svg className="input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
                    <button
                      type="button"
                      className="password-toggle input-icon-left"
                      aria-label={passwordVisible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      aria-pressed={passwordVisible}
                      disabled={loading}
                      onClick={() => setPasswordVisible((visible) => !visible)}
                    >
                      <EyeIcon visible={passwordVisible} />
                    </button>
                  </div>
                  <span className={`form-error${errors.password ? '' : ' hidden'}`} id="err-password" aria-live="polite">{errors.password}</span>
                </div>

                <div className="login-options-row">
                  <label className="login-checkbox-wrap">
                    <input type="checkbox" name="remember-me" checked={remember} disabled={loading} onChange={(event) => setRemember(event.target.checked)} />
                    تذكرني
                  </label>
                  <button
                    type="button"
                    className="login-link"
                    disabled={loading}
                    onClick={() => setAlert({ type: 'info', message: 'لاستعادة بيانات الدخول، تواصل مع مسؤول النظام.' })}
                  >
                    نسيت كلمة المرور؟
                  </button>
                </div>

                <button type="submit" className={`login-btn-submit${loading ? ' is-loading' : ''}`} disabled={loading} aria-busy={loading || undefined}>
                  {loading ? (
                    <span className="login-loading-text">جاري تسجيل الدخول<span className="login-loading-dots" aria-hidden="true" /></span>
                  ) : (
                    <>
                      دخول للنظام
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6" /></svg>
                    </>
                  )}
                </button>
              </form>}
          </section>

          <div className="login-footer">
            <span className="login-version-badge">v 3.0.0 Pro</span>
            <span className="login-language">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></svg>
              العربية
            </span>
          </div>
        </main>
      </div>
    </>
  );
}
