export default function NotFound({ path, navigate }) {
  return (
    <div className="page-enter not-found-page">
      <div className="empty-state glass-card">
        <div className="empty-state__icon"><i className="fas fa-compass" /></div>
        <h1 className="empty-state__title">الصفحة غير موجودة</h1>
        <p className="empty-state__desc">تعذّر العثور على المسار <span className="num">{path}</span></p>
        <button className="btn btn--primary" onClick={() => navigate('/dashboard')}>
          <i className="fas fa-home" /> العودة إلى الرئيسية
        </button>
      </div>
    </div>
  );
}
