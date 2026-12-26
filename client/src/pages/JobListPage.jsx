import { readNavigationState, saveNavigationState } from '../utils/navigationMemory';
/**
 * JobListPage
 *
 * Customer + helper-facing browse/search page for discovering open OxSteed jobs.
 * Route: /jobs
 *
 * Mirrors the design of HelpersDirectoryPage:
 *   Hero with search bar
 *   Skill-tile grid (browse by category)
 *   Sub-skill chip strip when a tile is selected
 *   Sidebar filter panel (desktop) / slide-up drawer (mobile)
 *   Sort controls + active filter tags
 *   Card grid with skeleton loaders, empty state, show-more pagination
 *
 * Backed by `/api/jobs` via `useJobs.fetchJobs`.
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  SlidersHorizontal,
  X,
  ChevronDown,
  Sparkles,
  Briefcase,
} from 'lucide-react';

import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import useDirectoryPages from '../components/explore/useDirectoryPages';
import DirectoryDrawer from '../components/explore/DirectoryDrawer';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import '../styles/ExploreExperience.css';
import '../styles/ExploreDirectory.css';
import useAuth from '../hooks/useAuth';
import api from '../api/axios';
import { DISCOVERY_CHANGED_EVENT } from '../components/HelperDiscoverySettings';
import { resolveSeededRadius } from '../utils/discoveryRadius';
import { detectCountryFromLocale } from '../lib/countries';

import SearchBar from '../components/jobDirectory/SearchBar';
import HelperOnboardingChecklist from '../components/HelperOnboardingChecklist';
import SaveSearchButton from '../components/SaveSearchButton';
import FilterPanel from '../components/jobDirectory/FilterPanel';
import SortControls from '../components/jobDirectory/SortControls';
import ActiveFilterTags from '../components/jobDirectory/ActiveFilterTags';
import EmptyState from '../components/jobDirectory/EmptyState';
import JobCard from '../components/jobDirectory/JobCard';

import {
  DEFAULT_JOB_FILTERS,
  CATEGORIES,
  SKILL_TILES,
  SERVER_SORT,
  countActiveJobFilters,
  toJobCardData,
} from '../types/jobDirectory';
import {
  getSkillTilesTranslated,
  translateJobCategory,
} from '../utils/jobsTaxonomy';

const PAGE_SIZE = 12;

/**
 * Read URL params at component init so we don't fire an extra request with
 * defaults before the params are applied (matches the helper directory pattern).
 */
function getInitialState(defaultCountry, defaultState) {
  const params = new URLSearchParams(window.location.search);

  const filters = { ...DEFAULT_JOB_FILTERS, country: defaultCountry, state: defaultState };
  let tileId = null;

  const skillParam = params.get('skill');
  if (skillParam) {
    const tile = SKILL_TILES.find((tt) => tt.id === skillParam);
    if (tile) {
      tileId = tile.id;
      filters.category = tile.category;
    } else {
      filters.query = skillParam.replace(/-/g, ' ');
    }
  }

  const categoryParam = params.get('category');
  if (categoryParam && CATEGORIES.includes(categoryParam)) { filters.category = categoryParam; if (tileId && SKILL_TILES.find(t => t.id === tileId)?.category !== categoryParam) tileId = null; }
  const qParam = params.get('q');
  if (qParam) filters.query = qParam;

  const cityParam = params.get('city');
  if (cityParam) filters.city = cityParam;
  const stateParam = params.get('state');
  if (stateParam) filters.state = stateParam;

  const urgentParam = params.get('urgent');
  if (urgentParam === 'true') filters.urgentOnly = true;

  // Geo from a shared link or the homepage search (helpers + discover both
  // send lat/lng/radius). Mirrors the helpers directory pattern: both
  // coords must parse and be in range, or neither applies. The radius is
  // returned separately so the helper-preference seeding below can let an
  // explicit URL radius win, the same way a restored radius wins.
  let urlRadius = null;
  const latParam = params.get('lat');
  const lngParam = params.get('lng');
  if (latParam && lngParam) {
    const lat = parseFloat(latParam);
    const lng = parseFloat(lngParam);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      filters.userLat = lat;
      filters.userLng = lng;
    }
  }
  const radParam = params.get('radius');
  if (radParam) {
    const r = parseFloat(radParam);
    if (Number.isFinite(r) && r >= 1 && r <= 250) {
      filters.radiusMiles = Math.round(r);
      urlRadius = filters.radiusMiles;
    }
  }

  return { filters, tileId, urlRadius };
}

