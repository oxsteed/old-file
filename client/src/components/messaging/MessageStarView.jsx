import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { quoteSnippet } from './msgThreadHelpers';
import './MsgThread.css';
import SectionLoadError from '../SectionLoadError';

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Starred view (slice B item 16): the viewer's starred messages in this
 * thread. Tapping a row jumps to the original bubble.
 */
export default function MessageStarView({ conversationId, onClose, onJumpToMessage }) {
  const { t } = useTranslation();
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    api.get(`/messages/conversations/${conversationId}/stars`)
      .then(({ data }) => {
        if (!cancelled) setStarred(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [conversationId, retry]);

  return (
    <div className="msg-side-panel" role="region" aria-label={t('msgThread.starredTitle')}>
      <div className="msg-side-panel-head">
        <h2>{t('msgThread.starredTitle')}</h2>
        <button type="button" className="msg-side-panel-close" onClick={onClose} data-track-private>
          {t('common.close')}
        </button>
      </div>
      {loading && <p className="msg-side-panel-empty">{t('msgThread.loading')}</p>}
      {loadError ? <SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /> : null}
      {!loading && !loadError && starred.length === 0 && (
        <p className="msg-side-panel-empty">{t('msgThread.starredEmpty')}</p>
      )}
      {!loading && starred.length > 0 && (
        <ul className="msg-starred-list">
          {starred.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onJumpToMessage(item.id)} data-track-private
              >
                <span>{quoteSnippet(item.content || '', 140) || t('msgThread.attachmentOnly')}</span>
                <span className="msg-starred-meta">
                  {item.sender_name || t('msgThread.unknownSender')}
                  {' · '}
                  {formatTime(item.created_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
