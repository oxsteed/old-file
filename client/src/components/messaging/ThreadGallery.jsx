import { useEffect, useMemo, useState } from 'react';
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

function displayName(item) {
  return item.filename || item.url || '';
}

/**
 * Thread-level Media, links and files gallery (slice B item 20). Data comes
 * from the server gallery endpoint, which scans the whole thread. Tapping
 * an item jumps to the message that contains it.
 */
export default function ThreadGallery({ conversationId, onClose, onJumpToMessage, onSharedFiles }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('media');
  const [gallery, setGallery] = useState({ media: [], links: [], files: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    api.get(`/messages/conversations/${conversationId}/gallery`)
      .then(({ data }) => {
        if (!cancelled) {
          setGallery({
            media: Array.isArray(data?.media) ? data.media : [],
            links: Array.isArray(data?.links) ? data.links : [],
            files: Array.isArray(data?.files) ? data.files : [],
          });
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [conversationId, retry]);

  const tabs = useMemo(() => ([
    { id: 'media', label: t('msgThread.galleryMedia'), count: gallery.media.length },
    { id: 'links', label: t('msgThread.galleryLinks'), count: gallery.links.length },
    { id: 'files', label: t('msgThread.galleryFiles'), count: gallery.files.length },
  ]), [gallery, t]);

  const emptyLabel = tab === 'media'
    ? t('msgThread.galleryMediaEmpty')
    : tab === 'links'
      ? t('msgThread.galleryLinksEmpty')
      : t('msgThread.galleryFilesEmpty');

  return (
    <div className="msg-side-panel" role="region" aria-label={t('msgThread.galleryTitle')}>
      <div className="msg-side-panel-head">
        <h2>{t('msgThread.galleryTitle')}</h2>
        {onSharedFiles && <button type="button" className="msg-side-panel-close" onClick={onSharedFiles} data-track="ui.37ab545742.6">{t('msgMedia.sharedFiles.title')}</button>}
        <button type="button" className="msg-side-panel-close" onClick={onClose} data-track="ui.37ab545742.1">
          {t('common.close')}
        </button>
      </div>
      <div className="msg-gallery-tabs" role="tablist" aria-label={t('msgThread.galleryTitle')}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'on' : ''}
            onClick={() => setTab(item.id)} data-track="ui.37ab545742.2"
          >
            {item.label}
            {' '}
            ({loadError && !item.count ? '—' : item.count})
          </button>
        ))}
      </div>
      {loading && <p className="msg-side-panel-empty">{t('msgThread.loading')}</p>}
      {loadError ? <SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /> : null}
      {!loading && tab === 'media' && (
        gallery.media.length === 0 && !loadError ? (
          <p className="msg-side-panel-empty">{emptyLabel}</p>
        ) : (
          <ul className="msg-gallery-grid">
            {gallery.media.map((item, index) => (
              <li key={`${item.messageId}-${index}`}>
                <button
                  type="button"
                  onClick={() => onJumpToMessage(item.messageId)}
                  title={displayName(item)}
                  aria-label={`${displayName(item)}: ${t('msgThread.jumpToMessage')}`} data-track="ui.37ab545742.3"
                >
                  <img src={item.url} alt={displayName(item)} loading="lazy" />
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {!loading && tab === 'links' && (
        gallery.links.length === 0 && !loadError ? (
          <p className="msg-side-panel-empty">{emptyLabel}</p>
        ) : (
          <ul className="msg-gallery-list">
            {gallery.links.map((item, index) => (
              <li key={`${item.messageId}-${index}`}>
                <button type="button" onClick={() => onJumpToMessage(item.messageId)} title={item.url} data-track="ui.37ab545742.4">
                  <span className="msg-gallery-item-name">{quoteSnippet(item.url, 80)}</span>
                  <span className="msg-gallery-item-meta">{formatTime(item.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {!loading && tab === 'files' && (
        gallery.files.length === 0 && !loadError ? (
          <p className="msg-side-panel-empty">{emptyLabel}</p>
        ) : (
          <ul className="msg-gallery-list">
            {gallery.files.map((item, index) => (
              <li key={`${item.messageId}-${index}`}>
                <button type="button" onClick={() => onJumpToMessage(item.messageId)} title={displayName(item)} data-track="ui.37ab545742.5">
                  <span className="msg-gallery-item-name">{displayName(item)}</span>
                  <span className="msg-gallery-item-meta">{formatTime(item.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
