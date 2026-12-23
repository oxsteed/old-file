import { useEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  Briefcase,
  Building2,
  Hammer,
  Map,
  Package,
  Search,
  User,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import useAccessProjection from '../hooks/useAccessProjection';
import { buildPaletteIndex } from '../utils/paletteIndex';
import { useFeatureAccess } from '../components/featureAccess/FeatureAccessContext';
import { isAdminRole } from '../utils/pageVisibilityMatch';
import { searchItems } from '../utils/paletteSearch';
import RecentlyViewedStrip from '../components/RecentlyViewedStrip';

// Group 1, item 2: map search. Keep the MapLibre engine off the discovery
// path until the customer opens the map, same as the food home page.
const AwsLocationMap = lazy(() => import('../components/AwsLocationMap'));

const RECENT_KEY = 'oxs:discoverRecent';
const MAX_RECENT = 8;

const TYPE_KEYS = {
  helper: 'discover.typeHelper',
  job: 'discover.typeJob',
  business: 'discover.typeBusiness',
  tool: 'discover.typeTool',
  product: 'discover.typeProduct',
};

const REASON_KEYS = {
  skill: 'discover.match.skill',
  name: 'discover.match.name',
  profile: 'discover.match.profile',
  title: 'discover.match.title',
  description: 'discover.match.description',
  category: 'discover.match.category',
};

const ACTION_KEYS = {
  view: 'discover.actionView',
  bid: 'discover.actionBid',
  rent: 'discover.actionRent',
};

const TYPE_ICONS = {
  helper: User,
  job: Briefcase,
  business: Building2,
  tool: Hammer,
  product: Package,
};

function readRecent() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function pushRecent(q) {
  const t = q.trim();
  if (!t) return;
  const prev = readRecent().filter((x) => x.toLowerCase() !== t.toLowerCase());
  const next = [t, ...prev].slice(0, MAX_RECENT);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text, terms) {
  const t = String(text || '');
  if (!t || !terms.length) return t;
  const safe = terms.filter(Boolean).slice(0, 8).map((x) => escapeReg(String(x).toLowerCase()));
  if (!safe.length) return t;
  const re = new RegExp(`(${safe.join('|')})`, 'gi');
  const parts = t.split(re).slice(0, 100).filter(p => p);
  return parts.map((part, i) => {
    const low = part.toLowerCase();
    if (terms.some((term) => term && low === term.toLowerCase())) {
      return (
        <mark key={i} className="bg-orange-500/25 text-fg-orange-strong rounded px-0.5">
          {part}
        </mark>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export default function DiscoverPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const lat = searchParams.get('lat');
  const lng = searchParams.get('lng');
  const radiusParam = searchParams.get('radius');
  const resultType = ['helper', 'job', 'tool', 'business', 'product'].includes(searchParams.get('type')) ? searchParams.get('type') : null;
  const city = searchParams.get('city');
  const state = searchParams.get('state');
  const locationText = searchParams.get('location') || '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [results, setResults] = useState([]);
  const [expandedTerms, setExpandedTerms] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [alertRadius, setAlertRadius] = useState(25);
  const [savingAlert, setSavingAlert] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [popular, setPopular] = useState([]);
  const [popularLoading, setPopularLoading] = useState(false);
  const [popularError, setPopularError] = useState(false);
  const [recent, setRecent] = useState(() => readRecent());
  const [showMap, setShowMap] = useState(false);
  const requestGeneration = useRef(0);

  const radius = Math.min(150, Math.max(5, parseInt(radiusParam || '60', 10) || 60));
  const limit = 20;
  // D-2475: absent coords are not 0,0 (Number(null) === 0 put the map in
  // the Gulf of Guinea and claimed a geo search that never happened).
  const searchLat = lat == null || lat === '' ? NaN : Number(lat);
  const searchLng = lng == null || lng === '' ? NaN : Number(lng);
  const hasSearchGeo = Number.isFinite(searchLat) && Number.isFinite(searchLng)
    && Math.abs(searchLat) <= 90 && Math.abs(searchLng) <= 180
    && !(searchLat === 0 && searchLng === 0);

  const buildDiscoverHref = useCallback((term, nextRadius = radius) => {
    const params = new URLSearchParams({ q: String(term || '').trim(), radius: String(nextRadius) });
    if (resultType) params.set('type', resultType);
    if (hasSearchGeo) {
      params.set('lat', lat);
      params.set('lng', lng);
    }
    if (city && state) {
      params.set('city', city);
      params.set('state', state);
    } else if (locationText) {
      params.set('location', locationText);
    }
    return `/discover?${params.toString()}`;
  }, [city, hasSearchGeo, lat, lng, locationText, radius, resultType, state]);

  const highlightTerms = useMemo(() => {
    const base = [q.trim(), ...expandedTerms].filter(Boolean);
    const seen = new Set();
    return base.filter((x) => {
      const k = x.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [q, expandedTerms]);

  // Palette item 7 (D-727): Discover is the second door of the same index.
  // The "Pages & actions" section ranks the palette's own pages and actions
  // against the same query, with the same fuzzy/typo/synonym scoring, so a
  // search for "delivery" finds the Food Orders page as well as helpers.
  // The index is projection-gated like the palette, and the /discover entry
  // itself is dropped (it would link to this page).
  const projection = useAccessProjection(user);
  const featureAccess = useFeatureAccess();
  const pageMatches = useMemo(() => {
    const query = q.trim();
    if (!query) return [];
    // SWEEP-1: signed-in admins see hidden pages as normal in Discover.
    const { pages, actions } = buildPaletteIndex(t, projection, { isAdmin: isAdminRole(user?.role), featureAccess });
    const entries = [...pages, ...actions].filter((entry) => entry.path !== '/discover');
    return searchItems(entries, query).slice(0, 8);
  }, [q, t, projection, user?.role, featureAccess]);

  // Group 1, item 2: map search. The rows on screen (search results while
  // querying, popular listings otherwise) that carry coordinates become map
  // pins; rows without coordinates stay list-only, never guessed onto the
  // map. The pin links to the same destination as the list row.
  const mapRows = q.trim() ? results : popular;
  const mapPlaces = useMemo(
    () => mapRows
      .filter((r) => r.lat != null && r.lng != null && !(Number(r.lat) === 0 && Number(r.lng) === 0))
      .map((r) => ({ lat: r.lat, lng: r.lng, display_name: r.title, href: r.url })),
    [mapRows],
  );
  const mapCenter = useMemo(() => {
    if (hasSearchGeo) return [searchLat, searchLng];
    const first = mapPlaces.find((place) => !(Number(place.lat) === 0 && Number(place.lng) === 0));
    if (first) return [first.lat, first.lng];
    return undefined;
  }, [hasSearchGeo, searchLat, searchLng, mapPlaces]);

  const loadPopular = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setPopularLoading(true);
    setPopularError(false);
    try {
      const params = { radius: 60, ...(resultType ? { type: resultType } : {}), ...(city && state ? { city, state } : locationText ? { location: locationText } : {}) };
      if (hasSearchGeo) {
        params.lat = lat;
        params.lng = lng;
      }
      const { data } = await api.get('/discover/popular', { params });
      if (generation !== requestGeneration.current) return;
      setPopular(data.results || []);
    } catch {
      if (generation !== requestGeneration.current) return;
      // D-2961: a failed popular load is an error with retry, never the
      // false-empty "no listings" state.
      setPopular([]);
      setPopularError(true);
    } finally {
      if (generation === requestGeneration.current) setPopularLoading(false);
    }
  }, [hasSearchGeo, lat, lng, resultType, city, state, locationText]);

  const load = useCallback(async (nextOffset = 0, append = false) => {
    const generation = ++requestGeneration.current;
    if (!q.trim()) {
      setResults([]);
      setExpandedTerms([]);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      return;
    }
    if (!append) setLoading(true);
    setError(null);
    try {
      const params = { q: q.trim(), radius, limit, offset: nextOffset, ...(resultType ? { type: resultType } : {}), ...(city && state ? { city, state } : locationText ? { location: locationText } : {}) };
      if (hasSearchGeo) {
        params.lat = lat;
        params.lng = lng;
      }
      const { data } = await api.get('/discover', { params });
      if (generation !== requestGeneration.current) return;
      const rows = data.results || [];
      setExpandedTerms(data.expandedTerms || []);
      setTotal(data.total ?? rows.length);
      setHasMore(!!data.hasMore);
      setOffset(nextOffset);
      if (append) {
        setResults((prev) => [...prev, ...rows]);
      } else {
        setResults(rows);
        pushRecent(q.trim());
        setRecent(readRecent());
      }
    } catch (e) {
      if (generation !== requestGeneration.current) return;
      setError(t('discover.loadError'));
      if (!append) {
        setResults([]);
        setExpandedTerms([]);
      }
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  }, [q, hasSearchGeo, lat, lng, radius, t, limit, resultType, city, state, locationText]);

  useEffect(() => {
    if (!q.trim()) {
      loadPopular();
      setResults([]);
      setExpandedTerms([]);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      return;
    }
    setOffset(0);
    load(0, false);
  }, [q, lat, lng, radius, load, loadPopular]);

  const loadAlerts = useCallback(async () => {
    if (!user) return;
    try {
      const { data } = await api.get('/discover/alerts');
      setAlerts(data.alerts || []);
    } catch {
      /* ignore */
    }
  }, [user]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const widenRadius = () => {
    const next = Math.min(150, radius + 25);
    const p = new URLSearchParams(searchParams);
    p.set('radius', String(next));
    setSearchParams(p, { replace: true });
  };

  const saveAlert = async () => {
    if (!user) return; // D-2475: guests get a sign-in link, not a dead-end alert.

    if (!q.trim()) return;
    setSavingAlert(true);
    try {
      await api.post('/discover/alerts', {
        query: q.trim(),
        radius_miles: alertRadius,
        lat: hasSearchGeo ? searchLat : null,
        lng: hasSearchGeo ? searchLng : null,
      });
      toast.success(t('discover.alertSaved'));
      loadAlerts();
    } catch (e) {
      toast.error(e.response?.data?.error || t('discover.alertFailed'));
    } finally {
      setSavingAlert(false);
    }
  };

  const removeAlert = async (id) => {
    try {
      await api.delete(`/discover/alerts/${id}`);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      toast.success(t('discover.alertRemoved'));
    } catch {
      toast.error(t('discover.alertRemoveFailed'));
    }
  };

  const freshnessLabel = (r) => {
    if (r.freshnessKey === 'today') return t('discover.fresh.today');
    if (r.freshnessKey === 'yesterday') return t('discover.fresh.yesterday');
    if (r.freshnessKey === 'days' && r.freshnessDays != null) {
      return t('discover.fresh.daysAgo', { count: r.freshnessDays });
    }
    if (r.freshnessKey === 'weeks') return t('discover.fresh.thisMonth');
    if (r.freshnessKey === 'older') return t('discover.fresh.older');
    return null;
  };

  return (
    <PageShell>
      <PageMeta title={t('discover.metaTitle')} description={t('discover.metaDesc')} noIndex />
      <div className="max-w-3xl mx-auto px-4 py-10 text-fg-gray-strong">
        <h1 className="text-2xl font-bold text-fg-white mb-2 flex items-center gap-2">
          <Search className="w-7 h-7 text-fg-orange-muted shrink-0" aria-hidden />
          {t('discover.title')}
        </h1>
        <p className="text-sm text-fg-gray-muted mb-6">{t('discover.subtitle')}</p>

        {!q.trim() && (
          <div className="mb-8 space-y-6">
            <p className="text-sm text-fg-amber-strong/90">{t('discover.emptyQuery')}</p>
            {recent.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-gray-muted mb-2">
                  {t('discover.recentSearches')}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {recent.map((term) => (
                    <Link
                      key={term}
                      to={buildDiscoverHref(term)}
                      className="inline-flex min-h-11 items-center px-3 py-1.5 rounded-full bg-surf-gray-800 border border-line-gray-600 text-sm text-fg-gray-strong hover:border-line-orange-500/85"
                    >
                      {term}
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {/* Recently viewed helpers (continue where you left off) */}
            <RecentlyViewedStrip kind="helpers" />
            <div>
              <h2 className="text-sm font-semibold text-fg-white mb-2 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-fg-violet-muted" aria-hidden />
                {t('discover.popularNearYou')}
              </h2>
              {popularLoading && <p className="text-fg-gray-muted text-sm" role="status">{t('common.loading')}</p>}
              {!popularLoading && popularError && (
                <div role="alert" className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-fg-red-muted">{t('discover.popularError')}</p>
                  <button type="button" onClick={loadPopular} className="min-h-11 px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800" data-track="ui.1fbc0342b4.7">{t('common.retry')}</button>
                </div>
              )}
              {!popularLoading && !popularError && popular.length === 0 && (
                <p className="text-sm text-fg-gray-muted">{t('discover.popularEmpty')}</p>
              )}
              {!popularLoading && popular.length > 0 && (
                <ul className="space-y-2">
                  {popular.map((r) => {
                    const Icon = TYPE_ICONS[r.type] || Search;
                    return (
                      <li key={`${r.type}-${r.id}`}>
                        <Link
                          to={r.url}
                          className="flex items-center gap-3 rounded-lg border border-line-gray-800 bg-surf-gray-900/40 px-3 py-2 hover:border-line-orange-500/75"
                        >
                          <Icon className="w-4 h-4 text-fg-gray-muted shrink-0" aria-hidden />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-fg-white truncate">{r.title}</div>
                            {r.subtitle ? (
                              <div className="text-xs text-fg-gray-muted truncate">{r.subtitle}</div>
                            ) : null}
                          </div>
                          <ChevronRight className="w-4 h-4 text-fg-gray shrink-0 rtl:rotate-180" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link to={`/post-job?flow=quick${q.trim() ? `&q=${encodeURIComponent(q.trim().slice(0, 300))}` : ''}`} className="sp-btn inline-flex items-center justify-center px-4 py-2 rounded-lg bg-solid-orange text-on-solid text-sm font-medium hover:bg-solid-orange-hover">
                {t('discover.ctaPostJob')}
              </Link>
              <Link to="/tool-rentals" className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800">
                {t('discover.ctaListTool')}
              </Link>
              <Link to="/helpers" className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800">
                {t('discover.ctaBrowseHelpers')}
              </Link>
            </div>
          </div>
        )}

        {q.trim() ? (
          <p className="text-sm text-fg-gray mb-4">
            {t('discover.showingFor', { query: q, radius })}
            {hasSearchGeo ? ` · ${t('discover.nearCoords')}` : locationText ? ` · ${locationText}` : ''}
            {total > 0 ? (
              <span className="text-fg-gray-muted"> · {t('discover.resultCount', { shown: results.length, total })}</span>
            ) : null}
          </p>
        ) : null}

        {expandedTerms.length > 0 && q.trim() ? (
          <div className="mb-6 flex flex-wrap gap-2 items-center">
            <span className="text-xs text-fg-gray-muted">{t('discover.expandedTerms')}</span>
            {expandedTerms.map((term) => (
              <span
                key={term}
                className="text-xs px-2 py-0.5 rounded-full bg-surf-gray-800 border border-line-gray-700 text-fg-gray"
              >
                {term}
              </span>
            ))}
          </div>
        ) : null}

        {!user && q.trim() && (
          <div data-surface="inverse" className="mb-8 p-4 rounded-xl border border-line-gray-700 bg-surf-gray-900/60">
            <h2 className="text-sm font-semibold text-fg-white mb-2">{t('discover.saveAlertTitle')}</h2>
            <p className="text-xs text-gray-700 dark:text-gray-200 mb-3">{t('discover.signInToSave')}</p>
            <Link to={`/login?next=${encodeURIComponent(`/discover?${searchParams.toString()}`)}`} className="px-4 py-2 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-medium inline-block">
              {t('nav.signIn')}
            </Link>
          </div>
        )}

        {user && q.trim() && (
          <div className="mb-8 p-4 rounded-xl border border-line-gray-700 bg-surf-gray-900/60">
            <h2 className="text-sm font-semibold text-fg-white mb-2">{t('discover.saveAlertTitle')}</h2>
            <p className="text-xs text-fg-gray-muted mb-3">{t('discover.saveAlertDesc')}</p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs text-fg-gray-muted flex items-center gap-2">
                {t('discover.alertRadius')}
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={alertRadius}
                  onChange={(e) => setAlertRadius(parseInt(e.target.value, 10))}
                  className="w-32"
                />
                <span className="text-fg-gray-strong tabular-nums">{t('discover.distanceAway', { miles: alertRadius })}</span>
              </label>
              <button
                type="button"
                onClick={saveAlert}
                disabled={savingAlert}
                className="px-4 py-2 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-medium disabled:opacity-85" data-track="ui.1fbc0342b4.1"
              >
                {savingAlert ? t('common.saving') : t('discover.saveAlertBtn')}
              </button>
            </div>
            {alerts.length > 0 && (
              <ul className="mt-4 space-y-2 text-xs text-fg-gray-muted">
                {alerts.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2 items-center border-t border-line-gray-800 pt-2 first:border-0 first:pt-0">
                    <span>
                      <Link
                        to={buildDiscoverHref(a.query, a.radius_miles)}
                        className="text-fg-orange-muted hover:underline"
                      >
                        {a.query}
                      </Link>
                      {' · '}
                      {t('discover.distanceAway', { miles: a.radius_miles })}
                    </span>
                    <button type="button" onClick={() => removeAlert(a.id)} className="min-h-11 text-fg-red-muted hover:underline shrink-0" data-track="ui.1fbc0342b4.2">
                      {t('common.remove')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {loading && <p className="text-fg-gray-muted" role="status">{t('common.loading')}</p>}
        {error && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-3">
            <p className="text-fg-red-muted">{error}</p>
            <button type="button" onClick={() => load(0, false)} className="min-h-11 px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800" data-track="ui.1fbc0342b4.8">{t('common.retry')}</button>
          </div>
        )}

        {!loading && !error && mapPlaces.length > 0 && (
          <div className="mb-6">
            <button
              type="button"
              onClick={() => setShowMap((v) => !v)}
              aria-expanded={showMap}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800"
              data-track="ui.1fbc0342b4.4"
            >
              <Map className="w-4 h-4" aria-hidden />
              {t(showMap ? 'discover.hideMap' : 'discover.showMap')}
            </button>
            {showMap && (
              <div className="mt-3">
                <Suspense fallback={<p className="text-sm text-fg-gray-muted" role="status">{t('common.loading')}</p>}>
                  <AwsLocationMap
                    center={mapCenter}
                    zoom={hasSearchGeo ? 12 : 5}
                    places={mapPlaces}
                  />
                </Suspense>
              </div>
            )}
          </div>
        )}
        {!loading && !error && mapPlaces.length === 0 && (results.length > 0 || popular.length > 0) && (
          <p className="text-sm text-fg-gray-muted mb-6">{t('discover.mapEmpty')}</p>
        )}

        {!loading && !error && q.trim() && results.length === 0 && (
          <div className="rounded-xl border border-line-gray-700 bg-surf-gray-900/40 p-6 space-y-4">
            <p className="text-fg-gray">{t('discover.noResults')}</p>
            <p className="text-sm text-fg-gray-muted">{t('discover.noResultsHint')}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={widenRadius}
                disabled={radius >= 150}
                className="px-4 py-2 rounded-lg bg-surf-gray-800 border border-line-gray-600 text-sm text-fg-white hover:bg-surf-gray-700 disabled:opacity-85" data-track="ui.1fbc0342b4.3"
              >
                {t('discover.widenRadius', { next: Math.min(150, radius + 25) })}
              </button>
              <Link to={`/post-job?flow=quick${q.trim() ? `&q=${encodeURIComponent(q.trim().slice(0, 300))}` : ''}`} className="px-4 py-2 rounded-lg bg-solid-orange text-sm text-on-solid font-medium hover:bg-solid-orange-hover">
                {t('discover.ctaPostJob')}
              </Link>
              <Link to="/tool-rentals" className="px-4 py-2 rounded-lg border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800">
                {t('discover.ctaListTool')}
              </Link>
            </div>
          </div>
        )}

        {!loading && results.length > 0 && (
          <>
            <ul className="space-y-3">
              {results.map((r) => {
                const Icon = TYPE_ICONS[r.type] || Search;
                const actionKey = ACTION_KEYS[r.primaryAction] || ACTION_KEYS.view;
                const freshness = freshnessLabel(r);
                return (
                  <li key={`${r.type}-${r.id}-${r.title}`}>
                    {/* D-2962: card is an article, not a Link wrapping the
                        related-helper Links (nested interactive). The
                        title/action Link is the one main destination. */}
                    <article className="block rounded-xl border border-line-gray-700 bg-surf-gray-900/50 p-4 hover:border-line-orange-500/85 hover:bg-surf-gray-900 transition-colors">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-lg bg-surf-gray-800 flex items-center justify-center shrink-0 text-fg-orange">
                          <Icon className="w-5 h-5" aria-hidden />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-surf-gray-800 text-fg-orange">
                              {t(TYPE_KEYS[r.type] || 'discover.typeOther')}
                            </span>
                            {r.verified && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-500/14 text-fg-green">
                                {t('discover.badgeVerified')}
                              </span>
                            )}
                            {r.backgroundChecked && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-fg-emerald-strong">
                                {t('discover.badgeBg')}
                              </span>
                            )}
                            {r.availableToday && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/14 text-fg-amber-strong">
                                {t('discover.badgeAvailable')}
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-semibold text-fg-white">
                            <Link to={r.url} className="hover:underline">
                              {highlightTerms.length ? highlightText(r.title, highlightTerms) : r.title}
                            </Link>
                          </h3>
                          {r.subtitle ? (
                            <p className="text-sm text-fg-gray-muted line-clamp-2 mt-1">
                              {highlightTerms.length ? highlightText(r.subtitle, highlightTerms) : r.subtitle}
                            </p>
                          ) : null}
                          {Array.isArray(r.matchReasons) && r.matchReasons.length > 0 && (
                            <p className="text-[11px] text-fg-gray-muted mt-1">
                              {t('discover.matches')}{' '}
                              {r.matchReasons.map((m) => t(REASON_KEYS[m] || 'discover.match.other')).join(' · ')}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs text-fg-gray-muted">
                            {r.rating != null && r.rating > 0 && (
                              <span>
                                ★ {Number(r.rating).toFixed(1)}
                                {r.reviewCount ? ` (${r.reviewCount})` : ''}
                              </span>
                            )}
                            {r.meta && <span>{r.meta}</span>}
                            {r.distanceMiles != null && (
                              <span>{t('discover.distanceAway', { miles: Math.round(r.distanceMiles * 10) / 10 })}</span>
                            )}
                            {r.priceHint && !/^\$0(\.0+)?\b/.test(r.priceHint) && <span>{r.priceHint}</span>}
                            {freshness && <span>{freshness}</span>}
                          </div>
                          <div className="mt-2">
                            <Link to={r.url} className="inline-flex min-h-11 items-center text-xs font-medium text-fg-orange-muted hover:underline">
                              {t(actionKey)} <ChevronRight className="w-3.5 h-3.5 ms-0.5 rtl:rotate-180" aria-hidden />
                            </Link>
                          </div>
                          {Array.isArray(r.related) && r.related.length > 0 && (
                            <div className="mt-3 pt-3 border-t border-line-gray-800">
                              <p className="text-[11px] font-medium text-fg-violet mb-1">{t('discover.relatedHelpers')}</p>
                              <div className="flex flex-wrap gap-2">
                                {r.related.map((rel) => (
                                  <Link
                                    key={rel.url}
                                    to={rel.url}
                                    className="inline-flex min-h-11 items-center text-xs text-fg-violet-strong hover:underline"
                                  >
                                    {rel.title}
                                  </Link>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
            {hasMore && (
              <button
                type="button"
                onClick={() => load(offset + limit, true)}
                className="mt-6 w-full py-3 rounded-xl border border-line-gray-600 text-sm text-fg-gray-strong hover:bg-surf-gray-800" data-track="ui.1fbc0342b4.6"
              >
                {t('discover.loadMore')}
              </button>
            )}
            {q.trim() && results.length > 0 && radius < 150 && (
              <button
                type="button"
                onClick={widenRadius}
                className="mt-3 w-full py-2 text-sm text-fg-gray-muted hover:text-fg-white" data-track="ui.1fbc0342b4.5"
              >
                {t('discover.widenRadius', { next: Math.min(150, radius + 25) })}
              </button>
            )}
          </>
        )}

        {/* Palette item 7 (D-727): "Pages & actions" — the second door of
            the palette index. Shows even when no helpers, jobs, or tools
            match, so a page match is never hidden behind an empty result
            list. */}
        {!loading && !error && q.trim() && pageMatches.length > 0 && (
          <div className="mt-8">
            <h2 className="text-sm font-semibold text-fg-gray mb-3">{t('discover.pagesActions')}</h2>
            <ul className="space-y-3">
              {pageMatches.map((entry) => (
                <li key={entry.id}>
                  <Link
                    to={entry.path}
                    className="block rounded-xl border border-line-gray-700 bg-surf-gray-900/50 p-4 hover:border-line-orange-500/85 hover:bg-surf-gray-900 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-surf-gray-800 flex items-center justify-center shrink-0 text-fg-orange">
                        <Search className="w-5 h-5" aria-hidden />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-semibold text-fg-white">{entry.label}</h3>
                        <p className="text-sm text-fg-gray-muted mt-1">{entry.path}</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-fg-gray-muted shrink-0" aria-hidden />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </PageShell>
  );
}
