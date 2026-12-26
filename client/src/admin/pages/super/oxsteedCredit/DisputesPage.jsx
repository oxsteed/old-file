import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { localizeCreditOrderTypes, localizeCreditStatus } from '../../../../lib/creditStatus';
import {
  AdminActionDialog,
  Badge,
  CreditSubNav,
  CUSTOMER_ACCOUNT_PAGE_SIZE,
  Section,
  creditTransactionLabel,
  dateTime,
  disputeReasonLabel,
  money,
  requestStepupChallengeCode,
  useCreditDialog,
  useCreditPageState,
} from './shared';
import OxsteedCreditCustomerDetail from '../OxsteedCreditCustomerDetail';
import useDestructiveConfirm from '../../../hooks/useDestructiveConfirm';

// Server dispute SLA: OXSTEED_CREDIT_DISPUTE_SLA_HOURS (default 72h); the
// breach sweep raises a critical incident. The admin badge reads the
// server-computed slaDueAt so the display can never contradict the backend.
function disputeSlaState(slaDueAt) {
  if (!slaDueAt) return null;
  const due = new Date(slaDueAt).getTime();
  if (Number.isNaN(due)) return null;
  const msLeft = due - Date.now();
  return {
    breached: msLeft <= 0,
    nearing: msLeft > 0 && msLeft <= 24 * 3600 * 1000,
    hoursLeft: Math.max(0, Math.ceil(msLeft / 3600000)),
  };
}

