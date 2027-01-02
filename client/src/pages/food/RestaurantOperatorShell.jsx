// Shared operator shell for restaurant merchant surfaces (merchant home v2).
// Long-term home for operator identity, scope, role, connection and clock
// state, and tab semantics, so merchant pages stop wrapping operator tools
// in consumer chrome. Identity follows the tenant identity contract
// (TenantIdentity): tenant logo or tenant initial, tenant name heading,
// workspace label second, Powered by OxSteed at the rail bottom only.
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import LanguageSelector from '../../components/LanguageSelector';
import ThemeToggle from '../../components/ThemeToggle';
import '../../styles/FoodExperience.css';
import '../../styles/FoodOperatorExperience.css';
import './RestaurantOperatorShell.css';

function useOnline() {
  const [online, setOnline] = useState(() => (
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  ));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function useClock(timezone, locale) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat(locale || undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(now);
  }
}

/**
 * @param {{
 *   restaurant: object,
 *   tabs: Array<{ key: string, label: string, icon?: React.ComponentType }>,
 *   activeTab: string,
 *   onTabChange: (key: string) => void,
 *   scopeControl?: React.ReactNode,
 *   actions?: React.ReactNode,
 *   children: React.ReactNode,
 * }} props
 */
export default function RestaurantOperatorShell({
  restaurant,
  tabs,
  activeTab,
  onTabChange,
  scopeControl = null,
  actions = null,
  children,
}) {
  const { t, i18n } = useTranslation();
  const online = useOnline();
  const clock = useClock(restaurant?.timezone, i18n.language);
  const tabRefs = useRef(new Map());
  const knownRoles = ['owner', 'manager', 'representative', 'support_agent', 'employee', 'staff'];
  const role = knownRoles.includes(restaurant?.effective_role) ? restaurant.effective_role : null;
  const logoUrl = restaurant?.logo_url || null;
  const place = restaurant?.address_city
    ? `${restaurant.address_city}${restaurant.address_state ? `, ${restaurant.address_state}` : ''}`
    : null;

  // The tab rail is vertical on desktop and a horizontal bottom bar
  // on mobile; aria-orientation and arrow keys follow the layout.
  const [horizontal, setHorizontal] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const query = window.matchMedia('(max-width: 1023px)');
    const onChange = (event) => setHorizontal(event.matches);
    setHorizontal(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const [mobileUtilitiesOpen, setMobileUtilitiesOpen] = useState(false);

  const onTabKeyDown = (event, index) => {
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    let nextIndex = null;
    if (horizontal) {
      if (event.key === 'ArrowRight') nextIndex = index + (rtl ? -1 : 1);
      else if (event.key === 'ArrowLeft') nextIndex = index + (rtl ? 1 : -1);
    } else if (event.key === 'ArrowDown') nextIndex = index + 1;
    else if (event.key === 'ArrowUp') nextIndex = index - 1;
    if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null || tabs.length === 0) return;
    event.preventDefault();
    const wrapped = ((nextIndex % tabs.length) + tabs.length) % tabs.length;
    const next = tabs[wrapped];
    onTabChange(next.key);
    tabRefs.current.get(next.key)?.focus();
  };

  return (
    <div className="ros-shell food-experience food-experience--operator">
      <aside className="ros-side">
        <TenantIdentity
          name={restaurant?.display_name}
          logoUrl={logoUrl}
          workspaceLabel={t('tenantIdentity.restaurantOperations')}
          fallbackName={t('food.merchantHome.shell.fallbackName')}
          accentHex={restaurant?.brand_accent_hex}
          className="ros-identity"
        >
          {place && <p className="ros-place">{place}</p>}
        </TenantIdentity>

        {scopeControl && <div className="ros-scope">{scopeControl}</div>}

        <div
          className="ros-tabs"
          role="tablist"
          aria-label={t('food.merchantHome.shell.tabsLabel')}
          aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        >
          {tabs.map((tab, index) => {
            const Icon = tab.icon;
            const selected = tab.key === activeTab;
            return (
              <button
                key={tab.key}
                ref={(node) => {
                  if (node) tabRefs.current.set(tab.key, node);
                  else tabRefs.current.delete(tab.key);
                }}
                type="button"
                role="tab"
                id={`merchant-tab-${tab.key}`}
                aria-selected={selected}
                aria-controls={`merchant-panel-${tab.key}`}
                tabIndex={selected ? 0 : -1}
                className={`ros-tab${selected ? ' ros-tab--active' : ''}`}
                onClick={() => onTabChange(tab.key)}
                onKeyDown={(event) => onTabKeyDown(event, index)} data-track="ui.d5af5947bc.1"
              >
                {Icon ? <Icon size={18} aria-hidden="true" /> : null}
                <span>{tab.label}</span>
                {tab.badge}
              </button>
            );
          })}
        </div>

        <div className="ros-rail-bottom">
          <details
            className="ros-rail-utilities"
            open={!horizontal || mobileUtilitiesOpen}
            onToggle={(event) => { if (horizontal) setMobileUtilitiesOpen(event.currentTarget.open); }}
          >
            <summary>{t('common.moreActions')}</summary>
            <div className="ros-utility-content">
              {actions && <div className="ros-actions">{actions}</div>}
              <div className="ros-preferences">
                <Link className="ros-exit" to="/">
                  {t('food.merchantHome.shell.exitHome')}
                </Link>
                <span className="ros-preference-controls">
                  <LanguageSelector />
                  <ThemeToggle />
                </span>
              </div>
            </div>
          </details>

        <div className="ros-meta">
          {role && (
            <span className="ros-chip">
              {t('food.merchantHome.shell.role', { role: t(`food.merchantHome.shell.roles.${role}`) })}
            </span>
          )}
          <span className={`ros-chip${online ? ' ros-chip--ok' : ' ros-chip--bad'}`} role="status">
            <span className="ros-dot" aria-hidden="true" />
            {online ? t('food.merchantHome.shell.online') : t('food.merchantHome.shell.offline')}
          </span>
          <span className="ros-chip" aria-label={t('food.merchantHome.shell.clockLabel')}>
            {clock}
          </span>
        </div>

        <PoweredByOxSteed className="ros-powered-by" />
        </div>
      </aside>

      <div className="ros-main">{children}</div>
    </div>
  );
}
