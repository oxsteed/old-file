import React, { createContext, useCallback, useContext, useMemo, useRef, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { trapMediaDialogFocus } from './mediaDialogFocus';

const MediaGuestGateContext = createContext(null);

export function useMediaGuestGate() {
  const ctx = useContext(MediaGuestGateContext);
  const navigate = useNavigate();
  const location = useLocation();
  const requireLoginFallback = useCallback((path) => {
    navigate('/login', { state: { from: path || `${location.pathname}${location.search}` } });
  }, [navigate, location.pathname, location.search]);
  if (ctx) return ctx;
  return { requireLogin: requireLoginFallback };
}

export function MediaGuestGateProvider({ children }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [returnTo, setReturnTo] = useState('/media');
  const dialog = useRef(null);
  const trigger = useRef(null);
  useLayoutEffect(() => {
    if (!open) {
      const target = trigger.current;
      trigger.current = null;
      // The dialog has just unmounted. Restore before paint, rather than
      // leaving keyboard focus on the document until an arbitrary frame.
      if (target?.isConnected) target.focus?.();
      return undefined;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = event => {
      if (event.key === 'Escape') setOpen(false);
      trapMediaDialogFocus(event, dialog.current);
    };
    document.addEventListener('keydown', handleKey);
    dialog.current?.querySelector('button')?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const requireLogin = useCallback((path) => {
    trigger.current = document.activeElement;
    setReturnTo(path || `${location.pathname}${location.search}`);
    setOpen(true);
  }, [location.pathname, location.search]);

  const value = useMemo(() => ({ requireLogin }), [requireLogin]);

  return (
    <MediaGuestGateContext.Provider value={value}>
      {children}
      {open && (
        <div className="media-verification-dialog media-guest-dialog" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); setOpen(false); } }}>
          <div ref={dialog} className="media-verification-form" role="dialog" aria-modal="true" aria-labelledby="media-guest-sign-in-title">
            <button type="button" className="media-dialog-close" onClick={() => setOpen(false)} aria-label={t('media.shell.close')} data-track="ui.58c7594604.1">
              <span aria-hidden="true">×</span>
            </button>
            <h2 id="media-guest-sign-in-title">{t('media.guestSignIn.title')}</h2>
            <p>{t('media.guestSignIn.body')}</p>
            <div className="media-guest-sign-in-actions">
              <Link to="/login" state={{ from: returnTo }} className="media-primary-button" onClick={() => setOpen(false)}>
                {t('media.guestSignIn.signIn')}
              </Link>
              <button type="button" className="media-text-button" onClick={() => setOpen(false)} data-track="ui.58c7594604.2">
                {t('media.guestSignIn.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </MediaGuestGateContext.Provider>
  );
}
