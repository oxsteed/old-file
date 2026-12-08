import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Download, Maximize, X, ZoomIn, ZoomOut } from 'lucide-react';
import { lightboxNextIndex, lightboxPrevIndex } from '../../utils/msgMedia';
import './MsgMedia.css';

// Slice D (item 31): in-thread image lightbox with zoom, swipe/keyboard
// navigation between images, caption, and download. Zoom is applied through
// a ref (no inline styles) and resets whenever the image changes.
export default function MessageLightbox({ images = [], index = 0, onClose, onIndexChange }) {
  const { t } = useTranslation();
  const [scale, setScale] = useState(1);
  const imgRef = useRef(null);
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);

  const count = images.length;
  const current = images[index] || null;

  useEffect(() => {
    setScale(1);
  }, [index]);

  useEffect(() => {
    if (imgRef.current) imgRef.current.style.transform = `scale(${scale})`;
  }, [scale, index]);

  const goNext = useCallback(() => {
    if (count > 1) onIndexChange?.(lightboxNextIndex(index, count));
  }, [count, index, onIndexChange]);

  const goPrev = useCallback(() => {
    if (count > 1) onIndexChange?.(lightboxPrevIndex(index, count));
  }, [count, index, onIndexChange]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
      if (event.key === 'ArrowRight') goNext();
      if (event.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, onClose]);

  if (!current) return null;

  const zoomIn = () => setScale((value) => Math.min(3, +(value + 0.5).toFixed(2)));
  const zoomOut = () => setScale((value) => Math.max(1, +(value - 0.5).toFixed(2)));

  return (
    <div
      className="msg-media-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={t('msgMedia.lightbox.title')}
      onClick={onClose}
      onTouchStart={(event) => {
        touchStartX.current = event.touches[0]?.clientX ?? null;
        touchStartY.current = event.touches[0]?.clientY ?? null;
      }}
      onTouchEnd={(event) => {
        const startX = touchStartX.current;
        const startY = touchStartY.current;
        touchStartX.current = null;
        touchStartY.current = null;
        if (startX == null || startY == null) return;
        const dx = event.changedTouches[0]?.clientX - startX;
        const dy = event.changedTouches[0]?.clientY - startY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx < 0) goNext();
          else goPrev();
        }
      }}
    >
      <div className="msg-media-lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <span className="msg-media-lightbox-count">
          {count > 1 ? t('msgMedia.lightbox.counter', { current: index + 1, total: count }) : (current.filename || '')}
        </span>
        <div className="msg-media-lightbox-actions">
          <button type="button" onClick={zoomOut} disabled={scale <= 1} aria-label={t('msgMedia.lightbox.zoomOut')} data-track-private>
            <ZoomOut size={18} aria-hidden />
          </button>
          <button type="button" onClick={zoomIn} disabled={scale >= 3} aria-label={t('msgMedia.lightbox.zoomIn')} data-track-private>
            <ZoomIn size={18} aria-hidden />
          </button>
          <button type="button" onClick={() => setScale(1)} disabled={scale === 1} aria-label={t('msgMedia.lightbox.zoomReset')} data-track-private>
            <Maximize size={18} aria-hidden />
          </button>
          <a href={current.url} download={current.filename || undefined} aria-label={t('msgMedia.lightbox.download')} data-track-private>
            <Download size={18} aria-hidden />
          </a>
          <button type="button" onClick={onClose} aria-label={t('common.close')} data-track-private>
            <X size={18} aria-hidden />
          </button>
        </div>
      </div>
      <div className="msg-media-lightbox-stage" onClick={(event) => event.stopPropagation()}>
        {count > 1 && (
          <button type="button" className="msg-media-lightbox-nav prev" onClick={goPrev} aria-label={t('msgMedia.lightbox.previous')} data-track-private>
            <ChevronLeft size={28} aria-hidden />
          </button>
        )}
        <img
          ref={imgRef}
          className="msg-media-lightbox-img"
          src={current.url}
          alt={current.caption || current.filename || t('msgMedia.lightbox.title')}
        />
        {count > 1 && (
          <button type="button" className="msg-media-lightbox-nav next" onClick={goNext} aria-label={t('msgMedia.lightbox.next')} data-track-private>
            <ChevronRight size={28} aria-hidden />
          </button>
        )}
      </div>
      {current.caption && (
        <p className="msg-media-lightbox-caption" onClick={(event) => event.stopPropagation()}>
          {current.caption}
        </p>
      )}
    </div>
  );
}
