import { Link, useNavigate } from 'react-router-dom';
import OxSteedIcon from '../components/OxSteedIcon';
import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import '../styles/HomePage.css';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import JsonLd from '../components/JsonLd';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Hero from '../components/Hero';
import LiveHelpersHeroCard from '../components/LiveHelpersHeroCard';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { DEFAULT_DIRECT_PROFILE, loadDirectProfile } from '../api/direct';
import { getSharedBrowserLocation } from '../utils/browserLocation';
import RecentlyViewedStrip from '../components/RecentlyViewedStrip';
import { routeLoaders } from '../utils/routePrefetch';

const DirectCatalogPanels = lazy(() =>
  routeLoaders.direct().then((mod) => ({ default: mod.DirectCatalogPanels })),
);

const SHOW_DISCOVER_SEARCH_TAB = LAUNCH_VISIBILITY.discoverEverything;

const SKILL_SLUGS = [
  { slug: 'electrical',   icon: '⚡' },
  { slug: 'plumbing',     icon: '🚿' },
  { slug: 'hvac',         icon: '❄️' },
  { slug: 'carpentry',    icon: '🪚' },
  { slug: 'painting',     icon: '🖌️' },
  { slug: 'roofing',      icon: '🏠' },
  { slug: 'flooring',     icon: '🪵' },
  { slug: 'landscaping',  icon: '🌿' },
  { slug: 'moving',       icon: '🚚' },
  { slug: 'cleaning',     icon: '✨' },
  { slug: 'pest-control', icon: '🐛' },
  { slug: 'auto',         icon: '🚗' },
  { slug: 'appliance',    icon: '🔌' },
  { slug: 'concrete',     icon: '🏗️' },
  { slug: 'welding',      icon: '⚙️' },
  { slug: 'home-repair',  icon: '🔨' },
  { slug: 'security',     icon: '🔒' },
  { slug: 'pet-care',     icon: '🐾' },
  { slug: 'tutoring',     icon: '📚' },
];

const OXSTEED_SERVICE_PROFILE = {
  companyName: 'OxSteed',
  headline: 'Food, tools, and local service work under one company.',
  startingPrice: '$100 minimum',
  availability: 'Monday through Thursday',
  baseCity: 'Springfield, OH',
  serviceTypes: [
    'Home help',
    'Tool-based jobs',
    'Delivery and hauling',
    'Cleanup and setup',
  ],
  travelCities: [
    'Springfield',
    'Dayton',
    'Columbus',
    'Beavercreek',
    'Fairborn',
    'Urbana',
  ],
};


