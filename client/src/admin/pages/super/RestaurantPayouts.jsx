import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import AuditQueuePager from '../../lib/AuditQueuePager';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';

const TABS = ['requested', 'approved', 'processing', 'completed', 'failed', 'rejected'];
const PAGE_SIZE = 50;

function formatMoney(cents, currency) {
  const n = Number(cents || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency || ''}`;
  }
}

export default function RestaurantPayouts() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('requested');
  const [payouts, setPayouts] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const abortableFetch = useAbortableFetch();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await abortableFetch(adminApi.get('/admin/restaurant-payouts', { params: { status: tab, limit: PAGE_SIZE, offset } }));
      setPayouts(data?.payouts || []);
      const nextTotal = Number(data?.total ?? 0);
      setTotal(nextTotal);
      // An action on the last page can empty it; step back to the last
      // non-empty page instead of showing a false-empty list.
      if (nextTotal > 0 && offset >= nextTotal) {
        setOffset(Math.floor((nextTotal - 1) / PAGE_SIZE) * PAGE_SIZE);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || 'Failed to load payouts.');
    } finally {
      setLoading(false);
    }
  }, [tab, offset, abortableFetch]);

  useEffect(() => { load(); }, [load]);

  const act = async (payout, action) => {
    setBusyId(payout.id);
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
    <div className="p-6">
      <h1 className="text-fg-white text-xl font-bold mb-1">
        {t('restaurantPayouts.title', 'Restaurant wallet payouts')}
      </h1>
      <p className="text-fg-gray-muted text-sm mb-4">
        {t('restaurantPayouts.subtitleQueued')}
      </p>

      <div className="flex gap-2 mb-4">
        {TABS.map((key) => (
          <button
            key={key}
            onClick={() => { setTab(key); setOffset(0); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${tab === key ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray hover:bg-surf-slate-700'}`}
          >
            {t(`restaurantPayouts.tab.${key}`, key)}
          </button>
        ))}
      </div>

      {loading && <p className="text-fg-gray-muted">{t('common.loading', 'Loading…')}</p>}
      {error && <AdminErrorState message={error} onRetry={load} />}
      {notice && (
        <div className="mb-4 rounded border border-line-amber-500/65 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber">
          {notice}
        </div>
      )}
      {!loading && !error && payouts.length === 0 && (
        <p className="text-fg-gray-muted">{t('restaurantPayouts.empty', 'No payouts in this state.')}</p>
      )}

      {!loading && !error && payouts.length > 0 && (
        <div className="space-y-2">
          {payouts.map((p) => (
            <div key={p.id} className="bg-surf-slate-900 border border-line-slate-700 rounded-xl p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-fg-white font-semibold">{p.restaurant_name || `#${p.restaurant_id}`}</p>
                <p className="text-fg-gray-muted text-sm">
                  {formatMoney(p.amount_cents, p.currency_code)}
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
                    disabled={busyId === p.id}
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

      {!loading && !error && total > 0 && (
        <AuditQueuePager offset={offset} limit={PAGE_SIZE} total={total} busy={loading || !!busyId} onChange={setOffset} />
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.action === 'approve'
            ? t('restaurantPayouts.confirmApproveTitle')
            : confirm.action === 'fail'
              ? t('restaurantPayouts.confirmFailTitle')
              : t('restaurantPayouts.confirmRejectTitle')}
          message={confirm.action === 'approve'
            ? t('restaurantPayouts.confirmApproveBodyQueued', { amount: formatMoney(confirm.payout.amount_cents, confirm.payout.currency_code) })
            : confirm.action === 'fail'
              ? t('restaurantPayouts.confirmFailBody')
              : t('restaurantPayouts.confirmRejectBody')}
          confirmLabel={confirm.action === 'approve'
            ? t('restaurantPayouts.approve')
            : confirm.action === 'fail'
              ? t('restaurantPayouts.fail')
              : t('restaurantPayouts.reject')}
          onConfirm={() => act(confirm.payout, confirm.action)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
