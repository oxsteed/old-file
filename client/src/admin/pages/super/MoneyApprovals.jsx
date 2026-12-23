import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import AuditQueuePager from '../../lib/AuditQueuePager';
import adminApi from '../../../lib/adminApi';
import { useAuth } from '../../../hooks/useAuth';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';

/**
 * MoneyApprovals — dual-approval (maker-checker) queue for money movements.
 *
 * ADM-016: money movements at or above the configured threshold are queued
 * here instead of executing on a single admin's approval. A DIFFERENT admin
 * reviews each request and approves (fresh step-up challenge required, money
 * moves on approval) or rejects with a reason. Self-approval is blocked
 * server-side; the approve button is also disabled client-side for the
 * requester's own rows.
 */

const MOVEMENT_TYPE_LABELS = {
  food_refund: 'adminOpsAudit.foodRefund',
  agent_food_refund: 'adminOpsAudit.foodRefund',
  job_refund: 'adminMoneyApprovals.typeJobRefund',
  marketplace_refund: 'adminMoneyApprovals.typeMarketplaceRefund',
  dispute_refund: 'adminMoneyApprovals.typeDisputeRefund',
  restaurant_payout: 'adminMoneyApprovals.typeRestaurantPayout',
  restaurant_credit_funding_verify: 'adminMoneyApprovals.typeRestaurantCreditFundingVerify',
  invest_distribution: 'adminMoneyApprovals.typeInvestDistribution',
  affiliate_payout: 'adminMoneyApprovals.typeAffiliatePayout',
  fee_config_change: 'adminMoneyApprovals.typeFeeConfig',
  funding_instructions_change: 'adminMoneyApprovals.typeFundingInstructionsChange',
  restaurant_credit_approval: 'adminMoneyApprovals.typeRestaurantCreditApproval',
  restaurant_payout_connect: 'adminMoneyApprovals.typeRestaurantPayoutConnect',
  restaurant_payout_disconnect: 'adminMoneyApprovals.typeRestaurantPayoutDisconnect',
};

// These queue with a 1-cent placeholder amount (they move no money
// themselves), so the amount column must not render it.
const NO_AMOUNT_MOVEMENT_TYPES = new Set([
  'fee_config_change',
  'funding_instructions_change',
  'restaurant_credit_approval',
  'restaurant_payout_connect',
  'restaurant_payout_disconnect',
]);

function formatMoney(cents, currency) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
    }).format(n / 100);
  } catch {
    return `${(n / 100).toFixed(2)} ${currency || 'USD'}`;
  }
}

function formatDateTime(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return String(value);
  }
}

