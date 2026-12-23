import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { requestStepupChallengeCode, AdminActionDialog, useCreditDialog } from './oxsteedCredit/shared';
import { formatCreditDateTime } from '../../../lib/creditDateTime';

function money(cents, currency = 'USD') {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format((Number(cents) || 0) / 100);
  } catch {
    return `${((Number(cents) || 0) / 100).toFixed(2)} ${currency || 'USD'}`;
  }
}

export default function CreditFundingSubmissionsSection() {
  const { t } = useTranslation();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.get('/food/admin/credit-funding/submissions');
      setItems(response.data?.submissions || []);
    } catch (err) {
      setError(err?.response?.data?.message || t('adminCreditFundingLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const queueApprove = async (submission) => {
    setBusyId(submission.id);
    try {
      const stepup = await requestStepupChallengeCode({
        requestDialog,
        issueChallenge: async () => {
          const { data } = await adminApi.post('/food/admin/credit-funding/stepup-challenges', {
            submissionId: submission.id,
          });
          return data;
        },
        actionType: 'restaurant_credit_funding_verify',
        amountCents: submission.amountCents,
        currencyCode: submission.currencyCode || 'USD',
      });
      if (!stepup) return;
      const { data, status } = await adminApi.post(
        `/food/admin/credit-funding/submissions/${submission.id}/verify`,
        { approve: true, ...stepup },
      );
      if (status === 202 || data?.approval) {
        window.alert(t('adminCreditFundingQueued'));
      }
      await load();
    } catch (err) {
      window.alert(err?.response?.data?.message || t('adminCreditFundingVerifyFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const rejectSubmission = async (submission) => {
    const reason = window.prompt(t('adminCreditFundingRejectPrompt'));
    if (!reason || !reason.trim()) return;
    setBusyId(submission.id);
    try {
      await adminApi.post(`/food/admin/credit-funding/submissions/${submission.id}/verify`, {
        approve: false,
        rejectionReason: reason.trim(),
      });
      await load();
    } catch (err) {
      window.alert(err?.response?.data?.message || t('adminCreditFundingRejectFailed'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-orange">{t('adminCreditFundingEyebrow')}</p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCreditFundingTitle')}</h2>
          <p className="mt-1 text-sm text-fg-gray-muted">{t('adminCreditFundingDetail')}</p>
        </div>
        <button type="button" onClick={() => load()} disabled={loading} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">
          {t('common.refresh')}
        </button>
      </div>
      {error && <p className="mt-3 text-sm text-fg-red-muted" role="alert">{error}</p>}
      {loading ? (
        <div className="flex justify-center py-12 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div>
      ) : !items.length ? (
        <p className="mt-5 text-sm text-fg-gray-muted">{t('adminCreditFundingEmpty')}</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {items.map((submission) => (
            <li key={submission.id} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-semibold text-gray-900 dark:text-white">
                    {submission.restaurantName || submission.restaurantId}
                  </p>
                  <p className="mt-1 text-sm text-fg-gray dark:text-gray-400">
                    {money(submission.amountCents, submission.currencyCode)}
                    {submission.reference ? ` · ${submission.reference}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-fg-gray-muted">
                    {formatCreditDateTime(submission.createdAt, t('adminRestaurantCreditNoActivity'))}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    disabled={busyId === submission.id}
                    onClick={() => rejectSubmission(submission)}
                    className="inline-flex items-center gap-1 rounded-lg border border-line-red-500/65 px-3 py-2 text-xs font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85"
                  >
                    <XCircle size={14} /> {t('adminCreditFundingReject')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === submission.id}
                    onClick={() => queueApprove(submission)}
                    className="inline-flex items-center gap-1 rounded-lg bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85"
                  >
                    {busyId === submission.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 size={14} />}
                    {t('adminCreditFundingQueueApprove')}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} />
    </section>
  );
}