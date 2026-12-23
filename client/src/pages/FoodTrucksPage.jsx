import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { listFoodRestaurantsPage } from '../api/food';
import { isRestaurantAcceptingOnline } from './food/restaurantDiscovery';
import '../styles/FooterPages.css';

const PAGE_SIZE = 30;
const FOOD_TRUCK_SUBTYPE = 'Food Truck';

/** Food Truck Directory: every listed restaurant whose business subtype is
    'Food Truck', via the public restaurant list's subtype filter (D-1779). */
export default function FoodTrucksPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [trucks, setTrucks] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, hasMore: false, nextOffset: null });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const requestSequence = useRef(0);

  const load = useCallback(async (params = {}, { reset = true } = {}) => {
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    if (reset) {
      setLoading(true);
      setError(false);
    } else {
      setLoadingMore(true);
      setLoadMoreError(false);
    }
    try {
      const page = await listFoodRestaurantsPage({
        subtype: FOOD_TRUCK_SUBTYPE,
        limit: PAGE_SIZE,
        offset: reset ? 0 : params.offset || 0,
        ...(params.q ? { q: params.q } : {}),
      });
      if (requestSequence.current !== sequence) return;
      setTrucks((prev) => (reset ? page.restaurants : [...prev, ...page.restaurants]));
      setPagination(page.pagination);
    } catch (_) {
      if (requestSequence.current !== sequence) return;
      // D-2961: a failed page load says so; it never looks like the end
      // of the directory.
      if (reset) setError(true); else setLoadMoreError(true);
    } finally {
      if (requestSequence.current !== sequence) return;
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => { load({ q: submittedQuery }); }, [load, submittedQuery]);

  const onSearch = (event) => {
    event.preventDefault();
    setSubmittedQuery(query.trim());
  };

  return (
    <PageShell>
      <PageMeta title={t('foodTrucks.metaTitle')} description={t('foodTrucks.metaDesc')} />
      <div className="ox-info">
        <p className="ox-info-eyebrow">{t('foodTrucks.kicker')}</p>
        <h1>{t('foodTrucks.title')}</h1>
        <p className="ox-info-lead">{t('foodTrucks.lead')}</p>

        <form className="ox-info-search" onSubmit={onSearch} role="search">
          <input
            id="food-trucks-search"
            type="search"
            aria-label={t('foodTrucks.searchLabel')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('foodTrucks.searchPlaceholder')}
          />
          <button type="submit">{t('foodTrucks.searchButton')}</button>
        </form>

        {loading ? (
          <p className="ox-info-status" role="status">{t('foodTrucks.loading')}</p>
        ) : error ? (
          <div className="ox-info-empty" role="alert">
            <h2>{t('foodTrucks.errorTitle')}</h2>
            <p>{t('foodTrucks.errorBody')}</p>
            <div className="ox-info-actions center">
              <button type="button" className="ox-info-btn primary" onClick={() => load({ q: submittedQuery })}>
                {t('foodTrucks.errorRetry')}
              </button>
            </div>
          </div>
        ) : trucks.length === 0 ? (
          <div className="ox-info-empty">
            <h2>{t('foodTrucks.emptyTitle')}</h2>
            <p>{t('foodTrucks.emptyBody')}</p>
            <div className="ox-info-actions center">
              <Link className="ox-info-btn primary" to="/food">{t('foodTrucks.emptyBrowseFood')}</Link>
            </div>
          </div>
        ) : (
          <>
            <p className="ox-info-count">
              {t('foodTrucks.resultsCount', { count: pagination.total })}
            </p>
            <div className="ox-info-grid">
              {trucks.map((r) => {
                const cityLine = [r.address_city, r.address_state, r.address_country].filter(Boolean).join(', ');
                const cover = r.cover_photo_url || r.image_url;
                const notOrderable = !isRestaurantAcceptingOnline(r);
                return (
                  <Link key={r.id} to={`/restaurants/r/${r.id}`} className="ox-info-card">
                    {cover ? (
                      <img src={cover} alt="" className="ox-info-card-cover" loading="lazy" />
                    ) : (
                      <div className="ox-info-card-cover ox-info-card-cover-placeholder" aria-hidden="true">
                        <span>🚚</span>
                      </div>
                    )}
                    <div className="ox-info-card-body">
                      <h3>{r.display_name}</h3>
                      {r.is_verified && (
                        <span className="ox-info-tag">{t('foodTrucks.card.verified')}</span>
                      )}
                      {(r.cuisine_tags || []).length > 0 && (
                        <div className="ox-info-chips">
                          {(r.cuisine_tags || []).slice(0, 3).map((tag) => (
                            <span key={tag} className="ox-info-chip">{tag}</span>
                          ))}
                        </div>
                      )}
                      {Number(r.review_count) > 0 && (
                        <span className="ox-info-card-meta">
                          ★ {Number(r.avg_rating || 0).toFixed(1)} ({Number(r.review_count)})
                        </span>
                      )}
                      {cityLine && <span className="ox-info-card-meta">{cityLine}</span>}
                      {notOrderable && (
                        <span className="ox-info-tag">{t('foodTrucks.card.notAcceptingOrders')}</span>
                      )}
                      <span className="ox-info-card-cta">{t('foodTrucks.card.viewMenu')} <span aria-hidden="true" className="ox-info-arrow">→</span></span>
                    </div>
                  </Link>
                );
              })}
            </div>
            {loadMoreError && (
              <p className="ox-info-status" role="alert">{t('foodTrucks.loadMoreError')}</p>
            )}
            {pagination.hasMore && (
              <button
                type="button"
                className="ox-info-load-more"
                disabled={loadingMore}
                onClick={() => load({ q: submittedQuery, offset: pagination.nextOffset }, { reset: false })}
              >
                {loadingMore ? t('foodTrucks.loadingMore') : t('foodTrucks.loadMore')}
              </button>
            )}
          </>
        )}

        <div className="ox-info-panel ox-info-section">
          <h2>{t('foodTrucks.ownerTitle')}</h2>
          <p>{t('foodTrucks.ownerBody')}</p>
          <div className="ox-info-actions">
            <Link className="ox-info-btn primary" to="/business-hub">{t('foodTrucks.ownerCta')}</Link>
            <Link className="ox-info-btn" to="/food">{t('foodTrucks.browseFood')}</Link>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