function HomeCompanySection() {
  const { t, i18n } = useTranslation();
  const sectionRef = useRef(null);
  const [sectionReady, setSectionReady] = useState(false);
  const [catalogProfile, setCatalogProfile] = useState(DEFAULT_DIRECT_PROFILE);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(null);
  const profile = OXSTEED_SERVICE_PROFILE;

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return undefined;
    if (!('IntersectionObserver' in window)) {
      setSectionReady(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setSectionReady(true);
      observer.disconnect();
    }, { rootMargin: '600px 0px' });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!sectionReady) return undefined;
    let active = true;
    setCatalogLoading(true);
    loadDirectProfile(i18n.resolvedLanguage).then(({ profile: loadedProfile, error }) => {
      if (!active) return;
      setCatalogProfile(loadedProfile);
      setCatalogError(error);
      setCatalogLoading(false);
    });
    return () => { active = false; };
  }, [i18n.resolvedLanguage, sectionReady]);

  return (
    <section ref={sectionRef} className="hp-section hp-company-section">
      <div className="hp-container">
        <div className="hp-company-card">
          <div className="hp-company-hero">
            <div className="hp-company-copy">
              <p className="hp-company-kicker">
                {t('homePage.company.kicker')}
              </p>
              <div className="hp-company-title-row">
                <span className="hp-company-logo" aria-hidden="true">
                  <OxSteedIcon size={54} />
                </span>
                <h2 className="hp-company-title">
                  {profile.companyName}
                </h2>
              </div>
              <p className="hp-company-subcopy">
                {t('homePage.company.subcopy', { defaultValue: profile.headline })}
              </p>
              <div className="hp-company-meta">
                <span>{t('homePage.company.price', { defaultValue: profile.startingPrice })}</span>
                <span>•</span>
                <span>{t('homePage.company.availability', { defaultValue: profile.availability })}</span>
                <span>•</span>
                <span>{t('homePage.company.serviceArea', { defaultValue: `${profile.baseCity} - service within 60 miles` })}</span>
              </div>
            </div>
          </div>

          <div className="hp-company-grid">
            <div className="hp-company-catalog-slot hp-company-panel--wide direct-catalog-content">
              {catalogLoading && (
                <div className="hp-company-catalog-state">
                  {t('directCatalog.loading')}
                </div>
              )}
              {!catalogLoading && catalogError && (
                <div className="hp-company-catalog-state">
                  {t('directCatalog.loadError')}
                </div>
              )}
              {!catalogLoading && !catalogError && (
                <Suspense fallback={<div className="hp-company-catalog-state">{t('directCatalog.loading')}</div>}>
                  <DirectCatalogPanels profile={catalogProfile} />
                </Suspense>
              )}
            </div>

            <div className="hp-company-panel hp-company-panel--wide">
              <h3>{t('homePage.company.travelCities')}</h3>
              <div className="hp-chip-grid">
                {profile.travelCities.map((item) => (
                  <span key={item} className="hp-chip hp-chip--blue">{item}</span>
                ))}
              </div>
            </div>
          </div>

          <div className="hp-company-actions">
            <Link to="/direct/request-quote" className="hp-btn hp-btn-primary hp-btn-lg hp-company-btn">
              {t('homePage.company.requestQuote')}
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </Link>
            <Link to="/direct/view-quote" className="hp-btn hp-btn-outline hp-btn-lg hp-company-btn-secondary">
              {t('homePage.company.viewQuote')}
            </Link>
            <Link to="/direct/service-area" reloadDocument className="hp-btn hp-btn-outline hp-btn-lg hp-company-btn-secondary">
              {t('homePage.company.checkServiceArea')}
            </Link>
            <Link to="/direct/services" className="hp-btn hp-btn-outline hp-btn-lg hp-company-btn-secondary">
              {t('homePage.company.viewServices')}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}


const SEARCH_ICON = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
  </svg>
);
const PIN_ICON = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
  </svg>
);
const CLEAR_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
);

/**
 * Homepage search bar - v2
 *
 * Features:
 *  1. Mode toggle: "Find a Helper" navigates /helpers; "Browse Jobs" navigates /jobs
 *  2. Location field with autocomplete from /api/geo/suggest; auto-detects via
 *     browser geolocation (defaults to 60-mile radius)
 *  3. "Available today" quick-toggle pill
 *  4. Live DB skill autocomplete from /api/helpers/skills, falls back to
 *     the hardcoded SKILL_TILES list
 */
