import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useModal } from './ModalProvider.jsx';
import { useToast } from './ToastProvider.jsx';
import { FormSkeleton } from './Skeletons.jsx';

const clone = (value) => JSON.parse(JSON.stringify(value));

function MenuPreview({ config }) {
  const publicItems = config.items.filter((item) => item.enabled && (item.section || item.audience) === 'public');
  const staffItems = config.items.filter((item) => item.enabled && (item.section || item.audience) === 'staff');
  return (
    <aside className="wa-menu-preview" aria-label="معاينة قائمة واتساب">
      <div className="wa-menu-preview__label">معاينة مباشرة</div>
      <div className="wa-menu-preview__bubble">
        <h3><i className="fas fa-store" /> {config.title || 'Apple Care'}</h3>
        {config.welcome && <p>{config.welcome}</p>}
        <div className="wa-menu-preview__section">
          <strong>{config.publicSectionTitle || 'خدمات العملاء'}</strong>
          {publicItems.map((item) => (
            <div className="wa-menu-preview__item" key={item.id}>
              <span>{item.emoji || '•'}</span>
              <span><b>{item.label || item.command}</b></span>
            </div>
          ))}
        </div>
        {staffItems.length > 0 && (
          <div className="wa-menu-preview__section">
            <strong><i className="fas fa-user-tie" /> {config.staffSectionTitle || 'أوامر الموظفين'}</strong>
            {staffItems.map((item) => (
              <div className="wa-menu-preview__item" key={item.id}>
                <span>{item.emoji || '•'}</span>
                <span><b>{item.label || item.command}</b></span>
              </div>
            ))}
          </div>
        )}
        {config.footer && <div className="wa-menu-preview__footer">{config.footer}</div>}
      </div>
      <p className="wa-menu-preview__note">هذه معاينة للمحتوى والترتيب. الإصدار الحالي من مكتبة واتساب لا يدعم الأزرار التفاعلية بصورة مستقرة.</p>
    </aside>
  );
}

function MenuItemEditor({ item, index, items, onChange, onMove, onRemove }) {
  const section = item.section || item.audience;
  const siblings = items.filter((candidate) => (candidate.section || candidate.audience) === section);
  const siblingIndex = siblings.findIndex((candidate) => candidate.id === item.id);
  return (
    <article className={`wa-menu-item${item.enabled ? '' : ' is-disabled'}`}>
      <div className="wa-menu-item__header">
        <div>
          <strong>{item.emoji || '•'} {item.label || item.command || 'عنصر جديد'}</strong>
          <small>{item.core ? `أمر أساسي: ${item.command}` : 'عنصر مخصص'}</small>
        </div>
        <div className="wa-menu-item__actions">
          <button type="button" className="btn btn--glass btn--sm" disabled={siblingIndex === 0} onClick={() => onMove(index, -1)} aria-label="تحريك لأعلى"><i className="fas fa-arrow-up" /></button>
          <button type="button" className="btn btn--glass btn--sm" disabled={siblingIndex === siblings.length - 1} onClick={() => onMove(index, 1)} aria-label="تحريك لأسفل"><i className="fas fa-arrow-down" /></button>
          {!item.core && <button type="button" className="btn btn--danger btn--sm" onClick={() => onRemove(index)}><i className="fas fa-trash" /> حذف</button>}
        </div>
      </div>
      <div className="wa-menu-item__grid">
        <label className="form-group"><span className="form-label">Emoji</span><input className="form-input" value={item.emoji} maxLength="12" onChange={(event) => onChange(index, 'emoji', event.target.value)} /></label>
        <label className="form-group"><span className="form-label">اسم العنصر</span><input className="form-input" value={item.label} maxLength="40" onChange={(event) => onChange(index, 'label', event.target.value)} /></label>
        <label className="form-group"><span className="form-label">الأمر</span><input className="form-input" value={item.command} maxLength="40" disabled={item.core} onChange={(event) => onChange(index, 'command', event.target.value)} /></label>
        <label className="form-group"><span className="form-label">القسم</span><select className="form-select" value={item.section || item.audience} onChange={(event) => onChange(index, 'section', event.target.value)}><option value="public">خدمات العملاء</option><option value="staff">أوامر الموظفين</option></select></label>
        <label className="form-group wa-menu-item__wide"><span className="form-label">الوصف</span><input className="form-input" value={item.description} maxLength="120" onChange={(event) => onChange(index, 'description', event.target.value)} /></label>
        <label className="form-group wa-menu-item__wide"><span className="form-label">النص التالي / تعليمات الاستخدام</span><textarea className="form-textarea" value={item.prompt} maxLength="300" rows="2" onChange={(event) => onChange(index, 'prompt', event.target.value)} /></label>
        {!item.core && <label className="form-group wa-menu-item__wide"><span className="form-label">الرد عند كتابة الأمر المخصص</span><textarea className="form-textarea" value={item.response || ''} maxLength="1000" rows="2" onChange={(event) => onChange(index, 'response', event.target.value)} /></label>}
      </div>
      <label className="wa-menu-item__toggle"><input type="checkbox" checked={item.enabled} onChange={(event) => onChange(index, 'enabled', event.target.checked)} /> إظهار هذا العنصر في القائمة</label>
    </article>
  );
}

