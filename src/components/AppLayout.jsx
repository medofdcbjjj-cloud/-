import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import AppBackground from './AppBackground.jsx';
import CommandPalette from './CommandPalette.jsx';
import WhatsappIcon from './WhatsappIcon.jsx';
import { useAuth } from './AuthProvider.jsx';
import { useModal } from './ModalProvider.jsx';

const dockItems = [
  { path: '/dashboard', label: 'الرئيسية', icon: 'fa-home' },
  { path: '/products', label: 'المنتجات والمخزون', icon: 'fa-box-open' },
  { path: '/operations', label: 'العمليات والمبيعات', icon: 'fa-receipt' },
  { path: '/credit', label: 'الآجل', icon: 'fa-book-open' },
  { path: '/suppliers', label: 'الموردون والمصروفات', icon: 'fa-truck-field' },
  { divider: true },
  { path: '/reports', label: 'التقارير', icon: 'fa-chart-line' },
  { path: '/whatsapp', label: 'ربط واتساب', whatsapp: true },
  { path: '/settings', label: 'الإعدادات', icon: 'fa-cog' },
];

export default function AppLayout({
  children,
  path,
  navigate,
  onLowStock,
  onProductSelect,
}) {
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [store, setStore] = useState({ name: '', logo: null });
  const { logout } = useAuth();
  const modal = useModal();
  const closeCommandPalette = useCallback(() => setCommandPaletteOpen(false), []);

  useEffect(() => {
    let active = true;
    api.getSettings().then((settings) => {
      if (!active) return;
      const saved = settings?.store || {};
      const name = saved.name || settings?.shopName || '';
      setStore({ name, logo: saved.logo || null });
      if (name) document.title = `${name} — لوحة التحكم`;
    }).catch(() => {
      // Fall back to the built-in branding when settings cannot be loaded.
      document.title = 'لوحة التحكم';
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api.getProducts().then((products) => {
      if (active) setLowStockCount(products.filter((product) => product.qty <= product.minQty).length);
    }).catch(() => {
      if (active) setLowStockCount(0);
    });
    return () => {
      active = false;
    };
  }, [path]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((isOpen) => !isOpen);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const openAccount = () => modal.show({
    icon: <i className="fas fa-user" />,
    title: 'حساب المستخدم',
    desc: 'أنت مسجل الدخول حالياً باسم admin.',
    confirmText: 'فتح الإعدادات',
    cancelText: 'إغلاق',
    onConfirm: () => navigate('/settings'),
  });

  const confirmLogout = () => modal.show({
    icon: <i className="fas fa-sign-out-alt" />,
    title: 'تسجيل الخروج',
    desc: 'هل تريد تسجيل الخروج من النظام؟',
    confirmText: 'تسجيل الخروج',
    cancelText: 'إلغاء',
    dangerous: true,
    onConfirm: logout,
  });

  return (
    <>
      <AppBackground />
      <div className="app-layout">
        <header className="topbar">
          <a className="topbar__brand" href="#/dashboard">
            <img src={store.logo || '/img/logo.png'} alt={store.name ? `شعار ${store.name}` : 'الشعار'} className="topbar__logo" />
            <span className="topbar__name">{store.name || 'Apple Care'}</span>
          </a>

          <div className="topbar__search">
            <i className="fas fa-search topbar__search-icon" />
            <input
              type="text"
              className="topbar__search-input"
              placeholder="بحث عام (المنتجات، العملاء، الطلبات...)"
              autoComplete="off"
              onFocus={(event) => {
                event.target.blur();
                setCommandPaletteOpen(true);
              }}
            />
            <div className="topbar__search-kbd"><kbd>Ctrl</kbd><kbd>K</kbd></div>
          </div>

          <div className="topbar__actions">
            <button
              className="topbar__icon-btn"
              title="تنبيهات المخزون"
              aria-label="عرض تنبيهات المخزون"
              onClick={() => onLowStock?.()}
            >
              <i className="fas fa-bell" />
              {lowStockCount > 0 && <span className="badge" style={{ display: 'flex' }}>{lowStockCount}</span>}
            </button>
            <button className="topbar__avatar" type="button" title="حساب المستخدم" aria-label="فتح حساب المستخدم" onClick={openAccount}>
              AC
            </button>
            <button
              className="topbar__icon-btn"
              type="button"
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              onClick={confirmLogout}
              style={{ color: 'var(--danger)' }}
            >
              <i className="fas fa-sign-out-alt" />
            </button>
          </div>
        </header>

        <main id="main-content" className="main-content">{children}</main>

        <nav className="dock">
          {dockItems.map((item, index) => (
            item.divider
              ? <div className="dock__divider" key={`divider-${index}`} />
              : (
                <button
                  className={`dock__item${path.startsWith(item.path) ? ' active' : ''}`}
                  onClick={() => navigate(item.path)}
                  aria-label={item.label}
                  key={item.path}
                >
                  {item.whatsapp ? <WhatsappIcon /> : <i className={`fas ${item.icon}`} />}
                  <span className="dock__tooltip">{item.label}</span>
                </button>
              )
          ))}
        </nav>

        <CommandPalette
          isOpen={commandPaletteOpen}
          onClose={closeCommandPalette}
          onNavigate={navigate}
          onProductSelect={onProductSelect}
        />
      </div>
    </>
  );
}
