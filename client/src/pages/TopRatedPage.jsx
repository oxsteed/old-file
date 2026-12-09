import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { fetchHelpers } from '../api/helpers';
import { DEFAULT_FILTERS } from '../types/helperDirectory';
import './FooterMissingPages.css';

// D-1793: ranked by helper_profiles.avg_rating through the existing public
// directory endpoint (helpersController.listHelpers): sort=highest_rated
// orders by avg_rating DESC, total_reviews DESC, and minRating filters
// with hp.avg_rating >= $n. Only listed, email-verified helpers with a
// completed onboarding ever reach this list (the endpoint's own
// conditions); a 4.5 floor keeps the "top rated" claim backed by reviews.
const MIN_RATINGS = [4.5, 4.8, 4.0];
const PAGE_SIZE = 12;

function Stars({ value }) {
  const full = Math.round(value);
  return (
    <span aria-label={`${value}`}>
      {'★'.repeat(full)}{'☆'.repeat(Math.max(0, 5 - full))}
    </span>
  );
}

export default function TopRatedPage() {
  const { t } = useTranslation();
  const [minRating, setMinRating] = useState(4.5);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ status: 'loading', helpers: [], total: 0, error: '' });

  useEffect(() => { setPage(1); }, [minRating, verifiedOnly]);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    fetchHelpers(
      { ...DEFAULT_FILTERS, minRating, verified: verifiedOnly },
      'highest_rated',
      page,
      PAGE_SIZE,
    )
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', helpers: data.helpers || [], total: data.total || 0, error: '' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', helpers: [], total: 0, error: t('topRated.loadError') });
      });
    return () => { cancelled = true; };
  }, [minRating, verifiedOnly, page, t]);

  const pages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  return (
    <PageShell>
      <PageMeta title={t('topRated.metaTitle')} description={t('topRated.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('topRated.title')}</h1>
            <p className="fm-lead">{t('topRated.lead')}</p>
          </div>

          <div className="fm-toolbar">
            <div className="fm-field">
              <label htmlFor="top-rated-min">{t('topRated.minRating')}</label>
              <select id="top-rated-min" value={minRating} onChange={(e) => setMinRating(parseFloat(e.target.value))}>
                {MIN_RATINGS.map((r) => <option key={r} value={r}>{t('topRated.minRatingValue', { rating: r })}</option>)}
              </select>
            </div>
            <label className="fm-field">
              <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
              {' '}
              {t('topRated.verifiedOnly')}
            </label>
          </div>

          {state.status === 'loading' ? <p className="fm-muted">{t('topRated.loading')}</p> : null}
          {state.status === 'error' ? (
            <div className="fm-error" role="alert">{state.error}</div>
          ) : null}
          {state.status === 'ready' && !state.helpers.length ? (
            <div className="fm-card fm-empty">
              <p>{t('topRated.none')}</p>
              <Link className="ox-btn ox-btn-primary" to="/helpers">{t('topRated.browseAll')}</Link>
            </div>
          ) : null}
          {state.status === 'ready' && state.helpers.length ? (
            <>
              <p className="fm-count">{t('topRated.count', { count: state.total })}</p>
              <div className="fm-grid fm-grid-2">
                {state.helpers.map((h) => (
                  <article key={h.id} className="fm-card fm-helper-card">
                    <h2 className="fm-helper-name"><Link to={h.profileUrl}>{h.businessName}</Link></h2>
                    <p className="fm-rating">
                      <Stars value={h.rating} /> {h.rating.toFixed(1)}
                      {' '}
                      <span className="fm-rating-count">({t('topRated.reviews', { count: h.reviewCount })})</span>
                    </p>
                    <p className="fm-helper-meta">
                      {t('topRated.jobsCompleted', { count: h.jobsCompleted })}
                      {[h.city, h.state].filter(Boolean).length ? ` · ${[h.city, h.state].filter(Boolean).join(', ')}` : ''}
                    </p>
                    <p>
                      {h.verified ? <span className="fm-chip fm-chip-good">{t('topRated.verified')}</span> : null}
                      {h.backgroundChecked ? <span className="fm-chip fm-chip-good">{t('topRated.backgroundChecked')}</span> : null}
                      {(h.topServices || []).slice(0, 3).map((s) => <span key={s.name || s} className="fm-chip">{s.name || s}</span>)}
                    </p>
                    <div className="fm-actions">
                      <Link className="ox-btn ox-btn-primary" to={h.profileUrl}>{t('topRated.viewProfile')}</Link>
                    </div>
                  </article>
                ))}
              </div>
              {pages > 1 ? (
                <nav className="fm-pager" aria-label={t('topRated.pages')}>
                  {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                    <button key={n} type="button" className={`ox-btn${n === page ? ' ox-btn-primary' : ' ox-btn-secondary'}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>
                  ))}
                </nav>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </PageShell>
  );
}
