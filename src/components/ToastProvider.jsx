import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const ToastContext = createContext(null);
const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const close = useCallback((id) => {
    const activeTimer = timers.current.get(id);
    if (activeTimer) window.clearTimeout(activeTimer);
    setToasts((items) => items.map((item) => (
      item.id === id ? { ...item, exiting: true } : item
    )));
    const removalTimer = window.setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
      timers.current.delete(id);
    }, 350);
    timers.current.set(id, removalTimer);
  }, []);

  const show = useCallback((message, type = 'info', duration = 4000) => {
    const id = crypto.randomUUID();
    setToasts((items) => [...items, { id, message, type, exiting: false }]);
    if (duration > 0) {
      const timer = window.setTimeout(() => close(id), duration);
      timers.current.set(id, timer);
    }
    return id;
  }, [close]);

  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
  }, []);

  const value = useMemo(() => ({
    show,
    success: (message, duration) => show(message, 'success', duration),
    error: (message, duration) => show(message, 'error', duration),
    warning: (message, duration) => show(message, 'warning', duration),
    info: (message, duration) => show(message, 'info', duration),
  }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div id="toast-container" className="toast-container" aria-live="polite">
        {toasts.map((toast) => (
          <div
            className={`toast toast--${toast.type}${toast.exiting ? ' toast--exit' : ''}`}
            role="alert"
            key={toast.id}
          >
            <span className="toast__icon">{icons[toast.type] || icons.info}</span>
            <span className="toast__msg">{toast.message}</span>
            <button className="toast__close" aria-label="إغلاق" onClick={() => close(toast.id)}>✕</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
