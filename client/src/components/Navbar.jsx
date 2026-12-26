import { Suspense, lazy, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageShellContext } from './PageShellContext';
import useUnreadMessages from '../hooks/useUnreadMessages';
import useNeedsAttention from '../hooks/useNeedsAttention';
// Persona pair, mobile bar, and bell load lazily: their derivation
// and the notifications store stay out of the PWA startup bundle.
const PersonaButtons = lazy(() => import('./PersonaActions').then((m) => ({ default: m.PersonaButtons })));
const NavBell = lazy(() => import('./NotificationBellPanel'));
const GuestMobileBar = lazy(() => import('./GuestMobileBar'));
import { useLocation } from 'react-router-dom';
import PrefetchLink from './PrefetchLink';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { uploadProfilePhoto } from '../api/uploads';
import api from '../api/axios';
import { useTranslation } from 'react-i18next';
import ThemeToggle from './ThemeToggle';
import LanguageSelector from './LanguageSelector';
const BusinessSwitcher = lazy(() => import('./BusinessSwitcher'));
import { navbarNavigation, navbarLinkActive } from '../utils/navbarNavigation';
import { navItemDisplayLabel } from '../utils/tenantNavigation';
import { footerNavigation } from '../utils/footerNavigation';
import useAccessProjection from '../hooks/useAccessProjection';
import { useNavDisclosure } from '../hooks/useNavDisclosure';
import { useIsMobile } from '../hooks/useIsMobile';
import { useSupportWorkspaceAccess } from '../hooks/useSupportWorkspaceAccess';
import { openCommandPalette } from './CommandPalette';
import '../styles/BusinessSwitcher.css';
import { OxSteedIcon } from './OxSteedIcon';
import { useFeatureAccess } from './featureAccess/FeatureAccessContext';
import { filterNavItems } from '../utils/featureAccess';
import './Navbar.css';

export { OxSteedIcon };

// Shared trusted CSS for the mounted navbar and script-free customer snapshot.

