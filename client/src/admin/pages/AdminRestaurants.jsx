import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import RsdPager, { serverErrorMessage } from '../lib/RsdPager';

// Admin restaurant list (finding 20): the food_restaurants entity finally
// has a list surface with search, status and verification filters, a total,
// and a pager. Detail, suspend, verify, and restore live on the detail page.
const PAGE_LIMIT = 25;

export default function AdminRestaurants() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [verified, setVerified] = useState('');
  const [offset, setOffset] = useState(0);

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/restaurants', {
      signal,
      timeout: 15000,
      params: {
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
        ...(verified ? { verified } : {}),
        limit: PAGE_LIMIT,
        offset,
      },
    });
    return { restaurants: body?.restaurants || [], total: body?.total ?? 0 };
  }, [search, status, verified, offset]);

  const restaurants = data?.restaurants || [];
  const total = data?.total ?? 0;
  const applyFilter = (setter) => (event) => {
    setter(event.target.value);
    setOffset(0);
  };

  return (
    <div className="food-experience food-experience--admin afood-page afood-adminrestaurants admin-experience-stack">
      <h1 className="admin-experience-heading">{t('adminRestaurants.title')}</h1>
      <p className="admin-experience-muted">{t('adminRestaurants.subtitle')}</p>

      <div className="admin-experience-panel admin-experience-filters afood-filter">
        <input
          value={search}
          onChange={applyFilter(setSearch)}
          placeholder={t('adminRestaurants.searchPlaceholder')} aria-label={t('adminRestaurants.searchPlaceholder')}
          className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
        />
        <select aria-label={t('adminRestaurants.allStatuses')} value={status} onChange={applyFilter(setStatus)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
          <option value="">{t('adminRestaurants.allStatuses')}</option>
          {['draft', 'active', 'paused', 'suspended'].map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
        <select aria-label={t('adminRestaurants.allVerified')} value={verified} onChange={applyFilter(setVerified)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
          <option value="">{t('adminRestaurants.allVerified')}</option>
          <option value="true">{t('adminRestaurants.verifiedOnly')}</option>
          <option value="false">{t('adminRestaurants.unverifiedOnly')}</option>
        </select>
      </div>

      {loading && <p role="status" className="admin-experience-panel afood-loading">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={serverErrorMessage(loadError, t('adminRestaurants.loadFailed'))} onRetry={reload} />
      )}
      {!loading && !loadError && restaurants.length === 0 && (
        <p className="admin-experience-panel afood-empty">{t('adminRestaurants.empty')}</p>
      )}
      {!loading && !loadError && restaurants.length > 0 && (
        <div className="admin-experience-stack">
          {restaurants.map((restaurant) => (
            <Link
              key={restaurant.id}
              to={`/admin/restaurants/${restaurant.id}`}
              className="admin-experience-panel afood-restaurant-record"
            >
              <div className="afood-restaurant-identity">
                <span className="afood-tenant-initial" aria-hidden="true">{Array.from(restaurant.display_name || '')[0]?.toUpperCase()}</span>
                <div><strong><bdi>{restaurant.display_name}</bdi></strong><p className="admin-experience-muted">{restaurant.business_name}{restaurant.address_city ? ` · ${restaurant.address_city}` : ''}{restaurant.address_state ? `, ${restaurant.address_state}` : ''}</p></div>
              </div>
              <span className="admin-experience-status" data-tone={restaurant.status === 'active' ? 'ok' : restaurant.status === 'suspended' ? 'error' : 'pending'}>{restaurant.status}</span>
              <span className="admin-experience-status" data-tone={restaurant.is_verified ? 'ok' : 'info'}>{restaurant.is_verified ? t('adminRestaurants.verified') : t('adminRestaurants.unverified')}</span>
              <span className="admin-experience-muted">{t('adminRestaurants.openCases', { count: restaurant.open_support_cases ?? 0 })}</span>
              <span className="admin-experience-muted">{restaurant.currency_code || '—'}</span>
            </Link>
          ))}
        </div>
      )}
      {!loading && !loadError && (
        <RsdPager offset={offset} limit={PAGE_LIMIT} total={total} onPage={setOffset} />
      )}
    </div>
  );
}
