import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import JsonLd, { buildItemList } from '../components/JsonLd';
import CountrySelect from '../components/CountrySelect';
import JoinTeamButton from '../components/JoinTeamButton';
import { useAuth } from '../context/AuthContext';
import { useCookieConsentContext } from '../context/CookieConsentContext';
import { hasGlobalPrivacyControl } from '../utils/consentScripts';
import { createCareerAlert, listPublicCareerOpenings, trackCareerImpressions } from '../api/careers';
import { suggestLocation } from '../api/geo';
import { LoadError, useCareerErrors } from '../components/careers/ui';
import OpeningCard from '../components/careers/OpeningCard';
import HiringNear from '../components/careers/HiringNear';
import JobsForYouStrip from '../components/careers/JobsForYouStrip';
import QuickApplyDialog from '../components/careers/QuickApplyDialog';
import SearchSkeleton from '../components/careers/SearchSkeleton';
import WorkProfileBanner from '../components/careers/WorkProfileBanner';
import { DEPARTMENTS, PATH_STAGES, PAY_PERIODS, WORKPLACE_TYPES } from '../features/careers/careersModel';
import {
  alertCriteriaFrom, citySuggestionPostalCode, EXPERIENCE_LEVELS, INDUSTRIES, pageList, POSTED_WITHIN_DAYS, SEARCH_SORTS, searchParamsFrom,
} from '../features/careers/marketplaceModel';
import '../styles/CareerSystem.css';

const FLAGS = ['same_day', 'urgent', 'sponsorship', 'guest_apply'];