export default function Navbar() {
  const { user, logout } = useAuth();
  const { t } = useTranslation();
  const { t: accessT } = useTranslation('common');
  const insidePageShell = useContext(PageShellContext);
  const location = useLocation();
  // N-6: the bar used to load 100 notifications on every page and never render
  // them. Notification surfaces (Dashboard, Media) load them where they show.
  const { unreadCount: unreadMsgs } = useUnreadMessages();
  const applicationBadge = useNeedsActionBadge(!!user);
  // D-2093: orders/requests, payment, and confirmation classes for
  // the persona takeover, from the account aggregate endpoint. The
  // application class above keeps its existing badge source.
  const needsAttention = useNeedsAttention(!!user);
  const accessProjection = useAccessProjection(user);
  const showSupportWorkspaceNav = useSupportWorkspaceAccess(user);
  // WP-104: navigation is projection-only; every account lands in the
  // customer workspace and the dashboard is always /dashboard.
  const dashboardPath = '/dashboard';
  const featureAccess = useFeatureAccess();
  const rawNavigation = navbarNavigation(user, { dashboardPath, showSupportWorkspace: showSupportWorkspaceNav, projection: accessProjection });
  // Access control center: links into sectors that are off or closed to
  // this person are hidden, and new accounts see only the starter set.
  const navigation = {
    ...rawNavigation,
    primary: filterNavItems(rawNavigation.primary, featureAccess),
    account: filterNavItems(rawNavigation.account, featureAccess),
  };
  const personaProps = {
    user,
    projection: accessProjection,
    unreadMessages: unreadMsgs,
    needsAttention: {
      ...needsAttention,
      application: { count: applicationBadge, to: '/settings/access' },
    },
  };
  const currentMode = navigation.mode;
  const authorizedOrganizations = accessProjection?.access?.organizations || [];
  const { open: mobileOpen, setOpen: setMobileOpen, containerRef: mobileRef, triggerRef: mobileTriggerRef, panelId: mobilePanelId } = useNavDisclosure(currentMode);
  // One visibility projection (D-2483): desktop and mobile controls are
  // alternatives, not duplicates. Rendering both mounted two bells, two
  // message links and two account menus (two notification subscriptions,
  // duplicate accessible names) and let CSS hide one. Render only the
  // projection the viewport uses; the breakpoint is the shared token.
  const isMobile = useIsMobile();
  useEffect(() => { if (!isMobile && mobileOpen) setMobileOpen(false); }, [isMobile, mobileOpen, setMobileOpen]);
  const accountItems = navigation.account;

  const isActive = (path) => location.pathname === path;
  // N-16: the guest bar offers the same discovery destinations the footer's
  // Explore and first Resources links do, taken from one source so they cannot drift.
  // The bar takes only the first three Explore links (D-1805): the footer
  // column grew to six, and all six plus the Resources links measure ~1750px
  // in French at a 1600px viewport, overflowing the desktop bar. The full
  // six stay in the footer; the bar keeps Discover, Find Help, Order Food.
  const guestPrimaryLinks = (() => {
    const groups = footerNavigation(null);
    const explore = (groups.find((group) => group.id === 'explore')?.links || []).slice(0, 3);
    const resources = (groups.find((group) => group.id === 'resources')?.links || []).slice(0, 2);
    return filterNavItems([...explore, ...resources], featureAccess);
  })();

  // N-11: the expanded mobile menu is a modal dialog. Focus moves into it on
  // open, Tab and Shift+Tab stay inside the bar and panel, and Escape (handled
  // by useNavDisclosure) closes it and returns focus to the menu button.
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const root = mobileRef.current;
    if (!root) return undefined;
    const focusable = () => Array.from(root.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter((node) => node.offsetParent !== null);
    const panel = root.querySelector('.ox-nav-mobile-menu');
    const first = panel ? Array.from(panel.querySelectorAll('a[href], button:not([disabled])')).find((node) => node.offsetParent !== null) : null;
    first?.focus();
    const onKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, mobileRef]);

  // N-12: pages that mount the bar by hand (outside PageShell) still get the
  // skip link; it lands on the page's main landmark whether or not it has the id.
  const skipToMain = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById('main-content') || document.querySelector('main, [role="main"]');
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
    target.scrollIntoView({ block: 'start' });
  };

  return (
    <>
    {!insidePageShell && (
      <a href="#main-content" className="skip-nav" onClick={skipToMain} data-track="ui.0b9e115b87.8">
        {accessT('navigation.skipToMainContent')}
      </a>
    )}
    <nav
      ref={mobileRef}
      data-nav-disclosure
      className="ox-navbar"
      data-guest={user ? undefined : 'true'}
      aria-label={t('common.aria.mainNavigation')}
      style={{
        position: 'sticky',
        zIndex: 50,
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        background: 'var(--color-nav-bg)',
        borderBottom: '1px solid var(--color-nav-border)',
      }}
    >
      <div className="ox-container ox-navbar-container">
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          height: '3.75rem',
        }}>
          {/* Logo */}
          <PrefetchLink
            to="/"
            aria-label="OxSteed"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              textDecoration: 'none',
              color: 'var(--color-text)',
              fontWeight: 700,
              fontSize: 'var(--text-xl)',
              minHeight: '44px',
            }}
          >
            <OxSteedIcon size={28} />
            <span className="ox-nav-brand-text">
              <span className="ox-nav-brand-name">OxSteed</span>
            </span>
          </PrefetchLink>

          {/* Desktop nav links */}
          {!isMobile && (
          <div className="ox-nav-desktop" style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
          }}>
            {user ? (
              <>
                {filterNavItems([
                  { id: 'findHelp', to: '/helpers', labelKey: 'nav.findHelp' },
                  { id: 'browseJobs', to: '/jobs', labelKey: 'nav.browseJobs' },
                  { id: 'orderFood', to: '/restaurants', labelKey: 'nav.orderFood' },
                  { id: 'discover', to: '/discover', labelKey: 'nav.discover' },
                ], featureAccess).map(item => (
                  <NavLink key={item.id} to={item.to} active={navbarLinkActive(item, location.pathname, currentMode)}>
                    {t(item.labelKey)}
                  </NavLink>
                ))}
                <Suspense fallback={null}><PersonaButtons variant="desktop" {...personaProps} /></Suspense>
              </>
            ) : (
              <>
                {guestPrimaryLinks.map((item, index) => (
                  <NavLink key={item.to} to={item.to} className={index >= 3 ? 'ox-nav-guest-secondary' : undefined} active={navbarLinkActive(item, location.pathname, 'customer')}>{t(item.labelKey)}</NavLink>
                ))}
                <NavLink to="/login" active={isActive('/login')}>{t('nav.signIn')}</NavLink>
                {/* Customer-first entry point: /join captures intent without
                    granting professional access or asking for a persona switch. */}
                <PrefetchLink
                  to="/join"
                  className="ox-btn ox-btn-primary ox-btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  {t('nav.postJob')}
                </PrefetchLink>
              </>
            )}
            {!user && <span className="ox-nav-preferences" data-nav-preferences="desktop-guest"><LanguageSelector /><ThemeToggle /></span>}
            {/* Visible search field: opens the palette; Ctrl K keeps working. */}
            <button
              type="button"
              className="ox-nav-search-pill"
              aria-label={t('commandPalette.title')}
              title={t('commandPalette.title')}
              onClick={openCommandPalette}
              data-track="ui.0b9e115b87.4"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.5" y2="16.5" />
              </svg>
              <span className="ox-nav-search-label">{t('commandPalette.search')}</span>
              <kbd className="ox-nav-kbd-hint">Ctrl K</kbd>
            </button>
            {user && (
              <>
                {/* Single home (D-2305): signed-in language and theme live
                    in the desktop bar top right, after search and before
                    bell/messages/avatar. The account panel footer copy is
                    gone; its dropdown clipped at the panel bottom edge. */}
                <span className="ox-nav-preferences" data-nav-preferences="desktop">
                  <LanguageSelector />
                  <ThemeToggle />
                </span>
                <Suspense fallback={<span className="ox-btn-icon ox-icon-btn" aria-hidden="true" />}><NavBell /></Suspense>
                <PrefetchLink to="/messages" className="ox-btn-icon ox-icon-btn" aria-label={t('nav.messages')} title={t('nav.messages')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                  {unreadMsgs > 0 && <span className="ox-nav-unread ox-icon-btn-badge" aria-hidden="true">{unreadMsgs > 99 ? '99+' : unreadMsgs}</span>}
                </PrefetchLink>
                <AccountDisclosure items={accountItems} mode={currentMode} logout={logout} user={user} authorizedOrganizations={authorizedOrganizations} unreadMessages={unreadMsgs} applicationBadge={applicationBadge} needsAttention={needsAttention} />
              </>
            )}
          </div>
          )}

          {/* Mobile: keep persistent controls intentionally small. Account and
              workspace selectors live in the expanded menu below. */}
          {isMobile && (
          <div className="ox-nav-mobile-controls" style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 'var(--space-2)',
            marginInlineStart: 'auto',
          }}>
            {user && (
              <>
                <Suspense fallback={<span className="ox-btn-icon ox-icon-btn" aria-hidden="true" />}><NavBell /></Suspense>
                <PrefetchLink to="/messages" className="ox-btn-icon ox-icon-btn" aria-label={t('nav.messages')} title={t('nav.messages')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                  {unreadMsgs > 0 && <span className="ox-nav-unread ox-icon-btn-badge" aria-hidden="true">{unreadMsgs > 99 ? '99+' : unreadMsgs}</span>}
                </PrefetchLink>
              </>
            )}
            <button
              type="button"
              aria-label={t('commandPalette.title')}
              title={t('commandPalette.title')}
              onClick={openCommandPalette}
              className="ox-btn-icon"
              style={{ color: 'var(--color-nav-link)' }} data-track="ui.0b9e115b87.5"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.5" y2="16.5" />
              </svg>
            </button>
            {user && (
              <AccountDisclosure items={accountItems} mode={currentMode} logout={logout} user={user} authorizedOrganizations={authorizedOrganizations} unreadMessages={unreadMsgs} applicationBadge={applicationBadge} needsAttention={needsAttention} mobile onNavigate={() => setMobileOpen(false)} />
            )}
            <button
              ref={mobileTriggerRef}
              type="button"
              aria-controls={mobilePanelId}
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label={mobileOpen ? t('nav.closeMenu') : t('nav.openMenu')}
              aria-expanded={mobileOpen}
              className="ox-btn-icon"
              style={{ color: 'var(--color-nav-link)' }} data-track="ui.0b9e115b87.2"
            >
              <svg width="22" height="22" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round">
                {mobileOpen ? (
                  <><line x1="6" y1="6" x2="18" y2="18" /><line x1="6" y1="18" x2="18" y2="6" /></>
                ) : (
                  <><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></>
                )}
              </svg>
            </button>
          </div>
          )}
        </div>

        {/* Mobile menu */}
        {isMobile && mobileOpen && (
          <div id={mobilePanelId} className="ox-nav-mobile-menu" role="dialog" aria-modal="true" aria-label={t('common.aria.mainNavigation')}>
            {/* Single home (D-2305): no Search row in the hamburger; the
                navbar search button stays. Language and theme sit at the
                top of the menu, top right. */}
            <div className="ox-nav-mobile-preferences" data-nav-preferences="mobile">
              <LanguageSelector />
              <ThemeToggle />
            </div>
            {user ? (
              <>
                {navigation.primary.map(item => (
                  <MobileNavLink key={item.id} to={item.to} onClick={() => setMobileOpen(false)} active={navbarLinkActive(item, location.pathname, currentMode)} primary={item.primary}>
                    {t(item.labelKey)}
                    {item.id === 'messages' && <UnreadBadge count={unreadMsgs} />}
                  </MobileNavLink>
                ))}
              </>
            ) : (
              <>
                {guestPrimaryLinks.map((item) => (
                  <MobileNavLink key={item.to} to={item.to} onClick={() => setMobileOpen(false)}>{t(item.labelKey)}</MobileNavLink>
                ))}
                <MobileNavLink to="/login" onClick={() => setMobileOpen(false)}>{t('nav.signIn')}</MobileNavLink>
                <div
                  style={{
                    marginTop: 'var(--space-2)',
                    paddingTop: 'var(--space-2)',
                    borderTop: '1px solid var(--color-border)',
                  }}
                >
                  <MobileNavLink to="/join" onClick={() => setMobileOpen(false)} primary>
                    {t('nav.postJob')}
                  </MobileNavLink>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* G-41: while the access projection is loading or failed, the nav is
          customer-only by design (fail closed). Say so transiently instead
          of silently dropping every workspace link; the strip clears when
          the projection resolves. */}
      {navigation.projectionNotice && (
        <div
          role="status"
          className="ox-nav-projection-notice"
          style={{
            padding: '0.375rem 1rem',
            fontSize: 'var(--text-sm)',
            textAlign: 'center',
            color: 'var(--color-text)',
            background: 'var(--color-surface-2)',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          {accessT(navigation.projectionNotice === 'loading'
            ? 'progressiveAccess.home.workspaceLinksLoading'
            : navigation.projectionNotice === 'rollback'
              ? 'progressiveAccess.home.workspaceLinksUnavailableNoRetry'
              : 'progressiveAccess.home.workspaceLinksUnavailable')}
        </div>
      )}

      {/* Responsive hide/show via CSS */}
    </nav>
    {user && <Suspense fallback={null}><PersonaButtons variant="mobile" {...personaProps} /></Suspense>}
    {!user && <Suspense fallback={null}><GuestMobileBar /></Suspense>}
    </>
  );
}

function NavLink({ to, children, active, primary, className }) {
  return (
    <PrefetchLink
      to={to}
      aria-current={active ? 'page' : undefined}
      className={primary ? 'ox-btn ox-btn-primary ox-nav-primary' : `ox-nav-link${className ? ` ${className}` : ''}`}
      style={{
        fontSize: 'var(--text-sm)',
        fontWeight: active ? 600 : 500,
        color: primary ? 'var(--color-on-action)' : active ? 'var(--color-primary)' : 'var(--color-nav-link)',
        textDecoration: 'none',
        padding: '0.375rem 0.625rem',
        minHeight: '44px',
        borderRadius: 'var(--radius-md)',
        transition: 'color var(--transition-fast), background var(--transition-fast)',
        display: 'inline-flex',
        alignItems: 'center',
        flexShrink: 0,
        whiteSpace: 'nowrap',
      }}
      onMouseEnter={e => {
        if (primary) e.currentTarget.style.background = 'var(--color-action-hover)';
        if (!active && !primary) {
          e.currentTarget.style.color = 'var(--color-nav-link-hover)';
          e.currentTarget.style.background = 'var(--color-surface-2)';
        }
      }}
      onMouseLeave={e => {
        e.currentTarget.style.color = primary ? 'var(--color-on-action)' : active ? 'var(--color-primary)' : 'var(--color-nav-link)';
        e.currentTarget.style.background = primary ? 'var(--color-action)' : 'transparent';
      }}
    >
      {children}
    </PrefetchLink>
  );
}

function MobileNavLink({ to, children, onClick, active, primary }) {
  const baseStyle = {
    display: 'flex',
    alignItems: 'center',
    minHeight: '44px',
    padding: '0.5rem 0.75rem',
    borderRadius: 'var(--radius-md)',
    fontSize: 'var(--text-sm)',
    fontWeight: primary ? 600 : 500,
    textDecoration: 'none',
    transition: 'background var(--transition-fast), color var(--transition-fast)',
    color: primary ? 'var(--color-on-action)' : active ? 'var(--color-primary)' : 'var(--color-nav-link)',
    background: primary ? 'var(--color-action)' : 'transparent',
    textAlign: 'end',
    justifyContent: 'flex-end',
    marginTop: primary ? 'var(--space-2)' : 0,
  };

  return (
    <PrefetchLink
      to={to}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={primary ? 'ox-nav-primary' : undefined}
      style={baseStyle}
      onMouseEnter={e => {
        if (primary) e.currentTarget.style.background = 'var(--color-action-hover)';
        if (!primary) e.currentTarget.style.background = 'var(--color-surface-2)';
        if (!primary) e.currentTarget.style.color = 'var(--color-nav-link-hover)';
      }}
      onMouseLeave={e => {
        e.currentTarget.style.background = primary ? 'var(--color-action)' : 'transparent';
        e.currentTarget.style.color = primary ? 'var(--color-on-action)' : active ? 'var(--color-primary)' : 'var(--color-nav-link)';
      }}
    >
      {children}
    </PrefetchLink>
  );
}

function UnreadBadge({ count }) {
  if (count <= 0) return null;
  return <span className="ox-nav-unread">{count}</span>;
}



// Identity shown at the top of the account menu. The /auth/me user shape
// varies, so resolve defensively: name fields first, email as the fallback,
// and no header at all when neither resolves.
function accountIdentity(user) {
  const name = user?.name || user?.fullName || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || '';
  const email = user?.email || '';
  if (!name && !email) return null;
  const source = name || email;
  const initials = source.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase() || '?';
  return { name, email, initials };
}

function AccountAvatar({ user, initials, className = '' }) {
  const src = user?.profile_photo_url || '';
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return (
      <span className={`ox-nav-account-avatar ${className}`.trim()}>
        <img src={src} alt="" onError={() => setBroken(true)} />
      </span>
    );
  }
  return <span className={`ox-nav-account-avatar ${className}`.trim()} aria-hidden="true">{initials}</span>;
}

function useNeedsActionBadge(enabled) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return undefined;
    }
    let cancelled = false;
    api.get('/me/applications')
      .then((res) => {
        if (!cancelled) setCount(Number(res?.data?.badgeCount || 0));
      })
      .catch(() => {
        if (!cancelled) setCount(0);
      });
    return () => { cancelled = true; };
  }, [enabled]);
  return count;
}

