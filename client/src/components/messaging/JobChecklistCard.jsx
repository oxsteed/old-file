import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckSquare, Square } from 'lucide-react';
import api from '../../api/axios';
import './MsgMoney.css';
import SectionLoadError from '../SectionLoadError';

const KIND_ORDER = ['parts_ordered', 'arrival_time', 'completion_photo', 'note'];

/**
 * Slice E (item 47): shared job checklist card, visible to both sides of
 * the thread. Either participant can add an item or toggle it done.
 * Completion photos are recorded as checklist items with a detail line
 * (the photo itself is shared as a message attachment).
 */
export default function JobChecklistCard({ conversationId, jobId = null, compact = false }) {
  const { t } = useTranslation();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [kind, setKind] = useState('parts_ordered');
  const [label, setLabel] = useState('');
  const [detail, setDetail] = useState('');
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    if (!conversationId) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get(`/messages/conversations/${conversationId}/checklist`);
      setItems(Array.isArray(data?.items) ? data.items : []);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [conversationId, t]);

  useEffect(() => { load(); }, [load]);

  const toggle = async (item) => {
    try {
      const { data } = await api.patch(
        `/messages/conversations/${conversationId}/checklist/${item.id}`,
        { done: !item.done },
      );
      if (data?.item) {
        setItems((prev) => prev.map((row) => (String(row.id) === String(item.id) ? data.item : row)));
      }
    } catch {
      setError(t('msgMoney.checklist.saveFailed'));
    }
  };

  const addItem = async () => {
    const trimmed = label.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.post(`/messages/conversations/${conversationId}/checklist`, {
        kind,
        label: trimmed,
        detail: detail.trim() || undefined,
      });
      if (data?.item) setItems((prev) => [...prev, data.item]);
      setLabel('');
      setDetail('');
      setAdding(false);
    } catch {
      setError(t('msgMoney.checklist.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  if (!conversationId) return null;
  const doneCount = items.filter((item) => item.done).length;

  return (
    <section className={`msg-money-checklist${compact ? ' msg-money-checklist--compact' : ''}`} aria-label={t('msgMoney.checklist.title')}>
      <header className="msg-money-checklist-head">
        <h3>{t(compact ? 'msgShell.inbox.checklist' : 'msgMoney.checklist.title')}</h3>
        <span className="msg-money-checklist-count">
          {loadError && !items.length ? '—' : t('msgMoney.checklist.progress', { done: doneCount, total: items.length })}
        </span>
      </header>
      {loading ? <p className="msg-money-note">{t('common.loading')}</p> : null}
      {error ? <p className="msg-money-error" role="alert">{error}</p> : null}
      {loadError ? <SectionLoadError compact onRetry={load} /> : null}
      {!loading && items.length === 0 && !loadError ? (
        <p className="msg-money-note">{t('msgMoney.checklist.empty')}</p>
      ) : (
        <ul className="msg-money-checklist-items">
          {items.map((item) => (
            <li key={item.id} className={item.done ? 'is-done' : ''}>
              <button
                type="button"
                className="msg-money-checklist-toggle"
                onClick={() => toggle(item)}
                aria-pressed={item.done}
                aria-label={t('msgMoney.checklist.toggle', { label: item.label })} data-track="ui.6498bac693.1"
              >
                {item.done ? <CheckSquare size={18} aria-hidden /> : <Square size={18} aria-hidden />}
              </button>
              <div className="msg-money-checklist-text">
                <span className="msg-money-checklist-kind">{t(`msgMoney.checklist.kinds.${item.kind}`)}</span>
                <span className="msg-money-checklist-label">{item.label}</span>
                {item.detail ? <span className="msg-money-checklist-detail">{item.detail}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {compact && !adding && <button type="button" className="msg-money-link" onClick={() => setAdding(true)} data-track="ui.6498bac693.3">
        {t('msgMoney.checklist.add')}
      </button>}
      {(!compact || adding) && <div className="msg-money-checklist-add">
        <label className="msg-money-field">
          <span>{t('msgMoney.checklist.kindLabel')}</span>
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            {KIND_ORDER.map((value) => (
              <option key={value} value={value}>{t(`msgMoney.checklist.kinds.${value}`)}</option>
            ))}
          </select>
        </label>
        <label className="msg-money-field">
          <span>{t('msgMoney.checklist.labelLabel')}</span>
          <input
            type="text"
            value={label}
            maxLength={300}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={t('msgMoney.checklist.labelPlaceholder')}
          />
        </label>
        <label className="msg-money-field">
          <span>{t('msgMoney.checklist.detailLabel')}</span>
          <input
            type="text"
            value={detail}
            maxLength={1000}
            onChange={(event) => setDetail(event.target.value)}
            placeholder={t('msgMoney.checklist.detailPlaceholder')}
          />
        </label>
        <button
          type="button"
          className="msg-money-btn msg-money-btn--primary"
          disabled={!label.trim() || saving}
          onClick={addItem} data-track="ui.6498bac693.2"
        >
          {t('msgMoney.checklist.add')}
        </button>
        {compact && <button type="button" className="msg-money-link" onClick={() => setAdding(false)} data-track="ui.6498bac693.4">
          {t('common.cancel')}
        </button>}
      </div>}
      {jobId && (!compact || adding) ? <p className="msg-money-note">{t('msgMoney.checklist.sharedNote')}</p> : null}
    </section>
  );
}