// ── Card skeleton ─────────────────────────────────────────────────────────────
const CardSkeleton = () => (
  <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl overflow-hidden animate-pulse">
    <div className="px-4 pt-4 pb-2 flex items-center justify-between">
      <div className="h-6 w-24 bg-surf-gray-800 rounded-lg" />
      <div className="h-5 w-12 bg-surf-gray-800 rounded-md" />
    </div>
    <div className="px-4 pt-1 pb-3 space-y-2">
      <div className="h-4 bg-surf-gray-800 rounded w-3/4" />
      <div className="h-3 bg-surf-gray-800 rounded w-full" />
      <div className="h-3 bg-surf-gray-800 rounded w-5/6" />
    </div>
    <div className="px-4 pb-3 flex gap-2">
      <div className="h-3 w-16 bg-surf-gray-800 rounded" />
      <div className="h-3 w-12 bg-surf-gray-800 rounded" />
      <div className="h-3 w-20 bg-surf-gray-800 rounded" />
    </div>
    <div className="px-4 py-3 border-t border-line-gray-800 flex items-center justify-between bg-surf-gray-900/40">
      <div className="space-y-2">
        <div className="h-2 w-12 bg-surf-gray-800 rounded" />
        <div className="h-4 w-20 bg-surf-gray-800 rounded" />
      </div>
      <div className="h-8 w-24 bg-surf-gray-800 rounded-xl" />
    </div>
  </div>
);

