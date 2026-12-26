import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import SectionLoadError from '../SectionLoadError';

/**
 * Slice C (msg 28): provider message templates (saved replies). Lists the
 * caller's own templates, inserts one into the composer, and lets the
 * provider create, edit, and delete templates from the thread.
 */
export default function MessageTemplates({ onUse, onClose }) {
  const { t } = useTranslation();
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('general');
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/messages/templates');
      setTemplates(Array.isArray(data) ? data : []);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const startNew = () => {
    setEditingId('new');
    setName('');
    setBody('');
    setCategory('general');
  };

  const startEdit = (template) => {
    setEditingId(template.id);
    setName(template.name || '');
    setBody(template.body || '');
    setCategory(template.category || 'general');
  };

  const save = async () => {
    if (!name.trim() || !body.trim() || saving) return;
    setSaving(true);
    try {
      if (editingId === 'new') {
        const { data } = await api.post('/messages/templates', { name: name.trim(), body: body.trim(), category });
        setTemplates((prev) => [data, ...prev]);
      } else {
        const { data } = await api.put(`/messages/templates/${editingId}`, { name: name.trim(), body: body.trim(), category });
        setTemplates((prev) => prev.map((item) => (item.id === editingId ? data : item)));
      }
      setEditingId(null);
      toast.success(t('msgComposer.templatesSaved'));
    } catch {
      toast.error(t('msgComposer.templatesSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (templateId) => {
    try {
      await api.delete(`/messages/templates/${templateId}`);
      setTemplates((prev) => prev.filter((item) => item.id !== templateId));
    } catch {
      toast.error(t('msgComposer.templatesDeleteFailed'));
    }
  };

  const use = async (template) => {
    try {
      await api.post(`/messages/templates/${template.id}/use`);
    } catch { /* use-count is best effort */ }
    onUse?.(template.body || '');
  };

  return (
    <div className="msg-composer-popover msg-templates-panel" role="dialog" aria-label={t('msgComposer.templatesTitle')}>
      <div className="msg-composer-popover-head">
        <strong>{t('msgComposer.templatesTitle')}</strong>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track-private>
          ×
        </button>
      </div>
      {loading && <p className="msg-composer-popover-note">{t('common.loading')}</p>}
      {loadError ? <SectionLoadError compact onRetry={load} /> : null}
      {!loading && !loadError && templates.length === 0 && editingId !== 'new' && (
        <p className="msg-composer-popover-note">{t('msgComposer.templatesEmpty')}</p>
      )}
      <ul className="msg-templates-list">
        {templates.map((template) => (
          <li key={template.id}>
            {editingId === template.id ? (
              <div className="msg-templates-form">
                <input
                  type="text"
                  value={name}
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('msgComposer.templatesNamePlaceholder')}
                  aria-label={t('msgComposer.templatesNamePlaceholder')}
                />
                <textarea
                  value={body}
                  maxLength={4000}
                  rows={3}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder={t('msgComposer.templatesBodyPlaceholder')}
                  aria-label={t('msgComposer.templatesBodyPlaceholder')}
                />
                <div className="msg-templates-form-actions">
                  <button type="button" className="msg-composer-primary-button" onClick={save} disabled={saving || !name.trim() || !body.trim()} data-track-private>
                    {t('common.save')}
                  </button>
                  <button type="button" onClick={() => setEditingId(null)} data-track-private>{t('common.cancel')}</button>
                </div>
              </div>
            ) : (
              <div className="msg-templates-item">
                <button type="button" className="msg-templates-use" onClick={() => use(template)} data-track-private>
                  <strong>{template.name}</strong>
                  <span>{template.body}</span>
                </button>
                <span className="msg-templates-item-actions">
                  <button type="button" onClick={() => startEdit(template)} aria-label={t('msgComposer.templatesEdit', { name: template.name })} data-track-private>
                    {t('msgComposer.templatesEditButton')}
                  </button>
                  <button type="button" onClick={() => remove(template.id)} aria-label={t('msgComposer.templatesDelete', { name: template.name })} data-track-private>
                    {t('msgComposer.templatesDeleteButton')}
                  </button>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editingId === 'new' && (
        <div className="msg-templates-form">
          <input
            type="text"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('msgComposer.templatesNamePlaceholder')}
            aria-label={t('msgComposer.templatesNamePlaceholder')}
            autoFocus
          />
          <textarea
            value={body}
            maxLength={4000}
            rows={3}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t('msgComposer.templatesBodyPlaceholder')}
            aria-label={t('msgComposer.templatesBodyPlaceholder')}
          />
          <div className="msg-templates-form-actions">
            <button type="button" className="msg-composer-primary-button" onClick={save} disabled={saving || !name.trim() || !body.trim()} data-track-private>
              {t('common.save')}
            </button>
            <button type="button" onClick={() => setEditingId(null)} data-track-private>{t('common.cancel')}</button>
          </div>
        </div>
      )}
      {editingId !== 'new' && (
        <button type="button" className="msg-composer-primary-button" onClick={startNew} data-track-private>
          {t('msgComposer.templatesNew')}
        </button>
      )}
    </div>
  );
}