export default function CareersPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { preferences } = useCookieConsentContext();
  const { businessId } = useParams();
  const errorText = useCareerErrors();
  const blank = {
    q: '', city: '', country: '', workplace: '', employer: '', path: '', department: '', near: '', radius_km: 25,
    industry: '', experience: '', posted_within: '', pay_min: '', pay_period: 'hourly',
    same_day: false, urgent: false, sponsorship: false, guest_apply: false,
    sort: 'newest', page_size: 20,
  };
  // Slice C (D-1714): deep links (e.g. the Salaries "View N open roles"
  // link) hydrate the search from the URL so the landing page shows the
  // matching roles instead of an unfiltered list. Employer-scoped views
  // ignore the query string. Only q/country/city are read; a hydrated city
  // still resolves through the D-1691 geo-suggest path on mount.
  const urlFilters = () => {
    if (businessId) return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      const next = {};
      if (sp.get('q')) next.q = sp.get('q').slice(0, 120);
      if (sp.get('country')) next.country = sp.get('country').slice(0, 2).toUpperCase();
      if (sp.get('city')) next.city = sp.get('city').slice(0, 120);
      return Object.keys(next).length ? next : null;
    } catch { return null; }
  };
  const initialFilters = () => ({ ...blank, ...(urlFilters() || {}) });
  const [filters, setFilters] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [rows, setRows] = useState([]);
  const [promoted, setPromoted] = useState([]);
  const [employers, setEmployers] = useState([]);
  const [paging, setPaging] = useState({ total: 0, pages: 1 });
  const [nearFound, setNearFound] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Slice A (D-1691): the postal code the last city search resolved to,
  // and whether the typed city could not be matched to a location.
  const [resolvedNear, setResolvedNear] = useState('');
  const [cityUnresolved, setCityUnresolved] = useState(false);
  const [quick, setQuick] = useState(null);
  const [sent, setSent] = useState(() => new Set());
  const searchRoot = useRef(null);
  const analyticsConsent = preferences?.analytics === true;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listPublicCareerOpenings({
        ...searchParamsFrom(applied),
        page,
        employer: businessId ? 'business' : applied.employer || undefined,
        business_id: businessId || undefined,
      });
      setRows(data.openings || []);
      setPromoted(data.promoted || []);
      // The server sends the employer strip with the first page only; keep
      // it while the worker pages through the rest of the same search.
      if (page === 1) setEmployers(data.employers || []);
      setPaging({ total: data.total ?? (data.openings || []).length, pages: data.pages || 1 });
      setNearFound(data.near?.found !== false);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [applied, businessId, page]);

  useEffect(() => { load(); }, [load]);

  // Slice C (D-1714): a hydrated city resolves through the same D-1691
  // geo-suggest path as a typed city, so a deep link narrows by location
  // instead of searching un-narrowed. Runs once on mount.
  const hydratedCity = useRef(false);
  useEffect(() => {
    if (hydratedCity.current) return;
    hydratedCity.current = true;
    const initial = urlFilters();
    if (initial?.city) submitSearch(null, { ...blank, ...initial });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!analyticsConsent || hasGlobalPrivacyControl() || typeof IntersectionObserver !== 'function'
        || (!rows.length && !promoted.length)) return;

    const cards = searchRoot.current.querySelectorAll('[data-career-opening-id]');
    const seen = new Set();
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== 'visible') return;
      const batch = [];
      for (const entry of entries) {
        if (entry.intersectionRatio < 0.5) continue;
        observer.unobserve(entry.target);
        const id = entry.target.dataset.careerOpeningId;
        if (seen.has(id)) continue;
        seen.add(id);
        batch.push(id);
      }
      if (batch.length) trackCareerImpressions(batch);
    }, { threshold: 0.5 });

    const syncVisibility = () => {
      observer.disconnect();
      observer.takeRecords();
      if (document.visibilityState !== 'visible') return;
      for (const card of cards) {
        if (!seen.has(card.dataset.careerOpeningId)) observer.observe(card);
      }
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      observer.disconnect();
      observer.takeRecords();
    };
  }, [analyticsConsent, rows, promoted]);

  const set = (key) => (value) => setFilters((prev) => ({ ...prev, [key]: value }));
  const search = (next = filters) => { setApplied(next); setPage(1); };
  const goTo = (n) => { setPage(n); window.scrollTo?.({ top: 0, behavior: 'smooth' }); };
  const criteria = alertCriteriaFrom(applied);
  const saveAlert = async () => {
    try {
      await createCareerAlert({ name: applied.q.trim() || t('careers.mk.alerts.defaultName'), criteria, frequency: 'daily', channels: ['in_app', 'email'] });
      toast.success(t('careers.mk.alerts.created'));
    } catch (err) { toast.error(errorText(err)); }
  };

  // Slice A (D-1691): the openings API has no city filter, so a typed city
  // resolves through the existing /geo/suggest endpoint to a postal code
  // and reuses the existing `near` + radius search. A manually typed postal
  // code always wins over the city; a city that resolves to no postal code
  // searches un-narrowed and shows a hint instead of guessing a location.
  const submitSearch = async (event, overrides = {}) => {
    if (event) event.preventDefault();
    const next = { ...filters, ...overrides };
    const city = String(next.city || '').trim();
    const near = String(next.near || '').trim();
    if (city && (!near || near === resolvedNear)) {
      try {
        const zip = citySuggestionPostalCode(await suggestLocation(city));
        if (zip) {
          next.near = zip;
          setResolvedNear(zip);
          setCityUnresolved(false);
        } else {
          setCityUnresolved(true);
        }
      } catch {
        setCityUnresolved(true);
      }
    } else if (!city) {
      setResolvedNear('');
      setCityUnresolved(false);
    } else {
      setCityUnresolved(false);
    }
    setFilters(next);
    search(next);
  };

  // Editing the city invalidates the postal code it previously resolved to,
  // so a stale zip never narrows a search for a different city.
  const setCity = (value) => {
    setFilters((prev) => ({ ...prev, city: value, near: prev.near === resolvedNear ? '' : prev.near }));
    if (resolvedNear) setResolvedNear('');
    if (String(value || '').trim() === '') setCityUnresolved(false);
  };

  // Slice A (D-1695): clearing the filters IS browsing all roles, the
  // unfiltered result set, so Clear filters and Browse all roles share
  // this reset; both are kept because the guide names both actions.
  const resetFilters = () => {
    setFilters(blank);
    setResolvedNear('');
    setCityUnresolved(false);
    search(blank);
  };

  // Slice A (D-1696): a department chip applies immediately; clicking the
  // active chip clears the department again.
  const pickDepartment = (d) => submitSearch(null, { department: filters.department === d ? '' : d });

  // Quick apply: signed-out visitors sign in first; roles that need more than
  // the two answers open the full application instead.
  const startQuick = (opening) => {
    if (!user) { navigate(`/login?next=${encodeURIComponent('/careers')}`); return; }
    setQuick(opening);
  };
  const onApplied = (opening) => {
    setSent((prev) => new Set(prev).add(opening.id));
    setQuick(null);
    toast.success(t('careers.apply.submitted'));
  };
  const onNeedsFull = (opening) => {
    setQuick(null);
    toast(t('careers.hub.needsFull'));
    navigate(`/careers/${opening.id}`);
  };

  const first = page === 1 && !businessId;
  const resultsText = applied.near
    ? t('careers.hub.resultsNear', { count: paging.total, postal: applied.near })
    : t('careers.mk.search.results', { count: paging.total });

  return (
    <PageShell>
      <PageMeta title={t('careers.metaTitle')} description={t('careers.metaDesc')} />
      {/* SEO: ItemList of the openings actually rendered, deduplicated
          across the promoted and main lists. No salary or dates are
          claimed here; the opening page carries the JobPosting. */}
      <JsonLd data={buildItemList(
        [...promoted, ...rows]
          .filter((row, index, all) => row && row.id && all.findIndex((other) => other.id === row.id) === index)
          .map((row) => ({ name: row.title, url: `https://oxsteed.com/careers/${row.id}` })),
      )} />
      <div className="ox-careers" ref={searchRoot}>
        <p className="ox-careers-kicker">{t('careers.kicker')}</p>
        <h1>{businessId ? t('careers.businessTitle') : t('careers.title')}</h1>
        <p className="ox-careers-lead">{t('careers.subtitle')}</p>

        <form
          className="ox-search"
          role="search"
          onSubmit={(e) => { submitSearch(e); }} data-track="ui.22e920e77f.1"
        >
          <input aria-label={t('careers.searchPlaceholder')} value={filters.q} onChange={(e) => set('q')(e.target.value)} placeholder={t('careers.searchPlaceholder')} />
          <input aria-label={t('careers.filters.city')} value={filters.city} onChange={(e) => setCity(e.target.value)} placeholder={t('careers.filters.city')} />
          <input aria-label={t('careers.filters.near')} value={filters.near} onChange={(e) => set('near')(e.target.value)} placeholder={t('careers.filters.near')} />
          <select aria-label={t('careers.filters.radius')} value={filters.radius_km} onChange={(e) => set('radius_km')(Number(e.target.value))}>
            {[5, 10, 25, 50, 100].map((r) => <option key={r} value={r}>{t('careers.filters.withinKm', { km: r })}</option>)}
          </select>
          <select aria-label={t('careers.fields.workplace')} value={filters.workplace} onChange={(e) => set('workplace')(e.target.value)}>
            <option value="">{t('careers.filters.allWorkplaces')}</option>
            {WORKPLACE_TYPES.map((w) => <option key={w} value={w}>{t(`careers.workplace.${w}`)}</option>)}
          </select>
          <select aria-label={t('careers.fields.pathStage')} value={filters.path} onChange={(e) => set('path')(e.target.value)}>
            <option value="">{t('careers.filters.allTypes')}</option>
            {PATH_STAGES.map((p) => <option key={p} value={p}>{t(`careers.path.${p}`)}</option>)}
          </select>
          <select aria-label={t('careers.fields.department')} value={filters.department} onChange={(e) => set('department')(e.target.value)}>
            <option value="">{t('careers.filters.allDepartments')}</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{t(`careers.department.${d}`)}</option>)}
          </select>
          <button type="button" className="ox-careers-btn" aria-expanded={more} onClick={() => setMore((v) => !v)} data-track="ui.22e920e77f.2">{more ? t('careers.mk.search.fewer') : t('careers.mk.search.more')}</button>
          <button type="submit" className="ox-careers-btn primary" data-track="ui.22e920e77f.3">{t('careers.filters.search')}</button>
          {more ? (
            <div className="ox-careers-form-grid">
              <CountrySelect value={filters.country} onChange={set('country')} />
              {!businessId ? (
                <select aria-label={t('careers.filters.employer')} value={filters.employer} onChange={(e) => set('employer')(e.target.value)}>
                  <option value="">{t('careers.filters.allEmployers')}</option>
                  <option value="platform">{t('careers.filters.oxsteed')}</option>
                  <option value="business">{t('careers.filters.businesses')}</option>
                </select>
              ) : null}
              <select aria-label={t('careers.mk.search.sort')} value={filters.sort} onChange={(e) => { const next = { ...filters, sort: e.target.value }; setFilters(next); search(next); }}>
                {SEARCH_SORTS.map((s) => <option key={s} value={s}>{t(`careers.mk.search.sorts.${s}`)}</option>)}
              </select>
              <select aria-label={t('careers.mk.search.industry')} value={filters.industry} onChange={(e) => set('industry')(e.target.value)}>
                <option value="">{t('careers.mk.search.allIndustries')}</option>
                {INDUSTRIES.map((x) => <option key={x} value={x}>{t(`careers.mk.industry.${x}`)}</option>)}
              </select>
              <select aria-label={t('careers.mk.search.experience')} value={filters.experience} onChange={(e) => set('experience')(e.target.value)}>
                <option value="">{t('careers.mk.search.anyExperience')}</option>
                {EXPERIENCE_LEVELS.map((x) => <option key={x} value={x}>{t(`careers.mk.experience.${x}`)}</option>)}
              </select>
              <select aria-label={t('careers.mk.search.posted')} value={filters.posted_within} onChange={(e) => set('posted_within')(e.target.value)}>
                <option value="">{t('careers.mk.search.anyTime')}</option>
                {POSTED_WITHIN_DAYS.map((d) => <option key={d} value={d}>{t('careers.mk.search.postedWithin', { count: d })}</option>)}
              </select>
              <select aria-label={t('careers.mk.search.perPage')} value={filters.page_size} onChange={(e) => set('page_size')(Number(e.target.value))}>
                {[10, 20, 50].map((n) => <option key={n} value={n}>{t('careers.mk.search.perPageN', { count: n })}</option>)}
              </select>
              <label className="ox-field">
                <span>{t('careers.mk.search.payMin')}</span>
                <input type="number" min="0" step="0.5" inputMode="decimal" value={filters.pay_min} onChange={(e) => set('pay_min')(e.target.value)} />
              </label>
              <label className="ox-field">
                <span>{t('careers.mk.search.payPeriod')}</span>
                <select value={filters.pay_period} onChange={(e) => set('pay_period')(e.target.value)}>
                  {PAY_PERIODS.map((p) => <option key={p} value={p}>{t(`careers.period.${p}`)}</option>)}
                </select>
              </label>
            </div>
          ) : null}
          <div className="ox-filter-flags">
            {FLAGS.map((k) => (
              <label key={k} className={`ox-flag${filters[k] ? ' on' : ''}`}>
                <input type="checkbox" checked={filters[k]} onChange={(e) => set(k)(e.target.checked)} data-track="ui.22e920e77f.4" />
                <span>{t(`careers.mk.search.flags.${k}`)}</span>
              </label>
            ))}
            <button type="button" className="ox-careers-btn" onClick={resetFilters} data-track="ui.22e920e77f.5">{t('careers.mk.search.clear')}</button>
          </div>
        </form>
        {cityUnresolved ? <p className="ox-careers-error">{t('careers.filters.cityNotFound')}</p> : null}
        {!nearFound ? <p className="ox-careers-error">{t('careers.filters.postalNotFound')}</p> : null}
        <nav className="ox-careers-tabs" aria-label={t('careers.kicker')}>
          {user ? <Link className="ox-careers-tab" to="/careers/me">{t('careers.myCareers')}</Link> : null}
          <Link className="ox-careers-tab" to="/careers/employers">{t('careers.mk.nav.employers')}</Link>
          <Link className="ox-careers-tab" to="/careers/salaries">{t('careers.mk.nav.salaries')}</Link>
          <Link className="ox-careers-tab" to="/careers/interview-tips">{t('careers.mk.nav.tips')}</Link>
        </nav>
        {!businessId ? (
          <>
            <div className="ox-careers-chips" role="group" aria-label={t('careers.fields.department')}>
              {DEPARTMENTS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ox-careers-chip-btn${applied.department === d ? ' active' : ''}`}
                  aria-pressed={applied.department === d}
                  onClick={() => pickDepartment(d)} data-track="ui.22e920e77f.10"
                >
                  {t(`careers.department.${d}`)}
                </button>
              ))}
            </div>
            <div className="ox-careers-values">
              {['pay', 'history', 'local'].map((k) => (
                <article key={k} className="ox-careers-card ox-careers-value">
                  <h3>{t(`careers.landing.values.${k}.title`)}</h3>
                  <p>{t(`careers.landing.values.${k}.body`)}</p>
                </article>
              ))}
            </div>
          </>
        ) : null}
        <div className="ox-careers-row ox-results-bar">
          <p className="ox-careers-subtle" aria-live="polite">{loading ? '' : resultsText}</p>
          <div className="ox-results-tools">
            <select aria-label={t('careers.mk.search.sort')} value={filters.sort} onChange={(e) => { const next = { ...filters, sort: e.target.value }; setFilters(next); search(next); }}>
              {SEARCH_SORTS.map((s) => <option key={s} value={s}>{t(`careers.mk.search.sorts.${s}`)}</option>)}
            </select>
            {Object.keys(criteria).length ? (
              user
                ? <button type="button" className="ox-careers-btn" onClick={saveAlert} data-track="ui.22e920e77f.6">{t('careers.mk.alerts.saveSearch')}</button>
                : <Link className="ox-careers-btn" to={`/login?next=${encodeURIComponent('/careers')}`}>{t('careers.mk.alerts.saveSearch')}</Link>
            ) : null}
          </div>
        </div>
        <LoadError error={error} onRetry={load} />

        {first ? <WorkProfileBanner user={user} /> : null}
        {first && !loading ? <HiringNear employers={employers} postal={applied.near} /> : null}
        {first ? <JobsForYouStrip user={user} applied={sent} onQuickApply={startQuick} /> : null}

        {promoted.length ? (
          <section className="ox-careers-section ox-hub-section" aria-label={t('careers.promoted')}>
            <div className="ox-section-head">
              <h2>{t('careers.promoted')}</h2>
              <p className="ox-careers-subtle">{t('careers.hub.promotedSub')}</p>
            </div>
            <div className="ox-careers-grid ox-careers-grid-2">
              {promoted.map((row) => <OpeningCard key={`p${row.id}`} opening={row} promoted applied={sent.has(row.id)} onQuickApply={startQuick} />)}
            </div>
          </section>
        ) : null}
        <section className="ox-careers-section ox-hub-section" aria-label={t('careers.hub.allRoles')}>
          <div className="ox-section-head">
            <h2>{t('careers.hub.allRoles')}</h2>
            <p className="ox-careers-subtle">{t('careers.hub.allRolesSub', { sort: t(`careers.mk.search.sorts.${applied.sort}`) })}</p>
          </div>
          {loading && !rows.length ? <SearchSkeleton /> : !rows.length ? (
            <div className="ox-careers-empty-state">
              <p className="ox-careers-empty">{t('careers.noOpenings')}</p>
              <div className="ox-careers-actions">
                <button type="button" className="ox-careers-btn" onClick={resetFilters} data-track="ui.22e920e77f.11">{t('careers.mk.search.clear')}</button>
                <button type="button" className="ox-careers-btn primary" onClick={resetFilters} data-track="ui.22e920e77f.12">{t('careers.mk.search.browseAll')}</button>
                <JoinTeamButton />
              </div>
            </div>
          ) : (
            <div className="ox-careers-grid ox-careers-grid-2">
              {rows.map((row) => <OpeningCard key={row.id} opening={row} promoted={Boolean(row.is_promoted)} applied={sent.has(row.id)} onQuickApply={startQuick} />)}
            </div>
          )}
        </section>

        {paging.pages > 1 ? (
          <nav className="ox-careers-actions ox-careers-pager" aria-label={t('careers.mk.search.pages')}>
            <button type="button" className="ox-careers-btn" disabled={page <= 1 || loading} onClick={() => goTo(page - 1)} data-track="ui.22e920e77f.7">{t('careers.mk.search.prev')}</button>
            {pageList(page, paging.pages).map((n, i) => (n === '…'
              ? <span key={`gap${i}`} aria-hidden="true">…</span>
              : <button key={n} type="button" className={`ox-careers-btn${n === page ? ' primary' : ''}`} aria-current={n === page ? 'page' : undefined} disabled={loading} onClick={() => goTo(n)} data-track="ui.22e920e77f.8">{n}</button>))}
            <button type="button" className="ox-careers-btn" disabled={page >= paging.pages || loading} onClick={() => goTo(page + 1)} data-track="ui.22e920e77f.9">{t('careers.mk.search.next')}</button>
          </nav>
        ) : null}

        <p className="ox-careers-subtle ox-legal-note">{t('careers.hub.legal')}</p>
      </div>
      {quick ? <QuickApplyDialog opening={quick} onClose={() => setQuick(null)} onApplied={onApplied} onNeedsFull={onNeedsFull} /> : null}
    </PageShell>
  );
}