// ── Mobile filter drawer ──────────────────────────────────────────────────────
// ── Skill tile grid ───────────────────────────────────────────────────────────
const SkillTileGrid = ({ tiles, selectedId, onSelect }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="ox-directory-categories bg-surf-gray-900 border-b border-line-gray-800" aria-label={t('jobsDir.browseByCategory')}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-widest mb-4">
          {t('jobsDir.browseByCategory')}
        </p>
        <button type="button" className="ox-directory-category-toggle ox-explore-action ox-explore-action--secondary" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{t('jobsDir.browseByCategory')} <ChevronDown aria-hidden="true" size={16} /></button>
        <div className={"ox-directory-tiles grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2 "+(expanded ? "ox-directory-tiles-expanded" : "")}>
          {tiles.map((tile) => {
            const active = selectedId === tile.id;
            return (
              <button
                key={tile.id}
                onClick={() => onSelect(active ? null : tile.id)}
                aria-pressed={active}
                title={tile.desc}
                className={`flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl border text-center transition-all ${
                  active
                    ? 'bg-brand-500/20 border-brand-500 text-fg-brand shadow-sm shadow-brand-500/20'
                    : 'bg-surf-gray-800/60 border-line-gray-700 text-fg-gray-muted hover:bg-surf-gray-800 hover:border-line-gray-600 hover:text-fg-gray-strong'
                }`} data-track="ui.0302836077.3"
              >
                <span className="text-xl leading-none" aria-hidden="true">{tile.icon}</span>
                <span className="text-xs font-medium leading-tight">{tile.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

// ── Sub-skill chip strip ──────────────────────────────────────────────────────
const SubSkillStrip = ({ tile, selectedSkills, onToggleSkill, onClearTile }) => {
  const { t } = useTranslation();
  const rawTile = SKILL_TILES.find((tt) => tt.id === tile.id);
  const englishSubSkills = rawTile?.subSkills ?? [];
  return (
    <div className="bg-surf-gray-950 border-b border-line-gray-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3 flex-wrap">
        <span className="text-xs font-semibold text-fg-brand-muted whitespace-nowrap flex items-center gap-1.5">
          <span aria-hidden="true">{tile.icon}</span>
          {tile.label}
        </span>
        <span className="text-gray-700 text-xs" aria-hidden="true">-</span>
        <p className="text-xs text-fg-gray-muted">{t('jobsDir.filterByJobType')}</p>
        <div className="flex flex-wrap gap-2">
          {englishSubSkills.map((skEn, idx) => {
            const displayLabel = tile.subSkills[idx] ?? skEn;
            const active = selectedSkills.includes(skEn);
            return (
              <button
                key={skEn}
                onClick={() => onToggleSkill(skEn)}
                aria-pressed={active}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-solid-brand border-brand-500 text-on-solid'
                    : 'bg-surf-gray-800 border-line-gray-700 text-fg-gray-muted hover:border-gray-500 hover:text-fg-gray-strong'
                }`} data-track="ui.0302836077.4"
              >
                {displayLabel}
              </button>
            );
          })}
        </div>
        <button
          onClick={onClearTile}
          className="ml-auto text-xs text-fg-gray hover:text-fg-gray-muted flex items-center gap-1 transition-colors whitespace-nowrap"
          aria-label={t('jobsDir.clearFilter')} data-track="ui.0302836077.5"
        >
          <X className="w-3 h-3" aria-hidden="true" />
          {t('jobsDir.clearFilter')}
        </button>
      </div>
    </div>
  );
};

// ── Hero banner ───────────────────────────────────────────────────────────────
const DirectoryHero = ({ searchValue, onSearch, onCategory, onTile, categoryLabels, suggestTiles, filters }) => {
  const { t } = useTranslation();
  return (
    <div className="ox-explore-hero ox-directory-hero relative bg-surf-gray-900 border-b border-line-gray-800">
      <div className="absolute inset-0 opacity-5" aria-hidden="true">
        <svg width="100%" height="100%">
          <defs>
            <pattern id="jobs-hero-dots" width="32" height="32" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.5" fill="white" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#jobs-hero-dots)" />
        </svg>
      </div>
      <div className="absolute inset-y-0 left-0 w-1 bg-brand-500" aria-hidden="true" />

      <div className="ox-directory-hero-content relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles className="w-4 h-4 text-fg-brand-muted" aria-hidden="true" />
            <span className="text-xs font-semibold text-fg-brand-muted uppercase tracking-widest">
              {t('jobsDir.heroEyebrow')}
            </span>
          </div>
          <h1 className="ox-explore-title ox-directory-title text-3xl sm:text-4xl font-bold text-fg-white leading-tight">
            {t('jobsDir.heroTitle')}
          </h1>
          <p className="ox-explore-subtitle ox-directory-subtitle text-fg-gray-muted mt-2 text-base leading-relaxed">
            {t('jobsDir.heroSubtitle')}
          </p>

          <div className="mt-6">
            <SearchBar
              value={searchValue}
              onChange={onSearch}
              onCategory={onCategory}
              onTile={onTile}
              placeholder={t('jobsDir.heroSearchPlaceholder')}
              tiles={suggestTiles}
              categories={categoryLabels}
            />
          </div>

          <div className="mt-3">
            <SaveSearchButton
              searchType="job"
              query={searchValue}
              filters={filters}
              dark
            />
          </div>

          <div className="ox-directory-hero-shortcuts mt-4 flex flex-wrap gap-2">
            {categoryLabels.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => { onSearch(''); onCategory(key); }}
                className="min-h-[44px] px-3 py-1.5 bg-surf-gray-800 hover:bg-surf-gray-700 border border-line-gray-700 rounded-full text-xs text-fg-gray hover:text-fg-white transition-colors" data-track="ui.0302836077.6"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Main page ─────────────────────────────────────────────────────────────────
export default function JobListPage() {
  const { user } = useAuth();
  return <JobsDirectory key={JSON.stringify([user?.id, currentAuthEpoch()])} />;
}
function JobsDirectory() {
  const { t, i18n } = useTranslation();
  const { user, hasHelperAccess } = useAuth();
  const [, setSearchParams] = useSearchParams();
  const { search: rememberedSearch } = useLocation();

  const defaultState = user?.role === 'helper' && user?.state
    ? user.state
    : (typeof window !== 'undefined' ? (localStorage.getItem('jlp_state_filter') || '') : '');
  const defaultCountry = user?.country
    || (typeof window !== 'undefined' ? localStorage.getItem('jlp_country_filter') : null)
    || detectCountryFromLocale('US');

  const [savedList] = useState(() => {const saved=readNavigationState('jobs');return saved && (!window.location.search || window.location.search===saved.search) ? saved : null;});
  const [{ filters: _initFilters, tileId: _initTileId, urlRadius: _initUrlRadius }] = useState(() => {
    const defaults=getInitialState(defaultCountry,defaultState);
    // A supplied URL wins over remembered filters.
    return savedList && (!window.location.search || window.location.search===savedList.search)
      ? {filters:{...defaults.filters,...savedList.filters},tileId:savedList.tileId,urlRadius:defaults.urlRadius} : defaults;
  });

  const [filters, setFilters] = useState(_initFilters);
  const [sort, setSort] = useState(savedList?.sort || 'newest');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedTileId, setSelectedTileId] = useState(_initTileId);

  // Group 4 Slice B (163): seed the radius filter from the helper's saved
  // distance preference instead of the built-in 25 miles. A radius restored
  // from navigation state is the helper's explicit choice and wins; the
  // preference is re-applied when it changes in settings. The feed still
  // works on the default when the preference read fails.
  const discoveryRadiusSeededRef = useRef(false);
  const radiusRevision = useRef(0);
  const discoveryRadiusRef = useRef(null);
  const applyDiscoveryRadius = useCallback(async (savedRadius = null) => {
    if (!hasHelperAccess) return;
    const revision = radiusRevision.current;
    const epoch = currentAuthEpoch();
    try {
      const { data } = await api.get('/helpers/me/discovery');
      if (revision !== radiusRevision.current || epoch !== currentAuthEpoch()) return;
      const preference = data?.preferences?.opportunity_radius_miles;
      if (Number.isInteger(preference) && preference >= 1 && preference <= 250) {
        discoveryRadiusRef.current = preference;
      }
      const next = resolveSeededRadius({ savedRadius, preference, fallback: 25 });
      setFilters((prev) => (prev.radiusMiles === next ? prev : { ...prev, radiusMiles: next }));
    } catch {
      // Keep the default radius; the feed still loads.
    }
  }, [hasHelperAccess]);
  useEffect(() => {
    if (!hasHelperAccess || discoveryRadiusSeededRef.current) return undefined;
    discoveryRadiusSeededRef.current = true;
    void applyDiscoveryRadius(savedList?.filters?.radiusMiles ?? _initUrlRadius ?? null);
    const onChanged = () => void applyDiscoveryRadius();
    window.addEventListener(DISCOVERY_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DISCOVERY_CHANGED_EVENT, onChanged);
  }, [hasHelperAccess, applyDiscoveryRadius, savedList]);

  // Build server-side params from current filters + sort + page.
  const buildServerParams = useCallback((f, s, p) => {
    // Server `q` accepts a free-text needle - we fold sub-skills into it so the
    // existing backend doesn't need a new column. Skill names match against
    // title/description/category_name (ILIKE).
    const qParts = [f.query, ...f.skills].filter(Boolean);

    // When geolocation is active, pass lat/lng/radius to the backend so it can
    // use PostGIS ST_DWithin(). City/state text filters are still forwarded but
    // the radius condition takes precedence for spatial matching.
    const hasGeo = f.userLat !== null && f.userLng !== null;

    const params = {
      q: qParts.join(' '),
      category: f.category || '',
      // Only pass city/state text when there is no geolocation active, to avoid
      // confusing double-filtering (radius already scopes the geography).
      city: hasGeo ? '' : (f.city || ''),
      state: hasGeo ? '' : (f.state || ''),
      country: f.country || '',
      sort: SERVER_SORT[s] || 'newest',
      page: p,
      limit: PAGE_SIZE,
    };
    if (hasGeo) {
      params.lat    = f.userLat;
      params.lng    = f.userLng;
      params.radius = f.radiusMiles || 25;
    }
    if (f.budgetRange) {
      params.min_budget = f.budgetRange[0];
      params.max_budget = f.budgetRange[1];
    }
    // Strip empty values so the URL stays tidy and the server treats them as absent.
    Object.keys(params).forEach((k) => {
      if (params[k] === '' || params[k] == null) delete params[k];
    });
    return params;
  }, []);

  const scope = JSON.stringify([filters, sort, user?.id, currentAuthEpoch()]);
  const request = useCallback(async (p) => {
    const { data } = await api.get('/jobs?' + new URLSearchParams(buildServerParams(filters, sort, p)));
    return { rows: data.jobs, total: data.total, limit: data.limit };
  }, [filters, sort, buildServerParams]);
  const directory = useDirectoryPages(scope, request, Math.min(20, Math.max(1, savedList?.page || 1)));
  const { rows: jobs, page, hasMore } = directory;
  const loading = directory.state === 'loading' || directory.state === 'appending';
  const error = directory.state === 'error';
  useEffect(() => { saveNavigationState('jobs',{filters,sort,page,tileId:selectedTileId,search:rememberedSearch}); }, [filters,sort,page,selectedTileId,rememberedSearch]);

  // Keep URL in sync with the few "shareable" params (q, category, skill, state).
  useEffect(() => {
    const next = new URLSearchParams();
    if (filters.query) next.set('q', filters.query);
    if (selectedTileId) next.set('skill', selectedTileId);
    else if (filters.category) next.set('category', filters.category);
    if (filters.city) next.set('city', filters.city);
    if (filters.state) next.set('state', filters.state);
    if (filters.urgentOnly) next.set('urgent', 'true');
    // Geo round-trips too, so a refresh or shared link keeps the radius
    // search instead of silently dropping it (the homepage sends it).
    if (filters.userLat !== null && filters.userLng !== null) {
      next.set('lat', String(filters.userLat));
      next.set('lng', String(filters.userLng));
      next.set('radius', String(filters.radiusMiles));
    }
    setSearchParams(next, { replace: true });
  }, [filters.query, selectedTileId, filters.category, filters.city, filters.state, filters.urgentOnly, filters.userLat, filters.userLng, filters.radiusMiles, setSearchParams]);

  // Persist state + country across sessions (matches old behaviour).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (filters.state) localStorage.setItem('jlp_state_filter', filters.state);
    if (filters.country) localStorage.setItem('jlp_country_filter', filters.country);
  }, [filters.state, filters.country]);

  const updateFilters = useCallback((partial) => {
    if (partial.radiusMiles !== undefined) radiusRevision.current++;
    setFilters((prev) => ({ ...prev, ...partial }));
    if (partial.category !== undefined) setSelectedTileId((id) => {
      const tile = SKILL_TILES.find(x => x.id === id);
      return tile && partial.category === tile.category ? id : null;
    });
  }, []);

  const resetFilters = useCallback(() => {
    radiusRevision.current++;
    setFilters({ ...DEFAULT_JOB_FILTERS, country: defaultCountry, userLat: null, userLng: null, radiusMiles: discoveryRadiusRef.current ?? 25 });
    setSelectedTileId(null);
  }, [defaultCountry]);

  const handleTileSelect = useCallback((tileId) => {
    if (!tileId) {
      setSelectedTileId(null);
      setFilters((f) => ({ ...f, category: '', skills: [] }));
      return;
    }
    const tile = SKILL_TILES.find((tt) => tt.id === tileId);
    if (!tile) return;
    setSelectedTileId(tileId);
    setFilters((f) => ({ ...f, category: tile.category, skills: [] }));
  }, []);

  const handleSubSkillToggle = useCallback((skill) => {
    setFilters((f) => {
      const next = f.skills.includes(skill)
        ? f.skills.filter((s) => s !== skill)
        : [...f.skills, skill];
      return { ...f, skills: next };
    });
  }, []);

  const translatedTiles = useMemo(
    () => getSkillTilesTranslated(t),
    [t, i18n.language],
  );

  const categoryHeroChips = useMemo(
    () => CATEGORIES.slice(0, 8).map((cat) => ({
      key: cat,
      label: translateJobCategory(t, cat),
    })),
    [t, i18n.language],
  );

  const selectedTile = selectedTileId
    ? translatedTiles.find((tt) => tt.id === selectedTileId)
    : null;

  // Client-side post-filtering for things the backend doesn't yet support
  // (urgent flag, has-bids vs no-bids, posted-within window).
  const filteredJobs = useMemo(() => {
    let list = (jobs || []).map(toJobCardData);
    if (filters.urgentOnly) list = list.filter((j) => j.isUrgent);
    if (filters.hasBids) list = list.filter((j) => j.bidCount > 0);
    if (filters.noBidsYet) list = list.filter((j) => j.bidCount === 0);
    if (filters.postedWithin && filters.postedWithin !== 'any') {
      const now = Date.now();
      const windowMs = {
        today: 1 * 24 * 60 * 60 * 1000,
        three_days: 3 * 24 * 60 * 60 * 1000,
        week: 7 * 24 * 60 * 60 * 1000,
        month: 30 * 24 * 60 * 60 * 1000,
      }[filters.postedWithin];
      if (windowMs) {
        list = list.filter((j) => {
          const ts = new Date(j.createdAt).getTime();
          return !Number.isNaN(ts) && now - ts <= windowMs;
        });
      }
    }

    // Bid-count sorts: applied client-side (the backend doesn't support them).
    if (sort === 'most_bids') {
      list = [...list].sort((a, b) => b.bidCount - a.bidCount);
    } else if (sort === 'fewest_bids') {
      list = [...list].sort((a, b) => a.bidCount - b.bidCount);
    }
    return list;
  }, [jobs, filters.urgentOnly, filters.hasBids, filters.noBidsYet, filters.postedWithin, sort]);

  const activeFilterCount = countActiveJobFilters(filters);
  const postFiltered = filters.urgentOnly || filters.hasBids || filters.noBidsYet || (filters.postedWithin && filters.postedWithin !== 'any');
  const localSort = sort === 'most_bids' || sort === 'fewest_bids';
  const resultCount = directory.state === 'loading' || error ? null : (postFiltered || localSort ? filteredJobs.length : directory.total);
  const showSkeletons = directory.state === 'loading';
  const handleShowMore = directory.showMore;

  return (
    <PageShell>
      <PageMeta
        title={t('jobsDir.metaTitle')}
        description={t('jobsDir.metaDescription')}
        url="https://oxsteed.com/jobs"
      />

      {/* WP-104: the helper onboarding checklist lives on the Jobs work
          surface now, not on the helper dashboard. It only renders for
          accounts with helper access, and hides itself once the server
          reports the 'active' onboarding step. */}
      {hasHelperAccess && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <HelperOnboardingChecklist />
        </div>
      )}

      <div className="ox-directory ox-explore-container">
      {/* Hero + search */}
      <DirectoryHero
        searchValue={filters.query}
        onSearch={(q) => updateFilters({ query: q })}
        onTile={handleTileSelect}
        onCategory={(category) => { setSelectedTileId(null); updateFilters({ category, skills: [] }); }}
        categoryLabels={categoryHeroChips}
        suggestTiles={translatedTiles}
        filters={filters}
      />

      {/* Skill tile grid */}
      <SkillTileGrid tiles={translatedTiles} selectedId={selectedTileId} onSelect={handleTileSelect} />

      {/* Sub-skill chips - shown when a tile is selected */}
      {selectedTile && (
        <SubSkillStrip
          tile={selectedTile}
          selectedSkills={filters.skills}
          onToggleSkill={handleSubSkillToggle}
          onClearTile={() => handleTileSelect(null)}
        />
      )}

      {/* State indicator (carried over from old design) */}
      {filters.state && (
        <div className="bg-surf-gray-900/60 border-b border-line-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center gap-2 text-xs text-fg-gray-muted">
            <Briefcase className="w-3.5 h-3.5 text-fg-brand-muted flex-shrink-0" aria-hidden="true" />
            {t('jobsDir.showingInState', { state: filters.state })}
            <button
              type="button"
              onClick={() => updateFilters({ state: '' })}
              className="ml-auto text-fg-brand-muted hover:text-fg-brand" data-track="ui.0302836077.7"
            >
              {t('jobsDir.showAllStates')}
            </button>
          </div>
        </div>
      )}

      {/* Mobile filter bar */}
      <div className="ox-directory-mobile-tools lg:hidden sticky top-[3.75rem] z-20 min-w-0 bg-surf-gray-950/95 backdrop-blur border-b border-line-gray-800 px-4 py-2.5 flex items-center gap-3">
        <button
          onClick={() => setDrawerOpen(true)}
          className="ox-explore-action ox-explore-action--secondary flex min-h-[44px] shrink-0 items-center gap-2 px-4 py-2 rounded-xl bg-surf-gray-800 border border-line-gray-700 text-sm text-fg-gray-strong hover:bg-surf-gray-700 transition-colors"
          aria-label={`${t('jobsDir.filters')}${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}`} data-track="ui.0302836077.8"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          {t('jobsDir.filters')}
          {activeFilterCount > 0 && (
            <span className="w-4 h-4 rounded-full bg-solid-brand text-on-solid text-xs flex items-center justify-center font-bold">
              {activeFilterCount}
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <SortControls
            value={sort}
            onChange={setSort}
            resultCount={resultCount} partial={Boolean((postFiltered || localSort) && hasMore)}
            hasGeoFilter={filters.userLat !== null}
          />
        </div>
      </div>

      {/* Page body */}
      <main
        className="ox-directory-results max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
        id="main-content"
      >
        <div className="flex gap-8">
          {/* Desktop sidebar */}
          <aside
            className="hidden lg:block w-72 flex-shrink-0"
            aria-label={t('jobsDir.filterAria')}
          >
            <div className="ox-explore-panel ox-directory-filters sticky top-6">
              <FilterPanel
                filters={filters}
                onChange={updateFilters}
                onReset={resetFilters}
              />
            </div>
          </aside>

          {/* Results column */}
          <div className="flex-1 min-w-0 space-y-5">

            {/* Sort + active tags - desktop */}
            <div className="ox-explore-panel ox-directory-toolbar hidden lg:flex flex-col gap-3">
              <SortControls
                value={sort}
                onChange={setSort}
                resultCount={resultCount} partial={Boolean((postFiltered || localSort) && hasMore)}
                hasGeoFilter={filters.userLat !== null}
              />
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Active tags - mobile */}
            <div className="lg:hidden">
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Grid */}
            {showSkeletons ? (
              <div
                className="ox-directory-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                aria-busy="true"
                aria-label={t('jobsDir.loadingAria')}
              >
                {Array.from({ length: PAGE_SIZE }).map((_, i) => (
                  <CardSkeleton key={i} />
                ))}
              </div>
            ) : error ? (
              <div className="ox-explore-state ox-directory-error text-center py-16 text-fg-gray-muted" role="alert">
                <p className="text-lg font-medium text-fg-white mb-2">{t('errors.generic')}</p>
                <p className="text-sm mb-4">{t('jobsDir.loadError')}</p>
                <button
                  onClick={directory.reload}
                  className="ox-explore-action ox-explore-action--primary px-6 py-2.5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-medium text-sm transition-colors" data-track="ui.0302836077.9"
                >
                  {t('common.retry')}
                </button>
              </div>
            ) : filteredJobs.length === 0 && !hasMore ? (
              <EmptyState
                query={filters.query}
                hasFilters={activeFilterCount > 0}
                onReset={resetFilters}
                selectedCategory={selectedTile?.category}
                translatedTiles={translatedTiles}
                state={filters.state}
                onClearState={() => updateFilters({ state: '' })}
              />
            ) : (
              <>
                <div
                  className="ox-directory-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                  role="list"
                  aria-label={t('jobsDir.resultsAria', { count: filteredJobs.length })}
                >
                  {filteredJobs.map((job) => (
                    <div key={job.id} role="listitem">
                      <JobCard
                        job={job}
                        highlightCategory={selectedTile?.category}
                      />
                    </div>
                  ))}
                </div>

                {!filteredJobs.length && hasMore && <p className="ox-explore-state">{t('jobsDir.noLoadedMatches')}</p>}
                {directory.state === 'append-error' && <p role="alert">{t('jobsDir.loadError')}</p>}
                {/* Show more */}
                {hasMore && (
                  <div className="flex justify-center pt-4">
                    <button
                      onClick={handleShowMore}
                      disabled={loading}
                      className="ox-explore-action ox-explore-action--secondary flex items-center gap-2 px-8 py-3 rounded-xl border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white transition-colors text-sm font-medium disabled:opacity-85" data-track="ui.0302836077.10"
                    >
                      {loading ? t('common.loading') : directory.state === 'append-error' ? t('common.retry') : t('jobsDir.showMore')}
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {!hasMore && filteredJobs.length > PAGE_SIZE && (
                  <p className="text-center text-xs text-fg-gray pt-2">
                    {t('jobsDir.allShown', { count: filteredJobs.length })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      {/* Mobile filter drawer */}
      <DirectoryDrawer namespace="jobsDir"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeCount={activeFilterCount}
      >
        <FilterPanel
          filters={filters}
          onChange={updateFilters}
          onReset={resetFilters}
        />
      </DirectoryDrawer>
      </div>
    </PageShell>
  );
}
