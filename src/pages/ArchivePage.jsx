import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useModal } from '../components/ModalProvider.jsx';
import { TableSkeleton } from '../components/Skeletons.jsx';

function ArchiveRow({ product, onRestored }) {
  const modal = useModal();
  const [busy, setBusy] = useState(false);
  const restored = (product.isRestored);

  const restore = () => {
    modal.show({
      title: 'استعادة المنتج',
      desc: `هل تريد استعادة "${product.name}" (${product.code})؟ سيظهر مجددًا في المنتجات والمخزون مع بياناته السابقة.`,
      confirmText: 'استعادة',
      dangerous: false,
      icon: <i className="fas fa-rotate-left" />,
      onConfirm: async () => {
        setBusy(true);
        try {
          await api.restoreProduct(product.id);
          onRestored?.();
        } catch {
          setBusy(false);
        }
      },
    });
  };

  return (
    <div className={`archive-row${restored ? ' archive-row--restored' : ''}`}>
      <div className="archive-row__icon"><i className="fas fa-box-archive" /></div>
      <div className="archive-row__info">
        <div className="archive-row__name" title={product.name}>{product.name}</div>
        <div className="archive-row__sku"><i className="fas fa-barcode" style={{ marginLeft: 4, opacity: 0.5 }} />{product.code}</div>
      </div>
      <div className="archive-row__meta">
        <div className="archive-row__label">تاريخ الأرشفة</div>
        <div className="archive-row__value">{product.archivedAt ? new Date(product.archivedAt).toLocaleDateString('ar') : '—'}</div>
      </div>
      <div className="archive-row__meta">
        <div className="archive-row__label">الصالحية</div>
        <div className="archive-row__value">
          {product.daysRemaining === null || product.daysRemaining === undefined
            ? '—'
            : product.daysRemaining === 0
              ? 'ينتظر الحذف النهائي'
              : `سيتم الحذف النهائي بعد ${product.daysRemaining} يوم`}
        </div>
      </div>
      <button className="btn btn--glass archive-row__action" onClick={restore} disabled={busy}>
        <i className="fas fa-undo" /> استعادة المنتج
      </button>
    </div>
  );
}

export default function ArchivePage({ navigate }) {
  const [state, setState] = useState({ status: 'loading', archived: [] });
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading', archived: [] });
    api.getArchivedProducts().then((archived) => {
      if (active) setState({ status: 'ready', archived });
    }).catch(() => {
      if (active) setState({ status: 'error', archived: [] });
    });
    return () => { active = false; };
  }, [reloadKey]);

  return (
    <div className="page-enter">
      <div className="page-header">
        <div><h1 className="page-title">المنتجات المؤرشفة</h1><div className="page-subtitle">المنتجات المحذوفة ضمن فترة الاستبقاء (30 يومًا)</div></div>
        <button className="btn btn--primary" onClick={() => navigate('/products')}><i className="fas fa-box-open" /> العودة للمنتجات</button>
      </div>
      <div className="archive-list">
        {state.status === 'loading' && <div className="glass-card"><TableSkeleton rows={6} columns={4} /></div>}
        {state.status === 'error' && <div className="alert alert--danger" style={{ justifyContent: 'center' }}><i className="fas fa-exclamation-circle alert__icon" />فشل في تحميل المنتجات المؤرشفة</div>}
        {state.status === 'ready' && state.archived.length === 0 && (
          <div className="page-loading">
            <i className="fas fa-box-archive" style={{ fontSize: 48, color: 'var(--text-dim)', marginBottom: 'var(--sp-4)' }} />
            <div style={{ color: 'var(--text-secondary)' }}>لا توجد منتجات مؤرشفة حاليًا</div>
          </div>
        )}
        {state.status === 'ready' && state.archived.length > 0 && state.archived.map((product) => (
          <ArchiveRow product={product} key={product.id} onRestored={reload} />
        ))}
      </div>
    </div>
  );
}
