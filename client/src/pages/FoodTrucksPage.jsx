import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { listFoodRestaurantsPage } from '../api/food';
import { RestaurantCard, SkeletonCard } from './food/FoodHomePage';
import { Truck, Search, ArrowRight } from 'lucide-react';

const PAGE_SIZE = 30;
const FOOD_TRUCK_SUBTYPE = 'Food Truck';

/** Food Truck Directory: every listed restaurant whose business subtype is
    'Food Truck', via the public restaurant list's subtype filter (D-1779). */
export default function FoodTrucksPage() {
  const { t, i18n } = useTranslation();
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
      <div className="food-experience rd-page rd-trucks">
        <div className="rd-truck-hero">
          <div>
            <p className="rd-eyebrow"><Truck size={18} aria-hidden="true" />{t('foodTrucks.kicker')}</p>
            <h1>{t('foodTrucks.title')}</h1>
            <p>{t('foodTrucks.lead')}</p>
            <Link className="fd-btn fd-btn-secondary" to="/restaurants">{t('foodTrucks.emptyBrowseFood')}<ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div className="rd-truck-art" aria-hidden="true"><Truck size={92} strokeWidth={1.2} /></div>
        </div>
        <div className="rd-truck-content">
          <form className="fd-home-searchbar rd-truck-search" onSubmit={onSearch} role="search">
            <Search size={20} aria-hidden="true" />
            <input id="food-trucks-search" type="search" aria-label={t('foodTrucks.searchLabel')} value={query}
              onChange={(event) => setQuery(event.target.value)} placeholder={t('foodTrucks.searchPlaceholder')} />
            <button type="submit" className="fd-btn">{t('foodTrucks.searchButton')}</button>
          </form>
          {loading ? (
            <><p className="sr-only" role="status">{t('foodTrucks.loading')}</p><div className="fd-grid" aria-hidden="true">{Array.from({length: 4}).map((_, i) => <SkeletonCard key={i} />)}</div></>
          ) : error ? (
            <div className="fd-home-empty" role="alert">
              <h2 className="fd-home-empty-title">{t('foodTrucks.errorTitle')}</h2>
              <p className="fd-home-empty-sub">{t('foodTrucks.errorBody')}</p>
              <button type="button" className="fd-btn" onClick={() => load({q: submittedQuery})}>{t('foodTrucks.errorRetry')}</button>
            </div>
          ) : trucks.length === 0 ? (
            <div className="fd-home-empty rd-empty">
              <div className="rd-empty-symbol"><Truck size={32} aria-hidden="true" /></div>
              <div><h2 className="fd-home-empty-title">{submittedQuery ? t('food.home.noResultsSearchTitle', {query: submittedQuery}) : t('foodTrucks.emptyTitle')}</h2>
              <p className="fd-home-empty-sub">{submittedQuery ? t('food.home.noResultsSearchHint') : t('foodTrucks.emptyBody')}</p>
              <div className="fd-home-empty-actions">
                {submittedQuery && <button type="button" className="fd-btn fd-btn-secondary" onClick={() => {setQuery(''); setSubmittedQuery('');}}>{t('food.home.clearSearch')}</button>}
                <Link className="fd-btn" to="/food">{t('foodTrucks.emptyBrowseFood')}</Link>
              </div></div>
            </div>
          ) : (
            <>
              <h2 className="rd-result-count" aria-live="polite">{t('foodTrucks.resultsCount', {count: pagination.total})}</h2>
              <div className="fd-grid">{trucks.map(r => <RestaurantCard key={r.id} r={r} t={t} locale={i18n.resolvedLanguage || i18n.language} truck />)}</div>
              <div className="fd-discovery-pagination">
                {loadMoreError && <p role="alert">{t('foodTrucks.loadMoreError')}</p>}
                {pagination.hasMore && <button type="button" className="fd-btn fd-btn-secondary" disabled={loadingMore} onClick={() => load({q: submittedQuery, offset: pagination.nextOffset}, {reset:false})}>{loadingMore ? t('foodTrucks.loadingMore') : t('foodTrucks.loadMore')}</button>}
              </div>
            </>
          )}
        </div>
        <section className="rd-owner-panel">
          <Truck size={32} aria-hidden="true" />
          <div><h2>{t('foodTrucks.ownerTitle')}</h2><p>{t('foodTrucks.ownerBody')}</p></div>
          <Link className="fd-btn" to="/business-hub">{t('foodTrucks.ownerCta')}</Link>
          <Link className="fd-btn fd-btn-secondary" to="/food">{t('foodTrucks.browseFood')}</Link>
        </section>
      </div>
    </PageShell>
  );
}
