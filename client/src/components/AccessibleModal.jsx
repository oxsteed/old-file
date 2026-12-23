import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import './AccessibleModal.css';

// D-3162: one modal shell. Every dialog gets a visible close button,
// Escape, focus trap with restore, body scroll lock, and a panel that
// never exceeds the viewport, so actions cannot fall below the fold.
export default function AccessibleModal({ isOpen, onClose, labelledBy, children, maxWidth = 560, closeDisabled = false }) {
  const { t } = useTranslation();
  const panelRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!closeDisabled) onClose?.();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
        last.scrollIntoView({ block: 'nearest' });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused?.focus) previouslyFocused.focus();
    };
  }, [isOpen, onClose, closeDisabled]);

  if (!isOpen) return null;
  return (
    <div className="ox-modal-overlay" onClick={closeDisabled ? undefined : onClose}>
      <div
        ref={panelRef}
        className="ox-modal-panel"
        style={{ maxWidth }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          ref={closeRef}
          type="button"
          className="ox-modal-close"
          aria-label={t('common.close')}
          disabled={closeDisabled}
          onClick={onClose}
          data-track-private
        >
          ×
        </button>
        {children}
      </div>
    </div>
  );
}
