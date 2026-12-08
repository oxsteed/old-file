import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FileText, Film, Image as ImageIcon, Paperclip, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { attachmentTypeLabel, formatFileSize } from '../../utils/msgMedia';
import './MsgMedia.css';

const TYPE_FILTERS = ['all', 'image', 'video', 'pdf', 'document', 'other'];

function kindIcon(kind) {
  if (kind === 'image') return <ImageIcon size={16} aria-hidden />;
  if (kind === 'video') return <Film size={16} aria-hidden />;
  if (kind === 'pdf' || kind === 'document') return <FileText size={16} aria-hidden />;
  return <Paperclip size={16} aria-hidden />;
}

function triggerDownload(url, filename) {
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) anchor.download = filename;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

// Slice D (item 36): per-conversation shared files panel with search, type
// filter, and download-all. Main threads download one server-streamed zip;
// business threads download the signed URLs one by one (D-1491).
export default function SharedFilesPanel({ conversationId, businessId = null, open = false, onClose }) {
  const { t } = useTranslation();
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [downloadingAll, setDownloadingAll] = useState(false);
  const debounceRef = useRef(null);

  const endpoint = businessId
    ? `/businesses/${businessId}/messages/${conversationId}/attachments`
    : `/messages/conversations/${conversationId}/attachments`;

  const fetchFiles = useCallback(async ({ q, type }) => {
    if (!conversationId) return;
    setLoading(true);
    setLoadError(false);
    try {
      const { data } = await api.get(endpoint, {
        params: {
          ...(type && type !== 'all' ? { type } : {}),
          ...(q ? { q } : {}),
        },
      });
      setItems(Array.isArray(data?.attachments) ? data.attachments : []);
      setTotal(Number(data?.total) || 0);
    } catch {
      setLoadError(true);
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [conversationId, endpoint]);

  useEffect(() => {
    if (!open) return undefined;
    fetchFiles({ q: query, type: typeFilter });
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [open, fetchFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const onQueryChange = (value) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchFiles({ q: value, type: typeFilter }), 300);
  };

  const onTypeChange = (value) => {
    setTypeFilter(value);
    fetchFiles({ q: query, type: value });
  };

  const downloadAll = async () => {
    if (!items.length || downloadingAll) return;
    setDownloadingAll(true);
    try {
      if (businessId) {
        for (const item of items) {
          if (!item.url) continue;
          triggerDownload(item.url, item.filename || undefined);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        return;
      }
      const response = await api.get(`${endpoint}/download-all`, { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(response.data);
      triggerDownload(blobUrl, 'conversation-files.zip');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      toast.error(t('msgMedia.sharedFiles.downloadAllFailed'));
    } finally {
      setDownloadingAll(false);
    }
  };

  return (
    <div className="msg-media-files-panel" role="dialog" aria-modal="false" aria-label={t('msgMedia.sharedFiles.title')}>
      <div className="msg-media-files-panel-head">
        <h2>{t('msgMedia.sharedFiles.title')}</h2>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.6bbbc6218c.1">
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="msg-media-files-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t('msgMedia.sharedFiles.searchPlaceholder')}
          aria-label={t('msgMedia.sharedFiles.searchPlaceholder')}
        />
      </div>
      <div className="msg-media-files-filters" role="group" aria-label={t('msgMedia.sharedFiles.typeFilter')}>
        {TYPE_FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            className={typeFilter === filter ? 'on' : ''}
            aria-pressed={typeFilter === filter}
            onClick={() => onTypeChange(filter)} data-track="ui.6bbbc6218c.2"
          >
            {t(`msgMedia.sharedFiles.filter.${filter}`)}
          </button>
        ))}
      </div>
      {loading && <p className="msg-media-files-status">{t('msgMedia.sharedFiles.loading')}</p>}
      {loadError && (
        <div className="msg-media-files-status" role="alert">
          <p>{t('msgMedia.sharedFiles.loadFailed')}</p>
          <button type="button" onClick={() => fetchFiles({ q: query, type: typeFilter })} data-track="ui.6bbbc6218c.3">
            {t('messages.retry')}
          </button>
        </div>
      )}
      {!loading && !loadError && items.length === 0 && (
        <p className="msg-media-files-status">{t('msgMedia.sharedFiles.empty')}</p>
      )}
      {!loading && !loadError && items.length > 0 && (
        <ul className="msg-media-files-list">
          {items.map((item, position) => (
            <li key={`${item.messageId || 'msg'}-${item.index ?? position}-${item.filename || item.url}`} className="msg-media-files-row">
              <span className="msg-media-files-icon">{kindIcon(item.kind)}</span>
              <span className="msg-media-files-name">{item.filename || t('msgMedia.sharedFiles.unnamed')}</span>
              <span className="msg-media-files-meta">
                {attachmentTypeLabel(item)}
                {item.size ? ` · ${formatFileSize(item.size)}` : ''}
              </span>
              <a href={item.url} download={item.filename || undefined} aria-label={t('msgMedia.download', { name: item.filename || t('msgMedia.sharedFiles.unnamed') })} data-track="ui.6bbbc6218c.4">
                <Download size={14} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="msg-media-files-foot">
        <span>{t('msgMedia.sharedFiles.count', { count: total })}</span>
        <button type="button" onClick={downloadAll} disabled={!items.length || downloadingAll} data-track="ui.6bbbc6218c.5">
          <Download size={14} aria-hidden />
          {downloadingAll ? t('msgMedia.sharedFiles.downloading') : t('msgMedia.sharedFiles.downloadAll')}
        </button>
      </div>
    </div>
  );
}
