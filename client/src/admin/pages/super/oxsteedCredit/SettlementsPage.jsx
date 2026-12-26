import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { localizeCreditOrderTypes, localizeCreditStatus, partnerDisplayName } from '../../../../lib/creditStatus';
import {
  AdminActionDialog,
  Badge,
  CreditSubNav,
  IntegritySummary,
  Section,
  dateTime,
  money,
  requestStepupChallengeCode,
  useCreditDialog,
  useCreditPageState,
} from './shared';

function SettlementControls({
  pendingPayoutSettlementIds,
  pendingPayoutKnown,
  selectablePartners,
  settlementForm,
  setSettlementForm,
  loadSettlementAgreements,
  loadingSettlementAgreements,
  settlementAgreements,
  settlementAgreementOptionsError,
  busy,
  createSettlement,
  reconciliationReason,
  setReconciliationReason,
  runReconciliation,
  reconciliation,
  settlements,
  loading,
  error,
  transitionSettlement,
  executeSettlementPayout,
  reverseSettlement,
}) {
  const { t } = useTranslation('credit');
  return <Section eyebrow="Settlement & controls" title="Partner payables and reconciliation" detail="Create a period snapshot, approve it only after review, and mark it paid only with a traceable external payment reference. The reconciliation compares every account balance to its immutable journal entries; its integrity scope is always the all-time ledger for the selected currency.">
    <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
      <form onSubmit={createSettlement} className="grid gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSettlementPartner')}</span>
          <select required value={settlementForm.partnerId} onChange={(event) => { const nextPartner = selectablePartners.find((partner) => String(partner.partnerId) === event.target.value); setSettlementForm({ ...settlementForm, partnerId: event.target.value, agreementId: '', currencyCode: nextPartner?.settlementCurrencyCode || 'USD' }); loadSettlementAgreements(event.target.value); }} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
            <option value="">{t('adminSelectPartner')}</option>
            {selectablePartners.filter((partner) => partner.status === 'active').map((partner) => <option key={partner.partnerId} value={partner.partnerId}>{partnerDisplayName(partner, t, 'adminRestaurantFallback')} · {partner.settlementCurrencyCode || 'USD'}</option>)}
          </select>
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminSettlementAgreement')}</span>
          <select required value={settlementForm.agreementId} onChange={(event) => setSettlementForm({ ...settlementForm, agreementId: event.target.value })} disabled={loadingSettlementAgreements || !settlementForm.partnerId} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">
            <option value="">{loadingSettlementAgreements ? t('adminLoadingAgreements') : t('adminSelectAgreement')}</option>
            {settlementAgreements.map((agreement) => <option key={agreement.id} value={agreement.id}>v{agreement.version} · {localizeCreditStatus(agreement.status, t)}</option>)}
          </select>
          {settlementAgreementOptionsError && <p className="mt-2 text-xs font-semibold text-fg-red">{settlementAgreementOptionsError}</p>}
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminCurrency')}</span>
          <input value={settlementForm.currencyCode} readOnly className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-950/70 px-3 py-3 text-sm font-semibold text-fg-sky outline-none" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPeriodStarts')}</span>
          <input required type="datetime-local" value={settlementForm.periodStart} onChange={(event) => setSettlementForm({ ...settlementForm, periodStart: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPeriodEnds')}</span>
          <input required type="datetime-local" value={settlementForm.periodEnd} onChange={(event) => setSettlementForm({ ...settlementForm, periodEnd: event.target.value })} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminPaymentReferenceOptional')}</span>
          <input value={settlementForm.paymentReference} onChange={(event) => setSettlementForm({ ...settlementForm, paymentReference: event.target.value })} placeholder={t('adminPaymentReferencePlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReasonForSnapshot')}</span>
          <input required maxLength={1000} value={settlementForm.reason} onChange={(event) => setSettlementForm({ ...settlementForm, reason: event.target.value })} placeholder={t('adminReasonForSnapshotPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
        </label>
        <div className="flex flex-wrap items-end gap-3 sm:col-span-2">
          <button disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-sky px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85"><Plus className="h-4 w-4" /> {t('adminCreateSnapshot')}</button>
          <label className="min-w-[220px] flex-1">
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReasonForReconciliation')}</span>
            <input maxLength={1000} value={reconciliationReason} onChange={(event) => setReconciliationReason(event.target.value)} placeholder={t('adminReasonForReconciliationPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
          </label>
          <button type="button" disabled={busy} onClick={runReconciliation} className="inline-flex items-center justify-center gap-2 rounded-xl border border-line-emerald-500/75 px-4 py-3 text-sm font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><ShieldCheck className="h-4 w-4" /> {t('adminReconcileLedger')}</button>
        </div>
        {reconciliation && <div className={`rounded-xl border px-3 py-3 text-xs sm:col-span-2 ${reconciliation.status === 'balanced' ? 'border-line-emerald-500/65 bg-emerald-500/11 text-fg-emerald' : 'border-line-red-500/65 bg-red-500/11 text-fg-red'}`}>
          {t('adminLastRun')}: <strong>{localizeCreditStatus(reconciliation.status, t)}</strong> · {t('adminDifference')}: {money(reconciliation.differenceCents, reconciliation.currencyCode || settlementForm.currencyCode)} · {reconciliation.entryCount} {t('adminJournalEntries')} · {t('adminIntegrityScope')}: {reconciliation.scope === 'all_time_ledger' ? t('adminAllTimeLedger') : t('adminUnknown')}
          <IntegritySummary integrity={reconciliation.integrity} />
        </div>}
      </form>
      <div role="region" tabIndex={0} aria-label={t('adminSettlementQueue')} className="admin-experience-table-wrap overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
        {!pendingPayoutKnown && !loading && <p role="status" className="px-3 py-2 text-xs text-fg-amber">{t('adminPendingPayoutStateUnknown')}</p>}
        <p className="border-b border-gray-200 dark:border-gray-800 px-3 py-3 text-xs leading-5 text-fg-gray-muted">{t('adminSettlementPayout.queueNote')}</p>
        <table className="admin-experience-table min-w-[1080px] w-full text-left text-xs">
          <thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminSettlementPeriod')}</th><th className="px-3 py-3 font-medium">{t('adminCycle')}</th><th className="px-3 py-3 font-medium">{t('adminValueDate')}</th><th className="px-3 py-3 font-medium">{t('adminNetPayable')}</th><th className="px-3 py-3 font-medium">{t('adminSettlementStatusProvenance')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {loading ? <tr><td colSpan="7" role="status" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminLoading')}</td></tr>
              : error ? <tr><td colSpan="7" role="alert" className="px-3 py-10 text-center text-fg-red">{error}</td></tr>
              : !loading && !error && !settlements.length ? <tr><td colSpan="7" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminNoSettlementSnapshots')}</td></tr> : settlements.map((settlement) => <tr key={settlement.id}>
              <td className="px-3 py-3 text-gray-900 dark:text-white">{partnerDisplayName(settlement, t)}<p className="mt-1 text-fg-gray">{t('adminGrossAmount')} {money(settlement.grossCents, settlement.currencyCode)} · {t('adminRefunds')} {money(settlement.refundCents, settlement.currencyCode)}</p></td>
              <td className="px-3 py-3 text-fg-gray dark:text-gray-400">{dateTime(settlement.periodStart)}<br />{t('adminTo')} {dateTime(settlement.periodEnd)}</td>
              <td className="px-3 py-3 text-fg-gray dark:text-gray-400">{settlement.cycleId ? <span title={settlement.cycleId}>{String(settlement.cycleId).slice(0, 8)}</span> : t('adminCycleManual')}</td>
              <td className="px-3 py-3 text-fg-gray dark:text-gray-400">{settlement.valueDate ? dateTime(settlement.valueDate) : t('adminUnknownDate')}</td>
              <td className="px-3 py-3 font-semibold text-fg-emerald">{money(settlement.netCents, settlement.currencyCode)}</td>
              <td className="px-3 py-3"><Badge status={settlement.status} /><p className="mt-1 break-all text-[10px] text-fg-gray">{t('adminPayoutStatus')}: {localizeCreditStatus(settlement.payoutStatus || 'none', t)}</p><p className="mt-1 break-all text-[10px] text-fg-gray">{t('adminCreatedBy')} {settlement.createdBy || t('adminSystem')}</p>{settlement.approvedBy && <p className="mt-1 break-all text-[10px] text-fg-sky">{t('adminApprovedBy')} {settlement.approvedByName || settlement.approvedBy}</p>}</td>
              <td className="px-3 py-3"><div className="flex flex-wrap gap-2">{settlement.status === 'pending' && <button disabled={busy} onClick={() => transitionSettlement(settlement, 'approved')} className="rounded-lg bg-solid-sky px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85">{t('adminApprove')}</button>}{settlement.status === 'approved' && !['initiated', 'paid'].includes(settlement.payoutStatus) && <button disabled={busy} onClick={() => transitionSettlement(settlement, 'paid')} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminMarkPaid')}</button>}{settlement.status === 'approved' && !['initiated', 'paid'].includes(settlement.payoutStatus) && !(pendingPayoutSettlementIds || []).includes(String(settlement.id)) && <button disabled={busy || !pendingPayoutKnown} onClick={() => executeSettlementPayout(settlement)} className="rounded-lg bg-solid-violet px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-violet-hover disabled:opacity-85">{t('adminSettlementPayout.queueButton')}</button>}{['pending', 'approved'].includes(settlement.status) && !['initiated', 'paid'].includes(settlement.payoutStatus) && <button disabled={busy} onClick={() => transitionSettlement(settlement, 'voided')} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('adminVoid')}</button>}{settlement.status === 'paid' && Number(settlement.netCents || 0) > 0 && <button disabled={busy} onClick={() => reverseSettlement(settlement)} className="rounded-lg border border-line-amber-500/75 px-2.5 py-2 font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminReversePayout')}</button>}</div></td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
  </Section>;
}

function SettlementEvidence({ settlements }) {
  const { t } = useTranslation('credit');
  if (!settlements?.length) return null;
  return <Section eyebrow={t('adminPayoutEvidence')} title={t('adminSettlementPaymentTrail')} detail={t('adminSettlementEvidenceDescription')}><div className="mt-4 grid gap-3 md:grid-cols-2">{settlements.slice(0, 6).map((settlement) => <article key={settlement.id} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-gray-900 dark:text-white">{partnerDisplayName(settlement, t)}</h3><p className="mt-1 text-[11px] text-fg-gray">{dateTime(settlement.periodStart)} {t('adminTo')} {dateTime(settlement.periodEnd)}</p></div><Badge status={settlement.status} /></div><dl className="mt-4 grid gap-3 text-xs sm:grid-cols-3"><div><dt className="text-fg-gray">{t('adminNetPayable')}</dt><dd className="mt-1 font-semibold text-fg-emerald">{money(settlement.netCents, settlement.currencyCode)}</dd></div><div><dt className="text-fg-gray">{t('adminApprovedBy')}</dt><dd className="mt-1 break-all text-fg-sky">{settlement.approvedByName || settlement.approvedBy || t('adminPendingApproval')}</dd></div><div><dt className="text-fg-gray">{t('adminPaymentReference')}</dt><dd className="mt-1 break-all font-mono text-[11px] text-gray-700 dark:text-gray-300">{settlement.paymentReference || t('adminNotRecorded')}</dd></div></dl>{settlement.paidAt && <p className="mt-3 border-t border-gray-200 dark:border-gray-800 pt-3 text-[11px] text-fg-gray-muted">{t('adminPaid')} {dateTime(settlement.paidAt)}</p>}</article>)}</div>{settlements.length > 6 && <p className="mt-3 text-xs text-fg-gray">{t('adminRecentSettlementSummary')}</p>}</Section>;
}

function CreditPayoutRecovery({ settlements, busy, reverseSettlement }) {
  const { t } = useTranslation('credit');
  const recoverable = (settlements || []).filter((settlement) => settlement.status === 'paid' && Number(settlement.netCents || 0) > 0).slice(0, 6);
  if (!recoverable.length) return null;
  return <Section eyebrow="Payout recovery" title="Reverse a paid settlement" detail="Use this only when the external payout failed or was returned. The operation requires recovery evidence and creates a compensating ledger entry; it never edits the original payment transaction."><div className="grid gap-3 md:grid-cols-2">{recoverable.map((settlement) => <article key={`reversal-${settlement.id}`} className="rounded-xl border border-line-amber-500/55 bg-amber-500/9 p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-gray-900 dark:text-white">{partnerDisplayName(settlement, t)}</h3><p className="mt-1 text-xs text-fg-gray-muted">{money(settlement.netCents, settlement.currencyCode)} · {settlement.paymentReference || t('adminNoPaymentReference')}</p></div><button type="button" disabled={busy} onClick={() => reverseSettlement(settlement)} className="rounded-lg border border-line-amber-500/75 px-2.5 py-2 text-xs font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85">{t('adminReversePayout')}</button></div></article>)}</div></Section>;
}

export default function OxsteedCreditSettlementsPage() {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [partners, setPartners] = useState([]);
  const [agreements, setAgreements] = useState([]);
  const [settlements, setSettlements] = useState([]);
  const [pendingPayoutSettlementIds, setPendingPayoutSettlementIds] = useState([]);
  const [pendingPayoutKnown, setPendingPayoutKnown] = useState(false);
  const payoutReadRef = useRef({known:false,ids:[]});
  const [settlementPartnerId, setSettlementPartnerId] = useState('');
  const [settlementStatus, setSettlementStatus] = useState('');
  const [settlementPagination, setSettlementPagination] = useState({ limit: 50, offset: 0, hasMore: false, nextOffset: null });
  const [loadingMoreSettlements, setLoadingMoreSettlements] = useState(false);
  const [settlementForm, setSettlementForm] = useState({ partnerId: '', agreementId: '', currencyCode: 'USD', periodStart: new Date(Date.now() - (30 * 24 * 60 * 60 * 1000)).toISOString().slice(0, 16), periodEnd: new Date().toISOString().slice(0, 16), paymentReference: '', reason: '' });
  const [settlementAgreementOptions, setSettlementAgreementOptions] = useState([]);
  const [settlementAgreementLookupPartnerId, setSettlementAgreementLookupPartnerId] = useState('');
  const [loadingSettlementAgreements, setLoadingSettlementAgreements] = useState(false);
  const [settlementAgreementOptionsError, setSettlementAgreementOptionsError] = useState('');
  const settlementAgreementRequestRef = useRef(0);
  const [reconciliation, setReconciliation] = useState(null);
  const [reconciliationRuns, setReconciliationRuns] = useState([]);
  const [reconciliationReason, setReconciliationReason] = useState('');
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();

  const load = useCallback(async ({ quiet = false, appendSettlements = false, settlementOffset = 0 } = {}) => {
    const requestId = ++loadRequestRef.current;
    payoutReadRef.current = {known:false, ids:[]}; setPendingPayoutKnown(false);
    if (!quiet && !appendSettlements) setLoading(true);
    if (appendSettlements) setLoadingMoreSettlements(true);
    setError('');
    try {
      const settlementParams = { limit: 50, offset: appendSettlements ? settlementOffset : 0 };
      if (settlementPartnerId) settlementParams.partnerId = settlementPartnerId;
      if (settlementStatus) settlementParams.status = settlementStatus;
      const [partnersResponse, agreementsResponse, settlementsResponse, pendingActionsResponse] = await Promise.all([
        adminApi.get('/admin/super/oxsteed-credit/partners'),
        adminApi.get('/admin/super/oxsteed-credit/agreements'),
        adminApi.get('/admin/super/oxsteed-credit/settlements', { params: settlementParams }),
        adminApi.get('/admin/super/oxsteed-credit/pending-actions', { params: { status: 'pending', limit: 200 } }).catch(() => null),
      ]);
      if (requestId !== loadRequestRef.current) return;
      const queue = pendingActionsResponse?.data?.pendingActions;
      const pendingPayoutIds = (Array.isArray(queue) ? queue : [])
        .filter((action) => action.actionType === 'credit_settlement_payout')
        .map((action) => String(action.payload?.settlementId || ''))
        .filter(Boolean);
      const known = Array.isArray(queue) && queue.length < 200;
      payoutReadRef.current = {known, ids:pendingPayoutIds};
      setPendingPayoutKnown(known);
      setPendingPayoutSettlementIds(pendingPayoutIds);
      setPartners(partnersResponse.data?.partners || []);
      setAgreements(agreementsResponse.data?.agreements || []);
      const loadedSettlements = settlementsResponse.data?.settlements || [];
      if (appendSettlements) setSettlements((current) => [...current, ...loadedSettlements]);
      else setSettlements(loadedSettlements);
      setSettlementPagination(settlementsResponse.data?.pagination || { limit: settlementParams.limit, offset: settlementParams.offset, hasMore: false, nextOffset: null });
    } catch (err) {
      if (requestId === loadRequestRef.current) setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        if (appendSettlements) setLoadingMoreSettlements(false);
      }
    }
  }, [settlementPartnerId, settlementStatus, t]);

  useEffect(() => { load(); }, [load]);

  const loadSettlementAgreements = useCallback(async (partnerId) => {
    const requestId = ++settlementAgreementRequestRef.current;
    const normalizedPartnerId = String(partnerId || '');
    if (!normalizedPartnerId) {
      setSettlementAgreementOptions([]);
      setSettlementAgreementLookupPartnerId('');
      setSettlementAgreementOptionsError('');
      setLoadingSettlementAgreements(false);
      return;
    }
    setLoadingSettlementAgreements(true);
    setSettlementAgreementOptionsError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/agreements', { params: { partnerId: normalizedPartnerId } });
      if (requestId !== settlementAgreementRequestRef.current) return;
      setSettlementAgreementOptions(response.data?.agreements || []);
      setSettlementAgreementLookupPartnerId(normalizedPartnerId);
    } catch (err) {
      if (requestId === settlementAgreementRequestRef.current) {
        setSettlementAgreementOptionsError(safeCreditErrorMessage(err, t('adminAgreementLookupFailed')));
      }
    } finally {
      if (requestId === settlementAgreementRequestRef.current) setLoadingSettlementAgreements(false);
    }
  }, []);

  const selectablePartners = useMemo(() => {
    const activeOptions = partners;
    const selectedIds = [settlementForm.partnerId].filter(Boolean).map(String);
    const selectedPartners = [...partners].filter((partner) => selectedIds.includes(String(partner.partnerId)));
    return Array.from(new Map([...activeOptions, ...selectedPartners].map((partner) => [String(partner.partnerId), partner])).values());
  }, [partners, settlementForm.partnerId]);

  const createSettlement = async (event) => {
    event.preventDefault();
    if (!settlementForm.partnerId || !settlementForm.agreementId) return setError(t('adminChoosePartnerAgreementError'));
    setBusy(true); setNotice(''); setError('');
    const payload = {
      partnerId: settlementForm.partnerId,
      agreementId: settlementForm.agreementId,
      periodStart: new Date(settlementForm.periodStart).toISOString(),
      periodEnd: new Date(settlementForm.periodEnd).toISOString(),
      paymentReference: settlementForm.paymentReference || undefined,
      reason: settlementForm.reason,
    };
    try {
      await adminApi.post('/admin/super/oxsteed-credit/settlements', payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-settlement', payload) } });
      idempotencyKeysRef.current.clear('credit-settlement', payload);
      setNotice(t('adminSettlementSnapshotCreated'));
      setSettlementForm((current) => ({ ...current, paymentReference: '', reason: '' }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminSettlementCreationFailed')));
    } finally { setBusy(false); }
  };
  const transitionSettlement = async (settlement, status) => {
    const reason = await requestDialog({ kind: 'text', title: t('adminSettlementTransitionTitle', { status: localizeCreditStatus(status, t) }), description: t('adminSettlementTransitionDescription'), label: t('adminRequiredAuditReason'), defaultValue: t('adminSettlementTransitionDefault') });
    if (!reason?.trim()) {
      setError(t('adminSettlementTransitionReasonRequired'));
      return;
    }
    let paymentReference = settlement.paymentReference || '';
    if (status === 'paid' && !paymentReference && Number(settlement.netCents || 0) > 0) {
      paymentReference = await requestDialog({ kind: 'text', title: t('adminExternalPaymentReference'), description: t('adminExternalPaymentReferenceDescription'), label: t('adminPaymentReference'), placeholder: t('adminPaymentReferencePlaceholder') }) || '';
      if (!paymentReference.trim()) {
        setError(t('adminPaymentReferenceRequired'));
        return;
      }
    }
    setBusy(true); setNotice(''); setError('');
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents: Number(settlement.netCents || 0) || undefined,
      currencyCode: settlement.currencyCode || 'USD',
    });
    if (!stepup) { setBusy(false); return; }
    try {
      // ADM-017: requestPendingAction requires an Idempotency-Key; without it
      // the server 400s every attempt.
      const transitionPayload = { status, expectedStatus: settlement.status, reason: reason.trim(), paymentReference: paymentReference.trim() || undefined, ...stepup };
      const keyPayload = { settlementId: settlement.id, status, reason: reason.trim() };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/settlements/${settlement.id}/status`, transitionPayload, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-settlement-transition', keyPayload) },
      });
      idempotencyKeysRef.current.clear('credit-settlement-transition', keyPayload);
      // Phase 7 (gap 9) + review P1-247: approval and mark-paid queue as a
      // pending action for a second admin; other transitions execute immediately.
      setNotice(response.status === 202
        ? t('adminMakerCheckerQueued')
        : t('adminSettlementStatusChanged', { partner: partnerDisplayName(settlement, t, 'adminPartner'), status: localizeCreditStatus(status, t) }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminSettlementStatusChangeFailed')));
    } finally { setBusy(false); }
  };
  const executeSettlementPayout = async (settlement) => {
    const scope = payoutReadRef.current;
    if (!scope.known || scope.ids.includes(String(settlement.id)) || busy) return;
    const netCents = Number(settlement.netCents);
    const currencyCode = settlement.currencyCode;
    if (!Number.isSafeInteger(netCents) || netCents <= 0 || !/^[A-Z]{3}$/.test(currencyCode || '')) return;
    const confirmed = await requestDialog({
      kind: 'confirm',
      title: t('adminSettlementPayout.confirmTitle'),
      description: t('adminSettlementPayout.confirmDescription', { amount: money(netCents, currencyCode) }),
    });
    if (!confirmed || payoutReadRef.current !== scope) return;
    setBusy(true); setNotice(''); setError('');
    // Phase 7 (gap 9): the payout route verifies a fresh 'settlement_payout'
    // step-up challenge bound to the settlement's net_cents, then queues a
    // pending action for a second admin instead of executing immediately.
    // The step-up helper below issues exactly that action type, bound to the
    // same net figure shown in the settlement row; nothing is guessed.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'settlement_payout',
      description: t('creditStepupConfirmDescription'),
      amountCents: netCents || undefined,
      currencyCode,
    });
    if (!stepup || payoutReadRef.current !== scope) { setBusy(false); return; }
    try {
      const keyPayload = { settlementId: settlement.id, action: 'settlement_payout' };
      const response = await adminApi.post(`/admin/super/oxsteed-credit/settlements/${settlement.id}/payout`, { ...stepup }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-settlement-payout', keyPayload) },
      });
      idempotencyKeysRef.current.clear('credit-settlement-payout', keyPayload);
      const pendingAction = response.data?.pendingAction;
      setNotice(pendingAction
        ? t('adminSettlementPayout.queued', { id: pendingAction.id || '' })
        : t('adminSettlementPayout.queuedNoId'));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminSettlementPayout.failed')));
    } finally { setBusy(false); }
  };
  const reverseSettlement = async (settlement) => {
    const reason = await requestDialog({ kind: 'text', title: t('adminSettlementReversalTitle'), description: t('adminSettlementReversalDescription'), label: t('adminRequiredReversalReason'), defaultValue: t('adminSettlementReversalDefault') });
    if (!reason?.trim()) {
      setError(t('adminSettlementReversalReasonRequired'));
      return;
    }
    const recoveryReference = await requestDialog({ kind: 'text', title: t('adminSettlementRecoveryReference'), description: t('adminSettlementRecoveryReferenceDescription'), label: t('adminRecoveryReference'), placeholder: t('adminRecoveryReferencePlaceholder') }) || '';
    if (!recoveryReference.trim()) {
      setError(t('adminRecoveryReferenceRequired'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    // Auth audit item 11: dedicated maker routes verify a fresh
    // 'pending_action_request' step-up challenge before queueing.
    const stepup = await requestStepupChallengeCode({
      requestDialog, setNotice, setError, t,
      actionType: 'pending_action_request',
      description: t('creditStepupConfirmDescription'),
      amountCents: Number(settlement.netCents || 0) || undefined,
      currencyCode: settlement.currencyCode || 'USD',
    });
    if (!stepup) { setBusy(false); return; }
    const payload = { reason: reason.trim(), recoveryReference: recoveryReference.trim(), ...stepup };
    const keyPayload = { settlementId: settlement.id, ...payload };
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/settlements/${settlement.id}/reversal`, payload, { headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-settlement-reversal', keyPayload) } });
      idempotencyKeysRef.current.clear('credit-settlement-reversal', keyPayload);
      setNotice(t('adminSettlementReversed', { partner: partnerDisplayName(settlement, t, 'adminPartner') }));
      await load({ quiet: true });
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminSettlementReversalFailed')));
    } finally { setBusy(false); }
  };
  const runReconciliation = async () => {
    if (!reconciliationReason.trim()) {
      setError(t('adminReconciliationReasonRequired'));
      return;
    }
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/reconciliation', {
        currencyCode: settlementForm.currencyCode || 'USD',
        reason: reconciliationReason.trim(),
      });
      const run = response.data?.run || null;
      setReconciliation(run);
      if (run) setReconciliationRuns((current) => [run, ...current.filter((item) => item.id !== run.id)]);
      setReconciliationReason('');
      setNotice(run?.status === 'balanced'
        ? t('adminReconciliationBalanced')
        : run?.status === 'failed'
          ? t('adminReconciliationIntegrityFailed')
          : t('adminReconciliationDifference'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminReconciliationFailed')));
    } finally { setBusy(false); }
  };
  const downloadSettlementHistory = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const params = {};
      if (settlementPartnerId) params.partnerId = settlementPartnerId;
      if (settlementStatus) params.status = settlementStatus;
      const response = await adminApi.get('/admin/super/oxsteed-credit/settlements.csv', { params, responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oxsteed-credit-settlements-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      setNotice(t('adminSettlementCsvDownloaded'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminSettlementCsvFailed')));
    } finally { setBusy(false); }
  };
  return (
    <>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
      <main className="food-experience food-experience--admin credit-admin-workspace mx-auto w-full max-w-[1500px] space-y-6 pb-10">
              <header className="credit-admin-header rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="admin-experience-heading mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminSettlementQueue')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminSettlementQueueDescription')}</p>
          </div>
          <button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      <CreditSubNav />
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => load({ quiet: true })} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <SettlementEvidence settlements={settlements} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSettlementQueue')}</p>
        <p className="mt-1 text-xs text-fg-gray-muted">{t('adminSettlementQueueDescription')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted">
            <span>{t('adminPartner')}</span>
            <select aria-label={t('adminSettlementPartnerFilter')} value={settlementPartnerId} onChange={(event) => setSettlementPartnerId(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400">
              <option value="">{t('adminAllPartners')}</option>
              {partners.map((partner) => <option key={partner.partnerId} value={partner.partnerId}>{partnerDisplayName(partner, t)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-fg-gray-muted">
            <span>{t('adminStatus')}</span>
            <select aria-label={t('adminSettlementStatusFilter')} value={settlementStatus} onChange={(event) => setSettlementStatus(event.target.value)} disabled={loading || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400">
              <option value="">{t('adminAllStatuses')}</option>
              <option value="pending">{t('statusPending')}</option>
              <option value="approved">{t('statusApproved')}</option>
              <option value="paid">{t('statusPaid')}</option>
              <option value="reversed">{t('statusReversed')}</option>
              <option value="disputed">{t('statusDisputed')}</option>
              <option value="voided">{t('statusVoided')}</option>
            </select>
          </label>
          <button type="button" onClick={downloadSettlementHistory} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald hover:bg-emerald-500/10 disabled:opacity-85"><Download className="h-3.5 w-3.5" /> {t('adminDownloadCsv')}</button>
          {settlementPagination.hasMore && <button type="button" onClick={() => load({ quiet: true, appendSettlements: true, settlementOffset: settlementPagination.nextOffset || 0 })} disabled={loadingMoreSettlements || loading || busy} className="rounded-lg border border-line-sky-500/65 px-3 py-2 text-xs font-semibold text-fg-sky hover:bg-sky-500/10 disabled:opacity-85">{loadingMoreSettlements ? t('adminLoading') : t('adminLoadOlder')}</button>}
        </div>
      </div>
      <SettlementControls
        pendingPayoutSettlementIds={pendingPayoutSettlementIds}
        pendingPayoutKnown={pendingPayoutKnown}
        selectablePartners={selectablePartners}
        settlementForm={settlementForm}
        setSettlementForm={setSettlementForm}
        loadSettlementAgreements={loadSettlementAgreements}
        loadingSettlementAgreements={loadingSettlementAgreements}
        settlementAgreements={settlementAgreementOptions}
        settlementAgreementOptionsError={settlementAgreementOptionsError}
        busy={busy}
        createSettlement={createSettlement}
        reconciliationReason={reconciliationReason}
        setReconciliationReason={setReconciliationReason}
        runReconciliation={runReconciliation}
        reconciliation={reconciliation}
        settlements={settlements}
        loading={loading}
        error={error}
        transitionSettlement={transitionSettlement}
        executeSettlementPayout={executeSettlementPayout}
        reverseSettlement={reverseSettlement}
      />
      <CreditPayoutRecovery
        settlements={settlements}
        busy={busy}
        reverseSettlement={reverseSettlement}
      />
      </main>
    </>
  );
}
