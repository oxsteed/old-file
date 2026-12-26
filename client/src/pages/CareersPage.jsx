import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowRight, Briefcase, Building2, ChevronDown, Coins, MapPin, Search, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage, { CompanyImage } from '../components/company/CompanyPage';
import { filterVisiblePageLinks, isAdminRole } from '../utils/pageVisibilityMatch';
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
import { useDepartmentCounts } from '../components/careers/useDepartmentCounts';
import SectionLoadError from '../components/SectionLoadError';
import { PATH_STAGES, PAY_PERIODS, WORKPLACE_TYPES } from '../features/careers/careersModel';
import {
  alertCriteriaFrom, citySuggestionPostalCode, EXPERIENCE_LEVELS, INDUSTRIES, pageList, POSTED_WITHIN_DAYS, SEARCH_SORTS, searchParamsFrom,
} from '../features/careers/marketplaceModel';
import '../styles/CareerSystem.css';
import '../styles/CompanyCareers.css';

const careersWork = '/company-media/careers-work-v1.webp';

const FLAGS = ['same_day', 'urgent', 'sponsorship', 'guest_apply'];
// The picture's seven department chips, mapped onto the DEPARTMENTS enum (D-1742).
const DISPLAY_DEPARTMENTS = ['restaurant', 'logistics', 'operations', 'engineering', 'support', 'product', 'sales'];
const SALARY_MAX = 60;
const SALARY_STEP = 5;

// Keep the established business-scoped Careers screen as it is. Only the
// public Company route gets editorial chrome and collapsible filter sections.
function CompanySearchControl({ company, icon: Icon, query = false, children }) {
  if (!company) return children;
  return <div className={`company-career-control${query ? ' company-career-control--query' : ''}`}><Icon size={19} aria-hidden="true" />{children}</div>;
}

