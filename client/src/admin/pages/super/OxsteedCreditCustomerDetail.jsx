import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import './oxsteedCredit/CreditAdminExperience.css';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Clock3, Download, RefreshCw, ShieldCheck, Store, WalletCards, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import i18n from '../../../i18n';
import { formatCreditMinorUnits } from '../../../lib/creditCurrency';
import { beginCreditRequest, invalidateCreditRequest, isCurrentCreditRequest } from './creditRequestGuards';
import { createStableIdempotencyKeyStore } from './creditIdempotency';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import { localizeCreditOrderTypes, localizeCreditStatus } from '../../../lib/creditStatus';
import { safeCreditErrorMessage } from '../../../lib/creditErrors';

const money = formatCreditMinorUnits;

function dateTime(value, t) {
  const key = value ? 'adminUnknownDate' : 'adminNotPosted';
  const fallback = typeof t === 'function'
    ? t(key)
    : i18n.t(`credit:${key}`, { defaultValue: value ? 'Unknown date' : 'Not posted' });
  const language = typeof t === 'function' ? t.lng : undefined;
  return formatCreditDateTime(value, fallback, language);
}

function statusClass(status) {
  if (['active', 'posted'].includes(status)) return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
  if (['pending', 'captured', 'released'].includes(status)) return 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky';
  if (['suspended', 'expired', 'reversed', 'voided'].includes(status)) return 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber';
  return 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400';
}

function Badge({ status }) {
  const { t } = useTranslation('credit');
  return <span className={`credit-admin-badge inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusClass(status)}`}>{localizeCreditStatus(status, t)}</span>;
}

function transactionLabel(transaction, t) {
  const labels = {
    load: t('adminTransactionCreditGrant'),
    purchase: t('adminTransactionRestaurantPurchase'),
    refund: t('adminTransactionPurchaseRefund'),
    transfer: t('adminTransactionCustomerTransfer'),
    adjustment: t('adminTransactionAccountAdjustment'),
    settlement: t('adminTransactionPartnerSettlement'),
    media_creator_settlement: t('adminTransactionPartnerSettlement'),
    settlement_reversal: t('transactionSettlementReversal'),
    fee: t('adminTransactionCreditFee'),
    expiration: t('adminTransactionCreditExpiration'),
    chargeback: t('adminTransactionChargeback'),
    funding: t('transactionFunding'),
    reserve_release: t('transactionReserveRelease'),
    cash_out: t('transactionCashOut'),
    conversion_debit: t('transactionConversionDebit'),
    conversion_fee: t('transactionConversionFee'),
    conversion_credit: t('transactionConversionCredit'),
  };
  return labels[transaction.transactionType] || t('transactionUnknown');
}

function disputeReasonLabel(value, t) {
  return {
    incorrect_amount: t('disputeIncorrectAmount'),
    unauthorized: t('disputeUnauthorized'),
    duplicate: t('disputeDuplicate'),
    restaurant_issue: t('disputeRestaurantIssue'),
    other: t('other'),
  }[value] || t('other');
}

