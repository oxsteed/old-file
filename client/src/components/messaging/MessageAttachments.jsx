import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FileText, Film, ImageOff, Paperclip, RotateCcw } from 'lucide-react';
import { isImageAttachment, attachmentLabel } from '../../utils/messageAttachments';
import {
  attachmentTypeLabel,
  formatFileSize,
  isPdfAttachment,
  isVideoAttachment,
} from '../../utils/msgMedia';
import MessageLightbox from './MessageLightbox';
import VoiceNotePlayer from './VoiceNotePlayer';
import { isVoiceAttachment } from './msgComposerUtils';
import SharedCartCard from './SharedCartCard.jsx';
import './MsgMedia.css';

// Slice D (items 31-33, 38, 39): renders message attachments. Images open
// in the lightbox, videos play inline, PDFs show an inline preview, and
// every non-image file shows its type and size. Captions render under
// their image. Voice notes (slice C, item 22) keep their audio player;
// the duration comes from the message metadata.
export default function MessageAttachments({ attachments, metadata }) {
  const { t } = useTranslation();
  const [lightboxIndex, setLightboxIndex] = useState(null);
  // D-2411: attachment state machine. A failed photo stays honestly
  // broken until a retry reload actually succeeds; retry remounts the
  // image with a fresh request instead of faking success.
  const [imageState, setImageState] = useState({});

  const images = useMemo(
    () => (attachments || []).filter((att) => att?.type !== 'shared_cart' && isImageAttachment(att)),
    [attachments],
  );

  if (!attachments?.length) return null;

  const openLightbox = (att) => {
    const idx = images.findIndex((item) => item.url === att.url);
    if (idx >= 0) setLightboxIndex(idx);
  };

  return (
    <div className="messages-bubble-files msg-media-files">
      {attachments.map((att, position) => {
        const key = att?.url || `${att?.type || 'att'}-${position}`;
        if (att?.type === 'shared_cart') {
          return <SharedCartCard key={att.shared_cart_id || att.share_token || att.url || 'shared-cart'} att={att} />;
        }
        if (isVoiceAttachment(att)) {
          return (
            <VoiceNotePlayer
              key={key}
              src={att.url}
              durationSeconds={metadata?.kind === 'voice' ? metadata.durationSeconds : undefined}
              label={attachmentLabel(att)}
            />
          );
        }
        if (isImageAttachment(att)) {
          const state = imageState[key] || { status: 'loading', attempt: 0 };
          const retrySrc = state.attempt > 0
            ? `${att.url}${String(att.url).includes('?') ? '&' : '?'}oxsRetry=${state.attempt}`
            : att.url;
          return (
            <figure key={key} className="msg-media-image-figure">
              {state.status === 'error' ? (
                <div className="msg-media-image-error" role="alert">
                  <ImageOff size={22} aria-hidden />
                  <span>{t('msgMedia.imageLoadFailed')}</span>
                  <button
                    type="button"
                    className="msg-media-image-retry"
                    onClick={() => setImageState((prev) => ({
                      ...prev,
                      [key]: { status: 'retrying', attempt: state.attempt + 1 },
                    }))}
                    data-track-private
                  >
                    <RotateCcw size={15} aria-hidden />
                    {t('messages.retry')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="msg-media-image-button"
                  onClick={() => openLightbox(att)}
                  aria-label={t('msgMedia.lightbox.open', { name: attachmentLabel(att) })} data-track-private
                >
                  <img
                    key={state.attempt}
                    src={retrySrc}
                    alt={att.caption || attachmentLabel(att)}
                    loading="lazy"
                    onLoad={() => setImageState((prev) => ({ ...prev, [key]: { ...state, status: 'loaded' } }))}
                    onError={() => setImageState((prev) => ({ ...prev, [key]: { ...state, status: 'error' } }))}
                  />
                </button>
              )}
              {att.caption && <figcaption className="msg-media-caption">{att.caption}</figcaption>}
            </figure>
          );
        }
        if (isVideoAttachment(att)) {
          const state = imageState[key] || { status: 'loading', attempt: 0 };
          const retrySrc = state.attempt > 0
            ? `${att.url}${String(att.url).includes('?') ? '&' : '?'}oxsRetry=${state.attempt}`
            : att.url;
          return (
            <figure key={key} className="msg-media-video-figure">
              {state.status === 'error' ? (
                <div className="msg-media-image-error" role="alert">
                  <ImageOff size={22} aria-hidden />
                  <span>{t('msgMedia.videoLoadFailed')}</span>
                  <button
                    type="button"
                    className="msg-media-image-retry"
                    onClick={() => setImageState((prev) => ({ ...prev, [key]: { status: 'retrying', attempt: state.attempt + 1 } }))}
                    data-track-private
                  >
                    <RotateCcw size={15} aria-hidden />
                    {t('messages.retry')}
                  </button>
                </div>
              ) : (
                /* eslint-disable-next-line jsx-a11y/media-has-caption */
                <video
                  key={state.attempt}
                  className="msg-media-video"
                  src={retrySrc}
                  controls
                  preload="metadata"
                  onLoadedData={() => setImageState((prev) => ({ ...prev, [key]: { ...state, status: 'loaded' } }))}
                  onError={() => setImageState((prev) => ({ ...prev, [key]: { ...state, status: 'error' } }))}
                >
                  {t('msgMedia.video.unsupported')}
                </video>
              )}
              {att.caption && <figcaption className="msg-media-caption">{att.caption}</figcaption>}
              <div className="msg-media-file-meta">
                <span className="msg-media-file-name">{attachmentLabel(att)}</span>
                <span>{attachmentTypeLabel(att)}</span>
                {att.size ? <span>{formatFileSize(att.size)}</span> : null}
                <a href={att.url} target="_blank" rel="noopener noreferrer" download={att.filename || att.name || undefined} aria-label={t('msgMedia.download', { name: attachmentLabel(att) })} data-track-private>
                  <Download size={14} aria-hidden />
                </a>
              </div>
            </figure>
          );
        }
        if (isPdfAttachment(att)) {
          return (
            <figure key={key} className="msg-media-pdf-figure">
              <embed className="msg-media-pdf-preview" src={att.url} type="application/pdf" title={attachmentLabel(att)} />
              <div className="msg-media-file-meta">
                <FileText size={14} aria-hidden />
                <span className="msg-media-file-name">{attachmentLabel(att)}</span>
                <span>{attachmentTypeLabel(att)}</span>
                {att.size ? <span>{formatFileSize(att.size)}</span> : null}
                <a href={att.url} download={att.filename || undefined} aria-label={t('msgMedia.download', { name: attachmentLabel(att) })} data-track-private>
                  <Download size={14} aria-hidden />
                </a>
              </div>
            </figure>
          );
        }
        return (
          <div key={key} className="msg-media-file-row">
            <Paperclip size={14} aria-hidden />
            <span className="msg-media-file-name">{attachmentLabel(att)}</span>
            <span>{attachmentTypeLabel(att)}</span>
            {att.size ? <span>{formatFileSize(att.size)}</span> : null}
            <a href={att.url} target="_blank" rel="noopener noreferrer" download={att.filename || undefined} aria-label={t('msgMedia.download', { name: attachmentLabel(att) })} data-track-private>
              <Download size={14} aria-hidden />
            </a>
          </div>
        );
      })}
      {lightboxIndex !== null && (
        <MessageLightbox
          images={images.map((att) => ({
            url: att.url,
            filename: att.filename || att.name || null,
            caption: att.caption || null,
          }))}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onIndexChange={setLightboxIndex}
        />
      )}
    </div>
  );
}
