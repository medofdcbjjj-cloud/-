import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';

const FIELD_OPTIONS = [
  { key: 'name', label: 'الاسم' },
  { key: 'code', label: 'الباركود / الكود' },
  { key: 'category', label: 'التصنيف' },
  { key: 'quantity', label: 'الكمية' },
  { key: 'minQty', label: 'الحد الأدنى' },
  { key: 'price', label: 'سعر البيع' },
  { key: 'buyPrice', label: 'سعر الشراء' },
];

function downloadBase64Xlsx(filename, base64) {
  const bytes = atob(base64);
  const buffer = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) buffer[index] = bytes.charCodeAt(index);
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function ProductImportDrawer({ onClose, onImported }) {
  const [closing, setClosing] = useState(false);
  const [stage, setStage] = useState('upload'); // upload | map | preview | importing | done
  const [parseResult, setParseResult] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [defaultCategoryId, setDefaultCategoryId] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef(null);

  const statusBadge = (status) => ({
    insert: 'badge--success',
    existing: 'badge--neutral',
    duplicate: 'badge--warning',
    invalid: 'badge--danger',
  }[status] || 'badge--neutral');

  const statusLabel = (status) => ({
    insert: 'إضافة',
    existing: 'موجود',
    duplicate: 'مكرر',
    invalid: 'غير صالح',
  }[status] || status);

  const handleFile = (file) => {
    setError('');
    setStage('upload');
    setBusy(true);
    api.analyzeProductImport(file).then((data) => {
      setParseResult(data);
      setDefaultCategoryId('');
      setStage('map');
    }).catch((reason) => {
      setError(reason?.message || 'تعذر قراءة الملف');
    }).finally(() => setBusy(false));
  };

  const handlePreview = () => {
    setBusy(true);
    setError('');
    api.previewProductImport({
      token: parseResult.token,
      mapping: parseResult.suggestedMapping,
      defaultCategoryId: defaultCategoryId || undefined,
    }).then((data) => {
      setPreview(data);
      setStage('preview');
    }).catch((reason) => setError(reason?.message || 'فشل المعاينة')).finally(() => setBusy(false));
  };

  const handleCommit = (updateExisting) => {
    setBusy(true);
    setError('');
    api.commitProductImport({
      token: parseResult.token,
      mapping: parseResult.suggestedMapping,
      defaultCategoryId: defaultCategoryId || undefined,
      strategy: { updateExisting },
    }).then((data) => {
      setResult(data);
      setStage('done');
      onImported?.();
    }).catch((reason) => setError(reason?.message || 'فشل تنفيذ الاستيراد')).finally(() => setBusy(false));
  };

  const handleCancel = () => {
    if (parseResult?.token) api.cancelProductImport({ token: parseResult.token }).catch(() => {});
    setClosing(true);
    window.setTimeout(onClose, 250);
  };

  const sheetPreviewHeader = (field) => {
    const index = parseResult?.suggestedMapping?.[field];
    if (index === null || index === undefined) return '—';
    return parseResult?.headers?.[index] || `العمود ${index + 1}`;
  };

  const summaryBox = (summary) => (
    <div className="kpi-card" style={{ padding: 'var(--sp-3)', background: 'var(--bg-glass)', marginBottom: 'var(--sp-4)' }}>
      <div style={{ display: 'flex', gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
        {[
          ['إجمالي', summary.total, '--neutral'],
          ['إضافة', summary.insert, '--success'],
          ['موجود', summary.existing, '--neutral'],
          ['مكرر', summary.duplicate, '--warning'],
          ['غير صالح', summary.invalid, '--danger'],
        ].map(([label, value, tone]) => (
          <div key={label} style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 'var(--fw-bold)', color: `var(--${tone === '--neutral' ? 'text-primary' : tone.slice(2)})` }}>{value}</div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{label}</div>
          </div>
        ))}
      </div>
    </div>
  );

  const close = () => handleCancel();

  return (
    <div className="drawer-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="drawer" style={{ maxWidth: 760 }} onMouseDown={(event) => event.stopPropagation()}>
        <div className="drawer__header">
          <h2 className="drawer__title">استيراد منتجات من Excel</h2>
          <button className="drawer__close" aria-label="إغلاق" onClick={close}><i className="fas fa-times" /></button>
        </div>
        <div className="drawer__body">
          {error && <div className="alert alert--danger" style={{ marginBottom: 'var(--sp-4)' }}><i className="fas fa-exclamation-circle alert__icon" /><div><div className="alert__title">خطأ</div><div className="alert__desc">{error}</div></div></div>}

          {stage === 'upload' && (
            <div style={{ textAlign: 'center' }}>
              <div className="glass-card" style={{ padding: 'var(--sp-6)', background: 'var(--bg-glass)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-4)' }}>
                <i className="fas fa-file-excel" style={{ fontSize: 56, color: 'var(--primary-hover)', opacity: 0.7 }} />
                <p style={{ color: 'var(--text-secondary)' }}>اختر ملف Excel (.xlsx) أو CSV لاستيراد المنتجات. ستُقرأ القائمة تلقائيًا مع اقتراح ربط الأعمدة.</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv"
                  style={{ display: 'none' }}
                  onChange={(event) => { const file = event.target.files?.[0]; if (file) handleFile(file); }}
                />
                <button className="btn btn--primary" onClick={() => fileInputRef.current?.click()} disabled={busy}>
                  {busy ? <><span className="btn-spinner" /> جاري القراءة...</> : <><i className="fas fa-upload" /> اختيار الملف</>}
                </button>
              </div>
            </div>
          )}

          {stage === 'map' && parseResult && (
            <div>
              <div className="alert alert--info" style={{ marginBottom: 'var(--sp-4)' }}>
                <i className="fas fa-info-circle alert__icon" /><div><div className="alert__title">تمت قراءة الملف</div><div className="alert__desc">{parseResult.filename} — {parseResult.rowCount} صف بيانات</div></div>
              </div>
              <div className="form-group" style={{ marginBottom: 'var(--sp-4)' }}>
                <label className="form-label">التصنيف الافتراضي (للمنتجات بدون تصنيف محدد)</label>
                <select className="form-select" value={defaultCategoryId} onChange={(event) => setDefaultCategoryId(event.target.value)}>
                  <option value="">— بدون تصنيف افتراضي —</option>
                  {parseResult.categories.map((category) => <option value={category.id} key={category.id}>{category.label}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 'var(--sp-4)' }}>
                <label className="form-label">ربط الأعمدة تلقائيًا (قابل للتعديل من الملف المصدر)</label>
                <div className="table-container table-container--flush" style={{ maxHeight: 260, overflow: 'auto' }}>
                  <table className="table">
                    <thead><tr><th>الحقل</th><th>العمود المكتشف</th></tr></thead>
                    <tbody>
                      {FIELD_OPTIONS.map((field) => (
                        <tr key={field.key}>
                          <td className="table-primary-cell">{field.label}</td>
                          <td className="table-meta-cell">{sheetPreviewHeader(field.key)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="form-error" style={{ marginTop: 6 }}>إذا كان العمود المكتشف غير صحيح، عدّل ملف Excel أو أرسل التصحيحات يدويًا لاحقًا.</p>
              </div>
              <button className="btn btn--primary" onClick={handlePreview} disabled={busy}>
                {busy ? <><span className="btn-spinner" /> جاري التحقق...</> : <><i className="fas fa-eye" /> معاينة النتائج</>}
              </button>
              <button className="btn btn--glass" onClick={close} style={{ marginLeft: 'var(--sp-2)' }}>إلغاء</button>
            </div>
          )}

          {stage === 'preview' && preview && (
            <div>
              {summaryBox(preview.summary)}
              <div className="table-container table-container--flush" style={{ maxHeight: 320, overflow: 'auto' }}>
                <table className="table">
                  <thead><tr><th>صف</th><th>الاسم</th><th>الباركود</th><th>التصنيف</th><th>الكمية</th><th>سعر البيع</th><th>الحالة</th></tr></thead>
                  <tbody>
                    {preview.preview.map((row) => (
                      <tr key={row.excelRow} title={row.errors?.join('؛ ')}>
                        <td className="table-meta-cell">{row.excelRow}</td>
                        <td className="table-primary-cell">{row.fields.name}</td>
                        <td className="table-accent-cell">{row.fields.code}</td>
                        <td className="table-meta-cell">{row.fields.category || '—'}</td>
                        <td className="table-meta-cell">{row.fields.quantity}</td>
                        <td className="table-meta-cell">{row.fields.price}</td>
                        <td><span className={`badge ${statusBadge(row.status)} badge--compact`}>{statusLabel(row.status)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.totalRows > preview.preview.length && <p className="form-error" style={{ marginTop: 6 }}>يُعرض أول {preview.preview.length} صف من {preview.totalRows} — سيتم استيراد الكل.</p>}
              {preview.summary.invalid + preview.summary.duplicate > 0 && <p className="form-error" style={{ marginTop: 6 }}>الأسطر غير الصالحة أو المكررة لن تُستورد. يمكن تنزيل تقريرها بعد الاستيراد.</p>}
              <div style={{ marginTop: 'var(--sp-4)', display: 'flex', gap: 'var(--sp-2)' }}>
                <button className="btn btn--primary" onClick={() => handleCommit(false)} disabled={busy}>{busy ? <><span className="btn-spinner" /> جاري الاستيراد...</> : <><i className="fas fa-check" /> إضافة الجديدة فقط</>}</button>
                <button className="btn btn--glass" onClick={() => handleCommit(true)} disabled={busy}><i className="fas fa-sync-alt" /> إضافة وتحديث الموجود</button>
                <button className="btn btn--glass" onClick={() => { setPreview(null); setStage('map'); }} disabled={busy}>تعديل</button>
                <button className="btn btn--danger" onClick={close} disabled={busy}>إلغاء</button>
              </div>
            </div>
          )}

          {stage === 'done' && result && (
            <div>
              <div className="alert alert--success" style={{ marginBottom: 'var(--sp-4)' }}>
                <i className="fas fa-check-circle alert__icon" /><div><div className="alert__title">اكتمل الاستيراد</div><div className="alert__desc">تمت معالجة {result.summary.total} صف.</div></div>
              </div>
              {summaryBox(result.summary)}
              <div className="kpi-card" style={{ padding: 'var(--sp-3)', background: 'var(--bg-glass)', marginBottom: 'var(--sp-4)' }}>
                <div style={{ display: 'flex', gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
                  <div style={{ textAlign: 'center' }}><div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--success)' }}>{result.results.inserted}</div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>تمت إضافتها</div></div>
                  <div style={{ textAlign: 'center' }}><div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--primary-hover)' }}>{result.results.updated}</div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>تم تحديثها</div></div>
                  <div style={{ textAlign: 'center' }}><div style={{ fontWeight: 'var(--fw-bold)', color: 'var(--text-secondary)' }}>{result.results.skipped}</div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>تخطّي</div></div>
                </div>
              </div>
              {result.report && (
                <button className="btn btn--glass" onClick={() => downloadBase64Xlsx(result.report.filename, result.report.buffer)}><i className="fas fa-download" /> تنزيل تقرير الأخطاء</button>
              )}
              <button className="btn btn--primary" onClick={onClose} style={{ marginLeft: 'var(--sp-2)' }}>تم</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}