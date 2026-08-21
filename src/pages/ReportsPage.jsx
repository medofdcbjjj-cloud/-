import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';

const periods = [
  ['today', 'اليوم'],
  ['week', 'هذا الأسبوع'],
  ['month', 'هذا الشهر'],
  ['all', 'الكل'],
];
const periodLabels = Object.fromEntries(periods);

function filterByPeriod(operations, period) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(startOfDay);
  startOfWeek.setDate(startOfDay.getDate() - startOfDay.getDay());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return operations.filter((operation) => {
    const time = new Date(operation.time);
    if (period === 'today') return time >= startOfDay;
    if (period === 'week') return time >= startOfWeek;
    if (period === 'month') return time >= startOfMonth;
    return true;
  });
}

function computeReport(operations) {
  const stats = { totalRevenue: 0, totalProfit: 0, totalSales: 0, totalReturns: 0, salesCount: 0, returnCount: 0 };
  const productStats = {};
  operations.forEach((operation) => {
    const amount = operation.price * operation.qty;
    if (!productStats[operation.productId]) {
      productStats[operation.productId] = { name: operation.productName, salesQty: 0, salesRevenue: 0 };
    }
    if (operation.type === 'sale') {
      stats.totalRevenue += amount;
      stats.totalProfit += amount;
      stats.totalSales += amount;
      stats.salesCount += 1;
      productStats[operation.productId].salesQty += operation.qty;
      productStats[operation.productId].salesRevenue += amount;
    } else {
      stats.totalReturns += amount;
      stats.totalRevenue -= amount;
      stats.totalProfit -= amount;
      stats.returnCount += 1;
      productStats[operation.productId].salesRevenue -= amount;
    }
  });
  stats.profitMargin = stats.totalRevenue > 0 ? ((stats.totalProfit / stats.totalRevenue) * 100).toFixed(1) : 0;
  const productsRanking = Object.values(productStats).filter((item) => item.salesRevenue > 0).sort((a, b) => b.salesRevenue - a.salesRevenue);
  return { stats, productsRanking };
}

function ReportSkeleton() {
  return (
    <>
      <div className="reports-grid">
        {[1, 2, 3, 4].map((item) => (
          <div className="kpi-card" key={item}>
            <div className="skeleton skeleton--text" style={{ width: '40%', height: 14, marginBottom: 'var(--sp-2)' }} />
            <div className="skeleton skeleton--title" style={{ width: '60%', height: 32 }} />
            <div className="skeleton skeleton--text" style={{ width: '70%', height: 11, marginTop: 'var(--sp-3)' }} />
          </div>
        ))}
      </div>
      <div className="reports-grid" style={{ marginTop: 'var(--sp-6)' }}>
        <div className="glass-card" style={{ gridColumn: '1/-1' }}><div className="card-body">
          {[1, 2, 3, 4].map((item) => <div className="skeleton skeleton--row" style={{ marginBottom: 'var(--sp-2)' }} key={item} />)}
        </div></div>
      </div>
    </>
  );
}

