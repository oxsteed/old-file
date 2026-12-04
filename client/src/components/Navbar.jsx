import { useContext, useEffect } from 'react';
import { PageShellContext } from './PageShellContext';
import useUnreadMessages from '../hooks/useUnreadMessages';
import { useLocation } from 'react-router-dom';
import PrefetchLink from './PrefetchLink';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from 'react-i18next';
import ThemeToggle from './ThemeToggle';
import LanguageSelector from './LanguageSelector';
import BusinessSwitcher from './BusinessSwitcher';
import { navbarNavigation, navbarLinkActive } from '../utils/navbarNavigation';
import { groupAccountItems } from '../utils/personaNavigation';
import { footerNavigation } from '../utils/footerNavigation';
import useAccessProjection from '../hooks/useAccessProjection';
import { useNavDisclosure } from '../hooks/useNavDisclosure';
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
  const currentMode = navigation.mode;
  const authorizedOrganizations = accessProjection?.access?.organizations || [];
  const { open: mobileOpen, setOpen: setMobileOpen, containerRef: mobileRef, triggerRef: mobileTriggerRef, panelId: mobilePanelId } = useNavDisclosure(currentMode);
  const showBusinessHub = !!user && navigation.showBusinessSwitcher;
  const applicationItems = navigation.account.filter(isApplicationItem);
  const accountItems = navigation.account.filter(item => !isApplicationItem(item));

  const isActive = (path) => location.pathname === path;
  // N-16: the guest bar offers the same discovery destinations the footer's
  // Explore and first Resources links do, taken from one source so they cannot drift.
  const guestPrimaryLinks = (() => {
    const groups = footerNavigation(null);
    // The footer-only Access entry stays out of the guest bar.
    const explore = (groups.find((group) => group.id === 'explore')?.links || []).filter((item) => item.to !== '/access');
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
          <div className="ox-nav-desktop" style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
          }}>
            {user ? (
              <>
                {navigation.primary.map(item => (
                  <NavLink key={item.id} to={item.to} active={navbarLinkActive(item, location.pathname, currentMode)} primary={item.primary}>
                    {t(item.labelKey)}
                    {item.id === 'messages' && <UnreadBadge count={unreadMsgs} />}
                  </NavLink>
                ))}

                {applicationItems.length > 0 && <ApplicationsDisclosure items={applicationItems} mode={currentMode} />}
                <AccountDisclosure items={accountItems} mode={currentMode} logout={logout} user={user} />
              </>
            ) : (
              <>
                {guestPrimaryLinks.map((item) => (
                  <NavLink key={item.to} to={item.to} active={navbarLinkActive(item, location.pathname, 'customer')}>{t(item.labelKey)}</NavLink>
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
            {showBusinessHub && <BusinessSwitcher authorizedOrganizations={authorizedOrganizations} />}
            <LanguageSelector />
            <ThemeToggle />
            {/* UI gaps item 11: visible palette trigger (was hotkey-only).
                The hotkey keeps working; this button dispatches the same open. */}
            <button
              type="button"
              className="ox-btn ox-btn-ghost ox-btn-sm"
              aria-label={t('commandPalette.title')}
              title={t('commandPalette.title')}
              onClick={openCommandPalette}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }} data-track="ui.0b9e115b87.4"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.5" y2="16.5" />
              </svg>
              <kbd className="ox-nav-kbd-hint" style={{ fontSize: '0.7rem', opacity: 0.75 }}>Ctrl K</kbd>
            </button>
          </div>

          {/* Mobile: keep persistent controls intentionally small. Account and
              workspace selectors live in the expanded menu below. */}
          <div className="ox-nav-mobile-controls" style={{
            display: 'none',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 'var(--space-2)',
            marginInlineStart: 'auto',
          }}>
            <LanguageSelector menuAlign="start" />
            <ThemeToggle />
            {/* UI gaps item 11: mobile trigger, next to the menu button. */}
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
        </div>

        {/* Mobile menu */}
        {mobileOpen && (
          <div id={mobilePanelId} className="ox-nav-mobile-menu" role="dialog" aria-modal="true" aria-label={t('common.aria.mainNavigation')}>
            {/* Palette item 6 (D-726): an obvious labeled search entry at the
                top of the expanded mobile menu, for signed-in and guest
                users alike. It closes the menu, then opens the palette.
                The icon-only trigger stays in the bar. */}
            <button
              type="button"
              className="ox-nav-mobile-search"
              onClick={() => { setMobileOpen(false); openCommandPalette(); }}
              data-track="ui.0b9e115b87.7"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.5" y2="16.5" />
              </svg>
              <span>{t('commandPalette.search')}</span>
              <kbd className="ox-nav-kbd-hint">Ctrl K</kbd>
            </button>
            {(user || showBusinessHub) && (
              <div className="ox-nav-mobile-preferences">
                {showBusinessHub && <BusinessSwitcher compact authorizedOrganizations={authorizedOrganizations} />}
              </div>
            )}
            {user ? (
              <>
                {navigation.primary.map(item => (
                  <MobileNavLink key={item.id} to={item.to} onClick={() => setMobileOpen(false)} active={navbarLinkActive(item, location.pathname, currentMode)} primary={item.primary}>
                    {t(item.labelKey)}
                    {item.id === 'messages' && <UnreadBadge count={unreadMsgs} />}
                  </MobileNavLink>
                ))}
                {applicationItems.length > 0 && <div className="ox-nav-account-section">
                  <span className="ox-nav-section-label">{t('nav.myApplications')}</span>
                  {applicationItems.map(item => (
                    <MobileNavLink key={item.id} to={item.to} onClick={() => setMobileOpen(false)} active={navbarLinkActive(item, location.pathname, currentMode)}>
                      {t(item.labelKey)}{item.count > 0 && <UnreadBadge count={item.count} />}
                    </MobileNavLink>
                  ))}
                </div>}
                {groupAccountItems(accountItems).map((group) => (
                  <div key={group.id} className="ox-nav-account-section">
                    {group.labelKey && <span className="ox-nav-section-label">{t(group.labelKey)}</span>}
                    {group.items.map(item => (
                      <MobileNavLink key={item.id} to={item.to} onClick={() => setMobileOpen(false)} active={navbarLinkActive(item, location.pathname, currentMode)}>
                        {t(item.labelKey)}{item.count > 0 && <UnreadBadge count={item.count} />}
                      </MobileNavLink>
                    ))}
                  </div>
                ))}
                <button type="button" className="ox-nav-signout" onClick={() => { logout(); setMobileOpen(false); }} data-track="ui.0b9e115b87.3">{t('nav.signOut')}</button>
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
          {accessT('progressiveAccess.home.workspaceLinksUnavailable')}
        </div>
      )}

      {/* Responsive hide/show via CSS */}
    </nav>
    </>
  );
}

function NavLink({ to, children, active, primary }) {
  return (
    <PrefetchLink
      to={to}
      aria-current={active ? 'page' : undefined}
      className={primary ? 'ox-btn ox-btn-primary ox-nav-primary' : undefined}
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

function isApplicationItem(item) {
  return item.id === 'applications'
    || /(?:Setup|Application)$/i.test(item.id)
    || item.to === '/settings/applications'
    || item.to === '/business-launch-status';
}

function ApplicationsDisclosure({ items, mode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { open, setOpen, containerRef, triggerRef, panelId } = useNavDisclosure(mode);
  return (
    <div ref={containerRef} data-nav-disclosure className="ox-nav-account">
      <button ref={triggerRef} type="button" className="ox-btn ox-btn-ghost ox-btn-sm ox-nav-account-trigger" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)} data-track="ui.0b9e115b87.6">
        {t('nav.myApplications')} <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div id={panelId} className="ox-nav-account-panel">
          {items.map(item => (
            <NavLink key={item.id} to={item.to} active={navbarLinkActive(item, location.pathname, mode)}>
              {t(item.labelKey)}{item.count > 0 && <UnreadBadge count={item.count} />}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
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

function AccountDisclosure({ items, mode, logout, user }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { open, setOpen, containerRef, triggerRef, panelId } = useNavDisclosure(mode);
  const groups = groupAccountItems(items);
  const identity = accountIdentity(user);
  return (
    <div ref={containerRef} data-nav-disclosure className="ox-nav-account">
      <button ref={triggerRef} type="button" className="ox-btn ox-btn-ghost ox-btn-sm ox-nav-account-trigger" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)} data-track="ui.0b9e115b87.4">
        {t('nav.account')} <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div id={panelId} className="ox-nav-account-panel">
          {identity && (
            <div className="ox-nav-account-identity">
              <span className="ox-nav-account-avatar" aria-hidden="true">{identity.initials}</span>
              <span className="ox-nav-account-identity-text">
                {identity.name && <span className="ox-nav-account-name">{identity.name}</span>}
                {identity.email && <span className="ox-nav-account-email">{identity.email}</span>}
              </span>
            </div>
          )}
          {groups.map((group) => (
            <div key={group.id} className={group.id === 'lead' ? 'ox-nav-account-lead' : 'ox-nav-account-section'}>
              {group.labelKey && <span className="ox-nav-section-label">{t(group.labelKey)}</span>}
              {group.items.map(item => (
                <NavLink key={item.id} to={item.to} active={navbarLinkActive(item, location.pathname, mode)}>{t(item.labelKey)}{item.count > 0 && <UnreadBadge count={item.count} />}</NavLink>
              ))}
            </div>
          ))}
          <button type="button" className="ox-nav-signout" onClick={logout} data-track="ui.0b9e115b87.5">{t('nav.signOut')}</button>
        </div>
      )}
    </div>
  );
}