export default function WhatsappMenuManager() {
  const toast = useToast();
  const modal = useModal();
  const [status, setStatus] = useState('loading');
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setStatus('loading');
    try {
      const config = await api.getWhatsappMenu();
      if (requestId.current !== currentRequest) return;
      setSaved(config);
      setForm(clone(config));
      setStatus('ready');
    } catch {
      if (requestId.current === currentRequest) setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
    return () => { requestId.current += 1; };
  }, [load]);

  const dirty = useMemo(() => form && saved && JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const updateMeta = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const updateItem = (index, field, value) => setForm((current) => ({
    ...current,
    items: current.items.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item),
  }));
  const moveItem = (index, direction) => setForm((current) => {
    const items = [...current.items];
    const section = items[index].section || items[index].audience;
    const siblingIndexes = items.map((item, itemIndex) => (item.section || item.audience) === section ? itemIndex : -1).filter((itemIndex) => itemIndex >= 0);
    const position = siblingIndexes.indexOf(index);
    const targetIndex = siblingIndexes[position + direction];
    if (targetIndex === undefined) return current;
    [items[index], items[targetIndex]] = [items[targetIndex], items[index]];
    return { ...current, items };
  });
  const removeItem = (index) => setForm((current) => ({ ...current, items: current.items.filter((_, itemIndex) => itemIndex !== index) }));
  const addItem = (audience) => setForm((current) => ({
    ...current,
    items: [...current.items, {
      id: `custom-${crypto.randomUUID()}`,
      core: false,
      audience,
      section: audience,
      command: '',
      label: 'عنصر جديد',
      emoji: '✨',
      description: '',
      prompt: '',
      response: '',
      enabled: true,
    }],
  }));

  const save = async (event) => {
    event.preventDefault();
    const invalidCustom = form.items.find((item) => !item.core && !item.command.trim());
    if (invalidCustom) {
      toast.error('اكتب أمرًا لكل عنصر مخصص قبل الحفظ.');
      return;
    }
    setSaving(true);
    try {
      const config = await api.saveWhatsappMenu(form);
      setSaved(config);
      setForm(clone(config));
      toast.success('تم حفظ قائمة واتساب وتطبيقها على البوت.');
    } catch (error) {
      toast.error(error.message || 'تعذر حفظ قائمة واتساب.');
    } finally {
      setSaving(false);
    }
  };

  const resetDefaults = () => modal.show({
    icon: <i className="fas fa-rotate-left" />,
    title: 'استعادة القائمة الافتراضية',
    desc: 'سيتم حذف تخصيصات القائمة الحالية واستعادة العناوين والعناصر الافتراضية.',
    confirmText: 'استعادة الافتراضي',
    cancelText: 'إلغاء',
    dangerous: true,
    onConfirm: async () => {
      const config = await api.resetWhatsappMenu();
      setSaved(config);
      setForm(clone(config));
      toast.info('تمت استعادة قائمة واتساب الافتراضية.');
    },
  });

  return (
    <section className="glass-card wa-menu-manager">
      <div className="card-header">
        <div><h2 className="card-title"><i className="fas fa-list-check" /> إدارة قائمة البوت</h2><p className="page-subtitle">عدّل محتوى وترتيب قائمة محل من دون تغيير الأوامر الأساسية.</p></div>
      </div>
      {status === 'loading' && <div className="glass-card card-body"><FormSkeleton fields={4} /></div>}
      {status === 'error' && <div className="card-body"><div className="alert alert--danger">تعذر تحميل إعدادات القائمة.</div><button className="btn btn--primary" onClick={load}>إعادة المحاولة</button></div>}
      {status === 'ready' && form && (
        <form className="wa-menu-manager__layout card-body" onSubmit={save}>
          <div className="wa-menu-manager__editor">
            <div className="wa-menu-meta-grid">
              <label className="form-group"><span className="form-label">عنوان القائمة</span><input className="form-input" maxLength="80" value={form.title} onChange={(event) => updateMeta('title', event.target.value)} /></label>
              <label className="form-group"><span className="form-label">اسم قسم المستخدمين</span><input className="form-input" maxLength="80" value={form.publicSectionTitle} onChange={(event) => updateMeta('publicSectionTitle', event.target.value)} /></label>
              <label className="form-group"><span className="form-label">اسم قسم الموظفين</span><input className="form-input" maxLength="80" value={form.staffSectionTitle} onChange={(event) => updateMeta('staffSectionTitle', event.target.value)} /></label>
              <label className="form-group wa-menu-item__wide"><span className="form-label">النص الترحيبي</span><textarea className="form-textarea" rows="2" maxLength="300" value={form.welcome} onChange={(event) => updateMeta('welcome', event.target.value)} /></label>
              <label className="form-group"><span className="form-label">Footer إضافي</span><input className="form-input" maxLength="300" value={form.footer} onChange={(event) => updateMeta('footer', event.target.value)} /></label>
            </div>

            {form.items.map((item, index) => <MenuItemEditor key={item.id} item={item} index={index} items={form.items} onChange={updateItem} onMove={moveItem} onRemove={removeItem} />)}

            <div className="wa-menu-add-actions">
              <button type="button" className="btn btn--glass" onClick={() => addItem('public')}><i className="fas fa-plus" /> عنصر للمستخدمين</button>
              <button type="button" className="btn btn--glass" onClick={() => addItem('staff')}><i className="fas fa-plus" /> عنصر للموظفين</button>
            </div>
            <div className="wa-menu-savebar">
              <button type="submit" className="btn btn--primary" disabled={saving || !dirty}>{saving ? 'جاري الحفظ...' : 'حفظ القائمة'}</button>
              <button type="button" className="btn btn--glass" disabled={!dirty || saving} onClick={() => setForm(clone(saved))}>إلغاء التغييرات</button>
              <button type="button" className="btn btn--danger" disabled={saving} onClick={resetDefaults}>استعادة الافتراضي</button>
            </div>
          </div>
          <MenuPreview config={form} />
        </form>
      )}
    </section>
  );
}
