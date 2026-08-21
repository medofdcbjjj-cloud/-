import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const ModalContext = createContext(null);

export function ModalProvider({ children }) {
  const [options, setOptions] = useState(null);
  const confirmRef = useRef(null);

  const hide = useCallback(() => setOptions(null), []);
  const show = useCallback((nextOptions) => {
    setOptions({
      confirmText: 'تأكيد',
      cancelText: 'إلغاء',
      dangerous: false,
      icon: <i className="fas fa-circle-question" />,
      ...nextOptions,
    });
  }, []);

  useEffect(() => {
    if (!options) return undefined;
    const timer = window.setTimeout(() => confirmRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [options]);

  const value = useMemo(() => ({ show, hide }), [hide, show]);
  const confirm = () => {
    const callback = options?.onConfirm;
    hide();
    callback?.();
  };

  return (
    <ModalContext.Provider value={value}>
      {children}
      <div
        id="modal-container"
        className={`modal-overlay${options ? '' : ' hidden'}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) hide();
        }}
      >
        {options && (
          <div className="modal" role="document" aria-labelledby="modal-title">
            <div className="modal__icon">{options.icon}</div>
            <h2 className="modal__title" id="modal-title">{options.title}</h2>
            <p className="modal__desc">{options.desc}</p>
            <div className="modal__actions">
              <button
                className={`btn ${options.dangerous ? 'btn--danger' : 'btn--primary'}`}
                onClick={confirm}
                ref={confirmRef}
              >
                {options.confirmText}
              </button>
              <button className="btn btn--glass" onClick={hide}>{options.cancelText}</button>
            </div>
          </div>
        )}
      </div>
    </ModalContext.Provider>
  );
}

export function useModal() {
  const context = useContext(ModalContext);
  if (!context) throw new Error('useModal must be used inside ModalProvider');
  return context;
}