function CompanyFilterGroup({ company, title, selected, children }) {
  if (!company) return children;
  return (
    <details className="company-career-filter-group" open={selected || undefined}>
      <summary>{title}<ChevronDown size={18} aria-hidden="true" /></summary>
      {children}
    </details>
  );
}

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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rows, setRows] = useState([]);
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
  // D-1746: faceted department counts for the applied filter set.
  const { counts, error: countsError, retry: retryCounts } = useDepartmentCounts(applied, businessId);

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
        || !rows.length) return;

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
  }, [analyticsConsent, rows]);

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

  // D-1747: the salary slider is a minimum hourly pay; the left end is any pay.
  const setPayMin = (v) => setFilters((prev) => ({ ...prev, pay_min: v === 0 ? '' : String(v), pay_period: 'hourly' }));

  // D-1743: the sidebar head counts the applied sidebar filters, not the draft.
  const activeCount = useMemo(() => {
    let n = 0;
    if (applied.department) n += 1;
    if (applied.workplace) n += 1;
    if (applied.pay_min !== '' && applied.pay_min != null) n += 1;
    if (applied.country) n += 1;
    if (applied.employer) n += 1;
    if (applied.industry) n += 1;
    if (applied.experience) n += 1;
    if (applied.posted_within) n += 1;
    if (applied.pay_period && applied.pay_period !== 'hourly') n += 1;
    for (const k of FLAGS) if (applied[k]) n += 1;
    return n;
  }, [applied]);

  // D-1748: the two sorts share one state; the second is a pay shortcut.
  const setSort = (sort) => { const next = { ...filters, sort }; setFilters(next); search(next); };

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

  const company = !businessId;
  const Surface = company ? CompanyPage : Fragment;
  const canBrowseCompanies = filterVisiblePageLinks(
    [{ to: '/careers/employers' }], { isAdmin: isAdminRole(user?.role) },
  ).length > 0;
  const first = page === 1 && !businessId;
  const resultsText = applied.near
    ? t('careers.hub.resultsNear', { count: paging.total, postal: applied.near })
    : t('careers.mk.search.results', { count: paging.total });
  // D-1740: the Recommended strips move below the role list; the section
  // renders only when at least one strip has something to show.
  const showRecommended = first && !loading && (employers.length > 0 || Boolean(user));

  return (
    <PageShell>
      <PageMeta title={t('careers.metaTitle')} description={t('careers.metaDesc')} />
      {/* SEO: ItemList of the openings actually rendered. No salary or dates
          are claimed here; the opening page carries the JobPosting. */}
      <JsonLd data={buildItemList(
        rows
          .filter((row, index, all) => row && row.id && all.findIndex((other) => other.id === row.id) === index)
          .map((row) => ({ name: row.title, url: `https://oxsteed.com/careers/${row.id}` })),
      )} />
      <Surface {...(company ? { className: 'careers-company' } : {})}>
      <div className="ox-careers ox-careers-v3" ref={searchRoot}>
        {company ? (
          <header className="company-hero company-careers-hero">
            <div className="company-hero__copy">
              <h1 className="company-heading">{t('careers.title')}</h1>
              <p className="company-lead">{t('careers.subtitle')}</p>
              {canBrowseCompanies && <div className="company-actions">
                <Link className="company-button company-button--primary" to="/careers/employers">
                  {t('careers.mk.employers.title')} <ArrowRight size={18} aria-hidden="true" className="company-icon-rtl" />
                </Link>
              </div>}
            </div>
            <CompanyImage src={careersWork} width={665} height={254} loading="eager" />
          </header>
        ) : (
          <header className="ox-careers-hero">
            <h1>{t('careers.businessTitle')}</h1>
            <p className="ox-careers-lead">{t('careers.subtitle')}</p>
          </header>
        )}

        <form
          className="ox-search ox-search-card"
          role="search"
          onSubmit={(e) => { submitSearch(e); }} data-track="ui.22e920e77f.1"
        >
          <div className="ox-search-fields">
            <CompanySearchControl company={company} icon={Search} query>
              <input aria-label={t('careers.hub.roleLabel')} value={filters.q} onChange={(e) => set('q')(e.target.value)} placeholder={t('careers.searchPlaceholder')} />
            </CompanySearchControl>
            <CompanySearchControl company={company} icon={Building2}>
              <select aria-label={t('careers.fields.workplace')} value={filters.workplace} onChange={(e) => set('workplace')(e.target.value)}>
              <option value="">{t('careers.filters.allWorkplaces')}</option>
              {WORKPLACE_TYPES.map((w) => <option key={w} value={w}>{t(`careers.workplace.${w}`)}</option>)}
              </select>
            </CompanySearchControl>
            <CompanySearchControl company={company} icon={Briefcase}>
              <select aria-label={t('careers.fields.pathStage')} value={filters.path} onChange={(e) => set('path')(e.target.value)}>
              <option value="">{t('careers.filters.allTypes')}</option>
              {PATH_STAGES.map((p) => <option key={p} value={p}>{t(`careers.path.${p}`)}</option>)}
              </select>
            </CompanySearchControl>
            <div className="ox-search-loc">
              <CompanySearchControl company={company} icon={MapPin}>
                <input aria-label={t('careers.filters.city')} value={filters.city} onChange={(e) => setCity(e.target.value)} placeholder={t('careers.filters.city')} />
              </CompanySearchControl>
              <select aria-label={t('careers.filters.radius')} value={filters.radius_km} onChange={(e) => set('radius_km')(Number(e.target.value))}>
                {[5, 10, 25, 50, 100].map((r) => <option key={r} value={r}>{t('careers.filters.withinKm', { km: r })}</option>)}
              </select>
            </div>
          </div>
          <button type="submit" className="ox-careers-btn primary" data-track="ui.22e920e77f.3">{t('careers.filters.search')}</button>
        </form>
        {cityUnresolved ? <p className="ox-careers-error">{t('careers.filters.cityNotFound')}</p> : null}
        {!nearFound ? <p className="ox-careers-error">{t('careers.filters.postalNotFound')}</p> : null}

        {!businessId ? (
          <>
            <div className="ox-careers-chips" role="group" aria-label={t('careers.fields.department')}>
              <strong className="company-career-chip-label">{t('careers.fields.department')}:</strong>
              {DISPLAY_DEPARTMENTS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ox-careers-chip-btn${applied.department === d ? ' active' : ''}`}
                  aria-pressed={applied.department === d}
                  onClick={() => pickDepartment(d)} data-track="ui.22e920e77f.10"
                >
                  {t(`careers.landing.departmentLabels.${d}`)}
                </button>
              ))}
            </div>
            <div className="ox-careers-values">
              {['pay', 'history', 'local'].map((k) => (
                <article key={k} className="ox-careers-card ox-careers-value">
                  <span className="ox-value-icon" aria-hidden="true">
                    {k === 'pay' ? <Coins /> : k === 'history' ? <ShieldCheck /> : <MapPin />}
                  </span>
                  <div>
                    <h3>{t(`careers.landing.values.${k}.title`)}</h3>
                    <p>{t(`careers.landing.values.${k}.body`)}</p>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}

        <div className="ox-careers-main">
          <aside className={`ox-careers-sidebar${filtersOpen ? ' open' : ''}`} aria-label={t('careers.landing.sidebar.title')}>
            <div className="ox-side-head">
              <h2>{t('careers.landing.sidebar.title')}</h2>
              {activeCount ? <span className="ox-side-active">{t('careers.landing.sidebar.active', { count: activeCount })}</span> : null}
              <button type="button" className="ox-side-close" aria-label={t('careers.hub.cancel')} onClick={() => setFiltersOpen(false)} data-track="ui.22e920e77f.13">×</button>
            </div>

            <CompanyFilterGroup company={company} title={t('careers.fields.department')} selected={Boolean(applied.department) || Boolean(countsError)}>
            <fieldset className="ox-side-group">
              <legend>{t('careers.fields.department')}</legend>
              {countsError ? <SectionLoadError compact onRetry={retryCounts} /> : null}
              {DISPLAY_DEPARTMENTS.map((d) => (
                <label key={d} className="ox-side-check">
                  <input type="checkbox" checked={filters.department === d} onChange={() => set('department')(filters.department === d ? '' : d)} data-track="ui.22e920e77f.14" />
                  <span>{t(`careers.landing.departmentLabels.${d}`)}</span>
                  <span className="ox-side-count">{countsError && counts[d] == null ? '—' : (counts[d] ?? 0)}</span>
                </label>
              ))}
            </fieldset>
            </CompanyFilterGroup>

            <CompanyFilterGroup company={company} title={t('careers.fields.workplace')} selected={Boolean(applied.workplace)}>
            <fieldset className="ox-side-group">
              <legend>{t('careers.fields.workplace')}</legend>
              <label className="ox-side-check">
                <input type="radio" name="ox-careers-workplace" checked={!filters.workplace} onChange={() => set('workplace')('')} data-track="ui.22e920e77f.15" />
                <span>{t('careers.filters.allWorkplaces')}</span>
              </label>
              {WORKPLACE_TYPES.map((w) => (
                <label key={w} className="ox-side-check">
                  <input type="radio" name="ox-careers-workplace" checked={filters.workplace === w} onChange={() => set('workplace')(w)} data-track="ui.22e920e77f.16" />
                  <span>{t(`careers.workplace.${w}`)}</span>
                </label>
              ))}
            </fieldset>
            </CompanyFilterGroup>

            <CompanyFilterGroup company={company} title={t('careers.landing.sidebar.salaryRange')} selected={Boolean(applied.pay_min)}>
            <div className="ox-side-group">
              <label className="ox-side-label" htmlFor="ox-careers-salary">{t('careers.landing.sidebar.salaryRange')}</label>
              <input
                id="ox-careers-salary"
                className="ox-side-slider"
                type="range"
                min="0"
                max={SALARY_MAX}
                step={SALARY_STEP}
                value={Number(filters.pay_min) || 0}
                onChange={(e) => setPayMin(Number(e.target.value))}
              />
              <p className="ox-careers-subtle">{filters.pay_min ? t('careers.landing.sidebar.salaryMin', { min: filters.pay_min }) : t('careers.landing.sidebar.salaryAny')}</p>
            </div>
            </CompanyFilterGroup>

            <div className="ox-side-actions">
              <button type="button" className="ox-careers-btn" onClick={() => { resetFilters(); setFiltersOpen(false); }} data-track="ui.22e920e77f.17">{t('careers.landing.sidebar.clearAll')}</button>
              <button type="button" className="ox-careers-btn primary" onClick={() => { submitSearch(null); setFiltersOpen(false); }} data-track="ui.22e920e77f.18">{t('careers.landing.sidebar.applyFilters')}</button>
            </div>

            <button type="button" className="ox-careers-btn ox-side-more" aria-expanded={more} onClick={() => setMore((v) => !v)} data-track="ui.22e920e77f.2">{more ? t('careers.mk.search.fewer') : t('careers.mk.search.more')}</button>
            {more ? (
              <div className="ox-side-more-grid">
                <CountrySelect value={filters.country} onChange={set('country')} />
                {!businessId ? (
                  <select aria-label={t('careers.filters.employer')} value={filters.employer} onChange={(e) => set('employer')(e.target.value)}>
                    <option value="">{t('careers.filters.allEmployers')}</option>
                    <option value="platform">{t('careers.filters.oxsteed')}</option>
                    <option value="business">{t('careers.filters.businesses')}</option>
                  </select>
                ) : null}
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
                <input aria-label={t('careers.filters.near')} value={filters.near} onChange={(e) => set('near')(e.target.value)} placeholder={t('careers.filters.near')} />
                <div className="ox-filter-flags">
                  {FLAGS.map((k) => (
                    <label key={k} className={`ox-flag${filters[k] ? ' on' : ''}`}>
                      <input type="checkbox" checked={filters[k]} onChange={(e) => set(k)(e.target.checked)} data-track="ui.22e920e77f.4" />
                      <span>{t(`careers.mk.search.flags.${k}`)}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </aside>

          <div className="ox-careers-results">
            <div className="ox-careers-row ox-results-bar">
              {company ? <div className="company-career-result-heading">
                <h2>{t('careers.hub.allRoles')}</h2>
                <p className="ox-careers-subtle" aria-live="polite">{loading ? '' : resultsText}</p>
              </div> : <p className="ox-careers-subtle" aria-live="polite">{loading ? '' : resultsText}</p>}
              <div className="ox-results-tools">
                <button type="button" className="ox-careers-btn ox-filters-btn" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} data-track="ui.22e920e77f.19">
                  {t('careers.landing.sidebar.title')}{activeCount ? ` (${activeCount})` : ''}
                </button>
                <select aria-label={t('careers.mk.search.sort')} value={filters.sort} onChange={(e) => setSort(e.target.value)}>
                  {SEARCH_SORTS.map((s) => <option key={s} value={s}>{t(`careers.mk.search.sorts.${s}`)}</option>)}
                </select>
                <select aria-label={t('careers.mk.search.paySort')} value={['pay_high', 'pay_low'].includes(filters.sort) ? filters.sort : 'pay_high'} onChange={(e) => setSort(e.target.value)}>
                  <option value="pay_high">{t('careers.mk.search.sorts.pay_high')}</option>
                  <option value="pay_low">{t('careers.mk.search.sorts.pay_low')}</option>
                </select>
                {Object.keys(criteria).length ? (
                  user
                    ? <button type="button" className="ox-careers-btn" onClick={saveAlert} data-track="ui.22e920e77f.6">{t('careers.mk.alerts.saveSearch')}</button>
                    : <Link className="ox-careers-btn" to={`/login?next=${encodeURIComponent('/careers')}`}>{t('careers.mk.alerts.saveSearch')}</Link>
                ) : null}
              </div>
            </div>
            <LoadError error={error} onRetry={load} />

            <section className="ox-careers-section ox-hub-section" aria-label={t('careers.hub.allRoles')}>
              {loading && !rows.length ? <SearchSkeleton /> : company && error && !rows.length ? null : !rows.length ? (
                <div className={`ox-careers-empty-state${company ? ' company-empty company-careers-empty' : ''}`}>
                  {company && <Search className="company-accent-icon company-empty-icon" size={48} strokeWidth={1.6} aria-hidden="true" />}
                  {company ? (
                    <>
                      <h3 className="company-section-title">{t('careers.noOpenings')}</h3>
                      <p className="company-copy">{t('careers.hub.emptyHint')}</p>
                    </>
                  ) : <p className="ox-careers-empty">{t('careers.noOpenings')}</p>}
                  <div className="ox-careers-actions">
                    {(activeCount || (company && Object.keys(criteria).length > 0)) ? <button type="button" className="ox-careers-btn primary" onClick={resetFilters} data-track="ui.22e920e77f.12">{t('careers.mk.search.browseAll')}</button> : null}
                    <JoinTeamButton className={company ? 'ox-careers-btn primary' : undefined} />
                    {company && canBrowseCompanies && <Link className="ox-careers-btn" to="/careers/employers">{t('careers.mk.employers.title')}</Link>}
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
          </div>
        </div>

        {showRecommended ? (
          <section className="ox-careers-recommended" aria-label={t('careers.landing.recommended')}>
            <h2>{t('careers.landing.recommended')}</h2>
            <HiringNear employers={employers} postal={applied.near} />
            <JobsForYouStrip user={user} applied={sent} onQuickApply={startQuick} />
          </section>
        ) : null}

        <p className="ox-careers-subtle ox-legal-note">{t('careers.hub.legal')}</p>
        {company && (
          <section className="company-section company-careers-trust">
            <h2 className="company-section-title">{t('aboutPage.experience.trustTitle')}</h2>
            <p className="company-copy">{t('aboutPage.experience.trustNote')}</p>
          </section>
        )}
      </div>
      </Surface>
      {quick ? <QuickApplyDialog opening={quick} onClose={() => setQuick(null)} onApplied={onApplied} onNeedsFull={onNeedsFull} /> : null}
    </PageShell>
  );
}