export default function OxsteedCreditCustomerDetail({ account, onClose, busy = false }) {
  const { t } = useTranslation('credit');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [eligibilityError, setEligibilityError] = useState('');
  const [loadingMorePartners, setLoadingMorePartners] = useState(false);
  const [partnerMoreError, setPartnerMoreError] = useState('');
  const [showAllAuditEvents, setShowAllAuditEvents] = useState(false);
  const [captureTarget, setCaptureTarget] = useState(null);
  const [captureReason, setCaptureReason] = useState('');
  const [captureChallenge, setCaptureChallenge] = useState(null);
  const [captureCode, setCaptureCode] = useState('');
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureNotice, setCaptureNotice] = useState('');
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());
  const loadRequestRef = useRef(0);
  const downloadRef = useRef(null);
  const accountIdentity = `${account?.customerId || ''}:${account?.currencyCode || ''}`;
  const identityRef = useRef(accountIdentity);
  identityRef.current = accountIdentity;
  useEffect(() => {
    setDownloading(false);
    return () => downloadRef.current?.abort();
  }, [accountIdentity]);

  const downloadStatement = async (format = 'csv') => {
    if (!account?.customerId || downloading) return;
    const controller = new AbortController();
    downloadRef.current?.abort();
    downloadRef.current = controller;
    const current = () => !controller.signal.aborted && identityRef.current === accountIdentity;
    setDownloading(true);
    setError('');
    try {
      const pdf = format === 'pdf';
      const now = new Date();
      const response = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}/${pdf ? 'documents.pdf' : 'statement.csv'}`, {
        params: { currencyCode: account.currencyCode, ...(pdf ? {
          from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10),
          to: now.toISOString().slice(0, 10), language: i18n.resolvedLanguage || i18n.language,
        } : {}) }, responseType: 'blob', signal: controller.signal,
      });
      if (!current()) return;
      const contentType = String(response.headers?.['content-type'] || response.data?.type || '').toLowerCase();
      if (!(response.data instanceof Blob) || !response.data.size
          || !(pdf ? contentType.includes('application/pdf') : contentType.includes('text/csv'))) throw new Error('Invalid statement download');
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-statement.${pdf ? 'pdf' : 'csv'}`;
      document.body.appendChild(anchor);
      try { anchor.click(); } finally {
        anchor.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      if (current()) setError(safeCreditErrorMessage(err, t('adminUnableDownloadCustomerStatement')));
    } finally {
      if (current()) setDownloading(false);
    }
  };

  const load = async () => {
    if (!account?.customerId) return;
    const requestId = beginCreditRequest(loadRequestRef);
    setLoading(true);
    setError('');
    setEligibilityError('');
    try {
      const response = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}`, { params: { currencyCode: account.currencyCode } });
      let eligibleResponse = null;
      try {
        eligibleResponse = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}/eligible-partners`, { params: { currencyCode: account.currencyCode, limit: 50, offset: 0 } });
      } catch (eligibilityLoadError) {
        if (isCurrentCreditRequest(loadRequestRef, requestId)) setEligibilityError(safeCreditErrorMessage(eligibilityLoadError, t('adminUnableLoadEligibility')));
      }
      if (!isCurrentCreditRequest(loadRequestRef, requestId)) return;
      setDetail({
        ...(response.data || {}),
        eligiblePartners: eligibleResponse?.data?.partners || [],
        eligiblePartnerPagination: eligibleResponse?.data?.pagination || null,
      });
    } catch (err) {
      if (isCurrentCreditRequest(loadRequestRef, requestId)) setError(safeCreditErrorMessage(err, t('adminUnableLoadCustomerProfile')));
    } finally {
      if (isCurrentCreditRequest(loadRequestRef, requestId)) setLoading(false);
    }
  };

  // Domain 7 #24: the eligible-partners endpoint pages by offset (with a
  // hasMore/nextOffset pagination block), so append the next page instead of
  // stranding partners 51 and up behind the first-50 fetch.
  const loadMorePartners = async () => {
    if (!account?.customerId || !eligiblePartnerPagination?.hasMore || loadingMorePartners) return;
    const requestId = loadRequestRef.current;
    setLoadingMorePartners(true);
    setPartnerMoreError('');
    try {
      const response = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}/eligible-partners`, { params: { currencyCode: account.currencyCode, limit: 50, offset: eligiblePartnerPagination.nextOffset } });
      if (!isCurrentCreditRequest(loadRequestRef, requestId)) return;
      setDetail((current) => (current ? {
        ...current,
        eligiblePartners: [...(current.eligiblePartners || []), ...(response.data?.partners || [])],
        eligiblePartnerPagination: response.data?.pagination || current.eligiblePartnerPagination,
      } : current));
    } catch (err) {
      if (isCurrentCreditRequest(loadRequestRef, requestId)) setPartnerMoreError(safeCreditErrorMessage(err, t('adminUnableLoadEligibility')));
    } finally {
      if (isCurrentCreditRequest(loadRequestRef, requestId)) setLoadingMorePartners(false);
    }
  };

  // Admin hold capture: the server route is a maker-checker money movement,
  // so it needs a TOTP step-up challenge (action type pending_action_request,
  // bound to the held amount), a reason, and an idempotency key. A 202 means
  // the capture is queued for a second admin; any other success means it
  // executed. The amount is always the full held amount: the server rejects
  // a partial admin capture.
  const startCapture = (hold) => {
    setCaptureTarget(hold);
    setCaptureReason('');
    setCaptureChallenge(null);
    setCaptureCode('');
    setCaptureNotice('');
    setError('');
  };

  const cancelCapture = () => {
    setCaptureTarget(null);
    setCaptureReason('');
    setCaptureChallenge(null);
    setCaptureCode('');
  };

  const requestCaptureCode = async () => {
    if (!captureTarget || !captureReason.trim()) {
      setError(t('adminCreditHolds.reasonRequired'));
      return;
    }
    setCaptureBusy(true);
    setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', {
        actionType: 'pending_action_request',
        amountCents: captureTarget.amountCents,
        currencyCode: captureTarget.currencyCode,
      });
      const challengeId = response.data?.challenge?.id || null;
      if (!challengeId) throw new Error('Missing challenge');
      setCaptureChallenge({ id: challengeId, expiresAt: response.data.challenge.expiresAt });
      setCaptureCode('');
      setCaptureNotice(t('adminCreditHolds.stepupIssued'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCreditHolds.stepupFailed')));
    } finally {
      setCaptureBusy(false);
    }
  };

  const confirmCapture = async () => {
    if (!captureTarget || !captureChallenge || !captureCode.trim() || !captureReason.trim()) return;
    setCaptureBusy(true);
    setError('');
    try {
      const key = idempotencyKeysRef.current.get(`hold-capture:${captureTarget.id}`);
      const response = await adminApi.post(`/admin/super/oxsteed-credit/holds/${captureTarget.id}/capture`, {
        amountCents: captureTarget.amountCents,
        currencyCode: captureTarget.currencyCode,
        reason: captureReason.trim(),
        stepupChallengeId: captureChallenge.id,
        stepupCode: captureCode.trim(),
      }, { headers: { 'Idempotency-Key': key } });
      setCaptureNotice(response.status === 202 ? t('adminCreditHolds.captureQueued') : t('adminCreditHolds.captured'));
      cancelCapture();
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminCreditHolds.captureError')));
    } finally {
      setCaptureBusy(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    if (!account?.customerId) return undefined;
    const requestId = beginCreditRequest(loadRequestRef);
    setDetail(null);
    setError('');
    setEligibilityError('');
    setPartnerMoreError('');
    setLoadingMorePartners(false);
    setShowAllAuditEvents(false);
    setLoading(true);
    const loadProfile = async () => {
      try {
        const response = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}`, { params: { currencyCode: account.currencyCode } });
        let eligibleResponse = null;
        try {
          eligibleResponse = await adminApi.get(`/admin/super/oxsteed-credit/accounts/${account.customerId}/eligible-partners`, { params: { currencyCode: account.currencyCode, limit: 50, offset: 0 } });
        } catch (eligibilityLoadError) {
          if (mounted && isCurrentCreditRequest(loadRequestRef, requestId)) setEligibilityError(safeCreditErrorMessage(eligibilityLoadError, t('adminUnableLoadEligibility')));
        }
        if (mounted && isCurrentCreditRequest(loadRequestRef, requestId)) setDetail({ ...(response.data || {}), eligiblePartners: eligibleResponse?.data?.partners || [], eligiblePartnerPagination: eligibleResponse?.data?.pagination || null });
      } catch (err) {
        if (mounted && isCurrentCreditRequest(loadRequestRef, requestId)) setError(safeCreditErrorMessage(err, t('adminUnableLoadCustomerProfile')));
      } finally {
        if (mounted && isCurrentCreditRequest(loadRequestRef, requestId)) setLoading(false);
      }
    };
    loadProfile();
    return () => { mounted = false; invalidateCreditRequest(loadRequestRef); };
  }, [account?.customerId, account?.currencyCode]);

  const profile = detail?.account || account;
  const transactions = detail?.transactions || [];
  const holds = detail?.holds || [];
  const entitlements = detail?.entitlements || [];
  const auditEvents = detail?.auditEvents || [];
  const disputes = detail?.disputes || [];
  const riskLimits = detail?.riskLimits || null;
  const eligiblePartners = detail?.eligiblePartners || [];
  const eligiblePartnerPagination = detail?.eligiblePartnerPagination || null;

  return <section className="food-experience food-experience--admin credit-admin-workspace credit-admin-detail rounded-2xl border border-line-sky-500/60 bg-surf-hex-0e1622 p-4 shadow-lg shadow-sky-950/10 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-sky">{t('adminCustomer360')}</p>
        <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCreditProfileAccess')}</h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-fg-gray dark:text-gray-400">{t('adminCustomerProfileDescription')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={downloadStatement} disabled={loading || downloading || busy || !account} className="inline-flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-gray-50/60 dark:bg-gray-950/60 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {downloading ? t('adminPreparingStatement') : t('adminDownloadStatement')}</button>
        <button type="button" onClick={() => downloadStatement('pdf')} disabled={loading || downloading || busy || !account} className="inline-flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-gray-50/60 dark:bg-gray-950/60 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('statements.downloadCurrentPdf')}</button>
        <button type="button" onClick={load} disabled={loading || busy || !account} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/60 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} /> {t('adminRefreshProfile')}</button>
        <button type="button" onClick={onClose} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-950/60 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"><X className="h-3.5 w-3.5" /> {t('adminClose')}</button>
      </div>
    </div>

    {error && <div className="mt-4 rounded-xl border border-line-red-500/65 bg-red-500/11 px-3 py-3 text-xs text-fg-red">{error}</div>}
    {loading && !detail && <div className="mt-5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 px-4 py-10 text-center text-sm text-fg-gray-muted">{t('adminLoadingCustomerProfile')}</div>}
    {!loading && !error && detail && <>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/45 dark:bg-gray-950/45 p-3 sm:col-span-2"><div className="flex items-center gap-2"><WalletCards className="h-4 w-4 text-fg-orange-muted" /><strong className="text-sm text-gray-900 dark:text-white">{profile.name || t('adminUnnamedCustomer')}</strong></div><p className="mt-1 text-xs text-fg-gray-muted">{profile.email || t('adminNoEmail')}</p><p className="mt-2 break-all font-mono text-[10px] text-gray-700">{profile.customerId}</p></div>
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/45 dark:bg-gray-950/45 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminBalance')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(profile.balanceCents, profile.currencyCode)}</strong></div>
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/45 dark:bg-gray-950/45 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminAvailable')}</span><strong className="mt-2 block text-lg text-fg-emerald">{money(profile.availableBalanceCents, profile.currencyCode)}</strong></div>
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/45 dark:bg-gray-950/45 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-gray-muted">{t('adminWalletState')}</span><div className="mt-2"><Badge status={profile.status} /></div><p className="mt-2 text-[10px] text-fg-gray">{t('adminLedgerVersion', { version: profile.ledgerVersion || 0, currency: profile.currencyCode })}</p></div>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-orange-muted">{t('adminSpendPermissions')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminRestaurantAssignments')}</h3></div><span className="rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted">{t('adminRecords', { count: entitlements.length })}</span></div>
          <div className="mt-3 space-y-2">{!entitlements.length ? <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray">{t('adminNoCustomerAssignments')}</p> : entitlements.map((entitlement) => <div key={entitlement.id} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div className="flex items-center gap-2"><Store className="h-4 w-4 text-fg-sky" /><strong className="text-sm text-gray-900 dark:text-white">{entitlement.restaurantName || t('adminRestaurantFallback', { id: entitlement.restaurantId })}</strong></div><Badge status={entitlement.status} /></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-gray-muted"><span>{entitlement.currencyCode || 'USD'}</span><span>{t('adminAgreementVersion', { version: entitlement.agreementVersion || '?' })}</span>{entitlement.maxTransactionCents ? <span>{t('adminMaxAmount', { amount: money(entitlement.maxTransactionCents, entitlement.currencyCode) })}</span> : null}{entitlement.dailyLimitCents ? <span>{t('adminDailyAmount', { amount: money(entitlement.dailyLimitCents, entitlement.currencyCode) })}</span> : null}</div>{entitlement.reason && <p className="mt-2 text-[11px] leading-4 text-fg-gray">{entitlement.reason}</p>}</div>)}</div>
          <div className="mt-5 border-t border-gray-200 dark:border-gray-800 pt-4"><div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-emerald">{t('adminEffectiveAccess')}</p><h4 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminWhereCustomerCanSpend')}</h4></div><span className="rounded-full border border-line-emerald-500/60 px-2 py-1 text-[10px] font-semibold text-fg-emerald">{eligibilityError ? '—' : t('adminRestaurants', { count: eligiblePartners.length, suffix: !eligibilityError && eligiblePartnerPagination?.hasMore ? '+' : '' })}</span></div><p className="mt-2 text-[11px] leading-5 text-fg-gray-muted">{t('adminEligibilityDescription')}</p>{eligibilityError && <div role="alert" aria-live="assertive" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-red-500/65 bg-red-500/11 px-3 py-3 text-xs text-fg-red"><span>{eligibilityError}</span><button type="button" onClick={load} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetry')}</button></div>}<div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">{!eligiblePartners.length ? <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray">{eligibilityError ? t('adminEligibilityUnavailable') : t('adminNoSpendableRestaurants')}</p> : eligiblePartners.map((partner) => <div key={partner.partnerId} className="rounded-lg border border-line-emerald-500/50 bg-emerald-500/9 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-fg-emerald" /><strong className="text-sm text-gray-900 dark:text-white">{partner.restaurantName || t('adminPartnerRestaurant')}</strong></div><span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-emerald">{t('adminSpendableNow')}</span></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-gray-muted"><span>{[partner.city, partner.state].filter(Boolean).join(', ') || t('adminLocationNotListed')}</span><span>{partner.currencyCode || profile.currencyCode}</span>{partner.allowedOrderTypes?.length ? <span>{localizeCreditOrderTypes(partner.allowedOrderTypes, t)}</span> : null}{partner.maxTransactionCents ? <span>{t('adminMaxAmount', { amount: money(partner.maxTransactionCents, partner.currencyCode) })}</span> : null}{partner.dailyCustomerLimitCents ? <span>{t('adminDailyAmount', { amount: money(partner.dailyCustomerLimitCents, partner.currencyCode) })}</span> : null}</div></div>)}</div>{eligiblePartnerPagination?.hasMore && <div className="mt-3"><button type="button" onClick={loadMorePartners} disabled={loadingMorePartners || loading || busy} className="rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85">{loadingMorePartners ? t('adminLoading') : t('adminLoadMorePartners')}</button>{partnerMoreError && <p role="alert" className="mt-2 text-xs text-fg-red">{partnerMoreError}</p>}</div>}</div>
        </div>

        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-orange-muted">{t('adminReservedFunds')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminHoldsAuthorizations')}</h3></div><span className="rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted">{t('adminRecords', { count: holds.length })}</span></div>
          <div className="mt-3 space-y-2">{!holds.length ? <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray">{t('adminNoHolds')}</p> : holds.map((hold) => <div key={hold.id} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><strong className="text-sm text-gray-900 dark:text-white">{hold.restaurantName || t('adminRestaurantAuthorization')}</strong><p className="mt-1 text-xs text-fg-gray-muted">{money(hold.amountCents, hold.currencyCode)} · {t('adminExpires', { date: dateTime(hold.expiresAt, t) })}</p></div><Badge status={hold.status} /></div>{hold.referenceId && <p className="mt-2 break-all font-mono text-[10px] text-gray-700">{t('adminReference')}: {hold.referenceId}</p>}{hold.captureReason && <p className="mt-2 text-[11px] leading-4 text-fg-sky-strong">{t('adminCapturedBy', { actor: hold.captureActorType || t('adminOperator') })}: {hold.captureReason}</p>}{hold.releaseReason && <p className="mt-2 text-[11px] leading-4 text-fg-gray dark:text-gray-400">{t('adminReleasedBy', { actor: hold.releaseActorType || t('adminOperator') })}: {hold.releaseReason}</p>}{hold.status === 'active' && <button type="button" onClick={() => startCapture(hold)} disabled={loading || busy || captureBusy} className="mt-2 rounded-lg bg-solid-emerald px-2.5 py-1.5 text-[11px] font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminCreditHolds.capture')}</button>}</div>)}</div>
          {captureNotice && !captureTarget && <p className="mt-3 rounded-xl border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-3 text-xs text-fg-emerald">{captureNotice}</p>}
          {captureTarget && <div className="mt-3 rounded-xl border border-line-amber-500/65 bg-amber-500/5 p-3">
            <p className="text-xs font-semibold text-fg-amber-strong">{t('adminCreditHolds.captureTitle')}</p>
            <p className="mt-1 text-[11px] leading-4 text-fg-gray-muted">{t('adminCreditHolds.captureDetail', { amount: money(captureTarget.amountCents, captureTarget.currencyCode) })}</p>
            {!captureChallenge ? <>
              <label className="mt-2 block"><span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCreditHolds.reasonLabel')}</span><input value={captureReason} onChange={(event) => setCaptureReason(event.target.value)} placeholder={t('adminCreditHolds.reasonPlaceholder')} maxLength={500} className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-amber-400" /></label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" onClick={requestCaptureCode} disabled={captureBusy || busy || !captureReason.trim()} className="rounded-lg bg-solid-amber px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-amber-hover disabled:opacity-85">{t('adminCreditHolds.requestCode')}</button>
                <button type="button" onClick={cancelCapture} disabled={captureBusy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminCreditHolds.cancel')}</button>
              </div>
            </> : <>
              <p className="mt-2 text-xs text-fg-amber-strong">{t('adminCreditHolds.stepupPrompt')}</p>
              <p className="mt-1 font-mono text-[10px] text-fg-gray-muted">{t('adminCreditHolds.challengeExpires', { date: dateTime(captureChallenge.expiresAt, t) })} · {t('adminCreditHolds.reasonLabel')}: {captureReason}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input value={captureCode} onChange={(event) => setCaptureCode(event.target.value.replace(/\D/g, '').slice(0, 12))} inputMode="numeric" placeholder={t('adminCreditHolds.codePlaceholder')} className="w-44 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 font-mono text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-amber-400" />
                <button type="button" onClick={confirmCapture} disabled={captureBusy || busy || captureCode.length < 4} className="rounded-lg bg-solid-amber px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-amber-hover disabled:opacity-85">{t('adminCreditHolds.confirmCapture')}</button>
                <button type="button" onClick={cancelCapture} disabled={captureBusy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminCreditHolds.cancel')}</button>
              </div>
            </>}
          </div>}
        </div>
      </div>

      {riskLimits && <div className="mt-5 rounded-xl border border-line-violet-500/55 bg-violet-500/9 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-violet">{t('adminRiskGuardrails')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminTodaysCreditUsage')}</h3><p className="mt-1 text-[11px] leading-5 text-fg-gray-muted">{t('adminReadOnlyUsageDescription', { date: dateTime(riskLimits.resetsAt, t) })}</p></div>
          <span className="rounded-full border border-line-violet-500/60 px-2 py-1 text-[10px] font-semibold text-fg-violet">{riskLimits.currencyCode || profile.currencyCode}</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-line-orange-500/55 bg-orange-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-orange">{t('adminSpendAmount')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{money(riskLimits.spending?.centsUsed, riskLimits.currencyCode)}</strong><p className="mt-1 text-[11px] text-fg-gray-muted">{t('adminRemainingAmount', { amount: money(riskLimits.spending?.centsRemaining, riskLimits.currencyCode) })}</p></div>
          <div className="rounded-lg border border-line-orange-500/55 bg-orange-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-orange">{t('adminSpendMovements')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{riskLimits.spending?.countUsed || 0} / {riskLimits.spending?.countLimit || 0}</strong><p className="mt-1 text-[11px] text-fg-gray-muted">{t('adminRemainingToday', { count: riskLimits.spending?.countRemaining || 0 })}</p></div>
          <div className="rounded-lg border border-line-fuchsia-500/55 bg-fuchsia-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-fuchsia">{t('adminTransferAmount')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{riskLimits.transfers?.enabled ? money(riskLimits.transfers?.centsUsed, riskLimits.currencyCode) : t('adminDisabled')}</strong><p className="mt-1 text-[11px] text-fg-gray-muted">{riskLimits.transfers?.enabled ? t('adminRemainingAmount', { amount: money(riskLimits.transfers?.centsRemaining, riskLimits.currencyCode) }) : t('adminCustomerTransfersDisabled')}</p></div>
          <div className="rounded-lg border border-line-fuchsia-500/55 bg-fuchsia-500/9 p-3"><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-fg-fuchsia">{t('adminTransferMovements')}</span><strong className="mt-2 block text-lg text-gray-900 dark:text-white">{riskLimits.transfers?.enabled ? `${riskLimits.transfers?.countUsed || 0} / ${riskLimits.transfers?.countLimit || 0}` : t('adminDisabled')}</strong><p className="mt-1 text-[11px] text-fg-gray-muted">{riskLimits.transfers?.enabled ? t('adminRemainingToday', { count: riskLimits.transfers?.countRemaining || 0 }) : t('adminNoOutboundTransfers')}</p></div>
        </div>
      </div>}

      <div className="mt-5 rounded-xl border border-line-amber-500/55 bg-amber-500/9 p-4">
        <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-amber">{t('adminCustomerReviews')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminCreditDisputes')}</h3></div><span className="inline-flex items-center gap-1.5 rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted"><AlertTriangle className="h-3 w-3 text-fg-amber" /> {t('adminRecords', { count: disputes.length })}</span></div>
        <div className="mt-3 grid gap-2 md:grid-cols-2">{!disputes.length ? <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray md:col-span-2">{t('adminNoCustomerDisputes')}</p> : disputes.map((dispute) => <div key={dispute.id} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><strong className="text-sm text-gray-900 dark:text-white">{dispute.restaurantName || t('adminOxsteedCreditTransaction')}</strong><Badge status={dispute.status} /></div><p className="mt-2 text-[11px] font-semibold capitalize text-fg-amber-strong">{disputeReasonLabel(dispute.reasonCode, t)}</p>{dispute.amountCents !== null && dispute.amountCents !== undefined && <p className="mt-1 text-[11px] text-fg-gray-muted">{money(dispute.amountCents, dispute.currencyCode || profile.currencyCode)} · {transactionLabel({ transactionType: dispute.transactionType }, t)}</p>}<p className="mt-1 text-[11px] leading-4 text-fg-gray dark:text-gray-400">{dispute.description}</p><p className="mt-2 break-all font-mono text-[10px] text-gray-700">{t('adminTransactionReference', { id: dispute.transactionId, date: dateTime(dispute.openedAt, t) })}</p>{dispute.resolution && <p className="mt-2 text-[11px] leading-4 text-fg-emerald">{t('adminResolution')}: {dispute.resolution}</p>}</div>)}</div>
      </div>

      <div className="mt-5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4">
        <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-orange-muted">{t('adminLedgerActivity')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminRecentWalletTransactions')}</h3></div><span className="rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted">{t('adminLatest', { count: transactions.length })}</span></div>
        <div role="region" tabIndex={0} aria-label={t('adminCreditProfileAccess')} className="admin-experience-table-wrap mt-3 overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800"><table className="admin-experience-table min-w-[920px] w-full text-left text-xs"><thead className="bg-gray-50/75 dark:bg-gray-950/75 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminWhen')}</th><th className="px-3 py-3 font-medium">{t('adminActivity')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminStatus')}</th><th className="px-3 py-3 font-medium">{t('adminAmountLabel')}</th><th className="px-3 py-3 font-medium">{t('adminReference')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{!transactions.length ? <tr><td colSpan="6" className="px-3 py-8 text-center text-fg-gray">{t('adminNoLedgerActivity')}</td></tr> : transactions.map((transaction) => { const debit = transaction.direction === 'debit'; return <tr key={transaction.id}><td className="px-3 py-3 text-fg-gray-muted">{dateTime(transaction.postedAt || transaction.createdAt, t)}</td><td className="px-3 py-3"><span className="inline-flex items-center gap-1.5 text-gray-900 dark:text-white">{debit ? <ArrowUpRight className="h-3.5 w-3.5 text-fg-amber" /> : <ArrowDownLeft className="h-3.5 w-3.5 text-fg-emerald" />}{transactionLabel(transaction, t)}</span><p className="mt-1 text-fg-gray">{transaction.description || transaction.actorType || t('adminLedgerEntry')}</p>{transaction.reason && <p className="mt-1 max-w-[260px] text-[11px] leading-4 text-fg-amber-strong/80">{t('adminReason')}: {transaction.reason}</p>}</td><td className="px-3 py-3 text-fg-gray dark:text-gray-400">{transaction.restaurantName || t('adminOxsteedCredit')}</td><td className="px-3 py-3"><Badge status={transaction.status} /></td><td className={`px-3 py-3 font-semibold ${debit ? 'text-fg-amber' : 'text-fg-emerald'}`}>{debit ? '-' : '+'}{money(transaction.amountCents, transaction.currencyCode)}</td><td className="max-w-[220px] break-all px-3 py-3 font-mono text-[10px] text-fg-gray">{transaction.orderId ? t('adminFoodOrder', { id: transaction.orderId }) : transaction.referenceId || transaction.id}</td></tr>; })}</tbody></table></div>
      </div>

      <div className="mt-5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4">
        <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-fg-orange-muted">{t('adminControlHistory')}</p><h3 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{t('adminCustomerCreditAuditEvents')}</h3></div><span className="rounded-full border border-gray-300 dark:border-gray-700 px-2 py-1 text-[10px] font-semibold text-fg-gray-muted">{t('adminLatest', { count: auditEvents.length })}</span></div>
        <div className="mt-3 space-y-2">{!auditEvents.length ? <p className="rounded-lg border border-dashed border-gray-200 dark:border-gray-800 px-3 py-6 text-center text-xs text-fg-gray">{t('adminNoCustomerControls')}</p> : auditEvents.slice(0, showAllAuditEvents ? undefined : 20).map((event) => <div key={event.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/55 dark:bg-gray-950/55 px-3 py-3"><div><strong className="font-mono text-[11px] text-fg-orange">{event.actionType}</strong><p className="mt-1 text-xs text-fg-gray dark:text-gray-400">{event.reason || t('adminNoReasonRecorded')}</p><p className="mt-1 text-[10px] text-gray-700">{event.resourceType} · {event.resourceId} · {event.actorUserId || t('adminSystem')}</p></div><span className="text-[10px] text-fg-gray">{dateTime(event.createdAt, t)}</span></div>)}</div>
        {auditEvents.length > 20 && <button type="button" onClick={() => setShowAllAuditEvents((current) => !current)} className="mt-3 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">{showAllAuditEvents ? t('adminShowFewerAuditEvents') : t('adminShowAllAuditEvents', { count: auditEvents.length })}</button>}
      </div>
    </>}
  </section>;
}
