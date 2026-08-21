import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';

const commands = [
  { id: 'nav-dashboard', label: 'الذهاب إلى الرئيسية', icon: 'fa-home', type: 'navigation', path: '/dashboard' },
  { id: 'nav-products', label: 'إدارة المنتجات', icon: 'fa-box', type: 'navigation', path: '/products' },
  { id: 'nav-inventory', label: 'عرض المخزون', icon: 'fa-layer-group', type: 'navigation', path: '/inventory' },
  { id: 'nav-operations', label: 'العمليات والمبيعات', icon: 'fa-receipt', type: 'navigation', path: '/operations' },
  { id: 'nav-reports', label: 'عرض التقارير', icon: 'fa-chart-pie', type: 'navigation', path: '/reports' },
  { id: 'nav-suppliers', label: 'الموردون والمصروفات', icon: 'fa-truck-field', type: 'navigation', path: '/suppliers' },
  { id: 'nav-whatsapp', label: 'ربط واتساب', icon: 'fa-comment-dots', type: 'navigation', path: '/whatsapp' },
  { id: 'nav-settings', label: 'الإعدادات', icon: 'fa-cog', type: 'navigation', path: '/settings' },
  { id: 'action-add-product', label: 'إضافة منتج جديد', icon: 'fa-plus', type: 'action', path: '/products/new' },
];

const typeLabels = {
  navigation: 'أوامر النظام',
  action: 'إجراءات سريعة',
  product: 'المنتجات',
};

export default function CommandPalette({ isOpen, onClose, onNavigate, onProductSelect }) {
  const [query, setQuery] = useState('');
  const [products, setProducts] = useState([]);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const inputRef = useRef(null);
  const focusedItemRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    api.getProducts().then((items) => {
      if (active) setProducts(items);
    }).catch(() => {
      if (active) setProducts([]);
    });
    setQuery('');
    setFocusedIndex(0);
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const items = useMemo(() => {
    if (!query.trim()) return commands;
    const normalizedQuery = query.trim().toLowerCase();
    const productItems = products.map((product) => ({
      id: `prod-${product.id}`,
      label: product.name,
      icon: 'fa-box-open',
      badge: product.code,
      type: 'product',
      productId: product.id,
    }));
    return [...commands, ...productItems].filter((item) => (
      item.label.toLowerCase().includes(normalizedQuery)
      || item.badge?.toLowerCase().includes(normalizedQuery)
    ));
  }, [products, query]);

  useEffect(() => {
    setFocusedIndex(0);
  }, [query]);

  useEffect(() => {
    focusedItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [focusedIndex]);

  const execute = useCallback((item) => {
    if (!item) return;
    onClose();
    if (item.productId) {
      onNavigate('/products');
      onProductSelect?.(item.productId);
    } else {
      onNavigate(item.path);
    }
  }, [onClose, onNavigate, onProductSelect]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedIndex((index) => items.length ? (index + 1) % items.length : 0);
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedIndex((index) => items.length ? (index - 1 + items.length) % items.length : 0);
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        execute(items[focusedIndex]);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [execute, focusedIndex, isOpen, items, onClose]);

  if (!isOpen) return null;

  let currentType = null;
  return (
    <div className="cmd-overlay" onMouseDown={onClose}>
      <div className="cmd-palette" onMouseDown={(event) => event.stopPropagation()}>
        <div className="cmd-input-wrap">
          <i className="fas fa-search cmd-input-icon" />
          <input
            className="cmd-input"
            placeholder="ابحث عن منتج، أو أمر، أو تقرير..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            ref={inputRef}
          />
        </div>
        <div className="cmd-results">
          {items.length === 0 && (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--fs-sm)' }}>
              لا توجد نتائج مطابقة
            </div>
          )}
          {items.map((item, index) => {
            const showGroup = item.type !== currentType;
            currentType = item.type;
            return (
              <div key={item.id}>
                {showGroup && <div className="cmd-group-label">{typeLabels[item.type]}</div>}
                <div
                  className={`cmd-item${index === focusedIndex ? ' focused' : ''}`}
                  onClick={() => execute(item)}
                  onMouseEnter={() => setFocusedIndex(index)}
                  ref={index === focusedIndex ? focusedItemRef : null}
                >
                  <div className="cmd-item__icon"><i className={`fas ${item.icon}`} /></div>
                  <div className="cmd-item__label">{item.label}</div>
                  {item.badge && <div className="cmd-item__kbd">{item.badge}</div>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="cmd-footer">
          <div className="cmd-footer-hint">استخدم <kbd>↑</kbd> <kbd>↓</kbd> للتنقل</div>
          <div className="cmd-footer-hint">استخدم <kbd>Enter</kbd> للاختيار</div>
          <div className="cmd-footer-hint" style={{ marginRight: 'auto' }}>استخدم <kbd>Esc</kbd> للإغلاق</div>
        </div>
      </div>
    </div>
  );
}