// Legacy fallback for rows that predate sla_due_at: business days open.
function businessDaysOpen(openedAt) {
  if (!openedAt) return 0;
  const start = new Date(openedAt);
  if (Number.isNaN(start.getTime())) return 0;
  const end = new Date();
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  let days = 0;
  while (cursor < endDay) {
    const dayOfWeek = cursor.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) days += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function mediaPaymentLabel(referenceType, t) {
  if (referenceType === 'media_creator_tip') return t('adminMediaCreatorTip');
  if (referenceType === 'media_creator_sponsorship') return t('adminMediaCreatorSponsorship');
  if (referenceType === 'media_post_boost') return t('adminMediaPostBoost');
  return null;
}

function CreditDisputeQueue({
  disputes,
  disputeStatus,
  setDisputeStatus,
  mediaOnly,
  setMediaOnly,
  disputePagination,
  loadingMoreDisputes,
  loading,
  error,
  busy,
  downloadDisputeHistory,
  load,
  disputeResolutionDrafts,
  setDisputeResolutionDrafts,
  disputeCompensationDrafts,
  setDisputeCompensationDrafts,
  disputeProvisionalDrafts,
  setDisputeProvisionalDrafts,
  inspectDisputeCustomer,
  resolveDispute,
  resendResultsNotice,
  issueProvisionalCredit,
  disputeEvidence,
  evidenceOpenId,
  evidenceLoadingId,
  toggleDisputeEvidence,
}) {
  const { t } = useTranslation('credit');
  return <Section eyebrow="Disputes" title="Credit dispute queue" detail="Disputes preserve the original journal transaction. Filter by lifecycle state and load older cases from the server; resolve with a documented outcome and use a separate compensating refund or adjustment rather than editing history." action={<div className="flex flex-wrap items-center gap-2"><button type="button" onClick={downloadDisputeHistory} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button><label className="flex items-center gap-2 rounded-lg border border-line-orange-500/65 px-3 py-2 text-xs font-semibold text-fg-orange-strong"><input type="checkbox" checked={mediaOnly} onChange={(event) => setMediaOnly(event.target.checked)} disabled={loading || busy} className="h-4 w-4 accent-orange-500" />{t('adminMediaOnly')}</label><label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted"><span>{t('adminStatus')}</span><select aria-label={t('adminDisputeStatusFilter')} value={disputeStatus} onChange={(event) => setDisputeStatus(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400"><option value="">{t('adminAllStatuses')}</option><option value="open">{t('openStatus')}</option><option value="in_review">{t('underReviewStatus')}</option><option value="resolved_customer">{t('adminDisputeResolvedCustomer')}</option><option value="resolved_merchant">{t('adminDisputeResolvedMerchant')}</option><option value="resolved">{t('resolvedStatus')}</option><option value="rejected">{t('rejectedStatus')}</option></select></label>{disputePagination.hasMore && <button type="button" onClick={() => load({ quiet: true, appendDisputes: true, disputeOffset: disputePagination.nextOffset || 0 })} disabled={loadingMoreDisputes || loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingMoreDisputes ? t('adminLoading') : t('adminLoadOlder')}</button>}</div>}>
    <div role="region" tabIndex={0} aria-label={t('adminCreditDisputeQueue')} className="admin-experience-table-wrap mt-5 overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800"><table className="admin-experience-table min-w-[1120px] w-full text-left text-xs"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminCustomerRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminTransaction')}</th><th className="px-3 py-3 font-medium">{t('adminReason')}</th><th className="px-3 py-3 font-medium">{t('adminDescription')}</th><th className="px-3 py-3 font-medium">{t('adminOpened')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loading || error ? <tr><td colSpan="6" role={error ? 'alert' : 'status'} className="credit-admin-state">{error || t('adminLoading')}</td></tr> : !disputes.length ? <tr><td colSpan="6" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoDisputesForStatus')}</td></tr> : disputes.map((dispute) => <tr key={dispute.id}><td className="px-3 py-3 text-gray-900 dark:text-white"><span className="font-mono text-[11px]">{dispute.customerId}</span><p className="mt-1 text-fg-gray">{dispute.businessName || dispute.restaurantName || (dispute.partnerId ? t('adminPartnerFallback',{id:dispute.partnerId}) : t('adminCredit'))}</p><button type="button" disabled={busy} onClick={() => inspectDisputeCustomer(dispute)} className="mt-2 rounded-lg border border-line-sky-500/65 px-2.5 py-2 font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{t('adminOpenCustomer360')}</button></td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{dispute.amountCents !== null && dispute.amountCents !== undefined ? <strong className="block text-fg-emerald">{money(dispute.amountCents, dispute.currencyCode)}</strong> : <strong className="block text-fg-gray">{t('adminAmountUnavailable')}</strong>}<span className="mt-1 block font-mono text-[10px] text-fg-gray">{creditTransactionLabel({ transactionType: dispute.transactionType }, t)} · {dispute.transactionId}</span>{mediaPaymentLabel(dispute.referenceType, t) && <span className="mt-1 block text-[10px] font-semibold text-fg-orange">{mediaPaymentLabel(dispute.referenceType, t)}</span>}{dispute.referenceId && <span className="mt-1 block break-all font-mono text-[10px] text-gray-700">{t('adminReference')} {dispute.referenceId}</span>}</td><td className="px-3 py-3"><Badge status={dispute.status} /><p className="mt-1 text-fg-gray-muted">{disputeReasonLabel(dispute.reasonCode, t)}</p></td><td className="max-w-[280px] px-3 py-3 text-fg-gray dark:text-gray-400">{dispute.description}<div className="mt-2"><button type="button" disabled={busy} onClick={() => toggleDisputeEvidence(dispute)} className="rounded-lg border border-line-sky-500/65 px-2 py-1.5 text-[10px] font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{evidenceOpenId === dispute.id ? t('adminDisputeEvidenceHide') : t('adminDisputeEvidenceShow', { count: dispute.evidenceCount || 0 })}</button>{evidenceOpenId === dispute.id && <div className="mt-2 grid gap-1.5">{evidenceLoadingId === dispute.id ? <p className="text-[10px] text-fg-gray-muted">{t('adminLoading')}</p> : ((disputeEvidence[dispute.id] || []).length === 0 ? <p className="text-[10px] text-fg-gray-muted">{t('adminDisputeEvidenceEmpty')}</p> : (disputeEvidence[dispute.id] || []).map((item) => <div key={item.id} className="rounded-lg border border-gray-200 dark:border-gray-800 p-2">{item.kind === 'file' ? <a href={item.downloadUrl} target="_blank" rel="noreferrer" className="font-semibold text-fg-sky hover:underline">{t('adminDisputeEvidenceDownload', { filename: item.originalFilename })}</a> : <p className="text-fg-gray dark:text-gray-400">{item.note}</p>}{item.kind === 'file' && item.note && <p className="mt-1 text-fg-gray dark:text-gray-400">{item.note}</p>}<p className="mt-1 text-[10px] text-fg-gray-muted">{dateTime(item.submittedAt)}</p></div>))}</div>}</div><textarea aria-label={t('adminResolution')} value={disputeResolutionDrafts[dispute.id] || ''} onChange={(event) => setDisputeResolutionDrafts((current) => ({ ...current, [dispute.id]: event.target.value }))} maxLength={4000} rows={2} placeholder={t('adminResolutionNotePlaceholder')} className="mt-3 w-full min-w-[220px] resize-y rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-2.5 py-2 text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /><label className="mt-2 block"><span className="mb-1 block text-[10px] font-semibold text-fg-gray">{t('adminDisputeCompensationLabel')}</span><input inputMode="numeric" value={disputeCompensationDrafts[dispute.id] || ''} onChange={(event) => setDisputeCompensationDrafts((current) => ({ ...current, [dispute.id]: event.target.value }))} placeholder={t('adminDisputeCompensationPlaceholder')} className="w-full min-w-[140px] rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-2.5 py-2 font-mono text-xs text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" /></label></td><td className="px-3 py-3 text-fg-gray-muted">{dateTime(dispute.openedAt)}{dispute.postedAt && <p className="mt-1 text-fg-gray">{t('adminPosted')} {dateTime(dispute.postedAt)}</p>}{['open', 'in_review'].includes(dispute.status) && (() => {
  const sla = disputeSlaState(dispute.slaDueAt);
  if (sla) {
    return <p className="mt-1"><span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${sla.breached ? 'bg-red-500/15 text-fg-red' : sla.nearing ? 'bg-amber-500/15 text-fg-amber' : 'bg-gray-500/15 text-fg-gray dark:text-gray-400'}`}>{sla.breached ? t('adminDisputeSlaBreach') : t('adminDisputeSlaHoursLeft', { count: sla.hoursLeft })}</span></p>;
  }
  const daysOpen = businessDaysOpen(dispute.openedAt);
  return <p className="mt-1"><span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-gray-500/15 text-fg-gray dark:text-gray-400">{t('adminDisputeBusinessDays', { count: daysOpen })}</span></p>;
})()}{Number(dispute.provisionalCreditCents || 0) > 0 && <p className="mt-1 text-[10px] text-fg-sky-muted">{t('adminDisputeProvisionalIssued', { amount: money(dispute.provisionalCreditCents, dispute.currencyCode) })}</p>}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-2"><button disabled={busy} onClick={() => resolveDispute(dispute, 'in_review')} className="rounded-lg bg-solid-sky px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminReview')}</button><button disabled={busy || !String(disputeResolutionDrafts[dispute.id] || '').trim()} onClick={() => resolveDispute(dispute, 'resolved_customer')} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminDisputeResolveCustomer')}</button><button disabled={busy || !String(disputeResolutionDrafts[dispute.id] || '').trim()} onClick={() => resolveDispute(dispute, 'resolved_merchant')} className="rounded-lg bg-solid-teal px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-teal-hover disabled:opacity-85">{t('adminDisputeResolveMerchant')}</button><button disabled={busy || !String(disputeResolutionDrafts[dispute.id] || '').trim()} onClick={() => resolveDispute(dispute, 'rejected')} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('adminReject')}</button></div>{['resolved', 'resolved_customer', 'resolved_merchant', 'rejected'].includes(dispute.status) && !dispute.resultsNoticeSentAt && <div className="mt-3 rounded-lg border border-line-amber-500/55 bg-amber-500/5 p-2.5"><p className="text-[10px] font-semibold text-fg-amber">{dispute.resultsNoticeSent === false ? t('adminDisputeResultsNoticeFailed') : t('adminDisputeResendResultsNotice')}</p><button type="button" disabled={busy} onClick={() => resendResultsNotice(dispute)} className="mt-2 rounded-lg border border-line-amber-500/65 px-2.5 py-2 font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminDisputeResendResultsNotice')}</button></div>}{dispute.status === 'in_review' && <div className="mt-3 rounded-lg border border-line-sky-500/55 bg-sky-500/5 p-2.5"><p className="text-[10px] font-semibold text-fg-sky">{t('adminDisputeProvisionalTitle')}</p><div className="mt-2 flex flex-wrap items-center gap-2"><input inputMode="numeric" aria-label={t('adminDisputeProvisionalAmount')} value={disputeProvisionalDrafts[dispute.id] || ''} onChange={(event) => setDisputeProvisionalDrafts((current) => ({ ...current, [dispute.id]: event.target.value }))} placeholder={t('adminDisputeProvisionalPlaceholder')} className="w-32 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-2.5 py-2 font-mono text-xs text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-sky-400" /><button type="button" disabled={busy || !String(disputeProvisionalDrafts[dispute.id] || '').trim() || !String(disputeResolutionDrafts[dispute.id] || '').trim()} onClick={() => issueProvisionalCredit(dispute)} className="rounded-lg bg-solid-sky px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminDisputeProvisionalIssue')}</button></div><p className="mt-1.5 text-[10px] text-fg-gray-muted">{t('adminDisputeProvisionalHint')}</p></div>}</td></tr>)}</tbody></table></div>
  </Section>;
}

export default function OxsteedCreditDisputesPage() {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [disputes, setDisputes] = useState([]);
  const [disputeStatus, setDisputeStatus] = useState('');
  const [mediaOnly, setMediaOnly] = useState(false);
  const [disputePagination, setDisputePagination] = useState({ limit: 50, offset: 0, hasMore: false, nextOffset: null });
  const [loadingMoreDisputes, setLoadingMoreDisputes] = useState(false);
  const [customerAccounts, setCustomerAccounts] = useState([]);
  const [customerAccountTotal, setCustomerAccountTotal] = useState(0);
  const [customerAccountOffset, setCustomerAccountOffset] = useState(0);
  const [customerAccountHasMore, setCustomerAccountHasMore] = useState(false);
  const [customerForm, setCustomerForm] = useState({ customerId: '', amount: '', currencyCode: 'USD', fundingReference: '', reason: '' });
  const [accountStatusForm, setAccountStatusForm] = useState({ customerId: '', currencyCode: 'USD', status: 'suspended', reason: '' });
  const [customerDetailAccount, setCustomerDetailAccount] = useState(null);
  const [disputeResolutionDrafts, setDisputeResolutionDrafts] = useState({});
  const [disputeCompensationDrafts, setDisputeCompensationDrafts] = useState({});
  const [disputeProvisionalDrafts, setDisputeProvisionalDrafts] = useState({});
  // Group 13 Slice 4e (674, D-374): customer evidence on the case, loaded
  // lazily per dispute from the admin evidence endpoint.
  const [disputeEvidence, setDisputeEvidence] = useState({});
  const [evidenceOpenId, setEvidenceOpenId] = useState(null);
  const [evidenceLoadingId, setEvidenceLoadingId] = useState(null);
  const { confirmDestructive, dialog: destructiveDialog } = useDestructiveConfirm();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();

  const load = useCallback(async ({ quiet = false, appendDisputes = false, disputeOffset = 0 } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!quiet && !appendDisputes) setLoading(true);
    if (appendDisputes) setLoadingMoreDisputes(true);
    setError('');
    try {
      const disputeParams = { limit: 50, offset: appendDisputes ? disputeOffset : 0 };
      if (disputeStatus) disputeParams.status = disputeStatus;
      if (mediaOnly) disputeParams.mediaOnly = true;
      const [disputesResponse, accountResponse] = await Promise.all([
        adminApi.get('/admin/super/oxsteed-credit/disputes', { params: disputeParams }),
        adminApi.get('/admin/super/oxsteed-credit/accounts', { params: { limit: CUSTOMER_ACCOUNT_PAGE_SIZE, offset: 0 } }),
      ]);
      if (requestId !== loadRequestRef.current) return;
      const loadedDisputes = disputesResponse.data?.disputes || [];
      if (appendDisputes) setDisputes((current) => [...current, ...loadedDisputes]);
      else setDisputes(loadedDisputes);
      setDisputePagination(disputesResponse.data?.pagination || { limit: disputeParams.limit, offset: disputeParams.offset, hasMore: false, nextOffset: null });
      const loadedCustomerAccounts = accountResponse.data?.accounts || [];
      setCustomerAccounts(loadedCustomerAccounts);
      setCustomerAccountTotal(Number(accountResponse.data?.total ?? loadedCustomerAccounts.length));
      setCustomerAccountOffset(Number(accountResponse.data?.offset ?? 0));
      setCustomerAccountHasMore(Boolean(accountResponse.data?.hasMore));
    } catch (err) {
      if (requestId === loadRequestRef.current) setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        if (appendDisputes) setLoadingMoreDisputes(false);
      }
    }
  }, [disputeStatus, mediaOnly, t]);

  useEffect(() => { load(); }, [load]);

  const toggleDisputeEvidence = async (dispute) => {
    if (evidenceOpenId === dispute.id) {
      setEvidenceOpenId(null);
      return;
    }
    setEvidenceOpenId(dispute.id);
    if (disputeEvidence[dispute.id] || evidenceLoadingId === dispute.id) return;
    setEvidenceLoadingId(dispute.id);
    try {
      const response = await adminApi.get(`/admin/super/oxsteed-credit/disputes/${dispute.id}/evidence`);
      setDisputeEvidence((current) => ({ ...current, [dispute.id]: response.data?.evidence || [] }));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      setEvidenceLoadingId(null);
    }
  };

  const downloadDisputeHistory = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const params = {};
      if (disputeStatus) params.status = disputeStatus;
      if (mediaOnly) params.mediaOnly = true;
      const response = await adminApi.get('/admin/super/oxsteed-credit/disputes.csv', { params, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-disputes-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminDisputeCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminDisputeCsvFailed')));
    } finally { setBusy(false); }
  };
  const resolveDispute = async (dispute, status) => {
    if (!/^[A-Z]{3}$/.test(dispute.currencyCode || '')) { setError(t('adminAmountUnavailable')); return; }
    const resolution = String(disputeResolutionDrafts[dispute.id] || '').trim();
    if (!resolution) {
      setError(t('adminDisputeResolutionRequired'));
      return;
    }
    const rawCompensation = String(disputeCompensationDrafts[dispute.id] ?? '').trim();
    const compensationCents = rawCompensation === '' ? 0 : /^\d{1,10}$/.test(rawCompensation) ? Number(rawCompensation) : NaN;
    if (status === 'resolved_customer' && (Number.isNaN(compensationCents) || compensationCents < 0)) {
      setError(t('adminDisputeCompensationInvalid'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents: status === 'resolved_customer' ? compensationCents || undefined : undefined,
      currencyCode: dispute.currencyCode,
    });
    if (!stepup) { setBusy(false); return; }
    try {
      // Review P2-1-F07: resolutions queue for checker approval (maker-checker);
      // the server answers 202 with the pending action.
      const response = await adminApi.post(`/admin/super/oxsteed-credit/disputes/${dispute.id}/resolve`, {
        status,
        resolution: resolution || undefined,
        compensationCents: status === 'resolved_customer' ? compensationCents : undefined,
        ...stepup,
      }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-dispute-resolution', { id:dispute.id, status, resolution, compensationCents:status === 'resolved_customer' ? compensationCents : 0 }) },
      });
      idempotencyKeysRef.current.clear('credit-dispute-resolution', { id:dispute.id, status, resolution, compensationCents:status === 'resolved_customer' ? compensationCents : 0 });
      if (response.status === 202) {
        setNotice(t('adminDisputeQueuedForApproval', { id: dispute.id.slice(0, 8) }));
      } else {
        setNotice(t('adminDisputeStatusChanged', { id: dispute.id.slice(0, 8), status: localizeCreditStatus(status, t) }));
      }
      setDisputeResolutionDrafts((current) => ({ ...current, [dispute.id]: '' }));
      setDisputeCompensationDrafts((current) => ({ ...current, [dispute.id]: '' }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminDisputeUpdateFailed')));
    } finally { setBusy(false); }
  };
  const issueProvisionalCredit = async (dispute) => {
    if (!/^[A-Z]{3}$/.test(dispute.currencyCode || '')) { setError(t('adminAmountUnavailable')); return; }
    const resolution = String(disputeResolutionDrafts[dispute.id] || '').trim();
    if (!resolution) {
      setError(t('adminDisputeResolutionRequired'));
      return;
    }
    const rawAmount = String(disputeProvisionalDrafts[dispute.id] ?? '').trim();
    const amountCents = /^\d{1,10}$/.test(rawAmount) ? Number(rawAmount) : NaN;
    if (Number.isNaN(amountCents) || amountCents <= 0) {
      setError(t('adminDisputeProvisionalInvalid'));
      return;
    }
    const confirmed = await confirmDestructive({
      title: t('adminDisputeProvisionalTitle'),
      description: t('adminDisputeProvisionalConfirm', { amount: money(amountCents, dispute.currencyCode) }),
      confirmLabel: t('adminDisputeProvisionalIssue'),
    });
    if (!confirmed) return;
    setBusy(true); setNotice(''); setError('');
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents,
      currencyCode: dispute.currencyCode,
    });
    if (!stepup) { setBusy(false); return; }
    try {
      // Review P2-1-F07: provisional credit queues for checker approval; the
      // server answers 202 with the pending action.
      const response = await adminApi.post(`/admin/super/oxsteed-credit/disputes/${dispute.id}/provisional-credit`, {
        amountCents,
        reason: resolution,
        ...stepup,
      }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-dispute-provisional', { id:dispute.id, amountCents, resolution }) },
      });
      idempotencyKeysRef.current.clear('credit-dispute-provisional',{ id:dispute.id, amountCents, resolution });
      if (response.status === 202) {
        setNotice(t('adminDisputeQueuedForApproval', { id: dispute.id.slice(0, 8) }));
      } else {
        setNotice(t('adminDisputeProvisionalNotice', { id: dispute.id.slice(0, 8), amount: money(amountCents, dispute.currencyCode) }));
      }
      setDisputeProvisionalDrafts((current) => ({ ...current, [dispute.id]: '' }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminDisputeProvisionalFailed')));
    } finally { setBusy(false); }
  };
  const resendResultsNotice = async (dispute) => {
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post(`/admin/super/oxsteed-credit/disputes/${dispute.id}/resend-results-notice`, {}, {
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      });
      if (response.data?.sent) setNotice(t('adminDisputeResultsNoticeSent'));
      else setError(t('adminDisputeResultsNoticeResendFailed'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminDisputeResultsNoticeResendFailed')));
    } finally { setBusy(false); }
  };
  const selectCustomerAccount = (account) => {
    setCustomerForm((current) => ({ ...current, customerId: account.customerId, currencyCode: account.currencyCode }));
    setAccountStatusForm((current) => ({ ...current, customerId: account.customerId, currencyCode: account.currencyCode }));
    setNotice(t('adminCustomerWalletSelected', { customer: account.name || account.email || t('adminCustomer'), currency: account.currencyCode }));
  };
  const inspectCustomerAccount = (account) => {
    selectCustomerAccount(account);
    setCustomerDetailAccount(account);
  };
  const inspectDisputeCustomer = async (dispute) => {
    if (!/^[A-Z]{3}$/.test(dispute.currencyCode || '')) { setError(t('adminRecordedScopeUnavailable')); return; }
    const matchingAccount = customerAccounts.find((account) => account.customerId === dispute.customerId && (!dispute.currencyCode || account.currencyCode === dispute.currencyCode));
    if (matchingAccount) return inspectCustomerAccount(matchingAccount);
    setBusy(true); setError(''); setNotice('');
    try {
      const params = dispute.currencyCode ? { currencyCode: dispute.currencyCode } : undefined;
      const response = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${dispute.customerId}`, { params });
      const account = response.data?.account;
      if (!account) throw new Error('Customer Credit wallet was not found.');
      inspectCustomerAccount(account);
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCustomerProfileOpenFailed')));
    } finally { setBusy(false); }
  };
  return (
    <>
      {destructiveDialog}
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
      <main className="food-experience food-experience--admin credit-admin-workspace mx-auto w-full max-w-[1500px] space-y-6 pb-10">
              <header className="credit-admin-header rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="admin-experience-heading mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminCreditDisputes')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminDisputeQueueDescription')}</p>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      <CreditSubNav />
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <CreditDisputeQueue
        disputes={disputes}
        disputeStatus={disputeStatus}
        setDisputeStatus={setDisputeStatus}
        mediaOnly={mediaOnly}
        setMediaOnly={setMediaOnly}
        disputePagination={disputePagination}
        loadingMoreDisputes={loadingMoreDisputes}
        loading={loading}
        error={error}
        busy={busy}
        downloadDisputeHistory={downloadDisputeHistory}
        load={load}
        disputeResolutionDrafts={disputeResolutionDrafts}
        setDisputeResolutionDrafts={setDisputeResolutionDrafts}
        disputeCompensationDrafts={disputeCompensationDrafts}
        setDisputeCompensationDrafts={setDisputeCompensationDrafts}
        disputeProvisionalDrafts={disputeProvisionalDrafts}
        setDisputeProvisionalDrafts={setDisputeProvisionalDrafts}
        inspectDisputeCustomer={inspectDisputeCustomer}
        resolveDispute={resolveDispute}
        resendResultsNotice={resendResultsNotice}
        issueProvisionalCredit={issueProvisionalCredit}
        disputeEvidence={disputeEvidence}
        evidenceOpenId={evidenceOpenId}
        evidenceLoadingId={evidenceLoadingId}
        toggleDisputeEvidence={toggleDisputeEvidence}
      />
      {customerDetailAccount && <OxsteedCreditCustomerDetail account={customerDetailAccount} busy={busy} onClose={() => setCustomerDetailAccount(null)} />}
      </main>
    </>
  );
}
