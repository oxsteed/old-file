import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Briefcase, Layers, MapPin, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CompanyPage from '../components/company/CompanyPage';
import { useAuth } from '../context/AuthContext';
import { filterVisiblePageLinks, isAdminRole } from '../utils/pageVisibilityMatch';
import JoinTeamButton from '../components/JoinTeamButton';
import { listCareerEmployers } from '../api/careers';
import { Loading, LoadError, useLoad } from '../components/careers/ui';
import { Stars } from '../components/careers/marketplace/shared';
import { pageList } from '../features/careers/marketplaceModel';
import { formatMoney } from '../features/careers/careersModel';
import '../styles/CareerSystem.css';
import '../styles/CompanyCareers.css';

// D-1701: company types are the stored businesses.industry_category values.
const COMPANY_TYPES = ['food', 'services', 'retail', 'beauty', 'consulting', 'health', 'auto'];
const HIRING_STATUSES = ['hiring', 'urgent', 'all'];
const BLANK_FORM = { q: '', city: '', company_type: '', status: 'hiring', verified: false, same_day: false, top_rated: false, sort: 'open_jobs' };

// Decorative storefront so an honest empty result is still a useful next
// step. No employer logo, count or listing is implied by the drawing.
function StorefrontIllustration() {
  return (
    <svg className="company-storefront" viewBox="0 0 300 145" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 135h274M70 135V68h160v67M95 26h110v18H95zM83 44h134v12H83zM83 56h134l18 25v3a10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0 10 10 0 0 1-20 0v-3L83 56z" fill="var(--company-surface)" />
      <path d="M83 56h17l-7 25v3a10 10 0 0 1-20 0v-3zM117 56h17l-1 25v3a10 10 0 0 1-20 0v-3zM151 56h17l5 25v3a10 10 0 0 1-20 0v-3zM185 56h17l11 25v3a10 10 0 0 1-20 0v-3zM217 56l18 25v3a10 10 0 0 1-20 0v-3l-13-25z" fill="var(--company-brand)" stroke="none" />
      <path d="M95 135V98h32v37M143 98h68v30h-68zM151 119l13-13m21 14 13-14M119 113v7M26 135c-15-18 2-33 16-24-3-17 17-27 29-12m159 2c13-13 32-3 28 11 16-9 26 9 15 23" />
    </svg>
  );
}

