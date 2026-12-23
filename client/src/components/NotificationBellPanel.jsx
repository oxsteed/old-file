import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useNotifications from '../hooks/useNotifications';
import { notificationDestination, openNotificationDestination } from '../shared/notificationDestinations.js';
import { formatDateTime } from '../lib/format';
import './NotificationBellPanel.css';

// Bell notifications panel (approved 2026-12-14 22:35, D-2197).
// The bell used to be a link to /dashboard, so tapping it did nothing
// there. It now opens a panel: a bottom sheet on mobile and an anchored
// popover on desktop. Recent notifications come from the shared
// notifications store, so the badge, the panel and /activity agree on
// one unread rule (is_read false). Tapping a row marks it read and
// follows its target; "View all" opens /activity filtered to
// notifications. There is no separate /notifications page.
const RECENT_LIMIT = 12;

export function isNotificationUnread(n) {
  return n?.is_read === false;
}

// D-2740: the shared destination contract classifies the target.
// Admin destinations live in a separate document, so they open with
// a document navigation; consumer destinations use the SPA router.
// (The old local rule returned '/admin/support' to navigate(), which
// landed on the consumer 404.)
export function notificationTarget(n) {
  return notificationDestination(n)?.path || null;
}

export default function NotificationBellPanel() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { notifications, unreadCount, loading, error, markAsRead, markAsReadOrThrow, markAllAsRead, refresh } = useNotifications();
  const [open, setOpen] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const titleId = useId();

  const place = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const rtl = i18n.dir() === 'rtl';
    // Position through CSS custom properties set on the element, so the
    // component adds no inline style attribute.
    const el = panelRef.current;
    if (!el) return;
    el.style.setProperty('--ox-bell-top', `${Math.round(rect.bottom + 8)}px`);
    el.style.setProperty('--ox-bell-inset', `${Math.round(rtl ? rect.left : window.innerWidth - rect.right)}px`);
  }, [i18n]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    place();
    void refresh?.();
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const onPointer = (e) => {
      if (panelRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', place);
    const focusTimer = setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', place);
    };
  }, [open, place, close, refresh]);

  const recent = (notifications || []).slice(0, RECENT_LIMIT);

  const openRow = async (n) => {
    // D-2743: mark read first and only follow the destination when
    // the server confirmed it. A failed mark keeps the panel open
    // with the row still unread (honest count), instead of the old
    // swallowed failure that navigated away and left the badge lit.
    // Awaiting also means a document navigation to /admin/* cannot
    // cancel the mark-read request on unload.
    if (busyId != null) return;
    setMarkFailed(false);
    if (isNotificationUnread(n)) {
      setBusyId(n.id);
      try {
        await (markAsReadOrThrow || markAsRead)(n.id);
      } catch {
        setBusyId(null);
        setMarkFailed(true);
        return;
      }
      setBusyId(null);
    }
    close(false);
    openNotificationDestination(notificationTarget(n), { navigate });
  };

  const go = (path) => { close(false); navigate(path); };

  const label = unreadCount > 0
    ? t('notificationPanel.bellLabelUnread', { count: unreadCount })
    : t('nav.notifications');

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="ox-btn-icon ox-icon-btn ox-bell-button"
        aria-label={label}
        title={t('nav.notifications')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))} data-track="ui.0480d4a651.1"
       
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unreadCount > 0 && <span className="ox-nav-unread ox-icon-btn-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {open && createPortal(
        <div className="ox-bell-layer" dir={i18n.dir()}>
          <div className="ox-bell-backdrop" aria-hidden="true" />
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="ox-bell-panel"
          >
            <div className="ox-bell-head">
              <h2 id={titleId} className="ox-bell-title">{t('notificationPanel.title')}</h2>
              {unreadCount > 0 && <span className="ox-bell-count">{t('notificationPanel.unreadCount', { count: unreadCount })}</span>}
              <button
                type="button"
                className="ox-bell-text-btn ox-bell-mark-all"
                onClick={() => markAllAsRead()}
                disabled={unreadCount === 0} data-track="ui.0480d4a651.2"
               
              >
                {t('notificationPanel.markAllRead')}
              </button>
              <button type="button" className="ox-bell-icon-btn" aria-label={t('notificationPanel.close')} onClick={() => close()} data-track="ui.0480d4a651.3">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            {markFailed && (
              <p className="ox-bell-empty" role="alert">{t('notificationPanel.markReadFailed')}</p>
            )}
            <div className="ox-bell-list" role="list">
              {loading && recent.length === 0 ? (
                <p className="ox-bell-empty" role="status">{t('notificationPanel.loading')}</p>
              ) : error && recent.length === 0 ? (
                <div className="ox-bell-empty" role="alert">
                  <p className="ox-bell-empty-title">{t('notificationPanel.loadFailedTitle')}</p>
                  <p>{t('notificationPanel.loadFailedBody')}</p>
                  <button type="button" className="ox-bell-text-btn" onClick={() => refresh?.()} data-track-private>
                    {t('notificationPanel.retry')}
                  </button>
                </div>
              ) : recent.length === 0 ? (
                <div className="ox-bell-empty">
                  <p className="ox-bell-empty-title">{t('notificationPanel.emptyTitle')}</p>
                  <p>{t('notificationPanel.emptyBody')}</p>
                </div>
              ) : recent.map((n) => {
                const unread = isNotificationUnread(n);
                return (
                  <div role="listitem" key={n.id} className={`ox-bell-row${unread ? ' ox-bell-row--unread' : ''}`}>
                    <button type="button" className="ox-bell-row-main" onClick={() => openRow(n)} data-track="ui.0480d4a651.4">
                      <span className="ox-bell-dot" aria-hidden="true" />
                      <span className="ox-bell-row-text">
                        <span className="ox-bell-row-title">
                          {n.title}
                          {unread && <span className="ox-bell-sr">{t('notificationPanel.unread')}</span>}
                        </span>
                        {n.body && <span className="ox-bell-row-body">{n.body}</span>}
                        {n.created_at && <span className="ox-bell-row-time">{formatDateTime(n.created_at)}</span>}
                      </span>
                    </button>
                    {unread && (
                      <button
                        type="button"
                        className="ox-bell-icon-btn"
                        aria-label={t('notificationPanel.markReadLabel', { title: n.title })}
                        title={t('notificationPanel.markRead')}
                        onClick={() => markAsRead(n.id)} data-track="ui.0480d4a651.5"
                       
                      >
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="ox-bell-foot">
              <button type="button" className="ox-bell-text-btn" onClick={() => go('/activity?filter=notifications')} data-track="ui.0480d4a651.6">
                {t('notificationPanel.viewAll')}
              </button>
              <button type="button" className="ox-bell-text-btn" onClick={() => go('/settings/notifications')} data-track="ui.0480d4a651.7">
                {t('notificationPanel.preferences')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
