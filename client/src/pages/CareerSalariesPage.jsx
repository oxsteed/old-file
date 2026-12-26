import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { BarChart3, Layers, ShieldCheck, Users, Search } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ResourcesPage from '../components/resources/ResourcesPage';
import { SuggestDropdown } from '../components/SuggestDropdown';
import { useAuth } from '../context/AuthContext';
import { ALL_COUNTRIES, COUNTRY_CODES_SORTED, getCountryCurrency, getCountryName } from '../lib/countries';
import { getSalaryInsights, listCareerEmployers, listPublicCareerOpenings, submitEmployerSalary } from '../api/careers';
import { PAY_PERIODS } from '../features/careers/careersModel';
import { Field, Loading, Notice, useCareerErrors } from '../components/careers/ui';
import '../styles/CareerSystem.css';
import '../styles/ResourceCareers.css';

const KEYS = ['p10', 'p25', 'median', 'p75', 'p90'];

/** Salary insights: percentiles from posted pay and moderated worker reports. */
export default function CareerSalariesPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const errorText = useCareerErrors();
  const [params, setParams] = useSearchParams();
  const paramCountry = params.get('country') || '';
  const [form, setForm] = useState({
    title: params.get('title') || '',
    country: paramCountry,
    region: params.get('region') || '',
    location: params.get('location') || '',
    // D-1712: Currency starts blank; there is no user currency source, and
    // the old 'USD' initial value was a literal default, not the user's own.
    currency: params.get('currency') || '',
  });
  const [countryQuery, setCountryQuery] = useState(() => (paramCountry ? getCountryName(paramCountry) || paramCountry : ''));
  const [state, setState] = useState({ loading: false, data: null, jobsTotal: null, error: null });
  const [formError, setFormError] = useState(null);
  const seq = useRef(0);
  const money = (v, cur) => new Intl.NumberFormat(i18n.language, { style: 'currency', currency: cur, maximumFractionDigits: v < 100 ? 2 : 0 }).format(v);

  // D-1709: prefill only from sources that are genuinely the user's own.
  // Country only when the account confirms it (an unconfirmed 'US' is the
  // registration default, not a known country); Location from the stored
  // city/state on the auth payload. Runs once, never clobbers typed input.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !user) return;
    prefilled.current = true;
    const confirmedCountry = user.country_confirmed && user.country ? String(user.country).toUpperCase() : '';
    const userLocation = [user.city, user.state].filter(Boolean).join(', ');
    if (!paramCountry && confirmedCountry) setCountryQuery(getCountryName(confirmedCountry) || confirmedCountry);
    if (confirmedCountry || userLocation) {
      setForm((f) => ({
        ...f,
        country: f.country || confirmedCountry,
        location: f.location || userLocation,
      }));
    }
  }, [user, paramCountry]);

  // D-1710: searchable country combobox (name + ISO code). Typing a name
  // that is not the picked country drops the picked code; submit re-resolves
  // an exactly typed country name to its code.
  const countryItems = useMemo(
    () => COUNTRY_CODES_SORTED.map((code) => ({ id: code, title: ALL_COUNTRIES[code] || code, meta: code })),
    [],
  );
  const setCountry = (code) => {
    setForm((f) => {
      const next = { ...f, country: code };
      // D-1712: a picked country fills a blank Currency from that country's
      // currency (null-safe: unknown country fills nothing, never 'USD').
      // The filled value stays editable.
      if (!f.currency.trim() && code) {
        const derived = getCountryCurrency(code);
        if (derived) next.currency = derived;
      }
      return next;
    });
    setFormError(null);
  };
  const onCountryQuery = (q) => {
    setCountryQuery(q);
    setForm((f) => (f.country && getCountryName(f.country) !== q ? { ...f, country: '' } : f));
  };
  const onCountrySelect = (item) => {
    setCountry(item.id);
    setCountryQuery(item.title);
  };
  const resolveCountry = () => {
    if (form.country) return form.country;
    const q = countryQuery.trim().toLowerCase();
    if (!q) return '';
    return COUNTRY_CODES_SORTED.find((c) => (ALL_COUNTRIES[c] || '').toLowerCase() === q) || '';
  };

  const run = async (e) => {
    e?.preventDefault();
    if (form.title.trim().length < 2) return;
    const country = resolveCountry();
    // D-1712: currency is the typed code, else the picked country's currency;
    // with neither, the lookup is blocked here instead of guessing.
    const currency = form.currency.trim().toUpperCase() || (country ? getCountryCurrency(country) || '' : '');
    if (!currency) {
      setFormError(t('careers.mk.salaries.needCurrencyOrCountry'));
      return;
    }
    setFormError(null);
    const mine = ++seq.current;
    const lookup = { title: form.title.trim(), country, region: form.region.trim(), location: form.location.trim(), currency };
    setParams(Object.fromEntries(Object.entries(lookup).filter(([, v]) => v)), { replace: true });
    setState({ loading: true, data: null, jobsTotal: null, error: null });
    try {
      const data = await getSalaryInsights({
        title: lookup.title,
        country: country || undefined,
        region: lookup.region || undefined,
        currency,
      });
      // D-1714: how many matching open roles exist, from the existing
      // openings search. A failed count just hides the link (D-1719).
      let jobsTotal = null;
      try {
        const jobs = await listPublicCareerOpenings({ q: lookup.title, country: country || undefined });
        jobsTotal = typeof jobs?.total === 'number' ? jobs.total : null;
      } catch { jobsTotal = null; }
      if (mine === seq.current) setState({ loading: false, data, jobsTotal, error: null });
    } catch (err) {
      if (mine === seq.current) setState({ loading: false, data: null, jobsTotal: null, error: err });
    }
  };
  const d = state.data;
  const jobsSearch = d?.available && state.jobsTotal > 0
    ? `?${new URLSearchParams(Object.fromEntries(
      Object.entries({ q: d.title, country: d.country || '', city: form.location.trim() }).filter(([, v]) => v),
    )).toString()}`
    : '';
  return (
    <PageShell>
      <PageMeta title={t('careers.mk.salaries.metaTitle')} description={t('careers.mk.salaries.metaDesc')} />
      <ResourcesPage className="resource-careers resource-pay">
        <header className="company-title-block resource-pay-heading">
          <p className="resource-career-kicker">{t('careers.mk.resourcesKicker')}</p>
          <h1 className="company-heading">{t('careers.mk.salaries.insightTitle')}</h1>
          <p className="company-lead">{t('careers.mk.salaries.lead')}</p>
        </header>

        <div className="ox-careers resource-pay-layout">
          <div className="company-surface resource-pay-search">
            <form role="search" onSubmit={run} data-track="ui.596a1c2005.1">
              <div className="resource-pay-fields">
                <div className="resource-pay-title">
                  <Field label={t('careers.mk.salaries.jobTitle')} htmlFor="sal-title">
                    <div className="resource-pay-title-control">
                      <Search size={20} aria-hidden="true" />
                      <input id="sal-title" maxLength={120} placeholder={t('careers.mk.salaries.jobTitle')} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
                    </div>
                  </Field>
                </div>
                <div className="resource-pay-country">
                  <Field label={t('careers.mk.salaries.country')} htmlFor="sal-country">
                    <SuggestDropdown
                      id="sal-country"
                      inputId="sal-country"
                      items={countryItems}
                      value={countryQuery}
                      onQueryChange={onCountryQuery}
                      onSelect={onCountrySelect}
                      placeholder={t('careers.mk.salaries.countryPlaceholder')}
                      ariaLabel={t('careers.mk.salaries.country')}
                    />
                  </Field>
                </div>
                <Field label={t('careers.mk.salaries.region')} htmlFor="sal-region"><input id="sal-region" maxLength={80} value={form.region} onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))} /></Field>
                <Field label={t('careers.mk.salaries.location')} htmlFor="sal-location">
                  <input id="sal-location" maxLength={120} value={form.location} placeholder={t('careers.mk.salaries.locationPlaceholder')} aria-describedby="salary-location-hint" onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
                  <small id="salary-location-hint" className="resource-pay-hint">{t('careers.mk.salaries.locationHint')}</small>
                </Field>
                <Field label={t('careers.mk.salaries.currency')} htmlFor="sal-cur"><input id="sal-cur" maxLength={3} dir="ltr" placeholder={t('careers.mk.salaries.currencyPlaceholder')} value={form.currency} onChange={(e) => { setFormError(null); setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() })); }} /></Field>
              </div>
              <div className="company-actions">
                <button type="submit" className="company-button company-button--primary" disabled={form.title.trim().length < 2} data-track="ui.596a1c2005.2">{t('careers.mk.salaries.show')}</button>
              </div>
            </form>
            {formError ? <Notice tone="error">{formError}</Notice> : null}
            <div className="resource-pay-results" aria-live="polite" aria-busy={state.loading}>
              {state.loading ? <Loading /> : null}
              {state.error ? <Notice tone="error">{errorText(state.error)}</Notice> : null}
              {!state.loading && !state.error && !d ? (
                <div className="company-empty resource-pay-empty">
                  <BarChart3 className="company-accent-icon" size={60} strokeWidth={1.45} aria-hidden="true" />
                  <h2 className="company-section-title">{t('careers.mk.salaries.findInsights')}</h2>
                  <p className="company-copy">{t('careers.mk.salaries.findInsightsBody')}</p>
                </div>
              ) : null}
              {d && !d.available ? (
                <div className="company-empty resource-pay-empty">
                  <BarChart3 className="company-accent-icon" size={54} strokeWidth={1.45} aria-hidden="true" />
                  <p className="company-copy">{t('careers.mk.salaries.notEnough', { count: d.sample })}</p>
                </div>
              ) : null}
              {d?.available ? (
                <section className="ox-careers-section resource-pay-data">
                  <h2 className="company-section-title">{t('careers.mk.salaries.resultTitle', { title: d.title })}</h2>
                  <div className="resource-pay-table">
                    <table className="ox-careers-table">
                      <thead><tr><th scope="col">{t('careers.mk.salaries.percentile')}</th><th scope="col">{t('careers.period.hourly')}</th><th scope="col">{t('careers.period.yearly')}</th></tr></thead>
                      <tbody>
                        {KEYS.map((k) => (
                          <tr key={k}><th scope="row">{t(`careers.mk.salaries.p.${k}`)}</th><td>{money(d.percentiles[k].hourly, d.currency_code)}</td><td>{money(d.percentiles[k].yearly, d.currency_code)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="ox-careers-subtle">{t('careers.mk.salaries.basis', { count: d.sample, postings: d.from_postings, reports: d.from_reports })}</p>
                  {jobsSearch ? (
                    <div className="company-actions">
                      <Link className="company-button company-button--primary" to={`/careers${jobsSearch}`}>{t('careers.mk.salaries.viewJobs', { count: state.jobsTotal })}</Link>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          </div>
          <aside className="company-surface resource-pay-method" aria-labelledby="salary-method-heading">
            <h2 id="salary-method-heading" className="company-section-title">{t('careers.mk.salaries.howInsightsWork')}</h2>
            <ul className="resource-pay-method-list">
              <li className="company-pair">
                <Layers className="company-accent-icon" size={30} aria-hidden="true" />
                <div><h3 className="company-card-title">{t('careers.mk.salaries.postedRanges')}</h3><p className="company-copy">{t('careers.mk.salaries.postedRangesBody')}</p></div>
              </li>
              <li className="company-pair">
                <Users className="company-accent-icon" size={30} aria-hidden="true" />
                <div><h3 className="company-card-title">{t('careers.mk.salaries.workerReports')}</h3><p className="company-copy">{t('careers.mk.salaries.shareHint')}</p></div>
              </li>
              <li className="company-pair">
                <ShieldCheck className="company-accent-icon" size={30} aria-hidden="true" />
                <div><h3 className="company-card-title">{t('careers.mk.salaries.aggregation')}</h3><p className="company-copy">{t('careers.mk.salaries.method')}</p></div>
              </li>
            </ul>
            <AddPayReport lookupTitle={form.title.trim()} lookupCurrency={form.currency.trim().toUpperCase()} />
          </aside>
        </div>
      </ResourcesPage>
    </PageShell>
  );
}

/**
 * D-1715: pay-submission entry point on this page. Reuses the existing
 * POST /careers/employers/:slug/salaries endpoint (and its worked-here
 * eligibility) through an employer picker over the existing directory
 * search. Opens collapsed; title and currency prefill from the lookup
 * when the section opens.
 */
function AddPayReport({ lookupTitle, lookupCurrency }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const errorText = useCareerErrors();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState([]);
  const [employer, setEmployer] = useState(null);
  const [f, setF] = useState({ job_title: '', pay_amount: '', pay_period: 'hourly', currency_code: '' });
  const [errors, setErrors] = useState({});
  const [searchError, setSearchError] = useState(false);
  const searchSeq = useRef(0);

  const toggle = () => {
    if (!open) setF({ job_title: lookupTitle, pay_amount: '', pay_period: 'hourly', currency_code: lookupCurrency });
    setOpen(!open);
  };
  const onEmployerQuery = (q) => {
    setQuery(q);
    setEmployer(null);
    setSearchError(false);
    if (q.trim().length < 2) { setItems([]); return; }
    const mine = ++searchSeq.current;
    listCareerEmployers({ q: q.trim(), page_size: 6 })
      .then((data) => {
        if (mine !== searchSeq.current) return;
        setItems((data.employers || []).map((e) => ({
          id: e.slug,
          title: e.name,
          meta: [e.city, e.region].filter(Boolean).join(', '),
        })));
      })
      .catch(() => { if (mine === searchSeq.current) { setItems([]); setSearchError(true); } });
  };
  const submit = async (e) => {
    e.preventDefault();
    // D-1706 shape: a blank currency fails closed here, so the form never
    // sends a missing code for the server to default to USD (D-1713).
    if (!employer) { setErrors({ employer: t('careers.mk.salaries.employerRequired') }); return; }
    if (!/^[A-Za-z]{3}$/.test(f.currency_code.trim())) { setErrors({ currency_code: t('careers.mk.salaries.currencyRequired') }); return; }
    setErrors({});
    try {
      await submitEmployerSalary(employer.slug, f);
      toast.success(t('careers.mk.salaries.thanks'));
      setOpen(false);
      setQuery('');
      setEmployer(null);
      setItems([]);
    } catch (err) {
      setErrors(err?.response?.data?.fields || {});
      toast.error(errorText(err));
    }
  };

  return (
    <section className="resource-pay-report">
      <button type="button" className="company-button company-button--primary resource-pay-report-toggle" onClick={toggle} aria-expanded={open} aria-controls={open ? 'salary-report-panel' : undefined} data-track="ui.596a1c2005.3">{t('careers.mk.salaries.addPay')}</button>
      {!user && !open ? <p className="company-copy resource-pay-report-guest">{t('careers.mk.salaries.signInToShare')}</p> : null}
      {open ? (
        <form id="salary-report-panel" className="resource-pay-report-form" onSubmit={submit} data-track="ui.596a1c2005.4">
          <h3>{t('careers.mk.salaries.share')}</h3>
          <p className="ox-careers-subtle">{t('careers.mk.salaries.shareHint')}</p>
          {!user ? (
            <p><Link className="company-button" to={`/login?next=${encodeURIComponent('/careers/salaries')}`}>{t('careers.mk.salaries.signInToShare')}</Link></p>
          ) : (
            <>
              <div className="ox-careers-form-grid">
                <Field label={t('careers.mk.salaries.employer')} htmlFor="sr-employer" error={errors.employer}>
                  <SuggestDropdown
                    id="sr-employer"
                    inputId="sr-employer"
                    items={items}
                    value={query}
                    onQueryChange={onEmployerQuery}
                    onSelect={(item) => { setEmployer({ slug: item.id, name: item.title }); setQuery(item.title); }}
                    placeholder={t('careers.mk.salaries.employerPlaceholder')}
                    ariaLabel={t('careers.mk.salaries.employer')}
                  />
                  {searchError ? <p role="alert">{t('careers.mk.salaries.employerSearchError')}</p> : null}
                </Field>
                <Field label={t('careers.mk.salaries.jobTitle')} htmlFor="sr-title" error={errors.job_title}><input id="sr-title" maxLength={120} value={f.job_title} onChange={(e) => setF((x) => ({ ...x, job_title: e.target.value }))} /></Field>
                <Field label={t('careers.mk.salaries.amount')} htmlFor="sr-amount" error={errors.pay_amount}><input id="sr-amount" type="number" min="0" step="0.01" inputMode="decimal" value={f.pay_amount} onChange={(e) => setF((x) => ({ ...x, pay_amount: e.target.value }))} /></Field>
                <Field label={t('careers.mk.search.payPeriod')} htmlFor="sr-period"><select id="sr-period" value={f.pay_period} onChange={(e) => setF((x) => ({ ...x, pay_period: e.target.value }))}>{PAY_PERIODS.map((p) => <option key={p} value={p}>{t(`careers.period.${p}`)}</option>)}</select></Field>
                <Field label={t('careers.mk.salaries.currency')} htmlFor="sr-cur" error={errors.currency_code}><input id="sr-cur" maxLength={3} dir="ltr" placeholder={t('careers.mk.salaries.currencyPlaceholder')} value={f.currency_code} onChange={(e) => setF((x) => ({ ...x, currency_code: e.target.value.toUpperCase() }))} /></Field>
              </div>
              <button type="submit" className="company-button company-button--primary" data-track="ui.596a1c2005.5">{t('careers.mk.salaries.submit')}</button>
            </>
          )}
        </form>
      ) : null}
    </section>
  );
}
