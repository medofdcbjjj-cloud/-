import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';

function DashboardSkeleton() {
  return (
    <>
      <div className="summary-grid">
        {[1, 2, 3, 4].map((item) => (
          <div className="kpi-card" key={item}>
            <div className="skeleton skeleton--text" style={{ width: '40%', height: 14, marginBottom: 'var(--sp-2)' }} />
            <div className="skeleton skeleton--title" style={{ width: '60%', height: 32 }} />
            <div className="skeleton skeleton--text" style={{ width: '70%', height: 11, marginTop: 'var(--sp-3)' }} />
          </div>
        ))}
      </div>
      <div className="glass-card operations-section">
        <div className="card-header"><h2 className="card-title">آخر العمليات</h2></div>
        <div className="card-body" style={{ padding: 0 }}>
          <div style={{ padding: 'var(--sp-4)' }}>
            {[1, 2, 3, 4].map((item) => <div className="skeleton skeleton--row" style={{ marginBottom: 'var(--sp-2)' }} key={item} />)}
          </div>
        </div>
      </div>
    </>
  );
}

function Sparkline({ color }) {
  return (
    <svg className="sparkline" viewBox="0 0 100 30" preserveAspectRatio="none">
      <path d="M0,30 Q10,20 20,25 T40,15 T60,20 T80,5 T100,10 L100,30 Z" fill={color} stroke="none" />
      <path d="M0,30 Q10,20 20,25 T40,15 T60,20 T80,5 T100,10" fill="none" stroke={color} strokeWidth="2" strokeOpacity="0.8" />
    </svg>
  );
}

