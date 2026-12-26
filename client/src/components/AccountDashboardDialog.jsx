import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import '../styles/AccountDashboardExperience.css';

// Shared only by the two account dashboard dialog wrappers. Keep the same
// close/escape/backdrop behavior, adding focus containment and restoration.
export default function AccountDashboardDialog({ open, onClose, title, children, closeTrack }) {
  const { t } = useTranslation();
  const heading = useId();
  const panel = useRef(null);
  const close = useRef(null);
  const callback = useRef(onClose);
  callback.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prior = document.activeElement;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    close.current?.focus();
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        callback.current?.();
      } else if (event.key === 'Tab') {
        const items = [...(panel.current?.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])') || [])]
          .filter(node => node.getClientRects().length && !node.closest('[hidden],[inert]'));
        const first = items[0], last = items.at(-1);
        if (!items.length || event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement)) || !event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    const onFocus = event => {
      if (!panel.current?.contains(event.target)) close.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocus);
    return () => {
      document.body.style.overflow = priorOverflow;
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocus);
      if (prior?.isConnected) prior.focus();
    };
  }, [open]);
  if (!open) return null;
  return <div className="ox-dashboard-dialog-overlay" onClick={event => { if (event.target===event.currentTarget) callback.current?.(); }}>
    <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={heading} className="ox-dashboard-dialog">
      <header className="ox-dashboard-dialog-heading">
        <h2 id={heading}>{title}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label={t('common.close')} className="ox-account-action ox-account-action--tertiary" data-track={closeTrack}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
      </header>
      {children}
    </div>
  </div>;
}
