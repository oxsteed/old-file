import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import RsdPager, { serverErrorMessage } from '../lib/RsdPager';
import { adminDateTime } from '../lib/formatters';
import { restaurantCaseStatusLabel, restaurantCaseStatusTone, restaurantOwnerLabel } from '../lib/restaurantAdminPresentation';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminOperations.css';

// Admin restaurant support queue (finding 7): list with filters, total, and
// pager. Detail lives at /admin/restaurants/support/cases/:caseId.
const PAGE_LIMIT = 50;

export default function RestaurantSupport() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [ownerType, setOwnerType] = useState('');
  const [restaurantId, setRestaurantId] = useState(searchParams.get('restaurantId') || '');
  const [offset, setOffset] = useState(0);

  const scopeKey = JSON.stringify([status, ownerType, restaurantId, offset]);
  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/restaurants/support/cases', {
      signal,
      timeout: 15000,
      params: {
        ...(status ? { status } : {}),
        ...(ownerType ? { ownerType } : {}),
        ...(restaurantId ? { restaurantId } : {}),
        limit: PAGE_LIMIT,
        offset,
      },
    });
    if (!Array.isArray(body?.cases)) throw new Error(t('adminRestaurantSupport.loadFailed'));
    return { scopeKey, cases: body.cases, total: body.total };
  }, [status, ownerType, restaurantId, offset]);

  const scoped = data?.scopeKey === scopeKey ? data : null;
  const cases = scoped?.cases || [];
  const total = scoped?.total;
  const awaitingScope = loading || (!scoped && !loadError);

  const applyFilter = (setter) => (event) => {
    setter(event.target.value);
    setOffset(0);
  };

  return (
    <div className="food-experience food-experience--admin restaurant-admin-operations p-6">
      <h1 className="admin-experience-heading">{t('adminRestaurantSupport.title')}</h1>
      <p className="mb-4 admin-experience-muted">{t('adminRestaurantSupport.subtitle')}</p>

      <div className="mb-4 admin-experience-panel admin-experience-filters">
        <select aria-label={t('adminRestaurantSupport.statusLabel')} value={status} onChange={applyFilter(setStatus)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
          <option value="">{t('adminRestaurantSupport.allStatuses')}</option>
          {['new', 'awaiting_restaurant', 'awaiting_customer', 'awaiting_oxsteed', 'investigating', 'resolution_offered', 'resolved', 'closed', 'reopened', 'escalated'].map((value) => (
            <option key={value} value={value}>{restaurantCaseStatusLabel(t,value)}</option>
          ))}
        </select>
        <select aria-label={t('adminRestaurantSupport.ownerLabel')} value={ownerType} onChange={applyFilter(setOwnerType)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
          <option value="">{t('adminRestaurantSupport.allOwners')}</option>
          {['restaurant', 'oxsteed', 'runner', 'shared'].map((value) => (
            <option key={value} value={value}>{restaurantOwnerLabel(t,value)}</option>
          ))}
        </select>
        <input
          aria-label={t('adminRestaurantSupport.restaurantIdPlaceholder')}
          value={restaurantId}
          onChange={applyFilter(setRestaurantId)}
          placeholder={t('adminRestaurantSupport.restaurantIdPlaceholder')}
          inputMode="numeric"
          className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
        />
      </div>

      {awaitingScope && <p role="status" className="admin-experience-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={serverErrorMessage(loadError, t('adminRestaurantSupport.loadFailed'))} onRetry={reload} />
      )}
      {!awaitingScope && !loadError && cases.length === 0 && (
        <p className="text-fg-gray-muted">{t('adminRestaurantSupport.empty')}</p>
      )}
      {!awaitingScope && !loadError && cases.length > 0 && (
        <div className="space-y-3">
          {cases.map((supportCase) => (
            <Link
              key={supportCase.id}
              to={`/admin/restaurants/support/cases/${supportCase.id}`}
              className="admin-experience-panel admin-support-row"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-fg-white">{supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}</span>
                <span className="admin-experience-toolbar"><span className="admin-experience-status" data-tone={restaurantCaseStatusTone(supportCase.status)}>{restaurantCaseStatusLabel(t,supportCase.status)}</span><span className="admin-experience-muted">{restaurantOwnerLabel(t,supportCase.owner_type)}</span></span>
              </div>
              <p className="mt-1 text-sm text-fg-gray-muted">
                {supportCase.restaurant_name || t('adminRestaurantSupport.restaurant', { id: supportCase.restaurant_id })}
                {supportCase.customer_email ? ` · ${supportCase.customer_email}` : ''}
              </p>
              <p className="mt-1 text-xs text-fg-gray-muted">{adminDateTime(supportCase.created_at)}</p>
            </Link>
          ))}
        </div>
      )}
      {!awaitingScope && !loadError && total != null && (
        <RsdPager offset={offset} limit={PAGE_LIMIT} total={total} onPage={setOffset} />
      )}
    </div>
  );
}