function isSetupApplication(item) {
  return /(?:Setup|Application)$/i.test(item.id) || item.to === '/business-launch-status';
}

function AccountDisclosure({ items, mode, logout, user, mobile = false, onNavigate, authorizedOrganizations = null, unreadMessages = 0, applicationBadge = 0, needsAttention = null }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { open, setOpen, containerRef, triggerRef, panelId } = useNavDisclosure(mode);
  const identity = accountIdentity(user) || { name: '', email: '', initials: '?' };
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const { refreshUser } = useAuth();
  const badge = applicationBadge;
  const verified = String(user?.didit_status || '').toLowerCase() === 'verified';
  // Account menu redesign (approved mockup 2026-12-10): sections are
  // collapsed by default and single-open. Reset on every close so the
  // menu always reopens fully collapsed.
  const [openSection, setOpenSection] = useState(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  useEffect(() => { if (!open) { setOpenSection(null); setConfirmSignOut(false); } }, [open]);

  const close = () => {
    setOpen(false);
    onNavigate?.();
  };

  // Spec 6.1: focus the first item when the menu opens. The camera control
  // is the first focusable element in the pinned header, so one Tab from
  // here lands on the first section header (sections start collapsed).
  // Escape still returns focus to the avatar via useNavDisclosure. The
  // mobile panel is portaled to the body (bottom sheet), so look it up by
  // id rather than inside the trigger container.
  useEffect(() => {
    if (!open) return undefined;
    const panel = document.getElementById(panelId);
    panel?.querySelector('button:not([disabled]), a[href]')?.focus();
    return undefined;
  }, [open, panelId]);

  const onPhoto = async (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file || uploading) return;
    setUploading(true);
    try {
      const data = await uploadProfilePhoto(file);
      if (!data || !data.url) throw new Error('missing url');
      await refreshUser?.();
      toast.success(t('applications.photoUpdated'));
    } catch {
      toast.error(t('applications.photoError'));
    } finally {
      setUploading(false);
    }
  };

  const byId = (id) => (items || []).find((item) => item.id === id);
  const profile = byId('profile');
  const access = byId('access');
  const messagesItem = { id: 'messages', to: '/messages', labelKey: 'nav.messages' };

  const money = [];
  const work = [];
  const extra = [];
  const seen = new Set(['dashboard', 'profile', 'applications', 'access', 'partner', 'learning', 'settings', 'help', 'household']);
  for (const item of items || []) {
    // D-2781: per-tenant workspace selection has one home in this
    // panel, the BusinessSwitcher header (real name, logo or initial,
    // role, every tenant in its menu). Repeating each tenant as a
    // grid cell duplicated the active tenant's destination. The
    // generic Business Workspace hub row stays; portal rows stay
    // because the switcher does not cover them.
    if (seen.has(item.id) || isSetupApplication(item) || item.workspace) continue;
    seen.add(item.id);
    if (item.section === 'money') money.push(item);
    else if (item.section === 'ordersWork') work.push(item);
    else if (item.id === 'settings' || item.id === 'help') continue;
    else extra.push(item);
  }
  const household = byId('household');
  const settings = byId('settings');
  const help = byId('help');

  const row = (item, { badgeCount = 0, hint = null } = {}) => (
    <PrefetchLink
      key={item.id}
      to={item.to}
      className="ox-acct-row"
      aria-current={navbarLinkActive(item, location.pathname, mode) ? 'page' : undefined}
      onClick={close}
    >
      <span className="ox-acct-row-text">
        <span><bdi>{navItemDisplayLabel(item, t)}</bdi></span>
        {hint ? <span className="ox-acct-hint">{hint}</span> : null}
      </span>
      {badgeCount > 0 ? <span className="ox-nav-unread ox-acct-badge">{badgeCount}</span> : null}
    </PrefetchLink>
  );

  const grid = (list, cols) => (
    <div className={`ox-acct-grid ox-acct-grid--${cols}`}>
      {list.map((item) => (
        <PrefetchLink
          key={item.id}
          to={item.to}
          className="ox-acct-cell"
          aria-current={navbarLinkActive(item, location.pathname, mode) ? 'page' : undefined}
          aria-label={item.tenantName ? navItemDisplayLabel(item, t, true) : undefined}
          onClick={close}
        >
          <bdi>{navItemDisplayLabel(item, t)}</bdi>
        </PrefetchLink>
      ))}
    </div>
  );

  // One collapsible section: header stays visible with a one-line summary
  // of the items inside (built from their own labels, so it can never
  // drift from what expanding reveals) plus any attention badge, so a
  // collapsed section never hides that something needs the user. Items
  // stay mounted but hidden while collapsed, preserving item order and
  // keeping them out of the tab order until expanded.
  const section = (id, labelKey, summaryItems, badgeCount, children) => {
    const expanded = openSection === id;
    const summary = summaryItems.filter(Boolean).map((item) => navItemDisplayLabel(item, t)).join(', ');
    return (
      <div key={id} className={`ox-acct-section${expanded ? ' ox-acct-section--open' : ''}`} data-acct-section={id}>
        <button
          type="button"
          className="ox-acct-section-head"
          aria-expanded={expanded}
          onClick={() => setOpenSection(expanded ? null : id)} data-track="ui.0b9e115b87.12"
        >
          <span className="ox-acct-section-text">
            <span className="ox-acct-section-label">{t(labelKey)}</span>
            <span className="ox-acct-section-summary">{summary}</span>
          </span>
          {badgeCount > 0 ? <span className="ox-nav-unread ox-acct-badge ox-acct-section-badge">{badgeCount}</span> : null}
          <span className="ox-acct-section-chev" aria-hidden="true">›</span>
        </button>
        <div className="ox-acct-section-items" hidden={!expanded}>
          {children}
        </div>
      </div>
    );
  };

  const improveProfile = { id: 'improveProfile', to: '/dashboard?tab=editprofile', labelKey: 'messages.improveProfile' };
  const findHelpers = { id: 'findHelpers', to: '/helpers', labelKey: 'messages.findHelpers' };

  return (
    <div ref={containerRef} data-nav-disclosure className={`ox-nav-account${mobile ? ' ox-nav-account--mobile' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`ox-nav-avatar-btn${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="true"
        aria-label={t('nav.account')}
        onClick={() => setOpen((value) => !value)} data-track-private
      >
        <AccountAvatar user={user} initials={identity.initials} />
        {identity.name && <span className="ox-nav-avatar-name">{identity.name}</span>}
        <span className="ox-nav-avatar-chevron" aria-hidden="true">▾</span>
      </button>
      {open && (() => {
        // True overlay (approved mockup): a scrim dims the page behind the
        // panel. The scrim is portaled to the body because the sticky nav's
        // backdrop-filter would otherwise become the containing block for
        // fixed descendants and shrink it to the nav box. On mobile the
        // panel itself is portaled too, as a bottom sheet; on desktop it
        // stays anchored to the avatar. useNavDisclosure is panel-aware
        // (by panelId) so outside-click and Escape still work portaled.
        const scrim = createPortal(
          <button type="button" tabIndex={-1} className={`ox-acct-scrim${mobile ? ' ox-acct-scrim--sheet' : ''}`} aria-label={t('nav.closeMenu')} onClick={() => setOpen(false)} data-track="ui.0b9e115b87.9" />,
          document.body,
        );
        const panel = (
          <div id={panelId} data-nav-disclosure className={`ox-nav-account-panel ox-acct-panel${mobile ? ' ox-acct-panel--drawer ox-acct-panel--sheet' : ''}`}>
            {mobile && <div className="ox-acct-grab" aria-hidden="true" />}
            {/* Pinned identity header: who is signed in and the workspace
                switcher never scroll away. */}
            <div className="ox-acct-head">
              <div className="ox-nav-account-identity">
                <span className="ox-acct-avatar-wrap">
                  <AccountAvatar user={user} initials={identity.initials} className="ox-nav-account-avatar--lg" />
                  <button
                    type="button"
                    className="ox-acct-cam"
                    aria-label={t('nav.changePhoto')}
                    title={t('nav.changePhoto')}
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()} data-track="ui.0b9e115b87.10"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M8 8.5 9.7 6.2h4.6L16 8.5" />
                      <rect x="4.5" y="8.5" width="15" height="11" rx="2" />
                      <circle cx="12" cy="14" r="3.1" />
                    </svg>
                  </button>
                  <input ref={fileRef} type="file" accept="image/*" className="ox-acct-file" onChange={onPhoto} tabIndex={-1} />
                </span>
                <span className="ox-nav-account-identity-text">
                  {identity.name && (
                    <span className="ox-nav-account-name">
                      <span className="ox-nav-account-name-text">{identity.name}</span>
                      {verified && (
                        <span className="ox-acct-verified-check" role="img" aria-label={t('nav.identityVerified')} title={t('nav.identityVerified')}>
                          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.5 5 9 9.5 3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </span>
                      )}
                    </span>
                  )}
                  {!identity.name && verified && (
                    <span className="ox-acct-verified-check" role="img" aria-label={t('nav.identityVerified')} title={t('nav.identityVerified')}>
                      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.5 5 9 9.5 3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </span>
                  )}
                  {identity.email && <span className="ox-nav-account-email">{identity.email}</span>}
                </span>
                {/* Item 27 (approved mobile sheet mockup): on mobile the
                    workspace switcher and Sign out stack in the top
                    corner of the sheet. Desktop keeps the workspace row
                    below the identity and Sign out in the footer. */}
                {mobile && (
                  <span className="ox-acct-corner">
                    <span className="ox-acct-workspace ox-acct-workspace--corner">
                      {(authorizedOrganizations || []).length === 0 ? (
                        <span className="ox-acct-ws-personal ox-acct-ws-personal--corner">
                          <span className="ox-acct-ws-avatar" aria-hidden="true">{identity.initials}</span>
                          <span>{t('nav.personalAccount')}</span>
                        </span>
                      ) : (
                        <Suspense fallback={null}><BusinessSwitcher authorizedOrganizations={authorizedOrganizations} /></Suspense>
                      )}
                    </span>
                    <button type="button" className="ox-acct-signout-corner" aria-expanded={confirmSignOut} onClick={() => setConfirmSignOut(true)} data-track="ui.0b9e115b87.11">{t('nav.signOut')}</button>
                  </span>
                )}
              </div>

              {!mobile && (
                <div className="ox-acct-workspace">
                  {(authorizedOrganizations || []).length === 0 ? (
                    <div className="ox-acct-ws-personal">
                      <span className="ox-acct-ws-avatar" aria-hidden="true">{identity.initials}</span>
                      <span className="ox-acct-row-text">
                        <span>{t('nav.personalAccount')}</span>
                        <span className="ox-acct-hint">{t('nav.personalHint')}</span>
                      </span>
                    </div>
                  ) : (
                    <Suspense fallback={null}><BusinessSwitcher authorizedOrganizations={authorizedOrganizations} /></Suspense>
                  )}
                </div>
              )}
              {mobile && confirmSignOut && (
                <div className="ox-acct-confirm" role="group" aria-label={t('nav.signOutConfirm')}>
                  <span className="ox-acct-confirm-text">{t('nav.signOutConfirm')}</span>
                  <span className="ox-acct-confirm-actions">
                    <button type="button" className="ox-acct-confirm-cancel" onClick={() => setConfirmSignOut(false)} data-track="ui.0b9e115b87.13">{t('common.cancel')}</button>
                    <button type="button" className="ox-acct-confirm-go" onClick={() => { logout(); close(); }} data-track="ui.0b9e115b87.14">{t('nav.signOut')}</button>
                  </span>
                </div>
              )}
            </div>

            {/* Scrolling middle: collapsible single-open sections in the
                same item order as the previous flat menu. Nothing was
                removed. The needs-action badge stays on the collapsed
                Profile header (and on the Access row inside). */}
            {/* Item 27 quick actions (mobile sheet only): real counts
                from the sources the navbar already loads. A zero count
                shows no badge; nothing is invented. Wallet and Orders
                render only when their filtered account items exist, so
                a hidden sector stays hidden here too. */}
            {mobile && (
              <nav className="ox-acct-quick" aria-label={t('nav.account')}>
                {[
                  { id: 'messages', to: '/messages', labelKey: 'nav.messages', count: unreadMessages, icon: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /> },
                  { id: 'bookings', to: '/my-bookings', labelKey: 'activity.filters.bookings', count: needsAttention?.confirmation?.count || 0, icon: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></> },
                  byId('wallet') && { id: 'wallet', to: byId('wallet').to, labelKey: 'nav.wallet', count: 0, icon: <><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="16" cy="12" r="1" fill="currentColor" /></> },
                  byId('foodOrders') && { id: 'orders', to: byId('foodOrders').to, labelKey: 'commandPalette.pages.orders', count: needsAttention?.ordersRequests?.count || 0, icon: <><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" /><line x1="3" y1="6" x2="21" y2="6" /><path d="M16 10a4 4 0 0 1-8 0" /></> },
                ].filter(Boolean).map((action) => (
                  <PrefetchLink key={action.id} to={action.to} className="ox-acct-quick-cell" onClick={close}>
                    <span className="ox-acct-quick-icon">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{action.icon}</svg>
                      {action.count > 0 && <span className="ox-nav-unread ox-acct-quick-badge">{action.count > 99 ? '99+' : action.count}</span>}
                    </span>
                    <span className="ox-acct-quick-label">{t(action.labelKey)}</span>
                  </PrefetchLink>
                ))}
              </nav>
            )}

            <div className="ox-acct-body">
              {section('profile', 'nav.profile', [profile, improveProfile, findHelpers], badge, (
                <>
                  {profile && row(profile)}
                  {/* v2 slice 3 (D-1674): relocated from the inbox More menu,
                      which no longer lists them. Improve profile opens the
                      same dashboard profile-editor tab the Profile row above
                      opens; it is listed under the inbox's own label so
                      helpers find it. Find helpers is the /helpers directory,
                      previously reachable only from the primary nav. Post a
                      Job needs no row: it is already a primary button in the
                      top nav. */}
                  {row(improveProfile)}
                  {row(findHelpers)}
                </>
              ))}
              {section('access', 'nav.access', [access, messagesItem, household], unreadMessages, (
                <>
                  {access && row(access, {
                    badgeCount: badge,
                    hint: badge > 0 ? `${badge} ${t('nav.appsHint')}` : t('nav.accessHint'),
                  })}
                  {row(messagesItem, { badgeCount: unreadMessages })}
                  {/* D-1996 (R58): Household is its own account row, not a
                      cell in the Business grid. It renders only when the
                      filtered account items carry it, so sector and
                      page-visibility filtering in the parent still decide
                      whether it shows. */}
                  {household && row(household)}
                </>
              ))}
              {money.length > 0 && section('money', 'nav.sectionMoney', money, 0, grid(money, '2'))}
              {work.length > 0 && section('ordersWork', 'nav.sectionOrdersWork', work, 0, grid(work, '3'))}
              {extra.length > 0 && section('business', 'nav.sectionBusiness', extra, 0, grid(extra, '2'))}
            </div>

            {/* Pinned footer: Settings, Help, and Sign Out are always
                reachable without scrolling. */}
            <div className="ox-acct-foot">
              <div className="ox-acct-pair">
                {settings && (
                  <PrefetchLink to={settings.to} className="ox-acct-row" aria-current={navbarLinkActive(settings, location.pathname, mode) ? 'page' : undefined} onClick={close}>{t(settings.labelKey)}</PrefetchLink>
                )}
                {help && (
                  <PrefetchLink to={help.to} className="ox-acct-row" aria-current={navbarLinkActive(help, location.pathname, mode) ? 'page' : undefined} onClick={close}>{t(help.labelKey)}</PrefetchLink>
                )}
                <PrefetchLink to="/settings/practice" className="ox-acct-row" aria-current={location.pathname === '/settings/practice' ? 'page' : undefined} onClick={close}>{t('practiceAccount.title')}</PrefetchLink>
              </div>
              {!mobile && <button type="button" className="ox-nav-signout" onClick={() => { logout(); close(); }} data-track="ui.0b9e115b87.11">{t('nav.signOut')}</button>}
            </div>
          </div>
        );
        return (
          <>
            {scrim}
            {mobile ? createPortal(panel, document.body) : panel}
          </>
        );
      })()}
    </div>
  );
}
