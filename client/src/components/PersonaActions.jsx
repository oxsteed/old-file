import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PrefetchLink from './PrefetchLink';
import useNotifications from '../hooks/useNotifications';
import {
  derivePersonaActions,
  personaContextForPath,
  readLastPersonaContext,
  writeLastPersonaContext,
} from '../utils/personaActions';
import { hasPageStickyBar, subscribeStickyBars } from '../utils/stickyBarRegistry';
import { MONEY_ROUTE_PREFIXES, useKeyboardOpen } from '../utils/keyboardOpen';

// Navbar persona action buttons (item 8/24, D-2092): two buttons
// maximum, projection-driven. Desktop renders the pair in the bar;
// mobile renders the same pair in a sticky bottom bar that hides
// on scroll down, returns on scroll up, stays pinned at page top
// and bottom, never hides during a needs-attention takeover, and
// yields entirely to a page sticky bar (Book bar, cart bar).

const EXCLUDED_PREFIXES = ['/admin', '/login', '/join', '/register', '/media', '/display', '/kiosk', '/messages', '/helper/messages', ...MONEY_ROUTE_PREFIXES];

export function usePersonaActions({ user, projection, needsAttention, unreadMessages }) {
  const location = useLocation();
  const [lastContext, setLastContext] = useState(() => readLastPersonaContext(globalThis.localStorage, user?.id));
  useEffect(() => {
    setLastContext(readLastPersonaContext(globalThis.localStorage, user?.id));
  }, [user?.id]);
  useEffect(() => {
    const context = personaContextForPath(location.pathname);
    if (context && user?.id) {
      writeLastPersonaContext(globalThis.localStorage, user.id, context);
      setLastContext(context);
    }
  }, [location.pathname, user?.id]);
  return derivePersonaActions({ projection, lastContext, needsAttention, unreadMessages });
}

function ActionButton({ action, className }) {
  const { t } = useTranslation();
  return (
    <PrefetchLink
      to={action.to}
      className={`${action.primary ? 'ox-btn ox-btn-primary ox-btn-sm' : 'ox-btn ox-btn-secondary ox-btn-sm'} ${className}`}
    >
      <span>{t(action.labelKey)}</span>
      {action.badge > 0 && <span className="ox-nav-unread" aria-hidden="true">{action.badge > 99 ? '99+' : action.badge}</span>}
    </PrefetchLink>
  );
}

export function PersonaActionPair({ actions }) {
  return (
    <div className="ox-persona-actions">
      <ActionButton action={actions.primary} className="ox-persona-primary" />
      <ActionButton action={actions.secondary} className="ox-persona-secondary" />
    </div>
  );
}

export function PersonaMobileBar({ actions }) {
  const location = useLocation();
  const [pageBar, setPageBar] = useState(hasPageStickyBar());
  const [hidden, setHidden] = useState(false);
  const keyboardOpen = useKeyboardOpen();
  useEffect(() => subscribeStickyBars(setPageBar), []);
  const takeover = Boolean(actions.takeover);
  useEffect(() => {
    if (takeover) {
      setHidden(false);
      return undefined;
    }
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const atBottom = window.innerHeight + y >= document.documentElement.scrollHeight - 4;
      if (y <= 4 || atBottom) setHidden(false);
      else if (y > lastY + 8) setHidden(true);
      else if (y < lastY - 8) setHidden(false);
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [takeover, location.pathname]);
  if (pageBar || keyboardOpen) return null;
  if (EXCLUDED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))) return null;
  return (
    <div className={`ox-persona-mobile-bar${hidden ? ' ox-persona-mobile-bar--hidden' : ''}`} aria-hidden={hidden || undefined}>
      <ActionButton action={actions.primary} className="ox-persona-primary" />
      <ActionButton action={actions.secondary} className="ox-persona-secondary" />
    </div>
  );
}

// Lazy-loaded from Navbar so the persona derivation, sticky registry,
// and notifications store stay out of the PWA startup bundle.
export function PersonaButtons({ variant, user, projection, needsAttention, unreadMessages }) {
  const location = useLocation();
  const actions = usePersonaActions({ user, projection, needsAttention, unreadMessages });
  // Money and auth routes own the primary action on desktop too;
  // persona shortcuts must not compete with checkout/payment.
  if (EXCLUDED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))) return null;
  return variant === 'mobile'
    ? <PersonaMobileBar actions={actions} />
    : <PersonaActionPair actions={actions} />;
}

export function NavBell() {
  const { t } = useTranslation();
  const { unreadCount } = useNotifications();
  return (
    <PrefetchLink to="/dashboard" className="ox-btn-icon ox-icon-btn" aria-label={t('nav.notifications')} title={t('nav.notifications')}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
      {unreadCount > 0 && <span className="ox-nav-unread ox-icon-btn-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </PrefetchLink>
  );
}
