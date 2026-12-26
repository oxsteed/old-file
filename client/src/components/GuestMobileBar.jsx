import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PrefetchLink from './PrefetchLink';
import { hasPageStickyBar, subscribeStickyBars } from '../utils/stickyBarRegistry';
import { MONEY_ROUTE_PREFIXES, useKeyboardOpen } from '../utils/keyboardOpen';

// Guest mobile bottom bar v2 (item 30, approved 2026-12-14 22:27,
// D-2199). Guests on mobile get Join OxSteed as the primary action and
// Sign in as the secondary action, in the same sticky bottom bar format
// as the signed-in persona buttons (D-2092). It hides on scroll down,
// returns on scroll up, stays pinned at the top and bottom of the page,
// yields to a page sticky bar, and is not rendered once signed in,
// when the persona buttons take over.
const EXCLUDED_PREFIXES = ['/admin', '/login', '/join', '/register', '/media', '/display', '/kiosk', ...MONEY_ROUTE_PREFIXES];

export default function GuestMobileBar() {
  const { t } = useTranslation();
  const location = useLocation();
  const [pageBar, setPageBar] = useState(hasPageStickyBar());
  const [hidden, setHidden] = useState(false);
  const keyboardOpen = useKeyboardOpen();
  useEffect(() => subscribeStickyBars(setPageBar), []);
  useEffect(() => {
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
  }, [location.pathname]);
  if (pageBar || keyboardOpen) return null;
  if (EXCLUDED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix))) return null;
  return (
    <nav
      className={`ox-persona-mobile-bar ox-guest-mobile-bar${hidden ? ' ox-persona-mobile-bar--hidden' : ''}`}
      aria-label={t('nav.guestBarLabel')}
      aria-hidden={hidden || undefined}
    >
      <PrefetchLink to="/join" tabIndex={hidden ? -1 : undefined} className="ox-btn ox-btn-primary ox-btn-sm ox-persona-primary">
        <span>{t('nav.joinOxsteed')}</span>
      </PrefetchLink>
      <PrefetchLink to="/login" tabIndex={hidden ? -1 : undefined} className="ox-btn ox-btn-secondary ox-btn-sm ox-persona-secondary ox-guest-mobile-secondary">
        <span>{t('nav.signIn')}</span>
      </PrefetchLink>
    </nav>
  );
}
