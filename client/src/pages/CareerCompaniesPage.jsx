import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { listCareerEmployers } from '../api/careers';
import { Loading, LoadError, useLoad } from '../components/careers/ui';
import { Stars } from '../components/careers/marketplace/shared';
import { pageList } from '../features/careers/marketplaceModel';
import { formatMoney } from '../features/careers/careersModel';
import '../styles/CareerSystem.css';

// D-1787: this is the hiring-now list for the footer link, not a second
// directory. The full searchable employer directory stays at
// /careers/employers (CareerEmployersPage); this page shows only companies
// with open roles, newest hiring activity first, with a name/city search.
const BLANK_FORM = { q: '', city: '', verified: false, sort: 'open_jobs' };

export default function CareerCompaniesPage() {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState(BLANK_FORM);
  const [query, setQuery] = useState(form);
  const [page, setPage] = useState(1);
  const data = useLoad(() => listCareerEmployers({
    q: query.q || undefined, city: query.city || undefined,
    verified: query.verified ? 'true' : undefined,
    sort: query.sort === 'open_jobs' ? undefined : query.sort, page,
  }), [query, page]);
  useEffect(() => { setPage(1); }, [query]);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const reset = () => { setForm(BLANK_FORM); setQuery(BLANK_FORM); };
  const employers = data.data?.employers || [];
  const total = data.data?.total ?? 0;
  const payLine = (e) => {
    if (!e.pay) return '';
    const min = formatMoney(e.pay.min, e.pay.currency_code, i18n.language);
    const max = formatMoney(e.pay.max, e.pay.currency_code, i18n.language);
    if (!min || !max) return '';
    if (min === max) return `${min} ${t('careers.period.hourly')}`;
    return `${min} – ${max} ${t('careers.period.hourly')}`;
  };
  return (
    <PageShell>
      <PageMeta title={t('careersCompanies.metaTitle')} description={t('careersCompanies.metaDesc')} />
      <div className="ox-careers">
        <Link className="ox-careers-btn" to="/careers">{t('careersCompanies.backToCareers')}</Link>
        <h1>{t('careersCompanies.title')}</h1>
        <p className="ox-careers-lead">{t('careersCompanies.lead')}</p>
        <form className="ox-careers-filters-rows" role="search" onSubmit={(e) => { e.preventDefault(); setQuery(form); }}>
          <div className="ox-careers-filters-row">
            <input aria-label={t('careersCompanies.search')} placeholder={t('careersCompanies.search')} value={form.q} onChange={(e) => set('q')(e.target.value)} />
            <input aria-label={t('careersCompanies.city')} placeholder={t('careersCompanies.city')} value={form.city} onChange={(e) => set('city')(e.target.value)} />
            <select aria-label={t('careers.search.sort')} value={form.sort} onChange={(e) => set('sort')(e.target.value)}>
              {['open_jobs', 'rating', 'name'].map((s) => <option key={s} value={s}>{t(`careers.mk.employers.sorts.${s}`)}</option>)}
            </select>
            <button type="submit" className="ox-careers-btn primary">{t('careers.filters.search')}</button>
          </div>
          <div className="ox-careers-toggles">
            <label className="ox-careers-check"><input type="checkbox" checked={form.verified} onChange={(e) => set('verified')(e.target.checked)} /><span>{t('careers.mk.employers.verifiedOnly')}</span></label>
          </div>
        </form>
        {data.loading && !data.data ? <Loading /> : null}
        <LoadError error={data.error} onRetry={data.reload} />
        {data.data && !employers.length ? (
          <div className="ox-careers-empty-state">
            <p className="ox-careers-empty">{t('careersCompanies.none')}</p>
            <div className="ox-careers-actions">
              <button type="button" className="ox-careers-btn" onClick={reset}>{t('careers.mk.search.clear')}</button>
              <Link className="ox-careers-btn primary" to="/careers/employers">{t('careersCompanies.viewDirectory')}</Link>
            </div>
          </div>
        ) : null}
        {data.data && employers.length ? <p className="ox-careers-subtle">{t('careersCompanies.count', { count: total })}</p> : null}
        <div className="ox-careers-grid">
          {employers.map((e) => (
            <article key={e.id} className="ox-careers-card">
              <div className="ox-careers-row">
                {e.logo_url ? <img className="ox-careers-logo" src={e.logo_url} alt="" loading="lazy" width="48" height="48" /> : null}
                <h2 className="ox-careers-card-title"><Link to={`/careers/employers/${encodeURIComponent(e.slug)}`}>{e.name}</Link></h2>
              </div>
              {e.headline ? <p className="ox-careers-subtle">{e.headline}</p> : null}
              {e.open_jobs ? (
                <p className="ox-careers-roles">{t('careers.mk.employers.openJobs', { count: e.open_jobs })}{(e.roles || []).length ? ` · ${e.roles.join(', ')}` : ''}</p>
              ) : null}
              {e.pay ? <p className="ox-careers-pay">{payLine(e)}</p> : null}
              <div className="ox-careers-meta">
                {e.verified ? <span className="ox-careers-chip">{t('careers.verifiedEmployer')}</span> : null}
                {[e.city, e.region].filter(Boolean).length ? <span className="ox-careers-chip">{[e.city, e.region].filter(Boolean).join(', ')}</span> : null}
              </div>
              {e.review_count ? <p><Stars value={e.rating} /> · {t('careers.mk.reviews.count', { count: e.review_count })}</p> : null}
              <div className="ox-careers-actions">
                <Link className="ox-careers-btn" to={`/careers/employers/${encodeURIComponent(e.slug)}?tab=about`}>{t('careers.mk.employers.viewProfile')}</Link>
                {e.open_jobs > 0 ? <Link className="ox-careers-btn primary" to={`/careers/employers/${encodeURIComponent(e.slug)}?tab=jobs`}>{t('careers.mk.employers.viewJobs', { count: e.open_jobs })}</Link> : null}
              </div>
            </article>
          ))}
        </div>
        {(data.data?.pages || 1) > 1 ? (
          <nav className="ox-careers-actions ox-careers-pager" aria-label={t('careers.mk.search.pages')}>
            {pageList(page, data.data.pages).map((n, i) => (n === '…'
              ? <span key={`gap${i}`} aria-hidden="true">…</span>
              : <button key={n} type="button" className={`ox-careers-btn${n === page ? ' primary' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>))}
          </nav>
        ) : null}
      </div>
    </PageShell>
  );
}
