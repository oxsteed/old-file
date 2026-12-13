import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PrefetchLink from './PrefetchLink';
import {
  derivePersonaActions,
  personaContextForPath,
  readLastPersonaContext,
  writeLastPersonaContext,
} from '../utils/personaActions';
import { hasPageStickyBar, subscribeStickyBars } from '../utils/stickyBarRegistry';

// Navbar persona action buttons (item 8/24, D-2092): two buttons
// maximum, projection-driven. Desktop renders the pair in the bar;
// mobile renders the same pair in a sticky bottom bar that hides
// on scroll down, returns on scroll up, stays pinned at page top
// and bottom, never hides during a needs-attention takeover, and
// yields entirely to a page sticky bar (Book bar, cart bar).

const EXCLUDED_PREFIXES = ['/admin', '/login', '/join', '/register', '/media', '/display', '/kiosk'];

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
  if (pageBar) return null;
  if (EXCLUDED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))) return null;
  return (
    <div className={`ox-persona-mobile-bar${hidden ? ' ox-persona-mobile-bar--hidden' : ''}`} aria-hidden={hidden || undefined}>
      <ActionButton action={actions.primary} className="ox-persona-primary" />
      <ActionButton action={actions.secondary} className="ox-persona-secondary" />
    </div>
  );
}