function HomeSearch() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  const SKILL_TILES = SKILL_SLUGS.map(s => ({
    ...s,
    name: t(`homePage.skills.tiles.${s.slug}.name`),
    desc: t(`homePage.skills.tiles.${s.slug}.desc`),
  }));

  // ── Mode ──────────────────────────────────────────────────────────────────
  const [mode, setMode] = useState('helpers'); // 'helpers' | 'jobs' | 'discover'

  // ── Query / skill autocomplete ────────────────────────────────────────────
  const [query, setQuery]             = useState('');
  const [skillSugg, setSkillSugg]     = useState([]);
  const [skillsOpen, setSkillsOpen]   = useState(false);
  const [skillIdx, setSkillIdx]       = useState(-1);

  // ── Location ──────────────────────────────────────────────────────────────
  const [locInput, setLocInput]       = useState('');
  const [locCoords, setLocCoords]     = useState({ lat: null, lng: null });
  const [locSugg, setLocSugg]         = useState([]);
  const [locOpen, setLocOpen]         = useState(false);

  // ── Available today toggle ────────────────────────────────────────────────
  const [availToday, setAvailToday]   = useState(false);

  const wrapRef          = useRef(null);
  const queryRef         = useRef(null);
  const locInputRef      = useRef(null);
  const userHasTypedLoc  = useRef(false);   // guard: don't overwrite after user types

  // ── Geolocation on mount (helpers + discover use location radius) ────────
  useEffect(() => {
    let active = true;
    void getSharedBrowserLocation().then(async (location) => {
      if (!active || !location || userHasTypedLoc.current) return;
      const { lat, lng } = location;
      setLocCoords({ lat, lng });
      try {
        const { data } = await api.get('/geo/reverse', { params: { lat, lng } });
        if (active && !userHasTypedLoc.current) setLocInput(data.display || t('homePage.search.nearYou'));
      } catch {
        if (active && !userHasTypedLoc.current) setLocInput(t('homePage.search.nearYou'));
      }
    });
    return () => { active = false; };
  }, [t]);

  // ── Skill autocomplete: instant local + deferred DB ───────────────────────
  // Helpers mode only: the dropdown never renders in jobs/discover mode,
  // so skip the /helpers/skills fetch there instead of fetching for a
  // list nobody can see.
  useEffect(() => {
    if (mode !== 'helpers') { setSkillSugg([]); setSkillsOpen(false); return; }
    const q = query.trim().toLowerCase();
    if (!q) { setSkillSugg([]); setSkillsOpen(false); return; }

    const local = SKILL_TILES.filter(
      (t) => t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q) || t.slug.includes(q),
    );
    // Bug fixes: reset index on every suggestion change; clear stale list immediately
    // when no local matches so the old list doesn't linger during the DB fetch delay.
    if (local.length) {
      setSkillSugg(local.slice(0, 8));
      setSkillsOpen(true);
      setSkillIdx(-1);
    } else {
      setSkillSugg([]);
      setSkillsOpen(false);
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/helpers/skills', { params: { q, limit: 8 } });
        if (cancelled) return;
        const dbSkills = (data.skills || []).map((s) => ({
          slug: s.name.toLowerCase().replace(/[\s/]+/g, '-'),
          icon: '🔍',
          name: s.name,
          desc: s.category || '',
          fromDb: true,
        }));
        const dbNames = new Set(dbSkills.map((s) => s.name.toLowerCase()));
        const combined = [
          ...dbSkills,
          ...local.filter((s) => !dbNames.has(s.name.toLowerCase())),
        ].slice(0, 8);
        setSkillSugg(combined);
        setSkillsOpen(combined.length > 0);
        setSkillIdx(-1);
      } catch { /* keep local suggestions */ }
    }, 220);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, mode]);

  // ── Location autocomplete ─────────────────────────────────────────────────
  useEffect(() => {
    const q = locInput.trim();
    // Don't re-fetch if the value matches the already-resolved label
    if (!q || q.length < 2 || (locCoords.lat !== null)) {
      setLocSugg([]); setLocOpen(false); return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/geo/suggest', { params: { q } });
        if (cancelled) return;
        setLocSugg(data || []);
        setLocOpen((data || []).length > 0);
      } catch {}
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [locInput, locCoords.lat]);

  // ── Close all dropdowns on outside click ──────────────────────────────────
  useEffect(() => {
    function handler(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setSkillsOpen(false);
        setLocOpen(false);
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ── Helpers: build URLSearchParams from current state ─────────────────────
  // DB-sourced skills have dynamically generated slugs that won't match any
  // SKILL_TILES id on the directory page, so route them via ?q= (text search)
  // instead of ?skill= (tile lookup).
  function addSkillOrQuery(p, tile) {
    if (!tile) return;
    if (tile.fromDb) {
      p.set('q', tile.name);
    } else {
      p.set('skill', tile.slug);
    }
  }

  function buildHelperParams(overrideTile) {
    const p = new URLSearchParams();
    if (overrideTile) {
      addSkillOrQuery(p, overrideTile);
    } else if (skillIdx >= 0 && skillSugg[skillIdx]) {
      addSkillOrQuery(p, skillSugg[skillIdx]);
    } else if (query.trim()) {
      p.set('q', query.trim());
    }
    if (locCoords.lat !== null && locCoords.lng !== null) {
      p.set('lat', locCoords.lat.toFixed(6));
      p.set('lng', locCoords.lng.toFixed(6));
      p.set('radius', '60');
    } else if (locInput.trim()) {
      // D-2475: typed location is carried as text, never silently dropped.
      p.set('location', locInput.trim());
    }
    if (availToday) p.set('availableToday', 'true');
    return p;
  }

  function handleSubmit(e) {
    e.preventDefault();
    setSkillsOpen(false);
    setLocOpen(false);
    if (mode === 'jobs') {
      const q = query.trim();
      navigate(`/jobs${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      return;
    }
    if (mode === 'discover') {
      const p = new URLSearchParams();
      const qv = query.trim();
      if (qv) p.set('q', qv);
      p.set('radius', '60');
      if (locCoords.lat !== null && locCoords.lng !== null) {
        p.set('lat', locCoords.lat.toFixed(6));
        p.set('lng', locCoords.lng.toFixed(6));
      } else if (locInput.trim()) {
        p.set('location', locInput.trim());
      }
      // discoverEverything is on (client default + /api/launch-visibility):
      // /discover renders the cross-entity surface (helpers, jobs,
      // businesses, tools, products), so land there directly. The Nov 3
      // audit's /jobs bounce was for the gated era and no longer applies.
      navigate(`/discover?${p.toString()}`);
      return;
    }
    navigate(`/helpers?${buildHelperParams().toString()}`);
  }

  function handleSelectSkill(tile) {
    navigate(`/helpers?${buildHelperParams(tile).toString()}`);
    setQuery('');
    setSkillsOpen(false);
  }

  function handleSelectLocation(loc) {
    setLocInput(loc.display);
    setLocCoords({ lat: loc.lat, lng: loc.lng });
    setLocSugg([]);
    setLocOpen(false);
  }

  function handleModeKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const tabs = Array.from(e.currentTarget.querySelectorAll('button[role="tab"]'));
    const index = tabs.indexOf(e.target);
    if (index < 0) return;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    let next;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const forward = e.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
      next = (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
    } else return;
    e.preventDefault();
    setMode(tabs[next].dataset.searchMode);
    tabs[next].focus();
  }

  function handleQueryKeyDown(e) {
    if (!skillsOpen) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSkillIdx((i) => Math.min(i + 1, skillSugg.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSkillIdx((i) => Math.max(i - 1, -1)); }
    else if (e.key === 'Escape') { setSkillsOpen(false); setSkillIdx(-1); }
    else if (e.key === 'Enter' && skillIdx >= 0) { e.preventDefault(); handleSelectSkill(skillSugg[skillIdx]); }
  }

  return (
    <div className="hp-search-wrap" ref={wrapRef} role="search">

      {/* ── Mode tabs ─────────────────────────────────────────────────────── */}
      <div className="hp-search-tabs" role="tablist" aria-label={t('homePage.search.searchMode')} onKeyDown={handleModeKeyDown}>
        <button
          type="button" role="tab" id="hp-search-tab-helpers" data-search-mode="helpers"
          aria-selected={mode === 'helpers'} aria-controls="hp-search-panel" tabIndex={mode === 'helpers' ? 0 : -1}
          className={`hp-search-tab${mode === 'helpers' ? ' hp-search-tab--active' : ''}`}
          onClick={() => setMode('helpers')} data-track="ui.5679b5a524.1"
        >
          {t('homePage.search.findHelper')}
        </button>
        <button
          type="button" role="tab" id="hp-search-tab-jobs" data-search-mode="jobs"
          aria-selected={mode === 'jobs'} aria-controls="hp-search-panel" tabIndex={mode === 'jobs' ? 0 : -1}
          className={`hp-search-tab${mode === 'jobs' ? ' hp-search-tab--active' : ''}`}
          onClick={() => setMode('jobs')} data-track="ui.5679b5a524.2"
        >
          {t('homePage.search.browseJobs')}
        </button>
        {SHOW_DISCOVER_SEARCH_TAB && (
          <button
            type="button" role="tab" id="hp-search-tab-discover" data-search-mode="discover"
            aria-selected={mode === 'discover'} aria-controls="hp-search-panel" tabIndex={mode === 'discover' ? 0 : -1}
            className={`hp-search-tab${mode === 'discover' ? ' hp-search-tab--active' : ''}`}
            onClick={() => setMode('discover')} data-track="ui.5679b5a524.3"
          >
            {t('homePage.search.discoverAll')}
          </button>
        )}
      </div>

      <div id="hp-search-panel" role="tabpanel" aria-labelledby={`hp-search-tab-${mode}`}>
        {/* ── Search form ───────────────────────────────────────────────────── */}
        <form className="hp-search-form" onSubmit={handleSubmit} autoComplete="off" data-track="ui.5679b5a524.4">

          {/* Query field */}
          <div className="hp-search-field hp-search-field--query">
            <span className="hp-search-icon">{SEARCH_ICON}</span>
            <label htmlFor="hp-search-input" className="sr-only">
              {mode === 'helpers'
                ? t('homePage.search.helperLabel')
                : mode === 'discover'
                  ? t('homePage.search.discoverLabel')
                  : t('homePage.search.jobsLabel')}
            </label>
            <input
              ref={queryRef}
              id="hp-search-input"
              className="hp-search-input"
              type="text"
              placeholder={
                mode === 'helpers'
                  ? t('homePage.search.helperPh')
                  : mode === 'discover'
                    ? t('homePage.search.discoverPh')
                    : t('homePage.search.jobsPh')
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => mode === 'helpers' && skillSugg.length > 0 && setSkillsOpen(true)}
              onKeyDown={handleQueryKeyDown}
              aria-autocomplete="list"
              aria-controls="hp-skill-sugg"
              aria-activedescendant={skillIdx >= 0 ? `hp-sugg-${skillIdx}` : undefined}
              aria-expanded={skillsOpen}
            />
            {query && (
              <button type="button" className="hp-search-clear" aria-label={t('homePage.search.clearSearch')}
                onClick={() => { setQuery(''); setSkillsOpen(false); queryRef.current?.focus(); }} data-track="ui.5679b5a524.5">
                {CLEAR_ICON}
              </button>
            )}
          </div>

          {/* Location field - helpers + discover (60 mi radius) */}
          {(mode === 'helpers' || mode === 'discover') && (
            <div className="hp-search-field hp-search-field--loc">
              <span className="hp-search-icon">{PIN_ICON}</span>
              <input
                ref={locInputRef}
                className="hp-search-input"
                type="text"
                placeholder={t('homePage.search.locationPh')}
                value={locInput}
                onChange={(e) => { userHasTypedLoc.current = true; setLocInput(e.target.value); setLocCoords({ lat: null, lng: null }); }}
                onFocus={() => locSugg.length > 0 && setLocOpen(true)}
                onKeyDown={(e) => { if (e.key === 'Escape') setLocOpen(false); }}
                aria-label={t('homePage.search.locationLabel')}
                aria-autocomplete="list"
                aria-expanded={locOpen}
              />
              {locInput && (
                <button type="button" className="hp-search-clear" aria-label={t('homePage.search.clearLocation')}
                  onClick={() => { setLocInput(''); setLocCoords({ lat: null, lng: null }); setLocSugg([]); setLocOpen(false); locInputRef.current?.focus(); }} data-track="ui.5679b5a524.6">
                  {CLEAR_ICON}
                </button>
              )}
              {locOpen && locSugg.length > 0 && (
                <ul className="hp-search-suggestions hp-loc-suggestions" role="listbox" aria-label={t('homePage.search.locationSuggestions')}>
                  {locSugg.map((loc, i) => (
                    <li key={i} role="option" className="hp-search-suggestion" onMouseDown={() => handleSelectLocation(loc)}>
                      <span className="hp-sugg-icon">📍</span>
                      <span className="hp-sugg-text">
                        <span className="hp-sugg-name">{loc.display}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Available today toggle - helpers mode only */}
          {mode === 'helpers' && (
            <button
              type="button"
              className={`hp-avail-toggle${availToday ? ' hp-avail-toggle--on' : ''}`}
              onClick={() => setAvailToday((t) => !t)}
              aria-pressed={availToday}
              title={t('homePage.search.availTodayTitle')} data-track="ui.5679b5a524.7"
            >
              <span className={`hp-avail-dot${availToday ? ' hp-avail-dot--on' : ''}`} aria-hidden="true" />
              {t('homePage.search.availTodayShort')}
            </button>
          )}

          <button type="submit" className="hp-btn hp-btn-primary hp-search-btn" data-track="ui.5679b5a524.8">
            {mode === 'jobs'
              ? t('homePage.search.findJobs')
              : mode === 'discover'
                ? t('homePage.search.discoverSearch')
                : t('homePage.search.search')}
          </button>
        </form>

        {/* ── Skill suggestions dropdown ────────────────────────────────────── */}
        {mode === 'helpers' && skillsOpen && skillSugg.length > 0 && (
          <ul id="hp-skill-sugg" className="hp-search-suggestions" role="listbox" aria-label={t('homePage.search.skillSuggestions')}>
            {skillSugg.map((tile, i) => (
              <li
                key={`${tile.slug}-${i}`}
                id={`hp-sugg-${i}`}
                role="option"
                aria-selected={i === skillIdx}
                className={`hp-search-suggestion${i === skillIdx ? ' hp-search-suggestion--active' : ''}`}
                onMouseDown={() => handleSelectSkill(tile)}
              >
                <span className="hp-sugg-icon">{tile.icon}</span>
                <span className="hp-sugg-text">
                  <span className="hp-sugg-name">{tile.name}</span>
                  <span className="hp-sugg-desc">{tile.desc}</span>
                </span>
                <span className="hp-sugg-arrow" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function HomePage() {
  useLayoutEffect(() => { window.__oxFinishPreview?.(); }, []);
  useEffect(() => {
    // Two animation frames give the browser an opportunity to paint the
    // meaningful hero before the optional session recorder snapshots the DOM.
    let second;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => window.dispatchEvent(new Event('oxsteed:homepage-painted')));
    });
    return () => { cancelAnimationFrame(first); if (second) cancelAnimationFrame(second); };
  }, []);
  const { user, logout } = useAuth();
  const { t } = useTranslation();
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const skillsOverflowRef = useRef(null);

  const SKILL_TILES = SKILL_SLUGS.map(s => ({
    ...s,
    name: t(`homePage.skills.tiles.${s.slug}.name`),
    desc: t(`homePage.skills.tiles.${s.slug}.desc`),
  }));

  return (
    <PageShell>
    <div className="hp-root ox-density-consumer">
      <PageMeta url="https://oxsteed.com/" />
      {/* SEO: Organization + WebSite. No sameAs: the repo declares no
          OxSteed social profile URLs, so none are claimed here. */}
      <JsonLd data={{
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'Organization',
            name: 'OxSteed',
            url: 'https://oxsteed.com',
          },
          {
            '@type': 'WebSite',
            name: 'OxSteed',
            url: 'https://oxsteed.com',
          },
        ],
      }} />



      {/* -- Hero -- */}
      <section className="hp-hero">
        <Hero search={<HomeSearch />} />

        {/* Hero live helpers near you card - now interactive infinite scroll */}
        <LiveHelpersHeroCard />
      </section>

      {/* -- One strip: Recently viewed (signed-in) + Popular searches -- */}
      <section className="hp-container" aria-label={t('homePage.popularSearches')}>
        <div className="hp-strip">
          {user ? <RecentlyViewedStrip kind="helpers" variant="chips" className="hp-strip-recent" /> : null}
          <div className="hp-popular">
            <span className="hp-popular-label">{t('homePage.popularSearches')}</span>
            {[
              { slug: 'plumbing', label: t('homePage.popularChips.plumbing') },
              { slug: 'cleaning', label: t('homePage.popularChips.houseCleaning') },
              { slug: 'moving', label: t('homePage.popularChips.movingHelp') },
              { slug: 'landscaping', label: t('homePage.popularChips.lawnCare') },
              { slug: null, label: t('homePage.popularChips.handyman') },
            ].map(chip => (
              <Link key={chip.label} to={chip.slug ? `/helpers?skill=${chip.slug}` : '/helpers'} className="hp-popular-chip">{chip.label}</Link>
            ))}
          </div>
        </div>
      </section>

      {/* -- Browse by skill -- */}
      <section className="hp-section">
        <div className="hp-container">
          <div className="hp-section-head">
            <h2 className="hp-section-title">{t('homePage.skills.sectionTitle')}</h2>
            <p className="hp-section-sub">{t('homePage.skills.sectionSubtitle')}</p>
          </div>

          {/* Preview: first 5 cards always visible */}
          <div className="hp-cat-grid">
            {SKILL_TILES.slice(0, 5).map(tile => (
              <Link key={tile.slug} to={`/helpers?skill=${tile.slug}`} className="hp-cat-card">
                <span className="hp-cat-icon">{tile.icon}</span>
                <div className="hp-cat-name">{tile.name}</div>
                <div className="hp-cat-desc">{tile.desc}</div>
              </Link>
            ))}
          </div>

          {/* Overflow: remaining 15 cards + fallback note, animated */}
          <div
            id="hp-skills-overflow"
            ref={skillsOverflowRef}
            className="hp-skills-overflow"
            style={{
              maxHeight: skillsExpanded
                ? (skillsOverflowRef.current?.scrollHeight ?? 9999) + 'px'
                : '0px',
              opacity: skillsExpanded ? 1 : 0,
            }}
            aria-hidden={!skillsExpanded}
          >
            <div className="hp-cat-grid" style={{ paddingTop: '1rem' }}>
              {SKILL_TILES.slice(5).map(tile => (
                <Link key={tile.slug} to={`/helpers?skill=${tile.slug}`} className="hp-cat-card">
                  <span className="hp-cat-icon">{tile.icon}</span>
                  <div className="hp-cat-name">{tile.name}</div>
                  <div className="hp-cat-desc">{tile.desc}</div>
                </Link>
              ))}
            </div>
            <p className="hp-cat-note">
              {t('homePage.skills.dontSeeSkill')}{' '}
              <Link to="/join" className="hp-text-link">{t('homePage.skills.postJobLink')}</Link>
              {' '}{t('homePage.skills.dontSeeEnd')}
            </p>
          </div>

          {/* Toggle button */}
          <div className="hp-skills-toggle-wrap">
            <button
              className="hp-skills-toggle"
              onClick={() => setSkillsExpanded(e => !e)}
              aria-expanded={skillsExpanded}
              aria-controls="hp-skills-overflow" data-track="ui.5679b5a524.9"
            >
              {skillsExpanded ? t('homePage.skills.showFewer') : t('homePage.skills.showMore', { count: SKILL_TILES.length - 5 })}
              <svg
                className={`hp-skills-chevron${skillsExpanded ? ' hp-skills-chevron--up' : ''}`}
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>
          </div>
        </div>
      </section>

      {/* -- Food and Direct lanes: quiet doors, hero keeps the primary -- */}
      <section className="hp-section">
        <div className="hp-container">
          <div className="hp-section-head">
            <h2 className="hp-section-title">{t('homePage.lanes.title')}</h2>
            <p className="hp-section-sub">{t('homePage.lanes.sub')}</p>
          </div>
          <div className="hp-lanes">
            <div className="hp-lane hp-lane--food">
              <span className="hp-lane-eyebrow">{t('homePage.lanes.foodEyebrow')}</span>
              <span className="hp-lane-headline">{t('homePage.lanes.foodHeadline')}</span>
              <span className="hp-lane-desc">{t('homePage.lanes.foodDesc')}</span>
              <span className="hp-lane-check">✓ {t('homePage.lanes.foodCheck1')}</span>
              <span className="hp-lane-check">✓ {t('homePage.lanes.foodCheck2')}</span>
              <span className="hp-lane-actions">
                <Link to="/restaurants" className="hp-lane-cta">{t('homePage.lanes.foodCta')} ›</Link>
                <span className="hp-lane-note">{t('homePage.lanes.foodNote')}</span>
              </span>
            </div>
            <div className="hp-lane hp-lane--direct">
              <span className="hp-lane-eyebrow">{t('homePage.lanes.directEyebrow')}</span>
              <span className="hp-lane-headline">{t('homePage.lanes.directHeadline')}</span>
              <span className="hp-lane-desc">{t('homePage.lanes.directDesc')}</span>
              <span className="hp-lane-check">✓ {t('homePage.lanes.directCheck1')}</span>
              <span className="hp-lane-check">✓ {t('homePage.lanes.directCheck2')}</span>
              <span className="hp-lane-actions">
                <Link to="/direct/services" className="hp-lane-cta">{t('homePage.lanes.directCta')} ›</Link>
              </span>
              <span className="hp-lane-price">{t('homePage.lanes.directPriceLine')}</span>
            </div>
          </div>
        </div>
      </section>

      {/* -- How it works -- */}
      <section className="hp-section hp-section-alt">
        <div className="hp-container">
          <div className="hp-section-head">
            <h2 className="hp-section-title">{t('homePage.how.title')}</h2>
            <p className="hp-section-sub">{t('homePage.how.sub')}</p>
          </div>
          <div className="hp-how">
            {[1, 2, 3].map(step => (
              <div key={step} className="hp-how-step">
                <div className="hp-how-top">
                  <span className="hp-how-num" aria-hidden="true">{step}</span>
                  <h3 className="hp-how-title">{t(`homePage.how.step${step}Title`)}</h3>
                </div>
                <p className="hp-how-desc">{t(`homePage.how.step${step}Desc`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* -- Helper CTA -- */}
      <section className="hp-section hp-cta-section">
        <div className="hp-container">
          <div className="hp-cta-inner">
            <div className="hp-cta-text">
              <h2 className="hp-cta-title">{t('homePage.cta.title')}<br /><em>{t('homePage.cta.titleEm')}</em></h2>
              <p className="hp-cta-desc">
                {t('homePage.cta.desc')}
              </p>
            </div>
            <div className="hp-cta-actions">
              {user?.role === 'helper' ? (
                <Link to="/dashboard" className="hp-btn hp-btn-primary hp-btn-lg">
                  {t('homePage.cta.goToDashboard')}
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
                </Link>
              ) : (
                <>
                  <Link to={user ? '/dashboard' : '/join?mode=helper'} className="hp-btn hp-btn-primary hp-btn-lg">
                    {user ? t('homePage.cta.viewDashboard') : t('homePage.cta.listSkills')}
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
                  </Link>
                  {!user && (
                    <Link to="/post-job" className="hp-cta-quiet">{t('homePage.cta.postJobInstead')}</Link>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </section>

    </div>
    </PageShell>
  );
}
