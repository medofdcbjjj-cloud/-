import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { TableSkeleton } from './Skeletons.jsx';
import { useModal } from './ModalProvider.jsx';
import { useToast } from './ToastProvider.jsx';

const emptyForm = { phone: '', label: '', enabled: true };

export default function AuthorizedNumbers() {
  const modal = useModal();
  const toast = useToast();
  const [state, setState] = useState({ status: 'loading', items: [] });
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading' }));
    try {
      const items = await api.getAuthorizedNumbers();
      setState({ status: 'ready', items });
    } catch {
      setState({ status: 'error', items: [] });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const reset = () => {
    setEditingId(null);
    setForm(emptyForm);
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!form.phone.trim()) {
      setError('اكتب رقم الهاتف مع كود الدولة، مثال: +201001234567');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (editingId) await api.updateAuthorizedNumber(editingId, form);
      else await api.addAuthorizedNumber(form);
      toast.success(editingId ? 'تم تعديل الرقم المصرح له' : 'تمت إضافة الرقم المصرح له');
      reset();
      await load();
    } catch (requestError) {
      setError(requestError.status === 409 ? 'هذا الرقم مضاف بالفعل' : 'تعذر حفظ الرقم. تأكد من كتابته مع كود الدولة.');
    } finally {
      setSaving(false);
    }
  };

  const edit = (item) => {
    setEditingId(item.id);
    setForm({ phone: item.phone, label: item.label, enabled: item.enabled });
    setError('');
  };

  const toggle = async (item) => {
    try {
      await api.updateAuthorizedNumber(item.id, { ...item, enabled: !item.enabled });
      await load();
      toast.info(item.enabled ? 'تم إيقاف صلاحية الرقم' : 'تم تفعيل صلاحية الرقم');
    } catch {
      toast.error('تعذر تغيير حالة الرقم');
    }
  };

  const askDelete = (item) => modal.show({
    icon: <i className="fas fa-trash" />,
    title: 'حذف الرقم المصرح له؟',
    desc: `${item.label || item.phone} لن يستطيع تسجيل بيع أو مرتجع بعد الحذف.`,
    confirmText: 'حذف الرقم',
    dangerous: true,
    onConfirm: async () => {
      try {
        await api.deleteAuthorizedNumber(item.id);
        if (editingId === item.id) reset();
        await load();
        toast.info('تم حذف الرقم المصرح له');
      } catch {
        toast.error('تعذر حذف الرقم');
      }
    },
  });

  const sendTest = async (item) => {
    try {
      await api.sendWhatsappTestMessage(item.id);
      toast.success(`تم إرسال رسالة اختبار إلى ${item.label || item.phone}`);
    } catch (requestError) {
      toast.error(requestError.message || 'تعذر إرسال رسالة الاختبار');
    }
  };

  return (
    <div className="glass-card" style={{ marginTop: 'var(--sp-6)' }}>
      <div className="card-header">
        <div>
          <h2 className="card-title"><i className="fas fa-user-shield" style={{ marginLeft: 8, color: 'var(--primary-hover)' }} />أرقام الموظفين المصرح لهم</h2>
          <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-sm)', marginTop: 6 }}>هذه الأرقام فقط يمكنها تنفيذ أوامر البيع والمرتجع بعد التأكيد</div>
        </div>
      </div>
      <div className="card-body">
        <form onSubmit={submit} noValidate>
          <div className="form-row" style={{ alignItems: 'end' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="wa-authorized-phone">رقم الهاتف مع كود الدولة</label>
              <input id="wa-authorized-phone" className="form-input" dir="ltr" placeholder="+201001234567" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="wa-authorized-label">اسم الموظف</label>
              <input id="wa-authorized-label" className="form-input" maxLength="60" placeholder="مثال: أحمد" value={form.label} onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))} />
            </div>
            <button className="btn btn--primary" type="submit" disabled={saving} style={{ marginBottom: error ? 24 : 0 }}>
              {saving ? <><span className="btn-spinner" /> جاري الحفظ...</> : <><i className={`fas ${editingId ? 'fa-save' : 'fa-plus'}`} />{editingId ? 'حفظ التعديل' : 'إضافة الرقم'}</>}
            </button>
            {editingId && <button className="btn btn--glass" type="button" onClick={reset} style={{ marginBottom: error ? 24 : 0 }}>إلغاء</button>}
          </div>
          {error && <div className="form-error" style={{ display: 'block', marginTop: 'var(--sp-2)' }}><i className="fas fa-exclamation-circle" style={{ marginLeft: 4 }} />{error}</div>}
        </form>

        <div className="alert alert--info" style={{ marginTop: 'var(--sp-5)', marginBottom: 'var(--sp-5)' }}>
          <i className="fas fa-terminal alert__icon" />
          <div className="alert__desc">مثال: <strong>بيع IP15PM-256 1</strong> ثم يرسل الموظف <strong>تأكيد 1234</strong>. استخدم كلمة <strong>محل</strong> لعرض جميع الأوامر.</div>
        </div>

        {state.status === 'loading' && <TableSkeleton rows={4} columns={3} />}
        {state.status === 'error' && <div className="alert alert--danger"><i className="fas fa-exclamation-circle alert__icon" />تعذر تحميل الأرقام. <button className="btn btn--glass btn--sm" onClick={load}>إعادة المحاولة</button></div>}
        {state.status === 'ready' && state.items.length === 0 && <div className="table-empty" style={{ padding: 'var(--sp-6)' }}><div className="table-empty__icon"><i className="fas fa-user-lock" /></div><div className="table-empty__title">لا توجد أرقام مصرح لها</div><div className="table-empty__desc">أضف رقم موظف قبل استخدام أوامر البيع والمرتجع.</div></div>}
        {state.status === 'ready' && state.items.length > 0 && (
          <div className="table-container">
            <table className="table">
              <thead><tr><th>الموظف</th><th>رقم الهاتف</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
              <tbody>
                {state.items.map((item) => (
                  <tr key={item.id}>
                    <td className="table-primary-cell">{item.label || 'بدون اسم'}</td>
                    <td dir="ltr" style={{ textAlign: 'right', fontFamily: 'monospace' }}>{item.phone}</td>
                    <td><span className={`badge badge--${item.enabled ? 'success' : 'neutral'}`}>{item.enabled ? 'مفعّل' : 'متوقف'}</span></td>
                    <td>
                      <div style={{ display: 'flex', gap: 'var(--sp-2)' }}>
                        <button className="btn btn--glass btn--sm" onClick={() => sendTest(item)}><i className="fas fa-paper-plane" /> اختبار</button>
                        <button className="btn btn--glass btn--sm" onClick={() => edit(item)}><i className="fas fa-pen" /> تعديل</button>
                        <button className="btn btn--glass btn--sm" onClick={() => toggle(item)}><i className={`fas ${item.enabled ? 'fa-pause' : 'fa-play'}`} />{item.enabled ? 'إيقاف' : 'تفعيل'}</button>
                        <button className="btn btn--danger btn--sm" onClick={() => askDelete(item)}><i className="fas fa-trash" /> حذف</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
