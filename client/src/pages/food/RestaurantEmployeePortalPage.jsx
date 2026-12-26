// RestaurantEmployeePortalPage — the restaurant-branded employee
// portal shell. Phase 0 (entry ramp, honesty and trust) on top of the
// Phase 3 shell:
//
// - Narrow bootstrap: GET /food/my/restaurants/:id/portal returns only
//   brand, identity/role, pickable stores with PIN/location flags, and
//   the caller's own restaurant list. A 404 is the not-a-member state;
//   any other failure is a load error with retry, never a blank page
//   and never a guessed membership.
// - Header always: restaurant brand, employee name and role, store
//   picker when there is more than one store (restaurant switcher when
//   the employee belongs to more than one restaurant), restaurant
//   local time with the timezone named, connection state, sign out.
//   Page title is "<restaurant> · Employee portal".
// - Tabs carry the full tab pattern (tablist/tab/tabpanel, arrow keys,
//   roving tabindex). Tab state lives in ?tab=; the picked store lives
//   in ?store= so support return and deep links keep the same store.
// - Support opens the full-page support chat with portal context
//   prefilled as the draft and a return path to this exact page.
// - QR is captioned: it opens this portal and never clocks anyone in.
//   It renders only when a QR image can be produced locally; the
//   caption and the plain link are always there.
// - Accent contrast: text in the brand accent is adjusted to 4.5:1 on
//   the active surface; the raw accent only fills decorative tiles.
//
// Extension points: PORTAL_TAB_IDS plus a label under
// food.employeePortal.tabs in all five locales; renderTabContent maps
// a tab to its panel. EmployedByRestaurant renders on pay surfaces.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Home, CalendarDays, Wallet, CalendarClock, ArrowLeftRight } from 'lucide-react';
import { getEmployeePortalBootstrap } from '../../api/food';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import RestaurantTimeClockCard from './RestaurantTimeClockCard';
import RestaurantPortalHomeSections from './RestaurantPortalHomeSections';
import RestaurantShiftLedgerPanel from './RestaurantShiftLedgerPanel';
import RestaurantMyTipsPanel from './RestaurantMyTipsPanel';
import RestaurantMySchedulePanel from './RestaurantMySchedulePanel';
import RestaurantMyPayPanel from './RestaurantMyPayPanel';
import RestaurantAvailabilityPanel from './RestaurantAvailabilityPanel';
import RestaurantSwapsPanel from './RestaurantSwapsPanel';
import { accentOnColor, accentTextColor, formatInTimeZone } from './RestaurantEmployeePortalShared';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodWorkforceExperience.css';
import './RestaurantEmployeePortalPage.css';

export const PORTAL_TAB_IDS = ['myshift', 'schedule', 'mypay', 'availability', 'swaps'];
// Spec decision 2 (D-2335): tips folded into My pay under one shared
// period; old ?tab=mytips deep links land on My pay.
const PORTAL_TAB_ALIASES = { mytips: 'mypay' };
const DEFAULT_TAB = 'myshift';
const PORTAL_TAB_ICONS = { myshift: Home, schedule: CalendarDays, mypay: Wallet, availability: CalendarClock, swaps: ArrowLeftRight };
const KNOWN_ROLES = ['owner', 'manager', 'employee', 'staff'];

// Same validation as the public restaurant page: a stored accent must
// be a 3- or 6-digit hex value; anything else falls back to house orange.
function resolveAccent(hex) {
  if (typeof hex === 'string' && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) {
    return hex.startsWith('#') ? hex : `#${hex}`;
  }
  return '#ff8c00';
}

export function EmployeePortalEmptyState() {
  const { t } = useTranslation();
  return <p className="ep-empty">{t('food.employeePortal.notAvailable')}</p>;
}