export default function ReportsPage() {
  const [period, setPeriod] = useState('today');
  const emptyReport = { stats: { totalRevenue: 0, totalProfit: 0, totalSales: 0, totalReturns: 0, supplierPayments: 0, totalAfterSupplierPayments: 0, salesCount: 0, returnCount: 0, profitMargin: 0 }, productsRanking: [] };
  const [source, setSource] = useState({ status: 'loading', report: emptyReport });
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setSource((current) => ({ ...current, status: 'loading' }));
    try {
      const report = await api.getReport(period);
      if (requestId.current === currentRequest) setSource({ status: 'ready', report });
    } catch {
      if (requestId.current === currentRequest) setSource({ status: 'error', report: emptyReport });
    }
  }, [period]);
  useEffect(() => {
    load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  const report = source.report;
  const hasOperations = report.stats.salesCount + report.stats.returnCount > 0;
  const periodLabel = periodLabels[period];
  const maxRevenue = Math.max(...report.productsRanking.map((item) => item.salesRevenue), 1);

  const kpis = [
    ['var(--primary)', 'var(--primary-dim)', 'var(--primary-hover)', 'fa-sack-dollar', 'الإجمالي بعد الموردين', api.formatPrice(report.stats.totalAfterSupplierPayments), `${periodLabel} • بعد خصم مبالغ الموردين`, 'neutral'],
    ['var(--success)', 'var(--success-dim)', 'var(--success)', 'fa-arrow-trend-up', 'صافي البيع', api.formatPrice(Math.max(0, report.stats.totalProfit)), 'المبيعات بعد خصم المرتجعات', 'success'],
    ['var(--accent)', 'var(--accent-dim)', 'var(--accent)', 'fa-shopping-bag', 'إجمالي المبيعات', api.formatPrice(report.stats.totalSales), `${report.stats.salesCount} فاتورة مبيعات`, 'neutral'],
    ['var(--danger)', 'var(--danger-dim)', 'var(--danger)', 'fa-arrow-rotate-left', 'المرتجعات', api.formatPrice(report.stats.totalReturns), `${report.stats.returnCount} عملية مرتجع`, 'down'],
    ['var(--warning)', 'var(--warning-dim)', 'var(--warning)', 'fa-truck-field', 'مبالغ الموردين', api.formatPrice(report.stats.supplierPayments), 'مبالغ مخصومة من الإجمالي', 'down'],
  ];

  return (
    <div className="page-enter reports-page">
      <div className="page-header">
        <div><h1 className="page-title">التقارير والإحصائيات</h1><div className="page-subtitle">نظرة شاملة على الأداء والمبيعات</div></div>
        <div className="reports-period-tabs">
          {periods.map(([value, label]) => <button className={`period-tab${period === value ? ' active' : ''}`} onClick={() => { if (value === period) load(); else setPeriod(value); }} key={value}>{label}</button>)}
        </div>
      </div>

      {source.status === 'loading' && <ReportSkeleton />}
      {source.status === 'error' && (
        <div className="alert alert--danger">
          <i className="fas fa-exclamation-triangle alert__icon" />
          <div><div className="alert__title">فشل تحميل بيانات التقارير</div><div className="alert__desc">تأكد من الاتصال وجرب مرة أخرى.</div></div>
          <button className="btn btn--primary" onClick={load}>إعادة المحاولة</button>
        </div>
      )}
      {source.status === 'ready' && (
        <>
          <div className="reports-grid">
            {kpis.map(([glow, bg, color, icon, label, value, trend, trendClass]) => (
              <div className="kpi-card" key={label}>
                <div className="kpi-card__glow" style={{ background: glow }} />
                <div className="kpi-card__icon" style={{ background: bg, color }}><i className={`fas ${icon}`} /></div>
                <div className="kpi-card__label">{label}</div><div className="kpi-card__value">{value}</div>
                <div className={`kpi-card__trend kpi-card__trend--${trendClass}`}>{trend}</div>
              </div>
            ))}
          </div>
          <div className="reports-grid" style={{ marginTop: 'var(--sp-6)' }}>
            {!hasOperations ? (
              <div className="glass-card grid-span-full"><div className="card-body table-empty">
                <div className="table-empty__icon"><i className="fas fa-chart-bar" style={{ opacity: 0.5 }} /></div>
                <div className="table-empty__title">لا توجد بيانات للفترة المحددة</div>
                <div className="table-empty__desc">لم يتم تسجيل أي مبيعات أو مرتجعات في هذه الفترة</div>
              </div></div>
            ) : (
              <>
                <div className="glass-card grid-span-full">
                  <div className="card-header"><h2 className="card-title">أعلى المنتجات مبيعاً (إيرادات)</h2></div>
                  <div className="card-body report-chart-body">
                    <div className="report-bars">
                      {report.productsRanking.length === 0 && <div className="report-chart-empty">لا توجد بيانات كافية للرسم البياني</div>}
                      {report.productsRanking.slice(0, 7).map((item) => (
                        <div className="report-bar-item" title={item.name} key={item.name}>
                          <div className="report-bar-value">{api.formatPrice(item.salesRevenue)}</div>
                          <div className="report-bar-track"><div className="report-bar-fill" style={{ height: Math.max(10, (item.salesRevenue / maxRevenue) * 160) }} /></div>
                          <div className="report-bar-label">{item.name}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="glass-card grid-span-full">
                  <div className="card-header"><h2 className="card-title">تفاصيل الإيرادات</h2></div>
                  <div className="table-container table-container--card-footer">
                    <table className="table">
                      <thead><tr><th>#</th><th>المنتج</th><th className="col-num">الإيرادات</th><th className="col-num">الكمية المباعة</th></tr></thead>
                      <tbody>
                        {report.productsRanking.slice(0, 5).map((item, index) => (
                          <tr key={item.name}><td className="rank-cell">#{index + 1}</td><td className="table-primary-cell">{item.name}</td><td className="num-cell table-accent-cell">{api.formatPrice(item.salesRevenue)}</td><td className="num-cell">{item.salesQty}</td></tr>
                        ))}
                        {report.productsRanking.length === 0 && <tr><td colSpan="4" style={{ textAlign: 'center' }}>لا توجد مبيعات</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
