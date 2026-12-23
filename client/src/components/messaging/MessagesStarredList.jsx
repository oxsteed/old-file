import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { quoteSnippet } from './msgThreadHelpers';
import SectionLoadError from '../SectionLoadError';

/**
 * Starred slot for the list pane (mobile refactor v2): the viewer's
 * starred messages across every thread, from GET /messages/stars.
 * Tapping one opens its thread at that bubble.
 */
export default function MessagesStarredList({ onOpen }) {
  const { t } = useTranslation();
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    api.get('/messages/stars')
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
  }, [retry]);

  if (loading && !starred.length) return <p className="msg-starred-slot-note">{t('common.loading')}</p>;
  if (loadError && !starred.length) return <SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} />;
  if (starred.length === 0) return <p className="msg-starred-slot-note">{t('msgShell.starredEmptyAll')}</p>;

  return (<>
    {loadError ? <SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /> : null}
    <ul className="msg-starred-slot-list">
      {starred.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => onOpen?.({ id: item.conversation_id }, { messageId: item.id })}
            data-track-private
          >
            <span>{quoteSnippet(item.content || '', 140) || t('msgThread.attachmentOnly')}</span>
            <span className="msg-starred-meta">
              {item.sender_name || t('msgThread.unknownSender')}
              {' · '}
              {new Date(item.created_at).toLocaleDateString()}
            </span>
          </button>
        </li>
      ))}
    </ul>
  </>);
}
