import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { serverErrorMessage } from '../lib/RsdPager';
import { tenantInitial } from '../../components/TenantIdentity';

// Admin restaurant detail (finding 20): suspend and verify, reusing the
// tombstone suspension. Restore lands on paused, never active, so a
// suspended restaurant never silently re-lists; the owner re-activates it.
export default function AdminRestaurantDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);
  const activeId = useRef(id); activeId.current = id;
  useEffect(() => { setConfirm(null); setActionError(''); setNotice(''); setBusy(false); }, [id]);

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get(`/admin/restaurants/${id}`, { signal, timeout: 15000 });
    return body;
  }, [id]);

  const restaurant = data?.restaurant && String(data.restaurant.id) === String(id) ? data.restaurant : null;

  const runAction = async (path, body, successKey) => {
    if (activeId.current !== id || !restaurant || loading || loadError) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const response = await adminApi.post(`/admin/restaurants/${id}${path}`, body);
      if (activeId.current !== id) return;
      setNotice(t(response?.status === 202 ? 'adminRestaurantDetail.verifyQueued' : successKey));
      reload();
    } catch (err) {
      if (activeId.current === id) setActionError(serverErrorMessage(err, t('adminRestaurantDetail.actionFailed')));
    } finally {
      if (activeId.current === id) setBusy(false);
    }
  };

  return (
    <div className="food-experience food-experience--admin afood-page afood-adminrestaurantdetail admin-experience-stack">
      <Link to="/admin/restaurants" className="text-sm text-fg-orange-muted hover:underline">
        {t('adminRestaurantDetail.backToList')}
      </Link>
      {loading && <p role="status" className="admin-experience-panel afood-loading">{t('common.loading')}</p>}
      {loadError && !loading && (
        <div className="mt-4">
          <AdminErrorState message={serverErrorMessage(loadError, t('adminRestaurantDetail.loadFailed'))} onRetry={reload} />
        </div>
      )}
      {!loading && !loadError && !restaurant && (
        <p className="mt-4 text-fg-gray-muted">{t('adminRestaurantDetail.empty')}</p>
      )}
      {!loading && !loadError && restaurant && (
        <div className="mt-4 space-y-6">
          <div className="admin-experience-panel">
            <div className="afood-restaurant-identity">
              {restaurant.logo_url ? <img className="afood-tenant-initial" src={restaurant.logo_url} alt="" /> : <span className="afood-tenant-initial" aria-hidden="true">{tenantInitial(restaurant.display_name)}</span>}
              <div><h1 className="admin-experience-heading">{restaurant.display_name}</h1>
            <p className="mt-1 text-sm text-fg-gray-muted">
              <span className="admin-experience-status" data-tone={restaurant.status === 'active' ? 'ok' : restaurant.status === 'suspended' ? 'error' : 'pending'}>{restaurant.status}</span>{' '}<span className="admin-experience-status" data-tone={restaurant.is_verified ? 'ok' : 'info'}>{restaurant.is_verified ? t('adminRestaurantDetail.verified') : t('adminRestaurantDetail.unverified')}</span>
              {` · ${t('adminRestaurantDetail.business', { name: restaurant.business_name })}`}
            </p>
            <p className="mt-1 text-sm text-fg-gray-muted">
              {restaurant.address_city || ''}
              {restaurant.address_state ? `, ${restaurant.address_state}` : ''}
              {` · ${restaurant.currency_code || ''}`}
            </p>
            </div></div>
            <div className="afood-summary-grid"><p className="afood-metric">
              {t('adminRestaurantDetail.supportCounts', { open: data?.support?.open_cases ?? 0, total: data?.support?.total ?? 0 })}
            </p><p className="afood-metric">{t('adminBusiness360.restaurants.walletCount', { count: data?.wallets?.wallets ?? 0 })}</p></div>
          </div>

          {actionError && (
            <div role="alert" className="rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</div>
          )}
          {notice && (
            <div role="status" className="rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</div>
          )}

          <section className="admin-experience-panel">
            <h2 className="mb-3 font-semibold text-fg-white">{t('adminRestaurantDetail.actionsTitle')}</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || restaurant.status === 'suspended'} onClick={() => setConfirm({ restaurantId: id, path: '/suspend', title: t('adminRestaurantDetail.suspend'), body: {}, success: 'adminRestaurantDetail.suspended' })} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold text-fg-gray-strong">
                {t('adminRestaurantDetail.suspend')}
              </button>
              <button type="button" disabled={busy || restaurant.status !== 'suspended'} onClick={() => setConfirm({ restaurantId: id, path: '/restore', title: t('adminRestaurantDetail.restore'), body: {}, success: 'adminRestaurantDetail.restored' })} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold text-fg-gray-strong">
                {t('adminRestaurantDetail.restore')}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirm({ restaurantId: id, path: '/verify', title: t(restaurant.is_verified ? 'adminRestaurantDetail.unverify' : 'adminRestaurantDetail.verify'), body: { verified: !restaurant.is_verified }, success: 'adminRestaurantDetail.verifyDone' })} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold text-fg-gray-strong">
                {restaurant.is_verified ? t('adminRestaurantDetail.unverify') : t('adminRestaurantDetail.verify')}
              </button>
            </div>
            <p className="mt-2 text-xs text-fg-gray-muted">{t('adminRestaurantDetail.restoreNote')}</p>
            <p className="mt-1 text-xs text-fg-gray-muted">{t('adminRestaurantDetail.suspendNote')}</p>
          </section>

          <section className="admin-experience-panel">
            <h2 className="mb-3 font-semibold text-fg-white">{t('adminRestaurantDetail.relatedTitle')}</h2>
            <div className="flex flex-wrap gap-4 text-sm">
              <Link to={`/admin/restaurants/support?restaurantId=${restaurant.id}`} className="text-fg-orange-muted hover:underline">
                {t('adminRestaurantDetail.supportLink')}
              </Link>
              <Link to={`/admin/super/business-audit?restaurantId=${restaurant.id}`} className="text-fg-orange-muted hover:underline">
                {t('adminRestaurantDetail.auditLink')}
              </Link>
              <Link to={`/admin/super/restaurant-analytics?restaurantId=${restaurant.id}`} className="text-fg-orange-muted hover:underline">
                {t('adminRestaurantDetail.analyticsLink')}
              </Link>
            </div>
          </section>
        </div>
      )}
      {confirm && confirm.restaurantId === id && restaurant && !loading && !loadError && (
        <ConfirmDialog
          open
          title={confirm.title}
          message={t('adminRestaurantDetail.confirmAction')}
          confirmLabel={confirm.title}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            setConfirm(null);
            await runAction(confirm.path, confirm.body, confirm.success);
          }}
        />
      )}
    </div>
  );
}