function renderTabContent(tab, restaurant) {
  if (tab === 'myshift') {
    return (
      <>
        <RestaurantTimeClockCard restaurant={restaurant} afterSummary={<RestaurantPortalHomeSections restaurant={restaurant} />} />
        <RestaurantShiftLedgerPanel restaurant={restaurant} />
      </>
    );
  }
  if (tab === 'schedule') return <RestaurantMySchedulePanel restaurant={restaurant} />;
  if (tab === 'mypay') {
    return (
      <>
        <RestaurantMyPayPanel restaurant={restaurant} />
        <RestaurantMyTipsPanel restaurant={restaurant} />
      </>
    );
  }
  if (tab === 'availability') return <RestaurantAvailabilityPanel restaurant={restaurant} />;
  if (tab === 'swaps') return <RestaurantSwapsPanel restaurant={restaurant} />;
  return <EmployeePortalEmptyState />;
}

export default function RestaurantEmployeePortalPage() {
  const { t, i18n } = useTranslation();
  const { restaurantId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { logout } = useAuth();
  const isDark = Boolean(useTheme()?.isDark);
  const [bootstrap, setBootstrap] = useState(null);
  const [loadState, setLoadState] = useState('loading'); // loading | ready | notMember | error
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const tabRefs = useRef({});
  const qrRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    getEmployeePortalBootstrap(restaurantId)
      .then((data) => {
        if (cancelled) return;
        if (!data?.restaurant) {
          setLoadState('error');
          return;
        }
        setBootstrap(data);
        setLoadState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadState(err?.response?.status === 404 ? 'notMember' : 'error');
      });
    return () => { cancelled = true; };
  }, [restaurantId, reloadKey]);

  // Restaurant local time ticks in the header.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const restaurant = bootstrap?.restaurant || null;
  const locations = useMemo(
    () => (Array.isArray(bootstrap?.locations) ? bootstrap.locations : []),
    [bootstrap]
  );
  const requestedStore = searchParams.get('store');
  const storeUnavailable = Boolean(requestedStore && locations.length
    && !locations.some((loc) => String(loc.id) === String(requestedStore)));
  const selectedLocation = useMemo(() => {
    if (!locations.length) return null;
    return locations.find((loc) => String(loc.id) === String(requestedStore))
      || locations.find((loc) => loc.is_primary)
      || locations[0];
  }, [locations, requestedStore]);

  const portalRestaurant = useMemo(() => (restaurant ? {
    ...restaurant,
    locations,
    employee: bootstrap.employee || null,
    selected_location_id: selectedLocation?.id ?? null,
    selected_location: selectedLocation,
    timezone: selectedLocation?.timezone || restaurant.timezone || null,
  } : null), [restaurant, locations, bootstrap, selectedLocation]);

  const requestedTab = searchParams.get('tab');
  const tab = PORTAL_TAB_IDS.includes(requestedTab) ? requestedTab : (PORTAL_TAB_ALIASES[requestedTab] || DEFAULT_TAB);

  const setParam = useCallback((key, value) => {
    const nextParams = new URLSearchParams(searchParams);
    if (value == null) nextParams.delete(key);
    else nextParams.set(key, value);
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const goToTab = useCallback((next, focus = false) => {
    setParam('tab', next);
    if (focus) tabRefs.current[next]?.focus();
  }, [setParam]);

  const onTabKeyDown = (event) => {
    const index = PORTAL_TAB_IDS.indexOf(tab);
    let nextIndex = null;
    const direction = document.documentElement.dir === 'rtl' ? -1 : 1;
    if (event.key === 'ArrowRight') nextIndex = (index + direction + PORTAL_TAB_IDS.length) % PORTAL_TAB_IDS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - direction + PORTAL_TAB_IDS.length) % PORTAL_TAB_IDS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = PORTAL_TAB_IDS.length - 1;
    if (nextIndex != null) {
      event.preventDefault();
      goToTab(PORTAL_TAB_IDS[nextIndex], true);
    }
  };

  // Page title: restaurant plus portal, restored on unmount.
  useEffect(() => {
    if (!restaurant?.display_name) return undefined;
    const previous = document.title;
    document.title = t('food.employeePortal.pageTitle', { restaurant: restaurant.display_name });
    return () => { document.title = previous; };
  }, [restaurant?.display_name, t]);

  const accent = resolveAccent(restaurant?.brand_accent_hex);
  const employee = bootstrap?.employee || null;
  const myRestaurants = Array.isArray(bootstrap?.my_restaurants) ? bootstrap.my_restaurants : [];
  const storeTimeZone = selectedLocation?.timezone || restaurant?.timezone || null;
  const storeTime = formatInTimeZone(now, i18n.language, storeTimeZone, {
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  });

  // Captioned QR: opens this portal, never clocks anyone in. Rendered
  // locally from the current origin; if generation fails the caption
  // and support button remain and no broken image shows.
  useEffect(() => {
    if (loadState !== 'ready' || !qrRef.current) return undefined;
    let cancelled = false;
    const target = `${window.location.origin}/restaurants/${restaurantId}/portal`;
    import('qr-code-styling')
      .then(({ default: QRCodeStyling }) => {
        if (cancelled || !qrRef.current) return;
        qrRef.current.innerHTML = '';
        new QRCodeStyling({
          width: 144, height: 144, type: 'svg', data: target,
          dotsOptions: { color: '#111111' }, backgroundOptions: { color: '#ffffff' },
        }).append(qrRef.current);
      })
      .catch(() => { /* caption stands alone */ });
    return () => { cancelled = true; };
  }, [loadState, restaurantId]);

  const openSupport = () => {
    const context = t('food.employeePortal.supportContext', {
      restaurant: restaurant?.display_name || '',
      store: selectedLocation?.name || '',
      role: employee?.role || '',
      tab: t(`food.employeePortal.tabs.${tab}`),
    });
    navigate('/support/chat', {
      state: { from: `${location.pathname}${location.search}`, supportDraft: context },
    });
  };

  const [signOutError, setSignOutError] = useState(false);
  const signOut = async () => {
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      setSignOutError(true);
    }
  };

  return (
    <div
      className="ep-root food-experience food-experience--workforce ep-personal-experience"
      style={{
        '--portal-accent': accent,
        '--portal-accent-text': accentTextColor(accent, isDark),
        '--portal-accent-on': accentOnColor(accent),
      }}
    >
      {loadState === 'error' ? (
        <main className="ep-content">
          <p className="ep-empty" role="alert">{t('food.employeePortal.loadError')}</p>
          <button
            type="button"
            className="fd-btn fd-btn-secondary"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            {t('food.common.retry')}
          </button>
        </main>
      ) : loadState === 'loading' ? (
        <main className="ep-content" aria-busy="true">
          <div className="ep-skeleton" aria-hidden="true" />
          <p className="ep-empty" role="status">{t('food.employeePortal.loading')}</p>
        </main>
      ) : loadState === 'notMember' || !portalRestaurant ? (
        <main className="ep-content">
          <p className="ep-empty" role="alert">{t('food.employeePortal.notMember')}</p>
          <Link className="fd-btn fd-btn-secondary ep-back-link" to="/food/merchant">
            {t('food.employeePortal.backToMyRestaurants')}
          </Link>
        </main>
      ) : (
        <>
          <header className="ep-header">
            <TenantIdentity
              name={restaurant.display_name}
              logoUrl={restaurant.logo_url}
              accentHex={accent}
              workspaceLabel={t('food.employeePortal.title')}
              size="lg"
              className="ep-header-identity-block"
            >
              {employee?.name && (
                <p className="ep-header-identity">
                  <bdi>{employee.name}</bdi>
                  {employee.role ? <> · {KNOWN_ROLES.includes(employee.role) ? t(`food.employeePortal.roles.${employee.role}`) : employee.role}</> : null}
                </p>
              )}
              <p className="ep-header-meta">
                <bdi dir="ltr">{storeTime}</bdi>
                {storeTimeZone ? <> · <bdi>{storeTimeZone}</bdi></> : null}
              </p>
            </TenantIdentity>
            <span className={`ep-connection${online ? ' ep-connection-ok' : ' ep-connection-offline'}`} role="status"><span aria-hidden="true" />{online ? t('food.employeePortal.online') : t('food.employeePortal.offline')}</span>
            <div className="ep-header-actions">
              {myRestaurants.length > 1 && (
                <label className="ep-field ep-header-picker">
                  <span>{t('food.employeePortal.restaurantPicker')}</span>
                  <select
                    value={String(restaurant.id)}
                    onChange={(event) => navigate(`/restaurants/${event.target.value}/portal`)}
                  >
                    {myRestaurants.map((row) => (
                      <option key={row.id} value={String(row.id)}>{row.display_name}</option>
                    ))}
                  </select>
                </label>
              )}
              {locations.length > 1 && (
                <label className="ep-field ep-header-picker">
                  <span>{t('food.employeePortal.storePicker')}</span>
                  <select
                    value={String(selectedLocation?.id ?? '')}
                    onChange={(event) => setParam('store', event.target.value)}
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={String(loc.id)}>{loc.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {locations.length === 1 && (
                <p className="ep-header-store">{selectedLocation.name}</p>
              )}
              <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={signOut}>
                {t('food.employeePortal.signOut')}
              </button>
              {signOutError && <span role="alert">{t('food.employeePortal.loadError')}</span>}
            </div>
          </header>
          {storeUnavailable && (
            <p className="ep-empty" role="alert">{t('food.employeePortal.storeUnavailable')}</p>
          )}
          <div
            className="ep-tabs"
            role="tablist"
            aria-label={t('food.employeePortal.title')}
            onKeyDown={onTabKeyDown}
          >
            {PORTAL_TAB_IDS.map((tabId) => {
              const Icon = PORTAL_TAB_ICONS[tabId];
              return <button
                key={tabId}
                ref={(node) => { tabRefs.current[tabId] = node; }}
                type="button"
                role="tab"
                id={`ep-tab-${tabId}`}
                aria-selected={tab === tabId}
                aria-controls={`ep-panel-${tabId}`}
                tabIndex={tab === tabId ? 0 : -1}
                className={`ep-tab${tab === tabId ? ' ep-tab-active' : ''}`}
                onClick={() => goToTab(tabId)}
              >
                <Icon size={21} aria-hidden="true" />
                <span>{t(`food.employeePortal.tabs.${tabId}`)}</span>
              </button>;
            })}
          </div>
          <main
            className="ep-content"
            role="tabpanel"
            id={`ep-panel-${tab}`}
            aria-labelledby={`ep-tab-${tab}`}
          >
            {tab === 'myshift' && <h2 className="ep-page-heading">{t('food.employeePortal.tabs.myshift')}</h2>}
            {renderTabContent(tab, portalRestaurant)}
            <section className="ep-section ep-support">
              <h2>{t('food.employeePortal.supportTitle')}</h2>
              <p className="ep-note">{t('food.employeePortal.supportNote')}</p>
              <div>
                <button type="button" className="fd-btn fd-btn-secondary" onClick={openSupport}>
                  {t('food.employeePortal.supportButton')}
                </button>
              </div>
              <figure className="ep-qr">
                <div ref={qrRef} role="img" aria-label={t('food.employeePortal.qrAlt')} />
                <figcaption>
                  {t('food.employeePortal.qrCaption')}{' '}
                  <a href={`/restaurants/${restaurantId}/portal`}>{t('food.employeePortal.title')}</a>
                </figcaption>
              </figure>
            </section>
          </main>
        </>
      )}
      <footer className="ep-footer">
        <PoweredByOxSteed />
      </footer>
    </div>
  );
}
