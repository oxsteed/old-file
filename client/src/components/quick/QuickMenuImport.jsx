import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { parseMenuQuick } from '../../api/quickCompose';
import { parseMenuText } from '../../shared/quickFields';
import './QuickCompose.css';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/**
 * Quick create Q7: paste a menu (or snap a photo of it) → editable draft rows
 * → the owner confirms and the rows are created as DRAFT items (never live).
 * Text is parsed locally; photos go to OxSteed's self-hosted vision model.
 * The CSV import stays as it was.
 */
export default function QuickMenuImport({ onImport, onClose, limit = 300 }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [rows, setRows] = useState(null);
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const toRows = (items) => (items || []).slice(0, limit).map((item, index) => ({
    key: `${index}-${item.name}`,
    include: true,
    name: String(item.name || '').slice(0, 120),
    price: item.price != null ? String(item.price) : '',
    category: String(item.category || '').slice(0, 80),
    description: String(item.description || '').slice(0, 500),
  }));

  const readText = () => {
    setError('');
    const items = parseMenuText(text, { limit });
    if (!items.length) { setError(t('quickMenu.nothingFound')); return; }
    setRows(toRows(items));
    setSource('text');
  };

  const readPhoto = async (file) => {
    setError('');
    if (!file) return;
    if (!String(file.type).startsWith('image/')) { setError(t('quickCompose.photoType')); return; }
    if (file.size > MAX_PHOTO_BYTES) { setError(t('quickCompose.photoTooLarge', { name: file.name, mb: 8 })); return; }
    setBusy(true);
    try {
      const data = await parseMenuQuick({ photo: file });
      if (!data?.items?.length) { setError(t('quickMenu.nothingFound')); return; }
      setRows(toRows(data.items));
      setSource('photo');
    } catch (err) {
      setError(err?.response?.status === 503 ? t('quickMenu.photoUnavailable') : (err?.response?.data?.error || t('quickMenu.photoFailed')));
    } finally {
      setBusy(false);
    }
  };

  const update = (key, name, value) => setRows((current) => current.map((row) => (row.key === key ? { ...row, [name]: value } : row)));
  const included = (rows || []).filter((row) => row.include && row.name.trim());

  const confirm = async () => {
    setBusy(true);
    try {
      await onImport(included.map((row) => ({ name: row.name.trim(), price: row.price, category: row.category.trim(), description: row.description.trim() })));
      setRows(null);
      setText('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="qc-card qc-menu-import" aria-labelledby="qc-menu-import-title">
      <h3 id="qc-menu-import-title" className="qc-label">{t('quickMenu.title')}</h3>
      <p className="qc-hint-line">{t('quickMenu.lead')}</p>
      {!rows && (
        <>
          <label htmlFor="qc-menu-text" className="qc-sr-only">{t('quickMenu.pasteLabel')}</label>
          <textarea id="qc-menu-text" className="qc-textarea qc-paste-table" rows={8} value={text} maxLength={20000} placeholder={t('quickMenu.placeholder')} onChange={(event) => setText(event.target.value)} />
          <div className="qc-compose-actions">
            <button type="button" className="qc-linkish" onClick={onClose} data-track="ui.8c583dd899.1">{t('quickCompose.back')}</button>
            <span className="qc-grow" />
            <button type="button" className="qc-btn qc-btn-ghost" disabled={busy} onClick={() => fileRef.current?.click()} data-track="ui.8c583dd899.2">
              <Camera size={15} aria-hidden="true" /> {t('quickMenu.photo')}
            </button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { readPhoto(event.target.files?.[0]); event.target.value = ''; }} />
            <button type="button" className="qc-btn qc-btn-primary" disabled={busy || text.trim().length < 3} onClick={readText} data-track="ui.8c583dd899.3">
              {busy ? <Loader2 size={15} className="qc-spin" aria-hidden="true" /> : null} {t('quickMenu.read')}
            </button>
          </div>
          <p className="qc-note">{t('quickMenu.ocrCaveat')}</p>
        </>
      )}
      {error && <p className="qc-hint-line warn" role="alert">{error}</p>}
      {rows && (
        <>
          <p className="qc-hint-line ok" role="status">{t(source === 'photo' ? 'quickMenu.foundPhoto' : 'quickMenu.found', { count: rows.length })}</p>
          <div className="qc-table-wrap">
            <table className="qc-table">
              <thead>
                <tr>
                  <th scope="col"><span className="qc-sr-only">{t('quickMenu.include')}</span></th>
                  <th scope="col">{t('quickMenu.name')}</th>
                  <th scope="col">{t('quickMenu.price')}</th>
                  <th scope="col">{t('quickMenu.category')}</th>
                  <th scope="col"><span className="qc-sr-only">{t('quickMenu.remove')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.key}>
                    <td><input type="checkbox" checked={row.include} onChange={(event) => update(row.key, 'include', event.target.checked)} aria-label={t('quickMenu.includeRow', { n: index + 1 })} data-track="ui.8c583dd899.4" /></td>
                    <td><input className="qc-input" value={row.name} maxLength={120} onChange={(event) => update(row.key, 'name', event.target.value)} aria-label={t('quickMenu.name')} /></td>
                    <td><input className={`qc-input qc-input-price${row.price && Number(row.price) > 0 ? '' : ' invalid'}`} inputMode="decimal" value={row.price} onChange={(event) => update(row.key, 'price', event.target.value)} aria-label={t('quickMenu.price')} /></td>
                    <td><input className="qc-input" value={row.category} maxLength={80} onChange={(event) => update(row.key, 'category', event.target.value)} aria-label={t('quickMenu.category')} /></td>
                    <td><button type="button" className="qc-icon-btn" onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))} aria-label={t('quickMenu.removeRow', { n: index + 1 })} data-track="ui.8c583dd899.5"><Trash2 size={14} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="qc-note">{t('quickMenu.draftNote')}</p>
          <div className="qc-compose-actions">
            <button type="button" className="qc-linkish" onClick={() => setRows(null)} data-track="ui.8c583dd899.6">{t('quickCompose.back')}</button>
            <button type="button" className="qc-btn qc-btn-primary" disabled={busy || !included.length} onClick={confirm} data-track="ui.8c583dd899.7">
              {busy ? <Loader2 size={15} className="qc-spin" aria-hidden="true" /> : null} {t('quickMenu.addDrafts', { count: included.length })}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
