import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import AuditQueuePager from '../../lib/AuditQueuePager';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { adminMoney as formatMoney, adminStatusTone } from './restaurantAdminMoney';
import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminQueues.css';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';

const TABS = ['requested', 'approved', 'processing', 'completed', 'failed', 'rejected'];
const PAGE_SIZE = 50;

export default function RestaurantPayouts() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('requested');
  const [offset, setOffset] = useState(0);
  const [actionError, setError] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const { data, loading, error: readError, reload: load } = useAbortableFetch(async (signal) => {
    const response = await adminApi.get('/admin/restaurant-payouts', { signal, params: { status: tab, limit: PAGE_SIZE, offset } });
    if (!Array.isArray(response.data?.payouts) || !Number.isSafeInteger(Number(response.data?.total))) throw new Error(t('common.sectionLoadFailed'));
    return { scope: tab, offset, payouts: response.data.payouts, total: Number(response.data.total) };
  }, [tab, offset, t]);
  const scopeMatches = data?.scope === tab && data?.offset === offset;
  const payouts = scopeMatches ? data.payouts : [];
  const total = scopeMatches ? data.total : 0;
  const error = readError ? (readError.message || t('common.sectionLoadFailed')) : actionError;
  useEffect(() => {
    if (!loading && scopeMatches && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE);
  }, [loading, scopeMatches, total, offset]);
  const act = async (payout, action) => {
    setBusyId(payout.id);
    setError('');
    try {
      let body = {};
      if (action === 'approve') {
        // ADM-113: single-admin approval moves arbitrary sums via Stripe
        // Transfer; the approver must prove a fresh step-up challenge.
        // Auth audit item 6: the server binds the challenge to this
        // payout's amount, so the issue call must name the payout.
        const challengeResponse = await adminApi.post('/admin/restaurant-payouts/stepup-challenges', { payoutId: payout.id });
        const challengeId = challengeResponse.data?.challenge?.id;
        if (!challengeId) throw new Error(t('restaurantPayouts.stepupFailed'));
        const code = await requestStepUpCode({ body: t('restaurantPayouts.stepupPrompt') });
        if (!code || !code.trim()) throw new Error(t('restaurantPayouts.stepupRequired'));
        body = { stepupChallengeId: challengeId, stepupCode: code.trim() };
      }
      // Finding 47: the approve POST carries a per-approval
      // Idempotency-Key so a retried approval replays instead of
      // re-entering the dual-approval gate.
      const { data } = await adminApi.post(`/admin/restaurant-payouts/${payout.id}/${action}`, body, {
        headers: action === 'approve' ? { 'Idempotency-Key': `restaurant-payout-approve-${payout.id}` } : {},
      });
      setConfirm(null);
      // ADM-016: above-threshold payouts queue for a second admin (202)
      // instead of executing immediately.
      if (data?.code === 'money_movement_pending_approval') {
        setNotice(t('restaurantPayouts.pendingApproval'));
      } else {
        setNotice('');
      }
      await load();
    } catch (err) {
      setError(err?.response?.data?.error?.message || err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="food-experience food-experience--admin admin-restaurant-queues admin-experience-stack">
      <h1 className="admin-experience-heading">
        {t('restaurantPayouts.title', 'Restaurant wallet payouts')}
      </h1>
      <p className="admin-experience-muted">
        {t('restaurantPayouts.subtitleQueued')}
      </p>

      <div className="admin-experience-toolbar admin-queue-filters">
        {TABS.map((key) => (
          <button
            key={key}
            type="button" aria-pressed={tab === key}
            onClick={() => { setTab(key); setOffset(0); setError(''); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${tab === key ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray hover:bg-surf-slate-700'}`}
          >
            {t(`restaurantPayouts.tab.${key}`, key)}
          </button>
        ))}
      </div>

      {(loading || !scopeMatches && !error) && <p role="status" className="text-fg-gray-muted">{t('common.loading', 'Loading…')}</p>}
      {error && <AdminErrorState message={error} onRetry={load} />}
      {notice && (
        <div className="mb-4 rounded border border-line-amber-500/65 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber">
          {notice}
        </div>
      )}
      {!loading && scopeMatches && !error && payouts.length === 0 && (
        <p className="text-fg-gray-muted">{t('restaurantPayouts.empty', 'No payouts in this state.')}</p>
      )}

      {!loading && scopeMatches && !error && payouts.length > 0 && (
        <div className="admin-experience-stack admin-experience-queue">
          {payouts.map((p) => (
            <div key={p.id} className="admin-experience-panel admin-queue-row">
              <div>
                <p className="admin-queue-identity">{p.restaurant_name || `#${p.restaurant_id}`} <span className="admin-experience-muted"><bdi>#{p.id}</bdi></span></p>
                <span className="admin-experience-status" data-tone={adminStatusTone(p.status || tab)}>{t(`restaurantPayouts.tab.${p.status || tab}`, p.status || tab)}</span>
                <p className="text-fg-gray-muted text-sm">
                  <strong className="admin-experience-amount"><bdi>{formatMoney(p.amount_cents, p.currency_code)}</bdi></strong>
                  {' · '}
                  {p.created_at ? new Date(p.created_at).toLocaleString() : ''}
                  {p.failure_reason && <span className="text-fg-red-muted"> · {p.failure_reason}</span>}
                  {p.transfer_attempts != null && Number(p.transfer_attempts) > 0 && <span className="text-fg-gray-muted"> · {t('restaurantPayouts.transferAttempts', { count: p.transfer_attempts })}</span>}
                </p>
              </div>
              {tab === 'processing' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => act(p, 'retry')}
                    disabled={busyId === p.id}
                    className="px-3 py-1.5 rounded-lg bg-solid-sky text-on-solid text-sm font-semibold hover:bg-solid-sky-hover disabled:opacity-85"
                  >
                    {t('restaurantPayouts.retry')}
                  </button>
                  <button
                    onClick={() => setConfirm({ payout: p, action: 'fail' })}
                    disabled={busyId === p.id}
                    className="px-3 py-1.5 rounded-lg bg-solid-red text-on-solid text-sm font-semibold hover:bg-solid-red-hover disabled:opacity-85"
                  >
                    {t('restaurantPayouts.fail')}
                  </button>
                </div>
              )}
              {tab === 'requested' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => setConfirm({ payout: p, action: 'approve' })}
                    disabled={busyId === p.id || formatMoney(p.amount_cents,p.currency_code) === '—'}
                    className="px-3 py-1.5 rounded-lg bg-solid-green text-on-solid text-sm font-semibold hover:bg-solid-green-hover disabled:opacity-85"
                  >
                    {t('restaurantPayouts.approve', 'Approve & pay')}
                  </button>
                  <button
                    onClick={() => setConfirm({ payout: p, action: 'reject' })}
                    disabled={busyId === p.id}
                    className="px-3 py-1.5 rounded-lg bg-surf-slate-700 text-fg-white text-sm font-semibold hover:bg-surf-slate-600 disabled:opacity-85"
                  >
                    {t('restaurantPayouts.reject', 'Reject')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && scopeMatches && !error && total > 0 && (
        <AuditQueuePager offset={offset} limit={PAGE_SIZE} total={total} busy={loading || !!busyId} onChange={setOffset} />
      )}

      {confirm && (
        <ConfirmDialog
          open
          title={confirm.action === 'approve'
            ? t('restaurantPayouts.confirmApproveTitle')
            : confirm.action === 'fail'
              ? t('restaurantPayouts.confirmFailTitle')
              : t('restaurantPayouts.confirmRejectTitle')}
          message={<><strong>{confirm.payout.restaurant_name || `#${confirm.payout.restaurant_id}`} · <bdi>#{confirm.payout.id}</bdi></strong><p>{confirm.action === 'approve'
            ? t('restaurantPayouts.confirmApproveBodyQueued', { amount: formatMoney(confirm.payout.amount_cents, confirm.payout.currency_code) })
            : confirm.action === 'fail'
              ? t('restaurantPayouts.confirmFailBody')
              : t('restaurantPayouts.confirmRejectBody')}</p></>}
          confirmLabel={confirm.action === 'approve'
            ? t('restaurantPayouts.approve')
            : confirm.action === 'fail'
              ? t('restaurantPayouts.fail')
              : t('restaurantPayouts.reject')}
          confirmDisabled={confirm.action === 'approve' && formatMoney(confirm.payout.amount_cents,confirm.payout.currency_code) === '—'}
          onConfirm={() => act(confirm.payout, confirm.action)}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
