import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { requestStepupChallengeCode, AdminActionDialog, useCreditDialog } from './oxsteedCredit/shared';
import { formatCreditDateTime } from '../../../lib/creditDateTime';

import { adminMoney as money } from './restaurantAdminMoney';
import {reservePricingText} from '../../../pages/food/restaurantReservePricingText';

export default function CreditFundingSubmissionsSection() {
  const { t,i18n } = useTranslation();
  const pricingText=reservePricingText(i18n.language);
  const [transferTimes,setTransferTimes]=useState({});
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [openingId,setOpeningId]=useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.get('/food/admin/credit-funding/submissions');
      if (!Array.isArray(response.data?.submissions)) throw new Error(t('adminCreditFundingLoadFailed'));
      setItems(response.data.submissions);
    } catch (err) {
      setError(err?.response?.data?.message || t('adminCreditFundingLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const openProof = async (submission) => {
    // Open in the click gesture so a slow authorized read cannot be blocked
    // by popup policies; detach opener before navigating to the signed URL.
    const tab=window.open('about:blank','_blank');
    if(!tab){window.alert(t('adminCreditFundingProofOpenFailed','Could not open payment proof. Try again.'));return;}
    tab.opener=null;
    setOpeningId(submission.id);
    try {
      const {data}=await adminApi.get(`/food/admin/credit-funding/submissions/${submission.id}/proof`);
      const url=new URL(data?.url,window.location.origin);
      if(!data?.url||!['https:','http:'].includes(url.protocol)) throw new Error('Invalid proof download');
      tab.location.replace(url.href);
    } catch(err) {
      tab.close();
      window.alert(err?.response?.data?.message||err?.response?.data?.error||t('adminCreditFundingProofOpenFailed','Could not open payment proof. Try again.'));
    } finally {setOpeningId(null);}
  };

  const queueApprove = async (submission) => {
    const raw=transferTimes[submission.id];
    if(submission.fundingQuoteId&&(!raw||!Number.isFinite(Date.parse(raw))))return;
    const transferEvidence=submission.fundingQuoteId?{reviewedTransferAt:new Date(raw).toISOString()}:{};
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
        { approve: true, ...stepup,...transferEvidence },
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
        <div role="status" className="flex justify-center py-12 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div>
      ) : error ? null : !items.length ? (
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
                  {submission.fundingQuoteId&&<div data-track-private className="mt-2 text-sm space-y-1">
                   <p><bdi>{submission.fundingQuoteId}</bdi> · {pricingText.fee}: {money(submission.feeCents,submission.currencyCode)} · {pricingText.net}: {money(submission.issuableCents,submission.currencyCode)}</p>
                   <p>{pricingText.quoteUntil}: <bdi>{submission.quoteExpiresAt}</bdi></p><label>{pricingText.transferTime}<input value={transferTimes[submission.id]||''} onChange={e=>setTransferTimes(old=>({...old,[submission.id]:e.target.value}))} placeholder="2027-01-01T12:00:00Z" /></label>
                  </div>}
                  {submission.proofStatus==='available' && <button type="button" disabled={openingId!==null} onClick={()=>openProof(submission)} className="mt-2 text-sm font-semibold underline">{t('adminCreditFundingOpenProof','Open payment proof')}</button>}
                  {['legacy_unverified','unavailable'].includes(submission.proofStatus) && <p role="status" className="mt-2 text-xs text-fg-red-muted">{t('adminCreditFundingProofUnavailable','Proof unavailable. Ask the restaurant to submit the original file again.')}</p>}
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
                    disabled={busyId === submission.id||Boolean(submission.fundingQuoteId&&!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(transferTimes[submission.id]||''))}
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