export default function MoneyApprovals() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const { data } = await adminApi.get('/admin/money-approvals', { params: { limit: 50, offset } });
      setApprovals(data?.approvals || []);
      setTotal(Number(data?.total || 0));
      if (offset && !data?.approvals?.length) setOffset(Math.max(0, offset - 50));
    } catch (err) {
      setLoadError(err.response?.data?.error || err.message || t('adminMoneyApprovals.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, offset]);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (approval) => {
    setNotice('');
    setBusyId(approval.id);
    try {
      // The checker re-authenticates at the moment money moves.
      let challengeId;
      try {
        const { data } = await adminApi.post('/admin/stepup-challenges/money-approval', {
          approvalId: approval.id,
        });
        challengeId = data?.challenge?.id;
      } catch (err) {
        throw new Error(t('adminMoneyApprovals.stepupFailed'));
      }
      if (!challengeId) throw new Error(t('adminMoneyApprovals.stepupFailed'));
      const code = await requestStepUpCode({ body: t('adminMoneyApprovals.stepupPrompt') });
      if (!code || !code.trim()) throw new Error(t('adminMoneyApprovals.stepupRequired'));
      await adminApi.post(`/admin/money-approvals/${approval.id}/approve`, {
        stepupChallengeId: challengeId,
        stepupCode: code.trim(),
      });
      setNotice(t('adminMoneyApprovals.approved'));
      await load();
    } catch (err) {
      setLoadError(err.response?.data?.error || err.message || t('adminMoneyApprovals.approveFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (approval) => {
    setNotice('');
    const reason = window.prompt(t('adminMoneyApprovals.rejectReasonPrompt'));
    if (reason === null) return;
    if (!reason.trim()) {
      setLoadError(t('adminMoneyApprovals.rejectReasonRequired'));
      return;
    }
    setBusyId(approval.id);
    try {
      await adminApi.post(`/admin/money-approvals/${approval.id}/reject`, { reason: reason.trim() });
      setNotice(t('adminMoneyApprovals.rejected'));
      await load();
    } catch (err) {
      setLoadError(err.response?.data?.error || err.message || t('adminMoneyApprovals.rejectFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const isOwn = (approval) => user?.id && String(approval.requestedBy) === String(user.id);

  return (
    <div className="p-8 max-w-6xl">
      <div className="flex items-start justify-between mb-2">
        <div>
          <h1 className="text-2xl font-bold text-fg-white flex items-center gap-2">
            <ShieldCheck className="text-fg-emerald-muted" size={24} />
            {t('adminMoneyApprovals.title')}
          </h1>
          <p className="text-fg-gray-muted text-sm mt-1">{t('adminMoneyApprovals.subtitle')}</p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-2 rounded border border-line-gray-600 px-3 py-2 text-sm text-fg-gray hover:bg-surf-gray-700 disabled:opacity-85"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          {t('adminMoneyApprovals.refresh')}
        </button>
      </div>

      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">
          <CheckCircle2 size={16} /> {notice}
        </div>
      )}
      {loadError && (
        <div className="mb-4 flex items-center gap-2 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          <AlertTriangle size={16} /> {loadError}
        </div>
      )}

      {loading ? (
        <p className="text-fg-gray-muted py-8 text-center">{t('adminMoneyApprovals.loading')}</p>
      ) : approvals.length === 0 ? (
        <div className="rounded border border-line-gray-700 bg-surf-gray-800/50 px-6 py-10 text-center text-fg-gray-muted">
          {t('adminMoneyApprovals.empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded border border-line-gray-700">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-surf-gray-800/80 text-left text-fg-gray">
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.type')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.subject')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.reason')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.reference')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.amount')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.requestedBy')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.requestedAt')}</th>
                <th className="px-4 py-3 font-medium">{t('adminMoneyApprovals.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {approvals.map((approval) => {
                const own = isOwn(approval);
                const busy = busyId === approval.id;
                return (
                  <tr key={approval.id} className="border-t border-line-gray-700/86 text-fg-gray-strong">
                    <td className="px-4 py-3">
                      {MOVEMENT_TYPE_LABELS[approval.movementType]
                        ? t(MOVEMENT_TYPE_LABELS[approval.movementType])
                        : approval.movementType}
                    </td>
                    <td className="px-4 py-3 text-sm">{approval.resolvedSubject || t('adminMoneyApprovals.subjectUnknown')}{approval.subjectStatus ? ` (${approval.subjectStatus})` : ''}</td>
                    <td className="px-4 py-3 text-sm text-fg-gray">{approval.movementReason || '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs">{approval.referenceKey}</td>
                    <td className="px-4 py-3 font-semibold text-fg-white">
                      {NO_AMOUNT_MOVEMENT_TYPES.has(approval.movementType)
                        ? '—'
                        : formatMoney(approval.amountCents, approval.currencyCode)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs">{approval.requestedBy}</span>
                      {own && (
                        <span className="ml-2 rounded bg-amber-500/20 px-2 py-0.5 text-xs text-fg-amber">
                          {t('adminMoneyApprovals.ownRequest')}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-fg-gray-muted">{formatDateTime(approval.requestedAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleApprove(approval)}
                          disabled={busy || own}
                          title={own ? t('adminMoneyApprovals.cannotApproveOwn') : undefined}
                          className="flex items-center gap-1 rounded bg-solid-emerald px-3 py-1.5 text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
                        >
                          <CheckCircle2 size={14} /> {t('adminMoneyApprovals.approve')}
                        </button>
                        <button
                          onClick={() => handleReject(approval)}
                          disabled={busy}
                          className="flex items-center gap-1 rounded border border-line-red-500/85 px-3 py-1.5 text-fg-red hover:bg-red-500/10 disabled:opacity-85"
                        >
                          <XCircle size={14} /> {t('adminMoneyApprovals.reject')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs text-fg-gray-muted">{t('adminMoneyApprovals.thresholdNote')}</p>
      <AuditQueuePager offset={offset} limit={50} total={total} busy={loading || !!busyId} onChange={setOffset} />
    </div>
  );
}