/** Employer directory: every business hiring on OxSteed, searchable. */
export default function CareerEmployersPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const relatedLinks = filterVisiblePageLinks([
    { to: '/careers', title: 'footer.careers', description: 'careers.metaDesc', icon: Briefcase },
    { to: '/about', title: 'footer.aboutOxsteed', description: 'aboutPage.experience.metaDescription', icon: Layers },
  ], { isAdmin: isAdminRole(user?.role) });
  const canBrowseCareers = relatedLinks.some(({ to }) => to === '/careers');
  const [form, setForm] = useState(BLANK_FORM);
  const [query, setQuery] = useState(form);
  const [page, setPage] = useState(1);
  const data = useLoad(() => listCareerEmployers({
    q: query.q || undefined, city: query.city || undefined,
    company_type: query.company_type || undefined,
    status: query.status === 'hiring' ? undefined : query.status,
    verified: query.verified ? 'true' : undefined,
    same_day: query.same_day ? 'true' : undefined,
    top_rated: query.top_rated ? 'true' : undefined,
    sort: query.sort === 'open_jobs' ? undefined : query.sort, page,
  }), [query, page]);
  useEffect(() => { setPage(1); }, [query]);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const reset = () => { setForm(BLANK_FORM); setQuery(BLANK_FORM); };
  const employers = data.data?.employers || [];
  const total = data.data?.total ?? 0;
  // D-1702: pay renders only when the payload carries it, in its own
  // currency; the perk chips map the server's fixed vocabulary to strings.
  const payLine = (e) => {
    if (!e.pay) return '';
    const min = formatMoney(e.pay.min, e.pay.currency_code, i18n.language);
    const max = formatMoney(e.pay.max, e.pay.currency_code, i18n.language);
    if (!min || !max) return '';
    if (min === max) return `${min} ${t('careers.period.hourly')}`;
    return `${min} – ${max} ${t('careers.period.hourly')}`;
  };
  const perkLabel = (p) => {
    if (p === 'same_day') return t('careers.mk.badges.sameDay');
    if (p === 'immediate_start') return t('careers.mk.badges.urgent');
    if (p === 'full_time') return t('careers.path.full_time');
    if (p === 'benefits') return t('careers.mk.employers.perks.benefits');
    return '';
  };
  return (
    <PageShell>
      <PageMeta title={t('careers.mk.employers.metaTitle')} description={t('careers.mk.employers.metaDesc')} />
      <CompanyPage className="careers-company employers-company">
      <div className="ox-careers">
        <header className="company-title-block company-employers-heading">
          {canBrowseCareers && <Link className="company-text-link" to="/careers">
            <ArrowLeft size={19} className="company-icon-rtl" aria-hidden="true" />{t('careers.back')}
          </Link>}
          <h1 className="company-heading">{t('careers.mk.employers.title')}</h1>
          <p className="company-lead">{t('careers.mk.employers.lead')}</p>
        </header>
        <form className="ox-careers-filters-rows" role="search" onSubmit={(e) => { e.preventDefault(); setQuery(form); }} data-track="ui.c0a0f26c4c.1">
          <div className="ox-careers-filters-row">
            <div className="company-career-control">
              <Search size={19} aria-hidden="true" />
              <input aria-label={t('careers.mk.employers.search')} placeholder={t('careers.mk.employers.search')} value={form.q} onChange={(e) => set('q')(e.target.value)} />
            </div>
            <div className="company-career-control">
              <MapPin size={19} aria-hidden="true" />
              <input aria-label={t('careers.mk.employers.city')} placeholder={t('careers.mk.employers.city')} value={form.city} onChange={(e) => set('city')(e.target.value)} />
            </div>
            <select aria-label={t('careers.mk.employers.companyType')} value={form.company_type} onChange={(e) => set('company_type')(e.target.value)}>
              <option value="">{t('careers.mk.employers.companyTypes.all')}</option>
              {COMPANY_TYPES.map((c) => <option key={c} value={c}>{t(`careers.mk.employers.companyTypes.${c}`)}</option>)}
            </select>
            <select aria-label={t('careers.mk.employers.hiringStatus')} value={form.status} onChange={(e) => set('status')(e.target.value)}>
              {HIRING_STATUSES.map((s) => <option key={s} value={s}>{t(`careers.mk.employers.hiringStatuses.${s}`)}</option>)}
            </select>
            <select aria-label={t('careers.mk.search.sort')} value={form.sort} onChange={(e) => set('sort')(e.target.value)}>
              {['open_jobs', 'rating', 'name'].map((s) => <option key={s} value={s}>{t(`careers.mk.employers.sorts.${s}`)}</option>)}
            </select>
            <button type="submit" className="ox-careers-btn primary" data-track="ui.c0a0f26c4c.4">{t('common.search')}</button>
          </div>
          <div className="ox-careers-toggles">
            <label className="ox-careers-check"><input type="checkbox" checked={form.verified} onChange={(e) => set('verified')(e.target.checked)} data-track="ui.c0a0f26c4c.2" /><span>{t('careers.mk.employers.verifiedOnly')}</span></label>
            <label className="ox-careers-check"><input type="checkbox" checked={form.same_day} onChange={(e) => set('same_day')(e.target.checked)} data-track="ui.c0a0f26c4c.3" /><span>{t('careers.mk.badges.sameDay')}</span></label>
            <label className="ox-careers-check"><input type="checkbox" checked={form.top_rated} onChange={(e) => set('top_rated')(e.target.checked)} data-track="ui.c0a0f26c4c.6" /><span>{t('careers.mk.employers.topRated')}</span></label>
          </div>
        </form>
        {data.loading && !employers.length ? <Loading /> : null}
        <LoadError error={data.error} onRetry={data.reload} />
        {data.data && !data.loading && !data.error && !employers.length ? (
          <div className="company-empty company-employers-empty">
            <StorefrontIllustration />
            <h2 className="company-section-title">{t('careers.mk.employers.none')}</h2>
            <div className="company-actions">
              <JoinTeamButton className="company-button" />
              {(JSON.stringify(query) !== JSON.stringify(BLANK_FORM) || JSON.stringify(form) !== JSON.stringify(BLANK_FORM)) ? <button type="button" className="company-button" onClick={reset} data-track="ui.c0a0f26c4c.7">{t('careers.mk.search.clear')}</button> : null}
            </div>
            {canBrowseCareers && <Link className="company-text-link" to="/careers">{t('careers.browseRoles')} <ArrowRight size={17} className="company-icon-rtl" aria-hidden="true" /></Link>}
          </div>
        ) : null}
        {data.data && employers.length ? <p className="ox-careers-subtle">{t('careers.mk.employers.count', { count: total })}</p> : null}
        {employers.length > 0 && <div className="ox-careers-grid company-employers-grid">
          {employers.map((e) => (
            <article key={e.id} className="ox-careers-card">
              <div className="ox-careers-row">
                {e.logo_url ? <img className="ox-careers-logo" src={e.logo_url} alt="" loading="lazy" width="48" height="48" /> : null}
                <h2 className="ox-careers-card-title"><Link to={`/careers/employers/${encodeURIComponent(e.slug)}`}>{e.name}</Link></h2>
              </div>
              {e.headline ? <p className="ox-careers-subtle">{e.headline}</p> : null}
              {e.open_jobs || (e.roles || []).length ? (
                <p className="ox-careers-roles">{t('careers.mk.employers.openJobs', { count: e.open_jobs })}{(e.roles || []).length ? ` · ${e.roles.join(', ')}` : ''}</p>
              ) : null}
              {e.pay ? <p className="ox-careers-pay">{payLine(e)}</p> : null}
              <div className="ox-careers-meta">
                {e.verified ? <span className="ox-careers-chip">{t('careers.verifiedEmployer')}</span> : null}
                {(e.perks || []).map((p) => (perkLabel(p) ? <span key={p} className="ox-careers-chip">{perkLabel(p)}</span> : null))}
                {[e.city, e.region].filter(Boolean).length ? <span className="ox-careers-chip">{[e.city, e.region].filter(Boolean).join(', ')}</span> : null}
              </div>
              {e.review_count ? <p><Stars value={e.rating} /> · {t('careers.mk.reviews.count', { count: e.review_count })}</p> : null}
              <div className="ox-careers-actions">
                <Link className="ox-careers-btn" to={`/careers/employers/${encodeURIComponent(e.slug)}?tab=about`}>{t('careers.mk.employers.viewProfile')}</Link>
                {e.open_jobs > 0 ? <Link className="ox-careers-btn primary" to={`/careers/employers/${encodeURIComponent(e.slug)}?tab=jobs`}>{t('careers.mk.employers.viewJobs', { count: e.open_jobs })}</Link> : null}
              </div>
            </article>
          ))}
        </div>}
        {(data.data?.pages || 1) > 1 ? (
          <nav className="ox-careers-actions ox-careers-pager" aria-label={t('careers.mk.search.pages')}>
            {pageList(page, data.data.pages).map((n, i) => (n === '…'
              ? <span key={`gap${i}`} aria-hidden="true">…</span>
              : <button key={n} type="button" className={`ox-careers-btn${n === page ? ' primary' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)} data-track="ui.c0a0f26c4c.5">{n}</button>))}
          </nav>
        ) : null}
        {relatedLinks.length > 0 && (
          <section className="company-section company-employers-related">
            <div className="company-related">
              {relatedLinks.map(({ to, title, description, icon: Icon }) => (
                <Link className="company-surface" key={to} to={to}>
                  <Icon className="company-accent-icon" size={30} aria-hidden="true" />
                  <span><strong>{t(title)}</strong><span className="company-copy">{t(description)}</span></span>
                  <ArrowRight size={19} aria-hidden="true" className="company-icon-rtl" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
      </CompanyPage>
    </PageShell>
  );
}