function DashboardContent({ stats, operations }) {
  const positiveProfit = stats.todayProfit >= 0;
  const cards = [
    {
      glow: 'var(--primary)', iconBg: 'var(--primary-dim)', iconColor: 'var(--primary-hover)', icon: 'fa-wallet',
      label: 'إجمالي اليوم بعد الموردين', value: api.formatPrice(stats.todayTotalAfterSuppliers),
      trend: stats.todaySupplierPayments > 0 ? `خُصم ${api.formatPrice(stats.todaySupplierPayments)} للموردين` : `${stats.todaySalesCount} عملية بيع اليوم`, trendClass: stats.todaySupplierPayments > 0 ? 'down' : 'neutral', spark: 'var(--primary-glow)',
    },
    {
      glow: positiveProfit ? 'var(--success)' : 'var(--warning)',
      iconBg: positiveProfit ? 'var(--success-dim)' : 'var(--warning-dim)',
      iconColor: positiveProfit ? 'var(--success)' : 'var(--warning)', icon: 'fa-chart-line',
      label: 'صافي بيع اليوم', value: api.formatPrice(Math.abs(stats.todayProfit)),
      trend: 'المبيعات بعد خصم المرتجعات', trendClass: positiveProfit ? 'up' : 'down',
      trendIcon: positiveProfit ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down',
      spark: positiveProfit ? 'var(--success-glow)' : 'var(--warning-glow)',
    },
    {
      glow: 'var(--accent)', iconBg: 'var(--accent-dim)', iconColor: 'var(--accent)', icon: 'fa-box-open',
      label: 'إجمالي المنتجات', value: stats.totalProducts,
      trend: stats.outOfStockCount > 0 ? `${stats.outOfStockCount} نفد مخزونه` : 'جميعها متوفرة',
      trendClass: 'neutral', spark: 'var(--accent-glow)',
    },
    {
      glow: stats.lowStockCount > 0 ? 'var(--warning)' : 'var(--success)',
      iconBg: stats.lowStockCount > 0 ? 'var(--warning-dim)' : 'var(--success-dim)',
      iconColor: stats.lowStockCount > 0 ? 'var(--warning)' : 'var(--success)', icon: 'fa-exclamation-triangle',
      label: 'تنبيهات المخزون', value: stats.lowStockCount,
      trend: stats.lowStockCount > 0 ? 'منتجات تحتاج تعبئة' : 'المخزون جيد ✓',
      trendClass: stats.lowStockCount > 0 ? 'warning' : 'neutral',
    },
  ];

  return (
    <>
      <div className="summary-grid">
        {cards.map((card) => (
          <div className="kpi-card" key={card.label}>
            <div className="kpi-card__glow" style={{ background: card.glow }} />
            <div className="kpi-card__icon" style={{ background: card.iconBg, color: card.iconColor }}><i className={`fas ${card.icon}`} /></div>
            <div className="kpi-card__label">{card.label}</div>
            <div className="kpi-card__value">{card.value}</div>
            <div className={`kpi-card__trend kpi-card__trend--${card.trendClass}`}>
              {card.trendIcon && <i className={`fas ${card.trendIcon}`} />} {card.trend}
            </div>
            {card.spark && <Sparkline color={card.spark} />}
          </div>
        ))}
      </div>

      <div className="glass-card operations-section">
        <div className="card-header">
          <h2 className="card-title">آخر العمليات</h2>
          {operations.length > 0 && <span className="badge badge--neutral">{operations.length} عمليات مؤخراً</span>}
        </div>
        {operations.length === 0 ? (
          <div className="card-body table-empty">
            <div className="table-empty__icon"><i className="fas fa-clipboard-list" /></div>
            <div className="table-empty__title">لا توجد عمليات بعد</div>
            <div className="table-empty__desc">ستظهر هنا عمليات البيع والمرتجع عند إجرائها عبر بوت واتساب</div>
          </div>
        ) : (
          <div className="table-container" style={{ border: 'none', borderRadius: 0, borderBottomLeftRadius: 'var(--r-2xl)', borderBottomRightRadius: 'var(--r-2xl)' }}>
            <table className="table" aria-label="آخر العمليات">
              <thead><tr><th>المنتج</th><th>النوع</th><th className="col-num">الكمية</th><th className="col-num">السعر</th><th>الوقت</th></tr></thead>
              <tbody>
                {operations.map((operation) => (
                  <tr key={operation.id}>
                    <td style={{ fontWeight: 'var(--fw-semi)', color: 'var(--text-primary)' }}>{operation.productName}</td>
                    <td>
                      <span className={`badge badge--${operation.type === 'sale' ? 'success' : 'warning'}`}>
                        <i className={`fas fa-arrow-${operation.type === 'sale' ? 'up' : 'down'}`} style={{ marginLeft: 4 }} />
                        {operation.type === 'sale' ? 'بيع' : 'مرتجع'}
                      </span>
                    </td>
                    <td className="num-cell" style={{ fontWeight: 'var(--fw-medium)' }}>{operation.qty}</td>
                    <td className="num-cell" style={{ fontWeight: 'var(--fw-bold)', color: 'var(--text-primary)' }}>{api.formatPrice(operation.price)}</td>
                    <td style={{ color: 'var(--text-dim)', fontSize: 'var(--fs-xs)' }}><i className="far fa-clock" style={{ marginLeft: 4 }} />{api.formatTime(operation.time)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

export default function DashboardPage() {
  const [state, setState] = useState({ status: 'loading', stats: null, operations: [] });
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setState((current) => current.status === 'loading' ? current : { ...current, status: 'loading' });
    try {
      const [stats, operations] = await Promise.all([api.getDashboardStats(), api.getRecentOperations(8)]);
      if (requestId.current === currentRequest) setState({ status: 'ready', stats, operations });
    } catch {
      if (requestId.current === currentRequest) setState({ status: 'error', stats: null, operations: [] });
    }
  }, []);

  useEffect(() => {
    load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  return (
    <div className="page-enter dashboard-page">
      <div className="page-header">
        <div><h1 className="page-title">نظرة عامة</h1><div className="page-subtitle">ملخص الأداء والمخزون لليوم</div></div>
      </div>
      {state.status === 'loading' && <DashboardSkeleton />}
      {state.status === 'ready' && <DashboardContent stats={state.stats} operations={state.operations} />}
      {state.status === 'error' && (
        <div className="page-loading">
          <div className="alert alert--danger">
            <i className="fas fa-exclamation-circle alert__icon" />
            <div><div className="alert__title">فشل تحميل البيانات</div><div className="alert__desc">حدث خطأ غير متوقع أثناء تحميل لوحة التحكم.</div></div>
          </div>
          <button className="btn btn--primary" onClick={load}><i className="fas fa-rotate-right" /> إعادة المحاولة</button>
        </div>
      )}
    </div>
  );
}
